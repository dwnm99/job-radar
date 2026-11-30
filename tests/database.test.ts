import { describe, expect, it } from 'vitest';
import { createDatabase } from '../src/server/db/database.js';
import { createRepositories } from '../src/server/db/repositories.js';
import type { RawJob } from '../src/shared/types.js';

const sampleJobs: RawJob[] = [
  {
    source: 'glints',
    sourceUrl: 'https://glints.com/id/opportunities/jobs/1',
    title: 'Frontend Engineer',
    company: 'PT Contoh Teknologi',
    locationRaw: 'Jakarta Selatan (Hybrid)',
    salaryText: 'Rp 15 - 22 juta',
    description: 'Build React and TypeScript web applications with our product team. '.repeat(8),
    tags: ['React', 'TypeScript'],
    postedAt: new Date().toISOString(),
  },
  {
    source: 'remotive',
    sourceUrl: 'https://remotive.com/remote-jobs/2',
    title: 'Data Analyst',
    company: 'Global Analytics Inc',
    locationRaw: 'Worldwide',
    workModeHint: 'remote_worldwide',
    description: 'Analyze SQL datasets and build dashboards for global teams. '.repeat(8),
    tags: ['SQL', 'Python'],
    postedAt: new Date().toISOString(),
  },
  {
    source: 'glints',
    sourceUrl: 'https://glints.com/id/opportunities/jobs/3',
    title: 'Admin Online',
    company: 'Shady Corp',
    locationRaw: 'Surabaya',
    description: 'Penghasilan tidak terbatas, biaya administrasi awal, hubungi WA 08123456789',
    tags: [],
    postedAt: new Date().toISOString(),
  },
];

