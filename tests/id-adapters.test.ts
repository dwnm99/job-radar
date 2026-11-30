import { describe, expect, it } from 'vitest';
import { detectChallengePage } from '../src/server/scrapers/browser.js';
import { parseGlintsHtml } from '../src/server/scrapers/glints.js';
import { parseJobStreetHtml } from '../src/server/scrapers/jobstreet.js';
import { parseKalibrrHtml } from '../src/server/scrapers/kalibrr.js';
import { parseDeallsHtml } from '../src/server/scrapers/dealls.js';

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
});
