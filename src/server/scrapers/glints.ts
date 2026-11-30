import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, fetchRenderedHtml } from './browser.js';
import type { JobSourceAdapter } from './types.js';

export function parseGlintsHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('[data-testid="job-card"], [class*="JobCard"]').each((_, card) => {
    const linkEl = $(card).find('a[href*="/opportunities/jobs/"]').first();
    const href = linkEl.attr('href');
    if (!href) return;
    const sourceUrl = href.startsWith('http') ? href : `https://glints.com${href}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const title = linkEl.text().trim() || $(card).find('h2, h3').first().text().trim();
    const company =
      $(card).find('a[href*="/companies/"]').first().text().trim() ||
      $(card).find('[class*="Company"]').first().text().trim() ||
      'Unknown';
    const locationRaw =
      $(card).find('[data-testid="location"], [class*="Location"]').first().text().trim() || 'Indonesia';
    const cardText = $(card).text().replace(/\s+/g, ' ').trim();
    const salaryMatch = cardText.match(/(?:IDR|Rp\.?)\s*[\d.,]+(?:\s*[-–]\s*[\d.,]+)?(?:\s*(?:Juta|jt))?/i);

    if (!title) return;
    jobs.push({
      source: 'glints',
      sourceUrl,
      title,
      company,
      locationRaw,
      salaryText: salaryMatch?.[0],
      description: cardText,
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export const glintsAdapter: JobSourceAdapter = {
  id: 'glints',
  kind: 'browser',
  async search(query, ctx) {
    try {
      const url = new URL('https://glints.com/id/opportunities/jobs/explore');
      if (query.query.trim()) url.searchParams.set('keyword', query.query.trim());
      url.searchParams.set('country', 'ID');
      url.searchParams.set('locationName', query.location?.trim() || 'All Cities/Provinces');

      const { html, title } = await fetchRenderedHtml(
        url.toString(),
        ctx.settings,
        ctx.signal,
        'a[href*="/opportunities/jobs/"]'
      );
      const challenge = detectChallengePage(html, title);
      if (challenge) return { source: 'glints', status: 'blocked', jobs: [], message: challenge };

      const jobs = parseGlintsHtml(html).slice(0, query.maxResults ?? 30);
      return { source: 'glints', status: 'ok', jobs };
    } catch (err) {
      return { source: 'glints', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
