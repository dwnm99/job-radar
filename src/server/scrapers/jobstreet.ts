import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import {
  enrichJobsFromDetailPages,
  scrapePaginatedBrowserPages,
  withBrowserContext,
} from './browser.js';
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
    const pickNonEmptyLink = (selector: string) =>
      $(el)
        .find(selector)
        .filter((__, a) => $(a).text().trim().length > 0)
        .first();
    const jobTitleEl = pickNonEmptyLink('a[data-automation="jobTitle"]');
    const titleEl = jobTitleEl.length > 0 ? jobTitleEl : pickNonEmptyLink('a[href*="/job/"]');
    const rawHref = titleEl.attr('href');
    const title = titleEl.text().trim();
    const cleanHref = rawHref?.split('#')[0]?.split('?')[0];
    if (!cleanHref || !title) return;
    const sourceUrl = cleanHref.startsWith('http')
      ? cleanHref
      : `https://id.jobstreet.com${cleanHref.startsWith('/') ? '' : '/'}${cleanHref}`;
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
      const baseUrl = slug
        ? `https://id.jobstreet.com/id/${encodeURIComponent(slug)}-jobs`
        : 'https://id.jobstreet.com/id/jobs';

      return await withBrowserContext(
        ctx.settings,
        ctx.signal,
        async (context) => {
          const { blockedMessage, jobs } = await scrapePaginatedBrowserPages(context, ctx.signal, {
            maxPages: query.maxPages,
            maxResults: query.maxResults,
            waitSelector: 'article[data-automation="normalJob"], article[data-testid="job-card"]',
            buildUrl: (pageNum) => {
              const pageUrl = new URL(baseUrl);
              if (pageNum > 1) pageUrl.searchParams.set('page', String(pageNum));
              return pageUrl.toString();
            },
            parseHtml: parseJobStreetHtml,
          });
          if (blockedMessage) {
            return { source: 'jobstreet', status: 'blocked', jobs: [], message: blockedMessage };
          }

          const skipUrls = ctx.getEnrichedUrls?.(jobs.map((j) => j.sourceUrl)) ?? new Set<string>();
          await enrichJobsFromDetailPages(context, jobs, ctx.signal, parseJobStreetDetailHtml, {
            skipUrls,
            maxToEnrich: 60,
            waitSelector: '[data-automation="jobAdDetails"], [data-testid="job-details"]',
          });

          return { source: 'jobstreet', status: 'ok', jobs };
        },
        ctx.sharedBrowser
      );
    } catch (err) {
      return { source: 'jobstreet', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
