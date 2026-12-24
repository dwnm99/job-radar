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

const DATE_LIKE_TEXT_RE =
  /^(?:today|yesterday|just now|\d+\+?\s*(?:min(?:ute)?|hour|hr|day|d|week|wk|month|mo)s?\s*ago)$/i;

const DETAIL_SECTION_HEADING_RE =
  /^(?:job description|skills|preferred candidate|requirements|qualifications|responsibilities|about the (?:job|role))$/i;

function cleanInlineText(raw?: string | null): string {
  return (raw || '').replace(/\s+/g, ' ').trim();
}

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
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d{9,13}$/.test(trimmed)) {
    const epochIso = toIsoOrNull(Number(trimmed));
    if (epochIso) return epochIso;
  }

  const iso = toIsoOrNull(trimmed);
  if (iso) return iso;

  const lower = trimmed.toLowerCase();
  if (lower.includes('today') || lower.includes('just now')) {
    return new Date().toISOString();
  }
  const hoursMatch = lower.match(/(\d+)\s*h(?:our|r)?s?\s*ago/);
  if (hoursMatch) {
    const hours = Number(hoursMatch[1]);
    if (Number.isFinite(hours) && hours >= 0) {
      return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
    }
  }
  if (lower.includes('hour')) {
    return new Date().toISOString();
  }
  if (lower.includes('yesterday')) {
    return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  }
  const daysMatch = lower.match(/(\d+)\+?\s*d(?:ay)?s?\s*ago/);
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
    const title = cleanInlineText(titleEl.text());
    const cleanHref = rawHref?.split('#')[0]?.split('?')[0];
    if (!cleanHref || !title) return;

    const sourceUrl = cleanHref.startsWith('http')
      ? cleanHref
      : `https://www.bayt.com${cleanHref.startsWith('/') ? '' : '/'}${cleanHref}`;
    if (seen.has(sourceUrl)) return;
    seen.add(sourceUrl);

    const companyWrapper = card.find('.job-company-location-wrapper').not('.jb-label-location').first();
    const company =
      cleanInlineText(
        card.find('[data-js-company], .jb-company').first().text() ||
          companyWrapper.find('a.t-default, a, b, span').first().text() ||
          companyWrapper.text() ||
          card.find('.t-default a, .t-default b').first().text() ||
          card.find('img.jb-logo').attr('title')
      ) || 'Unknown';

    const fallbackMuteLoc = cleanInlineText(
      card
        .find('.t-mute .t-small, .t-mute')
        .not('.jb-date, .jb-date *, [data-automation-id="job-active-date"], [data-automation-jobactivedate]')
        .filter((__, node) => {
          const txt = cleanInlineText($(node).text());
          return txt.length > 0 && !DATE_LIKE_TEXT_RE.test(txt);
        })
        .first()
        .text()
    );
    const locationRaw =
      cleanInlineText(card.find('[data-js-location], .jb-label-location, .jb-loc').first().text()) ||
      fallbackMuteLoc ||
      'International';

    const salaryText =
      cleanInlineText(card.find('[data-js-salary], .jb-label-salary, .jb-salary').first().text()) ||
      undefined;

    const remoteTag = cleanInlineText(card.find('.jb-label-remote').first().text());
    const careerTag = cleanInlineText(card.find('.jb-label-careerlevel').first().text());
    const tags = [remoteTag, careerTag].filter(Boolean);

    let workModeHint: WorkMode | undefined;
    if (/hybrid/i.test(remoteTag)) {
      workModeHint = 'hybrid';
    } else if (/remote/i.test(remoteTag)) {
      workModeHint =
        locationRaw && !/^(?:international|worldwide|anywhere|global)$/i.test(locationRaw)
          ? 'remote_country'
          : 'remote_worldwide';
    } else if (/on-?site/i.test(remoteTag)) {
      workModeHint = 'onsite';
    }

    const descrEl = card.find('.jb-descr').first();
    let desc = '';
    if (descrEl.length > 0) {
      const cloned = descrEl.clone();
      cloned.find('span.t-ai').remove();
      desc = cleanInlineText(cloned.text()).replace(/^summary\s*:\s*/i, '').trim();
    }
    if (!desc) {
      desc = cleanInlineText(card.find('p').first().text()) || stripHtml(card.html() || '');
    }

    const timeEl = card.find('time').first();
    const epochAttr = card.find('[data-automation-jobactivedate]').first().attr('data-automation-jobactivedate');
    const dateText = card.find('[data-automation-id="job-active-date"], .jb-date').first().text().trim();
    const postedAt = parseBaytDate(
      timeEl.attr('datetime') || epochAttr || timeEl.text().trim() || dateText
    );

    jobs.push({
      source: 'bayt',
      sourceUrl,
      title,
      company,
      locationRaw,
      workModeHint,
      salaryText,
      description: desc,
      tags,
      postedAt,
    });
  });

  return jobs;
}

