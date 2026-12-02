import * as cheerio from 'cheerio';
import type { RawJob } from '../../shared/types.js';
import { detectChallengePage, enrichJobsFromDetailPages, withBrowserContext } from './browser.js';
import {
  enrichJobsViaHttp,
  extractJsonLdJobPosting,
  politeDelay,
  stripHtml,
  toIsoOrNull,
  type JobDetailEnrichment,
  type JobSourceAdapter,
} from './types.js';

const EMPLOYMENT_BADGE_PATTERN =
  /^(kontrak|penuh waktu|paruh waktu|full[- ]?time|part[- ]?time|magang|intern(?:ship)?|freelance|contract|on-?site|hybrid|remote|wfh|wfo|urgent)$/i;

function isLikelyCompanyText(text: string, title: string): boolean {
  const t = text.trim();
  if (!t || t === title) return false;
  if (EMPLOYMENT_BADGE_PATTERN.test(t)) return false;
  if (/^(?:rp\.?\s*\d|idr\s*\d|min\.\s*\d|rekruter\s+aktif|\d+\s*(?:tahun|years|hari|jam))/i.test(t)) {
    return false;
  }
  if (/^(?:on-?site|hybrid|remote|wfh)\s*[•·-]/i.test(t)) return false;
  return true;
}

export function parseDeallsHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('a[href*="/loker/"]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href || !href.includes('~')) return;
    const cleanHref = href.split('#')[0]?.split('?')[0] || href;
    const sourceUrl = cleanHref.startsWith('http') ? cleanHref : `https://dealls.com${cleanHref}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const title = $(el).find('h2, h3').first().text().trim();
    if (!title) return;

    const cardLines = stripHtml($(el).html() || '')
      .split('\n')
      .map((l) => l.replace(/^##\s+/, '').trim())
      .filter(Boolean);

    const spans = $(el)
      .find('span, p')
      .map((__, s) => $(s).text().trim())
      .get()
      .filter(Boolean);

    const company =
      cardLines.find((line) => isLikelyCompanyText(line, title)) ||
      spans.find((s) => isLikelyCompanyText(s, title)) ||
      'Unknown';

    const locationRaw =
      cardLines.find((s) => /jakarta|bandung|surabaya|yogya|bali|tangerang|bekasi|semarang|medan|remote|wfh|hybrid|on-?site|indonesia/i.test(s)) ||
      spans.find((s) => /jakarta|bandung|surabaya|yogya|bali|remote|wfh|hybrid|on-?site|indonesia/i.test(s)) ||
      'Indonesia';

    const salaryText =
      cardLines.find((s) => /(?:rp\.?\s*\d|idr\s*\d)/i.test(s)) ||
      spans.find((s) => /(?:rp|idr)/i.test(s));

    jobs.push({
      source: 'dealls',
      sourceUrl,
      title,
      company,
      locationRaw,
      salaryText,
      description: cardLines.join('\n'),
      tags: [],
      postedAt: null,
    });
  });

  return jobs;
}

export function parseDeallsDetailHtml(html: string): JobDetailEnrichment | null {
  const $ = cheerio.load(html);
  const jsonLd = extractJsonLdJobPosting(html);

  const rawNext = $('#__NEXT_DATA__').text();
  if (rawNext) {
    try {
      const nd = JSON.parse(rawNext) as {
        props?: {
          pageProps?: {
            dehydratedState?: {
              queries?: Array<{
                state?: {
                  data?: {
                    description?: string | null;
                    responsibilities?: string | null;
                    requirements?: string | null;
                    publishedAt?: string | null;
                    createdAt?: string | null;
                    company?: { name?: string | null };
                  };
                };
              }>;
            };
          };
        };
      };

      const queries = nd?.props?.pageProps?.dehydratedState?.queries ?? [];
      const jobData = queries.find((q) => q?.state?.data?.responsibilities || q?.state?.data?.requirements || q?.state?.data?.description)?.state?.data;

      if (jobData) {
        const sections: string[] = [];
        if (jobData.description) {
          const cleaned = stripHtml(jobData.description);
          if (cleaned) sections.push(cleaned);
        }
        if (jobData.responsibilities) {
          const cleaned = stripHtml(jobData.responsibilities);
          if (cleaned) sections.push(`## Responsibilities\n\n${cleaned}`);
        }
        if (jobData.requirements) {
          const cleaned = stripHtml(jobData.requirements);
          if (cleaned) sections.push(`## Requirements\n\n${cleaned}`);
        }

        const description = sections.join('\n\n') || jsonLd?.description || null;
        const company = jobData.company?.name?.trim() || jsonLd?.company || null;
        const postedAt = toIsoOrNull(jobData.publishedAt || jobData.createdAt) || jsonLd?.postedAt || null;

        if (description || company || postedAt) {
          return { description, company, postedAt };
        }
      }
    } catch {
      // Fall back to JSON-LD
    }
  }

  return jsonLd;
}

