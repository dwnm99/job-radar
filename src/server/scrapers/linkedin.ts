import * as cheerio from 'cheerio';
import type { LinkedInRegion, RawJob } from '../../shared/types.js';
import { detectChallengePage } from './browser.js';
import {
  DEFAULT_USER_AGENT,
  decodeHtmlEntities,
  enrichJobsViaHttp,
  extractJsonLdJobPosting,
  politeDelay,
  stripHtml,
  toIsoOrNull,
  type JobDetailEnrichment,
  type JobSourceAdapter,
} from './types.js';

export interface LinkedInTarget {
  location: string;
  remoteOnly: boolean;
}

/**
 * Resolves LinkedIn search passes: explicit location override or configured region targets.
 */
export function buildLinkedInTargets(
  queryLocation: string | undefined,
  configuredRegions: LinkedInRegion[]
): LinkedInTarget[] {
  const explicit = queryLocation?.trim();
  if (explicit) {
    return [
      {
        location: explicit,
        remoteOnly: /^worldwide$/i.test(explicit),
      },
    ];
  }

  const regions =
    configuredRegions.length > 0
      ? Array.from(new Set(configuredRegions))
      : (['indonesia', 'worldwide_remote'] as LinkedInRegion[]);
  const targets: LinkedInTarget[] = [];
  for (const region of regions) {
    if (region === 'indonesia') targets.push({ location: 'Indonesia', remoteOnly: false });
    if (region === 'worldwide_remote') targets.push({ location: 'Worldwide', remoteOnly: true });
  }
  return targets.length > 0 ? targets : [{ location: 'Indonesia', remoteOnly: false }];
}

function cleanText(text: string): string {
  return decodeHtmlEntities(text).replace(/\s+/g, ' ').trim();
}

/**
 * Parses public LinkedIn `/jobs/search` result cards into canonicalized `RawJob` items.
 */
