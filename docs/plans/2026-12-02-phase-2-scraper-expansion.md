# Job Radar — Phase 2 Scraper Expansion & Reliability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Ponytail intensity: full. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expand `job-radar` from 8 to 14 job sources (adding LinkedIn dual-region Indonesia + Worldwide Remote, Tech in Asia, KitaLulus, Himalayas, Arbeitnow, and Working Nomads), introduce shared-browser execution, configurable multi-page pagination, and an existing-URL detail-enrichment cache, and fix missing descriptions and broken card parsers in Glints, JobStreet, Kalibrr, and Dealls.

**Architecture:** All scrapers implement the single `JobSourceAdapter` contract behind `ScrapeCoordinator`. Five of the six new sources run as lightweight HTTP/JSON/SSR adapters (`linkedin`, `techinasia`, `himalayas`, `arbeitnow`, `workingnomads`), while `kitalulus` joins the existing Indonesian browser adapters sharing one lazily-launched Playwright `Browser` per `ScrapeRun` (with isolated `BrowserContext` per source). SQLite `source_url` lookup skips detail-page fetches for URLs already stored with descriptions ≥ 250 chars, and `upsertJobs` preserves longer stored descriptions so skipped detail fetches never downgrade stored rows.

**Tech Stack:** TypeScript 5.8, Node 24 (`node:sqlite`, native `fetch`), Hono 4, `playwright-core` (local Chrome/Firefox), `cheerio`, React 19, Tailwind CSS v4, Vite 6, Vitest 3.

---

## Global Constraints

- **Path root:** `d:\Code\VibeCode\job-radar` — all paths below are relative to this root.
- **Module boundaries:** `src/shared/` has zero Node or browser-only imports. Frontend features under `src/web/features/*` import only from `src/shared/` and `src/web/shared/` — never from sibling features.
- **Shared helpers to reuse:** `stripHtml`, `decodeHtmlEntities`, `extractJsonLdJobPosting`, `extractJsonLdJobDescription`, `toIsoOrNull`, `matchesQueryText` in `src/server/scrapers/types.ts`; `detectChallengePage`, `withBrowserContext`, `enrichJobsFromDetailPages` in `src/server/scrapers/browser.ts`; `normalizeWorkModeAndLocation`, `normalizeCompanyName`, `parseSalaryRange`, `computeDedupeKey` in `src/shared/normalize.ts`.
- **Naming / ID rules:** Source IDs are lowercase alphanumeric (`glints`, `jobstreet`, `kalibrr`, `dealls`, `kitalulus`, `techinasia`, `linkedin`, `remotive`, `remoteok`, `jobicy`, `wwr`, `himalayas`, `arbeitnow`, `workingnomads`).
- **Polite scraping / no bypass:** Never bypass CAPTCHAs, Cloudflare challenges, or authwalls. Return `{ status: 'blocked', jobs: [], message }` immediately on page-1 challenges/429/999/authwall; stop pagination gracefully and keep earlier pages if page 2+ is rate-limited.
- **Design tokens:** Use existing CSS variables in `src/web/styles/tokens.css` (`var(--bg-surface)`, `var(--border-default)`, `var(--text-secondary)`, `var(--text-muted)`, `var(--accent-primary)`, etc.) — zero hardcoded hex colors.
- **Backward compatibility:** Existing `data/jobs.db` rows must load without manual migration; `getSettings()` merges defaults and auto-enables newly introduced Phase 2 sources once via `knownSources` without re-enabling sources the user previously disabled.
- **Copy & language:** English UI copy, comments, and docs (Indonesian keyword matching inside scrapers/parsers is preserved).
- **Verification commands:** `npm run typecheck`, `npm test`, `npm run build`.

---

## Data Model Reference

Existing types in `src/shared/types.ts` and `src/server/scrapers/types.ts` that this plan extends:

```ts
// src/shared/types.ts (current Phase 1 baseline)
export type SourceId =
  | 'glints' | 'jobstreet' | 'kalibrr' | 'dealls'
  | 'remotive' | 'remoteok' | 'jobicy' | 'wwr';

export type WorkMode = 'onsite' | 'hybrid' | 'remote_country' | 'remote_worldwide' | 'unknown';

export interface RawJob {
  source: SourceId;
  sourceUrl: string;
  title: string;
  company: string;
  locationRaw: string;
  workModeHint?: WorkMode;
  salaryText?: string;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  description: string;
  tags: string[];
  postedAt?: string | null;
}

export interface AppSettings {
  browser: 'chrome' | 'firefox';
  browserExecutablePath: string;
  headless: boolean;
  enabledSources: SourceId[];
  watchlistKeywords: string[];
}

// src/server/scrapers/types.ts (current Phase 1 baseline)
export interface ScrapeQuery {
  query: string;
  location?: string;
  maxResults?: number;
}

export interface AdapterContext {
  settings: AppSettings;
  signal: AbortSignal;
}

export interface AdapterResult {
  source: SourceId;
  status: 'ok' | 'blocked' | 'error';
  jobs: RawJob[];
  message?: string;
}

export interface JobSourceAdapter {
  id: SourceId;
  kind: 'api' | 'browser';
  search(query: ScrapeQuery, ctx: AdapterContext): Promise<AdapterResult>;
}
```

---

## Task 1: Shared Types, Settings Migration, DB URL Cache & Non-Destructive Upsert

**Files:**
- Modify: `src/shared/types.ts`
- Modify: `src/server/db/database.ts`
- Modify: `src/server/db/repositories.ts`
- Test: `tests/database.test.ts`

**Interfaces:**
- Consumes: existing `DatabaseSync` schema in `src/server/db/database.ts`.
- Produces:
  - Expanded `SourceId` (14 values), `ALL_SOURCES`, `SOURCE_META` with `region: 'Indonesia' | 'Global Remote' | 'Multi-Region'`.
  - `LinkedInRegion = 'indonesia' | 'worldwide_remote'`, `DEFAULT_LINKEDIN_REGIONS`.
  - Extended `AppSettings` (`liveSearchMaxPages`, `updateDbMaxPages`, `linkedinRegions`, `knownSources`).
  - `Repositories.getEnrichedUrls(urls: string[]): Set<string>`.
  - Non-destructive `Repositories.upsertJobs` keeping whichever description is longer.
  - Self-migrating `Repositories.getSettings()` for Phase 1 DBs.

- [ ] **Step 1: Write failing database tests for URL cache, non-destructive upsert, and Phase 1 → Phase 2 settings migration**

Append to `tests/database.test.ts`:

```ts
  it('returns only URLs with descriptions >= 250 chars from getEnrichedUrls and preserves longer descriptions on upsert', () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);
    const longDesc = 'Full detailed role description. '.repeat(15); // > 250 chars

    repos.upsertJobs([
      {
        source: 'glints',
        sourceUrl: 'https://glints.com/id/opportunities/jobs/data-analyst/full-1',
        title: 'Data Analyst',
        company: 'PT Maju',
        locationRaw: 'Jakarta',
        description: longDesc,
        tags: ['SQL'],
        postedAt: null,
      },
      {
        source: 'glints',
        sourceUrl: 'https://glints.com/id/opportunities/jobs/data-analyst/thin-2',
        title: 'Junior Data Analyst',
        company: 'PT Maju',
        locationRaw: 'Jakarta',
        description: 'Junior Data Analyst at PT Maju\nLocation: Jakarta',
        tags: [],
        postedAt: null,
      },
    ]);

    const enriched = repos.getEnrichedUrls([
      'https://glints.com/id/opportunities/jobs/data-analyst/full-1',
      'https://glints.com/id/opportunities/jobs/data-analyst/thin-2',
      'https://glints.com/id/opportunities/jobs/data-analyst/brand-new-3',
    ]);
    expect(enriched.has('https://glints.com/id/opportunities/jobs/data-analyst/full-1')).toBe(true);
    expect(enriched.has('https://glints.com/id/opportunities/jobs/data-analyst/thin-2')).toBe(false);
    expect(enriched.has('https://glints.com/id/opportunities/jobs/data-analyst/brand-new-3')).toBe(false);

    // Re-upserting a short card summary must NOT overwrite the longer stored description
    repos.upsertJobs([
      {
        source: 'glints',
        sourceUrl: 'https://glints.com/id/opportunities/jobs/data-analyst/full-1',
        title: 'Data Analyst',
        company: 'PT Maju',
        locationRaw: 'Jakarta',
        description: 'Short card summary only',
        tags: [],
        postedAt: null,
      },
    ]);

    const stored = repos.queryJobs({ q: 'Data Analyst' }).find((j) => j.title === 'Data Analyst');
    expect(stored?.description).toBe(longDesc);

    // Re-upserting a longer description DOES backfill a thin row
    repos.upsertJobs([
      {
        source: 'glints',
        sourceUrl: 'https://glints.com/id/opportunities/jobs/data-analyst/thin-2',
        title: 'Junior Data Analyst',
        company: 'PT Maju',
        locationRaw: 'Jakarta',
        description: longDesc,
        tags: ['SQL'],
        postedAt: null,
      },
    ]);
    const backfilled = repos.queryJobs({ q: 'Junior Data Analyst' }).find((j) => j.title === 'Junior Data Analyst');
    expect(backfilled?.description).toBe(longDesc);
  });

  it('migrates Phase 1 settings cleanly with defaults and auto-enables only newly introduced sources once', () => {
    const db = createDatabase(':memory:');
    // Simulate a Phase 1 settings row where the user disabled jobstreet
    const phase1Settings = {
      browser: 'chrome',
      browserExecutablePath: '',
      headless: true,
      enabledSources: ['glints', 'kalibrr', 'dealls', 'remotive', 'remoteok', 'jobicy', 'wwr'],
      watchlistKeywords: ['data analyst'],
    };
    db.prepare('UPDATE settings SET value_json = ? WHERE key = ?').run(JSON.stringify(phase1Settings), 'app_settings');

    const repos = createRepositories(db);
    const migrated = repos.getSettings();

    expect(migrated.liveSearchMaxPages).toBe(2);
    expect(migrated.updateDbMaxPages).toBe(3);
    expect(migrated.linkedinRegions).toEqual(['indonesia', 'worldwide_remote']);
    // Newly introduced Phase 2 sources are auto-enabled
    expect(migrated.enabledSources).toContain('linkedin');
    expect(migrated.enabledSources).toContain('himalayas');
    expect(migrated.enabledSources).toContain('techinasia');
    expect(migrated.enabledSources).toContain('kitalulus');
    // Previously disabled Phase 1 source stays disabled
    expect(migrated.enabledSources).not.toContain('jobstreet');

    // Disabling linkedin afterwards persists and is not re-enabled on next read
    repos.updateSettings({ enabledSources: migrated.enabledSources.filter((s) => s !== 'linkedin') });
    expect(repos.getSettings().enabledSources).not.toContain('linkedin');
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/database.test.ts`
Expected: FAIL (`repos.getEnrichedUrls is not a function` / missing properties).

- [ ] **Step 3: Update `src/shared/types.ts` with 14 sources, `LinkedInRegion`, and extended `AppSettings`**

Replace the top section of `src/shared/types.ts` (lines 1–43 and `AppSettings` at lines 133–139):

```ts
export type SourceId =
  | 'glints'
  | 'jobstreet'
  | 'kalibrr'
  | 'dealls'
  | 'kitalulus'
  | 'techinasia'
  | 'linkedin'
  | 'himalayas'
  | 'arbeitnow'
  | 'workingnomads'
  | 'remotive'
  | 'remoteok'
  | 'jobicy'
  | 'wwr';

export const PHASE_1_SOURCES: readonly SourceId[] = [
  'glints',
  'jobstreet',
  'kalibrr',
  'dealls',
  'remotive',
  'remoteok',
  'jobicy',
  'wwr',
] as const;

export const ALL_SOURCES: readonly SourceId[] = [
  'glints',
  'jobstreet',
  'kalibrr',
  'dealls',
  'kitalulus',
  'techinasia',
  'linkedin',
  'himalayas',
  'arbeitnow',
  'workingnomads',
  'remotive',
  'remoteok',
  'jobicy',
  'wwr',
] as const;

export type SourceRegion = 'Indonesia' | 'Global Remote' | 'Multi-Region';

export const SOURCE_META: Record<
  SourceId,
  { label: string; kind: 'browser' | 'api'; region: SourceRegion }
> = {
  glints: { label: 'Glints', kind: 'browser', region: 'Indonesia' },
  jobstreet: { label: 'JobStreet', kind: 'browser', region: 'Indonesia' },
  kalibrr: { label: 'Kalibrr', kind: 'browser', region: 'Indonesia' },
  dealls: { label: 'Dealls', kind: 'browser', region: 'Indonesia' },
  kitalulus: { label: 'KitaLulus', kind: 'browser', region: 'Indonesia' },
  techinasia: { label: 'Tech in Asia', kind: 'api', region: 'Multi-Region' },
  linkedin: { label: 'LinkedIn', kind: 'api', region: 'Multi-Region' },
  himalayas: { label: 'Himalayas', kind: 'api', region: 'Global Remote' },
  arbeitnow: { label: 'Arbeitnow', kind: 'api', region: 'Global Remote' },
  workingnomads: { label: 'Working Nomads', kind: 'api', region: 'Global Remote' },
  remotive: { label: 'Remotive', kind: 'api', region: 'Global Remote' },
  remoteok: { label: 'RemoteOK', kind: 'api', region: 'Global Remote' },
  jobicy: { label: 'Jobicy', kind: 'api', region: 'Global Remote' },
  wwr: { label: 'We Work Remotely', kind: 'api', region: 'Global Remote' },
};

export type LinkedInRegion = 'indonesia' | 'worldwide_remote';

export const DEFAULT_LINKEDIN_REGIONS: readonly LinkedInRegion[] = [
  'indonesia',
  'worldwide_remote',
] as const;
```

