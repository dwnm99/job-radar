import { describe, expect, it } from 'vitest';
import { scoreJobLegitimacy } from '../src/server/services/legit-scorer.js';

const NOW = new Date('2026-11-30T10:00:00Z');

describe('scoreJobLegitimacy', () => {
  it('gives high score to fresh, detailed listing with clear company and salary', () => {
    const res = scoreJobLegitimacy({
      source: 'glints',
      sourceUrl: 'https://glints.com/id/opportunities/jobs/123',
      company: 'PT Contoh Teknologi',
      description: 'We are looking for a Frontend Engineer. '.repeat(15),
      postedAt: '2026-11-28T00:00:00Z',
      salaryMin: 15_000_000,
      salaryMax: 22_000_000,
      now: NOW,
    });
    expect(res.score).toBe(100);
    expect(res.isStale).toBe(false);
    expect(res.signals.some((s) => s.kind === 'red_flag')).toBe(false);
  });

  it('flags Indonesian upfront fee and WhatsApp-only scam posts heavily', () => {
    const res = scoreJobLegitimacy({
      source: 'glints',
      sourceUrl: 'https://glints.com/id/opportunities/jobs/999',
      company: 'Confidential Company',
      description: 'Lowongan admin! Penghasilan tidak terbatas. Ada biaya administrasi awal, hubungi WA 081234567890 atau kirim ke hr.rekrut@gmail.com',
      postedAt: '2026-11-29T00:00:00Z',
      salaryMin: null,
      salaryMax: null,
      now: NOW,
    });
    expect(res.score).toBeLessThan(35);
    const codes = res.signals.map((s) => s.code);
    expect(codes).toContain('upfront_fee');
    expect(codes).toContain('mlm_hype');
    expect(codes).toContain('unofficial_contact');
    expect(codes).toContain('anonymous_employer');
  });

  it('marks postings older than 30 days as stale and penalizes score', () => {
    const res = scoreJobLegitimacy({
      source: 'remotive',
      sourceUrl: 'https://remotive.com/remote-jobs/software-dev/1',
      company: 'Acme Global',
      description: 'Build reliable APIs and web services across teams. '.repeat(12),
      postedAt: '2026-10-01T00:00:00Z',
      salaryMin: null,
      salaryMax: null,
      now: NOW,
    });
    expect(res.isStale).toBe(true);
    expect(res.signals.some((s) => s.code === 'stale_posting')).toBe(true);
  });

  it('detects Indonesian +62 and 62 WhatsApp formats after WA', () => {
    const plus62 = scoreJobLegitimacy({
      source: 'glints',
      sourceUrl: 'https://glints.com/id/opportunities/jobs/1001',
      company: 'PT Contoh Maju',
      description: 'Kirim lamaran lengkap dan hubungi WA: +62 812-3456-7890 untuk proses interview cepat.',
      postedAt: '2026-11-29T00:00:00Z',
      salaryMin: null,
      salaryMax: null,
      now: NOW,
    });
    const plain62 = scoreJobLegitimacy({
      source: 'glints',
      sourceUrl: 'https://glints.com/id/opportunities/jobs/1002',
      company: 'PT Contoh Maju',
      description: 'Silakan chat WA 6281234567890 untuk info lebih lanjut mengenai lowongan kerja ini.',
      postedAt: '2026-11-29T00:00:00Z',
      salaryMin: null,
      salaryMax: null,
      now: NOW,
    });
    expect(plus62.signals.some((s) => s.code === 'unofficial_contact')).toBe(true);
    expect(plain62.signals.some((s) => s.code === 'unofficial_contact')).toBe(true);
  });
});
