import type { RawJob } from '../../shared/types.js';
import { DEFAULT_USER_AGENT, decodeHtmlEntities, stripHtml, toIsoOrNull, type JobSourceAdapter } from './types.js';

interface JobicyResponse {
  jobs?: Array<{
    url?: string;
    jobTitle?: string;
    companyName?: string;
    jobGeo?: string;
    annualSalaryMin?: number | string;
    annualSalaryMax?: number | string;
    salaryCurrency?: string;
    jobDescription?: string;
    jobExcerpt?: string;
    jobIndustry?: string[];
    pubDate?: string;
  }>;
}

export function parseJobicyPayload(data: JobicyResponse): RawJob[] {
  return (data.jobs ?? [])
    .filter((j) => j.url && j.jobTitle)
    .map((j) => {
      const loc = (j.jobGeo || 'Anywhere').trim();
      const isGlobal = /anywhere|worldwide|global/i.test(loc) || !loc;
      const minNum = Number(j.annualSalaryMin);
      const maxNum = Number(j.annualSalaryMax);
      return {
        source: 'jobicy',
        sourceUrl: j.url!,
        title: decodeHtmlEntities(j.jobTitle!).trim(),
        company: decodeHtmlEntities(j.companyName || 'Unknown').trim(),
        locationRaw: decodeHtmlEntities(loc),
        workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
        salaryMin: Number.isFinite(minNum) && minNum > 0 ? minNum : null,
        salaryMax: Number.isFinite(maxNum) && maxNum > 0 ? maxNum : null,
        salaryCurrency: j.salaryCurrency || (minNum > 0 ? 'USD' : null),
        description: stripHtml(j.jobDescription || j.jobExcerpt || ''),
        tags: Array.isArray(j.jobIndustry) ? j.jobIndustry.map(String) : [],
        postedAt: toIsoOrNull(j.pubDate),
      };
    });
}

export const jobicyAdapter: JobSourceAdapter = {
  id: 'jobicy',
  kind: 'api',
  async search(query, ctx) {
    try {
      const url = new URL('https://jobicy.com/api/v2/remote-jobs');
      const count = Math.min(50, Math.max(30, (query.maxPages ?? 2) * 25));
      url.searchParams.set('count', String(count));
      if (query.query.trim()) url.searchParams.set('tag', query.query.trim());

      const res = await fetch(url, {
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
      });
      if (res.status === 403 || res.status === 429) {
        return { source: 'jobicy', status: 'blocked', jobs: [], message: `HTTP ${res.status}` };
      }
      if (!res.ok) {
        return { source: 'jobicy', status: 'error', jobs: [], message: `HTTP ${res.status}` };
      }
      const data = (await res.json()) as JobicyResponse;
      return { source: 'jobicy', status: 'ok', jobs: parseJobicyPayload(data) };
    } catch (err) {
      return { source: 'jobicy', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