Update `AppSettings` in `src/shared/types.ts`:

```ts
export interface AppSettings {
  browser: 'chrome' | 'firefox';
  browserExecutablePath: string;
  headless: boolean;
  enabledSources: SourceId[];
  watchlistKeywords: string[];
  liveSearchMaxPages: number;
  updateDbMaxPages: number;
  linkedinRegions: LinkedInRegion[];
  knownSources?: SourceId[];
}
```

- [ ] **Step 4: Update `src/server/db/database.ts` with `idx_jobs_source_url` and Phase 2 default settings**

In `src/server/db/database.ts`:
1. Import `DEFAULT_LINKEDIN_REGIONS` alongside `ALL_SOURCES, DEFAULT_WATCHLIST`.
2. Add `CREATE INDEX IF NOT EXISTS idx_jobs_source_url ON jobs(source_url);` right after `CREATE INDEX IF NOT EXISTS idx_jobs_scraped_at ON jobs(scraped_at);`.
3. Update `defaultSettings`:

```ts
  const defaultSettings: AppSettings = {
    browser: 'chrome',
    browserExecutablePath: '',
    headless: true,
    enabledSources: [...ALL_SOURCES],
    watchlistKeywords: [...DEFAULT_WATCHLIST],
    liveSearchMaxPages: 2,
    updateDbMaxPages: 3,
    linkedinRegions: [...DEFAULT_LINKEDIN_REGIONS],
    knownSources: [...ALL_SOURCES],
  };
```

- [ ] **Step 5: Update `src/server/db/repositories.ts` for `getEnrichedUrls`, non-destructive `upsertJobs`, and `getSettings` migration**

In `src/server/db/repositories.ts`:
1. Import `ALL_SOURCES, DEFAULT_LINKEDIN_REGIONS, DEFAULT_WATCHLIST, PHASE_1_SOURCES, type LinkedInRegion` from `../../shared/types.js`.
2. Change line 128 in `updateStmt` inside `upsertJobs` from:
   `description = CASE WHEN length(trim(?)) > 0 THEN ? ELSE description END,`
   to:
   `description = CASE WHEN length(trim(?)) > length(trim(description)) THEN ? ELSE description END,`
   Also compute `legit` against the effective stored description when updating an existing row so skipping detail enrichment never drops `legit_score` to thin-description penalty:
   Change `findStmt` from `SELECT id FROM jobs WHERE dedupe_hash = ?` to `SELECT id, description FROM jobs WHERE dedupe_hash = ?`, and before `scoreJobLegitimacy`, compute:
   ```ts
        const existing = findStmt.get(dedupeHash) as { id: string; description: string } | undefined;
        const incomingDesc = (raw.description || '').trim();
        const effectiveDesc =
          existing && existing.description.trim().length > incomingDesc.length
            ? existing.description
            : raw.description || '';

        const legit = scoreJobLegitimacy({
          source: raw.source,
          sourceUrl: raw.sourceUrl,
          company: raw.company,
          description: effectiveDesc,
          postedAt: raw.postedAt ?? null,
          salaryMin: parsedSalary.min,
          salaryMax: parsedSalary.max,
        });
   ```
3. Add `getEnrichedUrls(urls: string[]): Set<string>`:

```ts
  function getEnrichedUrls(urls: string[]): Set<string> {
    const unique = Array.from(new Set(urls.map((u) => u.trim()).filter(Boolean)));
    const enriched = new Set<string>();
    if (unique.length === 0) return enriched;

    const chunkSize = 200;
    for (let i = 0; i < unique.length; i += chunkSize) {
      const chunk = unique.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = db
        .prepare(
          `SELECT source_url FROM jobs WHERE source_url IN (${placeholders}) AND length(trim(description)) >= 250`
        )
        .all(...chunk) as Array<{ source_url: string }>;
      for (const row of rows) {
        enriched.add(row.source_url);
      }
    }
    return enriched;
  }
```

4. Update `getSettings()` and `updateSettings()`:

```ts
  const VALID_SOURCE_SET = new Set<string>(ALL_SOURCES);
  const VALID_LI_REGION_SET = new Set<string>(DEFAULT_LINKEDIN_REGIONS);

  function clampPages(value: unknown, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.min(5, Math.round(value)));
  }

  function getSettings(): AppSettings {
    const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('app_settings') as
      | { value_json: string }
      | undefined;
    const raw = (row ? JSON.parse(row.value_json) : {}) as Partial<AppSettings>;

    const prevKnown = Array.isArray(raw.knownSources)
      ? raw.knownSources.filter((s): s is SourceId => VALID_SOURCE_SET.has(s))
      : [...PHASE_1_SOURCES];
    const prevKnownSet = new Set<SourceId>(prevKnown);

    const existingEnabled = Array.isArray(raw.enabledSources)
      ? raw.enabledSources.filter((s): s is SourceId => VALID_SOURCE_SET.has(s))
      : [...ALL_SOURCES];

    const newlyIntroduced = ALL_SOURCES.filter((s) => !prevKnownSet.has(s));
    const enabledSources = Array.from(new Set<SourceId>([...existingEnabled, ...newlyIntroduced]));

    const rawRegions = Array.isArray(raw.linkedinRegions)
      ? raw.linkedinRegions.filter((r): r is LinkedInRegion => VALID_LI_REGION_SET.has(r))
      : [];
    const linkedinRegions: LinkedInRegion[] =
      rawRegions.length > 0 ? Array.from(new Set(rawRegions)) : [...DEFAULT_LINKEDIN_REGIONS];

    const normalized: AppSettings = {
      browser: raw.browser === 'firefox' ? 'firefox' : 'chrome',
      browserExecutablePath: typeof raw.browserExecutablePath === 'string' ? raw.browserExecutablePath : '',
      headless: typeof raw.headless === 'boolean' ? raw.headless : true,
      enabledSources,
      watchlistKeywords: Array.isArray(raw.watchlistKeywords) ? raw.watchlistKeywords : [...DEFAULT_WATCHLIST],
      liveSearchMaxPages: clampPages(raw.liveSearchMaxPages, 2),
      updateDbMaxPages: clampPages(raw.updateDbMaxPages, 3),
      linkedinRegions,
      knownSources: [...ALL_SOURCES],
    };

    const needsMigrationPersist =
      newlyIntroduced.length > 0 ||
      !Array.isArray(raw.knownSources) ||
      raw.liveSearchMaxPages === undefined ||
      raw.updateDbMaxPages === undefined ||
      !Array.isArray(raw.linkedinRegions);

    if (needsMigrationPersist) {
      db.prepare('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)').run(
        'app_settings',
        JSON.stringify(normalized)
      );
    }

    return normalized;
  }

  function updateSettings(patch: Partial<AppSettings>): AppSettings {
    const current = getSettings();
    const merged: AppSettings = {
      ...current,
      ...patch,
      liveSearchMaxPages: clampPages(patch.liveSearchMaxPages ?? current.liveSearchMaxPages, 2),
      updateDbMaxPages: clampPages(patch.updateDbMaxPages ?? current.updateDbMaxPages, 3),
      linkedinRegions:
        patch.linkedinRegions && patch.linkedinRegions.length > 0
          ? Array.from(new Set(patch.linkedinRegions))
          : current.linkedinRegions,
      knownSources: [...ALL_SOURCES],
    };
    db.prepare('UPDATE settings SET value_json = ? WHERE key = ?').run(JSON.stringify(merged), 'app_settings');
    return merged;
  }
```

5. Export `getEnrichedUrls` from the returned object in `createRepositories`.

- [ ] **Step 6: Run tests and verify pass (note: `src/server/scrapers/index.ts` will fail typecheck until Task 6 registers all 14 sources, so run vitest on database test now)**

Run: `npx vitest run tests/database.test.ts`
Expected: PASS (all tests in `tests/database.test.ts` pass).

- [ ] **Step 7: Commit**

```bash
git add src/shared/types.ts src/server/db/database.ts src/server/db/repositories.ts tests/database.test.ts
git commit -m "feat: expand SourceId/AppSettings types, add enriched-URL lookup, and preserve longer descriptions on upsert"
```

---

## Task 2: Scraper Core Contract, Shared Browser Pool, Detail-Enrichment Upgrades & ScrapeCoordinator

**Files:**
- Modify: `src/server/scrapers/types.ts`
- Modify: `src/server/scrapers/browser.ts`
- Modify: `src/server/services/scrape-coordinator.ts`
- Test: `tests/scrape-coordinator.test.ts` (Create)

**Interfaces:**
- Consumes: `AppSettings`, `SourceId`, `RawJob` from `src/shared/types.ts`; `Repositories.getEnrichedUrls` from Task 1.
- Produces:
  - `ScrapeQuery.maxPages?: number`.
  - `AdapterContext`: `{ settings: AppSettings; signal: AbortSignal; sharedBrowser?: Browser; getEnrichedUrls?: (urls: string[]) => Set<string>; feedCache?: Map<string, Promise<unknown>> }`.
  - `politeDelay(ms: number, signal: AbortSignal): Promise<void>`.
  - `enrichJobsViaHttp(jobs, signal, parseDetail, options)` in `src/server/scrapers/types.ts`.
  - `launchSharedBrowser(settings, signal)` and upgraded `withBrowserContext(settings, signal, fn, sharedBrowser?)` + `enrichJobsFromDetailPages(context, jobs, signal, parseDetail, options)` in `src/server/scrapers/browser.ts`.
  - `ScrapeCoordinator` supporting lazy shared browser injection (overrideable in tests via optional constructor param `browserLauncher`), `maxPages` resolution from settings, `feedCache`, and `getEnrichedUrls`.

- [ ] **Step 1: Write failing tests in `tests/scrape-coordinator.test.ts`**

Create `tests/scrape-coordinator.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import type { Browser } from 'playwright-core';
import { createDatabase } from '../src/server/db/database.js';
import { createRepositories } from '../src/server/db/repositories.js';
import { ScrapeCoordinator } from '../src/server/services/scrape-coordinator.js';
import { detectChallengePage } from '../src/server/scrapers/browser.js';
import type { JobSourceAdapter } from '../src/server/scrapers/types.js';
import { ALL_SOURCES, type SourceId } from '../src/shared/types.js';

function makeStubRegistry(overrides: Partial<Record<SourceId, JobSourceAdapter>>): Record<SourceId, JobSourceAdapter> {
  const reg = {} as Record<SourceId, JobSourceAdapter>;
  for (const id of ALL_SOURCES) {
    reg[id] = overrides[id] ?? {
      id,
      kind: 'api',
      async search() {
        return { source: id, status: 'ok', jobs: [] };
      },
    };
  }
  return reg;
}

describe('ScrapeCoordinator Phase 2 lifecycle', () => {
  it('launches a single shared browser once per run across multiple keywords and browser sources, and closes it on completion', async () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);
    repos.updateSettings({
      enabledSources: ['glints', 'jobstreet', 'remotive'],
      watchlistKeywords: ['data analyst', 'software engineer'],
      updateDbMaxPages: 3,
    });

    const closeMock = vi.fn().mockResolvedValue(undefined);
    const fakeBrowser = { close: closeMock } as unknown as Browser;
    const launchMock = vi.fn().mockResolvedValue(fakeBrowser);

    const seenBrowsers: Array<Browser | undefined> = [];
    const seenMaxPages: number[] = [];
    const seenCacheRefs = new Set<unknown>();

    const registry = makeStubRegistry({
      glints: {
        id: 'glints',
        kind: 'browser',
        async search(q, ctx) {
          seenBrowsers.push(ctx.sharedBrowser);
          seenMaxPages.push(q.maxPages ?? 0);
          return { source: 'glints', status: 'ok', jobs: [] };
        },
      },
      jobstreet: {
        id: 'jobstreet',
        kind: 'browser',
        async search(q, ctx) {
          seenBrowsers.push(ctx.sharedBrowser);
          seenMaxPages.push(q.maxPages ?? 0);
          return { source: 'jobstreet', status: 'ok', jobs: [] };
        },
      },
      remotive: {
        id: 'remotive',
        kind: 'api',
        async search(_q, ctx) {
          seenCacheRefs.add(ctx.feedCache);
          return { source: 'remotive', status: 'ok', jobs: [] };
        },
      },
    });

    const coordinator = new ScrapeCoordinator(repos, registry, launchMock);
    coordinator.startUpdateDb();

    await vi.waitFor(() => {
      expect(coordinator.getActiveRun()).toBeNull();
    });

    expect(launchMock).toHaveBeenCalledTimes(1);
    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(seenBrowsers).toHaveLength(4);
    expect(seenBrowsers.every((b) => b === fakeBrowser)).toBe(true);
    expect(seenMaxPages).toEqual([3, 3, 3, 3]);
    expect(seenCacheRefs.size).toBe(1);
  });

  it('does not launch any browser when only API sources are enabled and passes liveSearchMaxPages on live search', async () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);
    repos.updateSettings({
      enabledSources: ['linkedin', 'himalayas'],
      liveSearchMaxPages: 4,
    });

    const launchMock = vi.fn();
    let observedMaxPages = 0;
    let hasUrlHelper = false;

    const registry = makeStubRegistry({
      linkedin: {
        id: 'linkedin',
        kind: 'api',
        async search(q, ctx) {
          observedMaxPages = q.maxPages ?? 0;
          hasUrlHelper = typeof ctx.getEnrichedUrls === 'function';
          return { source: 'linkedin', status: 'ok', jobs: [] };
        },
      },
    });

    const coordinator = new ScrapeCoordinator(repos, registry, launchMock);
    coordinator.startLiveSearch({ query: 'data analyst', location: 'Singapore' });

    await vi.waitFor(() => {
      expect(coordinator.getActiveRun()).toBeNull();
    });

    expect(launchMock).not.toHaveBeenCalled();
    expect(observedMaxPages).toBe(4);
    expect(hasUrlHelper).toBe(true);
  });

  it('flags LinkedIn authwall and login redirect pages in detectChallengePage', () => {
    expect(detectChallengePage('<html><body>authwall sign in to linkedin</body></html>', 'Sign In | LinkedIn')).not.toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/scrape-coordinator.test.ts`
