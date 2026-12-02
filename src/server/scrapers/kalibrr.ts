import * as cheerio from 'cheerio';
import type { RawJob, WorkMode } from '../../shared/types.js';
import {
  enrichJobsFromDetailPages,
  scrapePaginatedBrowserPages,
  withBrowserContext,
} from './browser.js';
import {
  extractJsonLdJobPosting,
  stripHtml,
  toIsoOrNull,
  type JobDetailEnrichment,
  type JobSourceAdapter,
} from './types.js';

const GENERIC_KALIBRR_LINK_TEXT = /^(view post|lihat lowongan|apply now|lamar)$/i;

interface KalibrrNextJob {
  id?: number | string;
  name?: string;
  slug?: string;
  companyName?: string;
  company?: string | { name?: string; code?: string };
  companyInfo?: { name?: string; code?: string };
  googleLocation?: {
    addressComponents?: {
      city?: string;
      region?: string;
      country?: string;
    };
  } | null;
  isWorkFromHome?: boolean;
  isHybrid?: boolean;
  baseSalary?: number | null;
  maximumSalary?: number | null;
  salaryCurrency?: string | null;
  description?: string | null;
  qualifications?: string | null;
  activationDate?: string | null;
  createdAt?: string | null;
  jobSdsSkills?: Array<{ name?: string | null }>;
}

function parseKalibrrNextData(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const rawNext = $('#__NEXT_DATA__').text();
  if (!rawNext) return [];

  try {
    const parsed = JSON.parse(rawNext) as {
      props?: { pageProps?: { jobs?: KalibrrNextJob[] } };
    };
    const list = parsed?.props?.pageProps?.jobs;
    if (!Array.isArray(list) || list.length === 0) return [];

    const jobs: RawJob[] = [];
    const seen = new Set<string>();

    for (const item of list) {
      const title = item.name?.trim();
      if (!item.id || !title) continue;

      const companyObj = typeof item.company === 'object' && item.company !== null ? item.company : undefined;
      const company = (
        item.companyName ||
        item.companyInfo?.name ||
        companyObj?.name ||
        'Unknown'
      ).trim();
      const companySlug =
        (typeof item.company === 'string' && item.company.trim() ? item.company.trim() : undefined) ||
        item.companyInfo?.code ||
        companyObj?.code ||
        'company';
      const jobSlug = item.slug?.trim() || 'job';
      const sourceUrl = `https://www.kalibrr.com/id-ID/c/${encodeURIComponent(companySlug)}/jobs/${item.id}/${encodeURIComponent(jobSlug)}`;
      if (seen.has(sourceUrl)) continue;
      seen.add(sourceUrl);

      const addr = item.googleLocation?.addressComponents;
      const locationRaw =
        [addr?.city, addr?.region, addr?.country]
          .map((part) => part?.trim())
          .filter(Boolean)
          .join(', ') || 'Indonesia';

      const workModeHint: WorkMode = item.isWorkFromHome
        ? 'remote_country'
        : item.isHybrid
          ? 'hybrid'
          : 'onsite';

      const salaryMin =
        typeof item.baseSalary === 'number' && item.baseSalary > 0 ? item.baseSalary : null;
      const salaryMax =
        typeof item.maximumSalary === 'number' && item.maximumSalary > 0 ? item.maximumSalary : null;
      const salaryCurrency =
        item.salaryCurrency?.trim() || (salaryMin || salaryMax ? 'IDR' : null);

      const descSections: string[] = [];
      if (item.description) {
        const cleanedDesc = stripHtml(item.description);
        if (cleanedDesc) descSections.push(cleanedDesc);
      }
      if (item.qualifications) {
        const cleanedQual = stripHtml(item.qualifications);
        if (cleanedQual) descSections.push(`## Qualifications\n\n${cleanedQual}`);
      }
      const description = descSections.join('\n\n') || `${title} at ${company} (${locationRaw})`;

      const tags = (item.jobSdsSkills ?? [])
        .map((s) => s?.name?.trim())
        .filter((s): s is string => Boolean(s));

      jobs.push({
        source: 'kalibrr',
        sourceUrl,
        title,
        company,
        locationRaw,
        workModeHint,
        salaryMin,
        salaryMax,
        salaryCurrency,
        description,
        tags,
        postedAt: toIsoOrNull(item.activationDate || item.createdAt),
      });
    }

    return jobs;
  } catch {
    return [];
  }
}

export function parseKalibrrHtml(html: string): RawJob[] {
  const fromNext = parseKalibrrNextData(html);
  if (fromNext.length > 0) return fromNext;

  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('[itemtype*="JobPosting"], div:has(> a[href*="/jobs/"])').each((_, el) => {
    const uniqueLinks = new Set(
      $(el)
        .find('a[href*="/jobs/"]')
        .map((__, a) => ($(a).attr('href') || '').split('#')[0]?.split('?')[0])
        .get()
        .filter(Boolean)
    );
    if (uniqueLinks.size !== 1) return;

    const pickValidLink = (selector: string) =>
      $(el)
        .find(selector)
        .filter((__, a) => {
          const text = $(a).text().trim();
          return text.length > 0 && !GENERIC_KALIBRR_LINK_TEXT.test(text);
        })
        .first();
    const itempropLink = pickValidLink('a[itemprop="title"]');
    const linkEl = itempropLink.length > 0 ? itempropLink : pickValidLink('a[href*="/jobs/"]');

    const rawHref = linkEl.attr('href');
    const title = linkEl.text().trim();
    const cleanHref = rawHref?.split('#')[0]?.split('?')[0];
    if (!cleanHref || !title || GENERIC_KALIBRR_LINK_TEXT.test(title)) return;
    const sourceUrl = cleanHref.startsWith('http')
      ? cleanHref
      : `https://www.kalibrr.com${cleanHref.startsWith('/') ? '' : '/'}${cleanHref}`;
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
      const slug = query.query
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

      return await withBrowserContext(
        ctx.settings,
        ctx.signal,
        async (context) => {
          const { blockedMessage, jobs } = await scrapePaginatedBrowserPages(context, ctx.signal, {
            maxPages: query.maxPages,
            maxResults: query.maxResults,
            waitSelector: 'a[href*="/jobs/"]',
            buildUrl: (pageNum) =>
              slug
                ? `https://www.kalibrr.com/id-ID/job-board/te/${encodeURIComponent(slug)}/co/Indonesia/${pageNum}`
                : `https://www.kalibrr.com/id-ID/home/co/Indonesia?page=${pageNum}`,
            parseHtml: parseKalibrrHtml,
          });
          if (blockedMessage) {
            return { source: 'kalibrr', status: 'blocked', jobs: [], message: blockedMessage };
          }

          const skipUrls = ctx.getEnrichedUrls?.(jobs.map((j) => j.sourceUrl)) ?? new Set<string>();
          const needsEnrichment = jobs.filter(
            (j) => !skipUrls.has(j.sourceUrl) && j.description.trim().length < 250
          );
          if (needsEnrichment.length > 0) {
            await enrichJobsFromDetailPages(context, needsEnrichment, ctx.signal, parseKalibrrDetailHtml, {
              skipUrls,
              maxToEnrich: 60,
              waitSelector: '[itemprop="description"], [class*="job-description"]',
            });
          }

          return { source: 'kalibrr', status: 'ok', jobs };
        },
        ctx.sharedBrowser
      );
    } catch (err) {
      return { source: 'kalibrr', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
