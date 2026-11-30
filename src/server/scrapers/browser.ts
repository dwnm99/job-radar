import fs from 'node:fs';
import { chromium, firefox, type Browser, type BrowserContext } from 'playwright-core';
import type { AppSettings, RawJob } from '../../shared/types.js';
import type { JobDetailEnrichment } from './types.js';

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

export async function withBrowserContext<T>(
  settings: AppSettings,
  signal: AbortSignal,
  fn: (context: BrowserContext) => Promise<T>
): Promise<T> {
  if (signal.aborted) {
    throw createAbortError();
  }
  const browser = await launchBrowser(settings);
  if (signal.aborted) {
    await browser.close().catch(() => {});
    throw createAbortError();
  }
  const onAbort = () => {
    void browser.close().catch(() => {});
  };
  signal.addEventListener('abort', onAbort, { once: true });

  try {
    const context = await browser.newContext({
      locale: 'id-ID',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });
    try {
      return await fn(context);
    } finally {
      await context.close().catch(() => {});
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
    await browser.close().catch(() => {});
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

export async function enrichJobsFromDetailPages(
  context: BrowserContext,
  jobs: RawJob[],
  signal: AbortSignal,
  parseDetail: (html: string) => JobDetailEnrichment | null,
  maxToEnrich = 15
): Promise<void> {
  // ponytail: enrich up to 15 detail pages per source with 3 concurrent tabs to keep local scrape latency fast
  const queue = jobs.slice(0, maxToEnrich);
  const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (queue.length > 0 && !signal.aborted) {
      const job = queue.shift();
      if (!job) break;
      const detailPage = await context.newPage();
      try {
        await detailPage.goto(job.sourceUrl, { waitUntil: 'domcontentloaded', timeout: 14_000 });
        const detailHtml = await detailPage.content();
        const detailTitle = await detailPage.title();
        if (detectChallengePage(detailHtml, detailTitle)) continue;

        const detail = parseDetail(detailHtml);
        if (!detail) continue;
        if (detail.description) job.description = detail.description;
        if (detail.company) job.company = detail.company;
        if (detail.postedAt && !job.postedAt) job.postedAt = detail.postedAt;
      } catch {
        // Keep card summary fallback when an individual detail page times out or errors
      } finally {
        await detailPage.close().catch(() => {});
      }
    }
  });
  await Promise.all(workers);
}
