import type { RawJob, WorkMode } from '../../shared/types.js';
import {
  DEFAULT_USER_AGENT,
  decodeHtmlEntities,
  politeDelay,
  stripHtml,
  toIsoOrNull,
  type JobSourceAdapter,
} from './types.js';

interface TechInAsiaJob {
  id?: string;
  title?: string;
  is_remote?: boolean;
  work_arrangement?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  description?: string;
  published_at?: string | null;
  city?: { name?: string | null; country?: { name?: string | null } | null } | null;
  company?: { name?: string | null } | null;
  currency?: { currency_code?: string | null } | null;
  job_skills?: Array<{ name?: string | null }>;
}

interface TechInAsiaResponse {
  data?: TechInAsiaJob[];
  total?: number;
}

function mapTechInAsiaWorkMode(item: TechInAsiaJob): WorkMode | undefined {
  const arr = (item.work_arrangement || '').toLowerCase();
  if (arr === 'hybrid') return 'hybrid';
  if (arr === 'remote' || item.is_remote) return 'remote_country';
  if (arr === 'onsite' || arr === 'on-site') return 'onsite';
  return undefined;
}

export function parseTechInAsiaPayload(data: TechInAsiaResponse): RawJob[] {
  const out: RawJob[] = [];
  for (const item of data.data ?? []) {
    if (!item.id || !item.title?.trim()) continue;
    const cityName = item.city?.name?.trim();
    const countryName = item.city?.country?.name?.trim();
    const locationRaw = [cityName, countryName].filter(Boolean).join(', ') || (item.is_remote ? 'Remote' : 'Indonesia');
    const tags = (item.job_skills ?? [])
      .map((s) => s.name?.trim())
      .filter((s): s is string => Boolean(s));
    const pubIso = toIsoOrNull(item.published_at ? item.published_at.replace(' ', 'T') : null);

    const salaryMin = typeof item.salary_min === 'number' && item.salary_min > 0 ? item.salary_min : null;
    const salaryMax = typeof item.salary_max === 'number' && item.salary_max > 0 ? item.salary_max : null;

    out.push({
      source: 'techinasia',
      sourceUrl: `https://www.techinasia.com/jobs/${item.id}`,
      title: decodeHtmlEntities(item.title).trim(),
      company: decodeHtmlEntities(item.company?.name || 'Unknown').trim(),
      locationRaw,
      workModeHint: mapTechInAsiaWorkMode(item),
      salaryMin,
      salaryMax,
      salaryCurrency: item.currency?.currency_code?.trim() || (salaryMin || salaryMax ? 'IDR' : null),
      description: stripHtml(item.description || ''),
      tags,
      postedAt: pubIso,
    });
  }
  return out;
}

export const techinasiaAdapter: JobSourceAdapter = {
  id: 'techinasia',
  kind: 'api',
  async search(query, ctx) {
    const maxPages = Math.max(1, query.maxPages ?? 2);
    const jobs: RawJob[] = [];
    const seen = new Set<string>();

    try {
      for (let page = 1; page <= maxPages; page++) {
        if (ctx.signal.aborted) break;
        const url = new URL('https://www.techinasia.com/api/2.0/job-postings');
        url.searchParams.set('page', String(page));
        url.searchParams.set('per_page', '25');
        if (query.query.trim()) url.searchParams.set('query', query.query.trim());

        const res = await fetch(url, {
          signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
          headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        });
        if (res.status === 403 || res.status === 429) {
          if (jobs.length > 0) break;
          return { source: 'techinasia', status: 'blocked', jobs: [], message: `HTTP ${res.status}` };
        }
        if (!res.ok) {
          if (jobs.length > 0) break;
          return { source: 'techinasia', status: 'error', jobs: [], message: `HTTP ${res.status}` };
        }

        const data = (await res.json()) as TechInAsiaResponse;
        const parsed = parseTechInAsiaPayload(data);
        let added = 0;
        for (const item of parsed) {
          if (!seen.has(item.sourceUrl)) {
            seen.add(item.sourceUrl);
            jobs.push(item);
            added += 1;
          }
        }
        if (added === 0 || parsed.length < 25) break;
        if (page < maxPages) await politeDelay(400, ctx.signal);
      }
      return { source: 'techinasia', status: 'ok', jobs };
    } catch (err) {
      if (jobs.length > 0) return { source: 'techinasia', status: 'ok', jobs };
      return { source: 'techinasia', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
