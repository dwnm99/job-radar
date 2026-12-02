import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { createDatabase } from '../src/server/db/database.js';
import { createRepositories } from '../src/server/db/repositories.js';
import { ScrapeCoordinator } from '../src/server/services/scrape-coordinator.js';
import {
  detectChallengePage,
  enrichJobsFromDetailPages,
  launchSharedBrowser,
  withBrowserContext,
} from '../src/server/scrapers/browser.js';
import {
  DEFAULT_USER_AGENT,
  enrichJobsViaHttp,
  politeDelay,
  type JobSourceAdapter,
} from '../src/server/scrapers/types.js';
import { ALL_SOURCES, type AppSettings, type RawJob, type SourceId } from '../src/shared/types.js';

function makeStubRegistry(overrides: Partial<Record<SourceId, JobSourceAdapter>>): Record<SourceId, JobSourceAdapter> {
  const reg = {} as Record<SourceId, JobSourceAdapter>;
  for (const id of ALL_SOURCES) {
    reg[id] = overrides[id] ?? {
      id,
      kind: 'api',
      async search() {
        return { source: id, status: 'ok', jobs: [] };
      },
    };
  }
  return reg;
}

function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    browser: 'chrome',
    browserExecutablePath: '',
    headless: true,
    enabledSources: [...ALL_SOURCES],
    watchlistKeywords: ['software engineer'],
    liveSearchMaxPages: 2,
    updateDbMaxPages: 3,
    linkedinRegions: ['indonesia', 'worldwide_remote'],
    ...overrides,
  };
}

