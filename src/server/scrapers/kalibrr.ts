import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, enrichJobsFromDetailPages, withBrowserContext } from './browser.js';
import {
  extractJsonLdJobPosting,
  stripHtml,
  type JobDetailEnrichment,
  type JobSourceAdapter,
} from './types.js';

export function parseKalibrrHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('[itemtype*="JobPosting"], div:has(> a[href*="/jobs/"])').each((_, el) => {
    const uniqueLinks = new Set(
      $(el)
        .find('a[href*="/jobs/"]')
        .map((__, a) => ($(a).attr('href') || '').split('?')[0])
        .get()
        .filter(Boolean)
    );
    if (uniqueLinks.size !== 1) return;

    const linkEl = $(el).find('a[itemprop="title"], a[href*="/jobs/"]').first();
    const href = linkEl.attr('href');
    const title = linkEl.text().trim();
    if (!href || !title) return;

    const sourceUrl = href.startsWith('http') ? href : `https://www.kalibrr.com${href}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const company =
      $(el).find('[itemprop="hiringOrganization"], a[href*="/c/"]').first().text().trim() || 'Unknown';
    const locationRaw = $(el).find('[itemprop="jobLocation"]').first().text().trim() || 'Indonesia';
    const desc = stripHtml($(el).html() || '');

    jobs.push({
      source: 'kalibrr',
      sourceUrl,
      title,
      company,
      locationRaw,
      description: desc,
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export function parseKalibrrDetailHtml(html: string): JobDetailEnrichment | null {
  const fromLd = extractJsonLdJobPosting(html);
  if (fromLd?.description) return fromLd;

  const $ = cheerio.load(html);
  const descEl = $('[itemprop="description"], [class*="job-description"]').first();
  const description = descEl.length ? stripHtml(descEl.html() || '') : null;
  if (description || fromLd) {
    return { ...fromLd, description: description || fromLd?.description || null };
  }
  return null;
}

export const kalibrrAdapter: JobSourceAdapter = {
  id: 'kalibrr',
  kind: 'browser',
  async search(query, ctx) {
    try {
      const url = new URL('https://www.kalibrr.com/id-ID/home/co/Indonesia');
      if (query.query.trim()) url.searchParams.set('text', query.query.trim());

      return await withBrowserContext(ctx.settings, ctx.signal, async (context) => {
        const searchPage = await context.newPage();
        let html: string;
        let title: string;
        try {
          await searchPage.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 35_000 });
          await searchPage.waitForSelector('a[href*="/jobs/"]', { timeout: 10_000 }).catch(() => {});
          title = await searchPage.title();
          html = await searchPage.content();
        } finally {
          await searchPage.close().catch(() => {});
        }

        const challenge = detectChallengePage(html, title);
        if (challenge) return { source: 'kalibrr', status: 'blocked', jobs: [], message: challenge };

        const jobs = parseKalibrrHtml(html).slice(0, query.maxResults ?? 20);
        await enrichJobsFromDetailPages(context, jobs, ctx.signal, parseKalibrrDetailHtml);

        return { source: 'kalibrr', status: 'ok', jobs };
      });
    } catch (err) {
      return { source: 'kalibrr', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
