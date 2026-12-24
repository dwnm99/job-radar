import fs from 'node:fs';
import { chromium, firefox, type Browser, type BrowserContext, type Page } from 'playwright-core';
import type { AppSettings, RawJob } from '../../shared/types.js';
import { DEFAULT_USER_AGENT, politeDelay, type JobDetailEnrichment } from './types.js';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ...(process.env.LOCALAPPDATA
    ? [`${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`]
    : []),
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

const FIREFOX_CANDIDATES = [
  'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
  'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe',
  '/usr/bin/firefox',
  '/Applications/Firefox.app/Contents/MacOS/firefox',
];

export function detectLocalBrowsers(): { chrome: string | null; firefox: string | null } {
  const chrome = CHROME_CANDIDATES.find((p) => p && fs.existsSync(p)) ?? null;
  const firefoxPath = FIREFOX_CANDIDATES.find((p) => p && fs.existsSync(p)) ?? null;
  return { chrome, firefox: firefoxPath };
}

export function detectChallengePage(html: string, title = ''): string | null {
  const combined = `${title} ${html.slice(0, 6000)}`.toLowerCase();
  if (/just a moment|cf-turnstile|attention required! \| cloudflare|checking your browser/i.test(combined)) {
    return 'Blocked by Cloudflare verification challenge (skipped without bypassing)';
  }
  if (/g-recaptcha|h-captcha|verify you are human|are you a robot/i.test(combined)) {
    return 'Blocked by CAPTCHA verification (skipped without bypassing)';
  }
  if (/authwall|\/uas\/login|sign in to view more jobs|security verification \| linkedin/i.test(combined)) {
    return 'Blocked by login/authwall prompt (skipped without bypassing)';
  }
  return null;
}

async function launchBrowser(settings: AppSettings): Promise<Browser> {
  const detected = detectLocalBrowsers();
  const customPath = settings.browserExecutablePath.trim();

  if (settings.browser === 'firefox') {
    const executablePath = customPath || detected.firefox;
    if (!executablePath) {
      throw new Error('Firefox executable not found. Configure a custom path in Settings or switch to Chrome.');
    }
    return firefox.launch({ executablePath, headless: settings.headless });
  }

  const executablePath = customPath || detected.chrome;
  if (!executablePath) {
    throw new Error('Chrome executable not found. Configure a custom path in Settings or switch to Firefox.');
  }
  return chromium.launch({ executablePath, headless: settings.headless });
}

function createAbortError(): DOMException {
  return new DOMException('Scrape aborted', 'AbortError');
}

export async function launchSharedBrowser(settings: AppSettings, signal: AbortSignal): Promise<Browser> {
  if (signal.aborted) {
    throw createAbortError();
  }
  const browser = await launchBrowser(settings);
  if (signal.aborted) {
    await browser.close().catch(() => {});
    throw createAbortError();
  }
  return browser;
}

export async function withBrowserContext<T>(
  settings: AppSettings,
  signal: AbortSignal,
  fn: (context: BrowserContext) => Promise<T>,
  sharedBrowser?: Browser
): Promise<T> {
  if (signal.aborted) {
    throw createAbortError();
  }
  const ownsBrowser = !sharedBrowser;
  const browser = sharedBrowser ?? (await launchSharedBrowser(settings, signal));
  const onBrowserAbort = () => {
    if (ownsBrowser) void browser.close().catch(() => {});
  };
  if (ownsBrowser) {
    signal.addEventListener('abort', onBrowserAbort, { once: true });
  }

  try {
    const context = await browser.newContext({
      locale: 'id-ID',
      userAgent: DEFAULT_USER_AGENT,
    });
    let closeContextPromise: Promise<void> | null = null;
    const closeContext = () => {
      if (!closeContextPromise) {
        closeContextPromise = context.close().catch(() => {});
      }
      return closeContextPromise;
    };
    if (signal.aborted) {
      await closeContext();
      throw createAbortError();
    }
    const onContextAbort = () => {
      void closeContext();
    };
    signal.addEventListener('abort', onContextAbort, { once: true });
    try {
      return await fn(context);
    } finally {
      signal.removeEventListener('abort', onContextAbort);
      await closeContext();
    }
  } finally {
    if (ownsBrowser) {
      signal.removeEventListener('abort', onBrowserAbort);
      await browser.close().catch(() => {});
    }
  }
}

export async function fetchRenderedHtml(
  url: string,
  settings: AppSettings,
  signal: AbortSignal,
  waitSelector?: string
): Promise<{ html: string; title: string }> {
  return withBrowserContext(settings, signal, async (context) => {
    const page = await context.newPage();
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35_000 });
      if (waitSelector) {
        await page.waitForSelector(waitSelector, { timeout: 10_000 }).catch(() => {});
      } else {
        await page.waitForTimeout(2500);
      }
      const title = await page.title();
      const html = await page.content();
      return { html, title };
    } finally {
      await page.close().catch(() => {});
    }
  });
}

export interface BrowserEnrichOptions {
  skipUrls?: Set<string>;
  maxToEnrich?: number;
  concurrency?: number;
  waitSelector?: string;
  timeoutMs?: number;
}

