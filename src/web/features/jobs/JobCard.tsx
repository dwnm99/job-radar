import { SOURCE_META, type JobRecord } from '../../../shared/types.js';
import {
  formatRelativeDate,
  formatSalary,
  getLegitBadgeStyle,
  getWorkModeBadgeStyle,
  WORK_MODE_LABELS,
} from '../../shared/format.js';

interface JobCardProps {
  job: JobRecord;
  selected: boolean;
  onSelect: () => void;
}

export function JobCard({ job, selected, onSelect }: JobCardProps) {
  const legit = getLegitBadgeStyle(job.legitScore);
  const modeStyle = getWorkModeBadgeStyle(job.workMode);
  const salary = formatSalary(job.salaryMin, job.salaryMax, job.salaryCurrency);
  const locationLabel = [job.city, job.country].filter(Boolean).join(', ') || job.locationRaw || 'Unknown';

  return (
    <button
      type="button"
      onClick={onSelect}
      className="w-full text-left p-4 border-b transition-colors cursor-pointer"
      style={{
        borderColor: 'var(--border-default)',
        backgroundColor: selected ? 'var(--bg-subtle)' : 'var(--bg-surface)',
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
        {typeof job.matchScore === 'number' && (
          <span
            className="text-xs font-semibold px-2 py-0.5 rounded-full"
            style={{ backgroundColor: 'var(--match-bg)', color: 'var(--match-text)' }}
          >
            {job.matchScore}% Match
          </span>
        )}
        <span
          className="text-xs font-semibold px-2 py-0.5 rounded-full"
          style={{ backgroundColor: legit.bg, color: legit.text }}
        >
          {legit.label}
        </span>
        <span
          className="text-xs px-2 py-0.5 rounded-full"
          style={{ backgroundColor: modeStyle.bg, color: modeStyle.text }}
        >
          {WORK_MODE_LABELS[job.workMode]}
        </span>
        {job.savedStatus && (
          <span
            className="text-xs px-2 py-0.5 rounded-full capitalize"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            {job.savedStatus}
          </span>
        )}
      </div>

      <h3 className="font-semibold text-base leading-snug">{job.title}</h3>
      <div className="text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
        {job.company} · {locationLabel}
      </div>

      <div className="flex items-center justify-between text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
        <span>
          {SOURCE_META[job.source].label} · {formatRelativeDate(job.postedAt ?? job.scrapedAt)}
        </span>
        {salary && <span className="font-medium" style={{ color: 'var(--text-primary)' }}>{salary}</span>}
      </div>

      {job.matchedSkills && job.matchedSkills.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {job.matchedSkills.slice(0, 5).map((skill) => (
            <span
              key={skill}
              className="text-[11px] px-1.5 py-0.5 rounded"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              {skill}
            </span>
          ))}
        </div>
      )}
    </button>
  );
}
