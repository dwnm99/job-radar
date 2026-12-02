import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings } from '../src/shared/types.js';
import { matchesQueryText, stripHtml, type AdapterContext } from '../src/server/scrapers/types.js';
import { parseRemotivePayload, remotiveAdapter } from '../src/server/scrapers/remotive.js';
import { parseRemoteOkPayload, remoteokAdapter } from '../src/server/scrapers/remoteok.js';
import { parseJobicyPayload, jobicyAdapter } from '../src/server/scrapers/jobicy.js';
import { parseWwrRss, wwrAdapter } from '../src/server/scrapers/wwr.js';
import { parseHimalayasPayload, himalayasAdapter } from '../src/server/scrapers/himalayas.js';
import { parseArbeitnowPayload, arbeitnowAdapter } from '../src/server/scrapers/arbeitnow.js';
import { parseWorkingNomadsPayload, workingnomadsAdapter } from '../src/server/scrapers/workingnomads.js';

function makeCtx(feedCache?: Map<string, Promise<unknown>>): AdapterContext {
  const settings: AppSettings = {
    browser: 'chrome',
    browserExecutablePath: '',
    headless: true,
    enabledSources: ['remotive', 'remoteok', 'jobicy', 'wwr', 'himalayas', 'arbeitnow', 'workingnomads'],
    watchlistKeywords: ['data analyst', 'react'],
    liveSearchMaxPages: 2,
    updateDbMaxPages: 2,
    linkedinRegions: ['indonesia', 'worldwide_remote'],
  };
  return {
    settings,
    signal: new AbortController().signal,
    feedCache,
  };
}

