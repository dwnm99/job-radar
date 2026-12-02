import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings } from '../src/shared/types.js';
import type { AdapterContext } from '../src/server/scrapers/types.js';
import {
  buildLinkedInTargets,
  linkedinAdapter,
  parseLinkedInDetailHtml,
  parseLinkedInSearchHtml,
} from '../src/server/scrapers/linkedin.js';

function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    browser: 'chrome',
    browserExecutablePath: '',
    headless: true,
    enabledSources: ['linkedin'],
    watchlistKeywords: ['data analyst'],
    liveSearchMaxPages: 2,
    updateDbMaxPages: 2,
    linkedinRegions: ['indonesia', 'worldwide_remote'],
    ...overrides,
  };
}

function makeCtx(overrides: Partial<AdapterContext> = {}, settingsOverrides: Partial<AppSettings> = {}): AdapterContext {
  return {
    settings: makeSettings(settingsOverrides),
    signal: new AbortController().signal,
    ...overrides,
  };
}

function makeSearchCardHtml(opts: {
  jobId: string;
  title: string;
  company: string;
  location: string;
  posted?: string;
  href?: string;
}): string {
  const href = opts.href ?? `https://id.linkedin.com/jobs/view/job-${opts.jobId}?trackingId=xyz`;
  const timeTag = opts.posted ? `<time datetime="${opts.posted}">${opts.posted}</time>` : '';
  return `
    <li>
      <div class="base-card base-search-card job-search-card" data-entity-urn="urn:li:jobPosting:${opts.jobId}">
        <a class="base-card__full-link" href="${href}"></a>
        <h3 class="base-search-card__title">${opts.title}</h3>
        <h4 class="base-search-card__subtitle"><a>${opts.company}</a></h4>
        <span class="job-search-card__location">${opts.location}</span>
        ${timeTag}
      </div>
    </li>
  `;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LinkedIn public adapter parsers and target builder', () => {
  it('builds dual targets (Indonesia + Worldwide Remote) when no explicit location filter is set', () => {
    const targets = buildLinkedInTargets(undefined, ['indonesia', 'worldwide_remote']);
    expect(targets).toEqual([
      { location: 'Indonesia', remoteOnly: false },
      { location: 'Worldwide', remoteOnly: true },
    ]);
  });

  it('defaults to dual targets when configuredRegions is empty and preserves single configured region', () => {
    expect(buildLinkedInTargets('', [])).toEqual([
      { location: 'Indonesia', remoteOnly: false },
      { location: 'Worldwide', remoteOnly: true },
    ]);
    expect(buildLinkedInTargets(undefined, ['worldwide_remote'])).toEqual([
      { location: 'Worldwide', remoteOnly: true },
    ]);
  });

  it('uses explicit query.location directly and sets remoteOnly when Worldwide is chosen', () => {
    expect(buildLinkedInTargets('Singapore', ['indonesia', 'worldwide_remote'])).toEqual([
      { location: 'Singapore', remoteOnly: false },
    ]);
    expect(buildLinkedInTargets('Worldwide', ['indonesia'])).toEqual([
      { location: 'Worldwide', remoteOnly: true },
    ]);
  });

  it('parses LinkedIn public /jobs/search HTML cards and canonicalizes job URLs', () => {
    const html = `
      <ul class="jobs-search__results-list">
        <li>
          <div class="base-card base-search-card job-search-card" data-entity-urn="urn:li:jobPosting:4465019540">
            <a class="base-card__full-link" href="https://id.linkedin.com/jobs/view/data-analyst-4465019540?trackingId=xyz"></a>
            <h3 class="base-search-card__title">Data Analyst - MODA</h3>
            <h4 class="base-search-card__subtitle"><a>PT Astra International Tbk</a></h4>
            <span class="job-search-card__location">Jakarta, Jakarta, Indonesia</span>
            <time datetime="2026-11-25">1 week ago</time>
          </div>
        </li>
      </ul>
    `;
    const jobs = parseLinkedInSearchHtml(html, false);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('linkedin');
    expect(jobs[0]?.sourceUrl).toBe('https://www.linkedin.com/jobs/view/4465019540');
    expect(jobs[0]?.title).toBe('Data Analyst - MODA');
    expect(jobs[0]?.company).toBe('PT Astra International Tbk');
    expect(jobs[0]?.locationRaw).toBe('Jakarta, Jakarta, Indonesia');
    expect(jobs[0]?.postedAt).toBe('2026-11-25T00:00:00.000Z');
  });

  it('extracts job ID from link href when URN is missing, ignores non-jobPosting URNs, and deduplicates duplicate cards', () => {
    const html = `
      <div class="base-search-card">
        <div data-entity-urn="urn:li:company:88888888"></div>
        <a class="base-card__full-link" href="https://www.linkedin.com/jobs/view/backend-engineer-123456789?position=1"></a>
        <h3 class="base-search-card__title">  Backend   Engineer </h3>
        <h4 class="base-search-card__subtitle"> Acme &amp; Co </h4>
        <span class="job-search-card__location">Bandung</span>
      </div>
      <div class="base-search-card">
        <span data-entity-urn="urn:li:company:99999999"></span>
        <span data-entity-urn="urn:li:jobPosting:123456789"></span>
        <h3 class="base-search-card__title">Backend Engineer</h3>
      </div>
    `;
    const jobs = parseLinkedInSearchHtml(html, false);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.sourceUrl).toBe('https://www.linkedin.com/jobs/view/123456789');
    expect(jobs[0]?.title).toBe('Backend Engineer');
    expect(jobs[0]?.company).toBe('Acme & Co');
  });

  it('does not let a nested non-job data-entity-urn override the /jobs/view/<id> job ID', () => {
    const html = `
      <div class="base-search-card">
        <a class="base-card__full-link" href="https://www.linkedin.com/jobs/view/data-engineer-555666777?position=1"></a>
        <h3 class="base-search-card__title">Data Engineer</h3>
        <h4 class="base-search-card__subtitle">
          <a data-entity-urn="urn:li:company:12345">Acme Corp</a>
        </h4>
        <span class="job-search-card__location">Jakarta</span>
      </div>
    `;
    const jobs = parseLinkedInSearchHtml(html, false);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.sourceUrl).toBe('https://www.linkedin.com/jobs/view/555666777');
    expect(jobs[0]?.company).toBe('Acme Corp');
  });

  it('marks worldwide remote pass listings with workModeHint remote_worldwide', () => {
    const html = `
      <div class="base-search-card" data-entity-urn="urn:li:jobPosting:999888777">
        <h3 class="base-search-card__title">Remote Analytics Engineer</h3>
        <h4 class="base-search-card__subtitle">Global SaaS Co</h4>
        <span class="job-search-card__location">Worldwide</span>
      </div>
    `;
    const jobs = parseLinkedInSearchHtml(html, true);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.workModeHint).toBe('remote_worldwide');
  });

  it('parses LinkedIn public /jobs/view detail HTML via JSON-LD when >= 120 chars or falls back to show-more-less markup', () => {
    const longDescription =
      '<p>We are seeking an experienced Senior Data Analyst to build warehouse data models, automate BI reporting, and partner closely with product and finance teams across APAC.</p>';
    const jsonLdHtml = `
      <html><head>
        <script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'JobPosting',
          description: longDescription,
          hiringOrganization: { '@type': 'Organization', name: 'JSON-LD Corp' },
          datePosted: '2026-11-28',
        })}</script>
      </head><body>
        <div class="show-more-less-html__markup"><p>Shorter fallback text.</p></div>
      </body></html>
    `;
    const fromLd = parseLinkedInDetailHtml(jsonLdHtml);
    expect(fromLd?.description).toContain('Senior Data Analyst to build warehouse data models');
    expect(fromLd?.company).toBe('JSON-LD Corp');
    expect(fromLd?.postedAt).toBe('2026-11-28T00:00:00.000Z');

    const detailHtml = `
      <html><head>
        <script type="application/ld+json">${JSON.stringify({
          '@type': 'JobPosting',
          description: 'Too short.',
          hiringOrganization: { name: 'Markup Corp' },
          datePosted: '2026-11-29',
        })}</script>
      </head><body>
        <div class="show-more-less-html__markup">
          <p>We are hiring a Data Analyst to own SQL models.</p>
          <ul><li>Build dashboards in Looker</li><li>Partner with Product</li></ul>
        </div>
      </body></html>
    `;
    const detail = parseLinkedInDetailHtml(detailHtml);
    expect(detail?.description).toContain('We are hiring a Data Analyst');
    expect(detail?.description).toContain('- Build dashboards in Looker');
    expect(detail?.company).toBe('Markup Corp');
    expect(detail?.postedAt).toBe('2026-11-29T00:00:00.000Z');
  });
});

