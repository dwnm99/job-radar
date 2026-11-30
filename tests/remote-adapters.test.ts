import { describe, expect, it } from 'vitest';
import { matchesQueryText, stripHtml } from '../src/server/scrapers/types.js';
import { parseRemotivePayload } from '../src/server/scrapers/remotive.js';
import { parseRemoteOkPayload } from '../src/server/scrapers/remoteok.js';
import { parseJobicyPayload } from '../src/server/scrapers/jobicy.js';
import { parseWwrRss } from '../src/server/scrapers/wwr.js';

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
});
