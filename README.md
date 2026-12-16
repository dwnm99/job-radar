# Job Radar

Local-first web dashboard for discovering legitimate job vacancies across Indonesian and global remote job boards, with instant keyword or offline resume (PDF/DOCX) matching.

## Prerequisites

- Node.js 24+ (uses built-in `node:sqlite`)
- Locally installed Google Chrome or Mozilla Firefox (for Indonesian job board scraping via `playwright-core`)

## Setup & Run

```bash
npm install
cp .env.example .env
npm run dev
```

- Development UI: `http://localhost:5173` (proxies `/api` to `http://127.0.0.1:3000`)
- Production build & single-server start:

```bash
npm run build
npm start
```

### Windows One-Click Launch (No Terminal)

After building once (`npm run build`), double-click **`Start Job Radar.vbs`** (you can right-click → *Send to → Desktop (create shortcut)*). It starts the server silently in the background and opens the dashboard in your default browser. To stop the server cleanly, open **Settings (gear icon) → Stop Server** inside the dashboard.

## Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address (set to `0.0.0.0` to share on LAN with relatives) |
| `PORT` | `3000` | HTTP server port |
| `DB_PATH` | `data/jobs.db` | Local SQLite database file path |

## Verification Commands

```bash
npm run typecheck
npm test
npm run build
```

## Roadmap

- **Phase 1 (Completed):** Local-first dashboard, SQLite storage, 4 global remote API/RSS adapters (Remotive, RemoteOK, Jobicy, We Work Remotely), 4 Indonesian local-browser adapters (Glints, JobStreet, Kalibrr, Dealls), rule-based legitimacy scoring & red-flag detector, stateless drop-a-resume matching, bookmarks, and company blocklist.
- **Phase 2 (Current):** 15 job sources (adding LinkedIn, Bayt.com, Tech in Asia, KitaLulus, Himalayas, Arbeitnow, and Working Nomads), configurable multi-page scraping depth (`1–5` pages), LinkedIn regional search toggles, MENA location/currency normalization, shared Playwright browser session across scrapers, SQLite detail-enrichment cache, and Indonesian scraper parser fixes.
- **Phase 3 (Planned):** Greenhouse/Lever company career pages, optional scheduled background refresh, and optional LLM gap analysis.
