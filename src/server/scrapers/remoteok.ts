import type { RawJob } from '../../shared/types.js';
import { matchesQueryText, stripHtml, type JobSourceAdapter } from './types.js';

interface RemoteOkItem {
  url?: string;
  position?: string;
  company?: string;
  location?: string;
  salary_min?: number;
  salary_max?: number;
  description?: string;
  tags?: string[];
  date?: string;
}

export function parseRemoteOkPayload(data: unknown, query = ''): RawJob[] {
  if (!Array.isArray(data)) return [];
  const items = data as RemoteOkItem[];
  const out: RawJob[] = [];

  for (const j of items) {
    if (!j.position || !j.url) continue;
    const desc = stripHtml(j.description || '');
    const tags = Array.isArray(j.tags) ? j.tags.map(String) : [];
    if (!matchesQueryText(`${j.position} ${j.company || ''} ${tags.join(' ')} ${desc}`, query)) {
      continue;
    }
    const loc = (j.location || 'Worldwide').trim();
    const isGlobal = !loc || /worldwide|anywhere|global|remote/i.test(loc);
    out.push({
      source: 'remoteok',
      sourceUrl: j.url.startsWith('http') ? j.url : `https://remoteok.com${j.url}`,
      title: j.position.trim(),
      company: (j.company || 'Unknown').trim(),
      locationRaw: loc,
      workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
      salaryMin: typeof j.salary_min === 'number' && j.salary_min > 0 ? j.salary_min : null,
      salaryMax: typeof j.salary_max === 'number' && j.salary_max > 0 ? j.salary_max : null,
      salaryCurrency: j.salary_min || j.salary_max ? 'USD' : null,
      description: desc,
      tags,
      postedAt: j.date ? new Date(j.date).toISOString() : null,
    });
  }
  return out;
}

export const remoteokAdapter: JobSourceAdapter = {
  id: 'remoteok',
  kind: 'api',
  async search(query, ctx) {
    try {
      const res = await fetch('https://remoteok.com/api', {
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
        headers: { 'User-Agent': 'JobRadar/0.1 (local personal job search)' },
      });
      if (res.status === 403 || res.status === 429) {
        return { source: 'remoteok', status: 'blocked', jobs: [], message: `HTTP ${res.status}` };
      }
      if (!res.ok) {
        return { source: 'remoteok', status: 'error', jobs: [], message: `HTTP ${res.status}` };
      }
      const data = await res.json();
      const jobs = parseRemoteOkPayload(data, query.query).slice(0, query.maxResults ?? 40);
      return { source: 'remoteok', status: 'ok', jobs };
    } catch (err) {
      return { source: 'remoteok', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