Expected: FAIL (constructor arity / `sharedBrowser` undefined / `detectChallengePage` null for authwall).

- [ ] **Step 3: Update `src/server/scrapers/types.ts`**

Add `Browser` type import, extend `ScrapeQuery` and `AdapterContext`, and add `politeDelay` and `enrichJobsViaHttp`:

```ts
import * as cheerio from 'cheerio';
import type { Browser } from 'playwright-core';
import type { AppSettings, RawJob, SourceId } from '../../shared/types.js';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface ScrapeQuery {
  query: string;
  location?: string;
  maxResults?: number;
  maxPages?: number;
}

export interface AdapterContext {
  settings: AppSettings;
  signal: AbortSignal;
  sharedBrowser?: Browser;
  getEnrichedUrls?: (urls: string[]) => Set<string>;
  feedCache?: Map<string, Promise<unknown>>;
}
```

Append at the bottom of `src/server/scrapers/types.ts`:

```ts
export function politeDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface HttpEnrichOptions {
  skipUrls?: Set<string>;
  maxToEnrich?: number;
  concurrency?: number;
  delayMs?: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

/**
 * Fetches detail pages over plain HTTP for jobs not already enriched in SQLite.
 * Stops early if a host responds with HTTP 429/999 rate-limiting.
 * Returns the subset of jobs whose HTTP fetch failed/blocked so callers may optionally fall back to Playwright.
 */
export async function enrichJobsViaHttp(
  jobs: RawJob[],
  signal: AbortSignal,
  parseDetail: (html: string) => JobDetailEnrichment | null,
  options: HttpEnrichOptions = {}
): Promise<RawJob[]> {
  const skipUrls = options.skipUrls ?? new Set<string>();
  const maxToEnrich = options.maxToEnrich ?? 60;
  const concurrency = Math.max(1, options.concurrency ?? 3);
  const delayMs = options.delayMs ?? 250;
  const timeoutMs = options.timeoutMs ?? 12_000;

  const candidates = jobs.filter((j) => !skipUrls.has(j.sourceUrl)).slice(0, maxToEnrich);
  if (candidates.length === 0) return [];

  const queue = [...candidates];
  const fallbackNeeded: RawJob[] = [];
  let rateLimited = false;

  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async (_, workerIdx) => {
    if (workerIdx > 0 && delayMs > 0) {
      await politeDelay(workerIdx * Math.floor(delayMs / 2), signal);
    }
    while (queue.length > 0 && !signal.aborted && !rateLimited) {
      const job = queue.shift();
      if (!job) break;
      try {
        const res = await fetch(job.sourceUrl, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
            ...(options.headers ?? {}),
          },
        });
        if (res.status === 429 || res.status === 999) {
          rateLimited = true;
          break;
        }
        if (!res.ok) {
          fallbackNeeded.push(job);
          continue;
        }
        const html = await res.text();
        const detail = parseDetail(html);
        if (!detail || (!detail.description && !detail.company && !detail.postedAt)) {
          fallbackNeeded.push(job);
          continue;
        }
        if (detail.description) job.description = detail.description;
        if (detail.company) job.company = detail.company;
        if (detail.postedAt && !job.postedAt) job.postedAt = detail.postedAt;
      } catch {
        if (!signal.aborted) fallbackNeeded.push(job);
      }
      if (delayMs > 0 && queue.length > 0 && !signal.aborted && !rateLimited) {
        await politeDelay(delayMs, signal);
      }
    }
  });

  await Promise.all(workers);
  return fallbackNeeded;
}
```

- [ ] **Step 4: Update `src/server/scrapers/browser.ts` for shared browser, authwall detection, `skipUrls`, and `waitSelector`**

Update `src/server/scrapers/browser.ts`:
1. Expand `detectChallengePage` to catch LinkedIn authwalls:
```ts
export function detectChallengePage(html: string, title = ''): string | null {
  const combined = `${title} ${html.slice(0, 6000)}`.toLowerCase();
  if (/just a moment|cf-turnstile|attention required! \| cloudflare|checking your browser/i.test(combined)) {
    return 'Blocked by Cloudflare verification challenge (skipped without bypassing)';
  }
  if (/g-recaptcha|h-captcha|verify you are human|are you a robot/i.test(combined)) {
    return 'Blocked by CAPTCHA verification (skipped without bypassing)';
  }
  if (/authwall|\/uas\/login|sign in to view more jobs|security verification \| linkedin/i.test(combined)) {
    return 'Blocked by login/authwall prompt (skipped without bypassing)';
  }
  return null;
}
```
2. Export `launchSharedBrowser`:
```ts
export async function launchSharedBrowser(settings: AppSettings, signal: AbortSignal): Promise<Browser> {
  if (signal.aborted) {
    throw createAbortError();
  }
  const browser = await launchBrowser(settings);
  if (signal.aborted) {
    await browser.close().catch(() => {});
    throw createAbortError();
  }
  return browser;
}
```
3. Update `withBrowserContext` to accept optional `sharedBrowser?: Browser` (only launches & closes a browser when `sharedBrowser` is omitted):
```ts
export async function withBrowserContext<T>(
  settings: AppSettings,
  signal: AbortSignal,
  fn: (context: BrowserContext) => Promise<T>,
  sharedBrowser?: Browser
): Promise<T> {
  if (signal.aborted) {
    throw createAbortError();
  }
  const ownsBrowser = !sharedBrowser;
  const browser = sharedBrowser ?? (await launchBrowser(settings));
  if (signal.aborted) {
    if (ownsBrowser) await browser.close().catch(() => {});
    throw createAbortError();
  }
  const onAbort = () => {
    if (ownsBrowser) void browser.close().catch(() => {});
  };
  if (ownsBrowser) {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const context = await browser.newContext({
      locale: 'id-ID',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });
    try {
      return await fn(context);
    } finally {
      await context.close().catch(() => {});
    }
  } finally {
    if (ownsBrowser) {
      signal.removeEventListener('abort', onAbort);
      await browser.close().catch(() => {});
    }
  }
}
```
4. Upgrade `enrichJobsFromDetailPages` to accept an options object (keeping backward compat if a number is passed):
```ts
export interface BrowserEnrichOptions {
  skipUrls?: Set<string>;
  maxToEnrich?: number;
  concurrency?: number;
  waitSelector?: string;
  timeoutMs?: number;
}

export async function enrichJobsFromDetailPages(
  context: BrowserContext,
  jobs: RawJob[],
  signal: AbortSignal,
  parseDetail: (html: string) => JobDetailEnrichment | null,
  optionsOrMax: number | BrowserEnrichOptions = 60
): Promise<void> {
  const opts: BrowserEnrichOptions =
    typeof optionsOrMax === 'number' ? { maxToEnrich: optionsOrMax } : optionsOrMax;
  const skipUrls = opts.skipUrls ?? new Set<string>();
  const maxToEnrich = opts.maxToEnrich ?? 60;
  const concurrency = Math.max(1, opts.concurrency ?? 3);
  const timeoutMs = opts.timeoutMs ?? 15_000;

  // ponytail: cap un-cached browser detail fetches at 60 per query with 3 concurrent tabs to keep personal-PC RAM bounded
  const queue = jobs.filter((j) => !skipUrls.has(j.sourceUrl)).slice(0, maxToEnrich);
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length > 0 && !signal.aborted) {
      const job = queue.shift();
      if (!job) break;
      const detailPage = await context.newPage();
      try {
        await detailPage.goto(job.sourceUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
        if (opts.waitSelector) {
          await detailPage.waitForSelector(opts.waitSelector, { timeout: 6_000 }).catch(() => {});
        }
        const detailHtml = await detailPage.content();
        const detailTitle = await detailPage.title();
        if (detectChallengePage(detailHtml, detailTitle)) continue;

        const detail = parseDetail(detailHtml);
        if (!detail) continue;
        if (detail.description) job.description = detail.description;
        if (detail.company) job.company = detail.company;
        if (detail.postedAt && !job.postedAt) job.postedAt = detail.postedAt;
      } catch {
        // Keep card summary fallback when an individual detail page times out or errors
      } finally {
        await detailPage.close().catch(() => {});
      }
    }
  });
  await Promise.all(workers);
}
```

- [ ] **Step 5: Update `src/server/services/scrape-coordinator.ts`**

Wire lazy shared browser lifecycle, `maxPages`, `feedCache`, and `getEnrichedUrls`:
1. Import `type Browser` from `playwright-core` and `launchSharedBrowser` from `../scrapers/browser.js`.
2. Add optional 3rd constructor parameter `private readonly browserLauncher = launchSharedBrowser`.
3. Inside `executeRun`:
   - Determine `maxPages = run.triggerType === 'update_db' ? settings.updateDbMaxPages : settings.liveSearchMaxPages`.
   - Create `feedCache = new Map<string, Promise<unknown>>()`.
   - Create `getEnrichedUrls = (urls: string[]) => this.repos.getEnrichedUrls(urls)`.
   - Only when `browserSources.length > 0`, lazily acquire `sharedBrowser` once before starting the 2 browser workers, attach an abort listener to close `sharedBrowser` immediately on cancel, and close `sharedBrowser` in a `finally` block.
   - Pass `{ query: q, location, maxPages, maxResults: Math.max(30, maxPages * 30) }` and `{ settings, signal, sharedBrowser: adapter.kind === 'browser' ? sharedBrowser : undefined, getEnrichedUrls, feedCache }` to `adapter.search(...)`.
   - If launching the shared browser fails (e.g., browser executable missing), mark each browser source with `status: 'error'` and the launch error message while allowing API sources to complete cleanly.

- [ ] **Step 6: Run tests to verify pass**

Run: `npx vitest run tests/scrape-coordinator.test.ts tests/id-adapters.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/server/scrapers/types.ts src/server/scrapers/browser.ts src/server/services/scrape-coordinator.ts tests/scrape-coordinator.test.ts
git commit -m "feat: add shared browser pool, configurable maxPages, feedCache, and enriched-URL detail skipping"
```

---

## Task 3: Fix & Paginate Existing Indonesian Adapters (Glints, JobStreet, Kalibrr, Dealls)

**Files:**
- Modify: `src/server/scrapers/glints.ts`
- Modify: `src/server/scrapers/jobstreet.ts`
- Modify: `src/server/scrapers/kalibrr.ts`
- Modify: `src/server/scrapers/dealls.ts`
- Test: `tests/id-adapters.test.ts`

**Interfaces:**
- Consumes: `withBrowserContext(..., ctx.sharedBrowser)`, `enrichJobsFromDetailPages(..., { skipUrls, waitSelector })`, `enrichJobsViaHttp`, `politeDelay`.
- Produces:
  - Paginated `glintsAdapter` (`?page=1..maxPages`, full un-cached detail enrichment with `waitSelector`).
  - Fixed & paginated `jobstreetAdapter` (selects `a[data-automation="jobTitle"]` instead of empty overlay link, canonicalizes `/id/job/<id>`, paginates `?page=1..maxPages`, enriches un-cached details with `waitSelector`).
  - Fixed & paginated `kalibrrAdapter` (parses `#__NEXT_DATA__` `props.pageProps.jobs` including full description/qualifications/salary/location, uses `/id-ID/job-board/te/<slug>/co/Indonesia/<page>` for keyword search + pagination, fixes DOM fallback to ignore `"View Post"`).
  - Upgraded `deallsAdapter` (scroll/load-more pagination up to `maxPages`, fast HTTP detail enrichment via `enrichJobsViaHttp` with Playwright fallback).

- [ ] **Step 1: Add failing regression tests in `tests/id-adapters.test.ts`**

