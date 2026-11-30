import { Loader2, XCircle } from 'lucide-react';
import { SOURCE_META, type ScrapeRun } from '../../../shared/types.js';

interface ScrapeProgressStripProps {
  run: ScrapeRun | null;
  onCancel: () => void;
}

export function ScrapeProgressStrip({ run, onCancel }: ScrapeProgressStripProps) {
  if (!run) return null;

  return (
    <div
      className="px-4 py-2 border-b text-xs flex flex-wrap items-center gap-2"
      style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-default)' }}
    >
      <span className="font-semibold inline-flex items-center gap-1.5">
        {run.status === 'running' && <Loader2 size={14} className="animate-spin" />}
        {run.triggerType === 'update_db' ? 'Updating DB' : `Live scrape: "${run.query}"`}
      </span>
      <span style={{ color: 'var(--text-secondary)' }}>
        ({run.jobsFound} found, +{run.jobsNew} new)
      </span>

      <div className="flex flex-wrap gap-1.5">
        {run.sources.map((s) => (
          <span
            key={s.source}
            title={s.message || ''}
            className="px-2 py-0.5 rounded border"
            style={{
              backgroundColor:
                s.status === 'blocked' || s.status === 'error'
                  ? 'var(--legit-caution-bg)'
                  : s.status === 'ok'
                    ? 'var(--legit-high-bg)'
                    : 'var(--bg-surface)',
              borderColor: 'var(--border-default)',
            }}
          >
            {SOURCE_META[s.source].label}:{' '}
            {s.status === 'ok' ? `+${s.inserted}` : s.status}
          </span>
        ))}
      </div>

      {run.status === 'running' && (
        <button
          type="button"
          onClick={onCancel}
          className="ml-auto inline-flex items-center gap-1 text-xs underline cursor-pointer"
          style={{ color: 'var(--legit-risk-text)' }}
        >
          <XCircle size={14} /> Cancel
        </button>
      )}
    </div>
  );
}
