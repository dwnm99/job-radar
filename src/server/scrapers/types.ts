import * as cheerio from 'cheerio';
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

export function toIsoOrNull(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return !Number.isNaN(ms) ? new Date(ms).toISOString() : null;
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
