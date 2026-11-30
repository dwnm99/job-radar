import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, fetchRenderedHtml } from './browser.js';
import type { JobSourceAdapter } from './types.js';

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
      $(el).text().replace(/\s+/g, ' ').trim();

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
      const { html, title } = await fetchRenderedHtml(
        url,
        ctx.settings,
        ctx.signal,
        'article[data-automation="normalJob"]'
      );
      const challenge = detectChallengePage(html, title);
      if (challenge) return { source: 'jobstreet', status: 'blocked', jobs: [], message: challenge };

      const jobs = parseJobStreetHtml(html).slice(0, query.maxResults ?? 30);
      return { source: 'jobstreet', status: 'ok', jobs };
    } catch (err) {
      return { source: 'jobstreet', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
