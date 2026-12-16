# Job Radar — Windows `.exe` Launcher Design

**Goal:** Replace `Start Job Radar.vbs` with a tiny (~10 KB) native Windows executable (`Job Radar.exe`) compiled from C# via Windows' built-in .NET Framework compiler (`csc.exe`) that verifies Node.js 24+, automatically runs `npm install` and `npm run build` when dependencies or the web build are missing/stale, starts the server silently in the background, and opens the dashboard in the default browser — enabling friends who clone or download the repository on Windows to double-click a single `.exe` with no terminal commands.

---

## Context

Phase 1 ([2026-11-30-phase-1-core-dashboard-design.md](./2026-11-30-phase-1-core-dashboard-design.md)) shipped `Start Job Radar.vbs` for no-terminal Windows launch, which required running `npm install` and `npm run build` manually beforehand and relied on deprecated VBScript.

### Confirmed Decisions

| Question | Confirmed Answer |
|---|---|
| Auto-build trigger | Auto-run `npm install` if `node_modules` (or required binaries) is missing, and `npm run build` if `dist/web/index.html` is missing **or** older than frontend/shared source files |
| Existing `.vbs` & git tracking | Remove `Start Job Radar.vbs` completely; commit `launcher/JobRadarLauncher.cs`, `scripts/build-exe.mjs`, and the compiled `Job Radar.exe` directly into git |
| Prerequisites & friend onboarding | Verify Node.js `v24+` inside `Job Radar.exe` with a clear dialog if missing/outdated; document easy installation (`nodejs.org` / `winget`) and Windows SmartScreen first-click note in `README.md` |
| Implementation approach | Native .NET Framework C# WinExe (`csc.exe -target:winexe`) — zero extra dependencies, ~10 KB binary, reproducible via `npm run build:exe` |

---

## Architecture & Launcher Flow

### Source & Build Tooling
- **`launcher/JobRadarLauncher.cs`:** Single self-contained C# source file compiled against built-in .NET Framework 4.x (`System`, `System.Diagnostics`, `System.IO`, `System.Net`, `System.Windows.Forms`).
- **`scripts/build-exe.mjs`:** Minimal Node script invoked via `npm run build:exe` that locates `csc.exe` under `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` (falling back to `Framework\v4.0.30319\csc.exe`) and compiles `launcher/JobRadarLauncher.cs` into `Job Radar.exe` at the repo root.
- **`Job Radar.exe`:** Committed binary at repo root so Windows users who download/clone the repository can double-click it immediately.

### Execution Lifecycle
1. **Resolve paths & port:**
   - `appDir = AppDomain.CurrentDomain.BaseDirectory` (trimmed trailing separator).
   - Read `.env` in `appDir` if present and parse `PORT` (ignoring `#` comments and optional quotes, validating `1..65535`, default `3000`).
   - Support optional `--no-browser` flag (used for automated verification; omitted on normal double-click).
2. **Already-running fast path:**
   - Send HTTP `GET http://127.0.0.1:<PORT>/api/health` (500ms timeout).
   - If HTTP `200`, open `http://127.0.0.1:<PORT>` in the default browser (unless `--no-browser`) and exit `0` immediately without disturbing an active server or scrape.
3. **Node.js 24+ prerequisite check:**
   - Run `node -v` hidden and parse the major version (`v<major>.*`).
   - If `node` is not found or `major < 24`, show a native Windows `MessageBox` displaying the detected status and instructions (`https://nodejs.org` or `winget install OpenJS.NodeJS`), then exit `1`.
4. **Auto-install & auto-build check:**
   - `needsInstall`: `node_modules`, `node_modules\.bin\tsx.cmd`, or `node_modules\.bin\vite.cmd` is missing.
   - `needsBuild`: `dist\web\index.html` is missing, OR any file under `src\web` or `src\shared`, or any of `index.html`, `package.json`, `vite.config.ts`, `tsconfig.json` has a newer `LastWriteTimeUtc` than `dist\web\index.html`.
   - Ensure `data\` exists.
   - When `needsInstall` and/or `needsBuild` is true, run the needed command(s) (`npm install`, `npm run build`) inside a visible titled setup console window streaming live output while teeing to `data\build.log`. If any setup step exits non-zero, display a native `MessageBox` pointing to `data\build.log` and exit `1`.
5. **Silent server startup & readiness wait:**
   - Start `cmd.exe /c npm start > "data\server.log" 2>&1` with `WorkingDirectory = appDir` and `CreateNoWindow = true` (hidden).
   - Poll `http://127.0.0.1:<PORT>/api/health` every 500ms for up to 20 seconds (40 attempts).
   - On HTTP `200`, open `http://127.0.0.1:<PORT>` in the default browser (unless `--no-browser`) and exit `0`.
   - On timeout, show a native `MessageBox` pointing to `data\server.log` and exit `1`.

---

## UI & Documentation Updates

- Remove `Start Job Radar.vbs`.
- Replace `Start Job Radar.vbs` references with `Job Radar.exe` in:
  - `src/web/App.tsx` (shutdown confirmation screen)
  - `src/web/features/settings/SettingsDrawer.tsx` (Local Server section)
- Update `README.md` with:
  - **Quick Start (Windows — One-Click `.exe`)**: clone/download repo → install Node.js 24+ → double-click `Job Radar.exe`.
  - **Easy Requirement Installation**: direct `nodejs.org` LTS/Current installer link, one-line PowerShell `winget install OpenJS.NodeJS` command, and Chrome/Firefox requirement.
  - **First-click SmartScreen note**: explain *"Windows protected your PC" → More info → Run anyway* for unsigned GitHub executables.
  - **Rebuilding the Launcher**: `npm run build:exe` note for developers modifying `launcher/JobRadarLauncher.cs`.

---

## Verification Scope

- `npm run build:exe` cleanly compiles `Job Radar.exe`.
- End-to-end launcher test with `Job Radar.exe --no-browser`:
  1. Remove `dist/web` → run `Job Radar.exe --no-browser` → confirm `dist/web/index.html` is automatically rebuilt, server listens on `/api/health` (`200`), and `/api/server/shutdown` stops it cleanly.
  2. Touch a file in `src/web` → run `Job Radar.exe --no-browser` → confirm stale `dist/web` triggers an automatic rebuild and server starts cleanly, then shut down cleanly.
- `npm run typecheck`, `npm test`, and `npm run build` all pass.