function extractBaytDomDescription($: cheerio.CheerioAPI): string | null {
  const direct = $('#job_description, [data-js-job-description], .job-description').first();
  if (direct.length > 0) {
    const text = stripHtml(direct.html() || '');
    if (text) return text;
  }

  // Bayt detail pages render Job description / Skills / Preferred Candidate inside headed cards or sections.
  const sections: string[] = [];
  const seenSections = new Set<string>();
  $('h2, h3').each((_, headingEl) => {
    const heading = cleanInlineText($(headingEl).text());
    if (!DETAIL_SECTION_HEADING_RE.test(heading)) return;
    const key = heading.toLowerCase();
    if (seenSections.has(key)) return;

    const parent = $(headingEl).parent();
    const clone = parent.clone();
    clone.find('h1, h2, h3, button, script, style, [data-js-job-alert], .alert, form').remove();
    let body = stripHtml(clone.html() || '');

    // If heading is followed by sibling content blocks outside its direct parent, collect siblings until next heading
    if (body.length < 40) {
      const siblingHtml: string[] = [];
      let cursor = $(headingEl).next();
      while (cursor.length > 0 && !cursor.is('h1, h2, h3')) {
        siblingHtml.push($.html(cursor));
        cursor = cursor.next();
      }
      if (siblingHtml.length > 0) {
        body = stripHtml(siblingHtml.join('\n'));
      }
    }

    if (body) {
      seenSections.add(key);
      sections.push(`## ${heading}\n\n${body}`);
    }
  });

  if (sections.length > 0) {
    return sections.join('\n\n');
  }

  const fallbackEl = $('.card-content div.t-break, .card-content p.t-break, .card-content section.t-break, .card-content .t-break')
    .filter((_, el) => !$(el).is('h1, h2, h3'))
    .first();
  if (fallbackEl.length > 0) {
    const text = stripHtml(fallbackEl.html() || '');
    if (text) return text;
  }

  return null;
}

function extractBaytDomCompany($: cheerio.CheerioAPI): string | null {
  const scope = $('#job_card, main, article, .card').first();
  const findIn = (sel: string) => (scope.length > 0 ? scope.find(sel) : $(sel));
  const companyWrapper = findIn('.job-company-location-wrapper').not('.jb-label-location').first();
  const candidate = cleanInlineText(
    findIn('[data-js-company], .jb-company').first().text() ||
      companyWrapper.find('a.t-default, a, b, span').first().text() ||
      companyWrapper.text() ||
      findIn('a.is-black[href*="/company/"], a[href*="/company/"]').first().text()
  );
  return candidate || null;
}

export function parseBaytDetailHtml(html: string): JobDetailEnrichment | null {
  const fromLd = extractJsonLdJobPosting(html);
  const $ = cheerio.load(html);
  const domDescription = extractBaytDomDescription($);
  const domCompany = extractBaytDomCompany($);

  const ldDesc = fromLd?.description?.trim() || null;
  const description =
    domDescription && (!ldDesc || domDescription.length > ldDesc.length)
      ? domDescription
      : ldDesc;
  const company = fromLd?.company || domCompany || undefined;
  const postedAt = fromLd?.postedAt ?? undefined;

  if (!description && !company && !postedAt && !fromLd) {
    return null;
  }

  const result: JobDetailEnrichment = {};
  if (description !== undefined && description !== null) result.description = description;
  if (company !== undefined) result.company = company;
  if (postedAt !== undefined) result.postedAt = postedAt;
  return result;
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
            waitSelector: '#job_description, [data-js-job-description], .job-description, .card-content .t-break',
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
