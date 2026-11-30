import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, fetchRenderedHtml } from './browser.js';
import { stripHtml, type JobSourceAdapter } from './types.js';

export function parseDeallsHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('a[href*="/loker/"]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    const sourceUrl = href.startsWith('http') ? href : `https://dealls.com${href}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const title = $(el).find('h2, h3').first().text().trim();
    if (!title) return;

    const spans = $(el)
      .find('span, p')
      .map((__, s) => $(s).text().trim())
      .get()
      .filter(Boolean);

    const company = spans[0] || 'Unknown';
    const locationRaw =
      spans.find((s) => /jakarta|bandung|surabaya|yogya|bali|remote|wfh|hybrid|onsite|indonesia/i.test(s)) ||
      'Indonesia';
    const salaryText = spans.find((s) => /(?:rp|idr)/i.test(s));

    jobs.push({
      source: 'dealls',
      sourceUrl,
      title,
      company,
      locationRaw,
      salaryText,
      description: stripHtml($(el).html() || ''),
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export const deallsAdapter: JobSourceAdapter = {
  id: 'dealls',
  kind: 'browser',
  async search(query, ctx) {
    try {
      const url = new URL('https://dealls.com/');
      if (query.query.trim()) url.searchParams.set('searchJob', query.query.trim());

      const { html, title } = await fetchRenderedHtml(
        url.toString(),
        ctx.settings,
        ctx.signal,
        'a[href*="/loker/"]'
      );
      const challenge = detectChallengePage(html, title);
      if (challenge) return { source: 'dealls', status: 'blocked', jobs: [], message: challenge };

      const jobs = parseDeallsHtml(html).slice(0, query.maxResults ?? 30);
      return { source: 'dealls', status: 'ok', jobs };
    } catch (err) {
      return { source: 'dealls', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
