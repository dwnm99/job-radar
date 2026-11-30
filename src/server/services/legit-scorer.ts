import type { LegitSignal, SourceId } from '../../shared/types.js';

const UPFRONT_FEE_PATTERN =
  /\b(registration fee|training fee|admin(?:istration)? fee|security deposit|starter kit|biaya administrasi|biaya pendaftaran|uang jaminan|transfer biaya|beli paket|biaya pelatihan|biaya seragam)\b/i;

const MLM_HYPE_PATTERN =
  /\b(penghasilan tidak terbatas|gaji puluhan juta|tanpa pengalaman gaji|rekrut member|bisnis rumahan modal kecil|unlimited passive income|get rich quick|multi[- ]level marketing|mlm)\b/i;

const UNOFFICIAL_CONTACT_PATTERN =
  /(?:wa\.me\/|whatsapp|\bwa\b\s*[:.]?\s*(?:\+?62\s*|0)?8[\d\s-]{7,}|t\.me\/|telegram\s*@|[\w.+-]+@(?:gmail|yahoo|hotmail|outlook)\.com)/i;

const ANONYMOUS_EMPLOYER_PATTERN =
  /^(confidential(?:\s+company)?|anonymous(?:\s+company)?|undisclosed(?:\s+company)?|private company|perusahaan rahasia|rahasia|n\/a|unknown|-)$/i;

export function scoreJobLegitimacy(input: {
  source: SourceId;
  sourceUrl: string;
  company: string;
  description: string;
  postedAt: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  now?: Date;
}): { score: number; signals: LegitSignal[]; isStale: boolean } {
  const now = input.now ?? new Date();
  const signals: LegitSignal[] = [];
  let score = 60;

  const companyTrimmed = (input.company || '').trim();
  const descTrimmed = (input.description || '').trim();

  // Positive signals
  if (/^https?:\/\//i.test(input.sourceUrl)) {
    score += 15;
    signals.push({
      code: 'direct_source_url',
      label: `Direct listing from ${input.source}`,
      impact: 15,
      kind: 'positive',
    });
  }

  const isAnonymous = !companyTrimmed || companyTrimmed.length < 2 || ANONYMOUS_EMPLOYER_PATTERN.test(companyTrimmed);
  if (isAnonymous) {
    score -= 20;
    signals.push({
      code: 'anonymous_employer',
      label: 'Vague or confidential company name',
      impact: -20,
      kind: 'warning',
    });
  } else {
    score += 10;
    signals.push({
      code: 'named_company',
      label: 'Identified employer',
      impact: 10,
      kind: 'positive',
    });
  }

  if (descTrimmed.length >= 300) {
    score += 10;
    signals.push({
      code: 'detailed_description',
      label: 'Detailed role description',
      impact: 10,
      kind: 'positive',
    });
  } else if (descTrimmed.length < 120) {
    score -= 15;
    signals.push({
      code: 'thin_description',
      label: 'Very short or boilerplate description',
      impact: -15,
      kind: 'warning',
    });
  }

  let isStale = false;
  if (input.postedAt) {
    const postedTime = Date.parse(input.postedAt);
    if (!Number.isNaN(postedTime)) {
      const ageDays = (now.getTime() - postedTime) / (1000 * 60 * 60 * 24);
      if (ageDays <= 14) {
        score += 10;
        signals.push({
          code: 'fresh_posting',
          label: 'Recently posted (within 14 days)',
          impact: 10,
          kind: 'positive',
        });
      } else if (ageDays > 30) {
        isStale = true;
        score -= 15;
        signals.push({
          code: 'stale_posting',
          label: 'Posted over 30 days ago (possible ghost job)',
          impact: -15,
          kind: 'warning',
        });
      }
    }
  }

  if (input.salaryMin || input.salaryMax) {
    score += 5;
    signals.push({
      code: 'salary_disclosed',
      label: 'Salary range disclosed',
      impact: 5,
      kind: 'positive',
    });
  }

  // Red flags
  if (UPFRONT_FEE_PATTERN.test(descTrimmed)) {
    score -= 40;
    signals.push({
      code: 'upfront_fee',
      label: 'Mentions upfront fees, deposit, or training payment',
      impact: -40,
      kind: 'red_flag',
    });
  }

  if (MLM_HYPE_PATTERN.test(descTrimmed)) {
    score -= 30;
    signals.push({
      code: 'mlm_hype',
      label: 'Contains MLM or unrealistic income claims',
      impact: -30,
      kind: 'red_flag',
    });
  }

  if (UNOFFICIAL_CONTACT_PATTERN.test(descTrimmed)) {
    score -= 25;
    signals.push({
      code: 'unofficial_contact',
      label: 'Asks to apply via WhatsApp, Telegram, or personal email',
      impact: -25,
      kind: 'red_flag',
    });
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    signals,
    isStale,
  };
}
