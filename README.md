# Job Radar

Local-first web dashboard for discovering legitimate job vacancies across Indonesian, MENA, and global remote job boards, with instant keyword or offline resume (PDF/DOCX) matching.

## Prerequisites & Easy Install

1. **Node.js 24+** (uses built-in `node:sqlite`):
   - **Installer (easiest):** Download and run the Windows installer for **v24+** from https://nodejs.org (keep the default options so `npm` is added to `PATH`).
   - **One-line Windows command (PowerShell):**
     ```powershell
     winget install OpenJS.NodeJS
     ```
2. **Google Chrome or Mozilla Firefox** — installed locally for browser-scraped job boards (Glints, JobStreet, Kalibrr, Dealls, KitaLulus, Bayt.com).

## Windows One-Click Launch (`Job Radar.exe`)

After installing Node.js 24+, download or clone this repository and double-click **`Job Radar.exe`** (keep it inside the `job-radar` folder; right-click → *Send to → Desktop (create shortcut)* if you want a Desktop shortcut):

- **First run:** Automatically checks Node.js 24+, runs `npm install` and `npm run build` in a progress window, starts the server silently in the background, and opens the dashboard in your default browser.
- **Subsequent runs:** Launches silently with no console window and automatically rebuilds the dashboard if `dist/web` is missing or older than `src/`.
- **Windows SmartScreen (first click only):** Because `Job Radar.exe` is an unsigned executable downloaded from GitHub, Windows may display *"Windows protected your PC"*. Click **More info → Run anyway** (or inspect `launcher/JobRadarLauncher.cs` and compile it yourself with `npm run build:exe`).
- **Stopping the server:** Open **Settings (gear icon) → Stop Server** inside the dashboard.

## Manual CLI Setup & Run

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

- Recompile the Windows launcher after editing `launcher/JobRadarLauncher.cs` (uses Windows' built-in `.NET Framework` `csc.exe`):

```bash
npm run build:exe
```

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
npm run build:exe
```

## Roadmap

- **Phase 1 (Completed):** Local-first dashboard, SQLite storage, 4 global remote API/RSS adapters (Remotive, RemoteOK, Jobicy, We Work Remotely), 4 Indonesian local-browser adapters (Glints, JobStreet, Kalibrr, Dealls), rule-based legitimacy scoring & red-flag detector, stateless drop-a-resume matching, bookmarks, and company blocklist.
- **Phase 2 (Current):** 15 job sources (adding LinkedIn, Bayt.com, Tech in Asia, KitaLulus, Himalayas, Arbeitnow, and Working Nomads), configurable multi-page scraping depth (`1–5` pages), LinkedIn regional search toggles, MENA location/currency normalization, shared Playwright browser session across scrapers, SQLite detail-enrichment cache, auto-building Windows `Job Radar.exe` launcher, and Indonesian scraper parser fixes.
- **Phase 3 (Planned):** Greenhouse/Lever company career pages, optional scheduled background refresh, and optional LLM gap analysis.