function makeJob(overrides: Partial<RawJob> = {}): RawJob {
  return {
    source: 'glints',
    sourceUrl: 'https://example.com/jobs/1',
    title: 'Software Engineer',
    company: 'Acme Corp',
    locationRaw: 'Jakarta',
    description: 'Short card summary',
    tags: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ScrapeCoordinator Phase 2 lifecycle', () => {
  it('launches a single shared browser once per run across multiple keywords and browser sources, and closes it on completion', async () => {
    const db = createDatabase(':memory:');
    try {
      const repos = createRepositories(db);
      repos.updateSettings({
        enabledSources: ['glints', 'jobstreet', 'remotive'],
        watchlistKeywords: ['data analyst', 'software engineer'],
        updateDbMaxPages: 3,
      });

      const closeMock = vi.fn().mockResolvedValue(undefined);
      const fakeBrowser = { close: closeMock } as unknown as Browser;
      const launchMock = vi.fn().mockResolvedValue(fakeBrowser);

      const seenBrowsers: Array<Browser | undefined> = [];
      const seenMaxPages: number[] = [];
      const seenCacheRefs = new Set<unknown>();

      const registry = makeStubRegistry({
        glints: {
          id: 'glints',
          kind: 'browser',
          async search(q, ctx) {
            seenBrowsers.push(ctx.sharedBrowser);
            seenMaxPages.push(q.maxPages ?? 0);
            return { source: 'glints', status: 'ok', jobs: [] };
          },
        },
        jobstreet: {
          id: 'jobstreet',
          kind: 'browser',
          async search(q, ctx) {
            seenBrowsers.push(ctx.sharedBrowser);
            seenMaxPages.push(q.maxPages ?? 0);
            return { source: 'jobstreet', status: 'ok', jobs: [] };
          },
        },
        remotive: {
          id: 'remotive',
          kind: 'api',
          async search(_q, ctx) {
            seenCacheRefs.add(ctx.feedCache);
            return { source: 'remotive', status: 'ok', jobs: [] };
          },
        },
      });

      const coordinator = new ScrapeCoordinator(repos, registry, launchMock);
      coordinator.startUpdateDb();

      await vi.waitFor(() => {
        expect(coordinator.getActiveRun()).toBeNull();
      });

      expect(launchMock).toHaveBeenCalledTimes(1);
      expect(closeMock).toHaveBeenCalledTimes(1);
      expect(seenBrowsers).toHaveLength(4);
      expect(seenBrowsers.every((b) => b === fakeBrowser)).toBe(true);
      expect(seenMaxPages).toEqual([3, 3, 3, 3]);
      expect(seenCacheRefs.size).toBe(1);
    } finally {
      db.close();
    }
  });

  it('does not launch any browser when only API sources are enabled and passes liveSearchMaxPages on live search', async () => {
    const db = createDatabase(':memory:');
    try {
      const repos = createRepositories(db);
      repos.updateSettings({
        enabledSources: ['linkedin', 'himalayas'],
        liveSearchMaxPages: 4,
      });

      const launchMock = vi.fn();
      let observedMaxPages = 0;
      let observedMaxResults = 0;
      let observedLocation: string | undefined;
      let hasUrlHelper = false;

      const registry = makeStubRegistry({
        linkedin: {
          id: 'linkedin',
          kind: 'api',
          async search(q, ctx) {
            observedMaxPages = q.maxPages ?? 0;
            observedMaxResults = q.maxResults ?? 0;
            observedLocation = q.location;
            hasUrlHelper = typeof ctx.getEnrichedUrls === 'function';
            return { source: 'linkedin', status: 'ok', jobs: [] };
          },
        },
      });

      const coordinator = new ScrapeCoordinator(repos, registry, launchMock);
      coordinator.startLiveSearch({ query: 'data analyst', location: 'Singapore' });

      await vi.waitFor(() => {
        expect(coordinator.getActiveRun()).toBeNull();
      });

      expect(launchMock).not.toHaveBeenCalled();
      expect(observedMaxPages).toBe(4);
      expect(observedMaxResults).toBe(120);
      expect(observedLocation).toBe('Singapore');
      expect(hasUrlHelper).toBe(true);
    } finally {
      db.close();
    }
  });

  it('flags LinkedIn authwall and login redirect pages in detectChallengePage', () => {
    expect(detectChallengePage('<html><body>authwall sign in to linkedin</body></html>', 'Sign In | LinkedIn')).not.toBeNull();
    expect(detectChallengePage('<html><body><form action="/uas/login"></form></body></html>', 'LinkedIn')).not.toBeNull();
    expect(detectChallengePage('<html><body>Sign in to view more jobs</body></html>', 'Jobs')).not.toBeNull();
    expect(detectChallengePage('<html><body>Verify</body></html>', 'Security Verification | LinkedIn')).not.toBeNull();
  });

  it('marks browser sources as error when browser launch fails while API sources complete cleanly', async () => {
    const db = createDatabase(':memory:');
    try {
      const repos = createRepositories(db);
      repos.updateSettings({
        enabledSources: ['glints', 'jobstreet', 'remotive'],
        watchlistKeywords: ['backend engineer'],
      });

      const launchMock = vi.fn().mockRejectedValue(new Error('Chrome executable not found'));

      const registry = makeStubRegistry({
        glints: {
          id: 'glints',
          kind: 'browser',
          async search() {
            throw new Error('Should not run when browser launch fails');
          },
        },
        jobstreet: {
          id: 'jobstreet',
          kind: 'browser',
          async search() {
            throw new Error('Should not run when browser launch fails');
          },
        },
        remotive: {
          id: 'remotive',
          kind: 'api',
          async search() {
            return {
              source: 'remotive',
              status: 'ok',
              jobs: [
                makeJob({
                  source: 'remotive',
                  sourceUrl: 'https://remotive.com/jobs/101',
                  title: 'Backend Engineer',
                  company: 'RemoteCo',
                  locationRaw: 'Worldwide',
                  description: 'Node.js and PostgreSQL role. '.repeat(12),
                }),
              ],
            };
          },
        },
      });

      const coordinator = new ScrapeCoordinator(repos, registry, launchMock);
      const run = coordinator.startUpdateDb();

      await vi.waitFor(() => {
        expect(coordinator.getActiveRun()).toBeNull();
      });

      const savedRun = repos.listScrapeRuns(10).find((r) => r.id === run.id);
      expect(savedRun?.status).toBe('completed');
      expect(savedRun?.jobsFound).toBe(1);
      expect(savedRun?.sources.find((s) => s.source === 'remotive')?.status).toBe('ok');
      expect(savedRun?.sources.find((s) => s.source === 'glints')).toMatchObject({
        status: 'error',
        message: 'Chrome executable not found',
      });
      expect(savedRun?.sources.find((s) => s.source === 'jobstreet')).toMatchObject({
        status: 'error',
        message: 'Chrome executable not found',
      });
    } finally {
      db.close();
    }
  });

  it('closes shared browser immediately on mid-run cancel without unhandled rejections', async () => {
    const db = createDatabase(':memory:');
    try {
      const repos = createRepositories(db);
      repos.updateSettings({
        enabledSources: ['glints'],
      });

      const closeMock = vi.fn().mockResolvedValue(undefined);
      const fakeBrowser = { close: closeMock } as unknown as Browser;
      const launchMock = vi.fn().mockResolvedValue(fakeBrowser);

      let adapterStartedResolve: (() => void) | undefined;
      const adapterStarted = new Promise<void>((resolve) => {
        adapterStartedResolve = resolve;
      });

      const registry = makeStubRegistry({
        glints: {
          id: 'glints',
          kind: 'browser',
          async search(_q, ctx) {
            adapterStartedResolve?.();
            await new Promise<void>((resolve) => {
              ctx.signal.addEventListener('abort', () => resolve(), { once: true });
            });
            return { source: 'glints', status: 'ok', jobs: [] };
          },
        },
      });

      const coordinator = new ScrapeCoordinator(repos, registry, launchMock);
      const run = coordinator.startLiveSearch({ query: 'typescript' });

      await adapterStarted;
      expect(coordinator.cancelCurrent()).toBe(true);

      expect(closeMock).toHaveBeenCalledTimes(1);
      expect(coordinator.getActiveRun()).toBeNull();
      const savedRun = repos.listScrapeRuns(10).find((r) => r.id === run.id);
      expect(savedRun?.status).toBe('cancelled');
    } finally {
      db.close();
    }
  });

  it('closes leaked browser handle and avoids unhandled rejections when cancelled while browser launch is pending', async () => {
    const db = createDatabase(':memory:');
    try {
      const repos = createRepositories(db);
      repos.updateSettings({
        enabledSources: ['glints'],
      });

      const closeMock = vi.fn().mockResolvedValue(undefined);
      const fakeBrowser = { close: closeMock } as unknown as Browser;
      let resolveLaunch!: (browser: Browser) => void;
      const launchMock = vi.fn().mockImplementation(
        () =>
          new Promise<Browser>((resolve) => {
            resolveLaunch = resolve;
          })
      );

      let adapterCalled = false;
      const registry = makeStubRegistry({
        glints: {
          id: 'glints',
          kind: 'browser',
          async search() {
            adapterCalled = true;
            return { source: 'glints', status: 'ok', jobs: [] };
          },
        },
      });

      const coordinator = new ScrapeCoordinator(repos, registry, launchMock);
      coordinator.startLiveSearch({ query: 'go' });

      await vi.waitFor(() => {
        expect(launchMock).toHaveBeenCalledTimes(1);
      });

      expect(coordinator.cancelCurrent()).toBe(true);
      resolveLaunch(fakeBrowser);

      await vi.waitFor(() => {
        expect(closeMock).toHaveBeenCalledTimes(1);
      });
      expect(adapterCalled).toBe(false);
    } finally {
      db.close();
    }
  });
});

