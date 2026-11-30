# Job Radar — Phase 1 Core Dashboard Design

**Goal:** Build a local-first web dashboard (`job-radar`) that helps Indonesian citizens and their relatives discover legitimate job vacancies across Indonesian and global remote job boards. Users can open the app immediately to search by keyword or drop a resume file (PDF/DOCX) for instant local skill/role matching, filter by work mode (on-site, hybrid, country-remote, or remote worldwide) and location, inspect transparent legitimacy scores and red-flag warnings, and trigger live or batch scrapes using public feeds and their locally installed Chrome or Firefox browser.

---

## Context

Greenfield project created in `d:\Code\VibeCode\job-radar`. No prior specs or code exist.

Local environment baseline:
- Node.js `v24.16.0` (includes built-in `node:sqlite`) and npm `11.13.0`
- Local browsers installed: Google Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`) and Mozilla Firefox (`C:\Program Files\Mozilla Firefox\firefox.exe`)
- Python is `3.7.9` (not used; entire stack runs on Node 24 + TypeScript to avoid runtime upgrades)

### Confirmed Decisions

| Question | Confirmed Answer |
|---|---|
| Deployment & access model | Local-first web app running on `localhost`, optionally shareable over LAN/tunnel when relatives need access |
| Phase 1 job sources | Indonesian boards (Glints, JobStreet, Kalibrr, Dealls) + Global remote open feeds/APIs (Remotive, RemoteOK, Jobicy, We Work Remotely) |
| Legitimacy verification | Rule-based legit score (0–100) with transparent red-flag detector + personal company blocklist and job bookmarking/tracking |
| Resume matching | 100% local, offline, stateless PDF/DOCX parsing + TF-IDF & skill-overlap scoring; no user accounts or saved profiles required |
| UI language | English UI (with Bahasa Indonesia & English scam/location/title keyword coverage in the scoring and parsing engines) |
| Architecture | Single-repo TypeScript full-stack: Vite + React + Tailwind frontend, persistent Node 24 (Hono) API + SSE server, SQLite (`data/jobs.db`), Playwright driving local Chrome or Firefox |
| Project directory | `d:\Code\VibeCode\job-radar` |

---

## Architecture & Module Boundaries

The application runs as a single Node 24 process in production (`npm start` serves both API endpoints and the built React static bundle) and via Vite dev proxy + Node API in development (`npm run dev`).

### Directory Boundaries

- `src/shared/` — Pure TypeScript types, normalization helpers, work-mode/location parsers, and constants shared between server and web. No Node or browser-only imports.
- `src/server/` — Backend HTTP/SSE server, SQLite data access, scraping coordinator, source adapters, legitimacy scorer, and resume matcher.
  - `src/server/db/` — SQLite connection, schema migrations, and typed repositories (`jobs`, `saved_jobs`, `blocked_companies`, `scrape_runs`, `settings`).
  - `src/server/scrapers/` — Isolated source adapters implementing a single `JobSourceAdapter` contract, plus a shared Playwright browser launcher (`browser.ts`) that connects to local Chrome or Firefox.
  - `src/server/services/` — Pure domain logic and orchestration: `deduplicator`, `legit-scorer`, `location-normalizer`, `resume-parser`, `resume-matcher`, and `scrape-coordinator`.
  - `src/server/routes/` — REST endpoints and SSE stream for live scrape progress.
- `src/web/` — React + TypeScript + Tailwind CSS dashboard organized by feature (`jobs`, `resume`, `scrape`, `saved`, `settings`) importing only from `src/shared/` and `src/web/shared/` (never across sibling features).

### Scraping Architecture

Every source implements one uniform contract:
- Input: `{ query: string; location?: string; maxPages?: number; signal: AbortSignal }`
- Output: `{ source: SourceId; jobs: RawJob[]; status: 'ok' | 'blocked' | 'error'; message?: string }`

Two adapter categories:
1. **Direct API / RSS Adapters** (fast HTTP fetch, no browser launched):
   - `remotive` (Remotive public jobs JSON API)
   - `remoteok` (RemoteOK public JSON feed)
   - `jobicy` (Jobicy public remote jobs API)
   - `wwr` (We Work Remotely public RSS feeds)
2. **Local Browser Adapters** (Playwright using local Chrome or Firefox executable path):
   - `glints` (Glints Indonesia public search)
   - `jobstreet` (JobStreet Indonesia public search)
   - `kalibrr` (Kalibrr Indonesia public search)
   - `dealls` (Dealls Indonesia public search)

**Two Scrape Triggers:**
- **Update Database**: Iterates through saved watchlist keywords (configurable in Settings, seeded with sensible Indonesian & global defaults) across all enabled sources, upserts fresh jobs, and updates `last_seen_at`.
- **Live Search**: Triggered from the search bar (for a typed keyword) or from a dropped resume (for its top extracted roles). Queries SQLite immediately for instant results, then runs enabled scrapers concurrently (API adapters in parallel; browser adapters serialized or limited to 2 concurrent pages to keep RAM/CPU low on a personal PC) and streams per-source status updates via Server-Sent Events (`/api/scrape/stream`).

**Isolation & Polite Scraping Rules:**
- Each adapter runs with its own timeout (20s for API, 45s for browser) and isolated error handling; one source failing or blocking never aborts the run.
- Polite delays between page loads in browser adapters.
- **No CAPTCHA or anti-bot bypassing**: If a site presents a challenge or blocks automated access, the adapter immediately returns `status: 'blocked'` with a clear user-facing note so the user knows why that source was skipped.
- Browser mode defaults to headless, with a Settings toggle for visible (headed) mode and browser choice (`chrome` | `firefox`) with auto-detected Windows paths plus optional custom executable path.

---

## Data Model

Stored in local SQLite at `data/jobs.db` (WAL mode enabled for concurrent reads during scrapes).

### `jobs`
| Column | Type | Notes |
|---|---|---|
| `id` | `TEXT PK` | UUID v4 |
| `dedupe_hash` | `TEXT UNIQUE` | SHA-256 of normalized `company + title + work_mode + country + city` |
| `source` | `TEXT NOT NULL` | `glints` \| `jobstreet` \| `kalibrr` \| `dealls` \| `remotive` \| `remoteok` \| `jobicy` \| `wwr` |
| `source_url` | `TEXT NOT NULL` | Direct canonical URL to original posting |
| `title` | `TEXT NOT NULL` | Job title |
| `company` | `TEXT NOT NULL` | Company name |
| `company_normalized` | `TEXT NOT NULL` | Lowercased, stripped legal suffixes (`pt`, `tbk`, `inc`, `ltd`) for deduplication & blocklist matching |
| `location_raw` | `TEXT` | Original location string from source |
| `city` | `TEXT` | Normalized city (e.g., `Jakarta`, `Bandung`, `Surabaya`, `Yogyakarta`, `Bali`, `Singapore`) |
| `country` | `TEXT` | Normalized country (e.g., `Indonesia`, `Worldwide`, `Singapore`, `United States`) |
| `work_mode` | `TEXT NOT NULL` | `onsite` \| `hybrid` \| `remote_country` \| `remote_worldwide` \| `unknown` |
| `salary_min` | `INTEGER` | Optional parsed minimum salary |
| `salary_max` | `INTEGER` | Optional parsed maximum salary |
| `salary_currency` | `TEXT` | e.g., `IDR`, `USD`, `SGD` |
| `description` | `TEXT NOT NULL` | Plain text / cleaned markdown description |
| `tags_json` | `TEXT NOT NULL` | JSON string array of source tags/skills |
| `posted_at` | `TEXT` | ISO-8601 timestamp if available from source |
| `scraped_at` | `TEXT NOT NULL` | ISO-8601 timestamp of first discovery |
| `last_seen_at` | `TEXT NOT NULL` | ISO-8601 timestamp of most recent scrape seeing this job |
| `legit_score` | `INTEGER NOT NULL` | Computed 0–100 score |
| `legit_signals_json` | `TEXT NOT NULL` | JSON array of `{ code, label, impact, kind: 'positive' \| 'warning' \| 'red_flag' }` |
| `is_stale` | `INTEGER NOT NULL DEFAULT 0` | `1` if `posted_at` is older than 30 days or `last_seen_at` is older than 14 days |

### `saved_jobs`
| Column | Type | Notes |
|---|---|---|
| `job_id` | `TEXT PK FK -> jobs.id` | Bookmarked/tracked vacancy |
| `status` | `TEXT NOT NULL` | `saved` \| `applied` \| `interview` \| `rejected` |
| `notes` | `TEXT` | Optional free-text notes |
| `updated_at` | `TEXT NOT NULL` | ISO-8601 timestamp |

### `blocked_companies`
| Column | Type | Notes |
|---|---|---|
| `company_normalized` | `TEXT PK` | Normalized company key |
| `display_name` | `TEXT NOT NULL` | Original company name shown in Blocklist tab |
| `reason` | `TEXT` | Optional user note (e.g., "Asked for training fee") |
| `created_at` | `TEXT NOT NULL` | ISO-8601 timestamp |

### `scrape_runs`
| Column | Type | Notes |
|---|---|---|
| `id` | `TEXT PK` | UUID v4 |
| `trigger_type` | `TEXT NOT NULL` | `update_db` \| `live_search` |
| `query` | `TEXT` | Keyword(s) searched |
| `sources_json` | `TEXT NOT NULL` | Per-source summary (`status`, `found`, `new`, `message`) |
| `status` | `TEXT NOT NULL` | `running` \| `completed` \| `cancelled` \| `failed` |
| `jobs_found` | `INTEGER NOT NULL DEFAULT 0` | Total vacancies parsed |
| `jobs_new` | `INTEGER NOT NULL DEFAULT 0` | Newly inserted vacancies |
| `started_at` | `TEXT NOT NULL` | ISO-8601 timestamp |
| `finished_at` | `TEXT` | ISO-8601 timestamp |

### `settings`
Single-row or key-value table storing:
- `browser`: `chrome` | `firefox`
- `browser_executable_path`: optional override string (empty = auto-detect)
- `headless`: boolean (default `true`)
- `enabled_sources`: JSON array of active `SourceId`s
- `watchlist_keywords`: JSON array of keywords used by "Update Database" (default e.g. `["software engineer", "data analyst", "product manager", "ui ux designer", "admin finance"]`)

---

## Legitimacy Scoring & Resume Matching

### Rule-Based Legit Score (0–100)

Baseline score starts at **60** and is clamped to `[0, 100]`. Every adjustment appends a human-readable explanation to `legit_signals_json`:

- **Positive signals:**
  - `+15` Established source with valid direct listing URL
  - `+10` Clear company name (not "Confidential", "Anonymous", or single-word generic placeholder)
  - `+10` Detailed job description (≥ 300 characters with responsibilities/requirements structure)
  - `+10` Fresh posting (`posted_at` within 14 days)
  - `+5` Transparent salary range provided
- **Warnings & Red Flags:**
  - `-40` **Upfront fee / payment request** (matches English & Indonesian scam phrases: `registration fee`, `training fee`, `deposit`, `biaya administrasi`, `biaya pendaftaran`, `uang jaminan`, `transfer biaya`, `beli paket`)
  - `-30` **MLM / unrealistic income hype** (`penghasilan tidak terbatas`, `tanpa pengalaman gaji puluhan juta`, `rekrut member`, `bisnis rumahan modal kecil`, `unlimited passive income`)
  - `-25` **Unofficial contact-only application** (WhatsApp/Telegram number or personal `@gmail.com` / `@yahoo.com` email in description as the apply path)
  - `-20` **Vague / anonymous employer** (`confidential`, `perusahaan rahasia`, or missing company name)
  - `-15` **Thin or boilerplate description** (< 120 characters)
  - `-15` **Stale / likely ghost job** (`posted_at` older than 30 days)

Score bands surfaced in UI:
- `80–100`: **High Confidence** (green token)
- `60–79`: **Likely Legit** (neutral/teal token)
- `40–59`: **Caution** (amber token)
- `0–39`: **High Risk / Flagged** (red token; hidden by default when "Hide Flagged" is enabled)

### Stateless Drop-a-Resume Matching

No profile creation or persistence of resumes in SQLite is required. When the user drops a `.pdf` or `.docx` file:
1. **Local Text Extraction**: Server parses uploaded file in memory via `pdf-parse` (PDF) or `mammoth` (DOCX) and discards the binary immediately.
2. **Skill & Role Extraction**:
   - Matches normalized resume text against a curated, versioned dictionary of skills (covering software/data, design, finance/accounting, operations/admin, marketing, sales, HR, customer support, and common synonym groups like `reactjs`/`react`, `excel`/`spreadsheet`, `akuntansi`/`accounting`).
   - Infers up to 5 **Suggested Job Roles** from headline/experience title matches and dominant skill clusters.
3. **Interactive Refinement**: The UI displays the extracted skills and suggested role chips so the user can toggle/add/remove roles or click **"Scrape Live for These Roles"** to pull fresh vacancies.
4. **Local Scoring (0–100%)**:
   - `55%` Skill overlap score (Jaccard / recall-weighted match between resume skills and job required skills/tags/description)
   - `30%` TF-IDF cosine similarity between resume text and job title + description
   - `15%` Role title match boost (when job title matches one of the extracted/selected roles)
5. **Explainability**: Each job card displays the Match % badge plus up to 5 matched skills and key missing skills in the detail drawer.

---

## Dashboard UI & User Flows

```
+---------------------------------------------------------------------------------+
| JOB RADAR    [ Search role / keyword...      ] [ Drop Resume (PDF/DOCX) ]       |
|              [ Scrape Live ]  [ Update DB ]   [ Saved (4) ] [ Settings ]        |
+---------------------------------------------------------------------------------+
| Live Scrape Strip (collapsible, SSE): Glints: +14 new | Remotive: +9 | ...      |
+--------------------+---------------------------------+--------------------------+
| FILTERS            | RESULTS (128 jobs)   Sort: Best | JOB DETAIL DRAWER        |
|                    |---------------------------------|                          |
| Work Mode          | [88% Match] [Legit 90]          | Senior Frontend Engineer |
| [x] On-site        | Frontend Engineer               | PT Contoh Teknologi      |
| [x] Hybrid         | PT Contoh Teknologi · Jakarta   | Hybrid · Jakarta, ID     |
| [x] Remote (ID)    | Hybrid · Glints · 2d ago        | IDR 18M - 25M / mo       |
| [x] Remote Global  | Matched: React, TS, Tailwind    |                          |
|                    |---------------------------------| Legit Breakdown (90/100) |
| Country / City     | [74% Match] [Legit 85]          | + Direct Glints listing  |
| [Indonesia     v]  | React Developer (Worldwide)     | + Fresh (2 days ago)     |
| [Jakarta / Any  ]  | Acme Global · Remote Worldwide  | + Salary disclosed       |
|                    | Remote Global · Remotive · 4d   |                          |
| Legit Score        |---------------------------------| Resume Match (88%)       |
| ( ) All            | [61% Match] [Legit 35 - Risk]   | Matched: React, TS, CSS  |
| (*) 60+ Legit      | Admin Online Penghasilan Besar  | Missing: GraphQL         |
| ( ) 80+ Verified   | ... (hidden if Hide Flagged on) |                          |
| [x] Hide Flagged   |                                 | [Open Original Listing]  |
| [x] Hide Stale     |                                 | [Save v] [Block Company] |
|                    |                                 |                          |
| Source             |                                 | Full Description...      |
| [x] Glints ...     |                                 |                          |
| Posted Within      |                                 |                          |
| [14 days       v]  |                                 |                          |
+--------------------+---------------------------------+--------------------------+
```

### Key User Flows
1. **Quick Keyword Search**: Open `http://localhost:3000` -> type `"data analyst"` -> select `Hybrid` + `Jakarta` -> see matching DB results immediately -> optionally click **Scrape Live** to pull fresh postings across enabled boards.
2. **Drop-a-Resume Match**: Drag a relative's PDF/DOCX CV onto the top bar -> app displays extracted skills & suggested roles (e.g., `Finance Staff`, `Accounting`) -> results immediately re-rank by Match % -> click **Scrape Live** if fresh listings are needed for those roles.
3. **Database Refresh**: Click **Update DB** to refresh all watchlist keywords across enabled sources in the background while browsing.
4. **Safety & Curation**: Inspect the Legit Breakdown before applying; click **Block Company** on any shady employer to permanently hide all their current and future listings; bookmark promising jobs with status (`saved`, `applied`, `interview`, `rejected`).

