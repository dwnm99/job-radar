import type { RawJob } from '../../shared/types.js';
import { DEFAULT_USER_AGENT, stripHtml, toIsoOrNull, type JobSourceAdapter } from './types.js';

interface RemotiveResponse {
  jobs?: Array<{
    url?: string;
    title?: string;
    company_name?: string;
    candidate_required_location?: string;
    salary?: string;
    description?: string;
    tags?: string[];
    publication_date?: string;
  }>;
}

export function parseRemotivePayload(data: RemotiveResponse): RawJob[] {
  return (data.jobs ?? [])
    .filter((j) => j.url && j.title)
    .map((j) => {
      const loc = (j.candidate_required_location || 'Worldwide').trim();
      const isGlobal = /worldwide|anywhere|global/i.test(loc) || !loc;
      return {
        source: 'remotive',
        sourceUrl: j.url!,
        title: j.title!.trim(),
        company: (j.company_name || 'Unknown').trim(),
        locationRaw: loc,
        workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
        salaryText: j.salary || undefined,
        description: stripHtml(j.description || ''),
        tags: Array.isArray(j.tags) ? j.tags : [],
        postedAt: toIsoOrNull(j.publication_date),
      };
    });
}

export const remotiveAdapter: JobSourceAdapter = {
  id: 'remotive',
  kind: 'api',
  async search(query, ctx) {
    try {
      const url = new URL('https://remotive.com/api/remote-jobs');
      if (query.query.trim()) url.searchParams.set('search', query.query.trim());
      const limit = Math.min(100, Math.max(40, (query.maxPages ?? 2) * 35));
      url.searchParams.set('limit', String(limit));

      const res = await fetch(url, {
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
      });
      if (res.status === 403 || res.status === 429) {
        return { source: 'remotive', status: 'blocked', jobs: [], message: `HTTP ${res.status} rate limited` };
      }
      if (!res.ok) {
        return { source: 'remotive', status: 'error', jobs: [], message: `HTTP ${res.status}` };
      }
      const data = (await res.json()) as RemotiveResponse;
      return { source: 'remotive', status: 'ok', jobs: parseRemotivePayload(data) };
    } catch (err) {
      return { source: 'remotive', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
