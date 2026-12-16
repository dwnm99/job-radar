import { describe, expect, it } from 'vitest';
import {
  computeDedupeKey,
  normalizeCompanyName,
  normalizeWorkModeAndLocation,
  parseSalaryRange,
} from '../src/shared/normalize.js';

describe('normalizeCompanyName', () => {
  it('strips Indonesian and global legal suffixes and punctuation', () => {
    expect(normalizeCompanyName('PT. Contoh Teknologi Indonesia Tbk')).toBe('contoh teknologi indonesia');
    expect(normalizeCompanyName('Acme Labs, Inc.')).toBe('acme labs');
    expect(normalizeCompanyName('CV Maju Jaya')).toBe('maju jaya');
  });

  it('normalizes suffix-only or punctuation-only company names to empty string', () => {
    expect(normalizeCompanyName('PT.')).toBe('');
    expect(normalizeCompanyName('Inc.')).toBe('');
    expect(normalizeCompanyName('...')).toBe('');
  });
});

describe('normalizeWorkModeAndLocation', () => {
  it('detects Indonesian cities and maps Jakarta sub-regions to Jakarta', () => {
    const res = normalizeWorkModeAndLocation({
      locationRaw: 'Jakarta Selatan, DKI Jakarta (Hybrid)',
    });
    expect(res).toEqual({ workMode: 'hybrid', city: 'Jakarta', country: 'Indonesia' });
  });

  it('detects worldwide remote', () => {
    const res = normalizeWorkModeAndLocation({
      locationRaw: 'Worldwide / Anywhere',
      workModeHint: 'remote_worldwide',
    });
    expect(res).toEqual({ workMode: 'remote_worldwide', city: null, country: 'Worldwide' });
  });

  it('detects country-restricted remote', () => {
    const res = normalizeWorkModeAndLocation({
      locationRaw: 'Remote - Indonesia Only',
    });
    expect(res).toEqual({ workMode: 'remote_country', city: null, country: 'Indonesia' });
  });

  it('detects on-site Indonesian city when defaultCountry is Indonesia', () => {
    const res = normalizeWorkModeAndLocation({
      locationRaw: 'Bandung',
      defaultCountry: 'Indonesia',
    });
    expect(res).toEqual({ workMode: 'onsite', city: 'Bandung', country: 'Indonesia' });
  });

  it('detects MENA cities and countries accurately', () => {
    expect(normalizeWorkModeAndLocation({ locationRaw: 'Dubai, United Arab Emirates' })).toEqual({
      workMode: 'onsite',
      city: 'Dubai',
      country: 'United Arab Emirates',
    });
    expect(normalizeWorkModeAndLocation({ locationRaw: 'Riyadh, Saudi Arabia (Hybrid)' })).toEqual({
      workMode: 'hybrid',
      city: 'Riyadh',
      country: 'Saudi Arabia',
    });
    expect(normalizeWorkModeAndLocation({ locationRaw: 'Remote - Qatar' })).toEqual({
      workMode: 'remote_country',
      city: null,
      country: 'Qatar',
    });
    expect(normalizeWorkModeAndLocation({ locationRaw: 'Cairo, Egypt' })).toEqual({
      workMode: 'onsite',
      city: 'Cairo',
      country: 'Egypt',
    });
  });
});

describe('parseSalaryRange', () => {
  it('parses IDR juta ranges', () => {
    expect(parseSalaryRange('Rp 12 - 18 juta / bulan')).toEqual({
      min: 12_000_000,
      max: 18_000_000,
      currency: 'IDR',
    });
    expect(parseSalaryRange('12 - 18 juta')).toEqual({
      min: 12_000_000,
      max: 18_000_000,
      currency: 'IDR',
    });
    expect(parseSalaryRange('Rp 7-8jt')).toEqual({
      min: 7_000_000,
      max: 8_000_000,
      currency: 'IDR',
    });
  });

  it('parses USD k ranges', () => {
    expect(parseSalaryRange('$80k - $110k')).toEqual({
      min: 80_000,
      max: 110_000,
      currency: 'USD',
    });
  });

  it('returns nulls for unparseable text', () => {
    expect(parseSalaryRange('Competitive')).toEqual({ min: null, max: null, currency: null });
  });

  it('parses MENA currency salary ranges (AED, SAR, QAR, KWD, EGP)', () => {
    expect(parseSalaryRange('AED 15,000 - 20,000 / month')).toEqual({
      min: 15_000,
      max: 20_000,
      currency: 'AED',
    });
    expect(parseSalaryRange('SAR 12k - 18k')).toEqual({
      min: 12_000,
      max: 18_000,
      currency: 'SAR',
    });
    expect(parseSalaryRange('QAR 10,000')).toEqual({
      min: 10_000,
      max: 10_000,
      currency: 'QAR',
    });
    expect(parseSalaryRange('KWD 1,200 - 1,800')).toEqual({
      min: 1_200,
      max: 1_800,
      currency: 'KWD',
    });
    expect(parseSalaryRange('EGP 25,000 - 35,000')).toEqual({
      min: 25_000,
      max: 35_000,
      currency: 'EGP',
    });
  });
});

describe('computeDedupeKey', () => {
  it('produces identical keys despite casing and spacing differences', () => {
    const a = computeDedupeKey({
      companyNormalized: 'contoh teknologi',
      title: 'Senior Frontend Engineer!',
      workMode: 'hybrid',
      country: 'Indonesia',
      city: 'Jakarta',
    });
    const b = computeDedupeKey({
      companyNormalized: 'contoh teknologi',
      title: '  senior frontend   engineer ',
      workMode: 'hybrid',
      country: 'Indonesia',
      city: 'Jakarta',
    });
    expect(a).toBe(b);
  });
});
