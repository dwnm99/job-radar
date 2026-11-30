import type { WorkMode } from './types.js';

const LEGAL_PREFIXES = /^(pt|cv|ud|pd|yayasan)\b\.?\s*/i;
const LEGAL_SUFFIXES = /\b(tbk|persero|inc|llc|ltd|pte\.?\s*ltd|corp|co\.?\s*ltd|gmbh|sdn\.?\s*bhd)\.?$/gi;

const ID_CITY_ALIASES: Array<[RegExp, string]> = [
  [/\b(jakarta|jaksel|jakpus|jakbar|jaktim|jakut|dki jakarta|south jakarta|central jakarta|west jakarta|east jakarta|north jakarta)\b/i, 'Jakarta'],
  [/\b(bandung|cimahi)\b/i, 'Bandung'],
  [/\b(surabaya|sidoarjo|gresik)\b/i, 'Surabaya'],
  [/\b(yogyakarta|jogja|sleman|bantul)\b/i, 'Yogyakarta'],
  [/\b(bali|denpasar|badung|ubud|canggu|kuta)\b/i, 'Bali'],
  [/\b(tangerang|bsd|serpong|bintaro)\b/i, 'Tangerang'],
  [/\b(bekasi|cikarang)\b/i, 'Bekasi'],
  [/\b(depok|bogor)\b/i, 'Bogor / Depok'],
  [/\b(semarang)\b/i, 'Semarang'],
  [/\b(medan)\b/i, 'Medan'],
  [/\b(makassar)\b/i, 'Makassar'],
  [/\b(malang)\b/i, 'Malang'],
  [/\b(batam)\b/i, 'Batam'],
  [/\b(palembang)\b/i, 'Palembang'],
  [/\b(balikpapan|samarinda)\b/i, 'Kalimantan Timur'],
];

const COUNTRY_PATTERNS: Array<[RegExp, string]> = [
  [/\b(indonesia|idn)\b/i, 'Indonesia'],
  [/\b(singapore|sgp)\b/i, 'Singapore'],
  [/\b(malaysia|kuala lumpur)\b/i, 'Malaysia'],
  [/\b(united states|usa|us only|u\.s\.)\b/i, 'United States'],
  [/\b(united kingdom|uk only|london)\b/i, 'United Kingdom'],
  [/\b(australia|sydney|melbourne)\b/i, 'Australia'],
  [/\b(germany|berlin|munich)\b/i, 'Germany'],
  [/\b(netherlands|amsterdam)\b/i, 'Netherlands'],
  [/\b(japan|tokyo)\b/i, 'Japan'],
  [/\b(canada|toronto|vancouver)\b/i, 'Canada'],
  [/\b(europe|emea|eu only)\b/i, 'Europe'],
  [/\b(apac|asia)\b/i, 'APAC'],
];

