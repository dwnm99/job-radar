import fs from 'node:fs';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { serveStatic } from '@hono/node-server/serve-static';
import {
  ALL_SOURCES,
  type AppSettings,
  type JobSearchFilters,
  type SavedStatus,
  type SourceId,
  type WorkMode,
} from '../shared/types.js';
import type { Repositories } from './db/repositories.js';
import { ScrapeConflictError, type ScrapeCoordinator } from './services/scrape-coordinator.js';
import { detectLocalBrowsers } from './scrapers/browser.js';
import { extractResumeText } from './services/resume-parser.js';
import { analyzeResumeText, rankJobsForResume } from './services/resume-matcher.js';

const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const VALID_SOURCES = new Set<string>(ALL_SOURCES);
const VALID_SAVED_STATUSES = new Set<string>(['saved', 'applied', 'interview', 'rejected']);

function parseCsv<T extends string>(val: string | undefined): T[] | undefined {
  if (!val) return undefined;
  const list = val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean) as T[];
  return list.length > 0 ? list : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isValidSourceList(value: unknown): value is SourceId[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && VALID_SOURCES.has(item));
}

function parseOptionalFiniteNumber(raw: string | undefined): { value: number | undefined; valid: boolean } {
  if (raw === undefined || raw.trim() === '') {
    return { value: undefined, valid: true };
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? { value: parsed, valid: true } : { value: undefined, valid: false };
}

async function readJsonObject(
  c: Context,
  options: { allowEmpty?: boolean } = {}
): Promise<Record<string, unknown> | null> {
  try {
    const raw = await c.req.text();
    if (!raw.trim()) {
      return options.allowEmpty ? {} : null;
    }
    const parsed: unknown = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function validateSettingsPatch(
  body: Record<string, unknown>
): { ok: true; patch: Partial<AppSettings> } | { ok: false; error: string } {
  const patch: Partial<AppSettings> = {};
  if (body.browser !== undefined) {
    if (body.browser !== 'chrome' && body.browser !== 'firefox') {
      return { ok: false, error: 'browser must be chrome or firefox' };
    }
    patch.browser = body.browser;
  }
  if (body.browserExecutablePath !== undefined) {
    if (typeof body.browserExecutablePath !== 'string') {
      return { ok: false, error: 'browserExecutablePath must be a string' };
    }
    patch.browserExecutablePath = body.browserExecutablePath;
  }
  if (body.headless !== undefined) {
    if (typeof body.headless !== 'boolean') {
      return { ok: false, error: 'headless must be a boolean' };
    }
    patch.headless = body.headless;
  }
  if (body.enabledSources !== undefined) {
    if (!isValidSourceList(body.enabledSources)) {
      return { ok: false, error: 'enabledSources must be an array of valid source IDs' };
    }
    patch.enabledSources = body.enabledSources;
  }
  if (body.watchlistKeywords !== undefined) {
    if (!isStringArray(body.watchlistKeywords)) {
      return { ok: false, error: 'watchlistKeywords must be an array of strings' };
    }
    patch.watchlistKeywords = body.watchlistKeywords;
  }
  return { ok: true, patch };
}

export function createApp(deps: { repos: Repositories; coordinator: ScrapeCoordinator }) {
  const { repos, coordinator } = deps;
  const app = new Hono();

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.get('/api/jobs', (c) => {
    const minLegit = parseOptionalFiniteNumber(c.req.query('minLegitScore'));
    if (!minLegit.valid) {
      return c.json({ error: 'minLegitScore must be a finite number' }, 400);
    }
    const postedWithin = parseOptionalFiniteNumber(c.req.query('postedWithinDays'));
    if (!postedWithin.valid) {
      return c.json({ error: 'postedWithinDays must be a finite number' }, 400);
    }

    const filters: JobSearchFilters = {
      q: c.req.query('q'),
      workModes: parseCsv<WorkMode>(c.req.query('workModes')),
      country: c.req.query('country') || undefined,
      city: c.req.query('city') || undefined,
      minLegitScore: minLegit.value,
      hideFlagged: c.req.query('hideFlagged') === 'true',
      hideStale: c.req.query('hideStale') === 'true',
      sources: parseCsv<SourceId>(c.req.query('sources')),
      postedWithinDays: postedWithin.value,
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
      if (file.size > MAX_RESUME_BYTES) {
        return c.json({ error: 'Resume file exceeds 10 MB limit' }, 413);
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      if (buffer.byteLength > MAX_RESUME_BYTES) {
        return c.json({ error: 'Resume file exceeds 10 MB limit' }, 413);
      }
      const text = await extractResumeText(buffer, file.name);
      if (!text) return c.json({ error: 'Could not extract readable text from resume' }, 400);
      const analysis = analyzeResumeText(text, file.name);
      return c.json({ analysis });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to parse resume';
      return c.json({ error: message }, 400);
    }
  });

  app.post('/api/resume/match', async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    if (typeof body.rawText !== 'string') {
      return c.json({ error: 'rawText must be a string' }, 400);
    }
    if (!isStringArray(body.skills)) {
      return c.json({ error: 'skills must be an array of strings' }, 400);
    }
    if (!isStringArray(body.roles)) {
      return c.json({ error: 'roles must be an array of strings' }, 400);
    }
    if (body.filters !== undefined && !isPlainObject(body.filters)) {
      return c.json({ error: 'filters must be an object' }, 400);
    }

    const filters = (body.filters as JobSearchFilters | undefined) ?? {};
    const candidates = repos.queryJobs({ ...filters, limit: 500 });
    const ranked = rankJobsForResume(candidates, {
      rawText: body.rawText,
      skills: body.skills,
      roles: body.roles,
    });
    return c.json({ jobs: ranked });
  });

  app.post('/api/scrape/live', async (c) => {
    const body = await readJsonObject(c, { allowEmpty: true });
    if (!body) {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    if (body.query !== undefined && typeof body.query !== 'string') {
      return c.json({ error: 'query must be a string' }, 400);
    }
    if (body.location !== undefined && typeof body.location !== 'string') {
      return c.json({ error: 'location must be a string' }, 400);
    }
    if (body.sources !== undefined && !isValidSourceList(body.sources)) {
      return c.json({ error: 'sources must be an array of valid source IDs' }, 400);
    }

    try {
      const run = coordinator.startLiveSearch({
        query: body.query ?? '',
        location: body.location,
        sources: body.sources,
      });
      return c.json({ run }, 202);
    } catch (err) {
      if (err instanceof ScrapeConflictError) {
        return c.json({ error: err.message }, 409);
      }
      throw err;
    }
  });

  app.post('/api/scrape/update-db', async (c) => {
    const body = await readJsonObject(c, { allowEmpty: true });
    if (!body) {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    if (body.sources !== undefined && !isValidSourceList(body.sources)) {
      return c.json({ error: 'sources must be an array of valid source IDs' }, 400);
    }

    try {
      const run = coordinator.startUpdateDb(body.sources);
      return c.json({ run }, 202);
    } catch (err) {
      if (err instanceof ScrapeConflictError) {
        return c.json({ error: err.message }, 409);
      }
      throw err;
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
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      let unsubscribe: (() => void) | undefined;
      let resolveDone: (() => void) | undefined;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (heartbeat !== undefined) {
          clearInterval(heartbeat);
          heartbeat = undefined;
        }
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = undefined;
        }
        resolveDone?.();
      };

      stream.onAbort(cleanup);

      try {
        if (stream.aborted) {
          cleanup();
          return;
        }

        unsubscribe = coordinator.subscribe((run) => {
          if (closed) return;
          void stream.writeSSE({ event: 'scrape', data: JSON.stringify(run) }).catch(() => cleanup());
        });

        heartbeat = setInterval(() => {
          if (closed) return;
          void stream.writeSSE({ event: 'ping', data: 'ok' }).catch(() => cleanup());
        }, 15_000);

        await new Promise<void>((resolve) => {
          resolveDone = resolve;
          if (closed || stream.aborted) {
            cleanup();
          }
        });
      } finally {
        cleanup();
      }
    });
  });

  app.get('/api/saved', (c) => c.json({ jobs: repos.listSavedJobs() }));

  app.put('/api/saved/:jobId', async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    if (typeof body.status !== 'string' || !VALID_SAVED_STATUSES.has(body.status)) {
      return c.json({ error: 'status must be one of saved, applied, interview, rejected' }, 400);
    }
    if (body.notes !== undefined && typeof body.notes !== 'string') {
      return c.json({ error: 'notes must be a string' }, 400);
    }

    const jobId = c.req.param('jobId');
    if (!repos.getJobById(jobId)) {
      return c.json({ error: 'Job not found' }, 404);
    }

    repos.saveJob(jobId, body.status as SavedStatus, body.notes ?? '');
    return c.json({ ok: true });
  });

  app.delete('/api/saved/:jobId', (c) => {
    repos.unsaveJob(c.req.param('jobId'));
    return c.json({ ok: true });
  });

  app.get('/api/blocked', (c) => c.json({ companies: repos.listBlockedCompanies() }));

  app.post('/api/blocked', async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    if (typeof body.displayName !== 'string' || body.displayName.trim().length === 0) {
      return c.json({ error: 'displayName is required' }, 400);
    }
    if (body.reason !== undefined && typeof body.reason !== 'string') {
      return c.json({ error: 'reason must be a string' }, 400);
    }
    const company = repos.blockCompany(body.displayName, body.reason ?? '');
    return c.json({ company }, 201);
  });

  app.delete('/api/blocked/:companyNormalized', (c) => {
    repos.unblockCompany(c.req.param('companyNormalized'));
    return c.json({ ok: true });
  });

  app.get('/api/settings', (c) => {
    return c.json({
      settings: repos.getSettings(),
      detectedBrowsers: detectLocalBrowsers(),
    });
  });

  app.put('/api/settings', async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const validated = validateSettingsPatch(body);
    if (!validated.ok) {
      return c.json({ error: validated.error }, 400);
    }
    return c.json({ settings: repos.updateSettings(validated.patch) });
  });

  // Production static frontend serving when dist/web exists
  const webDist = path.resolve(process.cwd(), 'dist/web');
  const indexHtml = path.join(webDist, 'index.html');
  if (fs.existsSync(webDist)) {
    const staticMiddleware = serveStatic({ root: './dist/web' });
    app.use('/*', async (c, next) => {
      if (c.req.path === '/api' || c.req.path.startsWith('/api/')) {
        return next();
      }
      return staticMiddleware(c, next);
    });
    app.get('*', (c, next) => {
      if (c.req.path === '/api' || c.req.path.startsWith('/api/') || !fs.existsSync(indexHtml)) {
        return next();
      }
      return c.html(fs.readFileSync(indexHtml, 'utf8'));
    });
  }

  return app;
}
