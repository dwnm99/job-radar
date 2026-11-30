import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { serveStatic } from '@hono/node-server/serve-static';
import type {
  AppSettings,
  JobSearchFilters,
  SavedStatus,
  SourceId,
  WorkMode,
} from '../shared/types.js';
import type { Repositories } from './db/repositories.js';
import type { ScrapeCoordinator } from './services/scrape-coordinator.js';
import { detectLocalBrowsers } from './scrapers/browser.js';
import { extractResumeText } from './services/resume-parser.js';
import { analyzeResumeText, rankJobsForResume } from './services/resume-matcher.js';

function parseCsv<T extends string>(val: string | undefined): T[] | undefined {
  if (!val) return undefined;
  const list = val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean) as T[];
  return list.length > 0 ? list : undefined;
}

export function createApp(deps: { repos: Repositories; coordinator: ScrapeCoordinator }) {
  const { repos, coordinator } = deps;
  const app = new Hono();

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.get('/api/jobs', (c) => {
    const q = c.req.query('q');
    const filters: JobSearchFilters = {
      q,
      workModes: parseCsv<WorkMode>(c.req.query('workModes')),
      country: c.req.query('country') || undefined,
      city: c.req.query('city') || undefined,
      minLegitScore: c.req.query('minLegitScore') ? Number(c.req.query('minLegitScore')) : undefined,
      hideFlagged: c.req.query('hideFlagged') === 'true',
      hideStale: c.req.query('hideStale') === 'true',
      sources: parseCsv<SourceId>(c.req.query('sources')),
      postedWithinDays: c.req.query('postedWithinDays') ? Number(c.req.query('postedWithinDays')) : undefined,
      includeBlocked: c.req.query('includeBlocked') === 'true',
    };
    return c.json({ jobs: repos.queryJobs(filters) });
  });

  app.get('/api/jobs/:id', (c) => {
    const job = repos.getJobById(c.req.param('id'));
    if (!job) return c.json({ error: 'Job not found' }, 404);
    return c.json({ job });
  });

  app.post('/api/resume/analyze', async (c) => {
    try {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return c.json({ error: 'Missing resume file' }, 400);
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const text = await extractResumeText(buffer, file.name);
      if (!text) return c.json({ error: 'Could not extract readable text from resume' }, 400);
      const analysis = analyzeResumeText(text, file.name);
      return c.json({ analysis });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post('/api/resume/match', async (c) => {
    const body = (await c.req.json()) as {
      rawText: string;
      skills: string[];
      roles: string[];
      filters?: JobSearchFilters;
    };
    const candidates = repos.queryJobs({ ...(body.filters ?? {}), limit: 500 });
    const ranked = rankJobsForResume(candidates, {
      rawText: body.rawText || '',
      skills: body.skills || [],
      roles: body.roles || [],
    });
    return c.json({ jobs: ranked });
  });

  app.post('/api/scrape/live', async (c) => {
    try {
      const body = (await c.req.json()) as { query?: string; location?: string; sources?: SourceId[] };
      const run = coordinator.startLiveSearch({
        query: body.query || '',
        location: body.location,
        sources: body.sources,
      });
      return c.json({ run }, 202);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 409);
    }
  });

  app.post('/api/scrape/update-db', async (c) => {
    try {
      const body = (await c.req.json().catch(() => ({}))) as { sources?: SourceId[] };
      const run = coordinator.startUpdateDb(body.sources);
      return c.json({ run }, 202);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 409);
    }
  });

  app.post('/api/scrape/cancel', (c) => {
    return c.json({ cancelled: coordinator.cancelCurrent() });
  });

  app.get('/api/scrape/runs', (c) => {
    return c.json({ activeRun: coordinator.getActiveRun(), runs: repos.listScrapeRuns(15) });
  });

  app.get('/api/scrape/stream', (c) => {
    return streamSSE(c, async (stream) => {
      const unsubscribe = coordinator.subscribe((run) => {
        void stream.writeSSE({ event: 'scrape', data: JSON.stringify(run) });
      });
      const heartbeat = setInterval(() => {
        void stream.writeSSE({ event: 'ping', data: 'ok' });
      }, 15_000);

      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          clearInterval(heartbeat);
          unsubscribe();
          resolve();
        });
      });
    });
  });

  app.get('/api/saved', (c) => c.json({ jobs: repos.listSavedJobs() }));

  app.put('/api/saved/:jobId', async (c) => {
    const body = (await c.req.json()) as { status: SavedStatus; notes?: string };
    repos.saveJob(c.req.param('jobId'), body.status, body.notes ?? '');
    return c.json({ ok: true });
  });

  app.delete('/api/saved/:jobId', (c) => {
    repos.unsaveJob(c.req.param('jobId'));
    return c.json({ ok: true });
  });

  app.get('/api/blocked', (c) => c.json({ companies: repos.listBlockedCompanies() }));

  app.post('/api/blocked', async (c) => {
    const body = (await c.req.json()) as { displayName: string; reason?: string };
    if (!body.displayName?.trim()) return c.json({ error: 'displayName is required' }, 400);
    const company = repos.blockCompany(body.displayName, body.reason ?? '');
    return c.json({ company }, 201);
  });

  app.delete('/api/blocked/:companyNormalized', (c) => {
    repos.unblockCompany(decodeURIComponent(c.req.param('companyNormalized')));
    return c.json({ ok: true });
  });

  app.get('/api/settings', (c) => {
    return c.json({
      settings: repos.getSettings(),
      detectedBrowsers: detectLocalBrowsers(),
    });
  });

  app.put('/api/settings', async (c) => {
    const patch = (await c.req.json()) as Partial<AppSettings>;
    return c.json({ settings: repos.updateSettings(patch) });
  });

  // Production static frontend serving when dist/web exists
  const webDist = path.resolve(process.cwd(), 'dist/web');
  if (fs.existsSync(webDist)) {
    app.use('/*', serveStatic({ root: './dist/web' }));
    app.get('*', (c) => c.html(fs.readFileSync(path.join(webDist, 'index.html'), 'utf8')));
  }

  return app;
}
