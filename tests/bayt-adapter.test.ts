import { describe, expect, it, vi } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import {
  baytAdapter,
  buildBaytSearchUrl,
  parseBaytDetailHtml,
  parseBaytHtml,
  resolveBaytCountrySlug,
} from '../src/server/scrapers/bayt.js';
import type { AppSettings } from '../src/shared/types.js';

const testSettings: AppSettings = {
  browser: 'chrome',
  browserExecutablePath: '',
  headless: true,
  enabledSources: ['bayt'],
  watchlistKeywords: ['software engineer'],
  liveSearchMaxPages: 2,
  updateDbMaxPages: 3,
  linkedinRegions: ['indonesia', 'worldwide_remote'],
};

function createMockBrowser(pagesByUrl: Record<string, { title: string; html: string }>) {
  const visited: string[] = [];
  const createPage = (): Page => {
    let current = { title: '', html: '' };
    return {
      goto: vi.fn(async (url: string) => {
        visited.push(url);
        current = pagesByUrl[url] ?? { title: 'Bayt', html: '<html><body></body></html>' };
      }),
      waitForSelector: vi.fn(async () => {}),
      title: vi.fn(async () => current.title),
      content: vi.fn(async () => current.html),
      close: vi.fn(async () => {}),
    } as unknown as Page;
  };
  const context = {
    newPage: vi.fn(async () => createPage()),
    close: vi.fn(async () => {}),
  } as unknown as BrowserContext;
  const browser = {
    newContext: vi.fn(async () => context),
    close: vi.fn(async () => {}),
  } as unknown as Browser;
  return { browser, visited };
}

describe('Bayt.com URL & country slug helpers', () => {
  it('resolves known MENA/South Asia locations and falls back to international', () => {
    expect(resolveBaytCountrySlug(undefined)).toBe('international');
    expect(resolveBaytCountrySlug('')).toBe('international');
    expect(resolveBaytCountrySlug('United Arab Emirates')).toBe('uae');
    expect(resolveBaytCountrySlug('Dubai')).toBe('uae');
    expect(resolveBaytCountrySlug('Saudi Arabia')).toBe('saudi-arabia');
    expect(resolveBaytCountrySlug('Qatar')).toBe('qatar');
    expect(resolveBaytCountrySlug('Egypt')).toBe('egypt');
    expect(resolveBaytCountrySlug('Worldwide')).toBe('international');
  });

  it('builds paginated search URLs with keyword slugs and empty queries', () => {
    expect(buildBaytSearchUrl('Software Engineer')).toBe(
      'https://www.bayt.com/en/international/jobs/software-engineer-jobs/'
    );
    expect(buildBaytSearchUrl('Data Analyst', 'United Arab Emirates', 2)).toBe(
      'https://www.bayt.com/en/uae/jobs/data-analyst-jobs/?page=2'
    );
    expect(buildBaytSearchUrl('   ', 'Qatar', 1)).toBe(
      'https://www.bayt.com/en/qatar/jobs/'
    );
  });
});

