import type { RawJob } from '../../shared/types.js';
import {
  BlockedFeedError,
  decodeHtmlEntities,
  fetchFeedCached,
  matchesQueryText,
  stripHtml,
  toIsoOrNull,
  type JobSourceAdapter,
} from './types.js';

interface WorkingNomadsItem {
  url?: string;
  title?: string;
  description?: string;
  company_name?: string;
  category_name?: string;
  tags?: string | string[];
  location?: string;
  pub_date?: string;
}

export function parseWorkingNomadsPayload(data: unknown, query = ''): RawJob[] {
  if (!Array.isArray(data)) return [];
  const out: RawJob[] = [];

  for (const j of data as WorkingNomadsItem[]) {
    if (!j.url || !j.title) continue;
    const title = decodeHtmlEntities(j.title).trim();
    const company = decodeHtmlEntities(j.company_name || 'Unknown').trim();
    const desc = stripHtml(j.description || '');
    const rawTags = Array.isArray(j.tags)
      ? j.tags
      : typeof j.tags === 'string'
        ? j.tags.split(',')
        : [];
    const tags = Array.from(
      new Set([j.category_name, ...rawTags].map((t) => (t || '').trim()).filter(Boolean))
    );

    if (!matchesQueryText(`${title} ${company} ${tags.join(' ')} ${desc}`, query)) continue;

    const loc = decodeHtmlEntities(j.location || 'Anywhere').trim() || 'Anywhere';
    const isGlobal = !loc || /anywhere|worldwide|global/i.test(loc) || /^remote$/i.test(loc);

    out.push({
      source: 'workingnomads',
      sourceUrl: j.url,
      title,
      company,
      locationRaw: loc,
      workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
      description: desc,
      tags,
      postedAt: toIsoOrNull(j.pub_date),
    });
  }
  return out;
}

export const workingnomadsAdapter: JobSourceAdapter = {
  id: 'workingnomads',
  kind: 'api',
  async search(query, ctx) {
    try {
      const data = await fetchFeedCached<unknown>(
        ctx.feedCache,
        'workingnomads:feed',
        'https://www.workingnomads.com/api/exposed_jobs/',
        ctx.signal,
        (res) => res.json(),
        { Accept: 'application/json' }
      );
      const jobs = parseWorkingNomadsPayload(data, query.query).slice(0, query.maxResults ?? 60);
      return { source: 'workingnomads', status: 'ok', jobs };
    } catch (err) {
      const isBlocked = err instanceof BlockedFeedError || Boolean((err as { blocked?: boolean })?.blocked);
      return {
        source: 'workingnomads',
        status: isBlocked ? 'blocked' : 'error',
        jobs: [],
        message: (err as Error).message,
      };
    }
  },
};
