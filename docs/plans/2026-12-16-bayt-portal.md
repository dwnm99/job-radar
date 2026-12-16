# Job Radar — Bayt.com Job Portal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Apply `ponytail` (`full` intensity): reuse existing browser/HTML helpers, keep diffs minimal, zero new dependencies. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Bayt.com as a 15th job source (`bayt`, local-browser `Multi-Region` adapter) with MENA country/city/currency normalization and Settings/FilterRail UI integration.

**Architecture:** Implement `src/server/scrapers/bayt.ts` on top of existing `withBrowserContext`, `scrapePaginatedBrowserPages`, `enrichJobsFromDetailPages`, `extractJsonLdJobPosting`, and `stripHtml` helpers; extend `src/shared/normalize.ts` with MENA cities, countries, and currencies; register `'bayt'` in `SourceId`/`ALL_SOURCES`/`SOURCE_META`/`ADAPTER_REGISTRY` (auto-enabled once via `knownSources`); and wire `'bayt'` and top MENA countries into `SettingsDrawer.tsx` and `FilterRail.tsx`.

**Tech Stack:** TypeScript, Node.js 24 (`node:sqlite`), Playwright (`playwright-core`), Cheerio, React 19, Vitest.

---

## Global Constraints

- **Path root:** `d:\Code\VibeCode\job-radar` — all paths below are relative to this root.
- **Zero new dependencies:** Reuse `playwright-core`, `cheerio`, and existing helpers in `src/server/scrapers/browser.ts` and `src/server/scrapers/types.ts`.
- **Non-bypassing policy:** Never attempt to solve, click through, wait out, or bypass Cloudflare/CAPTCHA challenges. `scrapePaginatedBrowserPages` + `detectChallengePage` must return `status: 'blocked'` on page 1 challenge and stop cleanly on page 2+.
- **Module boundaries:** Web feature directories import from `src/shared/*` and `src/web/shared/*` only — never from sibling features.
- **No SQLite schema changes:** `'bayt'` uses existing tables and auto-enables via `knownSources` in `Repositories.getSettings()`.
- **Verify commands:**
  - `npm run typecheck`
  - `npm test`
  - `npm run build`

---

## Data Model Reference

Existing types in `src/shared/types.ts` that this plan touches:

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

export type SourceRegion = 'Indonesia' | 'Global Remote' | 'Multi-Region';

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
```

Existing adapter interfaces in `src/server/scrapers/types.ts`:

```ts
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

### Task 1: MENA Location & Currency Normalization

**Files:**
- Modify: `src/shared/normalize.ts:24-82, 130-137`
- Test: `tests/normalize.test.ts`

**Interfaces:**
- Consumes: existing `normalizeWorkModeAndLocation` and `parseSalaryRange` signatures in `src/shared/normalize.ts`.
- Produces: unchanged function signatures, now recognizing MENA cities/countries (UAE, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman, Egypt, Jordan, Lebanon, Morocco, India, Pakistan) and MENA currencies (`AED`, `SAR`, `QAR`, `KWD`, `BHD`, `OMR`, `EGP`).

- [ ] **Step 1: Write failing tests in `tests/normalize.test.ts`**

Append inside `describe('normalizeWorkModeAndLocation', ...)` and `describe('parseSalaryRange', ...)`:

```ts
  it('detects MENA cities and countries accurately', () => {
    expect(normalizeWorkModeAndLocation({ locationRaw: 'Dubai, United Arab Emirates' })).toEqual({
      workMode: 'onsite',
      city: 'Dubai',
      country: 'United Arab Emirates',
    });
    expect(normalizeWorkModeAndLocation({ locationRaw: 'Riyadh, Saudi Arabia (Hybrid)' })).toEqual({
      workMode: 'hybrid',
      city: 'Riyadh',
      country: 'Saudi Arabia',
    });
    expect(normalizeWorkModeAndLocation({ locationRaw: 'Remote - Qatar' })).toEqual({
      workMode: 'remote_country',
      city: null,
      country: 'Qatar',
    });
    expect(normalizeWorkModeAndLocation({ locationRaw: 'Cairo, Egypt' })).toEqual({
      workMode: 'onsite',
      city: 'Cairo',
      country: 'Egypt',
    });
  });
```

And inside `describe('parseSalaryRange', ...)`:

