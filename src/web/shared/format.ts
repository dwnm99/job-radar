import type { WorkMode } from '../../shared/types.js';

export const WORK_MODE_LABELS: Record<WorkMode, string> = {
  onsite: 'On-site',
  hybrid: 'Hybrid',
  remote_country: 'Remote (Country)',
  remote_worldwide: 'Remote Worldwide',
  unknown: 'Unspecified',
};

export function formatSalary(min: number | null, max: number | null, currency: string | null): string | null {
  if (!min && !max) return null;
  const cur = currency || 'USD';
  const fmt = (n: number) => {
    if (cur === 'IDR' && n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
    if (n >= 1000) return `${Math.round(n / 1000)}k`;
    return String(n);
  };
  if (min && max && min !== max) return `${cur} ${fmt(min)} - ${fmt(max)}`;
  return `${cur} ${fmt(min ?? max!)}`;
}

export function formatRelativeDate(iso: string | null): string {
  if (!iso) return 'Recent';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'Recent';
  const diffDays = Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return '1d ago';
  return `${diffDays}d ago`;
}

export function getLegitBadgeStyle(score: number): { label: string; bg: string; text: string } {
  if (score >= 80) return { label: `Legit ${score}`, bg: 'var(--legit-high-bg)', text: 'var(--legit-high-text)' };
  if (score >= 60) return { label: `Legit ${score}`, bg: 'var(--legit-good-bg)', text: 'var(--legit-good-text)' };
  if (score >= 40) return { label: `Caution ${score}`, bg: 'var(--legit-caution-bg)', text: 'var(--legit-caution-text)' };
  return { label: `Risk ${score}`, bg: 'var(--legit-risk-bg)', text: 'var(--legit-risk-text)' };
}

export function getWorkModeBadgeStyle(mode: WorkMode): { bg: string; text: string } {
  switch (mode) {
    case 'hybrid':
      return { bg: 'var(--mode-hybrid-bg)', text: 'var(--mode-hybrid-text)' };
    case 'remote_country':
    case 'remote_worldwide':
      return { bg: 'var(--mode-remote-bg)', text: 'var(--mode-remote-text)' };
    case 'onsite':
    case 'unknown':
    default:
      return { bg: 'var(--mode-onsite-bg)', text: 'var(--mode-onsite-text)' };
  }
}

export function safeExternalUrl(url: string): string | undefined {
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
}