describe('Browser & HTTP scraper helpers', () => {
  it('reuses sharedBrowser in withBrowserContext without closing the shared browser', async () => {
    const closeContext = vi.fn().mockResolvedValue(undefined);
    const closeBrowser = vi.fn().mockResolvedValue(undefined);
    const fakeContext = { close: closeContext } as unknown as BrowserContext;
    const newContext = vi.fn().mockResolvedValue(fakeContext);
    const sharedBrowser = { newContext, close: closeBrowser } as unknown as Browser;

    const ac = new AbortController();
    const result = await withBrowserContext(
      makeSettings(),
      ac.signal,
      async (ctx) => {
        expect(ctx).toBe(fakeContext);
        return 42;
      },
      sharedBrowser
    );

    expect(result).toBe(42);
    expect(newContext).toHaveBeenCalledWith(
      expect.objectContaining({
        locale: 'id-ID',
        userAgent: DEFAULT_USER_AGENT,
      })
    );
    expect(closeContext).toHaveBeenCalledTimes(1);
    expect(closeBrowser).not.toHaveBeenCalled();
  });

  it('launchSharedBrowser rejects immediately when AbortSignal is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(launchSharedBrowser(makeSettings(), ac.signal)).rejects.toThrow(/aborted/i);
  });

  it('enrichJobsFromDetailPages skips cached URLs, waits for waitSelector, and respects maxToEnrich', async () => {
    const visited: string[] = [];
    const waitedSelectors: string[] = [];

    const context = {
      newPage: vi.fn().mockImplementation(async () => {
        let currentUrl = '';
        const page = {
          goto: vi.fn().mockImplementation(async (url: string) => {
            currentUrl = url;
            visited.push(url);
          }),
          waitForSelector: vi.fn().mockImplementation(async (sel: string) => {
            waitedSelectors.push(sel);
          }),
          content: vi.fn().mockImplementation(async () => `<article>Full description for ${currentUrl}</article>`),
          title: vi.fn().mockResolvedValue('Job Detail'),
          close: vi.fn().mockResolvedValue(undefined),
        };
        return page as unknown as Page;
      }),
    } as unknown as BrowserContext;

    const jobs = [
      makeJob({ sourceUrl: 'https://example.com/jobs/cached', description: 'Cached short' }),
      makeJob({ sourceUrl: 'https://example.com/jobs/2', description: 'Short 2' }),
      makeJob({ sourceUrl: 'https://example.com/jobs/3', description: 'Short 3' }),
    ];

    await enrichJobsFromDetailPages(
      context,
      jobs,
      new AbortController().signal,
      (html) => ({ description: html.replace(/<[^>]+>/g, ''), company: 'Enriched Co', postedAt: '2026-12-01T00:00:00Z' }),
      {
        skipUrls: new Set(['https://example.com/jobs/cached']),
        maxToEnrich: 1,
        concurrency: 2,
        waitSelector: 'article',
      }
    );

    expect(visited).toEqual(['https://example.com/jobs/2']);
    expect(waitedSelectors).toEqual(['article']);
    expect(jobs[0]?.description).toBe('Cached short');
    expect(jobs[1]?.description).toBe('Full description for https://example.com/jobs/2');
    expect(jobs[1]?.company).toBe('Enriched Co');
    expect(jobs[1]?.postedAt).toBe('2026-12-01T00:00:00Z');
    expect(jobs[2]?.description).toBe('Short 3');
  });

  it('enrichJobsViaHttp skips cached URLs, enriches valid responses, stops on 429, and returns fallback jobs', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/ok')) {
        return new Response('<div>Full HTTP description</div>', { status: 200 });
      }
      if (url.endsWith('/403')) {
        return new Response('Forbidden', { status: 403 });
      }
      if (url.endsWith('/429')) {
        return new Response('Too Many Requests', { status: 429 });
      }
      return new Response('Unexpected', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const jobs = [
      makeJob({ sourceUrl: 'https://example.com/jobs/cached', description: 'Already cached' }),
      makeJob({ sourceUrl: 'https://example.com/jobs/ok', description: 'Short' }),
      makeJob({ sourceUrl: 'https://example.com/jobs/403', description: 'Short 403' }),
      makeJob({ sourceUrl: 'https://example.com/jobs/429', description: 'Short 429' }),
      makeJob({ sourceUrl: 'https://example.com/jobs/after-429', description: 'Should stop' }),
    ];

    const fallbackNeeded = await enrichJobsViaHttp(
      jobs,
      new AbortController().signal,
      (html) => (html.includes('Full HTTP') ? { description: 'Full HTTP description' } : null),
      {
        skipUrls: new Set(['https://example.com/jobs/cached']),
        concurrency: 1,
        delayMs: 0,
      }
    );

    expect(jobs[0]?.description).toBe('Already cached');
    expect(jobs[1]?.description).toBe('Full HTTP description');
    expect(fallbackNeeded.map((j) => j.sourceUrl)).toEqual(['https://example.com/jobs/403']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('enrichJobsViaHttp applies politeDelay pacing after non-OK and unparseable responses and returns [] when maxToEnrich <= 0', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/403')) return new Response('Forbidden', { status: 403 });
      if (url.endsWith('/empty')) return new Response('<html></html>', { status: 200 });
      return new Response('<div>Full description</div>', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const jobs = [
      makeJob({ sourceUrl: 'https://example.com/jobs/403' }),
      makeJob({ sourceUrl: 'https://example.com/jobs/empty' }),
      makeJob({ sourceUrl: 'https://example.com/jobs/ok' }),
    ];

    expect(await enrichJobsViaHttp(jobs, new AbortController().signal, () => null, { maxToEnrich: 0 })).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.useFakeTimers();
    try {
      const promise = enrichJobsViaHttp(
        jobs,
        new AbortController().signal,
        (html) => (html.includes('Full description') ? { description: 'Full description' } : null),
        { concurrency: 1, delayMs: 200 }
      );

      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(199);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(199);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(3);

      const fallback = await promise;
      expect(fallback.map((j) => j.sourceUrl)).toEqual([
        'https://example.com/jobs/403',
        'https://example.com/jobs/empty',
      ]);
      expect(jobs[2]?.description).toBe('Full description');
    } finally {
      vi.useRealTimers();
    }
  });

  it('politeDelay resolves immediately when aborted', async () => {
    const ac = new AbortController();
    const start = Date.now();
    const p = politeDelay(5_000, ac.signal);
    ac.abort();
    await p;
    expect(Date.now() - start).toBeLessThan(500);
  });
});