```ts
  it('parses MENA currency salary ranges (AED, SAR, QAR, KWD, EGP)', () => {
    expect(parseSalaryRange('AED 15,000 - 20,000 / month')).toEqual({
      min: 15_000,
      max: 20_000,
      currency: 'AED',
    });
    expect(parseSalaryRange('SAR 12k - 18k')).toEqual({
      min: 12_000,
      max: 18_000,
      currency: 'SAR',
    });
    expect(parseSalaryRange('QAR 10,000')).toEqual({
      min: 10_000,
      max: 10_000,
      currency: 'QAR',
    });
    expect(parseSalaryRange('KWD 1,200 - 1,800')).toEqual({
      min: 1_200,
      max: 1_800,
      currency: 'KWD',
    });
    expect(parseSalaryRange('EGP 25,000 - 35,000')).toEqual({
      min: 25_000,
      max: 35_000,
      currency: 'EGP',
    });
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/normalize.test.ts`
Expected: FAIL — `city: null, country: null` for Dubai/Riyadh/Cairo and `currency: 'USD'` for `AED`/`SAR`/`QAR`/`KWD`/`EGP`.

- [ ] **Step 3: Implement MENA city/country and currency support in `src/shared/normalize.ts`**

Add `MENA_CITY_ALIASES` after `ID_CITY_ALIASES`:

```ts
const MENA_CITY_ALIASES: Array<[RegExp, string, string]> = [
  [/\b(dubai)\b/i, 'Dubai', 'United Arab Emirates'],
  [/\b(abu dhabi)\b/i, 'Abu Dhabi', 'United Arab Emirates'],
  [/\b(sharjah)\b/i, 'Sharjah', 'United Arab Emirates'],
  [/\b(riyadh)\b/i, 'Riyadh', 'Saudi Arabia'],
  [/\b(jeddah)\b/i, 'Jeddah', 'Saudi Arabia'],
  [/\b(dammam|khobar|al khobar)\b/i, 'Dammam', 'Saudi Arabia'],
  [/\b(doha)\b/i, 'Doha', 'Qatar'],
  [/\b(kuwait city)\b/i, 'Kuwait City', 'Kuwait'],
  [/\b(manama)\b/i, 'Manama', 'Bahrain'],
  [/\b(muscat)\b/i, 'Muscat', 'Oman'],
  [/\b(cairo|giza)\b/i, 'Cairo', 'Egypt'],
  [/\b(alexandria)\b/i, 'Alexandria', 'Egypt'],
  [/\b(amman)\b/i, 'Amman', 'Jordan'],
  [/\b(beirut)\b/i, 'Beirut', 'Lebanon'],
  [/\b(casablanca)\b/i, 'Casablanca', 'Morocco'],
  [/\b(rabat)\b/i, 'Rabat', 'Morocco'],
];
```

Extend `COUNTRY_PATTERNS` with MENA + South Asia hubs common on Bayt:

```ts
  [/\b(united arab emirates|u\.a\.e\.?|uae|dubai|abu dhabi|sharjah)\b/i, 'United Arab Emirates'],
  [/\b(saudi arabia|ksa|riyadh|jeddah|dammam)\b/i, 'Saudi Arabia'],
  [/\b(qatar|doha)\b/i, 'Qatar'],
  [/\b(kuwait)\b/i, 'Kuwait'],
  [/\b(bahrain|manama)\b/i, 'Bahrain'],
  [/\b(oman|muscat)\b/i, 'Oman'],
  [/\b(egypt|cairo|alexandria)\b/i, 'Egypt'],
  [/\b(jordan|amman)\b/i, 'Jordan'],
  [/\b(lebanon|beirut)\b/i, 'Lebanon'],
  [/\b(morocco|casablanca|rabat)\b/i, 'Morocco'],
  [/\b(india|bengaluru|bangalore|mumbai|hyderabad|delhi)\b/i, 'India'],
  [/\b(pakistan|karachi|lahore|islamabad)\b/i, 'Pakistan'],
```

In `normalizeWorkModeAndLocation`, check `MENA_CITY_ALIASES` right after `ID_CITY_ALIASES` when `!city`:

```ts
  if (!city) {
    for (const [pattern, normalizedCity, normalizedCountry] of MENA_CITY_ALIASES) {
      if (pattern.test(loc)) {
        city = normalizedCity;
        country = normalizedCountry;
        break;
      }
    }
  }
```

In `parseSalaryRange`, add MENA currency checks before the USD fallback:

