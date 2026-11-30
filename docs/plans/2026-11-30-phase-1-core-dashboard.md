# Job Radar — Phase 1 Core Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Ponytail intensity: **full** (prefer Node 24 stdlib `node:sqlite` / `node:crypto` / `fetch`, zero speculative abstractions, smallest working diff). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local-first TypeScript web dashboard (`job-radar`) that scrapes Indonesian and global remote job vacancies using public feeds and a locally installed Chrome/Firefox browser, scores job legitimacy with transparent rules, and matches vacancies against keywords or dropped PDF/DOCX resumes offline.

**Architecture:** Single Node 24 TypeScript repository with `src/shared/` (pure types and normalizers), `src/server/` (Hono REST + SSE API, `node:sqlite` database, Playwright/HTTP scraper adapters, legit scorer, local resume matcher), and `src/web/` (Vite + React + Tailwind CSS dashboard). Production serves the built static frontend directly from the Node server; development runs Vite proxy + tsx watch.

**Tech Stack:** Node.js `v24.16.0`, TypeScript, Hono + `@hono/node-server`, built-in `node:sqlite`, `playwright-core` (driving local Chrome/Firefox), `cheerio`, `pdf-parse`, `mammoth`, React 19, Vite, Tailwind CSS v4, `lucide-react`, Vitest.

---

## Global Constraints

- **Path root:** `d:\Code\VibeCode\job-radar` (all paths below are relative to this root).
- **Spec reference:** `docs/specs/2026-11-30-phase-1-core-dashboard-design.md`.
- **Runtime:** Node.js 24 ESM (`"type": "module"`). Use built-in `node:sqlite` (`DatabaseSync`), `node:crypto`, `node:fs`, `node:path`, and global `fetch`. Do NOT install `better-sqlite3` or full `playwright` (use `playwright-core` with local Chrome/Firefox executable paths).
- **Module boundaries:**
  - `src/shared/` has zero Node-only or browser-only imports.
  - `src/web/features/*` may import only from `src/shared/` and `src/web/shared/` — never from a sibling feature directory.
- **Copy & Language:** All user-facing UI copy, code, comments, and docs are in English. Scam detection, location parsing, and skill/role extraction support both English and Bahasa Indonesia job postings.
- **Design tokens:** Define all colors, surfaces, borders, text, and status hues as CSS custom properties in `src/web/styles/tokens.css`. Never hardcode hex/rgb color values in `.tsx` components.
- **Polite scraping:** Never bypass CAPTCHAs or anti-bot walls. If a challenge page is detected, return `{ status: 'blocked', jobs: [], message }` immediately.
- **No user profiles:** Resume upload is stateless in memory (never written to disk or SQLite).
- **Verify commands:**
  - Typecheck: `npm run typecheck`
  - Unit tests: `npm test`
  - Production build: `npm run build`

---

## Data Model Reference

Canonical types in `src/shared/types.ts` and SQLite tables in `src/server/db/database.ts`:

```ts
export type SourceId =
  | 'glints'
  | 'jobstreet'
  | 'kalibrr'
  | 'dealls'
  | 'remotive'
  | 'remoteok'
  | 'jobicy'
  | 'wwr';

export type WorkMode =
  | 'onsite'
  | 'hybrid'
  | 'remote_country'
  | 'remote_worldwide'
  | 'unknown';

export type SavedStatus = 'saved' | 'applied' | 'interview' | 'rejected';

export interface LegitSignal {
  code: string;
  label: string;
  impact: number;
  kind: 'positive' | 'warning' | 'red_flag';
}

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

export interface JobRecord {
  id: string;
  dedupeHash: string;
  source: SourceId;
  sourceUrl: string;
  title: string;
  company: string;
  companyNormalized: string;
  locationRaw: string;
  city: string | null;
  country: string | null;
  workMode: WorkMode;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  description: string;
  tags: string[];
  postedAt: string | null;
  scrapedAt: string;
  lastSeenAt: string;
  legitScore: number;
  legitSignals: LegitSignal[];
  isStale: boolean;
  savedStatus?: SavedStatus | null;
  savedNotes?: string | null;
  matchScore?: number;
  matchedSkills?: string[];
  missingSkills?: string[];
}

export interface BlockedCompany {
  companyNormalized: string;
  displayName: string;
  reason: string;
  createdAt: string;
}

export interface SourceRunSummary {
  source: SourceId;
  status: 'pending' | 'running' | 'ok' | 'blocked' | 'error';
  found: number;
  inserted: number;
  message?: string;
}

export interface ScrapeRun {
  id: string;
  triggerType: 'update_db' | 'live_search';
  query: string;
  sources: SourceRunSummary[];
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  jobsFound: number;
  jobsNew: number;
  startedAt: string;
  finishedAt: string | null;
}

export interface AppSettings {
  browser: 'chrome' | 'firefox';
  browserExecutablePath: string;
  headless: boolean;
  enabledSources: SourceId[];
  watchlistKeywords: string[];
}

export interface ResumeAnalysis {
  filename: string;
  extractedSkills: string[];
  suggestedRoles: string[];
  rawText: string;
}

export interface JobSearchFilters {
  q?: string;
  workModes?: WorkMode[];
  country?: string;
  city?: string;
  minLegitScore?: number;
  hideFlagged?: boolean;
  hideStale?: boolean;
  sources?: SourceId[];
  postedWithinDays?: number;
  includeBlocked?: boolean;
  limit?: number;
}
```

---

### Task 1: Project Scaffold, Shared Types & Design Tokens

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vite.config.ts`
- Create: `vitest.config.ts`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `index.html`
- Create: `src/shared/types.ts`
- Create: `src/web/styles/tokens.css`
- Test: `tests/smoke.test.ts`

**Interfaces:**
- Consumes: none
- Produces: all types in `src/shared/types.ts`, `ALL_SOURCES` and `DEFAULT_WATCHLIST` constants, CSS design tokens in `src/web/styles/tokens.css`, runnable `npm run typecheck` and `npm test`.

- [ ] **Step 1: Create `package.json`, TypeScript/Vite/Vitest configs, `.gitignore`, `.env.example`, and `index.html`**

Create `package.json`:
```json
{
  "name": "job-radar",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "concurrently -k -n api,web \"tsx watch src/server/index.ts\" \"vite\"",
    "build": "vite build",
    "start": "tsx src/server/index.ts",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "@hono/node-server": "^1.14.0",
    "cheerio": "^1.0.0",
    "hono": "^4.13.0",
    "lucide-react": "^0.511.0",
    "mammoth": "^1.13.0",
    "pdf-parse": "^2.4.5",
    "playwright-core": "^1.56.0",
    "react": "^19.1.0",
    "react-dom": "^19.1.0"
  },
  "devDependencies": {
    "@tailwindcss/vite": "^4.1.0",
    "@types/node": "^22.15.0",
    "@types/react": "^19.1.0",
    "@types/react-dom": "^19.1.0",
    "@vitejs/plugin-react": "^4.5.0",
    "concurrently": "^9.1.2",
    "tailwindcss": "^4.1.0",
    "tsx": "^4.20.0",
    "typescript": "^5.8.3",
    "vite": "^6.3.5",
    "vitest": "^3.1.4"
  }
}
```

Create `tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true
  },
  "include": ["src", "tests", "vite.config.ts", "vitest.config.ts"]
}
```

Create `vite.config.ts`:
```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
});
```

Create `vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
```

Create `.gitignore`:
```gitignore
node_modules/
dist/
data/
.env
*.db
*.db-shm
*.db-wal
```

Create `.env.example`:
```env
HOST=127.0.0.1
PORT=3000
DB_PATH=data/jobs.db
```

Create `index.html`:
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Job Radar — Legit Job Finder</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/web/main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 2: Create `src/shared/types.ts` and `src/web/styles/tokens.css`**

Create `src/shared/types.ts`:
```ts
export type SourceId =
  | 'glints'
  | 'jobstreet'
  | 'kalibrr'
  | 'dealls'
  | 'remotive'
  | 'remoteok'
  | 'jobicy'
  | 'wwr';

export const ALL_SOURCES: readonly SourceId[] = [
  'glints',
  'jobstreet',
  'kalibrr',
  'dealls',
  'remotive',
  'remoteok',
  'jobicy',
  'wwr',
] as const;

export const SOURCE_META: Record<
  SourceId,
  { label: string; kind: 'browser' | 'api'; region: 'Indonesia' | 'Global Remote' }
> = {
  glints: { label: 'Glints', kind: 'browser', region: 'Indonesia' },
  jobstreet: { label: 'JobStreet', kind: 'browser', region: 'Indonesia' },
  kalibrr: { label: 'Kalibrr', kind: 'browser', region: 'Indonesia' },
  dealls: { label: 'Dealls', kind: 'browser', region: 'Indonesia' },
  remotive: { label: 'Remotive', kind: 'api', region: 'Global Remote' },
  remoteok: { label: 'RemoteOK', kind: 'api', region: 'Global Remote' },
  jobicy: { label: 'Jobicy', kind: 'api', region: 'Global Remote' },
  wwr: { label: 'We Work Remotely', kind: 'api', region: 'Global Remote' },
};

export const DEFAULT_WATCHLIST: readonly string[] = [
  'software engineer',
  'data analyst',
  'product manager',
  'ui ux designer',
  'admin finance',
] as const;

export type WorkMode =
  | 'onsite'
  | 'hybrid'
  | 'remote_country'
  | 'remote_worldwide'
  | 'unknown';

export type SavedStatus = 'saved' | 'applied' | 'interview' | 'rejected';

export interface LegitSignal {
  code: string;
  label: string;
  impact: number;
  kind: 'positive' | 'warning' | 'red_flag';
}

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

export interface JobRecord {
  id: string;
  dedupeHash: string;
  source: SourceId;
  sourceUrl: string;
  title: string;
  company: string;
  companyNormalized: string;
  locationRaw: string;
  city: string | null;
  country: string | null;
  workMode: WorkMode;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  description: string;
  tags: string[];
  postedAt: string | null;
  scrapedAt: string;
  lastSeenAt: string;
  legitScore: number;
  legitSignals: LegitSignal[];
  isStale: boolean;
  savedStatus?: SavedStatus | null;
  savedNotes?: string | null;
  matchScore?: number;
  matchedSkills?: string[];
  missingSkills?: string[];
}

export interface BlockedCompany {
  companyNormalized: string;
  displayName: string;
  reason: string;
  createdAt: string;
}

export interface SourceRunSummary {
  source: SourceId;
  status: 'pending' | 'running' | 'ok' | 'blocked' | 'error';
  found: number;
  inserted: number;
  message?: string;
}

export interface ScrapeRun {
  id: string;
  triggerType: 'update_db' | 'live_search';
  query: string;
  sources: SourceRunSummary[];
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  jobsFound: number;
  jobsNew: number;
  startedAt: string;
  finishedAt: string | null;
}

export interface AppSettings {
  browser: 'chrome' | 'firefox';
  browserExecutablePath: string;
  headless: boolean;
  enabledSources: SourceId[];
  watchlistKeywords: string[];
}

export interface ResumeAnalysis {
  filename: string;
  extractedSkills: string[];
  suggestedRoles: string[];
  rawText: string;
}

export interface JobSearchFilters {
  q?: string;
  workModes?: WorkMode[];
  country?: string;
  city?: string;
  minLegitScore?: number;
  hideFlagged?: boolean;
  hideStale?: boolean;
  sources?: SourceId[];
  postedWithinDays?: number;
  includeBlocked?: boolean;
  limit?: number;
}
```

Create `src/web/styles/tokens.css`:
```css
@import "tailwindcss";

:root {
  --bg-canvas: #f6f7f9;
  --bg-surface: #ffffff;
  --bg-subtle: #eef1f5;
  --bg-hover: #e5eaf0;

  --text-primary: #111827;
  --text-secondary: #4b5563;
  --text-muted: #6b7280;
  --text-inverse: #ffffff;

  --border-default: #d8dee6;
  --border-strong: #9ca3af;

  --accent-primary: #0f766e;
  --accent-primary-hover: #115e59;
  --accent-soft: #ccfbf1;
  --accent-text: #115e59;

  --legit-high-bg: #dcfce7;
  --legit-high-text: #166534;
  --legit-good-bg: #e0f2fe;
  --legit-good-text: #075985;
  --legit-caution-bg: #fef3c7;
  --legit-caution-text: #92400e;
  --legit-risk-bg: #fee2e2;
  --legit-risk-text: #991b1b;

  --match-bg: #ede9fe;
  --match-text: #5b21b6;

  --mode-onsite-bg: #f3f4f6;
  --mode-onsite-text: #374151;
  --mode-hybrid-bg: #e0e7ff;
  --mode-hybrid-text: #3730a3;
  --mode-remote-bg: #d1fae5;
  --mode-remote-text: #065f46;
}

body {
  background-color: var(--bg-canvas);
  color: var(--text-primary);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  margin: 0;
}
```

- [ ] **Step 3: Install dependencies and write a smoke test**

Run: `npm install`
Expected: packages install cleanly with exit code 0.

Create `tests/smoke.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { ALL_SOURCES, SOURCE_META } from '../src/shared/types.js';

describe('shared metadata', () => {
  it('defines metadata for all 8 Phase 1 job sources', () => {
    expect(ALL_SOURCES).toHaveLength(8);
    for (const id of ALL_SOURCES) {
      expect(SOURCE_META[id].label.length).toBeGreaterThan(0);
    }
  });
});
```

- [ ] **Step 4: Run typecheck and tests**

Run: `npm run typecheck && npm test`
Expected: exit code 0, 1 test passing.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json tsconfig.json vite.config.ts vitest.config.ts .gitignore .env.example index.html src/shared/types.ts src/web/styles/tokens.css tests/smoke.test.ts
git commit -m "chore: scaffold job-radar project, shared types, and design tokens"
```

---

### Task 2: Location, Work-Mode Normalizer & Deduplicator (TDD)

**Files:**
- Create: `src/shared/normalize.ts`
- Test: `tests/normalize.test.ts`

**Interfaces:**
- Consumes: `WorkMode` from `src/shared/types.ts`
- Produces:
  - `normalizeCompanyName(raw: string): string`
  - `normalizeWorkModeAndLocation(input: { locationRaw: string; title?: string; description?: string; workModeHint?: WorkMode; defaultCountry?: string | null }): { workMode: WorkMode; city: string | null; country: string | null }`
  - `parseSalaryRange(text?: string | null): { min: number | null; max: number | null; currency: string | null }`
  - `computeDedupeKey(input: { companyNormalized: string; title: string; workMode: WorkMode; country: string | null; city: string | null }): string`

- [ ] **Step 1: Write the failing test**

Create `tests/normalize.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import {
  computeDedupeKey,
  normalizeCompanyName,
  normalizeWorkModeAndLocation,
  parseSalaryRange,
} from '../src/shared/normalize.js';

describe('normalizeCompanyName', () => {
  it('strips Indonesian and global legal suffixes and punctuation', () => {
    expect(normalizeCompanyName('PT. Contoh Teknologi Indonesia Tbk')).toBe('contoh teknologi indonesia');
    expect(normalizeCompanyName('Acme Labs, Inc.')).toBe('acme labs');
    expect(normalizeCompanyName('CV Maju Jaya')).toBe('maju jaya');
  });
});

describe('normalizeWorkModeAndLocation', () => {
  it('detects Indonesian cities and maps Jakarta sub-regions to Jakarta', () => {
    const res = normalizeWorkModeAndLocation({
      locationRaw: 'Jakarta Selatan, DKI Jakarta (Hybrid)',
    });
    expect(res).toEqual({ workMode: 'hybrid', city: 'Jakarta', country: 'Indonesia' });
  });

  it('detects worldwide remote', () => {
    const res = normalizeWorkModeAndLocation({
      locationRaw: 'Worldwide / Anywhere',
      workModeHint: 'remote_worldwide',
    });
    expect(res).toEqual({ workMode: 'remote_worldwide', city: null, country: 'Worldwide' });
  });

  it('detects country-restricted remote', () => {
    const res = normalizeWorkModeAndLocation({
      locationRaw: 'Remote - Indonesia Only',
    });
    expect(res).toEqual({ workMode: 'remote_country', city: null, country: 'Indonesia' });
  });

  it('detects on-site Indonesian city when defaultCountry is Indonesia', () => {
    const res = normalizeWorkModeAndLocation({
      locationRaw: 'Bandung',
      defaultCountry: 'Indonesia',
    });
    expect(res).toEqual({ workMode: 'onsite', city: 'Bandung', country: 'Indonesia' });
  });
});

describe('parseSalaryRange', () => {
  it('parses IDR juta ranges', () => {
    expect(parseSalaryRange('Rp 12 - 18 juta / bulan')).toEqual({
      min: 12_000_000,
      max: 18_000_000,
      currency: 'IDR',
    });
  });

  it('parses USD k ranges', () => {
    expect(parseSalaryRange('$80k - $110k')).toEqual({
      min: 80_000,
      max: 110_000,
      currency: 'USD',
    });
  });

  it('returns nulls for unparseable text', () => {
    expect(parseSalaryRange('Competitive')).toEqual({ min: null, max: null, currency: null });
  });
});

describe('computeDedupeKey', () => {
  it('produces identical keys despite casing and spacing differences', () => {
    const a = computeDedupeKey({
      companyNormalized: 'contoh teknologi',
      title: 'Senior Frontend Engineer!',
      workMode: 'hybrid',
      country: 'Indonesia',
      city: 'Jakarta',
    });
    const b = computeDedupeKey({
      companyNormalized: 'contoh teknologi',
      title: '  senior frontend   engineer ',
      workMode: 'hybrid',
      country: 'Indonesia',
      city: 'Jakarta',
    });
    expect(a).toBe(b);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/normalize.test.ts`
Expected: FAIL — cannot resolve `../src/shared/normalize.js`.

- [ ] **Step 3: Write minimal implementation**

