import { ExternalLink, Trash2 } from 'lucide-react';
import { SOURCE_META, type JobRecord, type SavedStatus } from '../../../shared/types.js';
import { safeExternalUrl } from '../../shared/format.js';

interface SavedViewProps {
  jobs: JobRecord[];
  onChangeStatus: (jobId: string, status: SavedStatus, notes: string) => Promise<void>;
  onRemove: (jobId: string) => Promise<void>;
}

export function SavedView({ jobs, onChangeStatus, onRemove }: SavedViewProps) {
  if (jobs.length === 0) {
    return (
      <div className="p-8 text-sm" style={{ color: 'var(--text-muted)' }}>
        No saved vacancies yet. Bookmark any job from the All Jobs tab to track your applications here.
      </div>
    );
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-3 overflow-y-auto flex-1">
      {jobs.map((job) => (
        <div
          key={job.id}
          className="p-4 rounded border flex flex-wrap items-center gap-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
        >
          <div className="flex-1 min-w-60">
            <div className="font-semibold">{job.title}</div>
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              {job.company} · {SOURCE_META[job.source].label} · Legit {job.legitScore}
            </div>
            {job.savedNotes && (
              <div className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                Note: {job.savedNotes}
              </div>
            )}
          </div>

          <select
            value={job.savedStatus ?? 'saved'}
            onChange={(e) => void onChangeStatus(job.id, e.target.value as SavedStatus, job.savedNotes ?? '')}
            className="rounded border px-2 py-1.5 text-sm"
            style={{ borderColor: 'var(--border-default)' }}
          >
            <option value="saved">Saved</option>
            <option value="applied">Applied</option>
            <option value="interview">Interview</option>
            <option value="rejected">Rejected</option>
          </select>

          <a
            href={safeExternalUrl(job.sourceUrl)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sm underline"
            style={{ color: 'var(--accent-text)' }}
          >
            Open <ExternalLink size={14} />
          </a>

          <button
            type="button"
            onClick={() => void onRemove(job.id)}
            className="p-1.5 rounded cursor-pointer"
            style={{ color: 'var(--legit-risk-text)' }}
            title="Remove bookmark"
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}
