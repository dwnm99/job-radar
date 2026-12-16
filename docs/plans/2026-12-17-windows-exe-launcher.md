# Job Radar — Windows `.exe` Launcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` or `superpowers:subagent-driven-development` to implement this plan task-by-task. Apply `ponytail` (`full` intensity): zero new npm dependencies, built-in Windows `csc.exe`, shortest clean C# launcher. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace `Start Job Radar.vbs` with a compiled native Windows launcher (`Job Radar.exe`) that checks Node.js 24+, auto-installs/auto-builds when missing or stale, starts the server silently, and opens the dashboard.

**Architecture:** Author a single C# source file (`launcher/JobRadarLauncher.cs`) compiled via a minimal Node build script (`scripts/build-exe.mjs` / `npm run build:exe`) invoking Windows' built-in `.NET Framework 4.x` `csc.exe -target:winexe`. Commit source, build script, and `Job Radar.exe`; remove `Start Job Radar.vbs`; update UI references and `README.md` onboarding docs.

**Tech Stack:** C# (.NET Framework 4.x `csc.exe`), Node.js 24+, React/TypeScript, Vitest.

---

## Global Constraints

- **Path root:** `d:\Code\VibeCode\job-radar` — all paths below are relative to this root.
- **Zero new npm dependencies:** Use only built-in Node.js modules in `scripts/build-exe.mjs` and built-in .NET Framework 4.x assemblies in `launcher/JobRadarLauncher.cs`.
- **Safe path handling:** Handle spaces in `appDir` without shell injection or broken `cd` commands (`WorkingDirectory = appDir`).
- **Verify commands:**
  - `npm run build:exe`
  - End-to-end test of `Job Radar.exe --no-browser` (missing build + stale build + `/api/health` + `/api/server/shutdown`)
  - `npm run typecheck`
  - `npm test`
  - `npm run build`

---

## Data Model Reference

No TypeScript data model or SQLite schema changes. Existing server endpoints used by the launcher:
- `GET /api/health` → HTTP `200` when server is ready (`src/server/app.ts`)
- `POST /api/server/shutdown` → triggers graceful shutdown (`src/server/app.ts`)

---

### Task 1: Create C# Launcher, Build Script, and Compile `Job Radar.exe`

**Files:**
- Create: `launcher/JobRadarLauncher.cs`
- Create: `scripts/build-exe.mjs`
- Modify: `package.json:6-13`
- Delete: `Start Job Radar.vbs`
- Create (compiled): `Job Radar.exe`

**Interfaces:**
- Produces: `npm run build:exe` script and repo-root `Job Radar.exe` supporting optional `--no-browser` flag.

- [ ] **Step 1: Write `launcher/JobRadarLauncher.cs`**
  - Parse `PORT` from `.env` (comments/quotes stripped, range `1..65535`, default `3000`).
  - Fast-path `/api/health` check (`HttpWebRequest`, 500ms timeout); if already healthy, open browser (unless `--no-browser`) and exit `0`.
  - Check `node -v` major version `>= 24`; show friendly `MessageBox` with `https://nodejs.org` and `winget install OpenJS.NodeJS` if missing or older.
  - Detect `needsInstall` (`node_modules` or `.bin/tsx.cmd` or `.bin/vite.cmd` missing) and `needsBuild` (`dist/web/index.html` missing or older than `src/web`, `src/shared`, `index.html`, `package.json`, `vite.config.ts`, `tsconfig.json`).
  - Run required setup steps in a visible titled PowerShell console window (`cmd /c '<cmd> 2>&1' | Tee-Object -FilePath 'data\build.log'; exit $LASTEXITCODE`) and abort with `MessageBox` if exit code is non-zero.
  - Launch `cmd.exe /c npm start > "data\server.log" 2>&1` hidden (`CreateNoWindow = true`).
  - Poll `/api/health` every 500ms for up to 20s; open browser on HTTP `200` (unless `--no-browser`), else show `MessageBox` pointing to `data\server.log`.

- [ ] **Step 2: Write `scripts/build-exe.mjs` and add `"build:exe"` to `package.json`**
  - Locate `csc.exe` in `Framework64\v4.0.30319` or `Framework\v4.0.30319`.
  - Compile `launcher/JobRadarLauncher.cs` to `Job Radar.exe` with `-nologo -target:winexe -optimize+ -r:System.Windows.Forms.dll`.

- [ ] **Step 3: Remove `Start Job Radar.vbs` and run `npm run build:exe`**
  - Run: `npm run build:exe`
  - Expected: exits `0` and produces `Job Radar.exe` (~10–15 KB).

- [ ] **Step 4: Commit Task 1**
  - Commit `launcher/JobRadarLauncher.cs`, `scripts/build-exe.mjs`, `package.json`, `Job Radar.exe`, and removal of `Start Job Radar.vbs`.

---

### Task 2: Update UI Copy & `README.md` Onboarding Guide

**Files:**
- Modify: `src/web/App.tsx:185-190`
- Modify: `src/web/features/settings/SettingsDrawer.tsx:304-310`
- Modify: `README.md:1-45`

- [ ] **Step 1: Replace `Start Job Radar.vbs` copy with `Job Radar.exe` in `src/web/App.tsx` and `src/web/features/settings/SettingsDrawer.tsx`**

- [ ] **Step 2: Update `README.md`**
  - Add clear **Prerequisites & Easy Install** section explaining how to install Node.js 24+ (`https://nodejs.org` or `winget install OpenJS.NodeJS`) and Chrome/Firefox.
  - Update **Windows One-Click Launch** to describe `Job Radar.exe` (first-run auto-install/auto-build, auto-rebuild after updates, Windows SmartScreen *More info → Run anyway* note, desktop shortcut/taskbar pinning, and `npm run build:exe`).

- [ ] **Step 3: Commit Task 2**

---

### Task 3: End-to-End Verification

- [ ] **Step 1: Verify missing-build auto-build & launch with `Job Radar.exe --no-browser`**
  - Delete `dist/web`, run `.\Job Radar.exe --no-browser`, assert `dist/web/index.html` exists, `GET /api/health` returns `200`, then `POST /api/server/shutdown` stops it cleanly.

- [ ] **Step 2: Verify stale-build auto-rebuild with `Job Radar.exe --no-browser`**
  - Record `dist/web/index.html` timestamp, touch a timestamp on `index.html`, run `.\Job Radar.exe --no-browser`, assert `dist/web/index.html` was rebuilt newer, `GET /api/health` returns `200`, then `POST /api/server/shutdown` stops it cleanly. Restore clean git state if needed.

- [ ] **Step 3: Run full test & build suite**
  - Run `npm run typecheck`, `npm test`, and `npm run build`.
  - Expected: all exit `0`.

---

## Self-Review

- **Spec coverage:** Every decision from `docs/specs/2026-12-17-windows-exe-launcher-design.md` is covered: Node 24+ check, auto `npm install` + auto `npm run build` on missing/stale `dist/web`, `Job Radar.exe` committed and `Start Job Radar.vbs` removed, `App.tsx`/`SettingsDrawer.tsx` updated, `README.md` with easy Node.js install & SmartScreen note, and end-to-end verification.
- **Placeholder scan:** No TBD/TODO entries; exact file paths, flags, and verification steps specified.

## Execution Handoff

Plan complete and saved to `docs/plans/2026-12-17-windows-exe-launcher.md`. Executing inline now.