---

## Access, Security & Testing

- **Local-First Network Access**: Binds to `127.0.0.1:3000` by default. Setting `HOST=0.0.0.0` in `.env` allows relatives on the same Wi-Fi/LAN to open the dashboard from their phone or laptop.
- **Privacy**: Uploaded resumes are processed strictly in memory on the local machine; no third-party AI APIs or external telemetry are called.
- **Design Tokens**: All colors (legit score tiers, work-mode badges, surfaces, borders, text) are defined as CSS custom properties in a central stylesheet — no hardcoded hex colors in components.
- **Testing Strategy (Vitest)**:
  - Unit-test all pure logic: `legit-scorer`, `location-normalizer` (Indonesian & global cities/work modes), `deduplicator`, `resume-matcher` (skill extraction, role suggestion, TF-IDF scoring), and each source's HTML/JSON parser using saved fixture snapshots.
  - Manual browser verification for end-to-end dashboard UI, live SSE progress, and real Chrome/Firefox Playwright runs.

---

## Phasing Roadmap

- **Phase 1 (This Spec)**: Local-first dashboard, SQLite storage, 4 global remote API/RSS adapters + 4 Indonesian Playwright adapters (local Chrome/Firefox), rule-based legit scoring & red-flag detector, stateless drop-a-resume matching, work-mode/location filters, bookmarks, and company blocklist.
- **Phase 2 (Future)**: Additional sources (LinkedIn public listings, Greenhouse/Lever company career pages), optional scheduled background refresh, and optional LLM-assisted resume gap analysis.
