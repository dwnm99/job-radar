import { describe, expect, it } from 'vitest';
import { parseTechInAsiaPayload } from '../src/server/scrapers/techinasia.js';
import { parseKitaLulusDetailHtml, parseKitaLulusHtml } from '../src/server/scrapers/kitalulus.js';
import { ADAPTER_REGISTRY } from '../src/server/scrapers/index.js';
import { ALL_SOURCES, SOURCE_META } from '../src/shared/types.js';

describe('SEA & Indonesian Phase 2 adapters', () => {
  it('parses Tech in Asia /api/2.0/job-postings JSON payload', () => {
    const jobs = parseTechInAsiaPayload({
      data: [
        {
          id: 'db2ed6b0-79bd-49ca-ad8c-c75221c057f3',
          title: 'Senior Data Analyst',
          is_remote: false,
          work_arrangement: 'hybrid',
          salary_min: 15_000_000,
          salary_max: 22_000_000,
          description: '<p>Lead analytics across Indonesia growth teams.</p>',
          published_at: '2026-12-01 08:30:00',
          city: { name: 'Jakarta', country: { name: 'Indonesia' } },
          company: { name: 'PT Tech Nusantara' },
          currency: { currency_code: 'IDR' },
          job_skills: [{ name: 'SQL' }, { name: 'Python' }],
        },
      ],
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe('techinasia');
    expect(jobs[0]?.sourceUrl).toBe('https://www.techinasia.com/jobs/db2ed6b0-79bd-49ca-ad8c-c75221c057f3');
    expect(jobs[0]?.locationRaw).toBe('Jakarta, Indonesia');
    expect(jobs[0]?.workModeHint).toBe('hybrid');
    expect(jobs[0]?.salaryMin).toBe(15_000_000);
    expect(jobs[0]?.salaryCurrency).toBe('IDR');
    expect(jobs[0]?.tags).toEqual(['SQL', 'Python']);

    const maxOnly = parseTechInAsiaPayload({
      data: [
        {
          id: 'max-only-1',
          title: 'Product Analyst',
          salary_min: null,
          salary_max: 20_000_000,
          currency: null,
          company: { name: 'PT MaxOnly' },
        },
      ],
    });
    expect(maxOnly[0]?.salaryMin).toBeNull();
    expect(maxOnly[0]?.salaryMax).toBe(20_000_000);
    expect(maxOnly[0]?.salaryCurrency).toBe('IDR');
  });

  it('parses KitaLulus search cards and JSON-LD detail HTML', () => {
    const html = `
      <div>
        <a href="/lowongan/detail/data-analyst-officer-pigx?utm=1#section">
          <h3>Data Analyst Officer</h3>
          <p>PT Trinitas Strategi Solusi</p>
          <p>Jakarta Selatan, DKI Jakarta</p>
          <p>Minimal S1</p>
          <p>Rp 5.729.877 - Rp 6.000.000</p>
        </a>
        <a href="/lowongan/detail/remote-bi-analyst#top">
          <h3>BI Analyst</h3>
          <p>Malang, Jawa Timur</p>
          <p>Remote</p>
          <p>PT Analitika Nusantara</p>
        </a>
      </div>
    `;
    const jobs = parseKitaLulusHtml(html);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]?.source).toBe('kitalulus');
    expect(jobs[0]?.sourceUrl).toBe('https://www.kitalulus.com/lowongan/detail/data-analyst-officer-pigx');
    expect(jobs[0]?.title).toBe('Data Analyst Officer');
    expect(jobs[0]?.company).toBe('PT Trinitas Strategi Solusi');
    expect(jobs[0]?.locationRaw).toBe('Jakarta Selatan, DKI Jakarta');
    expect(jobs[0]?.salaryText).toContain('Rp 5.729.877');
    expect(jobs[1]?.sourceUrl).toBe('https://www.kitalulus.com/lowongan/detail/remote-bi-analyst');
    expect(jobs[1]?.company).toBe('PT Analitika Nusantara');
    expect(jobs[1]?.locationRaw).toBe('Malang, Jawa Timur');

    const detailHtml = `
      <script type="application/ld+json">
        {"@type":"JobPosting","hiringOrganization":{"name":"PT Trinitas Strategi Solusi"},"description":"<p>Prepare weekly Excel and SQL sales reports.</p>","datePosted":"2026-11-30"}
      </script>
    `;
    const detail = parseKitaLulusDetailHtml(detailHtml);
    expect(detail?.description).toContain('Prepare weekly Excel and SQL sales reports.');
    expect(detail?.company).toBe('PT Trinitas Strategi Solusi');
  });

  it('falls back to DOM description on KitaLulus detail pages without JSON-LD', () => {
    const domDetailHtml = `
      <main>
        <article>
          <p>${'Responsible for data pipelines, SQL reporting, and analytics dashboards across core business units. '.repeat(2)}</p>
        </article>
      </main>
    `;
    const detail = parseKitaLulusDetailHtml(domDetailHtml);
    expect(detail?.description).toContain('Responsible for data pipelines');
  });

  it('registers all 15 adapters in ADAPTER_REGISTRY with matching kinds', () => {
    expect(Object.keys(ADAPTER_REGISTRY)).toHaveLength(15);
    for (const id of ALL_SOURCES) {
      const adapter = ADAPTER_REGISTRY[id];
      expect(adapter).toBeDefined();
      expect(adapter.id).toBe(id);
      expect(adapter.kind).toBe(SOURCE_META[id].kind);
    }
  });
});
