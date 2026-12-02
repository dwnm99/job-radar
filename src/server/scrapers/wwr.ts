import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import {
  BlockedFeedError,
  fetchFeedCached,
  matchesQueryText,
  stripHtml,
  toIsoOrNull,
  type JobSourceAdapter,
} from './types.js';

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
      postedAt: toIsoOrNull(pubDate),
    });
  });

  return jobs;
}

export const wwrAdapter: JobSourceAdapter = {
  id: 'wwr',
  kind: 'api',
  async search(query, ctx) {
    try {
      const xml = await fetchFeedCached<string>(
        ctx.feedCache,
        'wwr:rss',
        'https://weworkremotely.com/remote-jobs.rss',
        ctx.signal,
        (res) => res.text()
      );
      const jobs = parseWwrRss(xml, query.query).slice(0, query.maxResults ?? 40);
      return { source: 'wwr', status: 'ok', jobs };
    } catch (err) {
      const isBlocked = err instanceof BlockedFeedError || Boolean((err as { blocked?: boolean })?.blocked);
      return {
        source: 'wwr',
        status: isBlocked ? 'blocked' : 'error',
        jobs: [],
        message: (err as Error).message,
      };
    }
  },
};
