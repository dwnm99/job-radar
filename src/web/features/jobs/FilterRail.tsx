import { ALL_SOURCES, SOURCE_META, type JobSearchFilters, type SourceId, type WorkMode } from '../../../shared/types.js';
import { WORK_MODE_LABELS } from '../../shared/format.js';

const WORK_MODES: WorkMode[] = ['onsite', 'hybrid', 'remote_country', 'remote_worldwide'];

interface FilterRailProps {
  filters: JobSearchFilters;
  onChange: (next: JobSearchFilters) => void;
  onReset: () => void;
}

export function FilterRail({ filters, onChange, onReset }: FilterRailProps) {
  const toggleWorkMode = (mode: WorkMode) => {
    const current = filters.workModes ?? [];
    const next = current.includes(mode) ? current.filter((m) => m !== mode) : [...current, mode];
    onChange({ ...filters, workModes: next.length ? next : undefined });
  };

  const toggleSource = (src: SourceId) => {
    const current = filters.sources ?? [];
    const next = current.includes(src) ? current.filter((s) => s !== src) : [...current, src];
    onChange({ ...filters, sources: next.length ? next : undefined });
  };

  return (
    <aside
      className="w-64 shrink-0 border-r p-4 overflow-y-auto space-y-5 text-sm"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
    >
      <div className="flex items-center justify-between">
        <h2 className="font-semibold uppercase tracking-wide text-xs" style={{ color: 'var(--text-secondary)' }}>
          Filters
        </h2>
        <button
          type="button"
          onClick={onReset}
          className="text-xs underline cursor-pointer"
          style={{ color: 'var(--accent-text)' }}
        >
          Reset
        </button>
      </div>

      <section className="space-y-1.5">
        <div className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>Work Mode</div>
        {WORK_MODES.map((mode) => (
          <label key={mode} className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={filters.workModes?.includes(mode) ?? false}
              onChange={() => toggleWorkMode(mode)}
            />
            <span>{WORK_MODE_LABELS[mode]}</span>
          </label>
        ))}
      </section>

      <section className="space-y-2">
        <div className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>Location</div>
        <select
          value={filters.country ?? ''}
          onChange={(e) => onChange({ ...filters, country: e.target.value || undefined })}
          className="w-full rounded border px-2 py-1.5 text-sm"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
        >
          <option value="">Any Country</option>
          <option value="Indonesia">Indonesia</option>
          <option value="Worldwide">Worldwide</option>
          <option value="Singapore">Singapore</option>
          <option value="Malaysia">Malaysia</option>
          <option value="United Arab Emirates">United Arab Emirates</option>
          <option value="Saudi Arabia">Saudi Arabia</option>
          <option value="Qatar">Qatar</option>
          <option value="Kuwait">Kuwait</option>
          <option value="Egypt">Egypt</option>
          <option value="United States">United States</option>
          <option value="Australia">Australia</option>
          <option value="Europe">Europe</option>
        </select>
        <input
          type="text"
          placeholder="City (e.g. Jakarta, Bandung, Bali)"
          value={filters.city ?? ''}
          onChange={(e) => onChange({ ...filters, city: e.target.value || undefined })}
          className="w-full rounded border px-2 py-1.5 text-sm"
          style={{ borderColor: 'var(--border-default)' }}
        />
      </section>

      <section className="space-y-1.5">
        <div className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>Legit Score</div>
        {[
          { label: 'All scores', value: undefined },
          { label: '60+ Likely Legit', value: 60 },
          { label: '80+ High Confidence', value: 80 },
        ].map((opt) => (
          <label key={opt.label} className="flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="minLegitScore"
              checked={filters.minLegitScore === opt.value}
              onChange={() => onChange({ ...filters, minLegitScore: opt.value })}
            />
            <span>{opt.label}</span>
          </label>
        ))}
        <label className="flex items-center gap-2 pt-1 cursor-pointer">
          <input
            type="checkbox"
            checked={filters.hideFlagged ?? true}
            onChange={(e) => onChange({ ...filters, hideFlagged: e.target.checked })}
          />
          <span>Hide Flagged (&lt; 40)</span>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={filters.hideStale ?? true}
            onChange={(e) => onChange({ ...filters, hideStale: e.target.checked })}
          />
          <span>Hide Stale (&gt; 30d)</span>
        </label>
      </section>

      <section className="space-y-1.5">
        <div className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>Posted Within</div>
        <select
          value={filters.postedWithinDays ?? ''}
          onChange={(e) =>
            onChange({ ...filters, postedWithinDays: e.target.value ? Number(e.target.value) : undefined })
          }
          className="w-full rounded border px-2 py-1.5 text-sm"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
        >
          <option value="">Any time</option>
          <option value="1">Last 24 hours</option>
          <option value="7">Last 7 days</option>
          <option value="14">Last 14 days</option>
          <option value="30">Last 30 days</option>
        </select>
      </section>

      <section className="space-y-1.5">
        <div className="font-medium text-xs" style={{ color: 'var(--text-secondary)' }}>Sources</div>
        <div className="max-h-56 overflow-y-auto pr-1 space-y-1.5">
          {ALL_SOURCES.map((src) => {
            const region = SOURCE_META[src].region;
            const regionBadge = region === 'Indonesia' ? 'ID' : region === 'Multi-Region' ? 'Multi' : 'Global';
            return (
              <label key={src} className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={filters.sources?.includes(src) ?? false}
                    onChange={() => toggleSource(src)}
                  />
                  <span>{SOURCE_META[src].label}</span>
                </span>
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {regionBadge}
                </span>
              </label>
            );
          })}
        </div>
      </section>
    </aside>
  );
}
