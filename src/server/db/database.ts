import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ALL_SOURCES, DEFAULT_LINKEDIN_REGIONS, DEFAULT_WATCHLIST, type AppSettings } from '../../shared/types.js';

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
    CREATE INDEX IF NOT EXISTS idx_jobs_source_url ON jobs(source_url);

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

    CREATE VIRTUAL TABLE IF NOT EXISTS jobs_fts USING fts5(
      title,
      tags_json,
      company,
      description,
      content='jobs',
      content_rowid='rowid',
      tokenize='porter unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS jobs_fts_ai AFTER INSERT ON jobs BEGIN
      INSERT INTO jobs_fts(rowid, title, tags_json, company, description)
      VALUES (new.rowid, new.title, new.tags_json, new.company, new.description);
    END;

    CREATE TRIGGER IF NOT EXISTS jobs_fts_ad AFTER DELETE ON jobs BEGIN
      INSERT INTO jobs_fts(jobs_fts, rowid, title, tags_json, company, description)
      VALUES ('delete', old.rowid, old.title, old.tags_json, old.company, old.description);
    END;

    CREATE TRIGGER IF NOT EXISTS jobs_fts_au AFTER UPDATE ON jobs BEGIN
      INSERT INTO jobs_fts(jobs_fts, rowid, title, tags_json, company, description)
      VALUES ('delete', old.rowid, old.title, old.tags_json, old.company, old.description);
      INSERT INTO jobs_fts(rowid, title, tags_json, company, description)
      VALUES (new.rowid, new.title, new.tags_json, new.company, new.description);
    END;
  `);

  const jobsCount = (db.prepare('SELECT count(*) AS c FROM jobs').get() as { c: number }).c;
  const ftsCount = (db.prepare('SELECT count(*) AS c FROM jobs_fts_docsize').get() as { c: number }).c;
  if (jobsCount !== ftsCount) {
    db.exec("INSERT INTO jobs_fts(jobs_fts) VALUES('rebuild');");
  }

  const defaultSettings: AppSettings = {
    browser: 'chrome',
    browserExecutablePath: '',
    headless: true,
    enabledSources: [...ALL_SOURCES],
    watchlistKeywords: [...DEFAULT_WATCHLIST],
    liveSearchMaxPages: 2,
    updateDbMaxPages: 3,
    linkedinRegions: [...DEFAULT_LINKEDIN_REGIONS],
    knownSources: [...ALL_SOURCES],
  };

  const stmt = db.prepare('INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)');
  stmt.run('app_settings', JSON.stringify(defaultSettings));

  return db;
}