describe('Global remote adapters parsers', () => {
  it('parses Remotive JSON response', () => {
    const jobs = parseRemotivePayload({
      jobs: [
        {
          url: 'https://remotive.com/remote-jobs/software-dev/react-dev-1',
          title: 'React Developer',
          company_name: 'Acme Remote',
          candidate_required_location: 'Worldwide',
          salary: '$80k - $100k',
          description: '<p>Build <strong>React</strong> interfaces remotely.</p>',
          tags: ['React', 'TypeScript'],
          publication_date: '2026-11-28T10:00:00',
        },
      ],
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('remotive');
    expect(jobs[0]?.workModeHint).toBe('remote_worldwide');
    expect(jobs[0]?.description).toContain('Build React interfaces remotely.');
  });

  it('parses RemoteOK JSON array (skipping legal metadata element) and filters by query', () => {
    const jobs = parseRemoteOkPayload(
      [
        { legal: 'metadata' },
        {
          url: 'https://remoteok.com/remote-jobs/123',
          position: 'Senior Node Engineer',
          company: 'CloudCo',
          location: 'Worldwide',
          salary_min: 90000,
          salary_max: 120000,
          description: 'Node.js and TypeScript backend systems.',
          tags: ['node', 'typescript'],
          date: '2026-11-27T00:00:00Z',
        },
      ],
      'node'
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.salaryMin).toBe(90000);
    expect(jobs[0]?.salaryCurrency).toBe('USD');
  });

  it('parses Jobicy JSON response', () => {
    const jobs = parseJobicyPayload({
      jobs: [
        {
          url: 'https://jobicy.com/jobs/123',
          jobTitle: 'Data Analyst',
          companyName: 'hims &#038; hers',
          jobGeo: 'Anywhere',
          annualSalaryMin: 60000,
          annualSalaryMax: 75000,
          salaryCurrency: 'USD',
          jobDescription: '<p>Analyze SQL and Looker dashboards.</p>',
          jobIndustry: ['Data'],
          pubDate: '2026-11-26T00:00:00Z',
        },
      ],
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('jobicy');
    expect(jobs[0]?.title).toBe('Data Analyst');
    expect(jobs[0]?.company).toBe('hims & hers');
  });

  it('parses We Work Remotely RSS feed and filters by query', () => {
    const xml = `
      <rss version="2.0"><channel>
        <item>
          <title>Acme Labs: Full Stack Engineer</title>
          <link>https://weworkremotely.com/remote-jobs/acme-full-stack</link>
          <region>Anywhere in the World</region>
          <pubDate>Fri, 27 Nov 2026 12:00:00 +0000</pubDate>
          <description><![CDATA[<p>TypeScript and React full stack role.</p>]]></description>
        </item>
      </channel></rss>
    `;
    const jobs = parseWwrRss(xml, 'react');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.company).toBe('Acme Labs');
    expect(jobs[0]?.title).toBe('Full Stack Engineer');
  });

  it('returns postedAt: null without throwing when remote feeds contain malformed dates', () => {
    const remotive = parseRemotivePayload({
      jobs: [{ url: 'https://remotive.com/jobs/bad-date', title: 'Engineer', publication_date: 'not-a-date' }],
    });
    const remoteok = parseRemoteOkPayload([
      { url: 'https://remoteok.com/jobs/bad-date', position: 'Engineer', date: 'invalid-date' },
    ]);
    const jobicy = parseJobicyPayload({
      jobs: [{ url: 'https://jobicy.com/jobs/bad-date', jobTitle: 'Engineer', pubDate: '??/??/????' }],
    });
    const wwr = parseWwrRss(
      `<rss version="2.0"><channel><item><title>Acme: Engineer</title><link>https://weworkremotely.com/1</link><pubDate>bad-date</pubDate><description>Desc</description></item></channel></rss>`
    );

    expect(remotive[0]?.postedAt).toBeNull();
    expect(remoteok[0]?.postedAt).toBeNull();
    expect(jobicy[0]?.postedAt).toBeNull();
    expect(wwr[0]?.postedAt).toBeNull();
  });

  it('preserves headings, paragraphs, and bullet lists in stripHtml (including nested li > p)', () => {
    const html =
      '<h3>Responsibilities</h3><p>Lead the team.</p><ul><li><p>Build APIs</p></li><li><div>Review PRs</div></li></ul>';
    const text = stripHtml(html);
    expect(text).toContain('## Responsibilities');
    expect(text).toContain('Lead the team.');
    expect(text).toContain('- Build APIs');
    expect(text).toContain('- Review PRs');
    expect(text).not.toMatch(/^-\s*$/m);
  });

  it('enforces word boundaries in matchesQueryText so short tokens do not false-match', () => {
    expect(matchesQueryText('We build systems through three phases', 'ui')).toBe(false);
    expect(matchesQueryText('We build systems through three phases', 'hr')).toBe(false);
    expect(matchesQueryText('Senior JavaScript Developer', 'java')).toBe(false);
    expect(matchesQueryText('Senior UI/UX Designer', 'ui')).toBe(true);
    expect(matchesQueryText('HR Generalist & Recruiter', 'hr')).toBe(true);
    expect(matchesQueryText('Senior Java Backend Engineer', 'java')).toBe(true);
  });

  it('parses Himalayas JSON search payload with salary, locationRestrictions, and epoch/ISO dates', () => {
    const jobs = parseHimalayasPayload({
      jobs: [
        {
          guid: 'https://himalayas.app/companies/acme/jobs/data-analyst',
          applicationLink: 'https://himalayas.app/companies/acme/jobs/data-analyst',
          title: 'Senior Data Analyst',
          companyName: 'Acme Remote',
          minSalary: 70000,
          maxSalary: 95000,
          currency: 'USD',
          locationRestrictions: [],
          categories: ['Data', 'Analytics'],
          description: '<p>Build SQL models and executive dashboards.</p>',
          pubDate: 1764288000,
        },
        {
          guid: 'https://himalayas.app/companies/beta/jobs/us-only',
          title: 'US Data Engineer',
          companyName: 'Beta',
          maxSalary: 110000,
          locationRestrictions: ['United States'],
          description: '<p>US only role.</p>',
          pubDate: '2026-11-28T00:00:00Z',
        },
      ],
    });
    expect(jobs).toHaveLength(2);
    expect(jobs[0]?.source).toBe('himalayas');
    expect(jobs[0]?.workModeHint).toBe('remote_worldwide');
    expect(jobs[0]?.salaryMin).toBe(70000);
    expect(jobs[0]?.salaryCurrency).toBe('USD');
    expect(jobs[0]?.postedAt).toMatch(/^20\d\d-/);
    expect(jobs[1]?.workModeHint).toBe('remote_country');
    expect(jobs[1]?.locationRaw).toBe('United States');
    expect(jobs[1]?.salaryMin).toBeNull();
    expect(jobs[1]?.salaryMax).toBe(110000);
    expect(jobs[1]?.salaryCurrency).toBe('USD');
  });

  it('parses Arbeitnow paginated JSON payload and filters by query', () => {
    const jobs = parseArbeitnowPayload(
      {
        data: [
          {
            slug: 'data-analyst-berlin',
            company_name: 'EuroTech GmbH',
            title: 'Data Analyst',
            description: '<p>Analyze product funnels using SQL and Python.</p>',
            remote: true,
            url: 'https://www.arbeitnow.com/jobs/companies/eurotech/data-analyst-berlin',
            tags: ['Data', 'SQL'],
            location: 'Berlin, Germany',
            created_at: 1764288000,
          },
          {
            slug: 'remote-us-analyst',
            company_name: 'US Corp',
            title: 'Data Analyst Remote US',
            description: '<p>SQL role.</p>',
            remote: true,
            url: 'https://www.arbeitnow.com/jobs/companies/us/remote-us-analyst',
            location: 'Remote - US',
          },
          {
            slug: 'onsite-unknown-analyst',
            company_name: 'Local GmbH',
            title: 'Onsite Data Analyst',
            description: '<p>SQL role.</p>',
            remote: false,
            url: 'https://www.arbeitnow.com/jobs/companies/local/onsite-unknown-analyst',
            location: '',
          },
          {
            slug: 'chef-munich',
            company_name: 'Kitchen Co',
            title: 'Head Chef',
            description: '<p>Cooking role.</p>',
            remote: false,
            url: 'https://www.arbeitnow.com/jobs/companies/kitchen/chef-munich',
            tags: ['Hospitality'],
            location: 'Munich',
            created_at: 1764288000,
          },
        ],
      },
      'data analyst'
    );
    expect(jobs).toHaveLength(3);
    expect(jobs[0]?.source).toBe('arbeitnow');
    expect(jobs[0]?.workModeHint).toBe('remote_country');
    expect(jobs[0]?.postedAt).toMatch(/^20\d\d-/);
    expect(jobs[1]?.workModeHint).toBe('remote_country');
    expect(jobs[2]?.locationRaw).toBe('Unknown');
    expect(jobs[2]?.workModeHint).toBe('onsite');
  });

  it('parses Working Nomads JSON array and filters by query', () => {
    const jobs = parseWorkingNomadsPayload(
      [
        {
          url: 'https://www.workingnomads.com/jobs/product-designer-nomad',
          title: 'Product Designer',
          description: '<p>Design Figma systems remotely.</p>',
          company_name: 'Nomad Studio',
          category_name: 'Design',
          tags: 'figma,ui,ux',
          location: 'Anywhere',
          pub_date: '2026-11-29T10:00:00Z',
        },
        {
          url: 'https://www.workingnomads.com/jobs/de-designer',
          title: 'Senior Designer',
          description: '<p>Design systems.</p>',
          company_name: 'Euro Studio',
          location: 'Remote, Germany',
        },
        {
          url: 'https://www.workingnomads.com/jobs/remote-designer',
          title: 'UI Designer',
          description: '<p>Design interfaces.</p>',
          company_name: 'Global Studio',
          location: 'Remote',
        },
      ],
      'designer'
    );
    expect(jobs).toHaveLength(3);
    expect(jobs[0]?.source).toBe('workingnomads');
    expect(jobs[0]?.workModeHint).toBe('remote_worldwide');
    expect(jobs[0]?.tags).toEqual(['Design', 'figma', 'ui', 'ux']);
    expect(jobs[1]?.workModeHint).toBe('remote_country');
    expect(jobs[2]?.workModeHint).toBe('remote_worldwide');
  });
});

describe('Global remote adapters fetch behavior & feedCache', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reuses feedCache across multiple queries for workingnomads, remoteok, wwr, and arbeitnow', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('workingnomads.com')) {
        return new Response(
          JSON.stringify([
            {
              url: 'https://www.workingnomads.com/jobs/1',
              title: 'React Engineer',
              company_name: 'Nomad',
              description: 'React work',
              location: 'Anywhere',
            },
            {
              url: 'https://www.workingnomads.com/jobs/2',
              title: 'Data Analyst',
              company_name: 'Nomad',
              description: 'SQL work',
              location: 'Anywhere',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('remoteok.com')) {
        return new Response(
          JSON.stringify([
            { legal: 'metadata' },
            { url: 'https://remoteok.com/1', position: 'React Engineer', company: 'ROK', description: 'React' },
            { url: 'https://remoteok.com/2', position: 'Data Analyst', company: 'ROK', description: 'SQL' },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('weworkremotely.com')) {
        return new Response(
          `<rss version="2.0"><channel>
            <item><title>Acme: React Engineer</title><link>https://weworkremotely.com/1</link><description>React</description></item>
            <item><title>Beta: Data Analyst</title><link>https://weworkremotely.com/2</link><description>SQL</description></item>
          </channel></rss>`,
          { status: 200 }
        );
      }
      if (url.includes('arbeitnow.com')) {
        return new Response(
          JSON.stringify({
            data: [
              { url: 'https://www.arbeitnow.com/1', title: 'React Engineer', company_name: 'Euro', remote: true },
              { url: 'https://www.arbeitnow.com/2', title: 'Data Analyst', company_name: 'Euro', remote: true },
            ],
            links: { next: null },
          }),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const feedCache = new Map<string, Promise<unknown>>();
    const ctx = makeCtx(feedCache);

    for (const adapter of [workingnomadsAdapter, remoteokAdapter, wwrAdapter, arbeitnowAdapter]) {
      const r1 = await adapter.search({ query: 'react' }, ctx);
      const r2 = await adapter.search({ query: 'data analyst' }, ctx);
      expect(r1.status).toBe('ok');
      expect(r1.jobs).toHaveLength(1);
      expect(r1.jobs[0]?.title).toBe('React Engineer');
      expect(r2.status).toBe('ok');
      expect(r2.jobs).toHaveLength(1);
      expect(r2.jobs[0]?.title).toBe('Data Analyst');
    }

    // 4 adapters x 2 queries = 8 searches, but only 4 HTTP fetches (1 per adapter)
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('evicts failed feedCache entries so transient errors do not poison subsequent retries', async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response('Server Error', { status: 500 });
      }
      return new Response(
        JSON.stringify([
          {
            url: 'https://www.workingnomads.com/jobs/1',
            title: 'Data Analyst',
            company_name: 'Nomad',
            description: 'SQL',
          },
        ]),
        { status: 200 }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const feedCache = new Map<string, Promise<unknown>>();
    const ctx = makeCtx(feedCache);

    const first = await workingnomadsAdapter.search({ query: 'data analyst' }, ctx);
    expect(first.status).toBe('error');

    const second = await workingnomadsAdapter.search({ query: 'data analyst' }, ctx);
    expect(second.status).toBe('ok');
    expect(second.jobs).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('scales remotive limit and jobicy count with maxPages', async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        requestedUrls.push(String(input));
        return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
      })
    );

    const ctx = makeCtx();
    await remotiveAdapter.search({ query: 'react', maxPages: 3 }, ctx);
    await jobicyAdapter.search({ query: 'react', maxPages: 2 }, ctx);

    const remotiveUrl = new URL(requestedUrls[0]!);
    expect(remotiveUrl.searchParams.get('limit')).toBe('100');

    const jobicyUrl = new URL(requestedUrls[1]!);
    expect(jobicyUrl.searchParams.get('count')).toBe('50');
  });

  it('paginates Himalayas and preserves earlier pages when page 2 is rate-limited', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          const jobs = Array.from({ length: 15 }, (_, i) => ({
            guid: `https://himalayas.app/jobs/${i + 1}`,
            title: `Analyst ${i + 1}`,
            companyName: 'Acme',
            locationRestrictions: [],
            description: 'SQL',
          }));
          return new Response(JSON.stringify({ jobs }), { status: 200 });
        }
        return new Response('Rate limited', { status: 429 });
      })
    );

    const res = await himalayasAdapter.search({ query: 'analyst', maxPages: 2 }, makeCtx());
    expect(res.status).toBe('ok');
    expect(res.jobs).toHaveLength(15);
    expect(res.message).toContain('429');
  });
});