export async function enrichJobsFromDetailPages(
  context: BrowserContext,
  jobs: RawJob[],
  signal: AbortSignal,
  parseDetail: (html: string) => JobDetailEnrichment | null,
  optionsOrMax: number | BrowserEnrichOptions = 60
): Promise<void> {
  const opts: BrowserEnrichOptions =
    typeof optionsOrMax === 'number' ? { maxToEnrich: optionsOrMax } : optionsOrMax;
  const skipUrls = opts.skipUrls ?? new Set<string>();
  const maxToEnrich = opts.maxToEnrich ?? 60;
  const concurrency = Math.max(1, opts.concurrency ?? 3);
  const timeoutMs = opts.timeoutMs ?? 15_000;

  // ponytail: cap un-cached browser detail fetches at 60 per query with 3 concurrent tabs to keep personal-PC RAM bounded
  if (signal.aborted || maxToEnrich <= 0) return;
  const queue = jobs.filter((j) => !skipUrls.has(j.sourceUrl)).slice(0, maxToEnrich);
  if (queue.length === 0) return;

  let consecutiveChallenges = 0;
  let challengeBailout = false;

  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length > 0 && !signal.aborted && !challengeBailout) {
      const job = queue.shift();
      if (!job) break;
      let detailPage: Page | undefined;
      try {
        detailPage = await context.newPage();
        await detailPage.goto(job.sourceUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
        if (signal.aborted) break;

        // Fail fast on obvious challenge pages (e.g. Cloudflare "Just a moment...") before waiting on waitSelector
        const initialTitle = await detailPage.title().catch(() => '');
        if (detectChallengePage('', initialTitle)) {
          consecutiveChallenges += 1;
          if (consecutiveChallenges >= 3) challengeBailout = true;
          continue;
        }

        if (opts.waitSelector) {
          await detailPage.waitForSelector(opts.waitSelector, { timeout: 6_000 }).catch(() => {});
          if (signal.aborted) break;
        }
        const detailHtml = await detailPage.content();
        const detailTitle = await detailPage.title();
        if (detectChallengePage(detailHtml, detailTitle)) {
          consecutiveChallenges += 1;
          if (consecutiveChallenges >= 3) challengeBailout = true;
          continue;
        }

        consecutiveChallenges = 0;
        const detail = parseDetail(detailHtml);
        if (!detail) continue;
        if (detail.description) job.description = detail.description;
        if (detail.company) job.company = detail.company;
        if (detail.postedAt && !job.postedAt) job.postedAt = detail.postedAt;
      } catch {
        // Keep card summary fallback when an individual detail page times out or errors
      } finally {
        await detailPage?.close().catch(() => {});
      }
    }
  });
  await Promise.all(workers);
}

export interface PaginatedBrowserScrapeOptions {
  maxPages?: number;
  maxResults?: number;
  waitSelector: string;
  delayMs?: number;
  buildUrl: (pageNum: number) => string;
  parseHtml: (html: string) => RawJob[];
}

/**
 * Collects deduplicated jobs across `1..maxPages` Playwright pages, stopping early on
 * abort, empty pages, or page 2+ challenge/navigation errors without discarding page 1+.
 */
export async function scrapePaginatedBrowserPages(
  context: BrowserContext,
  signal: AbortSignal,
  options: PaginatedBrowserScrapeOptions
): Promise<{ blockedMessage?: string; jobs: RawJob[] }> {
  const maxPages = Math.max(1, options.maxPages ?? 1);
  const delayMs = options.delayMs ?? 800;
  const maxResults =
    typeof options.maxResults === 'number' && options.maxResults > 0 ? options.maxResults : undefined;
  const jobs: RawJob[] = [];
  const seenUrls = new Set<string>();

  for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
    if (signal.aborted) break;
    if (pageNum > 1) {
      await politeDelay(delayMs, signal);
      if (signal.aborted) break;
    }

    const pageUrl = options.buildUrl(pageNum);
    const searchPage = await context.newPage();
    let html: string;
    let title: string;
    try {
      await searchPage.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 35_000 });
      await searchPage.waitForSelector(options.waitSelector, { timeout: 10_000 }).catch(() => {});
      title = await searchPage.title();
      html = await searchPage.content();
    } catch (err) {
      if (pageNum === 1) throw err;
      break;
    } finally {
      await searchPage.close().catch(() => {});
    }

    if (signal.aborted) break;

    const challenge = detectChallengePage(html, title);
    if (challenge) {
      if (pageNum === 1) {
        return { blockedMessage: challenge, jobs: [] };
      }
      break;
    }

    const pageJobs = options.parseHtml(html);
    let added = 0;
    for (const job of pageJobs) {
      if (seenUrls.has(job.sourceUrl)) continue;
      seenUrls.add(job.sourceUrl);
      jobs.push(job);
      added++;
    }

    if (added === 0) break;
    if (maxResults && jobs.length >= maxResults) break;
  }

  return {
    jobs: maxResults ? jobs.slice(0, maxResults) : jobs,
  };
}
