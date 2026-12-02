import * as cheerio from 'cheerio';
import type { RawJob, WorkMode } from '../../shared/types.js';
import {
  enrichJobsFromDetailPages,
  scrapePaginatedBrowserPages,
  withBrowserContext,
} from './browser.js';
import {
  extractJsonLdJobDescription,
  stripHtml,
  toIsoOrNull,
  type JobSourceAdapter,
} from './types.js';

interface GlintsNextJob {
  id?: string;
  title?: string;
  workArrangementOption?: string;
  createdAt?: string;
  updatedAt?: string;
  educationLevel?: string;
  minYearsOfExperience?: number | null;
  maxYearsOfExperience?: number | null;
  company?: { name?: string; brandName?: string };
  country?: { name?: string };
  city?: { name?: string } | null;
  location?: {
    formattedName?: string;
    name?: string;
    parents?: Array<{ formattedName?: string; name?: string; level?: number }>;
  } | null;
  salaries?: Array<{ minAmount?: number; maxAmount?: number; CurrencyCode?: string }>;
  skills?: Array<{ skill?: { name?: string } }>;
}

function mapGlintsWorkMode(opt?: string): WorkMode | undefined {
  if (!opt) return undefined;
  const upper = opt.toUpperCase();
  if (upper === 'ONSITE') return 'onsite';
  if (upper === 'HYBRID') return 'hybrid';
  if (upper === 'REMOTE') return 'remote_country';
  return undefined;
}

function slugifyTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'job'
  );
}

function formatGlintsLocation(job: GlintsNextJob): string {
  const parts: string[] = [];
  if (job.city?.name) parts.push(job.city.name);
  if (job.location?.parents) {
    for (const p of job.location.parents) {
      const name = p.formattedName || p.name;
      if (name && !parts.includes(name)) parts.push(name);
    }
  }
  if (parts.length === 0) {
    const locName = job.location?.formattedName || job.location?.name;
    if (locName) parts.push(locName);
    if (job.country?.name && !parts.includes(job.country.name)) parts.push(job.country.name);
  }
  return parts.join(', ') || 'Indonesia';
}

function parseGlintsNextData(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const rawNext = $('#__NEXT_DATA__').text();
  if (!rawNext) return [];

  try {
    const parsed = JSON.parse(rawNext) as {
      props?: { pageProps?: { initialJobs?: { jobsInPage?: GlintsNextJob[] } } };
    };
    const list = parsed?.props?.pageProps?.initialJobs?.jobsInPage;
    if (!Array.isArray(list) || list.length === 0) return [];

    const jobs: RawJob[] = [];
    const seen = new Set<string>();

    for (const item of list) {
      if (!item.id || !item.title?.trim()) continue;
      const title = item.title.trim();
      const sourceUrl = `https://glints.com/id/opportunities/jobs/${slugifyTitle(title)}/${item.id}`;
      if (seen.has(sourceUrl)) continue;
      seen.add(sourceUrl);

      const company = (item.company?.name || item.company?.brandName || 'Unknown').trim();
      const locationRaw = formatGlintsLocation(item);
      const salary = item.salaries?.[0];
      const tags = (item.skills ?? [])
        .map((s) => s.skill?.name?.trim())
        .filter((s): s is string => Boolean(s));

      const summaryLines = [
        `${title} at ${company}`,
        `Location: ${locationRaw}`,
      ];
      if (typeof item.minYearsOfExperience === 'number') {
        const exp =
          typeof item.maxYearsOfExperience === 'number' && item.maxYearsOfExperience > item.minYearsOfExperience
            ? `${item.minYearsOfExperience}–${item.maxYearsOfExperience} years`
            : `${item.minYearsOfExperience}+ years`;
        summaryLines.push(`Experience: ${exp}`);
      }
      if (tags.length > 0) summaryLines.push(`Skills: ${tags.join(', ')}`);

      jobs.push({
        source: 'glints',
        sourceUrl,
        title,
        company,
        locationRaw,
        workModeHint: mapGlintsWorkMode(item.workArrangementOption),
        salaryMin: typeof salary?.minAmount === 'number' && salary.minAmount > 0 ? salary.minAmount : null,
        salaryMax: typeof salary?.maxAmount === 'number' && salary.maxAmount > 0 ? salary.maxAmount : null,
        salaryCurrency: salary?.CurrencyCode || (salary?.minAmount ? 'IDR' : null),
        description: summaryLines.join('\n'),
        tags,
        postedAt: toIsoOrNull(item.createdAt || item.updatedAt),
      });
    }

    return jobs;
  } catch {
    return [];
  }
}

