import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import {
  enrichJobsFromDetailPages,
  scrapePaginatedBrowserPages,
  withBrowserContext,
} from './browser.js';
import {
  enrichJobsViaHttp,
  extractJsonLdJobPosting,
  stripHtml,
  type JobDetailEnrichment,
  type JobSourceAdapter,
} from './types.js';

const SKIP_TEXT_PATTERN =
  /^(dipromosikan|hari ini|kemarin|minimal\s|dapat dinegosiasikan|rp[\s\u00a0]*\d|\d+\s*(?:hari|jam|minggu|bulan)\s*lalu|\d+\s+[a-z]{3}\s+\d{4})$/i;

const KITALULUS_LOCATION_TERMS =
  'jakarta|bandung|surabaya|medan|semarang|makassar|yogyakarta|bali|tangerang|bekasi|depok|bogor|malang|batam|palembang|remote|wfh|hybrid|indonesia';
const LOCATION_PREFIX_PATTERN = new RegExp(`^(?:${KITALULUS_LOCATION_TERMS})\\b`, 'i');
const LOCATION_MATCH_PATTERN = new RegExp(`\\b(?:${KITALULUS_LOCATION_TERMS})\\b`, 'i');

export function parseKitaLulusHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('a[href*="/lowongan/detail/"]').each((_, el) => {
    const rawHref = $(el).attr('href');
    if (!rawHref) return;
    const cleanHref = rawHref.split('#')[0]?.split('?')[0] || rawHref;
    const sourceUrl = cleanHref.startsWith('http') ? cleanHref : `https://www.kitalulus.com${cleanHref}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const title = $(el).find('h2, h3, h4').first().text().trim();
    if (!title) return;

    const lines = $(el)
      .find('p, span')
      .map((__, node) => $(node).text().replace(/\u00a0/g, ' ').trim())
      .get()
      .filter((t) => t && t !== title);

    const company =
      lines.find((t) => !SKIP_TEXT_PATTERN.test(t) && !LOCATION_PREFIX_PATTERN.test(t)) || 'Unknown';

    const locationRaw = lines.find((t) => LOCATION_MATCH_PATTERN.test(t)) || 'Indonesia';

    const salaryText = lines.find((t) => /rp\s*\d/i.test(t));

    jobs.push({
      source: 'kitalulus',
      sourceUrl,
      title,
      company,
      locationRaw,
      salaryText,
      description: [title, company, ...lines].join('\n'),
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export function parseKitaLulusDetailHtml(html: string): JobDetailEnrichment | null {
  const fromLd = extractJsonLdJobPosting(html);
  if (fromLd?.description) return fromLd;

  const $ = cheerio.load(html);
  const descEl = $('[class*="description"], main article, section').filter((_, el) => $(el).text().trim().length >= 120).first();
  const description = descEl.length ? stripHtml(descEl.html() || '') : null;
  if (description || fromLd) {
    return { ...fromLd, description: description || fromLd?.description || null };
  }
  return null;
}

export const kitalulusAdapter: JobSourceAdapter = {
  id: 'kitalulus',
  kind: 'browser',
  async search(query, ctx) {
    const maxPages = Math.max(1, query.maxPages ?? 2);
    try {
      return await withBrowserContext(
        ctx.settings,
        ctx.signal,
        async (context) => {
          const { blockedMessage, jobs } = await scrapePaginatedBrowserPages(context, ctx.signal, {
            maxPages,
            maxResults: query.maxResults,
            waitSelector: 'a[href*="/lowongan/detail/"]',
            delayMs: 900,
            buildUrl: (pageNum) => {
              const url = new URL('https://www.kitalulus.com/lowongan');
              if (query.query.trim()) url.searchParams.set('keyword', query.query.trim());
              if (pageNum > 1) url.searchParams.set('page', String(pageNum));
              return url.toString();
            },
            parseHtml: parseKitaLulusHtml,
          });
          if (blockedMessage) {
            return { source: 'kitalulus', status: 'blocked', jobs: [], message: blockedMessage };
          }

          const skipUrls = ctx.getEnrichedUrls?.(jobs.map((j) => j.sourceUrl)) ?? new Set<string>();
          const fallback = await enrichJobsViaHttp(jobs, ctx.signal, parseKitaLulusDetailHtml, {
            skipUrls,
            maxToEnrich: 60,
            concurrency: 3,
            delayMs: 250,
          });
          if (fallback.length > 0 && !ctx.signal.aborted) {
            await enrichJobsFromDetailPages(context, fallback, ctx.signal, parseKitaLulusDetailHtml, {
              skipUrls,
              maxToEnrich: 20,
            });
          }

          return { source: 'kitalulus', status: 'ok', jobs };
        },
        ctx.sharedBrowser
      );
    } catch (err) {
      return { source: 'kitalulus', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
