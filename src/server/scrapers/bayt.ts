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
  toIsoOrNull,
  type JobDetailEnrichment,
  type JobSourceAdapter,
} from './types.js';

const BAYT_COUNTRY_SLUGS: Array<[RegExp, string]> = [
  [/\b(united arab emirates|u\.a\.e\.?|uae|dubai|abu dhabi|sharjah)\b/i, 'uae'],
  [/\b(saudi arabia|ksa|riyadh|jeddah|dammam|khobar)\b/i, 'saudi-arabia'],
  [/\b(qatar|doha)\b/i, 'qatar'],
  [/\b(kuwait)\b/i, 'kuwait'],
  [/\b(bahrain|manama)\b/i, 'bahrain'],
  [/\b(oman|muscat)\b/i, 'oman'],
  [/\b(egypt|cairo|alexandria)\b/i, 'egypt'],
  [/\b(jordan|amman)\b/i, 'jordan'],
  [/\b(lebanon|beirut)\b/i, 'lebanon'],
  [/\b(morocco|casablanca|rabat)\b/i, 'morocco'],
  [/\b(india)\b/i, 'india'],
  [/\b(pakistan)\b/i, 'pakistan'],
];

export function resolveBaytCountrySlug(location?: string): string {
  const trimmed = (location || '').trim();
  if (!trimmed) return 'international';
  for (const [pattern, slug] of BAYT_COUNTRY_SLUGS) {
    if (pattern.test(trimmed)) return slug;
  }
  return 'international';
}

export function buildBaytSearchUrl(query: string, location?: string, pageNum = 1): string {
  const countrySlug = resolveBaytCountrySlug(location);
  const keywordSlug = query
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const baseUrl = keywordSlug
    ? `https://www.bayt.com/en/${countrySlug}/jobs/${encodeURIComponent(keywordSlug)}-jobs/`
    : `https://www.bayt.com/en/${countrySlug}/jobs/`;
  const url = new URL(baseUrl);
  if (pageNum > 1) {
    url.searchParams.set('page', String(pageNum));
  }
  return url.toString();
}

function parseBaytDate(raw?: string | null): string | null {
  if (!raw) return null;
  const iso = toIsoOrNull(raw);
  if (iso) return iso;
  const lower = raw.trim().toLowerCase();
  if (lower.includes('today') || lower.includes('just now') || lower.includes('hour')) {
    return new Date().toISOString();
  }
  if (lower.includes('yesterday')) {
    return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  }
  const daysMatch = lower.match(/(\d+)\s*d(?:ay)?s?\s*ago/);
  if (daysMatch) {
    const days = Number(daysMatch[1]);
    if (Number.isFinite(days) && days >= 0) {
      return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    }
  }
  return null;
}

export function parseBaytHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  const primaryCards = $('li[data-js-job]');
  const cards =
    primaryCards.length > 0
      ? primaryCards
      : $('article, li').filter((_, el) => $(el).find('a[href*="/jobs/"], a[href*="/job/"]').length > 0);

  cards.each((_, el) => {
    const card = $(el);
    const titleEl = card
      .find('h2 a[href*="/jobs/"], h2 a[href*="/job/"], a[href*="/jobs/"], a[href*="/job/"]')
      .filter((__, a) => $(a).text().trim().length > 0)
      .first();
    const rawHref = titleEl.attr('href');
    const title = titleEl.text().trim();
    const cleanHref = rawHref?.split('#')[0]?.split('?')[0];
    if (!cleanHref || !title) return;

    const sourceUrl = cleanHref.startsWith('http')
      ? cleanHref
      : `https://www.bayt.com${cleanHref.startsWith('/') ? '' : '/'}${cleanHref}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const company =
      card.find('[data-js-company], .jb-company, .t-default a, .t-default b').first().text().trim() ||
      'Unknown';
    const locationRaw =
      card.find('[data-js-location], .jb-loc, .t-mute .t-small, .t-mute').first().text().trim() ||
      'International';
    const salaryText =
      card.find('[data-js-salary], .jb-salary').first().text().trim() || undefined;
    const desc =
      card.find('.jb-descr, p').first().text().trim() || stripHtml(card.html() || '');
    const timeEl = card.find('time').first();
    const postedAt = parseBaytDate(
      timeEl.attr('datetime') ||
        timeEl.text().trim() ||
        card.find('[data-automation-id="job-active-date"], .jb-date').first().text().trim()
    );

    jobs.push({
      source: 'bayt',
      sourceUrl,
      title,
      company,
      locationRaw,
      salaryText,
      description: desc,
      tags: [],
      postedAt,
    });
  });

  return jobs;
}

export function parseBaytDetailHtml(html: string): JobDetailEnrichment | null {
  const fromLd = extractJsonLdJobPosting(html);
  if (fromLd?.description) return fromLd;

  const $ = cheerio.load(html);
  const descEl = $('#job_description, [data-js-job-description], .job-description, .card-content .t-break').first();
  const description = descEl.length ? stripHtml(descEl.html() || '') : null;
  if (description || fromLd) {
    return { ...(fromLd ?? {}), description: description || fromLd?.description || null };
  }
  return null;
}

export const baytAdapter: JobSourceAdapter = {
  id: 'bayt',
  kind: 'browser',
  async search(query, ctx) {
    try {
      return await withBrowserContext(
        ctx.settings,
        ctx.signal,
        async (context) => {
          const { blockedMessage, jobs } = await scrapePaginatedBrowserPages(context, ctx.signal, {
            maxPages: query.maxPages,
            maxResults: query.maxResults,
            waitSelector: 'li[data-js-job], a[href*="/jobs/"]',
            buildUrl: (pageNum) => buildBaytSearchUrl(query.query, query.location, pageNum),
            parseHtml: parseBaytHtml,
          });
          if (blockedMessage) {
            return { source: 'bayt', status: 'blocked', jobs: [], message: blockedMessage };
          }

          const skipUrls = ctx.getEnrichedUrls?.(jobs.map((j) => j.sourceUrl)) ?? new Set<string>();
          await enrichJobsFromDetailPages(context, jobs, ctx.signal, parseBaytDetailHtml, {
            skipUrls,
            maxToEnrich: 60,
            waitSelector: '#job_description, [data-js-job-description], .card-content .t-break',
          });

          return { source: 'bayt', status: 'ok', jobs };
        },
        ctx.sharedBrowser
      );
    } catch (err) {
      return { source: 'bayt', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