Append tests to `tests/id-adapters.test.ts` covering:
1. JobStreet card with leading empty `job-list-view-job-link` + `job-list-item-link-overlay` anchors before `a[data-automation="jobTitle"]`, verifying real title extraction and clean canonical URL without `?type=...#sol=...`.
2. Kalibrr `#__NEXT_DATA__` payload with `props.pageProps.jobs` (camelCase fields: `id`, `name`, `slug`, `companyName`, `company`, `googleLocation.addressComponents`, `isWorkFromHome`, `isHybrid`, `baseSalary`, `maximumSalary`, `salaryCurrency`, `description`, `qualifications`, `activationDate`), plus DOM fallback ignoring `"View Post"` link text.
3. Glints detail selector fallback when JSON-LD is absent.

```ts
  it('parses JobStreet cards even when empty overlay anchors precede jobTitle and strips tracking params', () => {
    const html = `
      <article data-automation="normalJob">
        <a data-automation="job-list-view-job-link" href="/id/job/96257003?type=standard#sol=abc"></a>
        <a data-automation="job-list-item-link-overlay" href="/id/job/96257003?type=standard#sol=abc"></a>
        <a data-automation="jobTitle" href="/id/job/96257003?type=standard&amp;origin=cardTitle">Data Analyst</a>
        <a data-automation="jobCompany">PT Ev Nusantara</a>
        <a data-automation="jobLocation">Jakarta Raya</a>
        <span data-automation="jobShortDescription">Build BI dashboards with SQL.</span>
      </article>
    `;
    const jobs = parseJobStreetHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toBe('Data Analyst');
    expect(jobs[0]?.company).toBe('PT Ev Nusantara');
    expect(jobs[0]?.sourceUrl).toBe('https://id.jobstreet.com/id/job/96257003');
  });

  it('parses Kalibrr __NEXT_DATA__ structured jobs with full description, qualifications, salary, and work mode', () => {
    const nextPayload = {
      props: {
        pageProps: {
          count: 443,
          jobs: [
            {
              id: 276451,
              name: 'Data Analyst',
              slug: 'data-analyst-3',
              companyName: 'PT Nusantara Analitika',
              company: 'pt-nusantara-analitika',
              googleLocation: {
                addressComponents: {
                  city: 'West Jakarta',
                  region: 'DKI Jakarta',
                  country: 'Indonesia',
                },
              },
              isWorkFromHome: false,
              isHybrid: true,
              baseSalary: 10_000_000,
              maximumSalary: 15_000_000,
              salaryCurrency: 'IDR',
              description: '<p>Analyze business metrics and build dashboards.</p>',
              qualifications: '<ul><li>2+ years SQL &amp; Python</li></ul>',
              activationDate: '2026-11-28T06:00:00Z',
              jobSdsSkills: [{ name: 'SQL' }, { name: 'Python' }],
            },
          ],
        },
      },
    };
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextPayload)}</script>`;
    const jobs = parseKalibrrHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toBe('Data Analyst');
    expect(jobs[0]?.company).toBe('PT Nusantara Analitika');
    expect(jobs[0]?.locationRaw).toBe('West Jakarta, DKI Jakarta, Indonesia');
    expect(jobs[0]?.workModeHint).toBe('hybrid');
    expect(jobs[0]?.salaryMin).toBe(10_000_000);
    expect(jobs[0]?.salaryMax).toBe(15_000_000);
    expect(jobs[0]?.description).toContain('Analyze business metrics');
    expect(jobs[0]?.description).toContain('2+ years SQL & Python');
    expect(jobs[0]?.sourceUrl).toBe('https://www.kalibrr.com/id-ID/c/pt-nusantara-analitika/jobs/276451/data-analyst-3');
  });

  it('ignores generic "View Post" links in Kalibrr DOM fallback', () => {
    const html = `
      <div>
        <a href="/id-ID/c/btpn/jobs/275486/community-officer">View Post</a>
      </div>
    `;
    expect(parseKalibrrHtml(html)).toHaveLength(0);
  });
```

- [ ] **Step 2: Run tests to verify new tests fail**

Run: `npx vitest run tests/id-adapters.test.ts`
Expected: FAIL on JobStreet empty-overlay test and Kalibrr `__NEXT_DATA__` / `"View Post"` tests.

- [ ] **Step 3: Update `src/server/scrapers/jobstreet.ts`**

1. Fix `parseJobStreetHtml` to prefer `a[data-automation="jobTitle"]`, fall back to non-empty `a[href*="/job/"]`, and canonicalize URLs by stripping `?query` and `#hash`:
```ts
    const titleEl =
      $(el).find('a[data-automation="jobTitle"]').first().length > 0
        ? $(el).find('a[data-automation="jobTitle"]').first()
        : $(el)
            .find('a[href*="/job/"]')
            .filter((__, a) => $(a).text().trim().length > 0)
            .first();
    const rawHref = titleEl.attr('href');
    const title = titleEl.text().trim();
    if (!rawHref || !title) return;

    const cleanHref = rawHref.split('#')[0]?.split('?')[0] || rawHref;
    const sourceUrl = cleanHref.startsWith('http') ? cleanHref : `https://id.jobstreet.com${cleanHref}`;
```
2. Update `jobstreetAdapter.search` to:
   - Use `ctx.sharedBrowser` in `withBrowserContext(ctx.settings, ctx.signal, async (context) => ..., ctx.sharedBrowser)`.
   - Loop `pageNum = 1..maxPages` (`maxPages = Math.max(1, query.maxPages ?? 1)`), setting `?page=${pageNum}` for `pageNum > 1`, waiting for `article[data-automation="normalJob"]`, deduplicating by `sourceUrl`, stopping early if a page yields 0 new jobs or hits a challenge page on page 2+, with `await politeDelay(800, ctx.signal)` between pages.
   - Check `const skipUrls = ctx.getEnrichedUrls?.(jobs.map((j) => j.sourceUrl)) ?? new Set<string>();`.
   - Call `await enrichJobsFromDetailPages(context, jobs, ctx.signal, parseJobStreetDetailHtml, { skipUrls, maxToEnrich: 60, waitSelector: '[data-automation="jobAdDetails"], [data-testid="job-details"]' })`.

- [ ] **Step 4: Update `src/server/scrapers/glints.ts`**

1. Update `glintsAdapter.search` to:
   - Pass `ctx.sharedBrowser` to `withBrowserContext`.
   - Loop `pageNum = 1..maxPages`, setting `url.searchParams.set('page', String(pageNum))` when `pageNum > 1`, parsing `parseGlintsHtml(html)`, deduplicating by `sourceUrl`, stopping early when a page returns 0 new jobs, pausing `800ms` between pages.
   - Compute `skipUrls = ctx.getEnrichedUrls?.(jobs.map((j) => j.sourceUrl)) ?? new Set<string>()`.
   - Call `enrichJobsFromDetailPages(context, jobs, ctx.signal, (detailHtml) => { const description = parseGlintsDetailHtml(detailHtml); return description ? { description } : null; }, { skipUrls, maxToEnrich: 60, waitSelector: '[class*="JobDescriptionContainer"], [class*="DescriptionContainer"], [data-testid*="description"]' })`.

- [ ] **Step 5: Update `src/server/scrapers/kalibrr.ts`**

1. Add `parseKalibrrNextData(html: string): RawJob[]` inside `parseKalibrrHtml(html)` (first strategy before DOM fallback):
   - Reads `#__NEXT_DATA__` → `props.pageProps.jobs`.
   - Maps each job:
     - `title = item.name?.trim()`
     - `company = (item.companyName || item.companyInfo?.name || 'Unknown').trim()`
     - `companySlug = typeof item.company === 'string' ? item.company : item.companyInfo?.code || 'company'`
     - `sourceUrl = https://www.kalibrr.com/id-ID/c/${companySlug}/jobs/${item.id}/${item.slug || 'job'}`
     - `locationRaw` from `item.googleLocation?.addressComponents` (`[city, region, country].filter(Boolean).join(', ') || 'Indonesia'`)
     - `workModeHint`: `item.isWorkFromHome ? 'remote_country' : item.isHybrid ? 'hybrid' : 'onsite'`
     - `salaryMin = typeof item.baseSalary === 'number' && item.baseSalary > 0 ? item.baseSalary : null`
     - `salaryMax = typeof item.maximumSalary === 'number' && item.maximumSalary > 0 ? item.maximumSalary : null`
     - `salaryCurrency = item.salaryCurrency || (salaryMin ? 'IDR' : null)`
     - `description`: combine cleaned `stripHtml(item.description)` and `## Qualifications\n\n${stripHtml(item.qualifications)}`
     - `tags`: `(item.jobSdsSkills ?? []).map((s) => s.name?.trim()).filter(Boolean)`
     - `postedAt`: `toIsoOrNull(item.activationDate || item.createdAt)`
2. In the DOM fallback of `parseKalibrrHtml`, skip any title matching `/^(view post|lihat lowongan|apply now|lamar)$/i`.
3. Update `kalibrrAdapter.search` to:
   - Slugify `query.query` for `/id-ID/job-board/te/${encodeURIComponent(slug)}/co/Indonesia/${pageNum}` (or `/id-ID/home/co/Indonesia?page=${pageNum}` when query is empty).
   - Pass `ctx.sharedBrowser` to `withBrowserContext`.
   - Paginate `pageNum = 1..maxPages` with `politeDelay(800, ctx.signal)` and early stop.
   - Only run `enrichJobsFromDetailPages` on jobs whose description is still `< 250` chars and not in `skipUrls` (since `__NEXT_DATA__` already delivers full descriptions!).

- [ ] **Step 6: Update `src/server/scrapers/dealls.ts`**

1. Update `deallsAdapter.search` to:
   - Pass `ctx.sharedBrowser` to `withBrowserContext`.
   - Load `https://dealls.com/?searchJob=<q>`, wait for `a[href*="/loker/"][href*="~"]`, and for `pageNum = 2..maxPages`, scroll to bottom (`window.scrollTo(0, document.body.scrollHeight)`) and click any `"Muat Lebih Banyak"` / `"Load More"` button if visible, waiting `1500ms` per cycle and stopping early if card count stops growing.
   - Extract `jobs = parseDeallsHtml(html)`.
   - Compute `skipUrls = ctx.getEnrichedUrls?.(jobs.map((j) => j.sourceUrl)) ?? new Set<string>()`.
   - Run fast HTTP enrichment first: `const fallbackJobs = await enrichJobsViaHttp(jobs, ctx.signal, parseDeallsDetailHtml, { skipUrls, maxToEnrich: 60, concurrency: 3, delayMs: 250 })`.
   - If `fallbackJobs.length > 0`, enrich those remaining via `enrichJobsFromDetailPages(context, fallbackJobs, ctx.signal, parseDeallsDetailHtml, { skipUrls, maxToEnrich: 30, waitSelector: 'script#__NEXT_DATA__' })`.

- [ ] **Step 7: Run tests to verify pass**

Run: `npx vitest run tests/id-adapters.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/server/scrapers/glints.ts src/server/scrapers/jobstreet.ts src/server/scrapers/kalibrr.ts src/server/scrapers/dealls.ts tests/id-adapters.test.ts
git commit -m "fix: repair JobStreet/Kalibrr parsing, add multi-page pagination, and remove 15-job detail cap across ID adapters"
```

---

## Task 4: Upgrade Existing Remote Adapters & Add Himalayas, Arbeitnow, and Working Nomads

**Files:**
- Modify: `src/server/scrapers/remotive.ts`
- Modify: `src/server/scrapers/remoteok.ts`
- Modify: `src/server/scrapers/jobicy.ts`
- Modify: `src/server/scrapers/wwr.ts`
- Create: `src/server/scrapers/himalayas.ts`
- Create: `src/server/scrapers/arbeitnow.ts`
- Create: `src/server/scrapers/workingnomads.ts`
- Test: `tests/remote-adapters.test.ts`

**Interfaces:**
- Consumes: `AdapterContext.feedCache`, `ScrapeQuery.maxPages`, `matchesQueryText`, `stripHtml`, `toIsoOrNull`, `politeDelay`.
- Produces:
  - `himalayasAdapter` + `parseHimalayasPayload`
  - `arbeitnowAdapter` + `parseArbeitnowPayload`
  - `workingnomadsAdapter` + `parseWorkingNomadsPayload`
  - Per-run `feedCache` reuse in `remoteok`, `wwr`, and `workingnomads`.

- [ ] **Step 1: Add failing tests in `tests/remote-adapters.test.ts`**

Append parser tests for `himalayas`, `arbeitnow`, and `workingnomads` to `tests/remote-adapters.test.ts`:

