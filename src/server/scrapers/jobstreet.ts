import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, enrichJobsFromDetailPages, withBrowserContext } from './browser.js';
import {
  extractJsonLdJobPosting,
  stripHtml,
  type JobDetailEnrichment,
  type JobSourceAdapter,
} from './types.js';

export function parseJobStreetHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('article[data-automation="normalJob"], article[data-testid="job-card"]').each((_, el) => {
    const titleEl = $(el).find('a[data-automation="jobTitle"], a[href*="/job/"]').first();
    const href = titleEl.attr('href');
    const title = titleEl.text().trim();
    if (!href || !title) return;

    const sourceUrl = href.startsWith('http') ? href : `https://id.jobstreet.com${href}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const company = $(el).find('[data-automation="jobCompany"]').first().text().trim() || 'Unknown';
    const locationRaw = $(el).find('[data-automation="jobLocation"]').first().text().trim() || 'Indonesia';
    const salaryText = $(el).find('[data-automation="jobSalary"]').first().text().trim() || undefined;
    const desc =
      $(el).find('[data-automation="jobShortDescription"]').first().text().trim() ||
      stripHtml($(el).html() || '');

    jobs.push({
      source: 'jobstreet',
      sourceUrl,
      title,
      company,
      locationRaw,
      salaryText,
      description: desc,
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export function parseJobStreetDetailHtml(html: string): JobDetailEnrichment | null {
  const fromLd = extractJsonLdJobPosting(html);
  if (fromLd?.description) return fromLd;

  const $ = cheerio.load(html);
  const descEl = $('[data-automation="jobAdDetails"], [data-testid="job-details"]').first();
  const description = descEl.length ? stripHtml(descEl.html() || '') : null;
  if (description || fromLd) {
    return { ...fromLd, description: description || fromLd?.description || null };
  }
  return null;
}

export const jobstreetAdapter: JobSourceAdapter = {
  id: 'jobstreet',
  kind: 'browser',
  async search(query, ctx) {
    try {
      const slug = query.query
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const url = slug
        ? `https://id.jobstreet.com/id/${encodeURIComponent(slug)}-jobs`
        : 'https://id.jobstreet.com/id/jobs';

      return await withBrowserContext(ctx.settings, ctx.signal, async (context) => {
        const searchPage = await context.newPage();
        let html: string;
        let title: string;
        try {
          await searchPage.goto(url, { waitUntil: 'domcontentloaded', timeout: 35_000 });
          await searchPage.waitForSelector('article[data-automation="normalJob"]', { timeout: 10_000 }).catch(() => {});
          title = await searchPage.title();
          html = await searchPage.content();
        } finally {
          await searchPage.close().catch(() => {});
        }

        const challenge = detectChallengePage(html, title);
        if (challenge) return { source: 'jobstreet', status: 'blocked', jobs: [], message: challenge };

        const jobs = parseJobStreetHtml(html).slice(0, query.maxResults ?? 20);
        await enrichJobsFromDetailPages(context, jobs, ctx.signal, parseJobStreetDetailHtml);

        return { source: 'jobstreet', status: 'ok', jobs };
      });
    } catch (err) {
      return { source: 'jobstreet', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
