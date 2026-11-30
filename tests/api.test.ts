import { describe, expect, it } from 'vitest';
import { createDatabase } from '../src/server/db/database.js';
import { createRepositories } from '../src/server/db/repositories.js';
import { ScrapeCoordinator } from '../src/server/services/scrape-coordinator.js';
import { createApp } from '../src/server/app.js';
import type { JobSourceAdapter } from '../src/server/scrapers/types.js';
import type { SourceId } from '../src/shared/types.js';

function makeStubRegistry(): Record<SourceId, JobSourceAdapter> {
  const stub = (id: SourceId): JobSourceAdapter => ({
    id,
    kind: 'api',
    async search(query) {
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

  return {
    glints: stub('glints'),
    jobstreet: stub('jobstreet'),
    kalibrr: stub('kalibrr'),
    dealls: stub('dealls'),
    remotive: stub('remotive'),
    remoteok: stub('remoteok'),
    jobicy: stub('jobicy'),
    wwr: stub('wwr'),
  };
}

describe('Hono API routes & ScrapeCoordinator', () => {
  it('runs a live scrape, queries jobs, matches a resume, saves and blocks companies', async () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);
    const coordinator = new ScrapeCoordinator(repos, makeStubRegistry());
    const app = createApp({ repos, coordinator });

    // Trigger live search and wait briefly for stubbed adapters to finish
    const scrapeRes = await app.request('/api/scrape/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Frontend', sources: ['remotive'] }),
    });
    expect(scrapeRes.status).toBe(202);

    // Wait for background run completion
    await new Promise((r) => setTimeout(r, 80));

    // Query jobs
    const jobsRes = await app.request('/api/jobs?workModes=remote_worldwide');
    expect(jobsRes.status).toBe(200);
    const { jobs } = (await jobsRes.json()) as { jobs: Array<{ id: string; title: string; company: string }> };
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toBe('Frontend Engineer');

    // Match against resume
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

    // Save job
    const saveRes = await app.request(`/api/saved/${jobs[0]!.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'saved', notes: 'Looks legit' }),
    });
    expect(saveRes.status).toBe(200);

    // Block company hides it from /api/jobs
    await app.request('/api/blocked', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Acme Global', reason: 'Test' }),
    });
    const afterBlockRes = await app.request('/api/jobs');
    const afterBlock = (await afterBlockRes.json()) as { jobs: unknown[] };
    expect(afterBlock.jobs).toHaveLength(0);

    db.close();
  });
});
