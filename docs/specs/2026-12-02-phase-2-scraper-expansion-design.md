# Job Radar — Phase 2 Scraper Expansion & Reliability Design

**Goal:** Substantially increase the volume, regional breadth, and description quality of legitimate job listings in `job-radar` without slowing down local scrapes. Phase 2 expands coverage from 8 to 14 sources (adding LinkedIn public listings for both Indonesia and Worldwide Remote, Tech in Asia, KitaLulus, Himalayas, Arbeitnow, and Working Nomads), adds configurable multi-page pagination and shared-browser execution, eliminates redundant detail-page fetches via an existing-URL cache, and fixes missing descriptions and broken card parsers in existing Indonesian adapters (Glints, JobStreet, Kalibrr, Dealls).

---

## Context

Phase 1 ([2026-11-30-phase-1-core-dashboard-design.md](./2026-11-30-phase-1-core-dashboard-design.md)) delivered the local-first full-stack dashboard (Node 24 + Hono + built-in `node:sqlite` + React/Tailwind + `playwright-core`) with 4 Indonesian browser adapters (`glints`, `jobstreet`, `kalibrr`, `dealls`) and 4 global remote API/RSS adapters (`remotive`, `remoteok`, `jobicy`, `wwr`).

Baseline audit of Phase 1 scraping (`data/jobs.db` and `scrape_runs`) identified five concrete bottlenecks:
1. **Single-page limit:** Every Indonesian browser adapter only reads page 1, capping listings per query.
2. **Repeated browser launches:** Each adapter opens a fresh Chrome/Firefox process per query (`keywords × browserSources`, e.g., 20 browser launches during a 5-keyword `Update DB` run).
3. **Missing descriptions on Glints and Dealls:** `enrichJobsFromDetailPages()` capped enrichment at `15` jobs per query (leaving jobs #16–#30 with 4-line card summaries) and read `page.content()` immediately on `domcontentloaded` without waiting for description hydration.
4. **Broken Indonesian adapters:** `jobstreet` returned 0 jobs across recent runs due to outdated selectors/URL handling, and `kalibrr` parsed the `"View Post"` button text as both `title` and `company` so all 15 cards collapsed into a single `dedupe_hash`.
5. **Narrow source mix:** High-yield public sources — notably LinkedIn, Tech in Asia, KitaLulus, Himalayas, Arbeitnow, and Working Nomads — were not yet integrated.

Live endpoint checks confirmed that LinkedIn's public `/jobs/search`, Tech in Asia's public `/api/2.0/job-postings`, Himalayas `/jobs/api/search`, Arbeitnow `/api/job-board-api`, Working Nomads `/api/exposed_jobs/`, and KitaLulus are publicly accessible without login or Cloudflare challenges. Cake.me and Loker.id returned Cloudflare 403 challenges and are intentionally excluded.

### Confirmed Decisions

| Question | Confirmed Answer |
|---|---|
| Main Phase 2 priority | Both: add LinkedIn + high-yield new sources, and paginate/fix existing boards deeper |
| New source groups | LinkedIn (public listings) + Global Remote open APIs (Himalayas, Arbeitnow, Working Nomads) + Indonesian/SEA boards (Tech in Asia API, KitaLulus browser) |
| Scrape depth & speed balance | Configurable depth in Settings (default: `2` pages for Live Search, `3` pages for Update DB, range `1–5`) + skip detail-page fetches for URLs already stored with full descriptions in SQLite |
| LinkedIn Indonesia vs. Worldwide | Automatic dual-pass default (`Indonesia` + `Worldwide (Remote)` with `f_WT=2`) for the same keyword; configurable LinkedIn regions in Settings; Live Search passes active Country/City filter when selected |
| Existing Indonesian scraper quality | Fix missing full descriptions on Glints & Dealls (remove 15-job cap, wait for description hydration, backfill thin existing rows), fix JobStreet 0-result scraping, and fix Kalibrr `"View Post"` card parsing |

---

## Architecture & Scrape Engine Upgrades

### 1. Shared Browser Lifecycle per Scrape Run
- `ScrapeCoordinator` lazily launches **at most one Playwright `Browser` instance per `ScrapeRun`** (only when one or more enabled sources in the run have `kind: 'browser'`) and closes it cleanly in a `finally` block or immediately upon user cancellation (`AbortSignal`).
- Each browser adapter receives the shared `Browser` via `AdapterContext` and opens its own isolated `BrowserContext` per source (preserving cookie/storage isolation between boards while maintaining the existing cap of 2 concurrent browser sources).
- Browser adapters remain independently runnable (e.g., in unit tests or standalone calls) by falling back to launching a one-off browser when no shared `Browser` is supplied on `AdapterContext`.

### 2. Configurable Multi-Page Contract (`maxPages`)
- `ScrapeQuery` adds `maxPages?: number` alongside `maxResults?: number`.
- `ScrapeCoordinator` resolves `maxPages` from `AppSettings`: `settings.liveSearchMaxPages` for `live_search` runs and `settings.updateDbMaxPages` for `update_db` runs, scaling `maxResults` proportionally so multi-page results are not truncated at 30.
- Paginated adapters iterate pages `1..maxPages` with polite inter-page pauses (`700–1500ms`), stopping early whenever a page yields zero newly discovered listing URLs, reaches the source's last page, or hits cancellation.

### 3. Existing-URL Detail-Enrichment Cache & Non-Destructive Upserts
- `Repositories` exposes `getEnrichedUrls(urls: string[]): Set<string>`, returning the subset of `source_url` values already in `jobs` whose `length(trim(description)) >= 250`.
- `AdapterContext` exposes `getEnrichedUrls(urls: string[]): Set<string>` so every detail-enriching adapter (`glints`, `jobstreet`, `kalibrr`, `dealls`, `kitalulus`, `linkedin`) skips fetching detail pages for already-enriched URLs while still enriching:
  - Brand-new listing URLs not yet in SQLite.
  - Previously stored listing URLs whose existing description is thin (`< 250` characters), automatically backfilling Phase 1 summary-only rows.
- `enrichJobsFromDetailPages()` removes the hardcoded 15-job cap in favor of a generous per-query safety cap (`60` un-cached jobs), adds an optional `waitSelector` per source so SPA/Next.js descriptions finish rendering before reading HTML, and supports an optional HTTP SSR fast-path (try lightweight HTTP `fetch` for JSON-LD / SSR HTML before opening a Playwright tab when supported by the board).
- `Repositories.upsertJobs()` preserves richer stored descriptions on conflict: an incoming description only replaces the stored `description` if `length(trim(incoming)) > length(description)` (or if the stored description is empty). This guarantees skipped detail-page fetches never downgrade a full stored description back to a short search-card summary.

### 4. Per-Run Static-Feed Cache
- `AdapterContext` provides a run-scoped `feedCache: Map<string, Promise<unknown>>` shared across keywords within a single `ScrapeRun`.
- Static-feed adapters (`remoteok`, `wwr`, `workingnomads`) cache their raw upstream response per run so a 5-keyword `Update DB` downloads each feed once instead of 5 times.

---

## Source Adapters (14 Total)

### New Adapters (6)

| Source ID | Label | Kind | Region | Discovery & Pagination | Detail Enrichment & Blocking Policy |
|---|---|---|---|---|---|
| `linkedin` | LinkedIn | `api` (HTTP) | `Multi-Region` | Fetches public `/jobs/search?keywords=<q>&location=<loc>&start=<offset>` (`offset = 0, 25, ...`, up to `maxPages`). When `query.location` is provided, searches that location directly (adding `f_WT=2` when `location` is `Worldwide`). When `query.location` is unset, runs each enabled region from `settings.linkedinRegions` (default: `Indonesia` + `Worldwide (Remote)` with `f_WT=2`), deduplicated by LinkedIn job ID. | Enriches un-cached `/jobs/view/<id>` pages over HTTP (concurrency 2, staggered delay, up to 25 new jobs per region/query) extracting JSON-LD / `.show-more-less-html__markup`. Immediately returns `status: 'blocked'` if page 1 returns HTTP 429/999, CAPTCHA, or `/authwall`. If page 2+ rate-limits after page 1 succeeded, stops pagination cleanly and keeps collected jobs. |
| `techinasia` | Tech in Asia | `api` (JSON) | `Multi-Region` | Paginates public `GET /api/2.0/job-postings?page=<p>&per_page=25&query=<q>` up to `maxPages`. | Full descriptions, salaries, work arrangement (`is_remote` / `work_arrangement`), skills, city/country, and publish timestamps are included in JSON; no detail fetches required. |
| `kitalulus` | KitaLulus | `browser` | `Indonesia` | Uses shared Playwright browser against KitaLulus public search, paginating/scrolling up to `maxPages` to cover broad non-tech and tech Indonesian roles. | Enriches un-cached detail URLs via `enrichJobsFromDetailPages` (JSON-LD + DOM selector fallback). Returns `status: 'blocked'` on any challenge page. |
| `himalayas` | Himalayas | `api` (JSON) | `Global Remote` | Paginates `GET https://himalayas.app/jobs/api/search?q=<q>&page=<p>` up to `maxPages`. | Full descriptions, `minSalary`/`maxSalary`/`currency`, `locationRestrictions` (empty → `remote_worldwide`, non-empty → `remote_country`), tags, and `pubDate` included directly in JSON. |
| `arbeitnow` | Arbeitnow | `api` (JSON) | `Global Remote` | Paginates `GET https://www.arbeitnow.com/api/job-board-api?page=<p>` up to `maxPages` (stopping early when `links.next` is null) and filters with `matchesQueryText`. | Full HTML-stripped descriptions, `remote` flag, `location`, `tags`, and `created_at` included directly in JSON. |
| `workingnomads` | Working Nomads | `api` (JSON) | `Global Remote` | Fetches `GET https://www.workingnomads.com/api/exposed_jobs/` (cached via `feedCache` per run) and filters with `matchesQueryText`. | Full HTML-stripped descriptions, `location`, `tags`, `category_name`, and `pub_date` included directly in JSON. |

### Upgrades & Fixes to Existing Adapters (8)

- **`glints`:** Paginate `?page=1..maxPages` (extracting structured `__NEXT_DATA__` per page and stopping early when a page returns 0 new job IDs). Enrich all un-cached jobs (removing the 15-job cap) using an HTTP JSON-LD/SSR fast-path with Playwright fallback (`waitSelector` for description container).
- **`jobstreet`:** Update live search URL, card selectors, and detail selectors against current JobStreet Indonesia pages (fixing the 0-result regression), add `?page=1..maxPages` pagination, and enrich un-cached detail pages with explicit description `waitSelector`.
- **`kalibrr`:** Fix card parsing so real job title, company name, and location are extracted instead of `"View Post"` (fixing the 15→1 hash-collision bug), add multi-page pagination/load-more up to `maxPages`, and enrich un-cached detail pages.
- **`dealls`:** Paginate/scroll up to `maxPages` batches on search results, fix detail-page hydration waiting (`waitSelector` + `__NEXT_DATA__` / JSON-LD extraction) so full descriptions replace card-only text, and enrich all un-cached jobs.
- **`remotive`, `jobicy`:** Scale requested limits proportionally with `maxPages` (respecting each API's maximum).
- **`remoteok`, `wwr`:** Cache raw feed responses in `AdapterContext.feedCache` during multi-keyword `Update DB` runs and increase result caps with `maxPages`.

---

## Data Model & Settings Changes

No destructive SQLite schema changes are required; existing tables (`jobs`, `saved_jobs`, `blocked_companies`, `scrape_runs`, `settings`) remain compatible.

### `SourceId` & `SOURCE_META`
- `SourceId` expands from 8 to 14 identifiers:
  - Indonesia / SEA: `glints`, `jobstreet`, `kalibrr`, `dealls`, `kitalulus`, `techinasia`
  - Global / Multi-Region: `linkedin`, `remotive`, `remoteok`, `jobicy`, `wwr`, `himalayas`, `arbeitnow`, `workingnomads`
- `SOURCE_META[id].region` expands to `'Indonesia' | 'Global Remote' | 'Multi-Region'`.
  - Only sources with `region === 'Indonesia'` pass `defaultCountry = 'Indonesia'` to `normalizeWorkModeAndLocation()`.
  - `Multi-Region` sources (`linkedin`, `techinasia`) pass `defaultCountry = null` so each job's country is derived accurately from `locationRaw` (preventing Worldwide or Singapore listings from being mislabeled as Indonesia).

### `AppSettings` (Stored in `settings.value_json`)
New fields with safe defaults merged on read by `getSettings()`:

| Field | Type | Default | Constraints / Migration |
|---|---|---|---|
| `liveSearchMaxPages` | `number` | `2` | Integer clamped to `1–5` |
| `updateDbMaxPages` | `number` | `3` | Integer clamped to `1–5` |
| `linkedinRegions` | `LinkedInRegion[]` | `['indonesia', 'worldwide_remote']` | Array of `'indonesia' \| 'worldwide_remote'` (at least one, or falls back to default; custom string regions optional via location filter) |
| `knownSources` | `SourceId[]` | All current `ALL_SOURCES` | Internal migration tracker: on upgrade from Phase 1, any `SourceId` present in `ALL_SOURCES` but missing from `knownSources` is automatically appended to `enabledSources` once and persisted, preserving any sources the user intentionally disabled |

### `jobs` Index (Performance)
- Add a non-unique SQLite index `CREATE INDEX IF NOT EXISTS idx_jobs_source_url ON jobs(source_url)` so `getEnrichedUrls(urls)` performs fast indexed lookups even as the local database grows to thousands of listings.

---

## UI Updates

### Settings Drawer (`SettingsDrawer.tsx`)
```
+---------------------------------------------------+
| Scraper & Browser Settings                    [X] |
+---------------------------------------------------+
| Local Browser (Chrome / Firefox / Headless)       |
| ...                                               |
|                                                   |
| Scrape Depth                                      |
| Live Search pages per source:  [ 2 ]  (1-5)       |
| Update DB pages per source:    [ 3 ]  (1-5)       |
|                                                   |
| LinkedIn Search Regions (when no filter set)      |
| [x] Indonesia (on-site, hybrid, remote ID)        |
| [x] Worldwide (Remote only)                       |
|                                                   |
| Enabled Job Sources                               |
|   Indonesia & SEA                                 |
|   [x] Glints                 Local Browser        |
|   [x] JobStreet              Local Browser        |
|   [x] Kalibrr                Local Browser        |
|   [x] Dealls                 Local Browser        |
|   [x] KitaLulus              Local Browser        |
|   [x] Tech in Asia           Fast API             |
|                                                   |
|   Global & Multi-Region                           |
|   [x] LinkedIn               Fast HTTP            |
|   [x] Himalayas              Fast API             |
|   [x] Arbeitnow              Fast API             |
|   [x] Working Nomads         Fast API             |
|   [x] Remotive               Fast API             |
|   [x] RemoteOK               Fast API             |
|   [x] Jobicy                 Fast API             |
|   [x] We Work Remotely       Fast RSS             |
|                                                   |
| Watchlist Keywords / DB Maintenance / Stop Server |
+---------------------------------------------------+
```

### Dashboard Live Search Location Pass-Through (`App.tsx` & `FilterRail.tsx`)
- When the user has selected a Country or City in `FilterRail` (e.g., `Singapore`, `Jakarta`, or `Worldwide`) and clicks **Scrape Live**, `handleScrapeLive()` passes that `location` to `POST /api/scrape/live`. When no Country/City filter is active, `location` is omitted and LinkedIn runs all enabled `linkedinRegions`.
- `FilterRail` renders the 14 sources inside a compact scrollable list grouped or cleanly spaced so it does not push down other filter controls.
- `ScrapeProgressStrip` displays per-source badges dynamically from `SOURCE_META` for all active sources in the current run.

---

## Polite Scraping, Access & Error Handling Rules

- **Strict no-bypass policy:** No CAPTCHA solving, Cloudflare bypassing, credentialed login automation, or anti-bot evasion. If any board (including LinkedIn or KitaLulus) returns HTTP 403/429/999, an authwall, or a verification challenge on page 1, the adapter stops immediately and reports `status: 'blocked'` with a clear user-facing explanation.
- **Graceful partial pagination:** If a source succeeds on page 1 and encounters a rate limit or transient error on page 2+, the adapter stops paginating that source and returns the already-parsed jobs with an informational message instead of discarding page 1 results.
- **Per-request & per-page timeouts:** HTTP requests remain bounded (`15–20s` per request), browser page navigations remain bounded (`35s` search page, `15s` detail page), and `AbortSignal` cancels in-flight fetches and closes the shared browser promptly when the user clicks Cancel.
- **Legitimacy scoring:** All 14 adapters are recognized as established sources in `legit-scorer.ts`; thin/un-enriched cards continue to be transparently scored so users can see if a listing lacked a full description.

---

## Testing & Verification Strategy

1. **Unit Tests (Vitest — offline fixtures):**
   - Parser tests with realistic HTML/JSON fixtures for all 6 new adapters (`linkedin`, `techinasia`, `kitalulus`, `himalayas`, `arbeitnow`, `workingnomads`).
   - Regression tests for fixed parsers (`jobstreet` live card & detail HTML, `kalibrr` real title/company vs. `"View Post"`, `glints` pagination & detail enrichment, `dealls` detail extraction).
   - Engine & DB tests: shared browser launch count (1 browser for N queries/sources), pagination early-stop, `feedCache` single-fetch reuse, `getEnrichedUrls` skipping enriched URLs while still enriching thin `< 250`-char URLs, non-destructive `upsertJobs` description merging, and Phase 1 → Phase 2 settings migration (`knownSources`, `liveSearchMaxPages`, `updateDbMaxPages`, `linkedinRegions`).
   - API validation tests for new `PATCH /api/settings` fields (`liveSearchMaxPages`, `updateDbMaxPages`, `linkedinRegions`) and `POST /api/scrape/live` location pass-through.
2. **Typecheck, Test Suite & Build:**
   - `npm run typecheck`, `npm test`, and `npm run build` must all pass cleanly.
3. **Live Smoke Verification:**
   - Run a targeted live verification against each new and fixed source to confirm real titles, real companies, accurate locations/work modes, and full descriptions (verifying JobStreet > 0 results, Kalibrr real titles, and Glints/Dealls full descriptions).