export function parseGlintsDetailHtml(html: string): string | null {
  const fromLd = extractJsonLdJobDescription(html);
  if (fromLd) return fromLd;

  const $ = cheerio.load(html);
  const descEl = $(
    '[class*="JobDescriptionContainer"], [class*="DescriptionContainer"], [data-testid*="description"]'
  )
    .filter((_, el) => $(el).text().trim().length >= 80)
    .first();

  if (descEl.length > 0) {
    const cleaned = stripHtml(descEl.html() || '');
    if (cleaned) return cleaned;
  }
  return null;
}

function cleanGlintsHref(href: string): string {
  return href.split('#')[0]?.split('?')[0] || href;
}

export function parseGlintsHtml(html: string): RawJob[] {
  const fromNext = parseGlintsNextData(html);
  if (fromNext.length > 0) return fromNext;

  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('[data-testid="job-card"], [class*="JobcardContainer"], [class*="CompactJobCard-"], [class*="JobCard"]').each(
    (_, card) => {
      // Skip outer list wrappers that contain multiple distinct job links
      const uniqueJobHrefs = new Set(
        $(card)
          .find('a[href*="/opportunities/jobs/"]')
          .map((__, a) => cleanGlintsHref($(a).attr('href') || ''))
          .get()
          .filter(Boolean)
      );
      if (uniqueJobHrefs.size !== 1) return;

      const linkEl = $(card).find('a[href*="/opportunities/jobs/"]').first();
      const href = linkEl.attr('href');
      if (!href) return;
      const cleanHref = cleanGlintsHref(href);
      const sourceUrl = cleanHref.startsWith('http') ? cleanHref : `https://glints.com${cleanHref}`;
      if (seen.has(sourceUrl)) return;
      seen.add(sourceUrl);

      const title = linkEl.text().trim() || $(card).find('h2, h3').first().text().trim();
      const company =
        $(card).find('a[href*="/companies/"]').first().text().trim() ||
        $(card).find('[class*="Company"]').first().text().trim() ||
        'Unknown';
      const locationRaw =
        $(card).find('[data-testid="location"], [class*="Location"]').first().text().trim() || 'Indonesia';
      const cardText = stripHtml($(card).html() || '');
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
    }
  );

  return jobs;
}

export const glintsAdapter: JobSourceAdapter = {
  id: 'glints',
  kind: 'browser',
  async search(query, ctx) {
    try {
      const baseUrl = new URL('https://glints.com/id/opportunities/jobs/explore');
      if (query.query.trim()) baseUrl.searchParams.set('keyword', query.query.trim());
      baseUrl.searchParams.set('country', 'ID');
      baseUrl.searchParams.set('locationName', query.location?.trim() || 'All Cities/Provinces');

      return await withBrowserContext(
        ctx.settings,
        ctx.signal,
        async (context) => {
          const { blockedMessage, jobs } = await scrapePaginatedBrowserPages(context, ctx.signal, {
            maxPages: query.maxPages,
            maxResults: query.maxResults,
            waitSelector: 'a[href*="/opportunities/jobs/"]',
            buildUrl: (pageNum) => {
              const pageUrl = new URL(baseUrl.toString());
              if (pageNum > 1) pageUrl.searchParams.set('page', String(pageNum));
              return pageUrl.toString();
            },
            parseHtml: parseGlintsHtml,
          });
          if (blockedMessage) {
            return { source: 'glints', status: 'blocked', jobs: [], message: blockedMessage };
          }

          const skipUrls = ctx.getEnrichedUrls?.(jobs.map((j) => j.sourceUrl)) ?? new Set<string>();
          await enrichJobsFromDetailPages(
            context,
            jobs,
            ctx.signal,
            (detailHtml) => {
              const description = parseGlintsDetailHtml(detailHtml);
              return description ? { description } : null;
            },
            {
              skipUrls,
              maxToEnrich: 60,
              waitSelector:
                '[class*="JobDescriptionContainer"], [class*="DescriptionContainer"], [data-testid*="description"]',
            }
          );

          return { source: 'glints', status: 'ok', jobs };
        },
        ctx.sharedBrowser
      );
    } catch (err) {
      return { source: 'glints', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