describe('linkedinAdapter.search with mocked fetch', () => {
  it('runs dual-pass search, deduplicates across passes, and enriches only uncached detail URLs', async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL) => {
      const urlStr = String(input);
      requestedUrls.push(urlStr);

      if (urlStr.includes('/jobs/search')) {
        const parsed = new URL(urlStr);
        if (parsed.searchParams.get('location') === 'Indonesia') {
          return new Response(
            `<ul>${makeSearchCardHtml({
              jobId: '1000001',
              title: 'Data Analyst',
              company: 'PT Local',
              location: 'Jakarta, Indonesia',
              posted: '2026-11-25',
            })}${makeSearchCardHtml({
              jobId: '1000002',
              title: 'Cached Analyst',
              company: 'PT Cached',
              location: 'Jakarta, Indonesia',
            })}</ul>`,
            { status: 200 }
          );
        }
        if (parsed.searchParams.get('location') === 'Worldwide') {
          return new Response(
            `<ul>${makeSearchCardHtml({
              jobId: '1000001',
              title: 'Data Analyst',
              company: 'PT Local',
              location: 'Worldwide',
            })}${makeSearchCardHtml({
              jobId: '1000003',
              title: 'Remote Analytics Engineer',
              company: 'Global Co',
              location: 'Worldwide',
            })}</ul>`,
            { status: 200 }
          );
        }
      }

      if (urlStr === 'https://www.linkedin.com/jobs/view/1000001') {
        return new Response(
          `<div class="show-more-less-html__markup"><p>Detailed Indonesia analyst responsibilities.</p></div>`,
          { status: 200 }
        );
      }

      if (urlStr === 'https://www.linkedin.com/jobs/view/1000003') {
        return new Response(
          `<div class="description__text"><p>Detailed remote worldwide analytics role.</p></div>`,
          { status: 200 }
        );
      }

      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await linkedinAdapter.search(
      { query: 'data analyst', maxPages: 1 },
      makeCtx({
        getEnrichedUrls: () => new Set(['https://www.linkedin.com/jobs/view/1000002']),
      })
    );

    expect(result.status).toBe('ok');
    expect(result.jobs).toHaveLength(3);

    const searchUrls = requestedUrls.filter((u) => u.includes('/jobs/search')).map((u) => new URL(u));
    expect(searchUrls).toHaveLength(2);
    expect(searchUrls[0]?.searchParams.get('keywords')).toBe('data analyst');
    expect(searchUrls[0]?.searchParams.get('location')).toBe('Indonesia');
    expect(searchUrls[0]?.searchParams.get('f_WT')).toBeNull();
    expect(searchUrls[1]?.searchParams.get('location')).toBe('Worldwide');
    expect(searchUrls[1]?.searchParams.get('f_WT')).toBe('2');

    // Deduplicated across Indonesia + Worldwide passes and cached URL skipped on detail fetch
    const detailUrls = requestedUrls.filter((u) => u.includes('/jobs/view/'));
    expect(detailUrls).toHaveLength(2);
    expect(detailUrls).toContain('https://www.linkedin.com/jobs/view/1000001');
    expect(detailUrls).toContain('https://www.linkedin.com/jobs/view/1000003');
    expect(detailUrls).not.toContain('https://www.linkedin.com/jobs/view/1000002');

    const job1 = result.jobs.find((j) => j.sourceUrl.endsWith('/1000001'));
    const job2 = result.jobs.find((j) => j.sourceUrl.endsWith('/1000002'));
    const job3 = result.jobs.find((j) => j.sourceUrl.endsWith('/1000003'));
    expect(job1?.description).toContain('Detailed Indonesia analyst responsibilities.');
    expect(job1?.workModeHint).toBeUndefined();
    expect(job2?.description).toBe('Cached Analyst at PT Cached\nLocation: Jakarta, Indonesia');
    expect(job3?.description).toContain('Detailed remote worldwide analytics role.');
    expect(job3?.workModeHint).toBe('remote_worldwide');
  });

  it('paginates with start=0, 25,... up to maxPages', async () => {
    const searchUrls: URL[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const u = new URL(String(input));
        if (u.pathname === '/jobs/search') {
          searchUrls.push(u);
          const start = u.searchParams.get('start') || '0';
          return new Response(
            `<ul>${makeSearchCardHtml({
              jobId: start === '0' ? '2000001' : '2000002',
              title: `Analyst Page ${start}`,
              company: 'Acme',
              location: 'Jakarta',
            })}</ul>`,
            { status: 200 }
          );
        }
        return new Response('', { status: 200 });
      })
    );

    const res = await linkedinAdapter.search(
      { query: 'analyst', location: 'Indonesia', maxPages: 2 },
      makeCtx({
        getEnrichedUrls: () =>
          new Set([
            'https://www.linkedin.com/jobs/view/2000001',
            'https://www.linkedin.com/jobs/view/2000002',
          ]),
      })
    );

    expect(res.status).toBe('ok');
    expect(res.jobs).toHaveLength(2);
    expect(searchUrls).toHaveLength(2);
    expect(searchUrls[0]?.searchParams.get('start')).toBeNull();
    expect(searchUrls[1]?.searchParams.get('start')).toBe('25');
  });

  it('returns blocked immediately on page-1 HTTP 429, 999, 403, or authwall/CAPTCHA challenge', async () => {
    for (const status of [429, 999, 403]) {
      const fetchMock = vi.fn(async () =>
        status === 999
          ? ({
              status: 999,
              ok: false,
              url: 'https://www.linkedin.com/jobs/search',
              text: async () => 'Request denied',
            } as Response)
          : new Response('Rate limited', { status })
      );
      vi.stubGlobal('fetch', fetchMock);

      const res = await linkedinAdapter.search({ query: 'data analyst' }, makeCtx());
      expect(res.status).toBe('blocked');
      expect(res.jobs).toEqual([]);
      expect(res.message).toContain(String(status));
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }

    const authwallFetch = vi.fn(
      async () =>
        new Response('<html><title>Sign In | LinkedIn</title><body>Sign in to view more jobs</body></html>', {
          status: 200,
        })
    );
    vi.stubGlobal('fetch', authwallFetch);

    const authRes = await linkedinAdapter.search({ query: 'data analyst' }, makeCtx());
    expect(authRes.status).toBe('blocked');
    expect(authRes.jobs).toEqual([]);
    expect(authRes.message).toMatch(/authwall|login/i);
    expect(authwallFetch).toHaveBeenCalledTimes(1);

    const captchaFetch = vi.fn(
      async () =>
        new Response('<html><body><div class="g-recaptcha"></div>Verify you are human</body></html>', {
          status: 200,
        })
    );
    vi.stubGlobal('fetch', captchaFetch);

    const captchaRes = await linkedinAdapter.search({ query: 'data analyst' }, makeCtx());
    expect(captchaRes.status).toBe('blocked');
    expect(captchaRes.jobs).toEqual([]);
    expect(captchaRes.message).toMatch(/captcha/i);
    expect(captchaFetch).toHaveBeenCalledTimes(1);
  });

  it('stops pagination gracefully on page-2 429 while preserving page-1 jobs', async () => {
    let calls = 0;
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL) => {
      const urlStr = String(input);
      requestedUrls.push(urlStr);
      calls += 1;
      if (calls === 1) {
        return new Response(
          `<ul>${makeSearchCardHtml({
            jobId: '3000001',
            title: 'Page 1 Analyst',
            company: 'PT Page One',
            location: 'Jakarta, Indonesia',
            posted: '2026-11-26',
          })}</ul>`,
          { status: 200 }
        );
      }
      return new Response('Too Many Requests', { status: 429 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await linkedinAdapter.search(
      { query: 'analyst', maxPages: 2 },
      makeCtx()
    );

    expect(res.status).toBe('ok');
    expect(res.jobs).toHaveLength(1);
    expect(res.jobs[0]?.sourceUrl).toBe('https://www.linkedin.com/jobs/view/3000001');
    expect(res.jobs[0]?.description).toContain('Page 1 Analyst at PT Page One');
    expect(res.message).toContain('429');
    // Should not proceed to Worldwide search pass or detail enrichment after page-2 rate limit
    expect(requestedUrls).toHaveLength(2);
    expect(requestedUrls.some((u) => u.includes('/jobs/view/'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('f_WT=2'))).toBe(false);
  });

  it('stops cleanly when AbortSignal aborts before page 2', async () => {
    const ac = new AbortController();
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        requestedUrls.push(String(input));
        ac.abort();
        return new Response(
          `<ul>${makeSearchCardHtml({
            jobId: '4000001',
            title: 'Aborted Search Analyst',
            company: 'PT Abort',
            location: 'Jakarta',
          })}</ul>`,
          { status: 200 }
        );
      })
    );

    const res = await linkedinAdapter.search(
      { query: 'analyst', maxPages: 3 },
      makeCtx({ signal: ac.signal })
    );

    expect(res.status).toBe('ok');
    expect(res.jobs).toHaveLength(1);
    expect(requestedUrls).toHaveLength(1);
  });
});
