import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { detectChallengePage } from '../src/server/scrapers/browser.js';
import { glintsAdapter, parseGlintsDetailHtml, parseGlintsHtml } from '../src/server/scrapers/glints.js';
import { jobstreetAdapter, parseJobStreetHtml } from '../src/server/scrapers/jobstreet.js';
import { kalibrrAdapter, parseKalibrrHtml } from '../src/server/scrapers/kalibrr.js';
import { deallsAdapter, parseDeallsDetailHtml, parseDeallsHtml } from '../src/server/scrapers/dealls.js';
import type { AppSettings } from '../src/shared/types.js';

describe('detectChallengePage', () => {
  it('flags Cloudflare and CAPTCHA challenge pages without attempting bypass', () => {
    expect(detectChallengePage('<html><body>Just a moment... cf-turnstile</body></html>', 'Just a moment...')).not.toBeNull();
    expect(detectChallengePage('<html><body><h1>Frontend Engineer</h1></body></html>', 'Jobs')).toBeNull();
  });
});

describe('Indonesian board HTML/JSON-LD parsers', () => {
  it('parses Glints job cards from HTML', () => {
    const html = `
      <div data-testid="job-card">
        <a href="/id/opportunities/jobs/frontend-dev/abc123"><h2>Frontend Developer</h2></a><a href="/id/companies/pt-maju">PT Maju Bersama</a><span data-testid="location">Jakarta Selatan · Hybrid</span><span>IDR 14 - 20 Juta</span>
      </div>
    `;
    const jobs = parseGlintsHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('glints');
    expect(jobs[0]?.title).toBe('Frontend Developer');
    expect(jobs[0]?.sourceUrl).toBe('https://glints.com/id/opportunities/jobs/frontend-dev/abc123');
    expect(jobs[0]?.description).not.toContain('BersamaJakarta');
    expect(jobs[0]?.description).toContain('PT Maju Bersama');
    expect(jobs[0]?.description).toContain('IDR 14 - 20 Juta');
  });

  it('parses JobStreet job cards from HTML', () => {
    const html = `
      <article data-automation="normalJob">
        <a data-automation="jobTitle" href="/id/job/98765">Data Analyst</a>
        <a data-automation="jobCompany">PT Nusantara Digital</a>
        <a data-automation="jobLocation">Bandung</a>
        <span data-automation="jobSalary">Rp 10.000.000 - Rp 14.000.000</span>
        <span data-automation="jobShortDescription">Analyze sales metrics using SQL and Power BI.</span>
      </article>
    `;
    const jobs = parseJobStreetHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('jobstreet');
    expect(jobs[0]?.company).toBe('PT Nusantara Digital');
    expect(jobs[0]?.locationRaw).toBe('Bandung');
  });

  it('parses Kalibrr job cards from HTML', () => {
    const html = `
      <div class="k-font-dm-sans" itemscope itemtype="http://schema.org/JobPosting">
        <a itemprop="title" href="/c/acme-id/jobs/444/product-manager">Product Manager</a>
        <span itemprop="hiringOrganization">Acme Indonesia</span>
        <span itemprop="jobLocation">Jakarta, Indonesia</span>
      </div>
    `;
    const jobs = parseKalibrrHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('kalibrr');
    expect(jobs[0]?.title).toBe('Product Manager');
  });

  it('parses Dealls job cards from HTML', () => {
    const html = `
      <a href="/loker/ui-ux-designer~pt-karya">
        <h3>UI/UX Designer</h3>
        <span>PT Karya Kreatif</span>
        <span>Yogyakarta · WFH / Hybrid</span>
        <span>Rp 9 - 13 jt</span>
      </a>
    `;
    const jobs = parseDeallsHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('dealls');
    expect(jobs[0]?.sourceUrl).toBe('https://dealls.com/loker/ui-ux-designer~pt-karya');
  });

  it('skips outer Glints list wrapper so multiple companies never bleed into one job', () => {
    const html = `
      <div class="CompactJobCardListsc__JobCardListContainer">
        <div class="JobCardsc__JobcardContainer">
          <a href="/id/opportunities/jobs/social-media-analyst/id-1?traceInfo=abc"><h2>Social Media Analyst</h2></a>
          <a href="/id/companies/skavana">Skavana Consumer Partners</a>
          <span class="Location">Jakarta Selatan</span>
        </div>
        <div class="JobCardsc__JobcardContainer">
          <a href="/id/opportunities/jobs/it-business-analyst/id-2?traceInfo=def"><h2>IT Business Process Analyst</h2></a>
          <a href="/id/companies/solusi">PT Solusi Inovasi Selaras</a>
          <span class="Location">Jakarta Utara</span>
        </div>
      </div>
    `;
    const jobs = parseGlintsHtml(html);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]?.company).toBe('Skavana Consumer Partners');
    expect(jobs[0]?.description).not.toContain('PT Solusi Inovasi Selaras');
    expect(jobs[1]?.company).toBe('PT Solusi Inovasi Selaras');
  });

  it('parses Glints __NEXT_DATA__ structured payload and JSON-LD detail description', () => {
    const nextPayload = {
      props: {
        pageProps: {
          initialJobs: {
            jobsInPage: [
              {
                id: 'a56f7c22-1e12-4819-90f9-88ba7f4a1f09',
                title: 'Social Media Analyst',
                workArrangementOption: 'ONSITE',
                createdAt: '2026-11-20T04:37:30Z',
                company: { name: 'Skavana Consumer Partners' },
                salaries: [{ minAmount: 7_000_000, maxAmount: 8_000_000, CurrencyCode: 'IDR' }],
                location: {
                  formattedName: 'Kebayoran Baru',
                  parents: [{ formattedName: 'Jakarta Selatan' }, { formattedName: 'Indonesia' }],
                },
                skills: [{ skill: { name: 'B2B Marketing' } }, { skill: { name: 'Meta Ads' } }],
              },
            ],
          },
        },
      },
    };
    const searchHtml = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextPayload)}</script>`;
    const jobs = parseGlintsHtml(searchHtml);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.company).toBe('Skavana Consumer Partners');
    expect(jobs[0]?.salaryMin).toBe(7_000_000);
    expect(jobs[0]?.salaryMax).toBe(8_000_000);
    expect(jobs[0]?.salaryCurrency).toBe('IDR');
    expect(jobs[0]?.workModeHint).toBe('onsite');
    expect(jobs[0]?.tags).toEqual(['B2B Marketing', 'Meta Ads']);

    const detailHtml = `
      <script type="application/ld+json">
        {"@context":"https://schema.org/","@type":"JobPosting","title":"Social Media Analyst","description":"<p>What You'll Do:</p><ul><li><p>Run Instagram &amp; TikTok campaigns</p></li></ul>"}
      </script>
    `;
    const desc = parseGlintsDetailHtml(detailHtml);
    expect(desc).toContain('What You\'ll Do:');
    expect(desc).toContain('- Run Instagram & TikTok campaigns');
  });

  it('skips employment-type badges in Dealls cards and extracts full detail sections', () => {
    const cardHtml = `
      <a href="/loker/saved">Saved</a>
      <a href="/loker/ai-quality-and-knowledge-analyst~dealls-yc-w22">
        <h3>AI Quality &amp; Knowledge Analyst</h3>
        <span>Kontrak</span>
        <div>Dealls (YC W22)</div>
        <span>On-site • Jakarta Selatan</span>
        <span>Rp6.000.000 – 8.000.000</span>
      </a>
    `;
    const jobs = parseDeallsHtml(cardHtml);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.company).toBe('Dealls (YC W22)');
    expect(jobs[0]?.company).not.toBe('Kontrak');

    const nextPayload = {
      props: {
        pageProps: {
          dehydratedState: {
            queries: [
              {
                state: {
                  data: {
                    company: { name: 'Dealls (YC W22)' },
                    publishedAt: '2026-11-20T00:00:00Z',
                    responsibilities: '<p>Review AI responses.</p>',
                    requirements: '<ul><li>Strong analytical writing</li></ul>',
                  },
                },
              },
            ],
          },
        },
      },
    };
    const detailHtml = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextPayload)}</script>`;
    const detail = parseDeallsDetailHtml(detailHtml);
    expect(detail?.company).toBe('Dealls (YC W22)');
    expect(detail?.description).toContain('## Responsibilities');
    expect(detail?.description).toContain('Review AI responses.');
    expect(detail?.description).toContain('## Requirements');
    expect(detail?.description).toContain('- Strong analytical writing');
  });

  it('parses JobStreet cards even when empty overlay anchors precede jobTitle and strips tracking params', () => {
    const html = `
      <article data-automation="normalJob">
        <a data-automation="job-list-view-job-link" href="/id/job/96257003?type=standard#sol=abc"></a>
        <a data-automation="job-list-item-link-overlay" href="/id/job/96257003?type=standard#sol=abc"></a>
        <a data-automation="jobTitle" href="/id/job/96257003?type=standard&amp;origin=cardTitle">Data Analyst</a>
        <a data-automation="jobCompany">PT Ev Nusantara</a>
        <a data-automation="jobLocation">Jakarta Raya</a>
        <span data-automation="jobShortDescription">Build BI dashboards with SQL.</span>
      </article>
    `;
    const jobs = parseJobStreetHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toBe('Data Analyst');
    expect(jobs[0]?.company).toBe('PT Ev Nusantara');
    expect(jobs[0]?.sourceUrl).toBe('https://id.jobstreet.com/id/job/96257003');
  });

  it('parses Kalibrr __NEXT_DATA__ structured jobs with full description, qualifications, salary, and work mode', () => {
    const nextPayload = {
      props: {
        pageProps: {
          count: 443,
          jobs: [
            {
              id: 276451,
              name: 'Data Analyst',
              slug: 'data-analyst-3',
              companyName: 'PT Nusantara Analitika',
              company: 'pt-nusantara-analitika',
              googleLocation: {
                addressComponents: {
                  city: 'West Jakarta',
                  region: 'DKI Jakarta',
                  country: 'Indonesia',
                },
              },
              isWorkFromHome: false,
              isHybrid: true,
              baseSalary: 10_000_000,
              maximumSalary: 15_000_000,
              salaryCurrency: 'IDR',
              description: '<p>Analyze business metrics and build dashboards.</p>',
              qualifications: '<ul><li>2+ years SQL &amp; Python</li></ul>',
              activationDate: '2026-11-28T06:00:00Z',
              jobSdsSkills: [{ name: 'SQL' }, { name: 'Python' }],
            },
          ],
        },
      },
    };
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextPayload)}</script>`;
    const jobs = parseKalibrrHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toBe('Data Analyst');
    expect(jobs[0]?.company).toBe('PT Nusantara Analitika');
    expect(jobs[0]?.locationRaw).toBe('West Jakarta, DKI Jakarta, Indonesia');
    expect(jobs[0]?.workModeHint).toBe('hybrid');
    expect(jobs[0]?.salaryMin).toBe(10_000_000);
    expect(jobs[0]?.salaryMax).toBe(15_000_000);
    expect(jobs[0]?.salaryCurrency).toBe('IDR');
    expect(jobs[0]?.description).toContain('Analyze business metrics');
    expect(jobs[0]?.description).toContain('2+ years SQL & Python');
    expect(jobs[0]?.tags).toEqual(['SQL', 'Python']);
    expect(jobs[0]?.sourceUrl).toBe('https://www.kalibrr.com/id-ID/c/pt-nusantara-analitika/jobs/276451/data-analyst-3');
  });

  it('ignores generic "View Post" links in Kalibrr DOM fallback', () => {
    const html = `
      <div>
        <a href="/id-ID/c/btpn/jobs/275486/community-officer">View Post</a>
      </div>
      <div>
        <a href="/id-ID/c/btpn/jobs/275487/ops-lead">Lihat Lowongan</a>
      </div>
      <div>
        <a href="/id-ID/c/btpn/jobs/275488/finance">Apply Now</a>
      </div>
      <div>
        <a href="/id-ID/c/btpn/jobs/275489/hr">Lamar</a>
      </div>
    `;
    expect(parseKalibrrHtml(html)).toHaveLength(0);
  });

  it('parses Glints detail HTML via DOM container fallback when JSON-LD is absent', () => {
    const detailHtml = `
      <html>
        <body>
          <div class="JobDescriptionContainer__sc-123">
            <h2>Responsibilities</h2>
            <p>Build reliable web applications with TypeScript, React, and PostgreSQL across core product squads.</p>
            <ul><li>Collaborate with product designers</li></ul>
          </div>
        </body>
      </html>
    `;
    const desc = parseGlintsDetailHtml(detailHtml);
    expect(desc).toContain('## Responsibilities');
    expect(desc).toContain('Build reliable web applications with TypeScript');
    expect(desc).toContain('- Collaborate with product designers');
  });
});

interface MockRouteResult {
  html: string;
  title?: string;
  onScrollOrLoadMore?: (cycle: number) => { html: string; cardCount: number; title?: string };
}

function makeFakeSettings(): AppSettings {
  return {
    browser: 'chrome',
    browserExecutablePath: 'Z:\\nonexistent\\chrome.exe',
    headless: true,
    enabledSources: ['glints', 'jobstreet', 'kalibrr', 'dealls'],
    watchlistKeywords: ['data analyst'],
    liveSearchMaxPages: 2,
    updateDbMaxPages: 3,
    linkedinRegions: ['indonesia'],
  };
}

function makeMockBrowser(
  routes: Record<string, MockRouteResult>,
  options: {
    visitedUrls?: string[];
    waitedSelectors?: string[];
  } = {}
): Browser {
  const visitedUrls = options.visitedUrls ?? [];
  const waitedSelectors = options.waitedSelectors ?? [];

  const context = {
    newPage: vi.fn().mockImplementation(async () => {
      let currentUrl = '';
      let currentHtml = '';
      let currentTitle = 'Jobs';
      let currentCardCount = 0;
      let loadCycle = 0;
      let currentRoute: MockRouteResult | undefined;

      const page = {
        goto: vi.fn().mockImplementation(async (url: string) => {
          currentUrl = url;
          visitedUrls.push(url);
          currentRoute = routes[url];
          currentHtml = currentRoute?.html ?? '<html><body></body></html>';
          currentTitle = currentRoute?.title ?? 'Jobs';
          currentCardCount = (currentHtml.match(/href="\/loker\/[^"]*~/g) ?? []).length;
        }),
        waitForSelector: vi.fn().mockImplementation(async (sel: string) => {
          waitedSelectors.push(sel);
        }),
        content: vi.fn().mockImplementation(async () => currentHtml),
        title: vi.fn().mockImplementation(async () => currentTitle),
        evaluate: vi.fn().mockImplementation(async () => {
          loadCycle += 1;
          if (currentRoute?.onScrollOrLoadMore) {
            const next = currentRoute.onScrollOrLoadMore(loadCycle);
            currentHtml = next.html;
            currentCardCount = next.cardCount;
            if (next.title !== undefined) currentTitle = next.title;
          }
        }),
        locator: vi.fn().mockImplementation((selector: string) => {
          const obj = {
            count: vi.fn().mockImplementation(async () => currentCardCount),
            first: vi.fn().mockImplementation(() => obj),
            isVisible: vi.fn().mockImplementation(async () => selector.includes('button')),
            click: vi.fn().mockResolvedValue(undefined),
          };
          return obj;
        }),
        close: vi.fn().mockResolvedValue(undefined),
      };
      return page as unknown as Page;
    }),
    close: vi.fn().mockResolvedValue(undefined),
  } as unknown as BrowserContext;

  return {
    newContext: vi.fn().mockResolvedValue(context),
    close: vi.fn().mockResolvedValue(undefined),
  } as unknown as Browser;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Indonesian adapters pagination, sharedBrowser, and detail enrichment', () => {
  it('paginates Glints using sharedBrowser, skips cached URLs, removes 15-job detail cap, and stops on 0 new jobs', async () => {
    const makeGlintsCard = (id: string, title: string) => `
      <div data-testid="job-card">
        <a href="/id/opportunities/jobs/${id}/${id}"><h2>${title}</h2></a>
        <a href="/id/companies/co-${id}">Company ${id}</a>
        <span data-testid="location">Jakarta</span>
      </div>
    `;
    const page1Cards = Array.from({ length: 16 }, (_, i) => makeGlintsCard(`g-${i + 1}`, `Analyst ${i + 1}`)).join('');
    const page2Cards = [
      makeGlintsCard('g-1', 'Analyst 1'),
      makeGlintsCard('g-17', 'Analyst 17'),
      makeGlintsCard('g-18', 'Analyst 18'),
    ].join('');

    const routes: Record<string, MockRouteResult> = {
      'https://glints.com/id/opportunities/jobs/explore?keyword=data+analyst&country=ID&locationName=All+Cities%2FProvinces': {
        html: page1Cards,
      },
      'https://glints.com/id/opportunities/jobs/explore?keyword=data+analyst&country=ID&locationName=All+Cities%2FProvinces&page=2': {
        html: page2Cards,
      },
      'https://glints.com/id/opportunities/jobs/explore?keyword=data+analyst&country=ID&locationName=All+Cities%2FProvinces&page=3': {
        html: makeGlintsCard('g-1', 'Analyst 1'),
      },
    };
    for (let i = 1; i <= 18; i++) {
      routes[`https://glints.com/id/opportunities/jobs/g-${i}/g-${i}`] = {
        html: `<div class="JobDescriptionContainer__sc">${'Full Glints role description '.repeat(6)}#${i}</div>`,
      };
    }

    const visitedUrls: string[] = [];
    const waitedSelectors: string[] = [];
    const sharedBrowser = makeMockBrowser(routes, { visitedUrls, waitedSelectors });
    const cachedUrl = 'https://glints.com/id/opportunities/jobs/g-1/g-1';

    const result = await glintsAdapter.search(
      { query: 'data analyst', maxPages: 4 },
      {
        settings: makeFakeSettings(),
        signal: new AbortController().signal,
        sharedBrowser,
        getEnrichedUrls: () => new Set([cachedUrl]),
      }
    );

    expect(result.status).toBe('ok');
    expect(result.jobs).toHaveLength(18);
    expect(visitedUrls).not.toContain(cachedUrl);
    // All 17 uncached detail URLs (>15!) were visited, proving the 15-job cap was removed
    for (let i = 2; i <= 18; i++) {
      expect(visitedUrls).toContain(`https://glints.com/id/opportunities/jobs/g-${i}/g-${i}`);
    }
    expect(visitedUrls).not.toContain(
      'https://glints.com/id/opportunities/jobs/explore?keyword=data+analyst&country=ID&locationName=All+Cities%2FProvinces&page=4'
    );
    expect(result.jobs[17]?.description).toContain('#18');
  });

  it('keeps page 1 Glints jobs when page 2 hits a challenge page and returns blocked when page 1 hits challenge', async () => {
    const page1Url =
      'https://glints.com/id/opportunities/jobs/explore?keyword=qa&country=ID&locationName=All+Cities%2FProvinces';
    const page2Url = `${page1Url}&page=2`;

    const browserPage2Blocked = makeMockBrowser({
      [page1Url]: {
        html: `<div data-testid="job-card"><a href="/id/opportunities/jobs/qa-1/qa-1"><h2>QA Engineer</h2></a><a href="/id/companies/pt-qa">PT QA</a></div>`,
      },
      [page2Url]: {
        html: '<html><body>Just a moment... cf-turnstile</body></html>',
        title: 'Just a moment...',
      },
    });

    const partialResult = await glintsAdapter.search(
      { query: 'qa', maxPages: 2 },
      {
        settings: makeFakeSettings(),
        signal: new AbortController().signal,
        sharedBrowser: browserPage2Blocked,
      }
    );
    expect(partialResult.status).toBe('ok');
    expect(partialResult.jobs).toHaveLength(1);

    const browserPage1Blocked = makeMockBrowser({
      [page1Url]: {
        html: '<html><body>Just a moment... cf-turnstile</body></html>',
        title: 'Just a moment...',
      },
    });
    const blockedResult = await glintsAdapter.search(
      { query: 'qa', maxPages: 2 },
      {
        settings: makeFakeSettings(),
        signal: new AbortController().signal,
        sharedBrowser: browserPage1Blocked,
      }
    );
    expect(blockedResult.status).toBe('blocked');
    expect(blockedResult.jobs).toHaveLength(0);
  });

  it('paginates JobStreet with empty and keyword queries, reuses sharedBrowser, and passes waitSelector', async () => {
    const visitedUrls: string[] = [];
    const waitedSelectors: string[] = [];
    const sharedBrowser = makeMockBrowser(
      {
        'https://id.jobstreet.com/id/jobs': {
          html: `
            <article data-automation="normalJob">
              <a data-automation="job-list-view-job-link" href="/id/job/101?type=standard#sol=1"></a>
              <a data-automation="jobTitle" href="/id/job/101?type=standard#sol=1">Backend Engineer</a>
              <a data-automation="jobCompany">PT Satu</a>
              <a data-automation="jobLocation">Jakarta</a>
            </article>
          `,
        },
        'https://id.jobstreet.com/id/jobs?page=2': {
          html: `
            <article data-automation="normalJob">
              <a data-automation="jobTitle" href="/id/job/102?type=standard">Frontend Engineer</a>
              <a data-automation="jobCompany">PT Dua</a>
              <a data-automation="jobLocation">Bandung</a>
            </article>
          `,
        },
        'https://id.jobstreet.com/id/job/102': {
          html: `<div data-automation="jobAdDetails"><p>Build React interfaces.</p></div>`,
        },
      },
      { visitedUrls, waitedSelectors }
    );

    const result = await jobstreetAdapter.search(
      { query: '   ', maxPages: 2 },
      {
        settings: makeFakeSettings(),
        signal: new AbortController().signal,
        sharedBrowser,
        getEnrichedUrls: () => new Set(['https://id.jobstreet.com/id/job/101']),
      }
    );

    expect(result.status).toBe('ok');
    expect(result.jobs.map((j) => j.sourceUrl)).toEqual([
      'https://id.jobstreet.com/id/job/101',
      'https://id.jobstreet.com/id/job/102',
    ]);
    expect(visitedUrls).toContain('https://id.jobstreet.com/id/jobs');
    expect(visitedUrls).toContain('https://id.jobstreet.com/id/jobs?page=2');
    expect(visitedUrls).not.toContain('https://id.jobstreet.com/id/job/101');
    expect(visitedUrls).toContain('https://id.jobstreet.com/id/job/102');
    expect(result.jobs[1]?.description).toContain('Build React interfaces.');
    expect(waitedSelectors).toContain('article[data-automation="normalJob"], article[data-testid="job-card"]');
    expect(waitedSelectors).toContain('[data-automation="jobAdDetails"], [data-testid="job-details"]');
  });

  it('paginates Kalibrr slugged & empty URLs and only enriches jobs with description < 250 chars', async () => {
    const longDesc = '<p>' + 'Kalibrr detailed description sentence. '.repeat(10) + '</p>';
    const page1Payload = {
      props: {
        pageProps: {
          jobs: [
            {
              id: 1,
              name: 'Senior Data Analyst',
              slug: 'senior-data-analyst',
              companyName: 'PT Panjang',
              company: 'pt-panjang',
              description: longDesc,
            },
            {
              id: 2,
              name: 'Junior Data Analyst',
              slug: 'junior-data-analyst',
              companyName: 'PT Pendek',
              company: 'pt-pendek',
              description: '<p>Short description.</p>',
            },
          ],
        },
      },
    };
    const page2Payload = {
      props: {
        pageProps: {
          jobs: [
            {
              id: 3,
              name: 'Cached Short Analyst',
              slug: 'cached-short-analyst',
              companyName: 'PT Cached',
              company: 'pt-cached',
              description: '<p>Short cached.</p>',
            },
          ],
        },
      },
    };

    const visitedUrls: string[] = [];
    const sharedBrowser = makeMockBrowser(
      {
        'https://www.kalibrr.com/id-ID/job-board/te/data-analyst/co/Indonesia/1': {
          html: `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(page1Payload)}</script>`,
        },
        'https://www.kalibrr.com/id-ID/job-board/te/data-analyst/co/Indonesia/2': {
          html: `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(page2Payload)}</script>`,
        },
        'https://www.kalibrr.com/id-ID/c/pt-pendek/jobs/2/junior-data-analyst': {
          html: `<div itemprop="description"><p>Expanded Kalibrr detail description for junior role.</p></div>`,
        },
        'https://www.kalibrr.com/id-ID/home/co/Indonesia?page=1': {
          html: `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(page1Payload)}</script>`,
        },
      },
      { visitedUrls }
    );

    const resKeyword = await kalibrrAdapter.search(
      { query: 'data analyst', maxPages: 2 },
      {
        settings: makeFakeSettings(),
        signal: new AbortController().signal,
        sharedBrowser,
        getEnrichedUrls: () =>
          new Set(['https://www.kalibrr.com/id-ID/c/pt-cached/jobs/3/cached-short-analyst']),
      }
    );

    expect(resKeyword.status).toBe('ok');
    expect(resKeyword.jobs).toHaveLength(3);
    // Long description (>=250) and cached URL skipped; only job #2 fetched
    expect(visitedUrls).toEqual([
      'https://www.kalibrr.com/id-ID/job-board/te/data-analyst/co/Indonesia/1',
      'https://www.kalibrr.com/id-ID/job-board/te/data-analyst/co/Indonesia/2',
      'https://www.kalibrr.com/id-ID/c/pt-pendek/jobs/2/junior-data-analyst',
    ]);
    expect(resKeyword.jobs[1]?.description).toContain('Expanded Kalibrr detail description');

    const emptyVisited: string[] = [];
    const emptyBrowser = makeMockBrowser(
      {
        'https://www.kalibrr.com/id-ID/home/co/Indonesia?page=1': {
          html: `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(page1Payload)}</script>`,
        },
        'https://www.kalibrr.com/id-ID/c/pt-pendek/jobs/2/junior-data-analyst': {
          html: `<div itemprop="description"><p>Expanded.</p></div>`,
        },
      },
      { visitedUrls: emptyVisited }
    );
    const resEmpty = await kalibrrAdapter.search(
      { query: '', maxPages: 1 },
      {
        settings: makeFakeSettings(),
        signal: new AbortController().signal,
        sharedBrowser: emptyBrowser,
      }
    );
    expect(resEmpty.status).toBe('ok');
    expect(emptyVisited[0]).toBe('https://www.kalibrr.com/id-ID/home/co/Indonesia?page=1');
  });

  it('scrolls/loads more on Dealls up to maxPages, stops early when count plateaus, and enriches via HTTP then Playwright fallback', async () => {
    const card1 = `<a href="/loker/job-1~co-1"><h3>Role One</h3><span>PT One</span><span>Jakarta</span></a>`;
    const card2 = `<a href="/loker/job-2~co-2"><h3>Role Two</h3><span>PT Two</span><span>Bandung</span></a>`;
    const card3 = `<a href="/loker/job-3~co-3"><h3>Role Three</h3><span>PT Three</span><span>Remote</span></a>`;

    const makeDeallsDetail = (text: string) =>
      `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
        props: {
          pageProps: {
            dehydratedState: {
              queries: [{ state: { data: { description: `<p>${text}</p>` } } }],
            },
          },
        },
      })}</script>`;

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/loker/job-2~co-2')) {
        return new Response(makeDeallsDetail('Enriched via HTTP fast path'), { status: 200 });
      }
      if (url.endsWith('/loker/job-3~co-3')) {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response('Unexpected', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const visitedUrls: string[] = [];
    const sharedBrowser = makeMockBrowser(
      {
        'https://dealls.com/?searchJob=engineer': {
          html: card1 + card2,
          onScrollOrLoadMore: (cycle) => {
            if (cycle === 1) return { html: card1 + card2 + card3, cardCount: 3 };
            return { html: card1 + card2 + card3, cardCount: 3 };
          },
        },
        'https://dealls.com/loker/job-3~co-3': {
          html: makeDeallsDetail('Enriched via Playwright fallback'),
        },
      },
      { visitedUrls }
    );

    const result = await deallsAdapter.search(
      { query: 'engineer', maxPages: 4 },
      {
        settings: makeFakeSettings(),
        signal: new AbortController().signal,
        sharedBrowser,
        getEnrichedUrls: () => new Set(['https://dealls.com/loker/job-1~co-1']),
      }
    );

    expect(result.status).toBe('ok');
    expect(result.jobs).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(visitedUrls).toEqual([
      'https://dealls.com/?searchJob=engineer',
      'https://dealls.com/loker/job-3~co-3',
    ]);
    expect(result.jobs[1]?.description).toBe('Enriched via HTTP fast path');
    expect(result.jobs[2]?.description).toBe('Enriched via Playwright fallback');
  });

  it('preserves page-1 Dealls jobs with status ok when scroll cycle 2+ throws', async () => {
    const card1 = `<a href="/loker/job-1~co-1"><h3>Role One</h3><span>PT One</span><span>Jakarta</span></a>`;
    const sharedBrowser = makeMockBrowser({
      'https://dealls.com/?searchJob=engineer': {
        html: card1,
        onScrollOrLoadMore: () => {
          throw new Error('Execution context was destroyed');
        },
      },
    });

    const result = await deallsAdapter.search(
      { query: 'engineer', maxPages: 3 },
      {
        settings: makeFakeSettings(),
        signal: new AbortController().signal,
        sharedBrowser,
        getEnrichedUrls: () => new Set(['https://dealls.com/loker/job-1~co-1']),
      }
    );

    expect(result.status).toBe('ok');
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]?.sourceUrl).toBe('https://dealls.com/loker/job-1~co-1');
  });

  it('treats Glints card links differing only by #fragment or ?query as one job card', () => {
    const html = `
      <div class="JobCardsc__JobcardContainer">
        <a href="/id/opportunities/jobs/backend-dev/abc#top"><h2>Backend Developer</h2></a>
        <a href="/id/opportunities/jobs/backend-dev/abc?trace=1#apply">Apply</a>
        <a href="/id/companies/pt-maju">PT Maju</a>
      </div>
    `;
    const jobs = parseGlintsHtml(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.sourceUrl).toBe('https://glints.com/id/opportunities/jobs/backend-dev/abc');
  });

  it('stops pagination cleanly when AbortSignal aborts before page 2', async () => {
    const ac = new AbortController();
    const visitedUrls: string[] = [];
    const baseUrl =
      'https://glints.com/id/opportunities/jobs/explore?keyword=rust&country=ID&locationName=All+Cities%2FProvinces';
    const sharedBrowser = makeMockBrowser(
      {
        [baseUrl]: {
          html: `<div data-testid="job-card"><a href="/id/opportunities/jobs/rust-1/rust-1"><h2>Rust Engineer</h2></a><a href="/id/companies/co-rust">Co Rust</a></div>`,
        },
        [`${baseUrl}&page=2`]: {
          html: `<div data-testid="job-card"><a href="/id/opportunities/jobs/rust-2/rust-2"><h2>Rust Engineer 2</h2></a><a href="/id/companies/co-rust">Co Rust</a></div>`,
        },
      },
      { visitedUrls }
    );

    const searchPromise = glintsAdapter.search(
      { query: 'rust', maxPages: 3 },
      {
        settings: makeFakeSettings(),
        signal: ac.signal,
        sharedBrowser,
        getEnrichedUrls: () => new Set(['https://glints.com/id/opportunities/jobs/rust-1/rust-1']),
      }
    );

    await vi.waitFor(() => {
      expect(visitedUrls).toContain(baseUrl);
    });
    ac.abort();

    const result = await searchPromise;
    expect(result.status).toBe('ok');
    expect(result.jobs).toHaveLength(1);
    expect(visitedUrls).toEqual([baseUrl]);
  });
});