describe('Bayt.com HTML & detail parsers', () => {
  it('parses Bayt job cards, canonicalizes URLs, and deduplicates listings', () => {
    const html = `
      <ul>
        <li data-js-job="101">
          <h2><a href="/en/uae/jobs/senior-backend-engineer-101/?track=abc#top">Senior Backend Engineer</a></h2>
          <div class="t-default"><a href="/en/company/acme-mena/">Acme MENA</a></div>
          <div class="t-mute"><span class="t-small">Dubai · UAE</span></div>
          <div class="jb-salary">AED 18,000 - 24,000</div>
          <div class="jb-descr">Build distributed Node.js APIs for regional fintech products.</div>
          <time datetime="2026-12-15T10:00:00Z">1 day ago</time>
        </li>
        <li data-js-job="101-dup">
          <h2><a href="https://www.bayt.com/en/uae/jobs/senior-backend-engineer-101/?ref=dup">Senior Backend Engineer</a></h2>
        </li>
      </ul>
    `;
    const jobs = parseBaytHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      source: 'bayt',
      sourceUrl: 'https://www.bayt.com/en/uae/jobs/senior-backend-engineer-101/',
      title: 'Senior Backend Engineer',
      company: 'Acme MENA',
      locationRaw: 'Dubai · UAE',
      salaryText: 'AED 18,000 - 24,000',
      postedAt: '2026-12-15T10:00:00.000Z',
    });
    expect(jobs[0]?.description).toContain('distributed Node.js APIs');
  });

  it('extracts detail description from JSON-LD and falls back to DOM container', () => {
    const jsonLdHtml = `
      <html><head>
        <script type="application/ld+json">
          {"@type":"JobPosting","hiringOrganization":{"name":"Gulf Cloud LLC"},"datePosted":"2026-12-14","description":"<p>Own cloud architecture across Riyadh and Dubai.</p>"}
        </script>
      </head><body></body></html>
    `;
    expect(parseBaytDetailHtml(jsonLdHtml)).toEqual({
      description: 'Own cloud architecture across Riyadh and Dubai.',
      company: 'Gulf Cloud LLC',
      postedAt: '2026-12-14T00:00:00.000Z',
    });

    const domOnlyHtml = `
      <html><body>
        <div class="card-content">
          <div class="t-break"><p>Lead product analytics for regional e-commerce teams.</p></div>
        </div>
      </body></html>
    `;
    expect(parseBaytDetailHtml(domOnlyHtml)).toEqual({
      description: 'Lead product analytics for regional e-commerce teams.',
    });
  });
});

describe('baytAdapter.search', () => {
  it('paginates across pages and skips detail enrichment for cached URLs', async () => {
    const p1Url = 'https://www.bayt.com/en/uae/jobs/software-engineer-jobs/';
    const p2Url = 'https://www.bayt.com/en/uae/jobs/software-engineer-jobs/?page=2';
    const job1Url = 'https://www.bayt.com/en/uae/jobs/job-1/';
    const job2Url = 'https://www.bayt.com/en/uae/jobs/job-2/';

    const { browser, visited } = createMockBrowser({
      [p1Url]: {
        title: 'Software Engineer Jobs in UAE - Bayt.com',
        html: `<li data-js-job="1"><h2><a href="/en/uae/jobs/job-1/">Job One</a></h2><div class="jb-company">Co One</div><div class="jb-loc">Dubai, UAE</div></li>`,
      },
      [p2Url]: {
        title: 'Software Engineer Jobs in UAE - Page 2',
        html: `<li data-js-job="2"><h2><a href="/en/uae/jobs/job-2/">Job Two</a></h2><div class="jb-company">Co Two</div><div class="jb-loc">Abu Dhabi, UAE</div></li>`,
      },
      [job2Url]: {
        title: 'Job Two - Bayt.com',
        html: `<div id="job_description"><p>Full detailed job description for Job Two.</p></div>`,
      },
    });

    const res = await baytAdapter.search(
      { query: 'Software Engineer', location: 'United Arab Emirates', maxPages: 2 },
      {
        settings: testSettings,
        signal: new AbortController().signal,
        sharedBrowser: browser,
        getEnrichedUrls: () => new Set([job1Url]),
      }
    );

    expect(res.status).toBe('ok');
    expect(res.jobs).toHaveLength(2);
    expect(res.jobs[1]?.description).toBe('Full detailed job description for Job Two.');
    expect(visited).toContain(p1Url);
    expect(visited).toContain(p2Url);
    expect(visited).not.toContain(job1Url);
    expect(visited).toContain(job2Url);
  });

  it('returns blocked status without bypassing when Cloudflare challenge appears on page 1', async () => {
    const p1Url = 'https://www.bayt.com/en/international/jobs/data-analyst-jobs/';
    const { browser } = createMockBrowser({
      [p1Url]: {
        title: 'Just a moment...',
        html: '<html><body>Checking your browser before accessing bayt.com cf-turnstile</body></html>',
      },
    });

    const res = await baytAdapter.search(
      { query: 'Data Analyst', maxPages: 2 },
      {
        settings: testSettings,
        signal: new AbortController().signal,
        sharedBrowser: browser,
      }
    );

    expect(res.source).toBe('bayt');
    expect(res.status).toBe('blocked');
    expect(res.jobs).toEqual([]);
    expect(res.message).toMatch(/cloudflare/i);
  });
});