```ts
import { parseHimalayasPayload } from '../src/server/scrapers/himalayas.js';
import { parseArbeitnowPayload } from '../src/server/scrapers/arbeitnow.js';
import { parseWorkingNomadsPayload } from '../src/server/scrapers/workingnomads.js';

  it('parses Himalayas JSON search payload with salary, locationRestrictions, and epoch/ISO dates', () => {
    const jobs = parseHimalayasPayload({
      jobs: [
        {
          guid: 'https://himalayas.app/companies/acme/jobs/data-analyst',
          applicationLink: 'https://himalayas.app/companies/acme/jobs/data-analyst',
          title: 'Senior Data Analyst',
          companyName: 'Acme Remote',
          minSalary: 70000,
          maxSalary: 95000,
          currency: 'USD',
          locationRestrictions: [],
          categories: ['Data', 'Analytics'],
          description: '<p>Build SQL models and executive dashboards.</p>',
          pubDate: 1764288000,
        },
        {
          guid: 'https://himalayas.app/companies/beta/jobs/us-only',
          title: 'US Data Engineer',
          companyName: 'Beta',
          locationRestrictions: ['United States'],
          description: '<p>US only role.</p>',
          pubDate: '2026-11-28T00:00:00Z',
        },
      ],
    });
    expect(jobs).toHaveLength(2);
    expect(jobs[0]?.source).toBe('himalayas');
    expect(jobs[0]?.workModeHint).toBe('remote_worldwide');
    expect(jobs[0]?.salaryMin).toBe(70000);
    expect(jobs[0]?.salaryCurrency).toBe('USD');
    expect(jobs[0]?.postedAt).toMatch(/^20\d\d-/);
    expect(jobs[1]?.workModeHint).toBe('remote_country');
    expect(jobs[1]?.locationRaw).toBe('United States');
  });

  it('parses Arbeitnow paginated JSON payload and filters by query', () => {
    const jobs = parseArbeitnowPayload(
      {
        data: [
          {
            slug: 'data-analyst-berlin',
            company_name: 'EuroTech GmbH',
            title: 'Data Analyst',
            description: '<p>Analyze product funnels using SQL and Python.</p>',
            remote: true,
            url: 'https://www.arbeitnow.com/jobs/companies/eurotech/data-analyst-berlin',
            tags: ['Data', 'SQL'],
            location: 'Berlin, Germany',
            created_at: 1764288000,
          },
          {
            slug: 'chef-munich',
            company_name: 'Kitchen Co',
            title: 'Head Chef',
            description: '<p>Cooking role.</p>',
            remote: false,
            url: 'https://www.arbeitnow.com/jobs/companies/kitchen/chef-munich',
            tags: ['Hospitality'],
            location: 'Munich',
            created_at: 1764288000,
          },
        ],
      },
      'data analyst'
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('arbeitnow');
    expect(jobs[0]?.workModeHint).toBe('remote_country');
    expect(jobs[0]?.postedAt).toMatch(/^20\d\d-/);
  });

  it('parses Working Nomads JSON array and filters by query', () => {
    const jobs = parseWorkingNomadsPayload(
      [
        {
          url: 'https://www.workingnomads.com/jobs/product-designer-nomad',
          title: 'Product Designer',
          description: '<p>Design Figma systems remotely.</p>',
          company_name: 'Nomad Studio',
          category_name: 'Design',
          tags: 'figma,ui,ux',
          location: 'Anywhere',
          pub_date: '2026-11-29T10:00:00Z',
        },
      ],
      'designer'
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('workingnomads');
    expect(jobs[0]?.workModeHint).toBe('remote_worldwide');
    expect(jobs[0]?.tags).toEqual(['Design', 'figma', 'ui', 'ux']);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/remote-adapters.test.ts`
Expected: FAIL (cannot find `himalayas.js`, `arbeitnow.js`, `workingnomads.js`).

- [ ] **Step 3: Create `src/server/scrapers/himalayas.ts`**

```ts
import type { RawJob } from '../../shared/types.js';
import {
  DEFAULT_USER_AGENT,
  decodeHtmlEntities,
  politeDelay,
  stripHtml,
  toIsoOrNull,
  type JobSourceAdapter,
} from './types.js';

interface HimalayasJob {
  guid?: string;
  applicationLink?: string;
  title?: string;
  companyName?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  currency?: string | null;
  locationRestrictions?: string[];
  categories?: string[];
  parentCategories?: string[];
  description?: string;
  excerpt?: string;
  pubDate?: number | string | null;
}

interface HimalayasResponse {
  jobs?: HimalayasJob[];
  totalCount?: number;
}

function parseHimalayasDate(raw?: number | string | null): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return new Date(ms).toISOString();
  }
  return toIsoOrNull(typeof raw === 'string' ? raw : null);
}

export function parseHimalayasPayload(data: HimalayasResponse): RawJob[] {
  const out: RawJob[] = [];
  for (const j of data.jobs ?? []) {
    const sourceUrl = (j.guid || j.applicationLink || '').trim();
    const title = decodeHtmlEntities(j.title || '').trim();
    if (!sourceUrl || !title) continue;

    const restrictions = Array.isArray(j.locationRestrictions)
      ? j.locationRestrictions.map((s) => s.trim()).filter(Boolean)
      : [];
    const isGlobal = restrictions.length === 0 || restrictions.some((r) => /worldwide|anywhere|global/i.test(r));
    const locationRaw = restrictions.length > 0 ? restrictions.join(', ') : 'Worldwide';
    const tags = Array.from(
      new Set([...(j.categories ?? []), ...(j.parentCategories ?? [])].map((t) => t.trim()).filter(Boolean))
    );

    out.push({
      source: 'himalayas',
      sourceUrl,
      title,
      company: decodeHtmlEntities(j.companyName || 'Unknown').trim(),
      locationRaw,
      workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
      salaryMin: typeof j.minSalary === 'number' && j.minSalary > 0 ? j.minSalary : null,
      salaryMax: typeof j.maxSalary === 'number' && j.maxSalary > 0 ? j.maxSalary : null,
      salaryCurrency: j.currency || (j.minSalary ? 'USD' : null),
      description: stripHtml(j.description || j.excerpt || ''),
      tags,
      postedAt: parseHimalayasDate(j.pubDate),
    });
  }
  return out;
}

export const himalayasAdapter: JobSourceAdapter = {
  id: 'himalayas',
  kind: 'api',
  async search(query, ctx) {
    const maxPages = Math.max(1, query.maxPages ?? 2);
    const jobs: RawJob[] = [];
    const seen = new Set<string>();

    try {
      for (let page = 1; page <= maxPages; page++) {
        if (ctx.signal.aborted) break;
        const url = new URL('https://himalayas.app/jobs/api/search');
        if (query.query.trim()) url.searchParams.set('q', query.query.trim());
        url.searchParams.set('page', String(page));

        const res = await fetch(url, {
          signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
          headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        });
        if (res.status === 403 || res.status === 429) {
          if (jobs.length > 0) {
            return { source: 'himalayas', status: 'ok', jobs, message: `Stopped at page ${page} (HTTP ${res.status})` };
          }
          return { source: 'himalayas', status: 'blocked', jobs: [], message: `HTTP ${res.status} rate limited` };
        }
        if (!res.ok) {
          if (jobs.length > 0) break;
          return { source: 'himalayas', status: 'error', jobs: [], message: `HTTP ${res.status}` };
        }

        const data = (await res.json()) as HimalayasResponse;
        const parsed = parseHimalayasPayload(data);
        let added = 0;
        for (const item of parsed) {
          if (!seen.has(item.sourceUrl)) {
            seen.add(item.sourceUrl);
            jobs.push(item);
            added += 1;
          }
        }
        if (added === 0 || parsed.length < 15) break;
        if (page < maxPages) await politeDelay(400, ctx.signal);
      }
      return { source: 'himalayas', status: 'ok', jobs };
    } catch (err) {
      if (jobs.length > 0) return { source: 'himalayas', status: 'ok', jobs };
      return { source: 'himalayas', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

- [ ] **Step 4: Create `src/server/scrapers/arbeitnow.ts`**

```ts
import type { RawJob } from '../../shared/types.js';
import {
  DEFAULT_USER_AGENT,
  decodeHtmlEntities,
  matchesQueryText,
  politeDelay,
  stripHtml,
  type JobSourceAdapter,
} from './types.js';

interface ArbeitnowItem {
  slug?: string;
  company_name?: string;
  title?: string;
  description?: string;
  remote?: boolean;
  url?: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number;
}

interface ArbeitnowResponse {
  data?: ArbeitnowItem[];
  links?: { next?: string | null };
}

export function parseArbeitnowPayload(data: ArbeitnowResponse, query = ''): RawJob[] {
  const out: RawJob[] = [];
  for (const j of data.data ?? []) {
    if (!j.url || !j.title) continue;
    const title = decodeHtmlEntities(j.title).trim();
    const company = decodeHtmlEntities(j.company_name || 'Unknown').trim();
    const desc = stripHtml(j.description || '');
    const tags = Array.isArray(j.tags) ? j.tags.map((t) => String(t).trim()).filter(Boolean) : [];
    if (!matchesQueryText(`${title} ${company} ${tags.join(' ')} ${desc}`, query)) continue;

    const loc = decodeHtmlEntities(j.location || (j.remote ? 'Worldwide' : '')).trim() || 'Worldwide';
    const isGlobal = !j.location || /worldwide|anywhere|global|remote/i.test(loc);
    const postedAt =
      typeof j.created_at === 'number' && Number.isFinite(j.created_at) && j.created_at > 0
        ? new Date(j.created_at > 1e12 ? j.created_at : j.created_at * 1000).toISOString()
        : null;

    out.push({
      source: 'arbeitnow',
      sourceUrl: j.url,
      title,
      company,
      locationRaw: loc,
      workModeHint: j.remote ? (isGlobal ? 'remote_worldwide' : 'remote_country') : 'onsite',
      description: desc,
      tags,
      postedAt,
    });
  }
  return out;
}

export const arbeitnowAdapter: JobSourceAdapter = {
  id: 'arbeitnow',
  kind: 'api',
  async search(query, ctx) {
    const maxPages = Math.max(1, query.maxPages ?? 2);
    const jobs: RawJob[] = [];
    const seen = new Set<string>();

    try {
      for (let page = 1; page <= maxPages; page++) {
        if (ctx.signal.aborted) break;
        const cacheKey = `arbeitnow:page:${page}`;
        let promise = ctx.feedCache?.get(cacheKey) as Promise<ArbeitnowResponse> | undefined;
        if (!promise) {
          promise = (async () => {
            const res = await fetch(`https://www.arbeitnow.com/api/job-board-api?page=${page}`, {
              signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
              headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
            });
            if (res.status === 403 || res.status === 429) {
              throw Object.assign(new Error(`HTTP ${res.status}`), { blocked: true });
            }
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return (await res.json()) as ArbeitnowResponse;
          })();
          ctx.feedCache?.set(cacheKey, promise);
        }

        const data = await promise;
        for (const item of parseArbeitnowPayload(data, query.query)) {
          if (!seen.has(item.sourceUrl)) {
            seen.add(item.sourceUrl);
            jobs.push(item);
          }
        }
        if (!data.links?.next || jobs.length >= (query.maxResults ?? 90)) break;
        if (page < maxPages) await politeDelay(300, ctx.signal);
      }
      return { source: 'arbeitnow', status: 'ok', jobs: jobs.slice(0, query.maxResults ?? 90) };
    } catch (err) {
      if (jobs.length > 0) return { source: 'arbeitnow', status: 'ok', jobs };
      const isBlocked = Boolean((err as { blocked?: boolean })?.blocked);
      return {
        source: 'arbeitnow',
        status: isBlocked ? 'blocked' : 'error',
        jobs: [],
        message: (err as Error).message,
      };
    }
  },
};
```

- [ ] **Step 5: Create `src/server/scrapers/workingnomads.ts`**

```ts
import type { RawJob } from '../../shared/types.js';
import {
  DEFAULT_USER_AGENT,
  decodeHtmlEntities,
  matchesQueryText,
  stripHtml,
  toIsoOrNull,
  type JobSourceAdapter,
} from './types.js';

interface WorkingNomadsItem {
  url?: string;
  title?: string;
  description?: string;
  company_name?: string;
  category_name?: string;
  tags?: string | string[];
  location?: string;
  pub_date?: string;
}

export function parseWorkingNomadsPayload(data: unknown, query = ''): RawJob[] {
  if (!Array.isArray(data)) return [];
  const out: RawJob[] = [];

  for (const j of data as WorkingNomadsItem[]) {
    if (!j.url || !j.title) continue;
    const title = decodeHtmlEntities(j.title).trim();
    const company = decodeHtmlEntities(j.company_name || 'Unknown').trim();
    const desc = stripHtml(j.description || '');
    const rawTags = Array.isArray(j.tags)
      ? j.tags
      : typeof j.tags === 'string'
        ? j.tags.split(',')
        : [];
    const tags = Array.from(
      new Set([j.category_name, ...rawTags].map((t) => (t || '').trim()).filter(Boolean))
    );

    if (!matchesQueryText(`${title} ${company} ${tags.join(' ')} ${desc}`, query)) continue;

    const loc = decodeHtmlEntities(j.location || 'Anywhere').trim() || 'Anywhere';
    const isGlobal = !loc || /anywhere|worldwide|global|remote/i.test(loc);

    out.push({
      source: 'workingnomads',
      sourceUrl: j.url,
      title,
      company,
      locationRaw: loc,
      workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
      description: desc,
      tags,
      postedAt: toIsoOrNull(j.pub_date),
    });
  }
  return out;
}