export function normalizeCompanyName(raw: string): string {
  return raw
    .trim()
    .replace(LEGAL_PREFIXES, '')
    .replace(/[.,()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(LEGAL_SUFFIXES, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeWorkModeAndLocation(input: {
  locationRaw: string;
  title?: string;
  description?: string;
  workModeHint?: WorkMode;
  defaultCountry?: string | null;
}): { workMode: WorkMode; city: string | null; country: string | null } {
  const loc = (input.locationRaw || '').trim();
  const combined = `${loc} ${input.title || ''}`.toLowerCase();
  const descSample = (input.description || '').slice(0, 600).toLowerCase();

  let city: string | null = null;
  let country: string | null = null;

  for (const [pattern, normalizedCity] of ID_CITY_ALIASES) {
    if (pattern.test(loc)) {
      city = normalizedCity;
      country = 'Indonesia';
      break;
    }
  }

  if (!country) {
    for (const [pattern, normalizedCountry] of COUNTRY_PATTERNS) {
      if (pattern.test(loc)) {
        country = normalizedCountry;
        break;
      }
    }
  }

  const isWorldwidePhrase = /\b(worldwide|anywhere|global|work from anywhere|wfa|all countries)\b/i.test(loc);
  const isRemotePhrase = /\b(remote|wfh|work from home|kerja dari rumah)\b/i.test(combined) || /\b(100% remote|fully remote)\b/i.test(descSample);
  const isHybridPhrase = /\b(hybrid|hibrida|wfo\/wfh|wfh\/wfo)\b/i.test(combined) || /\b(hybrid working|sistem hybrid)\b/i.test(descSample);
  const isOnsitePhrase = /\b(on-?site|onsite|wfo|work from office|di kantor)\b/i.test(combined);

  let workMode: WorkMode = input.workModeHint ?? 'unknown';

  if (isHybridPhrase) {
    workMode = 'hybrid';
  } else if (isWorldwidePhrase) {
    workMode = 'remote_worldwide';
    country = 'Worldwide';
    city = null;
  } else if (isRemotePhrase) {
    if (country && country !== 'Worldwide') {
      workMode = 'remote_country';
    } else if (input.workModeHint === 'remote_worldwide' || !input.defaultCountry) {
      workMode = 'remote_worldwide';
      country = 'Worldwide';
    } else {
      workMode = 'remote_country';
      country = input.defaultCountry;
    }
  } else if (isOnsitePhrase) {
    workMode = 'onsite';
  } else if (workMode === 'unknown' && city) {
    workMode = 'onsite';
  }

  if (!country && workMode !== 'remote_worldwide' && input.defaultCountry) {
    country = input.defaultCountry;
  }
  if (workMode === 'remote_worldwide') {
    country = 'Worldwide';
  }

  return { workMode, city, country };
}

export function parseSalaryRange(text?: string | null): {
  min: number | null;
  max: number | null;
  currency: string | null;
} {
  if (!text) return { min: null, max: null, currency: null };
  const cleaned = text.trim();

  let currency: string | null = null;
  if (/\b(idr|rp)\b|rp\.?\s*\d/i.test(cleaned)) currency = 'IDR';
  else if (/\bsgd\b|s\$/i.test(cleaned)) currency = 'SGD';
  else if (/\beur\b|€/i.test(cleaned)) currency = 'EUR';
  else if (/\bgbp\b|£/i.test(cleaned)) currency = 'GBP';
  else if (/\busd\b|\$/i.test(cleaned)) currency = 'USD';

  const hasJuta = /(?:\d|\b)(?:juta|jt)\b/i.test(cleaned);
  const hasK = /\d\s*k\b/i.test(cleaned);
  const multiplier = hasJuta ? 1_000_000 : hasK ? 1_000 : 1;

  const rawNums = cleaned.match(/\d[\d.,]*/g);
  if (!rawNums || rawNums.length === 0) {
    return { min: null, max: null, currency: null };
  }

  const parsed = rawNums
    .map((n) => {
      // Handle Indonesian dot thousand separators like 12.000.000
      const normalized = /^\d{1,3}(\.\d{3})+$/.test(n) ? n.replace(/\./g, '') : n.replace(/,/g, '');
      return Math.round(Number(normalized) * multiplier);
    })
    .filter((n) => Number.isFinite(n) && n > 0);

  if (parsed.length === 0) return { min: null, max: null, currency: null };
  const min = parsed[0] ?? null;
  const max = parsed[1] ?? min;
  return { min, max, currency: currency ?? (hasJuta ? 'IDR' : 'USD') };
}

export function computeDedupeKey(input: {
  companyNormalized: string;
  title: string;
  workMode: WorkMode;
  country: string | null;
  city: string | null;
}): string {
  const normTitle = input.title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [
    input.companyNormalized,
    normTitle,
    input.workMode,
    (input.country || '').toLowerCase(),
    (input.city || '').toLowerCase(),
  ].join('|');
}
