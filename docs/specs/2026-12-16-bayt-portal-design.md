# Job Radar — Bayt.com Job Portal Design

**Goal:** Add [Bayt.com](https://www.bayt.com) as a 15th job source in `job-radar` to expand Middle East, North Africa (MENA), and international vacancy coverage, together with MENA country/currency normalization and Country filter support, using the existing local-browser scraping architecture and non-bypassing challenge handling.

---

## Context

Phase 1 ([2026-11-30-phase-1-core-dashboard-design.md](./2026-11-30-phase-1-core-dashboard-design.md)) and Phase 2 ([2026-12-02-phase-2-scraper-expansion-design.md](./2026-12-02-phase-2-scraper-expansion-design.md)) established a 14-source local-first dashboard with a shared Playwright browser pool (`withBrowserContext`), multi-page pagination (`scrapePaginatedBrowserPages`), SQLite detail-enrichment caching (`getEnrichedUrls`), non-bypassing challenge detection (`detectChallengePage`), and automatic one-time enablement of newly added sources via `knownSources`.

Direct HTTP probing of `https://www.bayt.com/en/international/jobs/software-engineer-jobs/` confirmed that Bayt exposes no public API or RSS feed and returns a Cloudflare `403` (`Just a moment...`) challenge to plain HTTP requests. Consequently, Bayt integrates as a `kind: 'browser'` adapter using the locally installed Chrome or Firefox browser (the same pattern used by Glints, JobStreet, Kalibrr, Dealls, and KitaLulus), and never attempts to bypass anti-bot challenges.

### Confirmed Decisions

| Question | Confirmed Answer |
|---|---|
| Region scope on Bayt.com | International hub (`/en/international/jobs/...`) by default, plus map active Country filter when set (e.g., UAE, Saudi Arabia, Qatar, Kuwait, Egypt) |
| MENA location & currency handling | Add MENA countries, major city aliases, and currencies (`AED`, `SAR`, `QAR`, `KWD`, `BHD`, `OMR`, `EGP`) to `normalize.ts`, and add top MENA countries to the `FilterRail` Country dropdown |
| Settings placement & default state | Place under `Global & Multi-Region` in Settings and auto-enable once on upgrade via the existing `knownSources` migration |
| Integration approach | Standard local-browser adapter (`playwright-core`) reusing shared browser helpers; no third-party scraper APIs or new dependencies |

---

## Architecture & Adapter Behavior

### Source Registration
- **`SourceId`:** Add `'bayt'` to `SourceId` and `ALL_SOURCES` (15 sources total).
- **`SOURCE_META['bayt']`:** `{ label: 'Bayt', kind: 'browser', region: 'Multi-Region' }`.
  - Because `region` is `'Multi-Region'`, `Repositories.upsertJobs()` passes `defaultCountry = null` to `normalizeWorkModeAndLocation()`, so each listing's country is inferred from its `locationRaw` rather than defaulted to Indonesia.
- **`ADAPTER_REGISTRY`:** Register `bayt: baytAdapter`.

### URL & Country Slug Mapping
- Base URL pattern:
  - With keyword: `https://www.bayt.com/en/{countrySlug}/jobs/{keyword-slug}-jobs/`
  - Empty keyword: `https://www.bayt.com/en/{countrySlug}/jobs/`
  - Pagination (page 2+): `?page={pageNum}` across `1..maxPages` (respecting `liveSearchMaxPages` / `updateDbMaxPages`).
- Country slug resolution from `query.location`:
  - Unset or unmapped location → `international`.
  - Mapped locations (case-insensitive match on country or major city):
    - United Arab Emirates / UAE / Dubai / Abu Dhabi → `uae`
    - Saudi Arabia / KSA / Riyadh / Jeddah → `saudi-arabia`
    - Qatar / Doha → `qatar`
    - Kuwait → `kuwait`
    - Bahrain / Manama → `bahrain`
    - Oman / Muscat → `oman`
    - Egypt / Cairo / Alexandria → `egypt`
    - Jordan / Amman → `jordan`
    - Lebanon / Beirut → `lebanon`
    - Morocco / Casablanca / Rabat → `morocco`
    - India → `india`
    - Pakistan → `pakistan`

### Listing & Detail Extraction
- **Search results (`parseBaytHtml`):**
  - Parses Bayt job cards (`li[data-js-job]` with fallback to `article`/`li` containing `a[href*="/job/"]`).
  - Canonicalizes `sourceUrl` (resolving relative paths against `https://www.bayt.com` and stripping query/hash parameters) and deduplicates per page and across pages.
  - Extracts title, company name (fallback `'Unknown'`), location text (fallback `'International'`), salary text (when displayed), card summary snippet, and posted date (ISO or relative date string when parseable).
- **Detail enrichment (`parseBaytDetailHtml`):**
  - Enriches un-cached URLs via `enrichJobsFromDetailPages`, skipping any URL already present in `ctx.getEnrichedUrls` (`length(trim(description)) >= 250`).
  - Prefers `extractJsonLdJobPosting(html)` (`description`, `hiringOrganization.name`, `datePosted`), falling back to Bayt's job description DOM container via `stripHtml`.

### Blocking, Cancellation & Error Rules
- Uses `withBrowserContext` (reusing `ctx.sharedBrowser` when provided by `ScrapeCoordinator`) and `scrapePaginatedBrowserPages`.
- **Non-bypassing policy:** `detectChallengePage` inspects each loaded page. If page 1 hits Cloudflare or CAPTCHA, the adapter returns `{ source: 'bayt', status: 'blocked', jobs: [], message }` immediately without attempting to solve or wait out the challenge. If page 2+ hits a challenge or navigation error, pagination stops cleanly and returns jobs already collected from earlier pages.
- Respects `ctx.signal` (`AbortSignal`) at every page transition and detail-enrichment step.

---

## Data Model & Normalization

No SQLite schema migration is required. Existing tables (`jobs`, `saved_jobs`, `blocked_companies`, `scrape_runs`, `settings`) support `'bayt'` without changes.

### Settings Auto-Migration
- Adding `'bayt'` to `ALL_SOURCES` automatically triggers the existing `knownSources` check in `Repositories.getSettings()`: existing installations append `'bayt'` to `enabledSources` once and persist `knownSources`, preserving all other user-disabled sources.

### MENA Location & Currency Normalization (`src/shared/normalize.ts`)
- **Country & city recognition:**
  - Extend `COUNTRY_PATTERNS` with: `United Arab Emirates` (UAE, Dubai, Abu Dhabi, Sharjah), `Saudi Arabia` (KSA, Riyadh, Jeddah, Dammam, Khobar), `Qatar` (Doha), `Kuwait`, `Bahrain` (Manama), `Oman` (Muscat), `Egypt` (Cairo, Alexandria), `Jordan` (Amman), `Lebanon` (Beirut), `Morocco` (Casablanca, Rabat), `India`, `Pakistan`.
  - Add a lightweight MENA city alias map (`Dubai`, `Abu Dhabi`, `Sharjah`, `Riyadh`, `Jeddah`, `Dammam`, `Doha`, `Kuwait City`, `Manama`, `Muscat`, `Cairo`, `Alexandria`, `Amman`, `Beirut`, `Casablanca`, `Rabat`) so `city` and `country` populate cleanly for Bayt listings.
- **Currency parsing (`parseSalaryRange`):**
  - Recognize `AED`, `SAR`, `QAR`, `KWD`, `BHD`, `OMR`, and `EGP` (case-insensitive word boundaries, e.g., `AED 15,000 - 20,000`, `SAR 12k`). Existing `formatSalary()` in the web UI already renders arbitrary currency codes without modification.

---

## UI Updates

### Settings Drawer (`src/web/features/settings/SettingsDrawer.tsx`)
```
Enabled Job Sources
  INDONESIA & SEA
    [x] Glints              Local Browser
    ...
  GLOBAL & MULTI-REGION
    [x] LinkedIn            Fast API/HTTP
    [x] Bayt                Local Browser
    [x] Himalayas           Fast API/HTTP
    ...
```

### Filter Rail (`src/web/features/jobs/FilterRail.tsx`)
- Add top MENA countries to the Country `<select>`:
  - `United Arab Emirates`, `Saudi Arabia`, `Qatar`, `Kuwait`, `Egypt` (alongside existing options).
- The Sources filter checklist renders dynamically from `ALL_SOURCES` and `SOURCE_META`, so `Bayt` with the `Multi` region badge appears automatically.

### Documentation (`README.md`)
- Update the source count/roadmap note to reflect 15 sources including Bayt.com.

---

## Verification Scope

- Unit tests for Bayt URL/country-slug builder, `parseBaytHtml`, `parseBaytDetailHtml` (JSON-LD and DOM fallback), pagination, `getEnrichedUrls` cache skipping, and Cloudflare challenge handling (`status: 'blocked'`).
- Unit tests in `tests/normalize.test.ts` for MENA city/country extraction and `AED`/`SAR`/`QAR`/`KWD`/`EGP` salary parsing.
- Verification that `knownSources` migration auto-enables `bayt` in `tests/database.test.ts`.
- Full check commands: `npm run typecheck`, `npm test`, `npm run build`.
