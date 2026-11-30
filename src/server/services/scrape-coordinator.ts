import type { Repositories } from '../db/repositories.js';
import type { JobSourceAdapter } from '../scrapers/types.js';
import type { ScrapeRun, SourceId, SourceRunSummary } from '../../shared/types.js';

type Listener = (run: ScrapeRun) => void;

export class ScrapeCoordinator {
  private activeRun: ScrapeRun | null = null;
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
    if (this.activeRun) listener(this.activeRun);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(run: ScrapeRun): void {
    this.repos.updateScrapeRun(run);
    for (const listener of this.listeners) {
      listener(run);
    }
  }

  cancelCurrent(): boolean {
    if (!this.abortController || !this.activeRun) return false;
    this.abortController.abort();
    this.activeRun.status = 'cancelled';
    this.activeRun.finishedAt = new Date().toISOString();
    this.emit(this.activeRun);
    this.activeRun = null;
    this.abortController = null;
    return true;
  }

  startLiveSearch(input: { query: string; location?: string; sources?: SourceId[] }): ScrapeRun {
    if (this.activeRun) {
      throw new Error('A scrape run is already in progress. Cancel it or wait for it to finish.');
    }
    const settings = this.repos.getSettings();
    const sources = (input.sources && input.sources.length > 0 ? input.sources : settings.enabledSources).filter(
      (s) => Boolean(this.registry[s])
    );

    return this.launchRun('live_search', input.query.trim(), [input.query.trim()], sources, input.location);
  }

  startUpdateDb(sourcesOverride?: SourceId[]): ScrapeRun {
    if (this.activeRun) {
      throw new Error('A scrape run is already in progress. Cancel it or wait for it to finish.');
    }
    const settings = this.repos.getSettings();
    const sources = (sourcesOverride && sourcesOverride.length > 0 ? sourcesOverride : settings.enabledSources).filter(
      (s) => Boolean(this.registry[s])
    );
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

    this.activeRun = run;
    const ac = new AbortController();
    this.abortController = ac;

    void this.executeRun(run, queries, location, ac.signal);
    return run;
  }

  private async executeRun(
    run: ScrapeRun,
    queries: string[],
    location: string | undefined,
    signal: AbortSignal
  ): Promise<void> {
    const settings = this.repos.getSettings();
    const apiSources = run.sources.filter((s) => this.registry[s.source].kind === 'api');
    const browserSources = run.sources.filter((s) => this.registry[s.source].kind === 'browser');

    const runOneSource = async (summary: SourceRunSummary) => {
      if (signal.aborted) return;
      summary.status = 'running';
      this.emit(run);

      const adapter = this.registry[summary.source];
      let totalFound = 0;
      let totalInserted = 0;
      let finalStatus: SourceRunSummary['status'] = 'ok';
      let lastMessage: string | undefined;

      for (const q of queries) {
        if (signal.aborted) return;
        const result = await adapter.search({ query: q, location, maxResults: 30 }, { settings, signal });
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
      }

      summary.status = finalStatus;
      summary.found = totalFound;
      summary.inserted = totalInserted;
      summary.message = lastMessage;
      run.jobsFound = run.sources.reduce((acc, s) => acc + s.found, 0);
      run.jobsNew = run.sources.reduce((acc, s) => acc + s.inserted, 0);
      this.emit(run);
    };

    try {
      // Run fast API adapters in parallel alongside browser adapters capped at concurrency 2
      const apiPromise = Promise.all(apiSources.map(runOneSource));
      const browserPromise = (async () => {
        const queue = [...browserSources];
        const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
          while (queue.length > 0 && !signal.aborted) {
            const next = queue.shift();
            if (next) await runOneSource(next);
          }
        });
        await Promise.all(workers);
      })();

      await Promise.all([apiPromise, browserPromise]);

      if (!signal.aborted) {
        run.status = 'completed';
        run.finishedAt = new Date().toISOString();
        this.emit(run);
      }
    } catch {
      if (!signal.aborted) {
        run.status = 'failed';
        run.finishedAt = new Date().toISOString();
        this.emit(run);
      }
    } finally {
      if (this.activeRun?.id === run.id) {
        this.activeRun = null;
        this.abortController = null;
      }
    }
  }
}