export const deallsAdapter: JobSourceAdapter = {
  id: 'dealls',
  kind: 'browser',
  async search(query, ctx) {
    try {
      const url = new URL('https://dealls.com/');
      if (query.query.trim()) url.searchParams.set('searchJob', query.query.trim());
      const maxPages = Math.max(1, query.maxPages ?? 1);

      return await withBrowserContext(
        ctx.settings,
        ctx.signal,
        async (context) => {
          const searchPage = await context.newPage();
          let html: string;
          let title: string;
          try {
            await searchPage.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 35_000 });
            await searchPage.waitForSelector('a[href*="/loker/"][href*="~"]', { timeout: 12_000 }).catch(() => {});
            title = await searchPage.title();
            html = await searchPage.content();

            const challenge = detectChallengePage(html, title);
            if (challenge) {
              return { source: 'dealls', status: 'blocked', jobs: [], message: challenge };
            }

            if (maxPages > 1 && !ctx.signal.aborted) {
              let prevCount = await searchPage.locator('a[href*="/loker/"][href*="~"]').count();
              for (let pageNum = 2; pageNum <= maxPages; pageNum++) {
                if (ctx.signal.aborted) break;
                try {
                  await searchPage.evaluate(() => {
                    window.scrollTo(0, document.body.scrollHeight);
                  });
                  const loadMoreBtn = searchPage
                    .locator('button:has-text("Muat Lebih Banyak"), button:has-text("Load More")')
                    .first();
                  if (await loadMoreBtn.isVisible().catch(() => false)) {
                    await loadMoreBtn.click().catch(() => {});
                  }
                  await politeDelay(1500, ctx.signal);
                  if (ctx.signal.aborted) break;

                  const nextTitle = await searchPage.title();
                  const nextHtml = await searchPage.content();
                  if (detectChallengePage(nextHtml, nextTitle)) break;

                  html = nextHtml;
                  const nextCount = await searchPage.locator('a[href*="/loker/"][href*="~"]').count();
                  if (nextCount <= prevCount) break;
                  prevCount = nextCount;
                  if (typeof query.maxResults === 'number' && query.maxResults > 0 && nextCount >= query.maxResults) {
                    break;
                  }
                } catch {
                  break;
                }
              }
            }
          } finally {
            await searchPage.close().catch(() => {});
          }

          const parsed = parseDeallsHtml(html);
          const jobs =
            typeof query.maxResults === 'number' && query.maxResults > 0
              ? parsed.slice(0, query.maxResults)
              : parsed;

          const skipUrls = ctx.getEnrichedUrls?.(jobs.map((j) => j.sourceUrl)) ?? new Set<string>();
          const fallbackJobs = await enrichJobsViaHttp(jobs, ctx.signal, parseDeallsDetailHtml, {
            skipUrls,
            maxToEnrich: 60,
            concurrency: 3,
            delayMs: 250,
          });
          if (fallbackJobs.length > 0 && !ctx.signal.aborted) {
            // Include visible main/h1 alongside script#__NEXT_DATA__ because Playwright's waitForSelector defaults to visible
            await enrichJobsFromDetailPages(context, fallbackJobs, ctx.signal, parseDeallsDetailHtml, {
              skipUrls,
              maxToEnrich: 30,
              waitSelector: 'main, h1, script#__NEXT_DATA__',
            });
          }

          return { source: 'dealls', status: 'ok', jobs };
        },
        ctx.sharedBrowser
      );
    } catch (err) {
      return { source: 'dealls', status: 'error', jobs: [], message: (err as Error).message };
    }
  },
};