Create `src/shared/normalize.ts`:
```ts
import type { WorkMode } from './types.js';

const LEGAL_PREFIXES = /^(pt|cv|ud|pd|yayasan)\.?\s+/i;
const LEGAL_SUFFIXES = /\b(tbk|persero|inc|llc|ltd|pte\.?\s*ltd|corp|co\.?\s*ltd|gmbh|sdn\.?\s*bhd)\.?$/gi;

const ID_CITY_ALIASES: Array<[RegExp, string]> = [
  [/\b(jakarta|jaksel|jakpus|jakbar|jaktim|jakut|dki jakarta|south jakarta|central jakarta|west jakarta|east jakarta|north jakarta)\b/i, 'Jakarta'],
  [/\b(bandung|cimahi)\b/i, 'Bandung'],
  [/\b(surabaya|sidoarjo|gresik)\b/i, 'Surabaya'],
  [/\b(yogyakarta|jogja|sleman|bantul)\b/i, 'Yogyakarta'],
  [/\b(bali|denpasar|badung|ubud|canggu|kuta)\b/i, 'Bali'],
  [/\b(tangerang|bsd|serpong|bintaro)\b/i, 'Tangerang'],
  [/\b(bekasi|cikarang)\b/i, 'Bekasi'],
  [/\b(depok|bogor)\b/i, 'Bogor / Depok'],
  [/\b(semarang)\b/i, 'Semarang'],
  [/\b(medan)\b/i, 'Medan'],
  [/\b(makassar)\b/i, 'Makassar'],
  [/\b(malang)\b/i, 'Malang'],
  [/\b(batam)\b/i, 'Batam'],
  [/\b(palembang)\b/i, 'Palembang'],
  [/\b(balikpapan|samarinda)\b/i, 'Kalimantan Timur'],
];

const COUNTRY_PATTERNS: Array<[RegExp, string]> = [
  [/\b(indonesia|idn)\b/i, 'Indonesia'],
  [/\b(singapore|sgp)\b/i, 'Singapore'],
  [/\b(malaysia|kuala lumpur)\b/i, 'Malaysia'],
  [/\b(united states|usa|us only|u\.s\.)\b/i, 'United States'],
  [/\b(united kingdom|uk only|london)\b/i, 'United Kingdom'],
  [/\b(australia|sydney|melbourne)\b/i, 'Australia'],
  [/\b(germany|berlin|munich)\b/i, 'Germany'],
  [/\b(netherlands|amsterdam)\b/i, 'Netherlands'],
  [/\b(japan|tokyo)\b/i, 'Japan'],
  [/\b(canada|toronto|vancouver)\b/i, 'Canada'],
  [/\b(europe|emea|eu only)\b/i, 'Europe'],
  [/\b(apac|asia)\b/i, 'APAC'],
];

export function normalizeCompanyName(raw: string): string {
  return raw
    .trim()
    .replace(LEGAL_PREFIXES, '')
    .replace(/[.,()]/g, ' ')
    .replace(LEGAL_SUFFIXES, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeWorkModeAndLocation(input: {
  locationRaw: string;
  title?: string;
  description?: string;
  workModeHint?: WorkMode;
  defaultCountry?: string | null;
}): { workMode: WorkMode; city: string | null; country: string | null } {
  const loc = (input.locationRaw || '').trim();
  const combined = `${loc} ${input.title || ''}`.toLowerCase();
  const descSample = (input.description || '').slice(0, 600).toLowerCase();

  let city: string | null = null;
  let country: string | null = null;

  for (const [pattern, normalizedCity] of ID_CITY_ALIASES) {
    if (pattern.test(loc)) {
      city = normalizedCity;
      country = 'Indonesia';
      break;
    }
  }

  if (!country) {
    for (const [pattern, normalizedCountry] of COUNTRY_PATTERNS) {
      if (pattern.test(loc)) {
        country = normalizedCountry;
        break;
      }
    }
  }

  const isWorldwidePhrase = /\b(worldwide|anywhere|global|work from anywhere|wfa|all countries)\b/i.test(loc);
  const isRemotePhrase = /\b(remote|wfh|work from home|kerja dari rumah)\b/i.test(combined) || /\b(100% remote|fully remote)\b/i.test(descSample);
  const isHybridPhrase = /\b(hybrid|hibrida|wfo\/wfh|wfh\/wfo)\b/i.test(combined) || /\b(hybrid working|sistem hybrid)\b/i.test(descSample);
  const isOnsitePhrase = /\b(on-?site|onsite|wfo|work from office|di kantor)\b/i.test(combined);

  let workMode: WorkMode = input.workModeHint ?? 'unknown';

  if (isHybridPhrase) {
    workMode = 'hybrid';
  } else if (isWorldwidePhrase) {
    workMode = 'remote_worldwide';
    country = 'Worldwide';
    city = null;
  } else if (isRemotePhrase) {
    if (country && country !== 'Worldwide') {
      workMode = 'remote_country';
    } else if (input.workModeHint === 'remote_worldwide' || !input.defaultCountry) {
      workMode = 'remote_worldwide';
      country = 'Worldwide';
    } else {
      workMode = 'remote_country';
      country = input.defaultCountry;
    }
  } else if (isOnsitePhrase) {
    workMode = 'onsite';
  } else if (workMode === 'unknown' && city) {
    workMode = 'onsite';
  }

  if (!country && workMode !== 'remote_worldwide' && input.defaultCountry) {
    country = input.defaultCountry;
  }
  if (workMode === 'remote_worldwide') {
    country = 'Worldwide';
  }

  return { workMode, city, country };
}

export function parseSalaryRange(text?: string | null): {
  min: number | null;
  max: number | null;
  currency: string | null;
} {
  if (!text) return { min: null, max: null, currency: null };
  const cleaned = text.trim();

  let currency: string | null = null;
  if (/\b(idr|rp)\b|rp\.?\s*\d/i.test(cleaned)) currency = 'IDR';
  else if (/\bsgd\b|s\$/i.test(cleaned)) currency = 'SGD';
  else if (/\beur\b|€/i.test(cleaned)) currency = 'EUR';
  else if (/\bgbp\b|£/i.test(cleaned)) currency = 'GBP';
  else if (/\busd\b|\$/i.test(cleaned)) currency = 'USD';

  const hasJuta = /\b(juta|jt)\b/i.test(cleaned);
  const hasK = /\d\s*k\b/i.test(cleaned);
  const multiplier = hasJuta ? 1_000_000 : hasK ? 1_000 : 1;

  const rawNums = cleaned.match(/\d[\d.,]*/g);
  if (!rawNums || rawNums.length === 0) {
    return { min: null, max: null, currency: null };
  }

  const parsed = rawNums
    .map((n) => {
      // Handle Indonesian dot thousand separators like 12.000.000
      const normalized = /^\d{1,3}(\.\d{3})+$/.test(n) ? n.replace(/\./g, '') : n.replace(/,/g, '');
      return Math.round(Number(normalized) * multiplier);
    })
    .filter((n) => Number.isFinite(n) && n > 0);

  if (parsed.length === 0) return { min: null, max: null, currency: null };
  const min = parsed[0] ?? null;
  const max = parsed[1] ?? min;
  return { min, max, currency: currency ?? 'USD' };
}

export function computeDedupeKey(input: {
  companyNormalized: string;
  title: string;
  workMode: WorkMode;
  country: string | null;
  city: string | null;
}): string {
  const normTitle = input.title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [
    input.companyNormalized,
    normTitle,
    input.workMode,
    (input.country || '').toLowerCase(),
    (input.city || '').toLowerCase(),
  ].join('|');
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/normalize.test.ts`
Expected: PASS (7 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/shared/normalize.ts tests/normalize.test.ts
git commit -m "feat: add location/work-mode normalizer, salary parser, and dedupe key"
```

---

### Task 3: Rule-Based Legitimacy Scorer & Red-Flag Detector (TDD)

**Files:**
- Create: `src/server/services/legit-scorer.ts`
- Test: `tests/legit-scorer.test.ts`

**Interfaces:**
- Consumes: `LegitSignal`, `SourceId` from `src/shared/types.ts`
- Produces:
  - `scoreJobLegitimacy(input: { source: SourceId; sourceUrl: string; company: string; description: string; postedAt: string | null; salaryMin: number | null; salaryMax: number | null; now?: Date }): { score: number; signals: LegitSignal[]; isStale: boolean }`

- [ ] **Step 1: Write the failing test**

Create `tests/legit-scorer.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { scoreJobLegitimacy } from '../src/server/services/legit-scorer.js';

const NOW = new Date('2026-11-30T10:00:00Z');

describe('scoreJobLegitimacy', () => {
  it('gives high score to fresh, detailed listing with clear company and salary', () => {
    const res = scoreJobLegitimacy({
      source: 'glints',
      sourceUrl: 'https://glints.com/id/opportunities/jobs/123',
      company: 'PT Contoh Teknologi',
      description: 'We are looking for a Frontend Engineer. '.repeat(15),
      postedAt: '2026-11-28T00:00:00Z',
      salaryMin: 15_000_000,
      salaryMax: 22_000_000,
      now: NOW,
    });
    expect(res.score).toBe(100);
    expect(res.isStale).toBe(false);
    expect(res.signals.some((s) => s.kind === 'red_flag')).toBe(false);
  });

  it('flags Indonesian upfront fee and WhatsApp-only scam posts heavily', () => {
    const res = scoreJobLegitimacy({
      source: 'glints',
      sourceUrl: 'https://glints.com/id/opportunities/jobs/999',
      company: 'Confidential Company',
      description: 'Lowongan admin! Penghasilan tidak terbatas. Ada biaya administrasi awal, hubungi WA 081234567890 atau kirim ke hr.rekrut@gmail.com',
      postedAt: '2026-11-29T00:00:00Z',
      salaryMin: null,
      salaryMax: null,
      now: NOW,
    });
    expect(res.score).toBeLessThan(35);
    const codes = res.signals.map((s) => s.code);
    expect(codes).toContain('upfront_fee');
    expect(codes).toContain('mlm_hype');
    expect(codes).toContain('unofficial_contact');
    expect(codes).toContain('anonymous_employer');
  });

  it('marks postings older than 30 days as stale and penalizes score', () => {
    const res = scoreJobLegitimacy({
      source: 'remotive',
      sourceUrl: 'https://remotive.com/remote-jobs/software-dev/1',
      company: 'Acme Global',
      description: 'Build reliable APIs and web services across teams. '.repeat(12),
      postedAt: '2026-10-01T00:00:00Z',
      salaryMin: null,
      salaryMax: null,
      now: NOW,
    });
    expect(res.isStale).toBe(true);
    expect(res.signals.some((s) => s.code === 'stale_posting')).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/legit-scorer.test.ts`
Expected: FAIL — cannot resolve `../src/server/services/legit-scorer.js`.

- [ ] **Step 3: Write minimal implementation**

Create `src/server/services/legit-scorer.ts`:
```ts
import type { LegitSignal, SourceId } from '../../shared/types.js';

const UPFRONT_FEE_PATTERN =
  /\b(registration fee|training fee|admin(?:istration)? fee|security deposit|starter kit|biaya administrasi|biaya pendaftaran|uang jaminan|transfer biaya|beli paket|biaya pelatihan|biaya seragam)\b/i;

const MLM_HYPE_PATTERN =
  /\b(penghasilan tidak terbatas|gaji puluhan juta|tanpa pengalaman gaji|rekrut member|bisnis rumahan modal kecil|unlimited passive income|get rich quick|multi[- ]level marketing|mlm)\b/i;

const UNOFFICIAL_CONTACT_PATTERN =
  /(?:wa\.me\/|whatsapp|\bwa\b\s*[:.]?\s*0?8\d{8,}|t\.me\/|telegram\s*@|[\w.+-]+@(?:gmail|yahoo|hotmail|outlook)\.com)/i;

const ANONYMOUS_EMPLOYER_PATTERN =
  /^(confidential|anonymous|undisclosed|private company|perusahaan rahasia|rahasia|n\/a|unknown|-)$/i;

export function scoreJobLegitimacy(input: {
  source: SourceId;
  sourceUrl: string;
  company: string;
  description: string;
  postedAt: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  now?: Date;
}): { score: number; signals: LegitSignal[]; isStale: boolean } {
  const now = input.now ?? new Date();
  const signals: LegitSignal[] = [];
  let score = 60;

  const companyTrimmed = (input.company || '').trim();
  const descTrimmed = (input.description || '').trim();

  // Positive signals
  if (/^https?:\/\//i.test(input.sourceUrl)) {
    score += 15;
    signals.push({
      code: 'direct_source_url',
      label: `Direct listing from ${input.source}`,
      impact: 15,
      kind: 'positive',
    });
  }

  const isAnonymous = !companyTrimmed || companyTrimmed.length < 2 || ANONYMOUS_EMPLOYER_PATTERN.test(companyTrimmed);
  if (isAnonymous) {
    score -= 20;
    signals.push({
      code: 'anonymous_employer',
      label: 'Vague or confidential company name',
      impact: -20,
      kind: 'warning',
    });
  } else {
    score += 10;
    signals.push({
      code: 'named_company',
      label: 'Identified employer',
      impact: 10,
      kind: 'positive',
    });
  }

  if (descTrimmed.length >= 300) {
    score += 10;
    signals.push({
      code: 'detailed_description',
      label: 'Detailed role description',
      impact: 10,
      kind: 'positive',
    });
  } else if (descTrimmed.length < 120) {
    score -= 15;
    signals.push({
      code: 'thin_description',
      label: 'Very short or boilerplate description',
      impact: -15,
      kind: 'warning',
    });
  }

  let isStale = false;
  if (input.postedAt) {
    const postedTime = Date.parse(input.postedAt);
    if (!Number.isNaN(postedTime)) {
      const ageDays = (now.getTime() - postedTime) / (1000 * 60 * 60 * 24);
      if (ageDays <= 14) {
        score += 10;
        signals.push({
          code: 'fresh_posting',
          label: 'Recently posted (within 14 days)',
          impact: 10,
          kind: 'positive',
        });
      } else if (ageDays > 30) {
        isStale = true;
        score -= 15;
        signals.push({
          code: 'stale_posting',
          label: 'Posted over 30 days ago (possible ghost job)',
          impact: -15,
          kind: 'warning',
        });
      }
    }
  }

  if (input.salaryMin || input.salaryMax) {
    score += 5;
    signals.push({
      code: 'salary_disclosed',
      label: 'Salary range disclosed',
      impact: 5,
      kind: 'positive',
    });
  }

  // Red flags
  if (UPFRONT_FEE_PATTERN.test(descTrimmed)) {
    score -= 40;
    signals.push({
      code: 'upfront_fee',
      label: 'Mentions upfront fees, deposit, or training payment',
      impact: -40,
      kind: 'red_flag',
    });
  }

  if (MLM_HYPE_PATTERN.test(descTrimmed)) {
    score -= 30;
    signals.push({
      code: 'mlm_hype',
      label: 'Contains MLM or unrealistic income claims',
      impact: -30,
      kind: 'red_flag',
    });
  }

  if (UNOFFICIAL_CONTACT_PATTERN.test(descTrimmed)) {
    score -= 25;
    signals.push({
      code: 'unofficial_contact',
      label: 'Asks to apply via WhatsApp, Telegram, or personal email',
      impact: -25,
      kind: 'red_flag',
    });
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    signals,
    isStale,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/legit-scorer.test.ts`
Expected: PASS (3 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/server/services/legit-scorer.ts tests/legit-scorer.test.ts
git commit -m "feat: implement rule-based legitimacy scorer and red-flag detector"
```

---

### Task 4: SQLite Database Layer & Repositories (TDD)

**Files:**
- Create: `src/server/db/database.ts`
- Create: `src/server/db/repositories.ts`
- Test: `tests/database.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `src/shared/normalize.ts`, `src/server/services/legit-scorer.ts`
- Produces:
  - `createDatabase(dbPath: string): DatabaseSync`
  - `createRepositories(db: DatabaseSync)` returning: `upsertJobs`, `queryJobs`, `getJobById`, `saveJob`, `unsaveJob`, `listSavedJobs`, `blockCompany`, `unblockCompany`, `listBlockedCompanies`, `getSettings`, `updateSettings`, `createScrapeRun`, `updateScrapeRun`, `listScrapeRuns`.

- [ ] **Step 1: Write the failing test**

Create `tests/database.test.ts`:
```ts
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
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/database.test.ts`
Expected: FAIL — cannot resolve `database.js`.

- [ ] **Step 3: Write `src/server/db/database.ts` and `src/server/db/repositories.ts`**

Create `src/server/db/database.ts`:
```ts
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ALL_SOURCES, DEFAULT_WATCHLIST, type AppSettings } from '../../shared/types.js';

export function createDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      dedupe_hash TEXT UNIQUE NOT NULL,
      source TEXT NOT NULL,
      source_url TEXT NOT NULL,
      title TEXT NOT NULL,
      company TEXT NOT NULL,
      company_normalized TEXT NOT NULL,
      location_raw TEXT NOT NULL,
      city TEXT,
      country TEXT,
      work_mode TEXT NOT NULL,
      salary_min INTEGER,
      salary_max INTEGER,
      salary_currency TEXT,
      description TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      posted_at TEXT,
      scraped_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      legit_score INTEGER NOT NULL,
      legit_signals_json TEXT NOT NULL,
      is_stale INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_company_norm ON jobs(company_normalized);
    CREATE INDEX IF NOT EXISTS idx_jobs_work_mode ON jobs(work_mode);
    CREATE INDEX IF NOT EXISTS idx_jobs_legit_score ON jobs(legit_score);
    CREATE INDEX IF NOT EXISTS idx_jobs_scraped_at ON jobs(scraped_at);

    CREATE TABLE IF NOT EXISTS saved_jobs (
      job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blocked_companies (
      company_normalized TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scrape_runs (
      id TEXT PRIMARY KEY,
      trigger_type TEXT NOT NULL,
      query TEXT NOT NULL,
      sources_json TEXT NOT NULL,
      status TEXT NOT NULL,
      jobs_found INTEGER NOT NULL DEFAULT 0,
      jobs_new INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );
  `);

  const defaultSettings: AppSettings = {
    browser: 'chrome',
    browserExecutablePath: '',
    headless: true,
    enabledSources: [...ALL_SOURCES],
    watchlistKeywords: [...DEFAULT_WATCHLIST],
  };

  const stmt = db.prepare('INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)');
  stmt.run('app_settings', JSON.stringify(defaultSettings));

  return db;
}
```

Create `src/server/db/repositories.ts`:
```ts
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
  computeDedupeKey,
  normalizeCompanyName,
  normalizeWorkModeAndLocation,
  parseSalaryRange,
} from '../../shared/normalize.js';
import {
  SOURCE_META,
  type AppSettings,
  type BlockedCompany,
  type JobRecord,
  type JobSearchFilters,
  type LegitSignal,
  type RawJob,
  type SavedStatus,
  type ScrapeRun,
  type SourceId,
  type SourceRunSummary,
  type WorkMode,
} from '../../shared/types.js';
import { scoreJobLegitimacy } from '../services/legit-scorer.js';

type JobRow = {
  id: string;
  dedupe_hash: string;
  source: string;
  source_url: string;
  title: string;
  company: string;
  company_normalized: string;
  location_raw: string;
  city: string | null;
  country: string | null;
  work_mode: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  description: string;
  tags_json: string;
  posted_at: string | null;
  scraped_at: string;
  last_seen_at: string;
  legit_score: number;
  legit_signals_json: string;
  is_stale: number;
  saved_status?: string | null;
  saved_notes?: string | null;
};

function rowToJob(row: JobRow): JobRecord {
  const unseenDays = (Date.now() - Date.parse(row.last_seen_at)) / (1000 * 60 * 60 * 24);
  return {
    id: row.id,
    dedupeHash: row.dedupe_hash,
    source: row.source as SourceId,
    sourceUrl: row.source_url,
    title: row.title,
    company: row.company,
    companyNormalized: row.company_normalized,
    locationRaw: row.location_raw,
    city: row.city,
    country: row.country,
    workMode: row.work_mode as WorkMode,
    salaryMin: row.salary_min,
    salaryMax: row.salary_max,
    salaryCurrency: row.salary_currency,
    description: row.description,
    tags: JSON.parse(row.tags_json) as string[],
    postedAt: row.posted_at,
    scrapedAt: row.scraped_at,
    lastSeenAt: row.last_seen_at,
    legitScore: row.legit_score,
    legitSignals: JSON.parse(row.legit_signals_json) as LegitSignal[],
    isStale: row.is_stale === 1 || unseenDays > 14,
    savedStatus: (row.saved_status as SavedStatus | null | undefined) ?? null,
    savedNotes: row.saved_notes ?? null,
  };
}

export function createRepositories(db: DatabaseSync) {
  function upsertJobs(rawJobs: RawJob[]): { found: number; inserted: number } {
    const nowIso = new Date().toISOString();
    let inserted = 0;

    const findStmt = db.prepare('SELECT id FROM jobs WHERE dedupe_hash = ?');
    const insertStmt = db.prepare(`
      INSERT INTO jobs (
        id, dedupe_hash, source, source_url, title, company, company_normalized,
        location_raw, city, country, work_mode, salary_min, salary_max, salary_currency,
        description, tags_json, posted_at, scraped_at, last_seen_at,
        legit_score, legit_signals_json, is_stale
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateStmt = db.prepare(`
      UPDATE jobs
      SET last_seen_at = ?, description = CASE WHEN length(?) > length(description) THEN ? ELSE description END,
          legit_score = ?, legit_signals_json = ?, is_stale = ?
      WHERE dedupe_hash = ?
    `);

    for (const raw of rawJobs) {
      if (!raw.title?.trim() || !raw.sourceUrl?.trim()) continue;
      const defaultCountry = SOURCE_META[raw.source].region === 'Indonesia' ? 'Indonesia' : null;
      const companyNormalized = normalizeCompanyName(raw.company || 'unknown');
      const { workMode, city, country } = normalizeWorkModeAndLocation({
        locationRaw: raw.locationRaw,
        title: raw.title,
        description: raw.description,
        workModeHint: raw.workModeHint,
        defaultCountry,
      });

      const parsedSalary =
        raw.salaryMin || raw.salaryMax
          ? { min: raw.salaryMin ?? null, max: raw.salaryMax ?? null, currency: raw.salaryCurrency ?? null }
          : parseSalaryRange(raw.salaryText);

      const dedupeKey = computeDedupeKey({
        companyNormalized,
        title: raw.title,
        workMode,
        country,
        city,
      });
      const dedupeHash = createHash('sha256').update(dedupeKey).digest('hex');

      const legit = scoreJobLegitimacy({
        source: raw.source,
        sourceUrl: raw.sourceUrl,
        company: raw.company,
        description: raw.description,
        postedAt: raw.postedAt ?? null,
        salaryMin: parsedSalary.min,
        salaryMax: parsedSalary.max,
      });

      const existing = findStmt.get(dedupeHash);
      if (existing) {
        updateStmt.run(
          nowIso,
          raw.description,
          raw.description,
          legit.score,
          JSON.stringify(legit.signals),
          legit.isStale ? 1 : 0,
          dedupeHash
        );
      } else {
        insertStmt.run(
          randomUUID(),
          dedupeHash,
          raw.source,
          raw.sourceUrl,
          raw.title.trim(),
          (raw.company || 'Unknown').trim(),
          companyNormalized,
          (raw.locationRaw || '').trim(),
          city,
          country,
          workMode,
          parsedSalary.min,
          parsedSalary.max,
          parsedSalary.currency,
          raw.description || '',
          JSON.stringify(raw.tags || []),
          raw.postedAt ?? null,
          nowIso,
          nowIso,
          legit.score,
          JSON.stringify(legit.signals),
          legit.isStale ? 1 : 0
        );
        inserted += 1;
      }
    }

    return { found: rawJobs.length, inserted };
  }

  function queryJobs(filters: JobSearchFilters = {}): JobRecord[] {
    const where: string[] = [];
    const params: SQLInputValue[] = [];

    if (!filters.includeBlocked) {
      where.push('NOT EXISTS (SELECT 1 FROM blocked_companies bc WHERE bc.company_normalized = j.company_normalized)');
    }

    if (filters.q?.trim()) {
      const tokens = filters.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        const like = `%${token}%`;
        where.push('(lower(j.title) LIKE ? OR lower(j.company) LIKE ? OR lower(j.description) LIKE ? OR lower(j.tags_json) LIKE ?)');
        params.push(like, like, like, like);
      }
    }

    if (filters.workModes && filters.workModes.length > 0) {
      const placeholders = filters.workModes.map(() => '?').join(', ');
      where.push(`j.work_mode IN (${placeholders})`);
      params.push(...filters.workModes);
    }

    if (filters.country?.trim()) {
      where.push('lower(coalesce(j.country, \'\')) = lower(?)');
      params.push(filters.country.trim());
    }

    if (filters.city?.trim()) {
      where.push('(lower(coalesce(j.city, \'\')) LIKE ? OR lower(j.location_raw) LIKE ?)');
      const cityLike = `%${filters.city.trim().toLowerCase()}%`;
      params.push(cityLike, cityLike);
    }

    if (typeof filters.minLegitScore === 'number') {
      where.push('j.legit_score >= ?');
      params.push(filters.minLegitScore);
    }

    if (filters.hideFlagged) {
      where.push('j.legit_score >= 40');
    }

    if (filters.hideStale) {
      where.push('j.is_stale = 0');
    }

    if (filters.sources && filters.sources.length > 0) {
      const placeholders = filters.sources.map(() => '?').join(', ');
      where.push(`j.source IN (${placeholders})`);
      params.push(...filters.sources);
    }

    if (filters.postedWithinDays && filters.postedWithinDays > 0) {
      const cutoff = new Date(Date.now() - filters.postedWithinDays * 24 * 60 * 60 * 1000).toISOString();
      where.push('coalesce(j.posted_at, j.scraped_at) >= ?');
      params.push(cutoff);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(filters.limit ?? 300, 1000);

    const rows = db
      .prepare(
        `
        SELECT j.*, s.status AS saved_status, s.notes AS saved_notes
        FROM jobs j
        LEFT JOIN saved_jobs s ON s.job_id = j.id
        ${whereClause}
        ORDER BY j.legit_score DESC, coalesce(j.posted_at, j.scraped_at) DESC
        LIMIT ?
      `
      )
      .all(...params, limit) as unknown as JobRow[];

    return rows.map(rowToJob);
  }

  function getJobById(id: string): JobRecord | null {
    const row = db
      .prepare(
        `
        SELECT j.*, s.status AS saved_status, s.notes AS saved_notes
        FROM jobs j
        LEFT JOIN saved_jobs s ON s.job_id = j.id
        WHERE j.id = ?
      `
      )
      .get(id) as unknown as JobRow | undefined;
    return row ? rowToJob(row) : null;
  }

  function saveJob(jobId: string, status: SavedStatus, notes = ''): void {
    db.prepare(
      `
      INSERT INTO saved_jobs (job_id, status, notes, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(job_id) DO UPDATE SET status = excluded.status, notes = excluded.notes, updated_at = excluded.updated_at
    `
    ).run(jobId, status, notes, new Date().toISOString());
  }

  function unsaveJob(jobId: string): void {
    db.prepare('DELETE FROM saved_jobs WHERE job_id = ?').run(jobId);
  }

  function listSavedJobs(): JobRecord[] {
    const rows = db
      .prepare(
        `
        SELECT j.*, s.status AS saved_status, s.notes AS saved_notes
        FROM saved_jobs s
        JOIN jobs j ON j.id = s.job_id
        ORDER BY s.updated_at DESC
      `
      )
      .all() as unknown as JobRow[];
    return rows.map(rowToJob);
  }

  function blockCompany(displayName: string, reason = ''): BlockedCompany {
    const companyNormalized = normalizeCompanyName(displayName);
    const createdAt = new Date().toISOString();
    db.prepare(
      `
      INSERT INTO blocked_companies (company_normalized, display_name, reason, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(company_normalized) DO UPDATE SET display_name = excluded.display_name, reason = excluded.reason
    `
    ).run(companyNormalized, displayName.trim(), reason.trim(), createdAt);
    return { companyNormalized, displayName: displayName.trim(), reason: reason.trim(), createdAt };
  }

  function unblockCompany(companyNormalized: string): void {
    db.prepare('DELETE FROM blocked_companies WHERE company_normalized = ?').run(companyNormalized);
  }

  function listBlockedCompanies(): BlockedCompany[] {
    const rows = db
      .prepare('SELECT company_normalized, display_name, reason, created_at FROM blocked_companies ORDER BY created_at DESC')
      .all() as Array<{ company_normalized: string; display_name: string; reason: string; created_at: string }>;
    return rows.map((r) => ({
      companyNormalized: r.company_normalized,
      displayName: r.display_name,
      reason: r.reason,
      createdAt: r.created_at,
    }));
  }

  function getSettings(): AppSettings {
    const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('app_settings') as
      | { value_json: string }
      | undefined;
    return JSON.parse(row!.value_json) as AppSettings;
  }

  function updateSettings(patch: Partial<AppSettings>): AppSettings {
    const merged: AppSettings = { ...getSettings(), ...patch };
    db.prepare('UPDATE settings SET value_json = ? WHERE key = ?').run(JSON.stringify(merged), 'app_settings');
    return merged;
  }

  function createScrapeRun(input: {
    triggerType: 'update_db' | 'live_search';
    query: string;
    sources: SourceRunSummary[];
  }): ScrapeRun {
    const run: ScrapeRun = {
      id: randomUUID(),
      triggerType: input.triggerType,
      query: input.query,
      sources: input.sources,
      status: 'running',
      jobsFound: 0,
      jobsNew: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    db.prepare(
      `
      INSERT INTO scrape_runs (id, trigger_type, query, sources_json, status, jobs_found, jobs_new, started_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      run.id,
      run.triggerType,
      run.query,
      JSON.stringify(run.sources),
      run.status,
      run.jobsFound,
      run.jobsNew,
      run.startedAt,
      run.finishedAt
    );
    return run;
  }

  function updateScrapeRun(run: ScrapeRun): void {
    db.prepare(
      `
      UPDATE scrape_runs
      SET sources_json = ?, status = ?, jobs_found = ?, jobs_new = ?, finished_at = ?
      WHERE id = ?
    `
    ).run(JSON.stringify(run.sources), run.status, run.jobsFound, run.jobsNew, run.finishedAt, run.id);
  }

  function listScrapeRuns(limit = 20): ScrapeRun[] {
    const rows = db
      .prepare('SELECT * FROM scrape_runs ORDER BY started_at DESC LIMIT ?')
      .all(limit) as Array<{
      id: string;
      trigger_type: string;
      query: string;
      sources_json: string;
      status: string;
      jobs_found: number;
      jobs_new: number;
      started_at: string;
      finished_at: string | null;
    }>;
    return rows.map((r) => ({
      id: r.id,
      triggerType: r.trigger_type as ScrapeRun['triggerType'],
      query: r.query,
      sources: JSON.parse(r.sources_json) as SourceRunSummary[],
      status: r.status as ScrapeRun['status'],
      jobsFound: r.jobs_found,
      jobsNew: r.jobs_new,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
    }));
  }

  return {
    upsertJobs,
    queryJobs,
    getJobById,
    saveJob,
    unsaveJob,
    listSavedJobs,
    blockCompany,
    unblockCompany,
    listBlockedCompanies,
    getSettings,
    updateSettings,
    createScrapeRun,
    updateScrapeRun,
    listScrapeRuns,
  };
}

export type Repositories = ReturnType<typeof createRepositories>;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/database.test.ts`
Expected: PASS (2 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/server/db/database.ts src/server/db/repositories.ts tests/database.test.ts
git commit -m "feat: add node:sqlite database schema and typed repositories"
```

---

### Task 5: Local Resume Parser & TF-IDF / Skill-Overlap Matcher (TDD)

**Files:**
- Create: `src/server/services/skill-dictionary.ts`
- Create: `src/server/services/resume-parser.ts`
- Create: `src/server/services/resume-matcher.ts`
- Test: `tests/resume-matcher.test.ts`

**Interfaces:**
- Consumes: `JobRecord`, `ResumeAnalysis` from `src/shared/types.ts`
- Produces:
  - `extractResumeText(buffer: Buffer, filename: string): Promise<string>`
  - `analyzeResumeText(text: string, filename: string): ResumeAnalysis`
  - `rankJobsForResume(jobs: JobRecord[], input: { rawText: string; skills: string[]; roles: string[] }): JobRecord[]`

- [ ] **Step 1: Write the failing test**

Create `tests/resume-matcher.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { analyzeResumeText, rankJobsForResume } from '../src/server/services/resume-matcher.js';
import type { JobRecord } from '../src/shared/types.js';

function makeJob(overrides: Partial<JobRecord>): JobRecord {
  return {
    id: '1',
    dedupeHash: 'hash',
    source: 'glints',
    sourceUrl: 'https://example.com',
    title: 'Software Engineer',
    company: 'Acme',
    companyNormalized: 'acme',
    locationRaw: 'Jakarta',
    city: 'Jakarta',
    country: 'Indonesia',
    workMode: 'hybrid',
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    description: '',
    tags: [],
    postedAt: null,
    scrapedAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    legitScore: 85,
    legitSignals: [],
    isStale: false,
    ...overrides,
  };
}

describe('analyzeResumeText', () => {
  it('extracts normalized skills and suggests relevant roles from a resume', () => {
    const cv = `
      Budi Santoso — Frontend Developer
      Experience: 4 years building web apps with ReactJS, TypeScript, Tailwind CSS, Next.js, and Git.
      Familiar with REST API and Figma.
    `;
    const result = analyzeResumeText(cv, 'budi-cv.pdf');
    expect(result.extractedSkills).toContain('React');
    expect(result.extractedSkills).toContain('TypeScript');
    expect(result.extractedSkills).toContain('Tailwind CSS');
    expect(result.suggestedRoles.some((r) => /frontend/i.test(r))).toBe(true);
  });

  it('extracts Indonesian finance/accounting skills and roles', () => {
    const cv = `
      Siti Rahma — Staff Akuntansi & Finance
      Menguasai Microsoft Excel, Accurate, Pajak (Brevet A/B), Jurnal Umum, Laporan Keuangan, dan SAP.
    `;
    const result = analyzeResumeText(cv, 'siti-cv.docx');
    expect(result.extractedSkills).toContain('Excel');
    expect(result.extractedSkills).toContain('Accounting');
    expect(result.extractedSkills).toContain('Taxation');
    expect(result.suggestedRoles.some((r) => /account|finance/i.test(r))).toBe(true);
  });
});

describe('rankJobsForResume', () => {
  it('ranks closely matching jobs higher and reports matched vs missing skills', () => {
    const resumeText = 'Frontend Developer skilled in React, TypeScript, Tailwind CSS, Git';
    const analysis = analyzeResumeText(resumeText, 'cv.txt');

    const frontendJob = makeJob({
      id: 'fe',
      title: 'Frontend Developer',
      description: 'Looking for React, TypeScript, Tailwind CSS, and GraphQL experience.',
      tags: ['React', 'TypeScript', 'GraphQL'],
    });
    const financeJob = makeJob({
      id: 'fin',
      title: 'Tax Accountant',
      description: 'Handle Brevet A/B, Accurate, SAP, and financial statements.',
      tags: ['Accounting', 'Taxation'],
    });

    const ranked = rankJobsForResume([financeJob, frontendJob], {
      rawText: analysis.rawText,
      skills: analysis.extractedSkills,
      roles: analysis.suggestedRoles,
    });

    expect(ranked[0]?.id).toBe('fe');
    expect(ranked[0]?.matchScore).toBeGreaterThan(ranked[1]?.matchScore ?? 0);
    expect(ranked[0]?.matchedSkills).toContain('React');
    expect(ranked[0]?.missingSkills).toContain('GraphQL');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/resume-matcher.test.ts`
Expected: FAIL — cannot resolve `resume-matcher.js`.

- [ ] **Step 3: Write `skill-dictionary.ts`, `resume-parser.ts`, and `resume-matcher.ts`**

Create `src/server/services/skill-dictionary.ts`:
```ts
export interface SkillEntry {
  canonical: string;
  patterns: RegExp[];
  cluster: string;
}

export const SKILL_DICTIONARY: readonly SkillEntry[] = [
  // Software & Web
  { canonical: 'JavaScript', patterns: [/\bjavascript\b/i, /\bes6\b/i], cluster: 'frontend' },
  { canonical: 'TypeScript', patterns: [/\btypescript\b/i], cluster: 'frontend' },
  { canonical: 'React', patterns: [/\breact(?:\.?js)?\b/i], cluster: 'frontend' },
  { canonical: 'Next.js', patterns: [/\bnext\.?js\b/i], cluster: 'frontend' },
  { canonical: 'Vue', patterns: [/\bvue(?:\.?js)?\b/i], cluster: 'frontend' },
  { canonical: 'Tailwind CSS', patterns: [/\btailwind(?:\s*css)?\b/i], cluster: 'frontend' },
  { canonical: 'HTML/CSS', patterns: [/\bhtml5?\b/i, /\bcss3?\b/i], cluster: 'frontend' },
  { canonical: 'Node.js', patterns: [/\bnode\.?js\b/i], cluster: 'backend' },
  { canonical: 'Python', patterns: [/\bpython\b/i], cluster: 'backend' },
  { canonical: 'Java', patterns: [/\bjava\b(?!script)/i], cluster: 'backend' },
  { canonical: 'Go', patterns: [/\bgolang\b/i, /\bgo\s+developer\b/i], cluster: 'backend' },
  { canonical: 'PHP', patterns: [/\bphp\b/i, /\blaravel\b/i], cluster: 'backend' },
  { canonical: 'SQL', patterns: [/\bsql\b/i, /\bpostgresql\b/i, /\bmysql\b/i], cluster: 'data' },
  { canonical: 'GraphQL', patterns: [/\bgraphql\b/i], cluster: 'backend' },
  { canonical: 'REST API', patterns: [/\brest(?:ful)?\s*api\b/i], cluster: 'backend' },
  { canonical: 'Docker', patterns: [/\bdocker\b/i, /\bkubernetes\b/i], cluster: 'devops' },
  { canonical: 'AWS', patterns: [/\baws\b/i, /\bamazon web services\b/i], cluster: 'devops' },
  { canonical: 'GCP', patterns: [/\bgcp\b/i, /\bgoogle cloud\b/i], cluster: 'devops' },
  { canonical: 'Git', patterns: [/\bgit\b/i, /\bgithub\b/i, /\bgitlab\b/i], cluster: 'frontend' },
  { canonical: 'Flutter', patterns: [/\bflutter\b/i, /\bdart\b/i], cluster: 'mobile' },
  { canonical: 'React Native', patterns: [/\breact\s+native\b/i], cluster: 'mobile' },
  { canonical: 'QA Testing', patterns: [/\bqa\b/i, /\bplaywright\b/i, /\bselenium\b/i, /\bcypress\b/i], cluster: 'qa' },

  // Data & Analytics
  { canonical: 'Data Analysis', patterns: [/\bdata\s+analy(?:sis|tics)\b/i, /\banalisis data\b/i], cluster: 'data' },
  { canonical: 'Tableau', patterns: [/\btableau\b/i], cluster: 'data' },
  { canonical: 'Power BI', patterns: [/\bpower\s*bi\b/i, /\blooker\b/i], cluster: 'data' },
  { canonical: 'Excel', patterns: [/\bexcel\b/i, /\bspreadsheet\b/i, /\bgoogle sheets\b/i], cluster: 'finance' },
  { canonical: 'Machine Learning', patterns: [/\bmachine learning\b/i, /\bscikit-learn\b/i, /\bpytorch\b/i], cluster: 'data' },

  // Design & Product
  { canonical: 'Figma', patterns: [/\bfigma\b/i], cluster: 'design' },
  { canonical: 'UI/UX Design', patterns: [/\bui\s*\/?\s*ux\b/i, /\buser experience\b/i, /\bwirefram/i], cluster: 'design' },
  { canonical: 'Product Management', patterns: [/\bproduct manag/i, /\broadmap\b/i, /\bprd\b/i, /\bscrum\b/i], cluster: 'product' },
  { canonical: 'Graphic Design', patterns: [/\bphotoshop\b/i, /\billustrator\b/i, /\bcanva\b/i, /\bdesain grafis\b/i], cluster: 'design' },

  // Finance, Accounting & Admin (EN + ID)
  { canonical: 'Accounting', patterns: [/\baccounting\b/i, /\bakuntansi\b/i, /\bjurnal umum\b/i, /\blaporan keuangan\b/i], cluster: 'finance' },
  { canonical: 'Taxation', patterns: [/\btax(?:ation)?\b/i, /\bpajak\b/i, /\bbrevet\b/i, /\bpph\b/i, /\bppn\b/i], cluster: 'finance' },
  { canonical: 'Accurate', patterns: [/\baccurate\b/i, /\bzahir\b/i, /\bjurnal\.id\b/i], cluster: 'finance' },
  { canonical: 'SAP', patterns: [/\bsap\b/i, /\berp\b/i, /\bodoo\b/i], cluster: 'finance' },
  { canonical: 'Administration', patterns: [/\badministration\b/i, /\badministrasi\b/i, /\bdata entry\b/i, /\bfiling\b/i], cluster: 'admin' },

  // Marketing, Sales, HR & Support
  { canonical: 'Digital Marketing', patterns: [/\bdigital marketing\b/i, /\bmeta ads\b/i, /\bgoogle ads\b/i, /\bperformance marketing\b/i], cluster: 'marketing' },
  { canonical: 'SEO', patterns: [/\bseo\b/i, /\bsem\b/i, /\bcontent marketing\b/i], cluster: 'marketing' },
  { canonical: 'Social Media', patterns: [/\bsocial media\b/i, /\bcopywriting\b/i, /\btiktok\b/i], cluster: 'marketing' },
  { canonical: 'Sales / BD', patterns: [/\bbusiness development\b/i, /\baccount executive\b/i, /\bb2b sales\b/i, /\bcrm\b/i], cluster: 'sales' },
  { canonical: 'Human Resources', patterns: [/\brecruitment\b/i, /\bhuman resources\b/i, /\bhrga\b/i, /\bpayroll\b/i, /\bbpjs\b/i], cluster: 'hr' },
  { canonical: 'Customer Support', patterns: [/\bcustomer service\b/i, /\bcustomer support\b/i, /\bzendesk\b/i, /\bhelpdesk\b/i], cluster: 'support' },
];

export const ROLE_PATTERNS: Array<{ role: string; pattern: RegExp; cluster: string }> = [
  { role: 'Frontend Developer', pattern: /\bfront[- ]?end\b/i, cluster: 'frontend' },
  { role: 'Backend Engineer', pattern: /\bback[- ]?end\b/i, cluster: 'backend' },
  { role: 'Full Stack Developer', pattern: /\bfull[- ]?stack\b/i, cluster: 'backend' },
  { role: 'Software Engineer', pattern: /\bsoftware\s+(?:engineer|developer)\b/i, cluster: 'backend' },
  { role: 'Mobile Developer', pattern: /\b(?:mobile|flutter|android|ios)\s+developer\b/i, cluster: 'mobile' },
  { role: 'QA Engineer', pattern: /\b(?:qa|quality assurance|test)\s+engineer\b/i, cluster: 'qa' },
  { role: 'Data Analyst', pattern: /\bdata\s+analyst\b/i, cluster: 'data' },
  { role: 'Data Engineer', pattern: /\bdata\s+engineer\b/i, cluster: 'data' },
  { role: 'UI/UX Designer', pattern: /\bui\s*\/?\s*ux\s+designer\b/i, cluster: 'design' },
  { role: 'Product Manager', pattern: /\bproduct\s+manager\b/i, cluster: 'product' },
  { role: 'Accounting & Finance', pattern: /\b(?:accountant|accounting|finance|akuntansi|pajak)\b/i, cluster: 'finance' },
  { role: 'Admin Operations', pattern: /\b(?:admin(?:istration)?|operations?\s+staff|administrasi)\b/i, cluster: 'admin' },
  { role: 'Digital Marketing', pattern: /\b(?:digital\s+marketing|social\s+media|seo\s+specialist)\b/i, cluster: 'marketing' },
  { role: 'Business Development', pattern: /\b(?:business\s+development|sales|account\s+executive)\b/i, cluster: 'sales' },
  { role: 'HR / Recruiter', pattern: /\b(?:hr|human\s+resources|recruiter|talent\s+acquisition|hrga)\b/i, cluster: 'hr' },
  { role: 'Customer Support', pattern: /\b(?:customer\s+(?:service|support|success))\b/i, cluster: 'support' },
];

export const CLUSTER_DEFAULT_ROLE: Record<string, string> = {
  frontend: 'Frontend Developer',
  backend: 'Software Engineer',
  data: 'Data Analyst',
  devops: 'DevOps Engineer',
  mobile: 'Mobile Developer',
  qa: 'QA Engineer',
  design: 'UI/UX Designer',
  product: 'Product Manager',
  finance: 'Accounting & Finance',
  admin: 'Admin Operations',
  marketing: 'Digital Marketing',
  sales: 'Business Development',
  hr: 'HR / Recruiter',
  support: 'Customer Support',
};
```

Create `src/server/services/resume-parser.ts`:
```ts
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';

export async function extractResumeText(buffer: Buffer, filename: string): Promise<string> {
  const lower = filename.toLowerCase();

  if (lower.endsWith('.pdf')) {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return (result.text || '').trim();
    } finally {
      await parser.destroy();
    }
  }

  if (lower.endsWith('.docx')) {
    const result = await mammoth.extractRawText({ buffer });
    return (result.value || '').trim();
  }

  if (lower.endsWith('.txt') || lower.endsWith('.md')) {
    return buffer.toString('utf8').trim();
  }

  throw new Error('Unsupported resume format. Please upload a PDF, DOCX, or TXT file.');
}
```

Create `src/server/services/resume-matcher.ts`:
```ts
import type { JobRecord, ResumeAnalysis } from '../../shared/types.js';
import { CLUSTER_DEFAULT_ROLE, ROLE_PATTERNS, SKILL_DICTIONARY } from './skill-dictionary.js';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'will', 'your', 'are', 'you',
  'our', 'not', 'but', 'all', 'can', 'has', 'was', 'were', 'been', 'more', 'into', 'than',
  'yang', 'dan', 'untuk', 'dengan', 'dari', 'atau', 'pada', 'dalam', 'akan', 'kami', 'anda',
]);

export function extractSkillsFromText(text: string): string[] {
  const found: string[] = [];
  for (const entry of SKILL_DICTIONARY) {
    if (entry.patterns.some((p) => p.test(text))) {
      found.push(entry.canonical);
    }
  }
  return found;
}

export function analyzeResumeText(rawText: string, filename: string): ResumeAnalysis {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  const extractedSkills = extractSkillsFromText(cleaned);

  const suggested = new Set<string>();
  const topSection = cleaned.slice(0, 1200);
  for (const rp of ROLE_PATTERNS) {
    if (rp.pattern.test(topSection)) {
      suggested.add(rp.role);
    }
  }

  // Fallback / supplement from dominant skill clusters
  const clusterCounts = new Map<string, number>();
  for (const entry of SKILL_DICTIONARY) {
    if (extractedSkills.includes(entry.canonical)) {
      clusterCounts.set(entry.cluster, (clusterCounts.get(entry.cluster) ?? 0) + 1);
    }
  }
  const topClusters = [...clusterCounts.entries()].sort((a, b) => b[1] - a[1]);
  for (const [cluster] of topClusters) {
    const role = CLUSTER_DEFAULT_ROLE[cluster];
    if (role && suggested.size < 5) {
      suggested.add(role);
    }
  }

  return {
    filename,
    extractedSkills,
    suggestedRoles: [...suggested].slice(0, 5),
    rawText: cleaned,
  };
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function termFreq(tokens: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const t of tokens) map.set(t, (map.get(t) ?? 0) + 1);
  return map;
}

export function rankJobsForResume(
  jobs: JobRecord[],
  input: { rawText: string; skills: string[]; roles: string[] }
): JobRecord[] {
  if (jobs.length === 0) return [];

  const resumeTokens = tokenize(input.rawText);
  const resumeTf = termFreq(resumeTokens);
  const resumeSkillSet = new Set(input.skills.map((s) => s.toLowerCase()));

  // Compute IDF across the job corpus + resume
  const jobDocs = jobs.map((j) => tokenize(`${j.title} ${j.tags.join(' ')} ${j.description}`));
  const docFreq = new Map<string, number>();
  const allDocs = [resumeTokens, ...jobDocs];
  for (const doc of allDocs) {
    for (const uniq of new Set(doc)) {
      docFreq.set(uniq, (docFreq.get(uniq) ?? 0) + 1);
    }
  }
  const N = allDocs.length;
  const idf = (term: string) => Math.log((N + 1) / ((docFreq.get(term) ?? 0) + 1)) + 1;

  const resumeVec = new Map<string, number>();
  let resumeNormSq = 0;
  for (const [term, tf] of resumeTf) {
    const w = tf * idf(term);
    resumeVec.set(term, w);
    resumeNormSq += w * w;
  }
  const resumeNorm = Math.sqrt(resumeNormSq) || 1;

  const scored = jobs.map((job, idx) => {
    const jobText = `${job.title} ${job.tags.join(' ')} ${job.description}`;
    const jobSkills = Array.from(
      new Set([...extractSkillsFromText(jobText), ...job.tags.filter((t) => t.length > 1 && t.length <= 25)])
    );

    const matchedSkills: string[] = [];
    const missingSkills: string[] = [];
    for (const skill of jobSkills) {
      if (resumeSkillSet.has(skill.toLowerCase())) {
        matchedSkills.push(skill);
      } else {
        missingSkills.push(skill);
      }
    }

    // 55% skill overlap (recall against job requirements, smoothed)
    const skillRatio =
      jobSkills.length > 0
        ? matchedSkills.length / Math.max(1, Math.min(jobSkills.length, 8))
        : 0;
    const skillScore = Math.min(1, skillRatio) * 55;

    // 30% TF-IDF cosine similarity
    const jobTf = termFreq(jobDocs[idx] ?? []);
    let dot = 0;
    let jobNormSq = 0;
    for (const [term, tf] of jobTf) {
      const w = tf * idf(term);
      jobNormSq += w * w;
      const rw = resumeVec.get(term);
      if (rw) dot += w * rw;
    }
    const cosine = dot / (resumeNorm * (Math.sqrt(jobNormSq) || 1));
    const tfidfScore = Math.min(1, cosine * 2.5) * 30;

    // 15% role title match boost
    const titleLower = job.title.toLowerCase();
    const roleHit = input.roles.some((role) => {
      const words = role.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
      return words.length > 0 && words.some((w) => titleLower.includes(w));
    });
    const roleScore = roleHit ? 15 : 0;

    const matchScore = Math.max(0, Math.min(100, Math.round(skillScore + tfidfScore + roleScore)));
    return {
      ...job,
      matchScore,
      matchedSkills: matchedSkills.slice(0, 8),
      missingSkills: missingSkills.slice(0, 6),
    };
  });

  return scored.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0) || b.legitScore - a.legitScore);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/resume-matcher.test.ts`
Expected: PASS (3 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/server/services/skill-dictionary.ts src/server/services/resume-parser.ts src/server/services/resume-matcher.ts tests/resume-matcher.test.ts
git commit -m "feat: add local PDF/DOCX resume parser and TF-IDF + skill matcher"
```

---

### Task 6: Global Remote API & RSS Source Adapters (TDD with Fixtures)

**Files:**
- Create: `src/server/scrapers/types.ts`
- Create: `src/server/scrapers/remotive.ts`
- Create: `src/server/scrapers/remoteok.ts`
- Create: `src/server/scrapers/jobicy.ts`
- Create: `src/server/scrapers/wwr.ts`
- Test: `tests/remote-adapters.test.ts`

**Interfaces:**
- Consumes: `RawJob`, `SourceId`, `AppSettings` from `src/shared/types.ts`
- Produces:
  - `JobSourceAdapter`, `AdapterContext`, `AdapterResult` in `src/server/scrapers/types.ts`
  - `remotiveAdapter`, `parseRemotivePayload`
  - `remoteokAdapter`, `parseRemoteOkPayload`
  - `jobicyAdapter`, `parseJobicyPayload`
  - `wwrAdapter`, `parseWwrRss`

- [ ] **Step 1: Write the failing test**

Create `tests/remote-adapters.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { parseRemotivePayload } from '../src/server/scrapers/remotive.js';
import { parseRemoteOkPayload } from '../src/server/scrapers/remoteok.js';
import { parseJobicyPayload } from '../src/server/scrapers/jobicy.js';
import { parseWwrRss } from '../src/server/scrapers/wwr.js';

describe('Global remote adapters parsers', () => {
  it('parses Remotive JSON response', () => {
    const jobs = parseRemotivePayload({
      jobs: [
        {
          url: 'https://remotive.com/remote-jobs/software-dev/react-dev-1',
          title: 'React Developer',
          company_name: 'Acme Remote',
          candidate_required_location: 'Worldwide',
          salary: '$80k - $100k',
          description: '<p>Build <strong>React</strong> interfaces remotely.</p>',
          tags: ['React', 'TypeScript'],
          publication_date: '2026-11-28T10:00:00',
        },
      ],
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('remotive');
    expect(jobs[0]?.workModeHint).toBe('remote_worldwide');
    expect(jobs[0]?.description).toContain('Build React interfaces remotely.');
  });

  it('parses RemoteOK JSON array (skipping legal metadata element) and filters by query', () => {
    const jobs = parseRemoteOkPayload(
      [
        { legal: 'metadata' },
        {
          url: 'https://remoteok.com/remote-jobs/123',
          position: 'Senior Node Engineer',
          company: 'CloudCo',
          location: 'Worldwide',
          salary_min: 90000,
          salary_max: 120000,
          description: 'Node.js and TypeScript backend systems.',
          tags: ['node', 'typescript'],
          date: '2026-11-27T00:00:00Z',
        },
      ],
      'node'
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.salaryMin).toBe(90000);
    expect(jobs[0]?.salaryCurrency).toBe('USD');
  });

  it('parses Jobicy JSON response', () => {
    const jobs = parseJobicyPayload({
      jobs: [
        {
          url: 'https://jobicy.com/jobs/123',
          jobTitle: 'Data Analyst',
          companyName: 'MetricLabs',
          jobGeo: 'Anywhere',
          annualSalaryMin: 60000,
          annualSalaryMax: 75000,
          salaryCurrency: 'USD',
          jobDescription: '<p>Analyze SQL and Looker dashboards.</p>',
          jobIndustry: ['Data'],
          pubDate: '2026-11-26T00:00:00Z',
        },
      ],
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('jobicy');
    expect(jobs[0]?.title).toBe('Data Analyst');
  });

  it('parses We Work Remotely RSS feed and filters by query', () => {
    const xml = `
      <rss version="2.0"><channel>
        <item>
          <title>Acme Labs: Full Stack Engineer</title>
          <link>https://weworkremotely.com/remote-jobs/acme-full-stack</link>
          <region>Anywhere in the World</region>
          <pubDate>Fri, 27 Nov 2026 12:00:00 +0000</pubDate>
          <description><![CDATA[<p>TypeScript and React full stack role.</p>]]></description>
        </item>
      </channel></rss>
    `;
    const jobs = parseWwrRss(xml, 'react');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.company).toBe('Acme Labs');
    expect(jobs[0]?.title).toBe('Full Stack Engineer');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/remote-adapters.test.ts`
Expected: FAIL — cannot resolve scraper modules.

- [ ] **Step 3: Implement `types.ts` and the 4 remote API/RSS adapters**

Create `src/server/scrapers/types.ts`:
```ts
import type { AppSettings, RawJob, SourceId } from '../../shared/types.js';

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

export function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesQueryText(text: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = text.toLowerCase();
  return q.split(/\s+/).every((tok) => hay.includes(tok));
}
```

Create `src/server/scrapers/remotive.ts`:
```ts
import type { RawJob } from '../../shared/types.js';
import { stripHtml, type JobSourceAdapter } from './types.js';

interface RemotiveResponse {
  jobs?: Array<{
    url?: string;
    title?: string;
    company_name?: string;
    candidate_required_location?: string;
    salary?: string;
    description?: string;
    tags?: string[];
    publication_date?: string;
  }>;
}

export function parseRemotivePayload(data: RemotiveResponse): RawJob[] {
  return (data.jobs ?? [])
    .filter((j) => j.url && j.title)
    .map((j) => {
      const loc = (j.candidate_required_location || 'Worldwide').trim();
      const isGlobal = /worldwide|anywhere|global/i.test(loc) || !loc;
      return {
        source: 'remotive',
        sourceUrl: j.url!,
        title: j.title!.trim(),
        company: (j.company_name || 'Unknown').trim(),
        locationRaw: loc,
        workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
        salaryText: j.salary || undefined,
        description: stripHtml(j.description || ''),
        tags: Array.isArray(j.tags) ? j.tags : [],
        postedAt: j.publication_date ? new Date(j.publication_date).toISOString() : null,
      };
    });
}

export const remotiveAdapter: JobSourceAdapter = {
  id: 'remotive',
  kind: 'api',
  async search(query, ctx) {
    try {
      const url = new URL('https://remotive.com/api/remote-jobs');
      if (query.query.trim()) url.searchParams.set('search', query.query.trim());
      url.searchParams.set('limit', String(query.maxResults ?? 40));

      const res = await fetch(url, {
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
        headers: { 'User-Agent': 'JobRadar/0.1 (local personal job search)' },
      });
      if (res.status === 403 || res.status === 429) {
        return { source: 'remotive', status: 'blocked', jobs: [], message: `HTTP ${res.status} rate limited` };
      }
      if (!res.ok) {
        return { source: 'remotive', status: 'error', jobs: [], message: `HTTP ${res.status}` };
      }
      const data = (await res.json()) as RemotiveResponse;
      return { source: 'remotive', status: 'ok', jobs: parseRemotivePayload(data) };
    } catch (err) {
      return { source: 'remotive', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

Create `src/server/scrapers/remoteok.ts`:
```ts
import type { RawJob } from '../../shared/types.js';
import { matchesQueryText, stripHtml, type JobSourceAdapter } from './types.js';

interface RemoteOkItem {
  url?: string;
  position?: string;
  company?: string;
  location?: string;
  salary_min?: number;
  salary_max?: number;
  description?: string;
  tags?: string[];
  date?: string;
}

export function parseRemoteOkPayload(data: unknown, query = ''): RawJob[] {
  if (!Array.isArray(data)) return [];
  const items = data as RemoteOkItem[];
  const out: RawJob[] = [];

  for (const j of items) {
    if (!j.position || !j.url) continue;
    const desc = stripHtml(j.description || '');
    const tags = Array.isArray(j.tags) ? j.tags.map(String) : [];
    if (!matchesQueryText(`${j.position} ${j.company || ''} ${tags.join(' ')} ${desc}`, query)) {
      continue;
    }
    const loc = (j.location || 'Worldwide').trim();
    const isGlobal = !loc || /worldwide|anywhere|global|remote/i.test(loc);
    out.push({
      source: 'remoteok',
      sourceUrl: j.url.startsWith('http') ? j.url : `https://remoteok.com${j.url}`,
      title: j.position.trim(),
      company: (j.company || 'Unknown').trim(),
      locationRaw: loc,
      workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
      salaryMin: typeof j.salary_min === 'number' && j.salary_min > 0 ? j.salary_min : null,
      salaryMax: typeof j.salary_max === 'number' && j.salary_max > 0 ? j.salary_max : null,
      salaryCurrency: j.salary_min || j.salary_max ? 'USD' : null,
      description: desc,
      tags,
      postedAt: j.date ? new Date(j.date).toISOString() : null,
    });
  }
  return out;
}

export const remoteokAdapter: JobSourceAdapter = {
  id: 'remoteok',
  kind: 'api',
  async search(query, ctx) {
    try {
      const res = await fetch('https://remoteok.com/api', {
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
        headers: { 'User-Agent': 'JobRadar/0.1 (local personal job search)' },
      });
      if (res.status === 403 || res.status === 429) {
        return { source: 'remoteok', status: 'blocked', jobs: [], message: `HTTP ${res.status}` };
      }
      if (!res.ok) {
        return { source: 'remoteok', status: 'error', jobs: [], message: `HTTP ${res.status}` };
      }
      const data = await res.json();
      const jobs = parseRemoteOkPayload(data, query.query).slice(0, query.maxResults ?? 40);
      return { source: 'remoteok', status: 'ok', jobs };
    } catch (err) {
      return { source: 'remoteok', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

Create `src/server/scrapers/jobicy.ts`:
```ts
import type { RawJob } from '../../shared/types.js';
import { stripHtml, type JobSourceAdapter } from './types.js';

interface JobicyResponse {
  jobs?: Array<{
    url?: string;
    jobTitle?: string;
    companyName?: string;
    jobGeo?: string;
    annualSalaryMin?: number | string;
    annualSalaryMax?: number | string;
    salaryCurrency?: string;
    jobDescription?: string;
    jobExcerpt?: string;
    jobIndustry?: string[];
    pubDate?: string;
  }>;
}

export function parseJobicyPayload(data: JobicyResponse): RawJob[] {
  return (data.jobs ?? [])
    .filter((j) => j.url && j.jobTitle)
    .map((j) => {
      const loc = (j.jobGeo || 'Anywhere').trim();
      const isGlobal = /anywhere|worldwide|global/i.test(loc) || !loc;
      const minNum = Number(j.annualSalaryMin);
      const maxNum = Number(j.annualSalaryMax);
      return {
        source: 'jobicy',
        sourceUrl: j.url!,
        title: j.jobTitle!.trim(),
        company: (j.companyName || 'Unknown').trim(),
        locationRaw: loc,
        workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
        salaryMin: Number.isFinite(minNum) && minNum > 0 ? minNum : null,
        salaryMax: Number.isFinite(maxNum) && maxNum > 0 ? maxNum : null,
        salaryCurrency: j.salaryCurrency || (minNum > 0 ? 'USD' : null),
        description: stripHtml(j.jobDescription || j.jobExcerpt || ''),
        tags: Array.isArray(j.jobIndustry) ? j.jobIndustry.map(String) : [],
        postedAt: j.pubDate ? new Date(j.pubDate).toISOString() : null,
      };
    });
}

export const jobicyAdapter: JobSourceAdapter = {
  id: 'jobicy',
  kind: 'api',
  async search(query, ctx) {
    try {
      const url = new URL('https://jobicy.com/api/v2/remote-jobs');
      url.searchParams.set('count', String(Math.min(query.maxResults ?? 40, 50)));
      if (query.query.trim()) url.searchParams.set('tag', query.query.trim());

      const res = await fetch(url, {
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
        headers: { 'User-Agent': 'JobRadar/0.1 (local personal job search)' },
      });
      if (res.status === 403 || res.status === 429) {
        return { source: 'jobicy', status: 'blocked', jobs: [], message: `HTTP ${res.status}` };
      }
      if (!res.ok) {
        return { source: 'jobicy', status: 'error', jobs: [], message: `HTTP ${res.status}` };
      }
      const data = (await res.json()) as JobicyResponse;
      return { source: 'jobicy', status: 'ok', jobs: parseJobicyPayload(data) };
    } catch (err) {
      return { source: 'jobicy', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

Create `src/server/scrapers/wwr.ts`:
```ts
import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { matchesQueryText, stripHtml, type JobSourceAdapter } from './types.js';

export function parseWwrRss(xml: string, query = ''): RawJob[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const jobs: RawJob[] = [];

  $('item').each((_, el) => {
    const rawTitle = $(el).find('title').first().text().trim();
    const link = $(el).find('link').first().text().trim();
    const region = $(el).find('region').first().text().trim() || 'Anywhere in the World';
    const pubDate = $(el).find('pubDate').first().text().trim();
    const desc = stripHtml($(el).find('description').first().text());

    if (!rawTitle || !link) return;

    const colonIdx = rawTitle.indexOf(':');
    const company = colonIdx > 0 ? rawTitle.slice(0, colonIdx).trim() : 'Unknown';
    const title = colonIdx > 0 ? rawTitle.slice(colonIdx + 1).trim() : rawTitle;

    if (!matchesQueryText(`${title} ${company} ${desc}`, query)) return;

    const isGlobal = /anywhere|worldwide|global/i.test(region);
    jobs.push({
      source: 'wwr',
      sourceUrl: link,
      title,
      company,
      locationRaw: region,
      workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
      description: desc,
      tags: [],
      postedAt: pubDate && !Number.isNaN(Date.parse(pubDate)) ? new Date(pubDate).toISOString() : null,
    });
  });

  return jobs;
}

export const wwrAdapter: JobSourceAdapter = {
  id: 'wwr',
  kind: 'api',
  async search(query, ctx) {
    try {
      const res = await fetch('https://weworkremotely.com/remote-jobs.rss', {
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
        headers: { 'User-Agent': 'JobRadar/0.1 (local personal job search)' },
      });
      if (res.status === 403 || res.status === 429) {
        return { source: 'wwr', status: 'blocked', jobs: [], message: `HTTP ${res.status}` };
      }
      if (!res.ok) {
        return { source: 'wwr', status: 'error', jobs: [], message: `HTTP ${res.status}` };
      }
      const xml = await res.text();
      const jobs = parseWwrRss(xml, query.query).slice(0, query.maxResults ?? 40);
      return { source: 'wwr', status: 'ok', jobs };
    } catch (err) {
      return { source: 'wwr', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/remote-adapters.test.ts`
Expected: PASS (4 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/server/scrapers/types.ts src/server/scrapers/remotive.ts src/server/scrapers/remoteok.ts src/server/scrapers/jobicy.ts src/server/scrapers/wwr.ts tests/remote-adapters.test.ts
git commit -m "feat: add Remotive, RemoteOK, Jobicy, and WWR remote job adapters"
```

---

### Task 7: Local Browser Launcher & Indonesian Job Board Playwright Adapters (TDD)

**Files:**
- Create: `src/server/scrapers/browser.ts`
- Create: `src/server/scrapers/glints.ts`
- Create: `src/server/scrapers/jobstreet.ts`
- Create: `src/server/scrapers/kalibrr.ts`
- Create: `src/server/scrapers/dealls.ts`
- Create: `src/server/scrapers/index.ts`
- Test: `tests/id-adapters.test.ts`

**Interfaces:**
- Consumes: `src/server/scrapers/types.ts`, `AppSettings`, `RawJob`, `SourceId`
- Produces:
  - `detectLocalBrowsers(): { chrome: string | null; firefox: string | null }`
  - `detectChallengePage(html: string, title?: string): string | null`
  - `fetchRenderedHtml(url: string, settings: AppSettings, signal: AbortSignal, waitSelector?: string): Promise<{ html: string; title: string }>`
  - `ADAPTER_REGISTRY: Record<SourceId, JobSourceAdapter>`

- [ ] **Step 1: Write the failing test**

Create `tests/id-adapters.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { detectChallengePage } from '../src/server/scrapers/browser.js';
import { parseGlintsHtml } from '../src/server/scrapers/glints.js';
import { parseJobStreetHtml } from '../src/server/scrapers/jobstreet.js';
import { parseKalibrrHtml } from '../src/server/scrapers/kalibrr.js';
import { parseDeallsHtml } from '../src/server/scrapers/dealls.js';

describe('detectChallengePage', () => {
  it('flags Cloudflare and CAPTCHA challenge pages without attempting bypass', () => {
    expect(detectChallengePage('<html><body>Just a moment... cf-turnstile</body></html>', 'Just a moment...')).not.toBeNull();
    expect(detectChallengePage('<html><body><h1>Frontend Engineer</h1></body></html>', 'Jobs')).toBeNull();
  });
});

describe('Indonesian board HTML/JSON-LD parsers', () => {
  it('parses Glints job cards from HTML', () => {
    const html = `
      <div data-testid="job-card">
        <a href="/id/opportunities/jobs/frontend-dev/abc123"><h2>Frontend Developer</h2></a>
        <a href="/id/companies/pt-maju">PT Maju Bersama</a>
        <span data-testid="location">Jakarta Selatan · Hybrid</span>
        <span>IDR 14 - 20 Juta</span>
      </div>
    `;
    const jobs = parseGlintsHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('glints');
    expect(jobs[0]?.title).toBe('Frontend Developer');
    expect(jobs[0]?.sourceUrl).toBe('https://glints.com/id/opportunities/jobs/frontend-dev/abc123');
  });

  it('parses JobStreet job cards from HTML', () => {
    const html = `
      <article data-automation="normalJob">
        <a data-automation="jobTitle" href="/id/job/98765">Data Analyst</a>
        <a data-automation="jobCompany">PT Nusantara Digital</a>
        <a data-automation="jobLocation">Bandung</a>
        <span data-automation="jobSalary">Rp 10.000.000 - Rp 14.000.000</span>
        <span data-automation="jobShortDescription">Analyze sales metrics using SQL and Power BI.</span>
      </article>
    `;
    const jobs = parseJobStreetHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('jobstreet');
    expect(jobs[0]?.company).toBe('PT Nusantara Digital');
    expect(jobs[0]?.locationRaw).toBe('Bandung');
  });

  it('parses Kalibrr job cards from HTML', () => {
    const html = `
      <div class="k-font-dm-sans" itemscope itemtype="http://schema.org/JobPosting">
        <a itemprop="title" href="/c/acme-id/jobs/444/product-manager">Product Manager</a>
        <span itemprop="hiringOrganization">Acme Indonesia</span>
        <span itemprop="jobLocation">Jakarta, Indonesia</span>
      </div>
    `;
    const jobs = parseKalibrrHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('kalibrr');
    expect(jobs[0]?.title).toBe('Product Manager');
  });

  it('parses Dealls job cards from HTML', () => {
    const html = `
      <a href="/loker/ui-ux-designer~pt-karya">
        <h3>UI/UX Designer</h3>
        <span>PT Karya Kreatif</span>
        <span>Yogyakarta · WFH / Hybrid</span>
        <span>Rp 9 - 13 jt</span>
      </a>
    `;
    const jobs = parseDeallsHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('dealls');
    expect(jobs[0]?.sourceUrl).toBe('https://dealls.com/loker/ui-ux-designer~pt-karya');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/id-adapters.test.ts`
Expected: FAIL — cannot resolve browser/adapter files.

- [ ] **Step 3: Implement `browser.ts`, the 4 Indonesian adapters, and `index.ts`**

Create `src/server/scrapers/browser.ts`:
```ts
import fs from 'node:fs';
import { chromium, firefox, type Browser } from 'playwright-core';
import type { AppSettings } from '../../shared/types.js';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  `${process.env.LOCALAPPDATA || ''}\\Google\\Chrome\\Application\\chrome.exe`,
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

const FIREFOX_CANDIDATES = [
  'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
  'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe',
  '/usr/bin/firefox',
  '/Applications/Firefox.app/Contents/MacOS/firefox',
];

export function detectLocalBrowsers(): { chrome: string | null; firefox: string | null } {
  const chrome = CHROME_CANDIDATES.find((p) => p && fs.existsSync(p)) ?? null;
  const firefoxPath = FIREFOX_CANDIDATES.find((p) => p && fs.existsSync(p)) ?? null;
  return { chrome, firefox: firefoxPath };
}

export function detectChallengePage(html: string, title = ''): string | null {
  const combined = `${title} ${html.slice(0, 6000)}`.toLowerCase();
  if (/just a moment|cf-turnstile|attention required! \| cloudflare|checking your browser/i.test(combined)) {
    return 'Blocked by Cloudflare verification challenge (skipped without bypassing)';
  }
  if (/g-recaptcha|h-captcha|verify you are human|are you a robot/i.test(combined)) {
    return 'Blocked by CAPTCHA verification (skipped without bypassing)';
  }
  return null;
}

async function launchBrowser(settings: AppSettings): Promise<Browser> {
  const detected = detectLocalBrowsers();
  const customPath = settings.browserExecutablePath.trim();

  if (settings.browser === 'firefox') {
    const executablePath = customPath || detected.firefox;
    if (!executablePath) {
      throw new Error('Firefox executable not found. Configure a custom path in Settings or switch to Chrome.');
    }
    return firefox.launch({ executablePath, headless: settings.headless });
  }

  const executablePath = customPath || detected.chrome;
  if (!executablePath) {
    throw new Error('Chrome executable not found. Configure a custom path in Settings or switch to Firefox.');
  }
  return chromium.launch({ executablePath, headless: settings.headless });
}

export async function fetchRenderedHtml(
  url: string,
  settings: AppSettings,
  signal: AbortSignal,
  waitSelector?: string
): Promise<{ html: string; title: string }> {
  const browser = await launchBrowser(settings);
  const onAbort = () => {
    void browser.close().catch(() => {});
  };
  signal.addEventListener('abort', onAbort, { once: true });

  try {
    const context = await browser.newContext({
      locale: 'id-ID',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35_000 });
    if (waitSelector) {
      await page.waitForSelector(waitSelector, { timeout: 10_000 }).catch(() => {});
    } else {
      await page.waitForTimeout(2500);
    }
    const title = await page.title();
    const html = await page.content();
    await context.close();
    return { html, title };
  } finally {
    signal.removeEventListener('abort', onAbort);
    await browser.close().catch(() => {});
  }
}
```

Create `src/server/scrapers/glints.ts`:
```ts
import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, fetchRenderedHtml } from './browser.js';
import type { JobSourceAdapter } from './types.js';

export function parseGlintsHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('[data-testid="job-card"], [class*="JobCard"]').each((_, card) => {
    const linkEl = $(card).find('a[href*="/opportunities/jobs/"]').first();
    const href = linkEl.attr('href');
    if (!href) return;
    const sourceUrl = href.startsWith('http') ? href : `https://glints.com${href}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const title = linkEl.text().trim() || $(card).find('h2, h3').first().text().trim();
    const company =
      $(card).find('a[href*="/companies/"]').first().text().trim() ||
      $(card).find('[class*="Company"]').first().text().trim() ||
      'Unknown';
    const locationRaw =
      $(card).find('[data-testid="location"], [class*="Location"]').first().text().trim() || 'Indonesia';
    const cardText = $(card).text().replace(/\s+/g, ' ').trim();
    const salaryMatch = cardText.match(/(?:IDR|Rp\.?)\s*[\d.,]+(?:\s*[-–]\s*[\d.,]+)?(?:\s*(?:Juta|jt))?/i);

    if (!title) return;
    jobs.push({
      source: 'glints',
      sourceUrl,
      title,
      company,
      locationRaw,
      salaryText: salaryMatch?.[0],
      description: cardText,
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export const glintsAdapter: JobSourceAdapter = {
  id: 'glints',
  kind: 'browser',
  async search(query, ctx) {
    try {
      const url = new URL('https://glints.com/id/opportunities/jobs/explore');
      if (query.query.trim()) url.searchParams.set('keyword', query.query.trim());
      url.searchParams.set('country', 'ID');
      url.searchParams.set('locationName', query.location?.trim() || 'All Cities/Provinces');

      const { html, title } = await fetchRenderedHtml(
        url.toString(),
        ctx.settings,
        ctx.signal,
        'a[href*="/opportunities/jobs/"]'
      );
      const challenge = detectChallengePage(html, title);
      if (challenge) return { source: 'glints', status: 'blocked', jobs: [], message: challenge };

      const jobs = parseGlintsHtml(html).slice(0, query.maxResults ?? 30);
      return { source: 'glints', status: 'ok', jobs };
    } catch (err) {
      return { source: 'glints', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

Create `src/server/scrapers/jobstreet.ts`:
```ts
import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, fetchRenderedHtml } from './browser.js';
import type { JobSourceAdapter } from './types.js';

export function parseJobStreetHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('article[data-automation="normalJob"], article[data-testid="job-card"]').each((_, el) => {
    const titleEl = $(el).find('a[data-automation="jobTitle"], a[href*="/job/"]').first();
    const href = titleEl.attr('href');
    const title = titleEl.text().trim();
    if (!href || !title) return;

    const sourceUrl = href.startsWith('http') ? href : `https://id.jobstreet.com${href}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const company = $(el).find('[data-automation="jobCompany"]').first().text().trim() || 'Unknown';
    const locationRaw = $(el).find('[data-automation="jobLocation"]').first().text().trim() || 'Indonesia';
    const salaryText = $(el).find('[data-automation="jobSalary"]').first().text().trim() || undefined;
    const desc =
      $(el).find('[data-automation="jobShortDescription"]').first().text().trim() ||
      $(el).text().replace(/\s+/g, ' ').trim();

    jobs.push({
      source: 'jobstreet',
      sourceUrl,
      title,
      company,
      locationRaw,
      salaryText,
      description: desc,
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export const jobstreetAdapter: JobSourceAdapter = {
  id: 'jobstreet',
  kind: 'browser',
  async search(query, ctx) {
    try {
      const slug = query.query.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'jobs';
      const url = `https://id.jobstreet.com/id/${encodeURIComponent(slug)}-jobs`;
      const { html, title } = await fetchRenderedHtml(
        url,
        ctx.settings,
        ctx.signal,
        'article[data-automation="normalJob"]'
      );
      const challenge = detectChallengePage(html, title);
      if (challenge) return { source: 'jobstreet', status: 'blocked', jobs: [], message: challenge };

      const jobs = parseJobStreetHtml(html).slice(0, query.maxResults ?? 30);
      return { source: 'jobstreet', status: 'ok', jobs };
    } catch (err) {
      return { source: 'jobstreet', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

Create `src/server/scrapers/kalibrr.ts`:
```ts
import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, fetchRenderedHtml } from './browser.js';
import type { JobSourceAdapter } from './types.js';

export function parseKalibrrHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('[itemtype*="JobPosting"], div:has(> a[href*="/jobs/"])').each((_, el) => {
    const linkEl = $(el).find('a[itemprop="title"], a[href*="/jobs/"]').first();
    const href = linkEl.attr('href');
    const title = linkEl.text().trim();
    if (!href || !title) return;

    const sourceUrl = href.startsWith('http') ? href : `https://www.kalibrr.com${href}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const company =
      $(el).find('[itemprop="hiringOrganization"], a[href*="/c/"]').first().text().trim() || 'Unknown';
    const locationRaw = $(el).find('[itemprop="jobLocation"]').first().text().trim() || 'Indonesia';
    const desc = $(el).text().replace(/\s+/g, ' ').trim();

    jobs.push({
      source: 'kalibrr',
      sourceUrl,
      title,
      company,
      locationRaw,
      description: desc,
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export const kalibrrAdapter: JobSourceAdapter = {
  id: 'kalibrr',
  kind: 'browser',
  async search(query, ctx) {
    try {
      const url = new URL('https://www.kalibrr.com/id-ID/home/co/Indonesia');
      if (query.query.trim()) url.searchParams.set('text', query.query.trim());

      const { html, title } = await fetchRenderedHtml(
        url.toString(),
        ctx.settings,
        ctx.signal,
        'a[href*="/jobs/"]'
      );
      const challenge = detectChallengePage(html, title);
      if (challenge) return { source: 'kalibrr', status: 'blocked', jobs: [], message: challenge };

      const jobs = parseKalibrrHtml(html).slice(0, query.maxResults ?? 30);
      return { source: 'kalibrr', status: 'ok', jobs };
    } catch (err) {
      return { source: 'kalibrr', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

Create `src/server/scrapers/dealls.ts`:
```ts
import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, fetchRenderedHtml } from './browser.js';
import type { JobSourceAdapter } from './types.js';

export function parseDeallsHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('a[href*="/loker/"]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    const sourceUrl = href.startsWith('http') ? href : `https://dealls.com${href}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const title = $(el).find('h2, h3').first().text().trim();
    if (!title) return;

    const spans = $(el)
      .find('span, p')
      .map((__, s) => $(s).text().trim())
      .get()
      .filter(Boolean);

    const company = spans[0] || 'Unknown';
    const locationRaw =
      spans.find((s) => /jakarta|bandung|surabaya|yogya|bali|remote|wfh|hybrid|onsite|indonesia/i.test(s)) ||
      'Indonesia';
    const salaryText = spans.find((s) => /(?:rp|idr)/i.test(s));

    jobs.push({
      source: 'dealls',
      sourceUrl,
      title,
      company,
      locationRaw,
      salaryText,
      description: $(el).text().replace(/\s+/g, ' ').trim(),
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export const deallsAdapter: JobSourceAdapter = {
  id: 'dealls',
  kind: 'browser',
  async search(query, ctx) {
    try {
      const url = new URL('https://dealls.com/');
      if (query.query.trim()) url.searchParams.set('searchJob', query.query.trim());

      const { html, title } = await fetchRenderedHtml(
        url.toString(),
        ctx.settings,
        ctx.signal,
        'a[href*="/loker/"]'
      );
      const challenge = detectChallengePage(html, title);
      if (challenge) return { source: 'dealls', status: 'blocked', jobs: [], message: challenge };

      const jobs = parseDeallsHtml(html).slice(0, query.maxResults ?? 30);
      return { source: 'dealls', status: 'ok', jobs };
    } catch (err) {
      return { source: 'dealls', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
```

Create `src/server/scrapers/index.ts`:
```ts
import type { SourceId } from '../../shared/types.js';
import type { JobSourceAdapter } from './types.js';
import { glintsAdapter } from './glints.js';
import { jobstreetAdapter } from './jobstreet.js';
import { kalibrrAdapter } from './kalibrr.js';
import { deallsAdapter } from './dealls.js';
import { remotiveAdapter } from './remotive.js';
import { remoteokAdapter } from './remoteok.js';
import { jobicyAdapter } from './jobicy.js';
import { wwrAdapter } from './wwr.js';

export const ADAPTER_REGISTRY: Record<SourceId, JobSourceAdapter> = {
  glints: glintsAdapter,
  jobstreet: jobstreetAdapter,
  kalibrr: kalibrrAdapter,
  dealls: deallsAdapter,
  remotive: remotiveAdapter,
  remoteok: remoteokAdapter,
  jobicy: jobicyAdapter,
  wwr: wwrAdapter,
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/id-adapters.test.ts`
Expected: PASS (5 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/server/scrapers/browser.ts src/server/scrapers/glints.ts src/server/scrapers/jobstreet.ts src/server/scrapers/kalibrr.ts src/server/scrapers/dealls.ts src/server/scrapers/index.ts tests/id-adapters.test.ts
git commit -m "feat: add local Chrome/Firefox launcher and Indonesian job board adapters"
```

---

### Task 8: Scrape Coordinator, Hono API Server & SSE Stream (TDD)

**Files:**
- Create: `src/server/services/scrape-coordinator.ts`
- Create: `src/server/app.ts`
- Create: `src/server/index.ts`
- Test: `tests/api.test.ts`

**Interfaces:**
- Consumes: `Repositories` (`src/server/db/repositories.ts`), `ADAPTER_REGISTRY` (`src/server/scrapers/index.ts`), `detectLocalBrowsers`, `extractResumeText`, `analyzeResumeText`, `rankJobsForResume`
- Produces:
  - `ScrapeCoordinator` (`startLiveSearch`, `startUpdateDb`, `cancelCurrent`, `getActiveRun`, `subscribe`)
  - `createApp(deps)` (Hono instance serving all `/api/*` endpoints + static `dist/web` fallback)
  - `src/server/index.ts` server entry point

- [ ] **Step 1: Write the failing test**

Create `tests/api.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../src/server/db/database.js';
import { createRepositories } from '../src/server/db/repositories.js';
import { ScrapeCoordinator } from '../src/server/services/scrape-coordinator.js';
import { createApp } from '../src/server/app.js';
import type { JobSourceAdapter } from '../src/server/scrapers/types.js';
import type { SourceId } from '../src/shared/types.js';

function makeStubRegistry(): Record<SourceId, JobSourceAdapter> {
  const stub = (id: SourceId): JobSourceAdapter => ({
    id,
    kind: 'api',
    async search(query) {
      if (id === 'remotive') {
        return {
          source: id,
          status: 'ok',
          jobs: [
            {
              source: 'remotive',
              sourceUrl: 'https://remotive.com/jobs/1',
              title: `${query.query || 'Frontend'} Engineer`,
              company: 'Acme Global',
              locationRaw: 'Worldwide',
              workModeHint: 'remote_worldwide',
              description: 'React, TypeScript, and Tailwind CSS role. '.repeat(12),
              tags: ['React', 'TypeScript'],
              postedAt: new Date().toISOString(),
            },
          ],
        };
      }
      return { source: id, status: 'ok', jobs: [] };
    },
  });

  return {
    glints: stub('glints'),
    jobstreet: stub('jobstreet'),
    kalibrr: stub('kalibrr'),
    dealls: stub('dealls'),
    remotive: stub('remotive'),
    remoteok: stub('remoteok'),
    jobicy: stub('jobicy'),
    wwr: stub('wwr'),
  };
}

describe('Hono API routes & ScrapeCoordinator', () => {
  it('runs a live scrape, queries jobs, matches a resume, saves and blocks companies', async () => {
    const db = createDatabase(':memory:');
    const repos = createRepositories(db);
    const coordinator = new ScrapeCoordinator(repos, makeStubRegistry());
    const app = createApp({ repos, coordinator });

    // Trigger live search and wait briefly for stubbed adapters to finish
    const scrapeRes = await app.request('/api/scrape/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Frontend', sources: ['remotive'] }),
    });
    expect(scrapeRes.status).toBe(202);

    // Wait for background run completion
    await new Promise((r) => setTimeout(r, 80));

    // Query jobs
    const jobsRes = await app.request('/api/jobs?workModes=remote_worldwide');
    expect(jobsRes.status).toBe(200);
    const { jobs } = (await jobsRes.json()) as { jobs: Array<{ id: string; title: string; company: string }> };
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toBe('Frontend Engineer');

    // Match against resume
    const matchRes = await app.request('/api/resume/match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawText: 'Frontend Engineer skilled in React and TypeScript',
        skills: ['React', 'TypeScript'],
        roles: ['Frontend Developer'],
        filters: {},
      }),
    });
    expect(matchRes.status).toBe(200);
    const matched = (await matchRes.json()) as { jobs: Array<{ matchScore?: number }> };
    expect(matched.jobs[0]?.matchScore).toBeGreaterThan(50);

    // Save job
    const saveRes = await app.request(`/api/saved/${jobs[0]!.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'saved', notes: 'Looks legit' }),
    });
    expect(saveRes.status).toBe(200);

    // Block company hides it from /api/jobs
    await app.request('/api/blocked', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Acme Global', reason: 'Test' }),
    });
    const afterBlockRes = await app.request('/api/jobs');
    const afterBlock = (await afterBlockRes.json()) as { jobs: unknown[] };
    expect(afterBlock.jobs).toHaveLength(0);

    db.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/api.test.ts`
Expected: FAIL — cannot resolve `scrape-coordinator.js` and `app.js`.

- [ ] **Step 3: Implement `scrape-coordinator.ts`, `app.ts`, and `index.ts`**

Create `src/server/services/scrape-coordinator.ts`:
```ts
import type { Repositories } from '../db/repositories.js';
import type { JobSourceAdapter } from '../scrapers/types.js';
import type { ScrapeRun, SourceId, SourceRunSummary } from '../../shared/types.js';

type Listener = (run: ScrapeRun) => void;

export class ScrapeCoordinator {
  private activeRun: ScrapeRun | null = null;
  private abortController: AbortController | null = null;
  private listeners = new Set<Listener>();

  constructor(
    private readonly repos: Repositories,
    private readonly registry: Record<SourceId, JobSourceAdapter>
  ) {}

  getActiveRun(): ScrapeRun | null {
    return this.activeRun;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    if (this.activeRun) listener(this.activeRun);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(run: ScrapeRun): void {
    this.repos.updateScrapeRun(run);
    for (const listener of this.listeners) {
      listener(run);
    }
  }

  cancelCurrent(): boolean {
    if (!this.abortController || !this.activeRun) return false;
    this.abortController.abort();
    this.activeRun.status = 'cancelled';
    this.activeRun.finishedAt = new Date().toISOString();
    this.emit(this.activeRun);
    this.activeRun = null;
    this.abortController = null;
    return true;
  }

  startLiveSearch(input: { query: string; location?: string; sources?: SourceId[] }): ScrapeRun {
    if (this.activeRun) {
      throw new Error('A scrape run is already in progress. Cancel it or wait for it to finish.');
    }
    const settings = this.repos.getSettings();
    const sources = (input.sources && input.sources.length > 0 ? input.sources : settings.enabledSources).filter(
      (s) => Boolean(this.registry[s])
    );

    return this.launchRun('live_search', input.query.trim(), [input.query.trim()], sources, input.location);
  }

  startUpdateDb(sourcesOverride?: SourceId[]): ScrapeRun {
    if (this.activeRun) {
      throw new Error('A scrape run is already in progress. Cancel it or wait for it to finish.');
    }
    const settings = this.repos.getSettings();
    const sources = (sourcesOverride && sourcesOverride.length > 0 ? sourcesOverride : settings.enabledSources).filter(
      (s) => Boolean(this.registry[s])
    );
    const keywords = settings.watchlistKeywords.length > 0 ? settings.watchlistKeywords : ['software engineer'];
    return this.launchRun('update_db', keywords.join(', '), keywords, sources);
  }

  private launchRun(
    triggerType: 'update_db' | 'live_search',
    queryLabel: string,
    queries: string[],
    sources: SourceId[],
    location?: string
  ): ScrapeRun {
    const initialSources: SourceRunSummary[] = sources.map((source) => ({
      source,
      status: 'pending',
      found: 0,
      inserted: 0,
    }));

    const run = this.repos.createScrapeRun({
      triggerType,
      query: queryLabel,
      sources: initialSources,
    });

    this.activeRun = run;
    const ac = new AbortController();
    this.abortController = ac;

    void this.executeRun(run, queries, location, ac.signal);
    return run;
  }

  private async executeRun(
    run: ScrapeRun,
    queries: string[],
    location: string | undefined,
    signal: AbortSignal
  ): Promise<void> {
    const settings = this.repos.getSettings();
    const apiSources = run.sources.filter((s) => this.registry[s.source].kind === 'api');
    const browserSources = run.sources.filter((s) => this.registry[s.source].kind === 'browser');

    const runOneSource = async (summary: SourceRunSummary) => {
      if (signal.aborted) return;
      summary.status = 'running';
      this.emit(run);

      const adapter = this.registry[summary.source];
      let totalFound = 0;
      let totalInserted = 0;
      let finalStatus: SourceRunSummary['status'] = 'ok';
      let lastMessage: string | undefined;

      for (const q of queries) {
        if (signal.aborted) return;
        const result = await adapter.search({ query: q, location, maxResults: 30 }, { settings, signal });
        if (result.status === 'blocked') {
          finalStatus = 'blocked';
          lastMessage = result.message;
          break;
        }
        if (result.status === 'error') {
          finalStatus = 'error';
          lastMessage = result.message;
          continue;
        }
        const upserted = this.repos.upsertJobs(result.jobs);
        totalFound += upserted.found;
        totalInserted += upserted.inserted;
      }

      summary.status = finalStatus;
      summary.found = totalFound;
      summary.inserted = totalInserted;
      summary.message = lastMessage;
      run.jobsFound = run.sources.reduce((acc, s) => acc + s.found, 0);
      run.jobsNew = run.sources.reduce((acc, s) => acc + s.inserted, 0);
      this.emit(run);
    };

    try {
      // Run fast API adapters in parallel alongside browser adapters capped at concurrency 2
      const apiPromise = Promise.all(apiSources.map(runOneSource));
      const browserPromise = (async () => {
        const queue = [...browserSources];
        const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
          while (queue.length > 0 && !signal.aborted) {
            const next = queue.shift();
            if (next) await runOneSource(next);
          }
        });
        await Promise.all(workers);
      })();

      await Promise.all([apiPromise, browserPromise]);

      if (!signal.aborted) {
        run.status = 'completed';
        run.finishedAt = new Date().toISOString();
        this.emit(run);
      }
    } catch {
      if (!signal.aborted) {
        run.status = 'failed';
        run.finishedAt = new Date().toISOString();
        this.emit(run);
      }
    } finally {
      if (this.activeRun?.id === run.id) {
        this.activeRun = null;
        this.abortController = null;
      }
    }
  }
}
```

Create `src/server/app.ts`:
```ts
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { serveStatic } from '@hono/node-server/serve-static';
import type {
  AppSettings,
  JobSearchFilters,
  SavedStatus,
  SourceId,
  WorkMode,
} from '../shared/types.js';
import type { Repositories } from './db/repositories.js';
import type { ScrapeCoordinator } from './services/scrape-coordinator.js';
import { detectLocalBrowsers } from './scrapers/browser.js';
import { extractResumeText } from './services/resume-parser.js';
import { analyzeResumeText, rankJobsForResume } from './services/resume-matcher.js';

function parseCsv<T extends string>(val: string | undefined): T[] | undefined {
  if (!val) return undefined;
  const list = val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean) as T[];
  return list.length > 0 ? list : undefined;
}

export function createApp(deps: { repos: Repositories; coordinator: ScrapeCoordinator }) {
  const { repos, coordinator } = deps;
  const app = new Hono();

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.get('/api/jobs', (c) => {
    const q = c.req.query('q');
    const filters: JobSearchFilters = {
      q,
      workModes: parseCsv<WorkMode>(c.req.query('workModes')),
      country: c.req.query('country') || undefined,
      city: c.req.query('city') || undefined,
      minLegitScore: c.req.query('minLegitScore') ? Number(c.req.query('minLegitScore')) : undefined,
      hideFlagged: c.req.query('hideFlagged') === 'true',
      hideStale: c.req.query('hideStale') === 'true',
      sources: parseCsv<SourceId>(c.req.query('sources')),
      postedWithinDays: c.req.query('postedWithinDays') ? Number(c.req.query('postedWithinDays')) : undefined,
      includeBlocked: c.req.query('includeBlocked') === 'true',
    };
    return c.json({ jobs: repos.queryJobs(filters) });
  });

  app.get('/api/jobs/:id', (c) => {
    const job = repos.getJobById(c.req.param('id'));
    if (!job) return c.json({ error: 'Job not found' }, 404);
    return c.json({ job });
  });

  app.post('/api/resume/analyze', async (c) => {
    try {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return c.json({ error: 'Missing resume file' }, 400);
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const text = await extractResumeText(buffer, file.name);
      if (!text) return c.json({ error: 'Could not extract readable text from resume' }, 400);
      const analysis = analyzeResumeText(text, file.name);
      return c.json({ analysis });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post('/api/resume/match', async (c) => {
    const body = (await c.req.json()) as {
      rawText: string;
      skills: string[];
      roles: string[];
      filters?: JobSearchFilters;
    };
    const candidates = repos.queryJobs({ ...(body.filters ?? {}), limit: 500 });
    const ranked = rankJobsForResume(candidates, {
      rawText: body.rawText || '',
      skills: body.skills || [],
      roles: body.roles || [],
    });
    return c.json({ jobs: ranked });
  });

  app.post('/api/scrape/live', async (c) => {
    try {
      const body = (await c.req.json()) as { query?: string; location?: string; sources?: SourceId[] };
      const run = coordinator.startLiveSearch({
        query: body.query || '',
        location: body.location,
        sources: body.sources,
      });
      return c.json({ run }, 202);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 409);
    }
  });

  app.post('/api/scrape/update-db', async (c) => {
    try {
      const body = (await c.req.json().catch(() => ({}))) as { sources?: SourceId[] };
      const run = coordinator.startUpdateDb(body.sources);
      return c.json({ run }, 202);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 409);
    }
  });

  app.post('/api/scrape/cancel', (c) => {
    return c.json({ cancelled: coordinator.cancelCurrent() });
  });

  app.get('/api/scrape/runs', (c) => {
    return c.json({ activeRun: coordinator.getActiveRun(), runs: repos.listScrapeRuns(15) });
  });

  app.get('/api/scrape/stream', (c) => {
    return streamSSE(c, async (stream) => {
      const unsubscribe = coordinator.subscribe((run) => {
        void stream.writeSSE({ event: 'scrape', data: JSON.stringify(run) });
      });
      const heartbeat = setInterval(() => {
        void stream.writeSSE({ event: 'ping', data: 'ok' });
      }, 15_000);

      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          clearInterval(heartbeat);
          unsubscribe();
          resolve();
        });
      });
    });
  });

  app.get('/api/saved', (c) => c.json({ jobs: repos.listSavedJobs() }));

  app.put('/api/saved/:jobId', async (c) => {
    const body = (await c.req.json()) as { status: SavedStatus; notes?: string };
    repos.saveJob(c.req.param('jobId'), body.status, body.notes ?? '');
    return c.json({ ok: true });
  });

  app.delete('/api/saved/:jobId', (c) => {
    repos.unsaveJob(c.req.param('jobId'));
    return c.json({ ok: true });
  });

  app.get('/api/blocked', (c) => c.json({ companies: repos.listBlockedCompanies() }));

  app.post('/api/blocked', async (c) => {
    const body = (await c.req.json()) as { displayName: string; reason?: string };
    if (!body.displayName?.trim()) return c.json({ error: 'displayName is required' }, 400);
    const company = repos.blockCompany(body.displayName, body.reason ?? '');
    return c.json({ company }, 201);
  });

  app.delete('/api/blocked/:companyNormalized', (c) => {
    repos.unblockCompany(decodeURIComponent(c.req.param('companyNormalized')));
    return c.json({ ok: true });
  });

  app.get('/api/settings', (c) => {
    return c.json({
      settings: repos.getSettings(),
      detectedBrowsers: detectLocalBrowsers(),
    });
  });

  app.put('/api/settings', async (c) => {
    const patch = (await c.req.json()) as Partial<AppSettings>;
    return c.json({ settings: repos.updateSettings(patch) });
  });

  // Production static frontend serving when dist/web exists
  const webDist = path.resolve(process.cwd(), 'dist/web');
  if (fs.existsSync(webDist)) {
    app.use('/*', serveStatic({ root: './dist/web' }));
    app.get('*', (c) => c.html(fs.readFileSync(path.join(webDist, 'index.html'), 'utf8')));
  }

  return app;
}
```

Create `src/server/index.ts`:
```ts
import { serve } from '@hono/node-server';
import { createDatabase } from './db/database.js';
import { createRepositories } from './db/repositories.js';
import { ADAPTER_REGISTRY } from './scrapers/index.js';
import { ScrapeCoordinator } from './services/scrape-coordinator.js';
import { createApp } from './app.js';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const DB_PATH = process.env.DB_PATH || 'data/jobs.db';

const db = createDatabase(DB_PATH);
const repos = createRepositories(db);
const coordinator = new ScrapeCoordinator(repos, ADAPTER_REGISTRY);
const app = createApp({ repos, coordinator });

serve({ fetch: app.fetch, hostname: HOST, port: PORT }, () => {
  console.log(`Job Radar server listening on http://${HOST}:${PORT}`);
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/api.test.ts`
Expected: PASS (1 test passing).

- [ ] **Step 5: Commit**

```bash
git add src/server/services/scrape-coordinator.ts src/server/app.ts src/server/index.ts tests/api.test.ts
git commit -m "feat: add ScrapeCoordinator, Hono REST/SSE API server, and entrypoint"
```

---

### Task 9: Frontend API Client, Filters Rail, Job Cards, Detail Drawer, Resume Drop & Scrape Strip

**Files:**
- Create: `src/web/shared/api.ts`
- Create: `src/web/shared/format.ts`
- Create: `src/web/features/jobs/FilterRail.tsx`
- Create: `src/web/features/jobs/JobCard.tsx`
- Create: `src/web/features/jobs/JobDetailDrawer.tsx`
- Create: `src/web/features/resume/ResumeDropBar.tsx`
- Create: `src/web/features/scrape/ScrapeProgressStrip.tsx`

**Interfaces:**
- Consumes: `src/shared/types.ts`, CSS variables from `src/web/styles/tokens.css`
- Produces: typed API client `api` (`src/web/shared/api.ts`) and core dashboard components. Note: no feature imports from a sibling feature.

- [ ] **Step 1: Create `src/web/shared/api.ts` and `src/web/shared/format.ts`**

Create `src/web/shared/api.ts`:
```ts
import type {
  AppSettings,
  BlockedCompany,
  JobRecord,
  JobSearchFilters,
  ResumeAnalysis,
  SavedStatus,
  ScrapeRun,
  SourceId,
} from '../../shared/types.js';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  async listJobs(filters: JobSearchFilters): Promise<JobRecord[]> {
    const params = new URLSearchParams();
    if (filters.q) params.set('q', filters.q);
    if (filters.workModes?.length) params.set('workModes', filters.workModes.join(','));
    if (filters.country) params.set('country', filters.country);
    if (filters.city) params.set('city', filters.city);
    if (typeof filters.minLegitScore === 'number') params.set('minLegitScore', String(filters.minLegitScore));
    if (filters.hideFlagged) params.set('hideFlagged', 'true');
    if (filters.hideStale) params.set('hideStale', 'true');
    if (filters.sources?.length) params.set('sources', filters.sources.join(','));
    if (filters.postedWithinDays) params.set('postedWithinDays', String(filters.postedWithinDays));
    const res = await requestJson<{ jobs: JobRecord[] }>(`/api/jobs?${params.toString()}`);
    return res.jobs;
  },

  async analyzeResume(file: File): Promise<ResumeAnalysis> {
    const fd = new FormData();
    fd.append('file', file);
    const res = await requestJson<{ analysis: ResumeAnalysis }>('/api/resume/analyze', {
      method: 'POST',
      body: fd,
    });
    return res.analysis;
  },

  async matchResume(payload: {
    rawText: string;
    skills: string[];
    roles: string[];
    filters: JobSearchFilters;
  }): Promise<JobRecord[]> {
    const res = await requestJson<{ jobs: JobRecord[] }>('/api/resume/match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.jobs;
  },

  async scrapeLive(payload: { query: string; location?: string; sources?: SourceId[] }): Promise<ScrapeRun> {
    const res = await requestJson<{ run: ScrapeRun }>('/api/scrape/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.run;
  },

  async updateDb(): Promise<ScrapeRun> {
    const res = await requestJson<{ run: ScrapeRun }>('/api/scrape/update-db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    return res.run;
  },

  async cancelScrape(): Promise<void> {
    await requestJson('/api/scrape/cancel', { method: 'POST' });
  },

  async listSaved(): Promise<JobRecord[]> {
    const res = await requestJson<{ jobs: JobRecord[] }>('/api/saved');
    return res.jobs;
  },

  async saveJob(jobId: string, status: SavedStatus, notes = ''): Promise<void> {
    await requestJson(`/api/saved/${jobId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, notes }),
    });
  },

  async unsaveJob(jobId: string): Promise<void> {
    await requestJson(`/api/saved/${jobId}`, { method: 'DELETE' });
  },

  async listBlocked(): Promise<BlockedCompany[]> {
    const res = await requestJson<{ companies: BlockedCompany[] }>('/api/blocked');
    return res.companies;
  },

  async blockCompany(displayName: string, reason = ''): Promise<void> {
    await requestJson('/api/blocked', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName, reason }),
    });
  },

  async unblockCompany(companyNormalized: string): Promise<void> {
    await requestJson(`/api/blocked/${encodeURIComponent(companyNormalized)}`, { method: 'DELETE' });
  },

  async getSettings(): Promise<{ settings: AppSettings; detectedBrowsers: { chrome: string | null; firefox: string | null } }> {
    return requestJson('/api/settings');
  },

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const res = await requestJson<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    return res.settings;
  },

  subscribeScrape(onUpdate: (run: ScrapeRun) => void): () => void {
    const es = new EventSource('/api/scrape/stream');
    es.addEventListener('scrape', (ev) => {
      try {
        onUpdate(JSON.parse((ev as MessageEvent).data) as ScrapeRun);
      } catch {
        // ignore malformed event
      }
    });
    return () => es.close();
  },
};
```

Create `src/web/shared/format.ts`:
```ts
import type { WorkMode } from '../../shared/types.js';

export const WORK_MODE_LABELS: Record<WorkMode, string> = {
  onsite: 'On-site',
  hybrid: 'Hybrid',
  remote_country: 'Remote (Country)',
  remote_worldwide: 'Remote Worldwide',
  unknown: 'Unspecified',
};

export function formatSalary(min: number | null, max: number | null, currency: string | null): string | null {
  if (!min && !max) return null;
  const cur = currency || 'USD';
  const fmt = (n: number) => {
    if (cur === 'IDR' && n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
    if (n >= 1000) return `${Math.round(n / 1000)}k`;
    return String(n);
  };
  if (min && max && min !== max) return `${cur} ${fmt(min)} - ${fmt(max)}`;
  return `${cur} ${fmt(min ?? max!)}`;
}

export function formatRelativeDate(iso: string | null): string {
  if (!iso) return 'Recent';
  const diffDays = Math.floor((Date.now() - Date.parse(iso)) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return '1d ago';
  return `${diffDays}d ago`;
}

export function getLegitBadgeStyle(score: number): { label: string; bg: string; text: string } {
  if (score >= 80) return { label: `Legit ${score}`, bg: 'var(--legit-high-bg)', text: 'var(--legit-high-text)' };
  if (score >= 60) return { label: `Legit ${score}`, bg: 'var(--legit-good-bg)', text: 'var(--legit-good-text)' };
  if (score >= 40) return { label: `Caution ${score}`, bg: 'var(--legit-caution-bg)', text: 'var(--legit-caution-text)' };
  return { label: `Risk ${score}`, bg: 'var(--legit-risk-bg)', text: 'var(--legit-risk-text)' };
}
```

- [ ] **Step 2: Create `FilterRail.tsx`, `JobCard.tsx`, `JobDetailDrawer.tsx`, `ResumeDropBar.tsx`, and `ScrapeProgressStrip.tsx`**

Create `src/web/features/jobs/FilterRail.tsx`:
```tsx
import { ALL_SOURCES, SOURCE_META, type JobSearchFilters, type SourceId, type WorkMode } from '../../../shared/types.js';
import { WORK_MODE_LABELS } from '../../shared/format.js';

const WORK_MODES: WorkMode[] = ['onsite', 'hybrid', 'remote_country', 'remote_worldwide'];

interface FilterRailProps {
  filters: JobSearchFilters;
  onChange: (next: JobSearchFilters) => void;
  onReset: () => void;
}

export function FilterRail({ filters, onChange, onReset }: FilterRailProps) {
  const toggleWorkMode = (mode: WorkMode) => {
    const current = filters.workModes ?? [];
    const next = current.includes(mode) ? current.filter((m) => m !== mode) : [...current, mode];
    onChange({ ...filters, workModes: next.length ? next : undefined });
  };

  const toggleSource = (src: SourceId) => {
    const current = filters.sources ?? [];
    const next = current.includes(src) ? current.filter((s) => s !== src) : [...current, src];
    onChange({ ...filters, sources: next.length ? next : undefined });
  };

  return (
    <aside
      className="w-64 shrink-0 border-r p-4 overflow-y-auto space-y-5 text-sm"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
    >
      <div className="flex items-center justify-between">
        <h2 className="font-semibold uppercase tracking-wide text-xs" style={{ color: 'var(--text-secondary)' }}>
          Filters
        </h2>
        <button
          type="button"
          onClick={onReset}
          className="text-xs underline cursor-pointer"
          style={{ color: 'var(--accent-text)' }}
        >
          Reset
        </button>
      </div>

      <section className="space-y-1.5">
        <div className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>Work Mode</div>
        {WORK_MODES.map((mode) => (
          <label key={mode} className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={filters.workModes?.includes(mode) ?? false}
              onChange={() => toggleWorkMode(mode)}
            />
            <span>{WORK_MODE_LABELS[mode]}</span>
          </label>
        ))}
      </section>

      <section className="space-y-2">
        <div className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>Location</div>
        <select
          value={filters.country ?? ''}
          onChange={(e) => onChange({ ...filters, country: e.target.value || undefined })}
          className="w-full rounded border px-2 py-1.5 text-sm"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
        >
          <option value="">Any Country</option>
          <option value="Indonesia">Indonesia</option>
          <option value="Worldwide">Worldwide</option>
          <option value="Singapore">Singapore</option>
          <option value="Malaysia">Malaysia</option>
          <option value="United States">United States</option>
          <option value="Australia">Australia</option>
          <option value="Europe">Europe</option>
        </select>
        <input
          type="text"
          placeholder="City (e.g. Jakarta, Bandung, Bali)"
          value={filters.city ?? ''}
          onChange={(e) => onChange({ ...filters, city: e.target.value || undefined })}
          className="w-full rounded border px-2 py-1.5 text-sm"
          style={{ borderColor: 'var(--border-default)' }}
        />
      </section>

      <section className="space-y-1.5">
        <div className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>Legit Score</div>
        {[
          { label: 'All scores', value: undefined },
          { label: '60+ Likely Legit', value: 60 },
          { label: '80+ High Confidence', value: 80 },
        ].map((opt) => (
          <label key={opt.label} className="flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="minLegitScore"
              checked={filters.minLegitScore === opt.value}
              onChange={() => onChange({ ...filters, minLegitScore: opt.value })}
            />
            <span>{opt.label}</span>
          </label>
        ))}
        <label className="flex items-center gap-2 pt-1 cursor-pointer">
          <input
            type="checkbox"
            checked={filters.hideFlagged ?? true}
            onChange={(e) => onChange({ ...filters, hideFlagged: e.target.checked })}
          />
          <span>Hide Flagged (&lt; 40)</span>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={filters.hideStale ?? true}
            onChange={(e) => onChange({ ...filters, hideStale: e.target.checked })}
          />
          <span>Hide Stale (&gt; 30d)</span>
        </label>
      </section>

      <section className="space-y-1.5">
        <div className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>Posted Within</div>
        <select
          value={filters.postedWithinDays ?? ''}
          onChange={(e) =>
            onChange({ ...filters, postedWithinDays: e.target.value ? Number(e.target.value) : undefined })
          }
          className="w-full rounded border px-2 py-1.5 text-sm"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
        >
          <option value="">Any time</option>
          <option value="1">Last 24 hours</option>
          <option value="7">Last 7 days</option>
          <option value="14">Last 14 days</option>
          <option value="30">Last 30 days</option>
        </select>
      </section>

      <section className="space-y-1.5">
        <div className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>Sources</div>
        {ALL_SOURCES.map((src) => (
          <label key={src} className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={filters.sources?.includes(src) ?? false}
                onChange={() => toggleSource(src)}
              />
              <span>{SOURCE_META[src].label}</span>
            </span>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {SOURCE_META[src].region === 'Indonesia' ? 'ID' : 'Global'}
            </span>
          </label>
        ))}
      </section>
    </aside>
  );
}
```

Create `src/web/features/jobs/JobCard.tsx`:
```tsx
import { SOURCE_META, type JobRecord } from '../../../shared/types.js';
import { formatRelativeDate, formatSalary, getLegitBadgeStyle, WORK_MODE_LABELS } from '../../shared/format.js';

interface JobCardProps {
  job: JobRecord;
  selected: boolean;
  onSelect: () => void;
}

export function JobCard({ job, selected, onSelect }: JobCardProps) {
  const legit = getLegitBadgeStyle(job.legitScore);
  const salary = formatSalary(job.salaryMin, job.salaryMax, job.salaryCurrency);
  const locationLabel = [job.city, job.country].filter(Boolean).join(', ') || job.locationRaw || 'Unknown';

  return (
    <button
      type="button"
      onClick={onSelect}
      className="w-full text-left p-4 border-b transition-colors cursor-pointer"
      style={{
        borderColor: 'var(--border-default)',
        backgroundColor: selected ? 'var(--bg-subtle)' : 'var(--bg-surface)',
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
        {typeof job.matchScore === 'number' && (
          <span
            className="text-xs font-semibold px-2 py-0.5 rounded-full"
            style={{ backgroundColor: 'var(--match-bg)', color: 'var(--match-text)' }}
          >
            {job.matchScore}% Match
          </span>
        )}
        <span
          className="text-xs font-semibold px-2 py-0.5 rounded-full"
          style={{ backgroundColor: legit.bg, color: legit.text }}
        >
          {legit.label}
        </span>
        <span
          className="text-xs px-2 py-0.5 rounded-full"
          style={{ backgroundColor: 'var(--mode-hybrid-bg)', color: 'var(--mode-hybrid-text)' }}
        >
          {WORK_MODE_LABELS[job.workMode]}
        </span>
        {job.savedStatus && (
          <span
            className="text-xs px-2 py-0.5 rounded-full capitalize"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            {job.savedStatus}
          </span>
        )}
      </div>

      <h3 className="font-semibold text-base leading-snug">{job.title}</h3>
      <div className="text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
        {job.company} · {locationLabel}
      </div>

      <div className="flex items-center justify-between text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
        <span>
          {SOURCE_META[job.source].label} · {formatRelativeDate(job.postedAt ?? job.scrapedAt)}
        </span>
        {salary && <span className="font-medium" style={{ color: 'var(--text-primary)' }}>{salary}</span>}
      </div>

      {job.matchedSkills && job.matchedSkills.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {job.matchedSkills.slice(0, 5).map((skill) => (
            <span
              key={skill}
              className="text-[11px] px-1.5 py-0.5 rounded"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              {skill}
            </span>
          ))}
        </div>
      )}
    </button>
  );
}
```

Create `src/web/features/jobs/JobDetailDrawer.tsx`:
```tsx
import { useState, useEffect } from 'react';
import { ExternalLink, ShieldAlert, ShieldCheck, Ban, Bookmark } from 'lucide-react';
import { SOURCE_META, type JobRecord, type SavedStatus } from '../../../shared/types.js';
import { formatRelativeDate, formatSalary, getLegitBadgeStyle, WORK_MODE_LABELS } from '../../shared/format.js';

interface JobDetailDrawerProps {
  job: JobRecord | null;
  onSaveStatus: (jobId: string, status: SavedStatus | null, notes: string) => Promise<void>;
  onBlockCompany: (displayName: string, reason: string) => Promise<void>;
}

export function JobDetailDrawer({ job, onSaveStatus, onBlockCompany }: JobDetailDrawerProps) {
  const [notes, setNotes] = useState('');

  useEffect(() => {
    setNotes(job?.savedNotes ?? '');
  }, [job?.id, job?.savedNotes]);

  if (!job) {
    return (
      <div
        className="flex-1 flex items-center justify-center p-8 text-sm"
        style={{ color: 'var(--text-muted)', backgroundColor: 'var(--bg-canvas)' }}
      >
        Select a vacancy from the list to inspect legitimacy signals, resume match, and full details.
      </div>
    );
  }

  const legit = getLegitBadgeStyle(job.legitScore);
  const salary = formatSalary(job.salaryMin, job.salaryMax, job.salaryCurrency);

  return (
    <div
      className="flex-1 overflow-y-auto p-6 space-y-5"
      style={{ backgroundColor: 'var(--bg-surface)' }}
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="text-xs font-semibold px-2.5 py-1 rounded-full"
            style={{ backgroundColor: legit.bg, color: legit.text }}
          >
            {legit.label} / 100
          </span>
          {typeof job.matchScore === 'number' && (
            <span
              className="text-xs font-semibold px-2.5 py-1 rounded-full"
              style={{ backgroundColor: 'var(--match-bg)', color: 'var(--match-text)' }}
            >
              Resume Match: {job.matchScore}%
            </span>
          )}
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {SOURCE_META[job.source].label} · {formatRelativeDate(job.postedAt ?? job.scrapedAt)}
          </span>
        </div>

        <h2 className="text-xl font-bold">{job.title}</h2>
        <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          {job.company} · {WORK_MODE_LABELS[job.workMode]} · {[job.city, job.country].filter(Boolean).join(', ') || job.locationRaw}
        </div>
        {salary && <div className="text-sm font-semibold">{salary}</div>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <a
          href={job.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-sm font-medium"
          style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--text-inverse)' }}
        >
          Open Original Listing <ExternalLink size={15} />
        </a>

        <div className="inline-flex items-center gap-1.5">
          <Bookmark size={15} style={{ color: 'var(--text-secondary)' }} />
          <select
            value={job.savedStatus ?? ''}
            onChange={(e) => {
              const v = e.target.value as SavedStatus | '';
              void onSaveStatus(job.id, v || null, notes);
            }}
            className="rounded border px-2 py-1.5 text-sm"
            style={{ borderColor: 'var(--border-default)' }}
          >
            <option value="">Not saved</option>
            <option value="saved">Saved</option>
            <option value="applied">Applied</option>
            <option value="interview">Interview</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => void onBlockCompany(job.company, 'Blocked from dashboard')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-sm cursor-pointer"
          style={{ borderColor: 'var(--border-default)', color: 'var(--legit-risk-text)' }}
        >
          <Ban size={14} /> Block Company
        </button>
      </div>

      {job.savedStatus && (
        <div className="space-y-1">
          <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Personal Notes
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Applied via Glints, waiting for HR reply"
              className="flex-1 rounded border px-2.5 py-1.5 text-sm"
              style={{ borderColor: 'var(--border-default)' }}
            />
            <button
              type="button"
              onClick={() => void onSaveStatus(job.id, job.savedStatus!, notes)}
              className="px-3 py-1.5 rounded border text-sm cursor-pointer"
              style={{ borderColor: 'var(--border-default)' }}
            >
              Save Note
            </button>
          </div>
        </div>
      )}

      <section className="rounded border p-3.5 space-y-2" style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-canvas)' }}>
        <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
          Legitimacy Breakdown
        </h3>
        <ul className="space-y-1 text-sm">
          {job.legitSignals.map((sig, i) => (
            <li key={`${sig.code}-${i}`} className="flex items-center gap-2">
              {sig.kind === 'positive' ? (
                <ShieldCheck size={15} style={{ color: 'var(--legit-high-text)' }} />
              ) : (
                <ShieldAlert size={15} style={{ color: sig.kind === 'red_flag' ? 'var(--legit-risk-text)' : 'var(--legit-caution-text)' }} />
              )}
              <span>{sig.label}</span>
              <span className="ml-auto text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
                {sig.impact > 0 ? `+${sig.impact}` : sig.impact}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {typeof job.matchScore === 'number' && (
        <section className="rounded border p-3.5 space-y-2" style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-canvas)' }}>
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
            Resume Match Details
          </h3>
          <div className="text-sm">
            <strong>Matched skills:</strong>{' '}
            {job.matchedSkills?.length ? job.matchedSkills.join(', ') : 'None detected directly'}
          </div>
          {job.missingSkills && job.missingSkills.length > 0 && (
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              <strong>Listed in job but not on resume:</strong> {job.missingSkills.join(', ')}
            </div>
          )}
        </section>
      )}

      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
          Description
        </h3>
        <p className="text-sm whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-primary)' }}>
          {job.description || 'No full description scraped. Open the original listing link above to view complete details.'}
        </p>
      </section>
    </div>
  );
}
```

Create `src/web/features/resume/ResumeDropBar.tsx`:
```tsx
import { useRef } from 'react';
import { FileUp, X, Sparkles } from 'lucide-react';
import type { ResumeAnalysis } from '../../../shared/types.js';

interface ResumeDropBarProps {
  analysis: ResumeAnalysis | null;
  activeRoles: string[];
  uploading: boolean;
  onUploadFile: (file: File) => Promise<void>;
  onToggleRole: (role: string) => void;
  onScrapeForRoles: () => void;
  onClear: () => void;
}

export function ResumeDropBar({
  analysis,
  activeRoles,
  uploading,
  onUploadFile,
  onToggleRole,
  onScrapeForRoles,
  onClear,
}: ResumeDropBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void onUploadFile(file);
  };

  if (!analysis) {
    return (
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFiles(e.dataTransfer.files);
        }}
        className="inline-flex items-center"
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.docx,.txt"
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded border text-sm font-medium cursor-pointer"
          style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
        >
          <FileUp size={15} />
          {uploading ? 'Parsing Resume...' : 'Drop Resume (PDF/DOCX)'}
        </button>
      </div>
    );
  }

  return (
    <div
      className="px-4 py-2.5 border-b flex flex-wrap items-center gap-2 text-sm"
      style={{ backgroundColor: 'var(--match-bg)', borderColor: 'var(--border-default)' }}
    >
      <span className="font-semibold inline-flex items-center gap-1" style={{ color: 'var(--match-text)' }}>
        <Sparkles size={15} /> Resume active: {analysis.filename}
      </span>

      <div className="flex flex-wrap items-center gap-1.5">
        {analysis.suggestedRoles.map((role) => {
          const active = activeRoles.includes(role);
          return (
            <button
              key={role}
              type="button"
              onClick={() => onToggleRole(role)}
              className="text-xs px-2.5 py-1 rounded-full border cursor-pointer"
              style={{
                backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-surface)',
                color: active ? 'var(--text-inverse)' : 'var(--text-primary)',
                borderColor: 'var(--border-default)',
              }}
            >
              {role}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onScrapeForRoles}
        className="ml-auto text-xs font-medium px-3 py-1.5 rounded cursor-pointer"
        style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--text-inverse)' }}
      >
        Scrape Live for Suggested Roles
      </button>

      <button
        type="button"
        onClick={onClear}
        title="Clear resume"
        className="p-1 rounded cursor-pointer"
        style={{ color: 'var(--text-secondary)' }}
      >
        <X size={16} />
      </button>
    </div>
  );
}
```

Create `src/web/features/scrape/ScrapeProgressStrip.tsx`:
```tsx
import { Loader2, XCircle } from 'lucide-react';
import { SOURCE_META, type ScrapeRun } from '../../../shared/types.js';

interface ScrapeProgressStripProps {
  run: ScrapeRun | null;
  onCancel: () => void;
}

export function ScrapeProgressStrip({ run, onCancel }: ScrapeProgressStripProps) {
  if (!run) return null;

  return (
    <div
      className="px-4 py-2 border-b text-xs flex flex-wrap items-center gap-2"
      style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-default)' }}
    >
      <span className="font-semibold inline-flex items-center gap-1.5">
        {run.status === 'running' && <Loader2 size={14} className="animate-spin" />}
        {run.triggerType === 'update_db' ? 'Updating DB' : `Live scrape: "${run.query}"`}
      </span>
      <span style={{ color: 'var(--text-secondary)' }}>
        ({run.jobsFound} found, +{run.jobsNew} new)
      </span>

      <div className="flex flex-wrap gap-1.5">
        {run.sources.map((s) => (
          <span
            key={s.source}
            title={s.message || ''}
            className="px-2 py-0.5 rounded border"
            style={{
              backgroundColor:
                s.status === 'blocked' || s.status === 'error'
                  ? 'var(--legit-caution-bg)'
                  : s.status === 'ok'
                    ? 'var(--legit-high-bg)'
                    : 'var(--bg-surface)',
              borderColor: 'var(--border-default)',
            }}
          >
            {SOURCE_META[s.source].label}:{' '}
            {s.status === 'ok' ? `+${s.inserted}` : s.status}
          </span>
        ))}
      </div>

      {run.status === 'running' && (
        <button
          type="button"
          onClick={onCancel}
          className="ml-auto inline-flex items-center gap-1 text-xs underline cursor-pointer"
          style={{ color: 'var(--legit-risk-text)' }}
        >
          <XCircle size={14} /> Cancel
        </button>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Run typecheck to verify all new components compile cleanly**

Run: `npm run typecheck`
Expected: PASS with exit code 0.

- [ ] **Step 4: Commit**

```bash
git add src/web/shared/ src/web/features/jobs/ src/web/features/resume/ src/web/features/scrape/
git commit -m "feat: add frontend API client, filters, job cards, detail drawer, resume drop, and scrape strip"
```

---

### Task 10: Saved/Blocklist Views, Settings Drawer, App Assembly, README & End-to-End Verification

**Files:**
- Create: `src/web/features/saved/SavedView.tsx`
- Create: `src/web/features/saved/BlockedCompaniesView.tsx`
- Create: `src/web/features/settings/SettingsDrawer.tsx`
- Create: `src/web/App.tsx`
- Create: `src/web/main.tsx`
- Create: `README.md`

**Interfaces:**
- Consumes: all feature components from Task 9, `api` from `src/web/shared/api.ts`, `src/shared/types.ts`
- Produces: complete runnable dashboard (`npm run dev`, `npm run build`, `npm start`) + `README.md`.

- [ ] **Step 1: Create `SavedView.tsx`, `BlockedCompaniesView.tsx`, and `SettingsDrawer.tsx`**

Create `src/web/features/saved/SavedView.tsx`:
```tsx
import { ExternalLink, Trash2 } from 'lucide-react';
import { SOURCE_META, type JobRecord, type SavedStatus } from '../../../shared/types.js';

interface SavedViewProps {
  jobs: JobRecord[];
  onChangeStatus: (jobId: string, status: SavedStatus, notes: string) => Promise<void>;
  onRemove: (jobId: string) => Promise<void>;
}

export function SavedView({ jobs, onChangeStatus, onRemove }: SavedViewProps) {
  if (jobs.length === 0) {
    return (
      <div className="p-8 text-sm" style={{ color: 'var(--text-muted)' }}>
        No saved vacancies yet. Bookmark any job from the All Jobs tab to track your applications here.
      </div>
    );
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-3 overflow-y-auto flex-1">
      {jobs.map((job) => (
        <div
          key={job.id}
          className="p-4 rounded border flex flex-wrap items-center gap-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
        >
          <div className="flex-1 min-w-60">
            <div className="font-semibold">{job.title}</div>
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              {job.company} · {SOURCE_META[job.source].label} · Legit {job.legitScore}
            </div>
            {job.savedNotes && (
              <div className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                Note: {job.savedNotes}
              </div>
            )}
          </div>

          <select
            value={job.savedStatus ?? 'saved'}
            onChange={(e) => void onChangeStatus(job.id, e.target.value as SavedStatus, job.savedNotes ?? '')}
            className="rounded border px-2 py-1.5 text-sm"
            style={{ borderColor: 'var(--border-default)' }}
          >
            <option value="saved">Saved</option>
            <option value="applied">Applied</option>
            <option value="interview">Interview</option>
            <option value="rejected">Rejected</option>
          </select>

          <a
            href={job.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sm underline"
            style={{ color: 'var(--accent-text)' }}
          >
            Open <ExternalLink size={14} />
          </a>

          <button
            type="button"
            onClick={() => void onRemove(job.id)}
            className="p-1.5 rounded cursor-pointer"
            style={{ color: 'var(--legit-risk-text)' }}
            title="Remove bookmark"
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}
```

Create `src/web/features/saved/BlockedCompaniesView.tsx`:
```tsx
import { useState } from 'react';
import type { BlockedCompany } from '../../../shared/types.js';

interface BlockedCompaniesViewProps {
  companies: BlockedCompany[];
  onBlock: (displayName: string, reason: string) => Promise<void>;
  onUnblock: (companyNormalized: string) => Promise<void>;
}

export function BlockedCompaniesView({ companies, onBlock, onUnblock }: BlockedCompaniesViewProps) {
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onBlock(name.trim(), reason.trim());
    setName('');
    setReason('');
  };

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-5 overflow-y-auto flex-1">
      <form onSubmit={(e) => void handleAdd(e)} className="flex flex-wrap gap-2">
        <input
          type="text"
          placeholder="Company name to block"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="flex-1 min-w-48 rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
        />
        <input
          type="text"
          placeholder="Reason (optional)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="flex-1 min-w-48 rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
        />
        <button
          type="submit"
          className="px-4 py-2 rounded text-sm font-medium cursor-pointer"
          style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--text-inverse)' }}
        >
          Block Company
        </button>
      </form>

      {companies.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          No blocked companies yet.
        </p>
      ) : (
        <div className="space-y-2">
          {companies.map((c) => (
            <div
              key={c.companyNormalized}
              className="p-3.5 rounded border flex items-center justify-between"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
            >
              <div>
                <div className="font-medium text-sm">{c.displayName}</div>
                {c.reason && (
                  <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {c.reason}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => void onUnblock(c.companyNormalized)}
                className="text-xs underline cursor-pointer"
                style={{ color: 'var(--accent-text)' }}
              >
                Unblock
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
```

Create `src/web/features/settings/SettingsDrawer.tsx`:
```tsx
import { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { ALL_SOURCES, SOURCE_META, type AppSettings, type SourceId } from '../../../shared/types.js';

interface SettingsDrawerProps {
  open: boolean;
  settings: AppSettings | null;
  detectedBrowsers: { chrome: string | null; firefox: string | null };
  onClose: () => void;
  onSave: (patch: Partial<AppSettings>) => Promise<void>;
}

export function SettingsDrawer({ open, settings, detectedBrowsers, onClose, onSave }: SettingsDrawerProps) {
  const [draft, setDraft] = useState<AppSettings | null>(settings);
  const [watchlistText, setWatchlistText] = useState('');

  useEffect(() => {
    if (settings) {
      setDraft(settings);
      setWatchlistText(settings.watchlistKeywords.join('\n'));
    }
  }, [settings, open]);

  if (!open || !draft) return null;

  const toggleSource = (src: SourceId) => {
    const enabled = draft.enabledSources.includes(src)
      ? draft.enabledSources.filter((s) => s !== src)
      : [...draft.enabledSources, src];
    setDraft({ ...draft, enabledSources: enabled });
  };

  const handleSave = async () => {
    const watchlistKeywords = watchlistText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    await onSave({ ...draft, watchlistKeywords });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30">
      <div
        className="w-full max-w-md h-full overflow-y-auto p-6 space-y-5 shadow-xl"
        style={{ backgroundColor: 'var(--bg-surface)' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Scraper & Browser Settings</h2>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer">
            <X size={18} />
          </button>
        </div>

        <section className="space-y-2 text-sm">
          <div className="font-semibold">Local Browser (for Indonesian job boards)</div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="browser"
              checked={draft.browser === 'chrome'}
              onChange={() => setDraft({ ...draft, browser: 'chrome' })}
            />
            <span>Chrome {detectedBrowsers.chrome ? '(Detected)' : '(Not detected)'}</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="browser"
              checked={draft.browser === 'firefox'}
              onChange={() => setDraft({ ...draft, browser: 'firefox' })}
            />
            <span>Firefox {detectedBrowsers.firefox ? '(Detected)' : '(Not detected)'}</span>
          </label>

          <input
            type="text"
            placeholder="Custom executable path (leave blank to auto-detect)"
            value={draft.browserExecutablePath}
            onChange={(e) => setDraft({ ...draft, browserExecutablePath: e.target.value })}
            className="w-full rounded border px-2.5 py-1.5 text-sm"
            style={{ borderColor: 'var(--border-default)' }}
          />

          <label className="flex items-center gap-2 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.headless}
              onChange={(e) => setDraft({ ...draft, headless: e.target.checked })}
            />
            <span>Run browser headless (uncheck to watch browser window)</span>
          </label>
        </section>

        <section className="space-y-1.5 text-sm">
          <div className="font-semibold">Enabled Job Sources</div>
          {ALL_SOURCES.map((src) => (
            <label key={src} className="flex items-center justify-between cursor-pointer">
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.enabledSources.includes(src)}
                  onChange={() => toggleSource(src)}
                />
                <span>{SOURCE_META[src].label}</span>
              </span>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {SOURCE_META[src].kind === 'api' ? 'Fast API/RSS' : 'Local Browser'}
              </span>
            </label>
          ))}
        </section>

        <section className="space-y-1.5 text-sm">
          <div className="font-semibold">Watchlist Keywords (for Update DB)</div>
          <textarea
            rows={5}
            value={watchlistText}
            onChange={(e) => setWatchlistText(e.target.value)}
            className="w-full rounded border p-2 text-sm"
            style={{ borderColor: 'var(--border-default)' }}
            placeholder="One keyword per line"
          />
        </section>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded border text-sm cursor-pointer"
            style={{ borderColor: 'var(--border-default)' }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            className="px-4 py-2 rounded text-sm font-medium cursor-pointer"
            style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--text-inverse)' }}
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Create `src/web/App.tsx` and `src/web/main.tsx`**

Create `src/web/App.tsx`:
```tsx
import { useEffect, useState, useCallback } from 'react';
import { RefreshCw, Search, Settings, Radar } from 'lucide-react';
import type {
  AppSettings,
  BlockedCompany,
  JobRecord,
  JobSearchFilters,
  ResumeAnalysis,
  SavedStatus,
  ScrapeRun,
} from '../shared/types.js';
import { api } from './shared/api.js';
import { FilterRail } from './features/jobs/FilterRail.js';
import { JobCard } from './features/jobs/JobCard.js';
import { JobDetailDrawer } from './features/jobs/JobDetailDrawer.js';
import { ResumeDropBar } from './features/resume/ResumeDropBar.js';
import { ScrapeProgressStrip } from './features/scrape/ScrapeProgressStrip.js';
import { SavedView } from './features/saved/SavedView.js';
import { BlockedCompaniesView } from './features/saved/BlockedCompaniesView.js';
import { SettingsDrawer } from './features/settings/SettingsDrawer.js';

const DEFAULT_FILTERS: JobSearchFilters = {
  hideFlagged: true,
  hideStale: true,
};

type ViewTab = 'all' | 'saved' | 'blocked';

export function App() {
  const [tab, setTab] = useState<ViewTab>('all');
  const [filters, setFilters] = useState<JobSearchFilters>(DEFAULT_FILTERS);
  const [queryInput, setQueryInput] = useState('');
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [savedJobs, setSavedJobs] = useState<JobRecord[]>([]);
  const [blockedCompanies, setBlockedCompanies] = useState<BlockedCompany[]>([]);
  const [resume, setResume] = useState<ResumeAnalysis | null>(null);
  const [activeRoles, setActiveRoles] = useState<string[]>([]);
  const [uploadingResume, setUploadingResume] = useState(false);
  const [scrapeRun, setScrapeRun] = useState<ScrapeRun | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [detectedBrowsers, setDetectedBrowsers] = useState<{ chrome: string | null; firefox: string | null }>({
    chrome: null,
    firefox: null,
  });
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    try {
      const nextFilters = { ...filters, q: queryInput.trim() || undefined };
      const list = resume
        ? await api.matchResume({
            rawText: resume.rawText,
            skills: resume.extractedSkills,
            roles: activeRoles,
            filters: nextFilters,
          })
        : await api.listJobs(nextFilters);
      setJobs(list);
      if (list.length > 0 && !list.some((j) => j.id === selectedId)) {
        setSelectedId(list[0]!.id);
      }
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  }, [filters, queryInput, resume, activeRoles, selectedId]);

  const loadAuxiliary = useCallback(async () => {
    const [saved, blocked, cfg] = await Promise.all([
      api.listSaved(),
      api.listBlocked(),
      api.getSettings(),
    ]);
    setSavedJobs(saved);
    setBlockedCompanies(blocked);
    setSettings(cfg.settings);
    setDetectedBrowsers(cfg.detectedBrowsers);
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    void loadAuxiliary();
    return api.subscribeScrape((run) => {
      setScrapeRun(run);
      if (run.status === 'completed') {
        void loadJobs();
      }
    });
  }, [loadAuxiliary, loadJobs]);

  const handleUploadResume = async (file: File) => {
    setUploadingResume(true);
    setErrorBanner(null);
    try {
      const analysis = await api.analyzeResume(file);
      setResume(analysis);
      setActiveRoles(analysis.suggestedRoles);
      setTab('all');
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setUploadingResume(false);
    }
  };

  const handleScrapeLive = async (overrideQuery?: string) => {
    setErrorBanner(null);
    try {
      const q = overrideQuery ?? (queryInput.trim() || activeRoles[0] || '');
      const run = await api.scrapeLive({ query: q, location: filters.city || filters.country });
      setScrapeRun(run);
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const handleUpdateDb = async () => {
    setErrorBanner(null);
    try {
      const run = await api.updateDb();
      setScrapeRun(run);
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const handleSaveStatus = async (jobId: string, status: SavedStatus | null, notes: string) => {
    if (!status) await api.unsaveJob(jobId);
    else await api.saveJob(jobId, status, notes);
    await Promise.all([loadJobs(), loadAuxiliary()]);
  };

  const handleBlockCompany = async (displayName: string, reason: string) => {
    await api.blockCompany(displayName, reason);
    await Promise.all([loadJobs(), loadAuxiliary()]);
  };

  const selectedJob = jobs.find((j) => j.id === selectedId) ?? null;

  return (
    <div className="h-screen flex flex-col overflow-hidden">
      <header
        className="px-4 py-3 border-b flex flex-wrap items-center gap-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
      >
        <div className="flex items-center gap-2 font-bold text-lg mr-2" style={{ color: 'var(--accent-primary)' }}>
          <Radar size={22} />
          <span>Job Radar</span>
        </div>

        <div className="flex-1 min-w-60 max-w-md relative">
          <Search size={16} className="absolute left-3 top-2.5" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            placeholder="Search role, skill, or company..."
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadJobs();
            }}
            className="w-full rounded border pl-9 pr-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-default)' }}
          />
        </div>

        {!resume && (
          <ResumeDropBar
            analysis={null}
            activeRoles={activeRoles}
            uploading={uploadingResume}
            onUploadFile={handleUploadResume}
            onToggleRole={() => {}}
            onScrapeForRoles={() => {}}
            onClear={() => {}}
          />
        )}

        <button
          type="button"
          onClick={() => void handleScrapeLive()}
          className="px-3.5 py-2 rounded text-sm font-medium cursor-pointer"
          style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--text-inverse)' }}
        >
          Scrape Live
        </button>

        <button
          type="button"
          onClick={() => void handleUpdateDb()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded border text-sm font-medium cursor-pointer"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
        >
          <RefreshCw size={14} /> Update DB
        </button>

        <nav className="ml-auto flex items-center gap-1 text-sm">
          {(
            [
              ['all', `All Jobs (${jobs.length})`],
              ['saved', `Saved (${savedJobs.length})`],
              ['blocked', `Blocked (${blockedCompanies.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className="px-3 py-1.5 rounded font-medium cursor-pointer"
              style={{
                backgroundColor: tab === id ? 'var(--accent-soft)' : 'transparent',
                color: tab === id ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="p-2 rounded cursor-pointer"
            title="Settings"
          >
            <Settings size={18} />
          </button>
        </nav>
      </header>

      {resume && (
        <ResumeDropBar
          analysis={resume}
          activeRoles={activeRoles}
          uploading={uploadingResume}
          onUploadFile={handleUploadResume}
          onToggleRole={(role) =>
            setActiveRoles((prev) => (prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]))
          }
          onScrapeForRoles={() => void handleScrapeLive(activeRoles[0] || resume.suggestedRoles[0] || '')}
          onClear={() => {
            setResume(null);
            setActiveRoles([]);
          }}
        />
      )}

      {errorBanner && (
        <div
          className="px-4 py-2 text-xs flex justify-between items-center"
          style={{ backgroundColor: 'var(--legit-risk-bg)', color: 'var(--legit-risk-text)' }}
        >
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      <ScrapeProgressStrip run={scrapeRun} onCancel={() => void api.cancelScrape()} />

      {tab === 'all' && (
        <main className="flex-1 flex min-h-0 overflow-hidden">
          <FilterRail filters={filters} onChange={setFilters} onReset={() => setFilters(DEFAULT_FILTERS)} />

          <section
            className="w-96 shrink-0 border-r overflow-y-auto"
            style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
          >
            {jobs.length === 0 ? (
              <div className="p-6 text-sm space-y-2" style={{ color: 'var(--text-muted)' }}>
                <p>No matching vacancies in the local database yet.</p>
                <p>Click <strong>Scrape Live</strong> or <strong>Update DB</strong> above to pull fresh listings.</p>
              </div>
            ) : (
              jobs.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  selected={job.id === selectedId}
                  onSelect={() => setSelectedId(job.id)}
                />
              ))
            )}
          </section>

          <JobDetailDrawer
            job={selectedJob}
            onSaveStatus={handleSaveStatus}
            onBlockCompany={handleBlockCompany}
          />
        </main>
      )}

      {tab === 'saved' && (
        <SavedView
          jobs={savedJobs}
          onChangeStatus={async (id, status, notes) => {
            await api.saveJob(id, status, notes);
            await Promise.all([loadJobs(), loadAuxiliary()]);
          }}
          onRemove={async (id) => {
            await api.unsaveJob(id);
            await Promise.all([loadJobs(), loadAuxiliary()]);
          }}
        />
      )}

      {tab === 'blocked' && (
        <BlockedCompaniesView
          companies={blockedCompanies}
          onBlock={handleBlockCompany}
          onUnblock={async (norm) => {
            await api.unblockCompany(norm);
            await Promise.all([loadJobs(), loadAuxiliary()]);
          }}
        />
      )}

      <SettingsDrawer
        open={settingsOpen}
        settings={settings}
        detectedBrowsers={detectedBrowsers}
        onClose={() => setSettingsOpen(false)}
        onSave={async (patch) => {
          const updated = await api.updateSettings(patch);
          setSettings(updated);
        }}
      />
    </div>
  );
}
```

Create `src/web/main.tsx`:
```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import { App } from './App.js';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

- [ ] **Step 3: Create `README.md`**

Create `README.md`:
```markdown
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

- **Phase 1 (Current):** Local-first dashboard, SQLite storage, 4 global remote API/RSS adapters (Remotive, RemoteOK, Jobicy, We Work Remotely), 4 Indonesian local-browser adapters (Glints, JobStreet, Kalibrr, Dealls), rule-based legitimacy scoring & red-flag detector, stateless drop-a-resume matching, bookmarks, and company blocklist.
- **Phase 2 (Planned):** LinkedIn public listings, Greenhouse/Lever company career pages, optional scheduled background refresh, and optional LLM gap analysis.
```

- [ ] **Step 4: Run full verification suite**

Run: `npm run typecheck && npm test && npm run build`
Expected:
- `tsc --noEmit` exits 0 with zero errors
- All Vitest suites pass (`smoke`, `normalize`, `legit-scorer`, `database`, `resume-matcher`, `remote-adapters`, `id-adapters`, `api`)
- `vite build` writes `dist/web/index.html` and assets with exit code 0

- [ ] **Step 5: Commit**

```bash
git add src/web/features/saved/ src/web/features/settings/ src/web/App.tsx src/web/main.tsx README.md
git commit -m "feat: complete Job Radar Phase 1 dashboard UI and README"
```

---

## Self-Review

- **Spec coverage:**
  - Single-repo TypeScript full-stack (Vite + React + Tailwind + Hono + `node:sqlite` + `playwright-core`) → Tasks 1, 4, 8, 9, 10.
  - 4 global remote API/RSS adapters + 4 Indonesian Playwright local-browser adapters (Chrome/Firefox, no CAPTCHA bypass) → Tasks 6, 7.
  - Deduplication, location/work-mode normalization, salary parsing → Task 2.
  - Rule-based Legit Score (0–100) with EN + ID red flags → Task 3.
  - Stateless drop-a-resume PDF/DOCX parsing + 55/30/15 skill/TF-IDF/role matching → Task 5.
  - Live Search & Update DB triggers with SSE progress stream → Tasks 8, 9.
  - Filters, Saved/Tracking, Company Blocklist, Browser Settings, Design Tokens, README → Tasks 1, 4, 8, 9, 10.
- **Placeholder scan:** Zero TBDs, TODOs, or incomplete code blocks. Every step includes runnable code and exact commands.
- **Type consistency:** All types (`SourceId`, `WorkMode`, `JobRecord`, `RawJob`, `AppSettings`, `ResumeAnalysis`, `ScrapeRun`, `JobSearchFilters`) defined once in `src/shared/types.ts` and matched verbatim across server repositories, services, routes, and React components.

---

## Execution Handoff

Plan complete and saved to `docs/plans/2026-11-30-phase-1-core-dashboard.md`. Two execution options:

1. **Subagent-Driven (recommended)** — Dispatch a fresh subagent per task, review between tasks, fast iteration (`superpowers:subagent-driven-development`).
2. **Inline Execution** — Execute tasks in this session using `superpowers:executing-plans` in batches with checkpoints.