describe('SQLite repositories', () => {
  it('upserts deduplicated jobs and filters by workMode, city, legit score, and blocklist', () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);

    const first = repos.upsertJobs(sampleJobs);
    expect(first.inserted).toBe(3);

    // Re-upserting same jobs should not duplicate
    const second = repos.upsertJobs(sampleJobs);
    expect(second.inserted).toBe(0);

    // Default query hides flagged jobs (< 40) when hideFlagged = true
    const legitOnly = repos.queryJobs({ hideFlagged: true });
    expect(legitOnly).toHaveLength(2);

    // Filter by hybrid + Jakarta
    const jakartaHybrid = repos.queryJobs({ workModes: ['hybrid'], city: 'Jakarta' });
    expect(jakartaHybrid).toHaveLength(1);
    expect(jakartaHybrid[0]?.title).toBe('Frontend Engineer');

    // Filter by worldwide remote
    const remoteGlobal = repos.queryJobs({ workModes: ['remote_worldwide'] });
    expect(remoteGlobal).toHaveLength(1);
    expect(remoteGlobal[0]?.company).toBe('Global Analytics Inc');

    // Block company hides its listings
    repos.blockCompany('PT Contoh Teknologi', 'Test block');
    const afterBlock = repos.queryJobs({ hideFlagged: true });
    expect(afterBlock).toHaveLength(1);
    expect(afterBlock[0]?.company).toBe('Global Analytics Inc');

    // Bookmarking works
    const jobId = afterBlock[0]!.id;
    repos.saveJob(jobId, 'applied', 'Sent CV');
    const saved = repos.listSavedJobs();
    expect(saved).toHaveLength(1);
    expect(saved[0]?.savedStatus).toBe('applied');
    expect(saved[0]?.savedNotes).toBe('Sent CV');

    db.close();
  });

  it('reads and updates persisted app settings', () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);

    const initial = repos.getSettings();
    expect(initial.enabledSources).toHaveLength(8);

    const updated = repos.updateSettings({ browser: 'firefox', headless: false });
    expect(updated.browser).toBe('firefox');
    expect(updated.headless).toBe(false);
    expect(repos.getSettings().browser).toBe('firefox');

    db.close();
  });

  it('excludes jobs unseen for more than 14 days when hideStale is true', () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);

    repos.upsertJobs([sampleJobs[0]!]);
    const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('UPDATE jobs SET last_seen_at = ?, is_stale = 0').run(twentyDaysAgo);

    expect(repos.queryJobs({ hideStale: true })).toHaveLength(0);

    const visibleWhenShown = repos.queryJobs({ hideStale: false });
    expect(visibleWhenShown).toHaveLength(1);
    expect(visibleWhenShown[0]?.isStale).toBe(true);

    db.close();
  });

  it('rejects empty/suffix-only blocked company names and falls back to unknown on upsert', () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);

    expect(() => repos.blockCompany('PT.')).toThrow();
    expect(() => repos.blockCompany('...')).toThrow();

    const result = repos.upsertJobs([
      {
        source: 'remotive',
        sourceUrl: 'https://remotive.com/jobs/no-company',
        title: 'Backend Engineer',
        company: 'PT.',
        locationRaw: 'Worldwide',
        description: 'Build reliable backend APIs.',
        tags: ['Node.js'],
        postedAt: null,
      },
    ]);
    expect(result.inserted).toBe(1);
    const jobs = repos.queryJobs();
    expect(jobs[0]?.companyNormalized).toBe('unknown');

    db.close();
  });

  it('ranks FTS5 title matches ahead of description-only mentions, enforces word boundaries, and supports titleOnly', () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);
    const now = new Date().toISOString();
    const older = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();

    repos.upsertJobs([
      {
        source: 'remotive',
        sourceUrl: 'https://remotive.com/jobs/pm',
        title: 'Senior Product Manager',
        company: 'HighScore Corp',
        locationRaw: 'Worldwide',
        salaryMin: 120_000,
        salaryMax: 150_000,
        salaryCurrency: 'USD',
        description: 'Lead roadmap and collaborate with data analysts across teams. '.repeat(8),
        tags: ['Product'],
        postedAt: now,
      },
      {
        source: 'remotive',
        sourceUrl: 'https://remotive.com/jobs/da',
        title: 'Data Analyst',
        company: 'Metric Co',
        locationRaw: 'Worldwide',
        description: 'Build SQL reports and business intelligence dashboards.',
        tags: ['SQL'],
        postedAt: older,
      },
      {
        source: 'remotive',
        sourceUrl: 'https://remotive.com/jobs/build',
        title: 'Backend Builder',
        company: 'Infra Corp',
        locationRaw: 'Worldwide',
        description: 'We build systems through three phases.',
        tags: ['Go'],
        postedAt: now,
      },
    ]);

    // Searching "analyst" puts Data Analyst (title match) BEFORE Senior Product Manager (higher legit, description-only mention)
    const ranked = repos.queryJobs({ q: 'analyst' });
    expect(ranked.map((j) => j.title)).toEqual(['Data Analyst', 'Senior Product Manager']);

    // titleOnly excludes description-only mentions completely
    const titleOnly = repos.queryJobs({ q: 'analyst', titleOnly: true });
    expect(titleOnly.map((j) => j.title)).toEqual(['Data Analyst']);

    // Word-boundary FTS5 prevents "ui" matching "build" and "hr" matching "through/three"
    expect(repos.queryJobs({ q: 'ui' })).toHaveLength(0);
    expect(repos.queryJobs({ q: 'hr' })).toHaveLength(0);

    // Sort by newest puts more recent postings first
    const newest = repos.queryJobs({ sort: 'newest' });
    expect(newest[newest.length - 1]?.title).toBe('Data Analyst');

    // clearUnsavedJobs removes only un-bookmarked jobs and keeps FTS index synced
    const daId = titleOnly[0]!.id;
    repos.saveJob(daId, 'saved', 'Keep this');
    const deleted = repos.clearUnsavedJobs();
    expect(deleted).toBe(2);
    expect(repos.queryJobs()).toHaveLength(1);
    expect(repos.queryJobs({ q: 'analyst' }).map((j) => j.title)).toEqual(['Data Analyst']);
    expect(repos.queryJobs({ q: 'product' })).toHaveLength(0);

    db.close();
  });
});
