import type { RawJob } from '../../shared/types.js';
import {
  BlockedFeedError,
  decodeHtmlEntities,
  fetchFeedCached,
  matchesQueryText,
  politeDelay,
  stripHtml,
  toIsoOrNull,
  type JobSourceAdapter,
} from './types.js';

interface ArbeitnowItem {
  slug?: string;
  company_name?: string;
  title?: string;
  description?: string;
  remote?: boolean;
  url?: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number;
}

interface ArbeitnowResponse {
  data?: ArbeitnowItem[];
  links?: { next?: string | null };
}

export function parseArbeitnowPayload(data: ArbeitnowResponse, query = ''): RawJob[] {
  const out: RawJob[] = [];
  for (const j of data.data ?? []) {
    if (!j.url || !j.title) continue;
    const title = decodeHtmlEntities(j.title).trim();
    const company = decodeHtmlEntities(j.company_name || 'Unknown').trim();
    const desc = stripHtml(j.description || '');
    const tags = Array.isArray(j.tags) ? j.tags.map((t) => String(t).trim()).filter(Boolean) : [];
    if (!matchesQueryText(`${title} ${company} ${tags.join(' ')} ${desc}`, query)) continue;

    const rawLocation = decodeHtmlEntities(j.location || '').trim();
    const loc = rawLocation || (j.remote ? 'Worldwide' : 'Unknown');
    const isGlobal = !rawLocation || /worldwide|anywhere|global/i.test(loc) || /^remote$/i.test(loc);

    out.push({
      source: 'arbeitnow',
      sourceUrl: j.url,
      title,
      company,
      locationRaw: loc,
      workModeHint: j.remote ? (isGlobal ? 'remote_worldwide' : 'remote_country') : 'onsite',
      description: desc,
      tags,
      postedAt: toIsoOrNull(j.created_at),
    });
  }
  return out;
}

export const arbeitnowAdapter: JobSourceAdapter = {
  id: 'arbeitnow',
  kind: 'api',
  async search(query, ctx) {
    const maxPages = Math.max(1, query.maxPages ?? 2);
    const maxResults = query.maxResults ?? 90;
    const jobs: RawJob[] = [];
    const seen = new Set<string>();

    try {
      for (let page = 1; page <= maxPages; page++) {
        if (ctx.signal.aborted) break;
        const data = await fetchFeedCached<ArbeitnowResponse>(
          ctx.feedCache,
          `arbeitnow:page:${page}`,
          `https://www.arbeitnow.com/api/job-board-api?page=${page}`,
          ctx.signal,
          (res) => res.json() as Promise<ArbeitnowResponse>,
          { Accept: 'application/json' }
        );
        for (const item of parseArbeitnowPayload(data, query.query)) {
          if (!seen.has(item.sourceUrl)) {
            seen.add(item.sourceUrl);
            jobs.push(item);
          }
        }
        if (!data.links?.next || jobs.length >= maxResults) break;
        if (page < maxPages) await politeDelay(300, ctx.signal);
      }
      return { source: 'arbeitnow', status: 'ok', jobs: jobs.slice(0, maxResults) };
    } catch (err) {
      if (jobs.length > 0) return { source: 'arbeitnow', status: 'ok', jobs: jobs.slice(0, maxResults) };
      const isBlocked = err instanceof BlockedFeedError || Boolean((err as { blocked?: boolean })?.blocked);
      return {
        source: 'arbeitnow',
        status: isBlocked ? 'blocked' : 'error',
        jobs: [],
        message: (err as Error).message,
      };
    }
  },
};
