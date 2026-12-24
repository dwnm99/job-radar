import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
  computeDedupeKey,
  normalizeCompanyName,
  normalizeWorkModeAndLocation,
  parseSalaryRange,
} from '../../shared/normalize.js';
import {
  ALL_SOURCES,
  DEFAULT_LINKEDIN_REGIONS,
  DEFAULT_WATCHLIST,
  PHASE_1_SOURCES,
  SOURCE_META,
  type AppSettings,
  type BlockedCompany,
  type JobRecord,
  type JobSearchFilters,
  type LegitSignal,
  type LinkedInRegion,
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

function extractQueryTokens(rawQuery: string): string[] {
  return rawQuery
    .trim()
    .toLowerCase()
    .split(/[\s/,;|]+/)
    .map((t) => t.replace(/^[^a-z0-9]+|[^a-z0-9+#.]+$/g, ''))
    .filter((t) => /[a-z0-9]/.test(t));
}

function buildFtsQuery(tokens: string[], titleOnly: boolean): string | null {
  if (tokens.length === 0) return null;
  const escaped = tokens.map((t) => `"${t.replace(/"/g, '""')}"`);
  return titleOnly ? escaped.map((t) => `title:${t}`).join(' ') : escaped.join(' ');
}

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function createRepositories(db: DatabaseSync) {
  function upsertJobs(rawJobs: RawJob[]): { found: number; inserted: number } {
    if (rawJobs.length === 0) return { found: 0, inserted: 0 };

    const nowIso = new Date().toISOString();
    let inserted = 0;

    const findStmt = db.prepare(
      'SELECT id, description, posted_at, salary_min, salary_max FROM jobs WHERE dedupe_hash = ?'
    );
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
      SET last_seen_at = ?,
          source_url = ?,
          location_raw = ?,
          city = ?,
          country = ?,
          work_mode = ?,
          salary_min = COALESCE(?, salary_min),
          salary_max = COALESCE(?, salary_max),
          salary_currency = COALESCE(?, salary_currency),
          description = CASE WHEN length(trim(?)) > length(trim(description)) THEN ? ELSE description END,
          tags_json = CASE WHEN ? != '[]' THEN ? ELSE tags_json END,
          posted_at = COALESCE(?, posted_at),
          legit_score = ?,
          legit_signals_json = ?,
          is_stale = ?
      WHERE dedupe_hash = ?
    `);

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const raw of rawJobs) {
        if (!raw.title?.trim() || !raw.sourceUrl?.trim()) continue;
        const defaultCountry = SOURCE_META[raw.source].region === 'Indonesia' ? 'Indonesia' : null;
        const companyNormalized = normalizeCompanyName(raw.company || '') || 'unknown';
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

        const existing = findStmt.get(dedupeHash) as
          | {
              id: string;
              description: string;
              posted_at: string | null;
              salary_min: number | null;
              salary_max: number | null;
            }
          | undefined;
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
          postedAt: raw.postedAt ?? existing?.posted_at ?? null,
          salaryMin: parsedSalary.min ?? existing?.salary_min ?? null,
          salaryMax: parsedSalary.max ?? existing?.salary_max ?? null,
        });

        if (existing) {
          const desc = raw.description || '';
          const tagsJson = JSON.stringify(raw.tags || []);
          updateStmt.run(
            nowIso,
            raw.sourceUrl,
            (raw.locationRaw || '').trim(),
            city,
            country,
            workMode,
            parsedSalary.min,
            parsedSalary.max,
            parsedSalary.currency,
            desc,
            desc,
            tagsJson,
            tagsJson,
            raw.postedAt ?? null,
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
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Preserve original error if SQLite already aborted the transaction
      }
      throw err;
    }

    return { found: rawJobs.length, inserted };
  }

  function queryJobs(filters: JobSearchFilters = {}): JobRecord[] {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    const orderParams: SQLInputValue[] = [];

    if (!filters.includeBlocked) {
      where.push('NOT EXISTS (SELECT 1 FROM blocked_companies bc WHERE bc.company_normalized = j.company_normalized)');
    }

    const rawQ = filters.q?.trim() || '';
    const tokens = rawQ ? extractQueryTokens(rawQ) : [];
    const ftsQuery = buildFtsQuery(tokens, Boolean(filters.titleOnly));
    let joinFts = '';

    if (rawQ && !ftsQuery) {
      return [];
    }

    if (ftsQuery) {
      joinFts = 'JOIN jobs_fts ON jobs_fts.rowid = j.rowid';
      where.push('jobs_fts MATCH ?');
      params.push(ftsQuery);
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
      const staleCutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
      where.push('j.is_stale = 0 AND j.last_seen_at >= ?');
      params.push(staleCutoff);
    }

    if (filters.sources && filters.sources.length > 0) {
      const placeholders = filters.sources.map(() => '?').join(', ');
      where.push(`j.source IN (${placeholders})`);
      params.push(...filters.sources);
    }

    if (
      typeof filters.postedWithinDays === 'number' &&
      Number.isFinite(filters.postedWithinDays) &&
      filters.postedWithinDays > 0
    ) {
      const cutoffMs = Date.now() - Math.min(filters.postedWithinDays, 3650) * 86_400_000;
      if (Number.isFinite(cutoffMs)) {
        where.push('coalesce(j.posted_at, j.scraped_at) >= ?');
        params.push(new Date(cutoffMs).toISOString());
      }
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(filters.limit ?? 300, 1000);
    const sortMode = filters.sort ?? (ftsQuery ? 'relevance' : 'legit');

    let orderClause = 'j.legit_score DESC, coalesce(j.posted_at, j.scraped_at) DESC';
    if (sortMode === 'newest') {
      orderClause = 'coalesce(j.posted_at, j.scraped_at) DESC, j.legit_score DESC';
    } else if (sortMode === 'relevance' && ftsQuery) {
      const phraseLike = `%${escapeLike(rawQ.toLowerCase())}%`;
      const allTitleTokensCond = tokens.map(() => "lower(j.title) LIKE ? ESCAPE '\\'").join(' AND ');
      const anyTitleTokenCond = tokens.map(() => "lower(j.title) LIKE ? ESCAPE '\\'").join(' OR ');

      orderParams.push(phraseLike);
      for (const tok of tokens) orderParams.push(`%${escapeLike(tok)}%`);
      for (const tok of tokens) orderParams.push(`%${escapeLike(tok)}%`);

      orderClause = `
        CASE
          WHEN lower(j.title) LIKE ? ESCAPE '\\' THEN 0
          WHEN (${allTitleTokensCond}) THEN 1
          WHEN (${anyTitleTokenCond}) THEN 2
          ELSE 3
        END ASC,
        bm25(jobs_fts, 10.0, 4.0, 3.0, 1.0) ASC,
        j.legit_score DESC,
        coalesce(j.posted_at, j.scraped_at) DESC
      `;
    }

    const rows = db
      .prepare(
        `
        SELECT j.*, s.status AS saved_status, s.notes AS saved_notes
        FROM jobs j
        ${joinFts}
        LEFT JOIN saved_jobs s ON s.job_id = j.id
        ${whereClause}
        ORDER BY ${orderClause}
        LIMIT ?
      `
      )
      .all(...params, ...orderParams, limit) as unknown as JobRow[];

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
    if (!companyNormalized) {
      throw new Error('Company name cannot be empty after normalization');
    }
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
    const enabledSources = Array.isArray(patch.enabledSources)
      ? Array.from(new Set(patch.enabledSources.filter((s): s is SourceId => VALID_SOURCE_SET.has(s))))
      : current.enabledSources;
    const rawRegions = Array.isArray(patch.linkedinRegions)
      ? patch.linkedinRegions.filter((r): r is LinkedInRegion => VALID_LI_REGION_SET.has(r))
      : [];
    const linkedinRegions =
      rawRegions.length > 0 ? Array.from(new Set(rawRegions)) : current.linkedinRegions;
    const merged: AppSettings = {
      ...current,
      ...patch,
      enabledSources,
      liveSearchMaxPages: clampPages(patch.liveSearchMaxPages ?? current.liveSearchMaxPages, 2),
      updateDbMaxPages: clampPages(patch.updateDbMaxPages ?? current.updateDbMaxPages, 3),
      linkedinRegions,
      knownSources: [...ALL_SOURCES],
    };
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
          `SELECT source_url FROM jobs WHERE source_url IN (${placeholders}) AND length(trim(description)) >= 250 AND company_normalized != 'unknown'`
        )
        .all(...chunk) as Array<{ source_url: string }>;
      for (const row of rows) {
        enriched.add(row.source_url);
      }
    }
    return enriched;
  }

  function clearUnsavedJobs(): number {
    const res = db.prepare('DELETE FROM jobs WHERE id NOT IN (SELECT job_id FROM saved_jobs)').run();
    return Number(res.changes ?? 0);
  }

  return {
    upsertJobs,
    queryJobs,
    getJobById,
    getEnrichedUrls,
    clearUnsavedJobs,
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