export const workingnomadsAdapter: JobSourceAdapter = {
  id: 'workingnomads',
  kind: 'api',
  async search(query, ctx) {
    try {
      const cacheKey = 'workingnomads:feed';
      let promise = ctx.feedCache?.get(cacheKey) as Promise<unknown> | undefined;
      if (!promise) {
        promise = (async () => {
          const res = await fetch('https://www.workingnomads.com/api/exposed_jobs/', {
            signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
            headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
          });
          if (res.status === 403 || res.status === 429) {
            throw Object.assign(new Error(`HTTP ${res.status}`), { blocked: true });
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })();
        ctx.feedCache?.set(cacheKey, promise);
      }

      const data = await promise;
      const jobs = parseWorkingNomadsPayload(data, query.query).slice(0, query.maxResults ?? 60);
      return { source: 'workingnomads', status: 'ok', jobs };
    } catch (err) {
      const isBlocked = Boolean((err as { blocked?: boolean })?.blocked);
      return {
        source: 'workingnomads',
        status: isBlocked ? 'blocked' : 'error',
        jobs: [],
        message: (err as Error).message,
      };
    }
  },
};
```

- [ ] **Step 6: Add `feedCache` reuse to `remoteok.ts` & `wwr.ts`, and scale limits with `maxPages` in `remotive.ts` & `jobicy.ts`**

- In `remoteok.ts`: cache `fetch('https://remoteok.com/api')` promise in `ctx.feedCache` under key `'remoteok:feed'`.
- In `wwr.ts`: cache `fetch('https://weworkremotely.com/remote-jobs.rss')` text promise in `ctx.feedCache` under key `'wwr:rss'`.
- In `remotive.ts`: set `limit = String(Math.min(100, Math.max(40, (query.maxPages ?? 2) * 35)))`.
- In `jobicy.ts`: set `count = String(Math.min(50, Math.max(30, (query.maxPages ?? 2) * 25)))`.

- [ ] **Step 7: Run tests to verify pass**

Run: `npx vitest run tests/remote-adapters.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/server/scrapers/himalayas.ts src/server/scrapers/arbeitnow.ts src/server/scrapers/workingnomads.ts src/server/scrapers/remotive.ts src/server/scrapers/remoteok.ts src/server/scrapers/jobicy.ts src/server/scrapers/wwr.ts tests/remote-adapters.test.ts
git commit -m "feat: add Himalayas, Arbeitnow, and Working Nomads adapters with per-run feed caching"
```

---

## Task 5: Add LinkedIn Public Adapter (`linkedin.ts`)

**Files:**
- Create: `src/server/scrapers/linkedin.ts`
- Test: `tests/linkedin-adapter.test.ts` (Create)

**Interfaces:**
- Consumes: `AdapterContext.settings.linkedinRegions`, `AdapterContext.getEnrichedUrls`, `enrichJobsViaHttp`, `extractJsonLdJobPosting`, `stripHtml`, `politeDelay`, `detectChallengePage`.
- Produces:
  - `buildLinkedInTargets(queryLocation, settingsRegions)`
  - `parseLinkedInSearchHtml(html, forceWorldwideRemote)`
  - `parseLinkedInDetailHtml(html)`
  - `linkedinAdapter: JobSourceAdapter`

- [ ] **Step 1: Write failing tests in `tests/linkedin-adapter.test.ts`**

Create `tests/linkedin-adapter.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  buildLinkedInTargets,
  parseLinkedInDetailHtml,
  parseLinkedInSearchHtml,
} from '../src/server/scrapers/linkedin.js';

