import type { Repositories } from '../db/repositories.js';
import type { JobSourceAdapter } from '../scrapers/types.js';
import type { ScrapeRun, SourceId, SourceRunSummary } from '../../shared/types.js';

type Listener = (run: ScrapeRun) => void;

export class ScrapeConflictError extends Error {
  constructor(message = 'A scrape run is already in progress. Cancel it or wait for it to finish.') {
    super(message);
    this.name = 'ScrapeConflictError';
  }
}

export class ScrapeCoordinator {
  private activeRun: ScrapeRun | null = null;
  private activeRunId: string | null = null;
  private abortController: AbortController | null = null;
  private listeners = new Set<Listener>();

  constructor(
    private readonly repos: Repositories,
    private readonly registry: Record<SourceId, JobSourceAdapter>
  ) {}

  getActiveRun(): ScrapeRun | null {
    return this.activeRun;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    if (this.activeRun) {
      this.notifyListener(listener, this.activeRun);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListener(listener: Listener, run: ScrapeRun): void {
    try {
      listener(run);
    } catch {
      // Isolate failing subscribers so other listeners and lifecycle cleanup continue
    }
  }

  private clearActiveRun(runId: string): void {
    if (this.activeRunId === runId) {
      this.activeRun = null;
      this.activeRunId = null;
      this.abortController = null;
    }
  }

  private emit(run: ScrapeRun, allowTerminal = false): void {
    if (!allowTerminal && run.status !== 'running') return;
    this.repos.updateScrapeRun(run);
    for (const listener of [...this.listeners]) {
      this.notifyListener(listener, run);
    }
  }

  private finishRun(run: ScrapeRun, status: 'completed' | 'cancelled' | 'failed'): boolean {
    if (run.status !== 'running') return false;
    run.status = status;
    run.finishedAt = new Date().toISOString();
    this.clearActiveRun(run.id);
    this.emit(run, true);
    return true;
  }

  cancelCurrent(): boolean {
    if (!this.abortController || !this.activeRun) return false;
    const run = this.activeRun;
    const ac = this.abortController;
    this.clearActiveRun(run.id);
    ac.abort();
    this.finishRun(run, 'cancelled');
    return true;
  }

  private resolveSources(requested: SourceId[] | undefined, enabledSources: SourceId[]): SourceId[] {
    const raw = requested && requested.length > 0 ? requested : enabledSources;
    return Array.from(new Set(raw)).filter((s) => Boolean(this.registry[s]));
  }

  startLiveSearch(input: { query: string; location?: string; sources?: SourceId[] }): ScrapeRun {
    if (this.activeRun) {
      throw new ScrapeConflictError();
    }
    const settings = this.repos.getSettings();
    const sources = this.resolveSources(input.sources, settings.enabledSources);
    const trimmedQuery = input.query.trim();

    return this.launchRun('live_search', trimmedQuery, [trimmedQuery], sources, input.location);
  }

  startUpdateDb(sourcesOverride?: SourceId[]): ScrapeRun {
    if (this.activeRun) {
      throw new ScrapeConflictError();
    }
    const settings = this.repos.getSettings();
    const sources = this.resolveSources(sourcesOverride, settings.enabledSources);
    const keywords = settings.watchlistKeywords.length > 0 ? settings.watchlistKeywords : ['software engineer'];
    return this.launchRun('update_db', keywords.join(', '), keywords, sources);
  }

  private launchRun(
    triggerType: 'update_db' | 'live_search',
    queryLabel: string,
    queries: string[],
    sources: SourceId[],
    location?: string
  ): ScrapeRun {
    const initialSources: SourceRunSummary[] = sources.map((source) => ({
      source,
      status: 'pending',
      found: 0,
      inserted: 0,
    }));

    const run = this.repos.createScrapeRun({
      triggerType,
      query: queryLabel,
      sources: initialSources,
    });

    const ac = new AbortController();
    this.activeRun = run;
    this.activeRunId = run.id;
    this.abortController = ac;

    void this.executeRun(run, queries, location, ac);
    return run;
  }

  private async executeRun(
    run: ScrapeRun,
    queries: string[],
    location: string | undefined,
    ac: AbortController
  ): Promise<void> {
    const { signal } = ac;

    const runOneSource = async (summary: SourceRunSummary, settings: ReturnType<Repositories['getSettings']>) => {
      if (signal.aborted || run.status !== 'running') return;
      summary.status = 'running';
      this.emit(run);

      const adapter = this.registry[summary.source];
      let totalFound = 0;
      let totalInserted = 0;
      let finalStatus: SourceRunSummary['status'] = 'ok';
      let lastMessage: string | undefined;

      for (const q of queries) {
        if (signal.aborted || run.status !== 'running') return;
        try {
          const result = await adapter.search({ query: q, location, maxResults: 30 }, { settings, signal });
          if (signal.aborted || run.status !== 'running') return;
          if (result.status === 'blocked') {
            finalStatus = 'blocked';
            lastMessage = result.message;
            break;
          }
          if (result.status === 'error') {
            finalStatus = 'error';
            lastMessage = result.message;
            continue;
          }
          const upserted = this.repos.upsertJobs(result.jobs);
          totalFound += upserted.found;
          totalInserted += upserted.inserted;
        } catch (err) {
          if (signal.aborted || run.status !== 'running') return;
          finalStatus = 'error';
          lastMessage = err instanceof Error ? err.message : String(err);
        }
      }

      if (signal.aborted || run.status !== 'running') return;
      summary.status = finalStatus;
      summary.found = totalFound;
      summary.inserted = totalInserted;
      summary.message = lastMessage;
      run.jobsFound = run.sources.reduce((acc, s) => acc + s.found, 0);
      run.jobsNew = run.sources.reduce((acc, s) => acc + s.inserted, 0);
      if (signal.aborted || run.status !== 'running') return;
      this.emit(run);
    };

    try {
      const settings = this.repos.getSettings();
      const apiSources = run.sources.filter((s) => this.registry[s.source].kind === 'api');
      const browserSources = run.sources.filter((s) => this.registry[s.source].kind === 'browser');

      // Run fast API adapters in parallel alongside browser adapters capped at concurrency 2
      const apiPromise = Promise.all(apiSources.map((s) => runOneSource(s, settings)));
      const browserPromise = (async () => {
        const queue = [...browserSources];
        const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
          while (queue.length > 0 && !signal.aborted && run.status === 'running') {
            const next = queue.shift();
            if (next) await runOneSource(next, settings);
          }
        });
        await Promise.all(workers);
      })();

      await Promise.all([apiPromise, browserPromise]);

      if (!signal.aborted) {
        this.finishRun(run, 'completed');
      }
    } catch {
      const wasAborted = signal.aborted;
      ac.abort();
      if (!wasAborted) {
        this.finishRun(run, 'failed');
      }
    } finally {
      this.clearActiveRun(run.id);
    }
  }
}
