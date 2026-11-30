import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { matchesQueryText, stripHtml, type JobSourceAdapter } from './types.js';

export function parseWwrRss(xml: string, query = ''): RawJob[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const jobs: RawJob[] = [];

  $('item').each((_, el) => {
    const rawTitle = $(el).find('title').first().text().trim();
    const link = $(el).find('link').first().text().trim();
    const region = $(el).find('region').first().text().trim() || 'Anywhere in the World';
    const pubDate = $(el).find('pubDate').first().text().trim();
    const desc = stripHtml($(el).find('description').first().text());

    if (!rawTitle || !link) return;

    const colonIdx = rawTitle.indexOf(':');
    const company = colonIdx > 0 ? rawTitle.slice(0, colonIdx).trim() : 'Unknown';
    const title = colonIdx > 0 ? rawTitle.slice(colonIdx + 1).trim() : rawTitle;

    if (!matchesQueryText(`${title} ${company} ${desc}`, query)) return;

    const isGlobal = /anywhere|worldwide|global/i.test(region);
    jobs.push({
      source: 'wwr',
      sourceUrl: link,
      title,
      company,
      locationRaw: region,
      workModeHint: isGlobal ? 'remote_worldwide' : 'remote_country',
      description: desc,
      tags: [],
      postedAt: pubDate && !Number.isNaN(Date.parse(pubDate)) ? new Date(pubDate).toISOString() : null,
    });
  });

  return jobs;
}

export const wwrAdapter: JobSourceAdapter = {
  id: 'wwr',
  kind: 'api',
  async search(query, ctx) {
    try {
      const res = await fetch('https://weworkremotely.com/remote-jobs.rss', {
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
        headers: { 'User-Agent': 'JobRadar/0.1 (local personal job search)' },
      });
      if (res.status === 403 || res.status === 429) {
        return { source: 'wwr', status: 'blocked', jobs: [], message: `HTTP ${res.status}` };
      }
      if (!res.ok) {
        return { source: 'wwr', status: 'error', jobs: [], message: `HTTP ${res.status}` };
      }
      const xml = await res.text();
      const jobs = parseWwrRss(xml, query.query).slice(0, query.maxResults ?? 40);
      return { source: 'wwr', status: 'ok', jobs };
    } catch (err) {
      return { source: 'wwr', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