```ts
  else if (/\baed\b/i.test(cleaned)) currency = 'AED';
  else if (/\bsar\b/i.test(cleaned)) currency = 'SAR';
  else if (/\bqar\b/i.test(cleaned)) currency = 'QAR';
  else if (/\bkwd\b/i.test(cleaned)) currency = 'KWD';
  else if (/\bbhd\b/i.test(cleaned)) currency = 'BHD';
  else if (/\bomr\b/i.test(cleaned)) currency = 'OMR';
  else if (/\begp\b/i.test(cleaned)) currency = 'EGP';
```

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/normalize.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/normalize.ts tests/normalize.test.ts
git commit -m "feat(normalize): add MENA cities, countries, and currencies"
```

---

### Task 2: Bayt.com Source Registration & Local-Browser Adapter

**Files:**
- Modify: `src/shared/types.ts:1-66`
- Create: `src/server/scrapers/bayt.ts`
- Modify: `src/server/scrapers/index.ts:1-33`
- Create: `tests/bayt-adapter.test.ts`
- Modify: `tests/database.test.ts:89, 306-312`
- Modify: `tests/sea-adapters.test.ts:105-106`
- Modify: `tests/smoke.test.ts:5-6`

**Interfaces:**
- Consumes: `withBrowserContext`, `scrapePaginatedBrowserPages`, `enrichJobsFromDetailPages` (`src/server/scrapers/browser.ts`), `extractJsonLdJobPosting`, `stripHtml`, `toIsoOrNull`, `JobSourceAdapter`, `JobDetailEnrichment` (`src/server/scrapers/types.ts`).
- Produces:
  - `'bayt'` in `SourceId`, `ALL_SOURCES`, `SOURCE_META`, `ADAPTER_REGISTRY`.
  - `resolveBaytCountrySlug(location?: string): string`
  - `buildBaytSearchUrl(query: string, location?: string, pageNum?: number): string`
  - `parseBaytHtml(html: string): RawJob[]`
  - `parseBaytDetailHtml(html: string): JobDetailEnrichment | null`
  - `baytAdapter: JobSourceAdapter`

- [ ] **Step 1: Add `'bayt'` to `src/shared/types.ts`**

Add `'bayt'` to `SourceId`, `ALL_SOURCES`, and `SOURCE_META`:

```ts
  bayt: { label: 'Bayt', kind: 'browser', region: 'Multi-Region' },
```

- [ ] **Step 2: Write failing tests in `tests/bayt-adapter.test.ts`**

Create `tests/bayt-adapter.test.ts` covering:
1. `resolveBaytCountrySlug` & `buildBaytSearchUrl` (default `international`, mapped UAE/Saudi Arabia/Qatar/Egypt, unmapped fallback, empty query, page 2 `?page=2`).
2. `parseBaytHtml` (extracting title, canonical URL without query/hash, company, location, salary, summary, postedAt, deduplicating duplicate links, fallback selector).
3. `parseBaytDetailHtml` (JSON-LD `JobPosting` extraction + DOM fallback when JSON-LD is absent).
4. `baytAdapter.search` with a mock Playwright `Browser`:
   - Paginates across pages 1..2 and enriches only URLs not in `ctx.getEnrichedUrls`.
   - Returns `{ source: 'bayt', status: 'blocked', jobs: [] }` when page 1 renders a Cloudflare challenge page.

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/bayt-adapter.test.ts`
Expected: FAIL — cannot resolve `../src/server/scrapers/bayt.js`.

- [ ] **Step 4: Implement `src/server/scrapers/bayt.ts` and register in `src/server/scrapers/index.ts`**

Implement `src/server/scrapers/bayt.ts`:
- `BAYT_COUNTRY_SLUGS`: array of `[RegExp, string]` mapping UAE (`uae`), Saudi Arabia (`saudi-arabia`), Qatar (`qatar`), Kuwait (`kuwait`), Bahrain (`bahrain`), Oman (`oman`), Egypt (`egypt`), Jordan (`jordan`), Lebanon (`lebanon`), Morocco (`morocco`), India (`india`), Pakistan (`pakistan`).
- `resolveBaytCountrySlug(location?: string): string`: returns matched slug or `'international'`.
- `buildBaytSearchUrl(query: string, location?: string, pageNum = 1): string`: builds `https://www.bayt.com/en/${countrySlug}/jobs/${slug ? `${encodeURIComponent(slug)}-jobs/` : ''}` and sets `?page=${pageNum}` when `pageNum > 1`.
- `parseBaytHtml(html: string): RawJob[]`: parses `li[data-js-job]` (fallback `article:has(a[href*="/job/"]), li:has(a[href*="/job/"])`), resolves relative URLs against `https://www.bayt.com`, strips query/hash, deduplicates by `sourceUrl`, extracts title (`h2 a[href*="/job/"]`, fallback `a[href*="/job/"]`), company (`.t-default a, [data-js-company], .jb-company`), location (`.t-mute .t-small, .jb-loc, [data-js-location]`), salary (`.jb-salary, [data-js-salary]`), summary (`.jb-descr, p`), and postedAt (`time[datetime]` or `[data-automation-id="job-active-date"]` via `toIsoOrNull` / relative day parser).
- `parseBaytDetailHtml(html: string): JobDetailEnrichment | null`: calls `extractJsonLdJobPosting(html)` first; if no description, falls back to `.card-content .t-break, #job_description, [data-js-job-description], .job-description` via `stripHtml`.
- `baytAdapter`: `id: 'bayt'`, `kind: 'browser'`, uses `withBrowserContext` + `scrapePaginatedBrowserPages` + `enrichJobsFromDetailPages` (same structure as `jobstreet.ts`).

