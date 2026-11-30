import { describe, expect, it } from 'vitest';
import { detectChallengePage } from '../src/server/scrapers/browser.js';
import { parseGlintsDetailHtml, parseGlintsHtml } from '../src/server/scrapers/glints.js';
import { parseJobStreetHtml } from '../src/server/scrapers/jobstreet.js';
import { parseKalibrrHtml } from '../src/server/scrapers/kalibrr.js';
import { parseDeallsDetailHtml, parseDeallsHtml } from '../src/server/scrapers/dealls.js';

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
});