describe('LinkedIn public adapter parsers and target builder', () => {
  it('builds dual targets (Indonesia + Worldwide Remote) when no explicit location filter is set', () => {
    const targets = buildLinkedInTargets(undefined, ['indonesia', 'worldwide_remote']);
    expect(targets).toEqual([
      { location: 'Indonesia', remoteOnly: false },
      { location: 'Worldwide', remoteOnly: true },
    ]);
  });

  it('uses explicit query.location directly and sets remoteOnly when Worldwide is chosen', () => {
    expect(buildLinkedInTargets('Singapore', ['indonesia', 'worldwide_remote'])).toEqual([
      { location: 'Singapore', remoteOnly: false },
    ]);
    expect(buildLinkedInTargets('Worldwide', ['indonesia'])).toEqual([
      { location: 'Worldwide', remoteOnly: true },
    ]);
  });

  it('parses LinkedIn public /jobs/search HTML cards and canonicalizes job URLs', () => {
    const html = `
      <ul class="jobs-search__results-list">
        <li>
          <div class="base-card base-search-card job-search-card" data-entity-urn="urn:li:jobPosting:4465019540">
            <a class="base-card__full-link" href="https://id.linkedin.com/jobs/view/data-analyst-4465019540?trackingId=xyz"></a>
            <h3 class="base-search-card__title">Data Analyst - MODA</h3>
            <h4 class="base-search-card__subtitle"><a>PT Astra International Tbk</a></h4>
            <span class="job-search-card__location">Jakarta, Jakarta, Indonesia</span>
            <time datetime="2026-11-25">1 week ago</time>
          </div>
        </li>
      </ul>
    `;
    const jobs = parseLinkedInSearchHtml(html, false);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('linkedin');
    expect(jobs[0]?.sourceUrl).toBe('https://www.linkedin.com/jobs/view/4465019540');
    expect(jobs[0]?.title).toBe('Data Analyst - MODA');
    expect(jobs[0]?.company).toBe('PT Astra International Tbk');
    expect(jobs[0]?.locationRaw).toBe('Jakarta, Jakarta, Indonesia');
    expect(jobs[0]?.postedAt).toBe('2026-11-25T00:00:00.000Z');
  });

  it('marks worldwide remote pass listings with workModeHint remote_worldwide', () => {
    const html = `
      <div class="base-search-card" data-entity-urn="urn:li:jobPosting:999888777">
        <h3 class="base-search-card__title">Remote Analytics Engineer</h3>
        <h4 class="base-search-card__subtitle">Global SaaS Co</h4>
        <span class="job-search-card__location">Worldwide</span>
      </div>
    `;
    const jobs = parseLinkedInSearchHtml(html, true);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.workModeHint).toBe('remote_worldwide');
  });

  it('parses LinkedIn public /jobs/view detail HTML via JSON-LD or show-more-less markup', () => {
    const detailHtml = `
      <html><body>
        <div class="show-more-less-html__markup">
          <p>We are hiring a Data Analyst to own SQL models.</p>
          <ul><li>Build dashboards in Looker</li><li>Partner with Product</li></ul>
        </div>
      </body></html>
    `;
    const detail = parseLinkedInDetailHtml(detailHtml);
    expect(detail?.description).toContain('We are hiring a Data Analyst');
    expect(detail?.description).toContain('- Build dashboards in Looker');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/linkedin-adapter.test.ts`
Expected: FAIL (cannot find `linkedin.js`).

- [ ] **Step 3: Implement `src/server/scrapers/linkedin.ts`**

```ts
import * as cheerio from 'cheerio';
import type { LinkedInRegion, RawJob } from '../../shared/types.js';
import { detectChallengePage } from './browser.js';
import {
  DEFAULT_USER_AGENT,
  decodeHtmlEntities,
  enrichJobsViaHttp,
  extractJsonLdJobPosting,
  politeDelay,
  stripHtml,
  toIsoOrNull,
  type JobDetailEnrichment,
  type JobSourceAdapter,
} from './types.js';

export interface LinkedInTarget {
  location: string;
  remoteOnly: boolean;
}

export function buildLinkedInTargets(
  queryLocation: string | undefined,
  configuredRegions: LinkedInRegion[]
): LinkedInTarget[] {
  const explicit = queryLocation?.trim();
  if (explicit) {
    return [
      {
        location: explicit,
        remoteOnly: /^worldwide$/i.test(explicit),
      },
    ];
  }

  const regions = configuredRegions.length > 0 ? configuredRegions : (['indonesia', 'worldwide_remote'] as LinkedInRegion[]);
  const targets: LinkedInTarget[] = [];
  for (const r of regions) {
    if (r === 'indonesia') targets.push({ location: 'Indonesia', remoteOnly: false });
    if (r === 'worldwide_remote') targets.push({ location: 'Worldwide', remoteOnly: true });
  }
  return targets.length > 0 ? targets : [{ location: 'Indonesia', remoteOnly: false }];
}

export function parseLinkedInSearchHtml(html: string, forceWorldwideRemote = false): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('.base-search-card, .job-search-card').each((_, el) => {
    const card = $(el);
    const urn = card.attr('data-entity-urn') || card.find('[data-entity-urn]').first().attr('data-entity-urn') || '';
    const linkHref = card.find('a.base-card__full-link, a[href*="/jobs/view/"]').first().attr('href') || '';
    const idMatch = urn.match(/(\d+)$/) || linkHref.match(/(\d{6,})(?:\/|\?|$)/);
    const jobId = idMatch?.[1];
    if (!jobId) return;

    const sourceUrl = `https://www.linkedin.com/jobs/view/${jobId}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const title = decodeHtmlEntities(card.find('.base-search-card__title').first().text()).trim();
    if (!title) return;

    const company =
      decodeHtmlEntities(card.find('.base-search-card__subtitle').first().text()).trim() || 'Unknown';
    const locationRaw =
      decodeHtmlEntities(card.find('.job-search-card__location').first().text()).trim() ||
      (forceWorldwideRemote ? 'Worldwide' : 'Indonesia');
    const postedRaw = card.find('time').first().attr('datetime') || null;

    jobs.push({
      source: 'linkedin',
      sourceUrl,
      title,
      company,
      locationRaw,
      workModeHint: forceWorldwideRemote ? 'remote_worldwide' : undefined,
      description: `${title} at ${company}\nLocation: ${locationRaw}`,
      tags: [],
      postedAt: toIsoOrNull(postedRaw),
    });
  });

  return jobs;
}

export function parseLinkedInDetailHtml(html: string): JobDetailEnrichment | null {
  const fromLd = extractJsonLdJobPosting(html);
  if (fromLd?.description && fromLd.description.length >= 120) {
    return fromLd;
  }

  const $ = cheerio.load(html);
  const markup = $('.show-more-less-html__markup, .description__text').first();
  const description = markup.length ? stripHtml(markup.html() || '') : null;

  if (description || fromLd) {
    return {
      description: description || fromLd?.description || null,
      company: fromLd?.company || null,
      postedAt: fromLd?.postedAt || null,
    };
  }
  return null;
}

export const linkedinAdapter: JobSourceAdapter = {
  id: 'linkedin',
  kind: 'api',
  async search(query, ctx) {
    const maxPages = Math.max(1, query.maxPages ?? 2);
    const targets = buildLinkedInTargets(query.location, ctx.settings.linkedinRegions);
    const allJobs: RawJob[] = [];
    const seenUrls = new Set<string>();
    let blockedReason: string | null = null;
    let partialNote: string | undefined;

    try {
      for (const target of targets) {
        if (ctx.signal.aborted) break;
        let targetGotAny = false;

        for (let page = 0; page < maxPages; page++) {
          if (ctx.signal.aborted) break;
          const url = new URL('https://www.linkedin.com/jobs/search');
          if (query.query.trim()) url.searchParams.set('keywords', query.query.trim());
          url.searchParams.set('location', target.location);
          if (target.remoteOnly) url.searchParams.set('f_WT', '2');
          if (page > 0) url.searchParams.set('start', String(page * 25));

          const res = await fetch(url, {
            signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
            headers: {
              'User-Agent': DEFAULT_USER_AGENT,
              Accept: 'text/html,application/xhtml+xml',
              'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
            },
          });

          if (res.status === 429 || res.status === 999 || res.status === 403) {
            const msg = `LinkedIn rate limited (HTTP ${res.status})`;
            if (allJobs.length > 0 || targetGotAny) {
              partialNote = msg;
              break;
            }
            blockedReason = msg;
            break;
          }
          if (!res.ok) {
            if (allJobs.length > 0) break;
            return { source: 'linkedin', status: 'error', jobs: [], message: `HTTP ${res.status}` };
          }

          const html = await res.text();
          const challenge = detectChallengePage(html, res.url);
          if (challenge) {
            if (allJobs.length > 0 || targetGotAny) {
              partialNote = challenge;
              break;
            }
            blockedReason = challenge;
            break;
          }

          const parsed = parseLinkedInSearchHtml(html, target.remoteOnly);
          let added = 0;
          for (const item of parsed) {
            if (!seenUrls.has(item.sourceUrl)) {
              seenUrls.add(item.sourceUrl);
              allJobs.push(item);
              added += 1;
              targetGotAny = true;
            }
          }
          if (added === 0) break;
          if (page + 1 < maxPages) await politeDelay(1200, ctx.signal);
        }

        if (blockedReason && allJobs.length === 0) {
          return { source: 'linkedin', status: 'blocked', jobs: [], message: blockedReason };
        }
        if (targets.length > 1) await politeDelay(1200, ctx.signal);
      }

      if (allJobs.length > 0 && !ctx.signal.aborted) {
        const skipUrls = ctx.getEnrichedUrls?.(allJobs.map((j) => j.sourceUrl)) ?? new Set<string>();
        // ponytail: enrich up to 25 new LinkedIn detail pages per query at concurrency 2 with 450ms pacing to avoid 429s
        await enrichJobsViaHttp(allJobs, ctx.signal, parseLinkedInDetailHtml, {
          skipUrls,
          maxToEnrich: 25,
          concurrency: 2,
          delayMs: 450,
          timeoutMs: 12_000,
        });
      }

      return { source: 'linkedin', status: 'ok', jobs: allJobs, message: partialNote };
    } catch (err) {
      if (allJobs.length > 0) return { source: 'linkedin', status: 'ok', jobs: allJobs, message: partialNote };
      return { source: 'linkedin', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/linkedin-adapter.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/scrapers/linkedin.ts tests/linkedin-adapter.test.ts
git commit -m "feat: add LinkedIn public job adapter with dual Indonesia + Worldwide Remote passes"
```

---

## Task 6: Add Tech in Asia API Adapter, KitaLulus Browser Adapter & Register All 14 Adapters

**Files:**
- Create: `src/server/scrapers/techinasia.ts`
- Create: `src/server/scrapers/kitalulus.ts`
- Modify: `src/server/scrapers/index.ts`
- Test: `tests/sea-adapters.test.ts` (Create)

**Interfaces:**
- Consumes: `AdapterContext`, `withBrowserContext`, `enrichJobsViaHttp`, `enrichJobsFromDetailPages`, `extractJsonLdJobPosting`, `stripHtml`, `toIsoOrNull`, `politeDelay`.
- Produces:
  - `techinasiaAdapter` + `parseTechInAsiaPayload`
  - `kitalulusAdapter` + `parseKitaLulusHtml` + `parseKitaLulusDetailHtml`
  - Complete 14-entry `ADAPTER_REGISTRY` in `src/server/scrapers/index.ts`.

- [ ] **Step 1: Write failing tests in `tests/sea-adapters.test.ts`**

Create `tests/sea-adapters.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { parseTechInAsiaPayload } from '../src/server/scrapers/techinasia.js';
import { parseKitaLulusDetailHtml, parseKitaLulusHtml } from '../src/server/scrapers/kitalulus.js';

describe('SEA & Indonesian Phase 2 adapters', () => {
  it('parses Tech in Asia /api/2.0/job-postings JSON payload', () => {
    const jobs = parseTechInAsiaPayload({
      data: [
        {
          id: 'db2ed6b0-79bd-49ca-ad8c-c75221c057f3',
          title: 'Senior Data Analyst',
          is_remote: false,
          work_arrangement: 'hybrid',
          salary_min: 15_000_000,
          salary_max: 22_000_000,
          description: '<p>Lead analytics across Indonesia growth teams.</p>',
          published_at: '2026-12-01 08:30:00',
          city: { name: 'Jakarta', country: { name: 'Indonesia' } },
          company: { name: 'PT Tech Nusantara' },
          currency: { currency_code: 'IDR' },
          job_skills: [{ name: 'SQL' }, { name: 'Python' }],
        },
      ],
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('techinasia');
    expect(jobs[0]?.sourceUrl).toBe('https://www.techinasia.com/jobs/db2ed6b0-79bd-49ca-ad8c-c75221c057f3');
    expect(jobs[0]?.locationRaw).toBe('Jakarta, Indonesia');
    expect(jobs[0]?.workModeHint).toBe('hybrid');
    expect(jobs[0]?.salaryMin).toBe(15_000_000);
    expect(jobs[0]?.salaryCurrency).toBe('IDR');
    expect(jobs[0]?.tags).toEqual(['SQL', 'Python']);
  });

  it('parses KitaLulus search cards and JSON-LD detail HTML', () => {
    const html = `
      <div>
        <a href="/lowongan/detail/data-analyst-officer-pigx">
          <h3>Data Analyst Officer</h3>
          <p>PT Trinitas Strategi Solusi</p>
          <p>Jakarta Selatan, DKI Jakarta</p>
          <p>Minimal S1</p>
          <p>Rp 5.729.877 - Rp 6.000.000</p>
        </a>
      </div>
    `;
    const jobs = parseKitaLulusHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('kitalulus');
    expect(jobs[0]?.sourceUrl).toBe('https://www.kitalulus.com/lowongan/detail/data-analyst-officer-pigx');
    expect(jobs[0]?.title).toBe('Data Analyst Officer');
    expect(jobs[0]?.company).toBe('PT Trinitas Strategi Solusi');
    expect(jobs[0]?.locationRaw).toBe('Jakarta Selatan, DKI Jakarta');
    expect(jobs[0]?.salaryText).toContain('Rp 5.729.877');

    const detailHtml = `
      <script type="application/ld+json">
        {"@type":"JobPosting","hiringOrganization":{"name":"PT Trinitas Strategi Solusi"},"description":"<p>Prepare weekly Excel and SQL sales reports.</p>","datePosted":"2026-11-30"}
      </script>
    `;
    const detail = parseKitaLulusDetailHtml(detailHtml);
    expect(detail?.description).toContain('Prepare weekly Excel and SQL sales reports.');
    expect(detail?.company).toBe('PT Trinitas Strategi Solusi');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sea-adapters.test.ts`
Expected: FAIL (cannot find `techinasia.js` / `kitalulus.js`).

- [ ] **Step 3: Create `src/server/scrapers/techinasia.ts`**

```ts
import type { RawJob, WorkMode } from '../../shared/types.js';
import {
  DEFAULT_USER_AGENT,
  decodeHtmlEntities,
  politeDelay,
  stripHtml,
  toIsoOrNull,
  type JobSourceAdapter,
} from './types.js';

interface TechInAsiaJob {
  id?: string;
  title?: string;
  is_remote?: boolean;
  work_arrangement?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  description?: string;
  published_at?: string | null;
  city?: { name?: string | null; country?: { name?: string | null } | null } | null;
  company?: { name?: string | null } | null;
  currency?: { currency_code?: string | null } | null;
  job_skills?: Array<{ name?: string | null }>;
}

interface TechInAsiaResponse {
  data?: TechInAsiaJob[];
  total?: number;
}

function mapTechInAsiaWorkMode(item: TechInAsiaJob): WorkMode | undefined {
  const arr = (item.work_arrangement || '').toLowerCase();
  if (arr === 'hybrid') return 'hybrid';
  if (arr === 'remote' || item.is_remote) return 'remote_country';
  if (arr === 'onsite' || arr === 'on-site') return 'onsite';
  return undefined;
}

export function parseTechInAsiaPayload(data: TechInAsiaResponse): RawJob[] {
  const out: RawJob[] = [];
  for (const item of data.data ?? []) {
    if (!item.id || !item.title?.trim()) continue;
    const cityName = item.city?.name?.trim();
    const countryName = item.city?.country?.name?.trim();
    const locationRaw = [cityName, countryName].filter(Boolean).join(', ') || (item.is_remote ? 'Remote' : 'Indonesia');
    const tags = (item.job_skills ?? [])
      .map((s) => s.name?.trim())
      .filter((s): s is string => Boolean(s));
    const pubIso = toIsoOrNull(item.published_at ? item.published_at.replace(' ', 'T') : null);

    out.push({
      source: 'techinasia',
      sourceUrl: `https://www.techinasia.com/jobs/${item.id}`,
      title: decodeHtmlEntities(item.title).trim(),
      company: decodeHtmlEntities(item.company?.name || 'Unknown').trim(),
      locationRaw,
      workModeHint: mapTechInAsiaWorkMode(item),
      salaryMin: typeof item.salary_min === 'number' && item.salary_min > 0 ? item.salary_min : null,
      salaryMax: typeof item.salary_max === 'number' && item.salary_max > 0 ? item.salary_max : null,
      salaryCurrency: item.currency?.currency_code || (item.salary_min && item.salary_min > 0 ? 'IDR' : null),
      description: stripHtml(item.description || ''),
      tags,
      postedAt: pubIso,
    });
  }
  return out;
}

export const techinasiaAdapter: JobSourceAdapter = {
  id: 'techinasia',
  kind: 'api',
  async search(query, ctx) {
    const maxPages = Math.max(1, query.maxPages ?? 2);
    const jobs: RawJob[] = [];
    const seen = new Set<string>();

    try {
      for (let page = 1; page <= maxPages; page++) {
        if (ctx.signal.aborted) break;
        const url = new URL('https://www.techinasia.com/api/2.0/job-postings');
        url.searchParams.set('page', String(page));
        url.searchParams.set('per_page', '25');
        if (query.query.trim()) url.searchParams.set('query', query.query.trim());

        const res = await fetch(url, {
          signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
          headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        });
        if (res.status === 403 || res.status === 429) {
          if (jobs.length > 0) break;
          return { source: 'techinasia', status: 'blocked', jobs: [], message: `HTTP ${res.status}` };
        }
        if (!res.ok) {
          if (jobs.length > 0) break;
          return { source: 'techinasia', status: 'error', jobs: [], message: `HTTP ${res.status}` };
        }

        const data = (await res.json()) as TechInAsiaResponse;
        const parsed = parseTechInAsiaPayload(data);
        let added = 0;
        for (const item of parsed) {
          if (!seen.has(item.sourceUrl)) {
            seen.add(item.sourceUrl);
            jobs.push(item);
            added += 1;
          }
        }
        if (added === 0 || parsed.length < 25) break;
        if (page < maxPages) await politeDelay(400, ctx.signal);
      }
      return { source: 'techinasia', status: 'ok', jobs };
    } catch (err) {
      if (jobs.length > 0) return { source: 'techinasia', status: 'ok', jobs };
      return { source: 'techinasia', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

- [ ] **Step 4: Create `src/server/scrapers/kitalulus.ts`**

```ts
import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, enrichJobsFromDetailPages, withBrowserContext } from './browser.js';
import {
  enrichJobsViaHttp,
  extractJsonLdJobPosting,
  politeDelay,
  stripHtml,
  type JobDetailEnrichment,
  type JobSourceAdapter,
} from './types.js';

const SKIP_TEXT_PATTERN =
  /^(dipromosikan|hari ini|kemarin|minimal\s|dapat dinegosiasikan|rp[\s\u00a0]*\d|\d+\s*(?:hari|jam|minggu|bulan)\s*lalu|\d+\s+[a-z]{3}\s+\d{4})$/i;

export function parseKitaLulusHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('a[href*="/lowongan/detail/"]').each((_, el) => {
    const rawHref = $(el).attr('href');
    if (!rawHref) return;
    const cleanHref = rawHref.split('?')[0] || rawHref;
    const sourceUrl = cleanHref.startsWith('http') ? cleanHref : `https://www.kitalulus.com${cleanHref}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const title = $(el).find('h2, h3, h4').first().text().trim();
    if (!title) return;

    const lines = $(el)
      .find('p, span')
      .map((__, node) => $(node).text().replace(/\u00a0/g, ' ').trim())
      .get()
      .filter((t) => t && t !== title);

    const company =
      lines.find(
        (t) =>
          !SKIP_TEXT_PATTERN.test(t) &&
          !/^(?:jakarta|bandung|surabaya|medan|semarang|makassar|yogyakarta|bali|tangerang|bekasi|depok|bogor|indonesia)/i.test(t)
      ) || 'Unknown';

    const locationRaw =
      lines.find((t) =>
        /jakarta|bandung|surabaya|medan|semarang|makassar|yogyakarta|bali|tangerang|bekasi|depok|bogor|malang|batam|palembang|remote|wfh|hybrid|indonesia/i.test(t)
      ) || 'Indonesia';

    const salaryText = lines.find((t) => /rp\s*\d/i.test(t));

    jobs.push({
      source: 'kitalulus',
      sourceUrl,
      title,
      company,
      locationRaw,
      salaryText,
      description: [title, company, ...lines].join('\n'),
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export function parseKitaLulusDetailHtml(html: string): JobDetailEnrichment | null {
  const fromLd = extractJsonLdJobPosting(html);
  if (fromLd?.description) return fromLd;

  const $ = cheerio.load(html);
  const descEl = $('[class*="description"], main article, section').filter((_, el) => $(el).text().trim().length >= 120).first();
  const description = descEl.length ? stripHtml(descEl.html() || '') : null;
  if (description || fromLd) {
    return { ...fromLd, description: description || fromLd?.description || null };
  }
  return null;
}

export const kitalulusAdapter: JobSourceAdapter = {
  id: 'kitalulus',
  kind: 'browser',
  async search(query, ctx) {
    const maxPages = Math.max(1, query.maxPages ?? 2);
    try {
      return await withBrowserContext(
        ctx.settings,
        ctx.signal,
        async (context) => {
          const allJobs: RawJob[] = [];
          const seenUrls = new Set<string>();

          for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
            if (ctx.signal.aborted) break;
            const url = new URL('https://www.kitalulus.com/lowongan');
            if (query.query.trim()) url.searchParams.set('keyword', query.query.trim());
            if (pageNum > 1) url.searchParams.set('page', String(pageNum));

            const searchPage = await context.newPage();
            let html = '';
            let title = '';
            try {
              await searchPage.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 35_000 });
              await searchPage.waitForSelector('a[href*="/lowongan/detail/"]', { timeout: 10_000 }).catch(() => {});
              title = await searchPage.title();
              html = await searchPage.content();
            } finally {
              await searchPage.close().catch(() => {});
            }

            const challenge = detectChallengePage(html, title);
            if (challenge) {
              if (allJobs.length > 0) break;
              return { source: 'kitalulus', status: 'blocked', jobs: [], message: challenge };
            }

            const parsed = parseKitaLulusHtml(html);
            let added = 0;
            for (const item of parsed) {
              if (!seenUrls.has(item.sourceUrl)) {
                seenUrls.add(item.sourceUrl);
                allJobs.push(item);
                added += 1;
              }
            }
            if (added === 0) break;
            if (pageNum < maxPages) await politeDelay(900, ctx.signal);
          }

          const skipUrls = ctx.getEnrichedUrls?.(allJobs.map((j) => j.sourceUrl)) ?? new Set<string>();
          const fallback = await enrichJobsViaHttp(allJobs, ctx.signal, parseKitaLulusDetailHtml, {
            skipUrls,
            maxToEnrich: 60,
            concurrency: 3,
            delayMs: 250,
          });
          if (fallback.length > 0 && !ctx.signal.aborted) {
            await enrichJobsFromDetailPages(context, fallback, ctx.signal, parseKitaLulusDetailHtml, {
              skipUrls,
              maxToEnrich: 20,
            });
          }

          return { source: 'kitalulus', status: 'ok', jobs: allJobs };
        },
        ctx.sharedBrowser
      );
    } catch (err) {
      return { source: 'kitalulus', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

- [ ] **Step 5: Register all 14 adapters in `src/server/scrapers/index.ts`**

```ts
import type { SourceId } from '../../shared/types.js';
import type { JobSourceAdapter } from './types.js';
import { glintsAdapter } from './glints.js';
import { jobstreetAdapter } from './jobstreet.js';
import { kalibrrAdapter } from './kalibrr.js';
import { deallsAdapter } from './dealls.js';
import { kitalulusAdapter } from './kitalulus.js';
import { techinasiaAdapter } from './techinasia.js';
import { linkedinAdapter } from './linkedin.js';
import { himalayasAdapter } from './himalayas.js';
import { arbeitnowAdapter } from './arbeitnow.js';
import { workingnomadsAdapter } from './workingnomads.js';
import { remotiveAdapter } from './remotive.js';
import { remoteokAdapter } from './remoteok.js';
import { jobicyAdapter } from './jobicy.js';
import { wwrAdapter } from './wwr.js';

export const ADAPTER_REGISTRY: Record<SourceId, JobSourceAdapter> = {
  glints: glintsAdapter,
  jobstreet: jobstreetAdapter,
  kalibrr: kalibrrAdapter,
  dealls: deallsAdapter,
  kitalulus: kitalulusAdapter,
  techinasia: techinasiaAdapter,
  linkedin: linkedinAdapter,
  himalayas: himalayasAdapter,
  arbeitnow: arbeitnowAdapter,
  workingnomads: workingnomadsAdapter,
  remotive: remotiveAdapter,
  remoteok: remoteokAdapter,
  jobicy: jobicyAdapter,
  wwr: wwrAdapter,
};
```

- [ ] **Step 6: Run tests and typecheck**

Run: `npx vitest run tests/sea-adapters.test.ts && npm run typecheck`
Expected: PASS on both.

- [ ] **Step 7: Commit**

```bash
git add src/server/scrapers/techinasia.ts src/server/scrapers/kitalulus.ts src/server/scrapers/index.ts tests/sea-adapters.test.ts
git commit -m "feat: add Tech in Asia and KitaLulus adapters and register all 14 sources"
```

---

## Task 7: Backend API Settings Validation for Scrape Depth & LinkedIn Regions

**Files:**
- Modify: `src/server/app.ts`
- Test: `tests/api.test.ts`

**Interfaces:**
- Consumes: `DEFAULT_LINKEDIN_REGIONS`, `LinkedInRegion` from `src/shared/types.ts`; `Repositories.updateSettings`.
- Produces: Validated `PUT /api/settings` handling `liveSearchMaxPages` (`1–5`), `updateDbMaxPages` (`1–5`), and `linkedinRegions` (non-empty array of `'indonesia' | 'worldwide_remote'`).

- [ ] **Step 1: Add failing API validation tests in `tests/api.test.ts`**

Append tests to `tests/api.test.ts`:

```ts
  it('validates and persists liveSearchMaxPages, updateDbMaxPages, and linkedinRegions via PUT /api/settings', async () => {
    const badDepth = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ liveSearchMaxPages: 99 }),
    });
    expect(badDepth.status).toBe(400);

    const badRegions = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ linkedinRegions: [] }),
    });
    expect(badRegions.status).toBe(400);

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
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/api.test.ts`
Expected: FAIL (`badDepth.status` returns 200 instead of 400 and ignores new fields).

- [ ] **Step 3: Update `validateSettingsPatch` in `src/server/app.ts`**

Import `DEFAULT_LINKEDIN_REGIONS, type LinkedInRegion` from `../shared/types.js`, define `const VALID_LINKEDIN_REGIONS = new Set<string>(DEFAULT_LINKEDIN_REGIONS);`, and extend `validateSettingsPatch`:

```ts
  if (body.liveSearchMaxPages !== undefined) {
    if (
      typeof body.liveSearchMaxPages !== 'number' ||
      !Number.isInteger(body.liveSearchMaxPages) ||
      body.liveSearchMaxPages < 1 ||
      body.liveSearchMaxPages > 5
    ) {
      return { ok: false, error: 'liveSearchMaxPages must be an integer between 1 and 5' };
    }
    patch.liveSearchMaxPages = body.liveSearchMaxPages;
  }
  if (body.updateDbMaxPages !== undefined) {
    if (
      typeof body.updateDbMaxPages !== 'number' ||
      !Number.isInteger(body.updateDbMaxPages) ||
      body.updateDbMaxPages < 1 ||
      body.updateDbMaxPages > 5
    ) {
      return { ok: false, error: 'updateDbMaxPages must be an integer between 1 and 5' };
    }
    patch.updateDbMaxPages = body.updateDbMaxPages;
  }
  if (body.linkedinRegions !== undefined) {
    if (
      !Array.isArray(body.linkedinRegions) ||
      body.linkedinRegions.length === 0 ||
      !body.linkedinRegions.every((r) => typeof r === 'string' && VALID_LINKEDIN_REGIONS.has(r))
    ) {
      return { ok: false, error: 'linkedinRegions must be a non-empty array of indonesia or worldwide_remote' };
    }
    patch.linkedinRegions = Array.from(new Set(body.linkedinRegions)) as LinkedInRegion[];
  }
```

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/api.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/app.ts tests/api.test.ts
git commit -m "feat(api): validate liveSearchMaxPages, updateDbMaxPages, and linkedinRegions in settings"
```

---

## Task 8: Frontend Settings Drawer, Filter Rail, Live Search Location Pass-Through & README

**Files:**
- Modify: `src/web/features/settings/SettingsDrawer.tsx`
- Modify: `src/web/features/jobs/FilterRail.tsx`
- Modify: `src/web/App.tsx`
- Modify: `README.md`

**Interfaces:**
- Consumes: `ALL_SOURCES`, `SOURCE_META`, `LinkedInRegion`, `AppSettings` from `src/shared/types.ts`; `api.scrapeLive({ query, location })` in `src/web/shared/api.ts`.
- Produces: Updated Settings UI (Scrape Depth inputs, LinkedIn Regions toggles, grouped 14 sources), compact scrollable Sources section in FilterRail with `ID` / `Multi` / `Global` badges, and `App.tsx` passing active `city` or `country` filter into `api.scrapeLive`.

- [ ] **Step 1: Update `src/web/features/settings/SettingsDrawer.tsx`**

1. Add a `Scrape Depth` section (`liveSearchMaxPages` and `updateDbMaxPages`, `<input type="number" min={1} max={5}>`).
2. Add a `LinkedIn Search Regions` section with checkboxes for `indonesia` (`Indonesia (on-site, hybrid, remote ID)`) and `worldwide_remote` (`Worldwide (Remote only)`), preventing unchecking the last remaining region so at least one stays enabled.
3. Group `Enabled Job Sources` into two subsections:
   - **Indonesia & SEA:** `glints`, `jobstreet`, `kalibrr`, `dealls`, `kitalulus`, `techinasia`
   - **Global & Multi-Region:** `linkedin`, `himalayas`, `arbeitnow`, `workingnomads`, `remotive`, `remoteok`, `jobicy`, `wwr`
   Using `SOURCE_META[src].label` and `SOURCE_META[src].kind === 'api' ? 'Fast API/HTTP' : 'Local Browser'`.

- [ ] **Step 2: Update `src/web/features/jobs/FilterRail.tsx`**

1. Wrap the 14 source checkboxes in a compact scrollable container (`max-h-56 overflow-y-auto pr-1 space-y-1.5`) so other filter controls stay visible.
2. Render accurate region badge text:
   `SOURCE_META[src].region === 'Indonesia' ? 'ID' : SOURCE_META[src].region === 'Multi-Region' ? 'Multi' : 'Global'`.

- [ ] **Step 3: Pass active location filter to `api.scrapeLive` in `src/web/App.tsx`**

In `handleScrapeLive` inside `src/web/App.tsx`:
Compute `const activeLocation = filters.city?.trim() || filters.country?.trim() || undefined;` and pass `{ query: q, location: activeLocation }` to `api.scrapeLive(...)`.

- [ ] **Step 4: Update `README.md` Roadmap**

Update the Roadmap section in `README.md` to reflect Phase 1 (Completed) and Phase 2 (Current — 14 sources including LinkedIn, Tech in Asia, KitaLulus, Himalayas, Arbeitnow, Working Nomads; multi-page pagination; shared browser session; detail-enrichment cache; Indonesian scraper parser fixes) and Phase 3 (Planned — Greenhouse/Lever company career pages, scheduled refresh, optional LLM gap analysis).

- [ ] **Step 5: Verify typecheck, tests, and production build**

Run: `npm run typecheck && npm test && npm run build`
Expected: All three succeed with 0 errors.

- [ ] **Step 6: Commit**

```bash
git add src/web/features/settings/SettingsDrawer.tsx src/web/features/jobs/FilterRail.tsx src/web/App.tsx README.md
git commit -m "feat(web): add scrape depth, LinkedIn region settings, 14-source UI, and live search location pass-through"
```

---

## Task 9: Final Full Verification & Live Scraper Smoke Check

**Files:**
- None (verification only; fix any live selector edge case uncovered during smoke check).

- [ ] **Step 1: Run full automated verification suite**

Run:
```bash
npm run typecheck
npm test
npm run build
```
Expected: All commands exit 0.

- [ ] **Step 2: Run targeted live smoke verification against new and fixed adapters**

Run a one-off tsx verification command querying `"data analyst"` (`maxPages: 1`) across the new and fixed sources (`linkedin`, `techinasia`, `himalayas`, `arbeitnow`, `workingnomads`, `glints`, `jobstreet`, `kalibrr`, `dealls`, `kitalulus`) and verify:
- Every healthy source returns `status: 'ok'` (or clean `blocked` if rate-limited, never unhandled crash).
- `jobstreet` returns > 0 real listings with real titles and descriptions.
- `kalibrr` returns real titles & companies (zero `"View Post"`).
- `glints` and `dealls` return full descriptions (average length > 400 chars, not 4-line card summaries).
- `linkedin` returns both Indonesia and Worldwide Remote listings with descriptions.

- [ ] **Step 3: Verify clean `git status`**

Run: `git status`
Expected: Clean working tree with all commits ready for merge.

---

## Self-Review

1. **Spec coverage:**
   - Shared browser lifecycle per run → Task 2.
   - Configurable multi-page `maxPages` (`liveSearchMaxPages: 2`, `updateDbMaxPages: 3`, range `1–5`) → Tasks 1, 2, 3, 4, 5, 6, 7, 8.
   - Existing-URL detail-enrichment cache (`getEnrichedUrls`, `idx_jobs_source_url`, non-destructive `upsertJobs`) → Tasks 1, 2, 3, 5, 6.
   - Per-run `feedCache` (`remoteok`, `wwr`, `workingnomads`, `arbeitnow`) → Tasks 2, 4.
   - 6 new sources (`linkedin`, `techinasia`, `kitalulus`, `himalayas`, `arbeitnow`, `workingnomads`) → Tasks 4, 5, 6.
   - Fixes for Glints/Dealls missing descriptions, JobStreet 0-results, Kalibrr `"View Post"` bug → Task 3.
   - LinkedIn dual-region default (`Indonesia` + `Worldwide (Remote)`), Settings UI, and Live Search location pass-through → Tasks 1, 5, 7, 8.
   - Backward-compatible Phase 1 → Phase 2 settings migration (`knownSources`) → Task 1.
   - Unit tests + live smoke verification → Tasks 1–9.
2. **Placeholder scan:** No TBD/TODO/placeholders; every task has concrete file paths, interfaces, code blocks, and runnable verification commands.
3. **Type consistency:** `SourceId`, `LinkedInRegion`, `AppSettings`, `ScrapeQuery.maxPages`, `AdapterContext.{sharedBrowser, getEnrichedUrls, feedCache}`, `Repositories.getEnrichedUrls`, `enrichJobsViaHttp`, and `enrichJobsFromDetailPages` match across all tasks.

---

## Execution Handoff

Plan complete and saved to `docs/plans/2026-12-02-phase-2-scraper-expansion.md`. Two execution options:

1. **Subagent-Driven (recommended)** — Dispatch a fresh subagent per task, review between tasks, fast iteration (`superpowers:subagent-driven-development`).
2. **Inline Execution** — Execute tasks in this session using `superpowers:executing-plans`, batch execution with checkpoints.
