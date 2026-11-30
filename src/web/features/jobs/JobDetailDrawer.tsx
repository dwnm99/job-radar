import { useState, useEffect } from 'react';
import { ExternalLink, ShieldAlert, ShieldCheck, Ban, Bookmark } from 'lucide-react';
import { SOURCE_META, type JobRecord, type SavedStatus } from '../../../shared/types.js';
import {
  formatRelativeDate,
  formatSalary,
  getLegitBadgeStyle,
  safeExternalUrl,
  WORK_MODE_LABELS,
} from '../../shared/format.js';

interface JobDetailDrawerProps {
  job: JobRecord | null;
  onSaveStatus: (jobId: string, status: SavedStatus | null, notes: string) => Promise<void>;
  onBlockCompany: (displayName: string, reason: string) => Promise<void>;
}

export function JobDetailDrawer({ job, onSaveStatus, onBlockCompany }: JobDetailDrawerProps) {
  const [notes, setNotes] = useState('');

  useEffect(() => {
    setNotes(job?.savedNotes ?? '');
  }, [job?.id, job?.savedNotes]);

  if (!job) {
    return (
      <div
        className="flex-1 flex items-center justify-center p-8 text-sm"
        style={{ color: 'var(--text-muted)', backgroundColor: 'var(--bg-canvas)' }}
      >
        Select a vacancy from the list to inspect legitimacy signals, resume match, and full details.
      </div>
    );
  }

  const legit = getLegitBadgeStyle(job.legitScore);
  const salary = formatSalary(job.salaryMin, job.salaryMax, job.salaryCurrency);

  return (
    <div
      className="flex-1 overflow-y-auto p-6 space-y-5"
      style={{ backgroundColor: 'var(--bg-surface)' }}
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="text-xs font-semibold px-2.5 py-1 rounded-full"
            style={{ backgroundColor: legit.bg, color: legit.text }}
          >
            {legit.label} / 100
          </span>
          {typeof job.matchScore === 'number' && (
            <span
              className="text-xs font-semibold px-2.5 py-1 rounded-full"
              style={{ backgroundColor: 'var(--match-bg)', color: 'var(--match-text)' }}
            >
              Resume Match: {job.matchScore}%
            </span>
          )}
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {SOURCE_META[job.source].label} · {formatRelativeDate(job.postedAt ?? job.scrapedAt)}
          </span>
        </div>

        <h2 className="text-xl font-bold">{job.title}</h2>
        <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          {job.company} · {WORK_MODE_LABELS[job.workMode]} · {[job.city, job.country].filter(Boolean).join(', ') || job.locationRaw}
        </div>
        {salary && <div className="text-sm font-semibold">{salary}</div>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <a
          href={safeExternalUrl(job.sourceUrl)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-sm font-medium"
          style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--text-inverse)' }}
        >
          Open Original Listing <ExternalLink size={15} />
        </a>

        <div className="inline-flex items-center gap-1.5">
          <Bookmark size={15} style={{ color: 'var(--text-secondary)' }} />
          <select
            value={job.savedStatus ?? ''}
            onChange={(e) => {
              const v = e.target.value as SavedStatus | '';
              void onSaveStatus(job.id, v || null, notes);
            }}
            className="rounded border px-2 py-1.5 text-sm"
            style={{ borderColor: 'var(--border-default)' }}
          >
            <option value="">Not saved</option>
            <option value="saved">Saved</option>
            <option value="applied">Applied</option>
            <option value="interview">Interview</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => void onBlockCompany(job.company, 'Blocked from dashboard')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-sm cursor-pointer"
          style={{ borderColor: 'var(--border-default)', color: 'var(--legit-risk-text)' }}
        >
          <Ban size={14} /> Block Company
        </button>
      </div>

      {job.savedStatus && (
        <div className="space-y-1">
          <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Personal Notes
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Applied via Glints, waiting for HR reply"
              className="flex-1 rounded border px-2.5 py-1.5 text-sm"
              style={{ borderColor: 'var(--border-default)' }}
            />
            <button
              type="button"
              onClick={() => void onSaveStatus(job.id, job.savedStatus!, notes)}
              className="px-3 py-1.5 rounded border text-sm cursor-pointer"
              style={{ borderColor: 'var(--border-default)' }}
            >
              Save Note
            </button>
          </div>
        </div>
      )}

      <section className="rounded border p-3.5 space-y-2" style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-canvas)' }}>
        <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
          Legitimacy Breakdown
        </h3>
        <ul className="space-y-1 text-sm">
          {job.legitSignals.map((sig, i) => (
            <li key={`${sig.code}-${i}`} className="flex items-center gap-2">
              {sig.kind === 'positive' ? (
                <ShieldCheck size={15} style={{ color: 'var(--legit-high-text)' }} />
              ) : (
                <ShieldAlert size={15} style={{ color: sig.kind === 'red_flag' ? 'var(--legit-risk-text)' : 'var(--legit-caution-text)' }} />
              )}
              <span>{sig.label}</span>
              <span className="ml-auto text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
                {sig.impact > 0 ? `+${sig.impact}` : sig.impact}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {typeof job.matchScore === 'number' && (
        <section className="rounded border p-3.5 space-y-2" style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-canvas)' }}>
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
            Resume Match Details
          </h3>
          <div className="text-sm">
            <strong>Matched skills:</strong>{' '}
            {job.matchedSkills?.length ? job.matchedSkills.join(', ') : 'None detected directly'}
          </div>
          {job.missingSkills && job.missingSkills.length > 0 && (
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              <strong>Listed in job but not on resume:</strong> {job.missingSkills.join(', ')}
            </div>
          )}
        </section>
      )}

      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
          Description
        </h3>
        <p className="text-sm whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-primary)' }}>
          {job.description || 'No full description scraped. Open the original listing link above to view complete details.'}
        </p>
      </section>
    </div>
  );
}
