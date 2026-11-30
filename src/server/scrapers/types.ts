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
    .replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\n## ')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<\/(p|div|section|article|ul|ol|tr|blockquote)>/gi, '\n\n')
    .replace(/<(p|div|section|article|ul|ol|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/(?:&#39;|&apos;|&#x27;|&rsquo;|&lsquo;)/gi, "'")
    .replace(/(?:&rdquo;|&ldquo;)/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&bull;/gi, '•')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/^-\s*\n+(?=\S)/gm, '- ')
    .replace(/^##\s*\n+(?=\S)/gm, '## ')
    .replace(/^(?:##|-)\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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
  return q.split(/\s+/).every((tok) => hay.includes(tok));
}
