import { describe, expect, it } from 'vitest';
import { createDatabase } from '../src/server/db/database.js';
import { createRepositories, type Repositories } from '../src/server/db/repositories.js';
import { ScrapeCoordinator } from '../src/server/services/scrape-coordinator.js';
import { createApp } from '../src/server/app.js';
import type { JobSourceAdapter } from '../src/server/scrapers/types.js';
import { ALL_SOURCES, SOURCE_META, type AppSettings, type ScrapeRun, type SourceId } from '../src/shared/types.js';

function makeStubRegistry(
  overrides: Partial<Record<SourceId, JobSourceAdapter['search']>> = {}
): Record<SourceId, JobSourceAdapter> {
  const stub = (id: SourceId): JobSourceAdapter => ({
    id,
    kind: SOURCE_META[id].kind,
    async search(query, ctx) {
      if (overrides[id]) {
        return overrides[id]!(query, ctx);
      }
      if (id === 'remotive') {
        return {
          source: id,
          status: 'ok',
          jobs: [
            {
              source: 'remotive',
              sourceUrl: 'https://remotive.com/jobs/1',
              title: `${query.query || 'Frontend'} Engineer`,
              company: 'Acme Global',
              locationRaw: 'Worldwide',
              workModeHint: 'remote_worldwide',
              description: 'React, TypeScript, and Tailwind CSS role. '.repeat(12),
              tags: ['React', 'TypeScript'],
              postedAt: new Date().toISOString(),
            },
          ],
        };
      }
      return { source: id, status: 'ok', jobs: [] };
    },
  });

  const reg = {} as Record<SourceId, JobSourceAdapter>;
  for (const id of ALL_SOURCES) {
    reg[id] = stub(id);
  }
  return reg;
}

function waitForRunCompletion(
  coordinator: ScrapeCoordinator,
  repos: Repositories,
  runId: string
): Promise<ScrapeRun> {
  const existing = repos.listScrapeRuns(20).find((r) => r.id === runId);
  if (existing && existing.status !== 'running') {
    return Promise.resolve(existing);
  }
  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | undefined;

    const finish = (run: ScrapeRun) => {
      if (settled) return;
      settled = true;
      unsubscribe?.();
      resolve(run);
    };

    unsubscribe = coordinator.subscribe((run) => {
      if (run.id === runId && run.status !== 'running') {
        finish(run);
      }
    });

    const latest = repos.listScrapeRuns(20).find((r) => r.id === runId);
    if (latest && latest.status !== 'running') {
      finish(latest);
    }
  });
}

function setupTestServer(overrides: Partial<Record<SourceId, JobSourceAdapter['search']>> = {}) {
  const db = createDatabase(':memory:');
  const repos = createRepositories(db);
  const coordinator = new ScrapeCoordinator(repos, makeStubRegistry(overrides));
  const app = createApp({ repos, coordinator });
  return { db, repos, coordinator, app };
}