Register `bayt: baytAdapter` in `src/server/scrapers/index.ts`.

- [ ] **Step 5: Update source count assertions from `14` to `15` in existing tests**

Update:
- `tests/database.test.ts`: `expect(initial.enabledSources).toHaveLength(15);` and add `expect(migrated.enabledSources).toContain('bayt');` in the Phase 1 migration test.
- `tests/sea-adapters.test.ts`: `registers all 15 adapters` / `toHaveLength(15)`.
- `tests/smoke.test.ts`: `defines metadata for all 15 job sources` / `toHaveLength(15)`.

- [ ] **Step 6: Run tests to verify pass**

Run: `npx vitest run tests/bayt-adapter.test.ts tests/database.test.ts tests/sea-adapters.test.ts tests/smoke.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/shared/types.ts src/server/scrapers/bayt.ts src/server/scrapers/index.ts tests/bayt-adapter.test.ts tests/database.test.ts tests/sea-adapters.test.ts tests/smoke.test.ts
git commit -m "feat(scrapers): add Bayt.com local-browser adapter and register 15th source"
```

---

### Task 3: Settings Drawer, Filter Rail, README & Final Verification

**Files:**
- Modify: `src/web/features/settings/SettingsDrawer.tsx:10-19`
- Modify: `src/web/features/jobs/FilterRail.tsx:66-75`
- Modify: `README.md:49`

**Interfaces:**
- Consumes: `SOURCE_META['bayt']` and `ALL_SOURCES` from `src/shared/types.ts`.
- Produces: Bayt toggle in `SettingsDrawer` under `Global & Multi-Region` and top MENA countries in `FilterRail`'s Country dropdown.

- [ ] **Step 1: Add `'bayt'` to `SOURCE_GROUPS` in `src/web/features/settings/SettingsDrawer.tsx`**

Update `Global & Multi-Region`:

```ts
  {
    title: 'Global & Multi-Region',
    sources: ['linkedin', 'bayt', 'himalayas', 'arbeitnow', 'workingnomads', 'remotive', 'remoteok', 'jobicy', 'wwr'],
  },
```

- [ ] **Step 2: Add top MENA countries to `src/web/features/jobs/FilterRail.tsx`**

Add options inside the Country `<select>`:

```tsx
          <option value="United Arab Emirates">United Arab Emirates</option>
          <option value="Saudi Arabia">Saudi Arabia</option>
          <option value="Qatar">Qatar</option>
          <option value="Kuwait">Kuwait</option>
          <option value="Egypt">Egypt</option>
```

- [ ] **Step 3: Update `README.md`**

Mention Bayt.com (15 job sources) in the roadmap / description.

- [ ] **Step 4: Run full verification suite**

Run:
```bash
npm run typecheck
npm test
npm run build
```
Expected: All three exit `0` with zero TypeScript errors, all tests passing, and clean Vite + server production build.

- [ ] **Step 5: Commit**

```bash
git add src/web/features/settings/SettingsDrawer.tsx src/web/features/jobs/FilterRail.tsx README.md
git commit -m "feat(web): add Bayt.com to Settings and MENA countries to FilterRail"
```

---

## Self-Review

- **Spec coverage:** Every item from `docs/specs/2026-12-16-bayt-portal-design.md` maps to a task:
  - MENA cities, countries, currencies → Task 1
  - `'bayt'` `SourceId`/`SOURCE_META`/`ADAPTER_REGISTRY`, URL/country-slug mapping, `parseBaytHtml`, `parseBaytDetailHtml`, pagination, `getEnrichedUrls` cache, non-bypassing challenge handling, `knownSources` migration check → Task 2
  - `SettingsDrawer`, `FilterRail` MENA countries, `README.md`, full verification (`typecheck`, `test`, `build`) → Task 3
- **Placeholder scan:** No TBD/TODO or vague steps; all function signatures, file paths, and verify commands are concrete.
- **Type consistency:** `SourceId` (`'bayt'`), `SOURCE_META['bayt']` (`kind: 'browser'`, `region: 'Multi-Region'`), `resolveBaytCountrySlug`, `buildBaytSearchUrl`, `parseBaytHtml`, `parseBaytDetailHtml`, `baytAdapter` are consistent across all tasks.

## Execution Handoff

Plan complete and saved to `docs/plans/2026-12-16-bayt-portal.md`. Ready to execute inline task-by-task or via subagent-driven development.
