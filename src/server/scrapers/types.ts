import * as cheerio from 'cheerio';
import type { Browser } from 'playwright-core';
import type { AppSettings, RawJob, SourceId } from '../../shared/types.js';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface ScrapeQuery {
  query: string;
  location?: string;
  maxResults?: number;
  maxPages?: number;
}

export interface AdapterContext {
  settings: AppSettings;
  signal: AbortSignal;
  sharedBrowser?: Browser;
  getEnrichedUrls?: (urls: string[]) => Set<string>;
  feedCache?: Map<string, Promise<unknown>>;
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

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (match, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/(?:&apos;|&rsquo;|&lsquo;)/gi, "'")
    .replace(/(?:&rdquo;|&ldquo;)/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&bull;/gi, '•');
}

export function stripHtml(html: string): string {
  const withoutTags = html
    .replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\n## ')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<\/(p|div|section|article|ul|ol|tr|blockquote)>/gi, '\n\n')
    .replace(/<(p|div|section|article|ul|ol|tr|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  return decodeHtmlEntities(withoutTags)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/^-\s*\n+(?=\S)/gm, '- ')
    .replace(/^##\s*\n+(?=\S)/gm, '## ')
    .replace(/^(?:##|-)\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface JobDetailEnrichment {
  description?: string | null;
  company?: string | null;
  postedAt?: string | null;
}

export function extractJsonLdJobPosting(html: string): JobDetailEnrichment | null {
  const $ = cheerio.load(html);
  const scripts = $('script[type="application/ld+json"]')
    .map((_, el) => $(el).text())
    .get();

  const findJobPosting = (node: unknown): Record<string, unknown> | null => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = findJobPosting(item);
        if (hit) return hit;
      }
      return null;
    }
    const rec = node as Record<string, unknown>;
    const t = rec['@type'];
    if (t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'))) {
      return rec;
    }
    if (Array.isArray(rec['@graph'])) {
      return findJobPosting(rec['@graph']);
    }
    return null;
  };

  for (const raw of scripts) {
    try {
      const parsed: unknown = JSON.parse(raw);
      const posting = findJobPosting(parsed);
      if (!posting) continue;

      const description =
        typeof posting.description === 'string' && posting.description.trim()
          ? stripHtml(posting.description) || null
          : null;
      const org = posting.hiringOrganization as Record<string, unknown> | undefined;
      const company =
        org && typeof org.name === 'string' && org.name.trim()
          ? decodeHtmlEntities(org.name).trim()
          : null;
      const postedAt = toIsoOrNull(
        typeof posting.datePosted === 'string' ? posting.datePosted : null
      );

      if (description || company || postedAt) {
        return { description, company, postedAt };
      }
    } catch {
      // Ignore malformed JSON-LD script blocks
    }
  }
  return null;
}

export function extractJsonLdJobDescription(html: string): string | null {
  return extractJsonLdJobPosting(html)?.description ?? null;
}

export function toIsoOrNull(raw?: string | number | null): string | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const ms = raw > 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return !Number.isNaN(ms) ? new Date(ms).toISOString() : null;
}

export class BlockedFeedError extends Error {
  readonly blocked = true;
  constructor(message: string) {
    super(message);
    this.name = 'BlockedFeedError';
  }
}

/**
 * Fetches a feed URL with optional per-run promise deduplication via `cache`.
 * Evicts the cache entry if the promise rejects so transient failures can be retried.
 */
export async function fetchFeedCached<T>(
  cache: Map<string, Promise<unknown>> | undefined,
  key: string,
  url: string,
  signal: AbortSignal,
  parse: (res: Response) => Promise<T>,
  headers: Record<string, string> = {}
): Promise<T> {
  const load = async (): Promise<T> => {
    const res = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      headers: { 'User-Agent': DEFAULT_USER_AGENT, ...headers },
    });
    if (res.status === 403 || res.status === 429) {
      throw new BlockedFeedError(`HTTP ${res.status}`);
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return parse(res);
  };

  if (!cache) return load();
  const existing = cache.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = load().catch((err) => {
    if (cache.get(key) === promise) cache.delete(key);
    throw err;
  });
  cache.set(key, promise);
  return promise;
}

export function matchesQueryText(text: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = text.toLowerCase();
  const tokens = q.split(/[\s/,;|]+/).filter((t) => /[a-z0-9]/.test(t));
  if (tokens.length === 0) return true;
  return tokens.every((tok) => {
    const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const prefix = /^[a-z0-9]/.test(tok) ? '\\b' : '(?:^|\\s)';
    const suffix = /[a-z0-9]$/.test(tok) ? '\\b' : '(?:$|\\s|[.,;)])';
    return new RegExp(`${prefix}${escaped}${suffix}`, 'i').test(hay);
  });
}

export function politeDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface HttpEnrichOptions {
  skipUrls?: Set<string>;
  maxToEnrich?: number;
  concurrency?: number;
  delayMs?: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

/**
 * Fetches detail pages over plain HTTP for jobs not already enriched in SQLite.
 * Stops early if a host responds with HTTP 429/999 rate-limiting.
 * Returns the subset of jobs whose HTTP fetch failed/blocked so callers may optionally fall back to Playwright.
 */
export async function enrichJobsViaHttp(
  jobs: RawJob[],
  signal: AbortSignal,
  parseDetail: (html: string) => JobDetailEnrichment | null,
  options: HttpEnrichOptions = {}
): Promise<RawJob[]> {
  if (signal.aborted) return [];
  const skipUrls = options.skipUrls ?? new Set<string>();
  const maxToEnrich = options.maxToEnrich ?? 60;
  if (maxToEnrich <= 0) return [];
  const concurrency = Math.max(1, options.concurrency ?? 3);
  const delayMs = options.delayMs ?? 250;
  const timeoutMs = options.timeoutMs ?? 12_000;

  const candidates = jobs.filter((j) => !skipUrls.has(j.sourceUrl)).slice(0, maxToEnrich);
  if (candidates.length === 0) return [];

  const queue = [...candidates];
  const fallbackNeeded: RawJob[] = [];
  let rateLimited = false;

  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async (_, workerIdx) => {
    if (workerIdx > 0 && delayMs > 0) {
      await politeDelay(workerIdx * Math.floor(delayMs / 2), signal);
    }
    while (queue.length > 0 && !signal.aborted && !rateLimited) {
      const job = queue.shift();
      if (!job) break;
      try {
        const res = await fetch(job.sourceUrl, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
            ...(options.headers ?? {}),
          },
        });
        if (res.status === 429 || res.status === 999) {
          rateLimited = true;
          break;
        }
        if (!res.ok) {
          fallbackNeeded.push(job);
          continue;
        }
        const html = await res.text();
        const detail = parseDetail(html);
        if (!detail || (!detail.description && !detail.company && !detail.postedAt)) {
          fallbackNeeded.push(job);
          continue;
        }
        if (detail.description) job.description = detail.description;
        if (detail.company) job.company = detail.company;
        if (detail.postedAt && !job.postedAt) job.postedAt = detail.postedAt;
      } catch {
        if (!signal.aborted) fallbackNeeded.push(job);
      } finally {
        if (delayMs > 0 && queue.length > 0 && !signal.aborted && !rateLimited) {
          await politeDelay(delayMs, signal);
        }
      }
    }
  });

  await Promise.all(workers);
  return fallbackNeeded;
}