describe('Hono API routes & ScrapeCoordinator', () => {
  it('runs a live scrape, queries/gets jobs, matches resume, saves/deletes, and blocks/unblocks companies', async () => {
    const { db, repos, coordinator, app } = setupTestServer();
    try {
      const scrapeRes = await app.request('/api/scrape/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'Frontend', sources: ['remotive', 'remotive'] }),
      });
      expect(scrapeRes.status).toBe(202);
      const { run } = (await scrapeRes.json()) as { run: ScrapeRun };
      // Deduplicates repeated sources
      expect(run.sources.map((s) => s.source)).toEqual(['remotive']);

      const completed = await waitForRunCompletion(coordinator, repos, run.id);
      expect(completed.status).toBe('completed');

      // Query jobs & check invalid numeric params
      const badScoreRes = await app.request('/api/jobs?minLegitScore=not-a-number');
      expect(badScoreRes.status).toBe(400);
      const badDaysRes = await app.request('/api/jobs?postedWithinDays=Infinity');
      expect(badDaysRes.status).toBe(400);
      const hugeDaysRes = await app.request('/api/jobs?postedWithinDays=99999');
      expect(hugeDaysRes.status).toBe(400);
      const negativeDaysRes = await app.request('/api/jobs?postedWithinDays=-1');
      expect(negativeDaysRes.status).toBe(400);

      const jobsRes = await app.request('/api/jobs?workModes=remote_worldwide');
      expect(jobsRes.status).toBe(200);
      const { jobs } = (await jobsRes.json()) as { jobs: Array<{ id: string; title: string; company: string }> };
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.title).toBe('Frontend Engineer');

      // GET /api/jobs/:id (200 & 404)
      const jobDetailRes = await app.request(`/api/jobs/${jobs[0]!.id}`);
      expect(jobDetailRes.status).toBe(200);
      const jobDetail = (await jobDetailRes.json()) as { job: { id: string; title: string } };
      expect(jobDetail.job.id).toBe(jobs[0]!.id);

      const missingJobRes = await app.request('/api/jobs/nonexistent-id');
      expect(missingJobRes.status).toBe(404);

      // Match against resume + validate malformed payload
      const badMatchRes = await app.request('/api/resume/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid json',
      });
      expect(badMatchRes.status).toBe(400);

      const invalidMatchFieldsRes = await app.request('/api/resume/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: 123, skills: 'React', roles: [] }),
      });
      expect(invalidMatchFieldsRes.status).toBe(400);

      const invalidNestedFiltersRes = await app.request('/api/resume/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: 'Frontend Engineer',
          skills: ['React'],
          roles: ['Frontend Developer'],
          filters: { workModes: ['teleport'], postedWithinDays: 99999 },
        }),
      });
      expect(invalidNestedFiltersRes.status).toBe(400);

      const badNestedBooleanRes = await app.request('/api/resume/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: 'Frontend Engineer',
          skills: ['React'],
          roles: ['Frontend Developer'],
          filters: { hideFlagged: 'yes' },
        }),
      });
      expect(badNestedBooleanRes.status).toBe(400);

      const matchRes = await app.request('/api/resume/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: 'Frontend Engineer skilled in React and TypeScript',
          skills: ['React', 'TypeScript'],
          roles: ['Frontend Developer'],
          filters: {},
        }),
      });
      expect(matchRes.status).toBe(200);
      const matched = (await matchRes.json()) as { jobs: Array<{ matchScore?: number }> };
      expect(matched.jobs[0]?.matchScore).toBeGreaterThan(50);

      // PUT /api/saved/:jobId validation, 404, 200, GET & DELETE /api/saved/:jobId
      const invalidSaveStatusRes = await app.request(`/api/saved/${jobs[0]!.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'bogus' }),
      });
      expect(invalidSaveStatusRes.status).toBe(400);

      const missingSaveJobRes = await app.request('/api/saved/missing-job-id', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'saved' }),
      });
      expect(missingSaveJobRes.status).toBe(404);

      const saveRes = await app.request(`/api/saved/${jobs[0]!.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'saved', notes: 'Looks legit' }),
      });
      expect(saveRes.status).toBe(200);

      const savedListRes = await app.request('/api/saved');
      const savedList = (await savedListRes.json()) as { jobs: Array<{ id: string }> };
      expect(savedList.jobs).toHaveLength(1);

      const unsaveRes = await app.request(`/api/saved/${jobs[0]!.id}`, { method: 'DELETE' });
      expect(unsaveRes.status).toBe(200);
      const afterUnsave = (await (await app.request('/api/saved')).json()) as { jobs: unknown[] };
      expect(afterUnsave.jobs).toHaveLength(0);

      // Block company hides it from /api/jobs; validate bad input; unblock including '%' in name
      const badBlockRes = await app.request('/api/blocked', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: '   ' }),
      });
      expect(badBlockRes.status).toBe(400);

      const suffixOnlyBlockRes = await app.request('/api/blocked', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'PT.' }),
      });
      expect(suffixOnlyBlockRes.status).toBe(400);

      const punctOnlyBlockRes = await app.request('/api/blocked', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: '...' }),
      });
      expect(punctOnlyBlockRes.status).toBe(400);

      await app.request('/api/blocked', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Acme Global', reason: 'Test' }),
      });
      const afterBlockRes = await app.request('/api/jobs');
      const afterBlock = (await afterBlockRes.json()) as { jobs: unknown[] };
      expect(afterBlock.jobs).toHaveLength(0);

      const blockPercentRes = await app.request('/api/blocked', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Acme 100% Studios', reason: 'Special char test' }),
      });
      expect(blockPercentRes.status).toBe(201);
      const blockedPayload = (await blockPercentRes.json()) as {
        company: { companyNormalized: string };
      };
      expect(blockedPayload.company.companyNormalized).toBe('acme 100% studios');

      const unblockPercentRes = await app.request(
        `/api/blocked/${encodeURIComponent(blockedPayload.company.companyNormalized)}`,
        { method: 'DELETE' }
      );
      expect(unblockPercentRes.status).toBe(200);
      const blockedAfterDelete = (await (await app.request('/api/blocked')).json()) as {
        companies: Array<{ companyNormalized: string }>;
      };
      expect(blockedAfterDelete.companies.some((c) => c.companyNormalized === 'acme 100% studios')).toBe(false);
    } finally {
      db.close();
    }
  });

  it('isolates throwing adapters and failing subscribers while completing the run', async () => {
    const { db, repos, coordinator, app } = setupTestServer({
      remoteok: async () => {
        throw new Error('Network timeout');
      },
    });
    try {
      coordinator.subscribe(() => {
        throw new Error('Subscriber crashed');
      });

      const scrapeRes = await app.request('/api/scrape/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'Backend', sources: ['remoteok', 'remotive'] }),
      });
      expect(scrapeRes.status).toBe(202);
      const { run } = (await scrapeRes.json()) as { run: ScrapeRun };

      const finished = await waitForRunCompletion(coordinator, repos, run.id);
      expect(finished.status).toBe('completed');
      expect(finished.jobsFound).toBe(1);
      expect(finished.jobsNew).toBe(1);

      const remoteokSummary = finished.sources.find((s) => s.source === 'remoteok');
      const remotiveSummary = finished.sources.find((s) => s.source === 'remotive');
      expect(remoteokSummary?.status).toBe('error');
      expect(remoteokSummary?.message).toBe('Network timeout');
      expect(remotiveSummary?.status).toBe('ok');
      expect(remotiveSummary?.inserted).toBe(1);
    } finally {
      db.close();
    }
  });

  it('enforces 409 on concurrent scrapes, 400 on invalid payloads, supports cancel, and lists runs', async () => {
    let releaseSlowAdapter: (() => void) | undefined;
    const { db, repos, coordinator, app } = setupTestServer({
      remotive: async (_query, ctx) => {
        await new Promise<void>((resolve) => {
          releaseSlowAdapter = resolve;
          ctx.signal.addEventListener('abort', () => resolve(), { once: true });
        });
        return { source: 'remotive', status: 'ok', jobs: [] };
      },
    });

    try {
      // Malformed JSON and invalid types must return 400, not 409
      const badJsonLive = await app.request('/api/scrape/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{broken',
      });
      expect(badJsonLive.status).toBe(400);

      const badQueryLive = await app.request('/api/scrape/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 42 }),
      });
      expect(badQueryLive.status).toBe(400);

      const badSourcesUpdate = await app.request('/api/scrape/update-db', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sources: ['unknown_board'] }),
      });
      expect(badSourcesUpdate.status).toBe(400);

      // Start first scrape
      const firstRes = await app.request('/api/scrape/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'Go', sources: ['remotive'] }),
      });
      expect(firstRes.status).toBe(202);
      const { run: firstRun } = (await firstRes.json()) as { run: ScrapeRun };

      // Concurrent live & update-db scrapes must return 409
      const conflictLive = await app.request('/api/scrape/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'Rust', sources: ['remoteok'] }),
      });
      expect(conflictLive.status).toBe(409);

      const conflictUpdate = await app.request('/api/scrape/update-db', {
        method: 'POST',
      });
      expect(conflictUpdate.status).toBe(409);

      // GET /api/scrape/runs shows activeRun
      const runsActiveRes = await app.request('/api/scrape/runs');
      expect(runsActiveRes.status).toBe(200);
      const runsActive = (await runsActiveRes.json()) as { activeRun: ScrapeRun | null; runs: ScrapeRun[] };
      expect(runsActive.activeRun?.id).toBe(firstRun.id);
      expect(runsActive.runs.some((r) => r.id === firstRun.id)).toBe(true);

      // Cancel active scrape
      const cancelRes = await app.request('/api/scrape/cancel', { method: 'POST' });
      expect(cancelRes.status).toBe(200);
      expect(await cancelRes.json()).toEqual({ cancelled: true });

      const runsAfterCancel = (await (await app.request('/api/scrape/runs')).json()) as {
        activeRun: ScrapeRun | null;
        runs: ScrapeRun[];
      };
      expect(runsAfterCancel.activeRun).toBeNull();
      expect(runsAfterCancel.runs.find((r) => r.id === firstRun.id)?.status).toBe('cancelled');

      // Starting another run immediately after cancel works and old run settling doesn't clobber it
      const nextRes = await app.request('/api/scrape/update-db', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sources: ['remoteok'] }),
      });
      expect(nextRes.status).toBe(202);
      const { run: nextRun } = (await nextRes.json()) as { run: ScrapeRun };

      releaseSlowAdapter?.();
      const nextCompleted = await waitForRunCompletion(coordinator, repos, nextRun.id);
      expect(nextCompleted.status).toBe('completed');

      const finalRuns = repos.listScrapeRuns(10);
      expect(finalRuns.find((r) => r.id === firstRun.id)?.status).toBe('cancelled');
    } finally {
      releaseSlowAdapter?.();
      db.close();
    }
  });

  it('analyzes multipart .txt resume uploads and rejects missing or oversized files', async () => {
    const { db, app } = setupTestServer();
    try {
      const missingRes = await app.request('/api/resume/analyze', {
        method: 'POST',
        body: new FormData(),
      });
      expect(missingRes.status).toBe(400);

      const form = new FormData();
      form.append(
        'file',
        new File(['Senior Frontend Developer experienced in React, TypeScript, and Node.js'], 'resume.txt', {
          type: 'text/plain',
        })
      );
      const okRes = await app.request('/api/resume/analyze', {
        method: 'POST',
        body: form,
      });
      expect(okRes.status).toBe(200);
      const { analysis } = (await okRes.json()) as {
        analysis: { filename: string; extractedSkills: string[]; rawText: string };
      };
      expect(analysis.filename).toBe('resume.txt');
      expect(analysis.extractedSkills).toEqual(expect.arrayContaining(['React', 'TypeScript']));

      const hugeForm = new FormData();
      hugeForm.append(
        'file',
        new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'huge.txt', { type: 'text/plain' })
      );
      const tooLargeRes = await app.request('/api/resume/analyze', {
        method: 'POST',
        body: hugeForm,
      });
      expect(tooLargeRes.status).toBe(413);
    } finally {
      db.close();
    }
  });

  it('reads, validates, and updates settings, and handles SSE stream disconnects cleanly', async () => {
    const { db, repos, coordinator, app } = setupTestServer();
    try {
      const getRes = await app.request('/api/settings');
      expect(getRes.status).toBe(200);
      const initial = (await getRes.json()) as {
        settings: { browser: string; headless: boolean };
        detectedBrowsers: { chrome: string | null; firefox: string | null };
      };
      expect(initial.settings.browser).toBe('chrome');
      expect(initial.detectedBrowsers).toHaveProperty('chrome');
      expect(initial.detectedBrowsers).toHaveProperty('firefox');

      const badJsonSettings = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: 'not-json',
      });
      expect(badJsonSettings.status).toBe(400);

      const badBrowserSettings = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ browser: 'safari' }),
      });
      expect(badBrowserSettings.status).toBe(400);

      const putRes = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ browser: 'firefox', headless: false, watchlistKeywords: ['typescript'] }),
      });
      expect(putRes.status).toBe(200);
      const updated = (await putRes.json()) as {
        settings: { browser: string; headless: boolean; watchlistKeywords: string[] };
      };
      expect(updated.settings.browser).toBe('firefox');
      expect(updated.settings.headless).toBe(false);
      expect(updated.settings.watchlistKeywords).toEqual(['typescript']);

      // SSE stream receives events and cleans up on cancel
      const sseRes = await app.request('/api/scrape/stream');
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

      const liveRes = await app.request('/api/scrape/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'SSE', sources: ['remotive'] }),
      });
      expect(liveRes.status).toBe(202);
      const { run } = (await liveRes.json()) as { run: ScrapeRun };

      const reader = sseRes.body!.getReader();
      const firstChunk = await reader.read();
      const text = new TextDecoder().decode(firstChunk.value);
      expect(text).toContain('event: scrape');
      await reader.cancel();

      await waitForRunCompletion(coordinator, repos, run.id);
    } finally {
      db.close();
    }
  });

  it('triggers onShutdown callback via POST /api/server/shutdown', async () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);
    const coordinator = new ScrapeCoordinator(repos, makeStubRegistry());
    let shutdownCalled = false;
    const app = createApp({
      repos,
      coordinator,
      onShutdown: () => {
        shutdownCalled = true;
      },
    });
    try {
      const res = await app.request('/api/server/shutdown', { method: 'POST' });
      expect(res.status).toBe(200);
      await new Promise((r) => setTimeout(r, 200));
      expect(shutdownCalled).toBe(true);
    } finally {
      db.close();
    }
  });

  it('validates and persists liveSearchMaxPages, updateDbMaxPages, and linkedinRegions via PUT /api/settings', async () => {
    const { db, app } = setupTestServer();
    try {
      const invalidPayloads: unknown[] = [
        { liveSearchMaxPages: 99 },
        { liveSearchMaxPages: 0 },
        { liveSearchMaxPages: 2.5 },
        { liveSearchMaxPages: '3' },
        { updateDbMaxPages: 0 },
        { updateDbMaxPages: 6 },
        { updateDbMaxPages: 1.5 },
        { updateDbMaxPages: '2' },
        { linkedinRegions: [] },
        { linkedinRegions: ['europe'] },
        { linkedinRegions: 'indonesia' },
        { linkedinRegions: [123] },
      ];

      for (const payload of invalidPayloads) {
        const res = await app.request('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        expect(res.status, `expected 400 for ${JSON.stringify(payload)}`).toBe(400);
      }

      const ok = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          liveSearchMaxPages: 3,
          updateDbMaxPages: 4,
          linkedinRegions: ['indonesia'],
        }),
      });
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { settings: AppSettings };
      expect(body.settings.liveSearchMaxPages).toBe(3);
      expect(body.settings.updateDbMaxPages).toBe(4);
      expect(body.settings.linkedinRegions).toEqual(['indonesia']);

      const deduped = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          liveSearchMaxPages: 1,
          updateDbMaxPages: 5,
          linkedinRegions: ['indonesia', 'indonesia', 'worldwide_remote'],
        }),
      });
      expect(deduped.status).toBe(200);
      const dedupedBody = (await deduped.json()) as { settings: AppSettings };
      expect(dedupedBody.settings.liveSearchMaxPages).toBe(1);
      expect(dedupedBody.settings.updateDbMaxPages).toBe(5);
      expect(dedupedBody.settings.linkedinRegions).toEqual(['indonesia', 'worldwide_remote']);

      const persistedRes = await app.request('/api/settings');
      expect(persistedRes.status).toBe(200);
      const persisted = (await persistedRes.json()) as { settings: AppSettings };
      expect(persisted.settings.liveSearchMaxPages).toBe(1);
      expect(persisted.settings.updateDbMaxPages).toBe(5);
      expect(persisted.settings.linkedinRegions).toEqual(['indonesia', 'worldwide_remote']);
    } finally {
      db.close();
    }
  });

  it('validates and passes location through POST /api/scrape/live to the adapter', async () => {
    let observedLocation: string | undefined;
    const { db, repos, coordinator, app } = setupTestServer({
      linkedin: async (query) => {
        observedLocation = query.location;
        return { source: 'linkedin', status: 'ok', jobs: [] };
      },
    });
    try {
      const invalidRes = await app.request('/api/scrape/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'analyst', location: 123, sources: ['linkedin'] }),
      });
      expect(invalidRes.status).toBe(400);

      const validRes = await app.request('/api/scrape/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'analyst', location: 'Singapore', sources: ['linkedin'] }),
      });
      expect(validRes.status).toBe(202);
      const { run } = (await validRes.json()) as { run: ScrapeRun };

      const finished = await waitForRunCompletion(coordinator, repos, run.id);
      expect(finished.status).toBe('completed');
      expect(observedLocation).toBe('Singapore');
    } finally {
      db.close();
    }
  });
});
