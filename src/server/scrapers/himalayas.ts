import type { RawJob } from '../../shared/types.js';
import {
  DEFAULT_USER_AGENT,
  decodeHtmlEntities,
  politeDelay,
  stripHtml,
  toIsoOrNull,
  type JobSourceAdapter,
} from './types.js';

interface HimalayasJob {
  guid?: string;
  applicationLink?: string;
  title?: string;
  companyName?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  currency?: string | null;
  locationRestrictions?: string[];
  categories?: string[];
  parentCategories?: string[];
  description?: string;
  excerpt?: string;
  pubDate?: number | string | null;
}

interface HimalayasResponse {
  jobs?: HimalayasJob[];
  totalCount?: number;
}

export function parseHimalayasPayload(data: HimalayasResponse): RawJob[] {
  const out: RawJob[] = [];
  for (const j of data.jobs ?? []) {
    const sourceUrl = (j.guid || j.applicationLink || '').trim();
    const title = decodeHtmlEntities(j.title || '').trim();
    if (!sourceUrl || !title) continue;

    const restrictions = Array.isArray(j.locationRestrictions)
      ? j.locationRestrictions.map((s) => s.trim()).filter(Boolean)
      : [];
    const isGlobal = restrictions.length === 0 || restrictions.some((r) => /worldwide|anywhere|global/i.test(r));
    const locationRaw = restrictions.length > 0 ? restrictions.join(', ') : 'Worldwide';
    const tags = Array.from(
      new Set([...(j.categories ?? []), ...(j.parentCategories ?? [])].map((t) => t.trim()).filter(Boolean))
    );

    const salaryMin = typeof j.minSalary === 'number' && j.minSalary > 0 ? j.minSalary : null;
    const salaryMax = typeof j.maxSalary === 'number' && j.maxSalary > 0 ? j.maxSalary : null;

    out.push({
      source: 'himalayas',
      sourceUrl,
      title,
      company: decodeHtmlEntities(j.companyName || 'Unknown').trim(),
      locationRaw,
      workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
      salaryMin,
      salaryMax,
      salaryCurrency: j.currency?.trim() || (salaryMin || salaryMax ? 'USD' : null),
      description: stripHtml(j.description || j.excerpt || ''),
      tags,
      postedAt: toIsoOrNull(j.pubDate),
    });
  }
  return out;
}

export const himalayasAdapter: JobSourceAdapter = {
  id: 'himalayas',
  kind: 'api',
  async search(query, ctx) {
    const maxPages = Math.max(1, query.maxPages ?? 2);
    const jobs: RawJob[] = [];
    const seen = new Set<string>();

    try {
      for (let page = 1; page <= maxPages; page++) {
        if (ctx.signal.aborted) break;
        const url = new URL('https://himalayas.app/jobs/api/search');
        if (query.query.trim()) url.searchParams.set('q', query.query.trim());
        url.searchParams.set('page', String(page));

        const res = await fetch(url, {
          signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
          headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        });
        if (res.status === 403 || res.status === 429) {
          if (jobs.length > 0) {
            return { source: 'himalayas', status: 'ok', jobs, message: `Stopped at page ${page} (HTTP ${res.status})` };
          }
          return { source: 'himalayas', status: 'blocked', jobs: [], message: `HTTP ${res.status} rate limited` };
        }
        if (!res.ok) {
          if (jobs.length > 0) break;
          return { source: 'himalayas', status: 'error', jobs: [], message: `HTTP ${res.status}` };
        }

        const data = (await res.json()) as HimalayasResponse;
        const parsed = parseHimalayasPayload(data);
        let added = 0;
        for (const item of parsed) {
          if (!seen.has(item.sourceUrl)) {
            seen.add(item.sourceUrl);
            jobs.push(item);
            added += 1;
          }
        }
        if (added === 0 || parsed.length < 15) break;
        if (page < maxPages) await politeDelay(400, ctx.signal);
      }
      return { source: 'himalayas', status: 'ok', jobs };
    } catch (err) {
      if (jobs.length > 0) return { source: 'himalayas', status: 'ok', jobs };
      return { source: 'himalayas', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