export function parseLinkedInSearchHtml(html: string, forceWorldwideRemote = false): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  $('.base-search-card, .job-search-card').each((_, el) => {
    const card = $(el);
    const cardUrn = (card.attr('data-entity-urn') || '').trim();
    const urn = /urn:li:jobPosting:/i.test(cardUrn)
      ? cardUrn
      : (card.find('[data-entity-urn*="jobPosting"]').first().attr('data-entity-urn') || '').trim();
    const linkHref = card.find('a.base-card__full-link, a[href*="/jobs/view/"]').first().attr('href') || '';
    const idMatch = urn.match(/urn:li:jobPosting:(\d+)/i) || linkHref.match(/(\d{6,})(?:\/|\?|#|$)/);
    const jobId = idMatch?.[1];
    if (!jobId) return;

    const sourceUrl = `https://www.linkedin.com/jobs/view/${jobId}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const title = cleanText(card.find('.base-search-card__title').first().text());
    if (!title) return;

    const company = cleanText(card.find('.base-search-card__subtitle').first().text()) || 'Unknown';
    const locationRaw =
      cleanText(card.find('.job-search-card__location').first().text()) ||
      (forceWorldwideRemote ? 'Worldwide' : 'Indonesia');
    const postedRaw = card.find('time').first().attr('datetime') || null;

    jobs.push({
      source: 'linkedin',
      sourceUrl,
      title,
      company,
      locationRaw,
      workModeHint: forceWorldwideRemote ? 'remote_worldwide' : undefined,
      description: `${title} at ${company}\nLocation: ${locationRaw}`,
      tags: [],
      postedAt: toIsoOrNull(postedRaw),
    });
  });

  return jobs;
}

/**
 * Parses public LinkedIn `/jobs/view/<id>` detail HTML, preferring complete JSON-LD over card markup.
 */
export function parseLinkedInDetailHtml(html: string): JobDetailEnrichment | null {
  const fromLd = extractJsonLdJobPosting(html);
  if (fromLd?.description && fromLd.description.length >= 120) {
    return fromLd;
  }

  const $ = cheerio.load(html);
  const markup = $('.show-more-less-html__markup, .description__text').first();
  const description = markup.length ? stripHtml(markup.html() || '') || null : null;

  if (description || fromLd) {
    return {
      description: description || fromLd?.description || null,
      company: fromLd?.company || null,
      postedAt: fromLd?.postedAt || null,
    };
  }
  return null;
}

export const linkedinAdapter: JobSourceAdapter = {
  id: 'linkedin',
  kind: 'api',
  async search(query, ctx) {
    const maxPages = Math.max(1, query.maxPages ?? 2);
    const targets = buildLinkedInTargets(query.location, ctx.settings.linkedinRegions);
    const allJobs: RawJob[] = [];
    const seenUrls = new Set<string>();
    let blockedReason: string | null = null;
    let partialNote: string | undefined;
    let stopSearching = false;

    const handleBlocked = (msg: string) => {
      stopSearching = true;
      if (allJobs.length > 0) {
        partialNote = msg;
      } else {
        blockedReason = msg;
      }
    };

    try {
      for (let targetIdx = 0; targetIdx < targets.length; targetIdx++) {
        if (ctx.signal.aborted || stopSearching) break;
        const target = targets[targetIdx]!;

        for (let page = 0; page < maxPages; page++) {
          if (ctx.signal.aborted) break;

          const url = new URL('https://www.linkedin.com/jobs/search');
          if (query.query.trim()) url.searchParams.set('keywords', query.query.trim());
          url.searchParams.set('location', target.location);
          if (target.remoteOnly) url.searchParams.set('f_WT', '2');
          if (page > 0) url.searchParams.set('start', String(page * 25));

          const res = await fetch(url.toString(), {
            signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
            headers: {
              'User-Agent': DEFAULT_USER_AGENT,
              Accept: 'text/html,application/xhtml+xml',
              'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
            },
          });

          if (res.status === 429 || res.status === 999 || res.status === 403) {
            handleBlocked(`LinkedIn rate limited (HTTP ${res.status})`);
            break;
          }
          if (!res.ok) {
            if (allJobs.length > 0) {
              stopSearching = true;
              break;
            }
            return { source: 'linkedin', status: 'error', jobs: [], message: `HTTP ${res.status}` };
          }

          const html = await res.text();
          const challenge = detectChallengePage(html, res.url);
          if (challenge) {
            handleBlocked(challenge);
            break;
          }

          const parsed = parseLinkedInSearchHtml(html, target.remoteOnly);
          let added = 0;
          for (const item of parsed) {
            if (!seenUrls.has(item.sourceUrl)) {
              seenUrls.add(item.sourceUrl);
              allJobs.push(item);
              added += 1;
            }
          }
          if (added === 0) break;
          if (page + 1 < maxPages) await politeDelay(1200, ctx.signal);
        }

        if (blockedReason && allJobs.length === 0) {
          return { source: 'linkedin', status: 'blocked', jobs: [], message: blockedReason };
        }
        if (!stopSearching && targetIdx + 1 < targets.length && !ctx.signal.aborted) {
          await politeDelay(1200, ctx.signal);
        }
      }

      if (allJobs.length > 0 && !stopSearching && !ctx.signal.aborted) {
        const skipUrls = ctx.getEnrichedUrls?.(allJobs.map((j) => j.sourceUrl)) ?? new Set<string>();
        // ponytail: enrich up to 25 new LinkedIn detail pages per query at concurrency 2 with 450ms pacing to avoid 429s
        await enrichJobsViaHttp(allJobs, ctx.signal, parseLinkedInDetailHtml, {
          skipUrls,
          maxToEnrich: 25,
          concurrency: 2,
          delayMs: 450,
          timeoutMs: 12_000,
        });
      }

      return { source: 'linkedin', status: 'ok', jobs: allJobs, message: partialNote };
    } catch (err) {
      if (allJobs.length > 0) {
        return { source: 'linkedin', status: 'ok', jobs: allJobs, message: partialNote };
      }
      return {
        source: 'linkedin',
        status: 'error',
        jobs: [],
        message: err instanceof Error ? err.message : String(err),
      };
    }
  },
};
