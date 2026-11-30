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
