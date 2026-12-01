import { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { ALL_SOURCES, SOURCE_META, type AppSettings, type SourceId } from '../../../shared/types.js';

interface SettingsDrawerProps {
  open: boolean;
  settings: AppSettings | null;
  detectedBrowsers: { chrome: string | null; firefox: string | null };
  onClose: () => void;
  onSave: (patch: Partial<AppSettings>) => Promise<void>;
  onClearUnsaved: (thenRefresh: boolean) => Promise<void>;
  onStopServer: () => Promise<void>;
}

export function SettingsDrawer({
  open,
  settings,
  detectedBrowsers,
  onClose,
  onSave,
  onClearUnsaved,
  onStopServer,
}: SettingsDrawerProps) {
  const [draft, setDraft] = useState<AppSettings | null>(settings);
  const [watchlistText, setWatchlistText] = useState('');

  useEffect(() => {
    if (settings) {
      setDraft(settings);
      setWatchlistText(settings.watchlistKeywords.join('\n'));
    }
  }, [settings, open]);

  if (!open || !draft) return null;

  const toggleSource = (src: SourceId) => {
    const enabled = draft.enabledSources.includes(src)
      ? draft.enabledSources.filter((s) => s !== src)
      : [...draft.enabledSources, src];
    setDraft({ ...draft, enabledSources: enabled });
  };

  const handleSave = async () => {
    const watchlistKeywords = watchlistText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    await onSave({ ...draft, watchlistKeywords });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30">
      <div
        className="w-full max-w-md h-full overflow-y-auto p-6 space-y-5 shadow-xl"
        style={{ backgroundColor: 'var(--bg-surface)' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Scraper & Browser Settings</h2>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer">
            <X size={18} />
          </button>
        </div>

        <section className="space-y-2 text-sm">
          <div className="font-semibold">Local Browser (for Indonesian job boards)</div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="browser"
              checked={draft.browser === 'chrome'}
              onChange={() => setDraft({ ...draft, browser: 'chrome' })}
            />
            <span>Chrome {detectedBrowsers.chrome ? '(Detected)' : '(Not detected)'}</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="browser"
              checked={draft.browser === 'firefox'}
              onChange={() => setDraft({ ...draft, browser: 'firefox' })}
            />
            <span>Firefox {detectedBrowsers.firefox ? '(Detected)' : '(Not detected)'}</span>
          </label>

          <input
            type="text"
            placeholder="Custom executable path (leave blank to auto-detect)"
            value={draft.browserExecutablePath}
            onChange={(e) => setDraft({ ...draft, browserExecutablePath: e.target.value })}
            className="w-full rounded border px-2.5 py-1.5 text-sm"
            style={{ borderColor: 'var(--border-default)' }}
          />

          <label className="flex items-center gap-2 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.headless}
              onChange={(e) => setDraft({ ...draft, headless: e.target.checked })}
            />
            <span>Run browser headless (uncheck to watch browser window)</span>
          </label>
        </section>

        <section className="space-y-1.5 text-sm">
          <div className="font-semibold">Enabled Job Sources</div>
          {ALL_SOURCES.map((src) => (
            <label key={src} className="flex items-center justify-between cursor-pointer">
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.enabledSources.includes(src)}
                  onChange={() => toggleSource(src)}
                />
                <span>{SOURCE_META[src].label}</span>
              </span>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {SOURCE_META[src].kind === 'api' ? 'Fast API/RSS' : 'Local Browser'}
              </span>
            </label>
          ))}
        </section>

        <section className="space-y-1.5 text-sm">
          <div className="font-semibold">Watchlist Keywords (for Update DB)</div>
          <textarea
            rows={5}
            value={watchlistText}
            onChange={(e) => setWatchlistText(e.target.value)}
            className="w-full rounded border p-2 text-sm"
            style={{ borderColor: 'var(--border-default)' }}
            placeholder="One keyword per line"
          />
        </section>

        <section
          className="space-y-2 text-sm pt-3 border-t"
          style={{ borderColor: 'var(--border-default)' }}
        >
          <div className="font-semibold">Database Maintenance</div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Removes un-bookmarked vacancies from the local database. Saved jobs, blocked companies, and settings are kept.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Clear all unsaved jobs from the local database?')) {
                  void onClearUnsaved(false);
                }
              }}
              className="px-3 py-1.5 rounded border text-xs font-medium cursor-pointer"
              style={{ borderColor: 'var(--border-default)', color: 'var(--legit-risk-text)' }}
            >
              Clear Unsaved Jobs
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Clear all unsaved jobs and run Update DB to re-scrape fresh listings?')) {
                  void onClearUnsaved(true).then(() => onClose());
                }
              }}
              className="px-3 py-1.5 rounded border text-xs font-medium cursor-pointer"
              style={{ borderColor: 'var(--border-default)', color: 'var(--accent-text)' }}
            >
              Clear &amp; Refresh DB
            </button>
          </div>
        </section>

        <section
          className="space-y-2 text-sm pt-3 border-t"
          style={{ borderColor: 'var(--border-default)' }}
        >
          <div className="font-semibold">Local Server</div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Stop the background Job Radar server cleanly. Double-click <code>Start Job Radar.vbs</code> whenever you want to launch it again.
          </p>
          <button
            type="button"
            onClick={() => {
              if (window.confirm('Stop the local Job Radar server now?')) {
                void onStopServer().then(() => onClose());
              }
            }}
            className="px-3 py-1.5 rounded text-xs font-medium cursor-pointer"
            style={{ backgroundColor: 'var(--legit-risk-bg)', color: 'var(--legit-risk-text)' }}
          >
            Stop Server
          </button>
        </section>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded border text-sm cursor-pointer"
            style={{ borderColor: 'var(--border-default)' }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            className="px-4 py-2 rounded text-sm font-medium cursor-pointer"
            style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--text-inverse)' }}
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
