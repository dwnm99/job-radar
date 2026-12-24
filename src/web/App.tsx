import { useEffect, useState, useCallback, useRef } from 'react';
import { RefreshCw, Search, Settings, Radar } from 'lucide-react';
import type {
  AppSettings,
  BlockedCompany,
  JobRecord,
  JobSearchFilters,
  JobSort,
  ResumeAnalysis,
  SavedStatus,
  ScrapeRun,
} from '../shared/types.js';
import { api } from './shared/api.js';
import { FilterRail } from './features/jobs/FilterRail.js';
import { JobCard } from './features/jobs/JobCard.js';
import { JobDetailDrawer } from './features/jobs/JobDetailDrawer.js';
import { ResumeDropBar } from './features/resume/ResumeDropBar.js';
import { ScrapeProgressStrip } from './features/scrape/ScrapeProgressStrip.js';
import { SavedView } from './features/saved/SavedView.js';
import { BlockedCompaniesView } from './features/saved/BlockedCompaniesView.js';
import { SettingsDrawer } from './features/settings/SettingsDrawer.js';

const DEFAULT_FILTERS: JobSearchFilters = {
  hideFlagged: true,
  hideStale: true,
};

type ViewTab = 'all' | 'saved' | 'blocked';

export function App() {
  const [tab, setTab] = useState<ViewTab>('all');
  const [filters, setFilters] = useState<JobSearchFilters>(DEFAULT_FILTERS);
  const [queryInput, setQueryInput] = useState('');
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [savedJobs, setSavedJobs] = useState<JobRecord[]>([]);
  const [blockedCompanies, setBlockedCompanies] = useState<BlockedCompany[]>([]);
  const [resume, setResume] = useState<ResumeAnalysis | null>(null);
  const [activeRoles, setActiveRoles] = useState<string[]>([]);
  const [uploadingResume, setUploadingResume] = useState(false);
  const [scrapeRun, setScrapeRun] = useState<ScrapeRun | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [detectedBrowsers, setDetectedBrowsers] = useState<{ chrome: string | null; firefox: string | null }>({
    chrome: null,
    firefox: null,
  });
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [serverStopped, setServerStopped] = useState(false);

  const loadSeqRef = useRef(0);

  const loadJobs = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const nextFilters = { ...filters, q: queryInput.trim() || undefined };
      const list = resume
        ? await api.matchResume({
            rawText: resume.rawText,
            skills: resume.extractedSkills,
            roles: activeRoles,
            filters: nextFilters,
          })
        : await api.listJobs(nextFilters);
      if (seq !== loadSeqRef.current) return;
      setJobs(list);
      setSelectedId((prev) => {
        if (list.length === 0) return null;
        return list.some((j) => j.id === prev) ? prev : list[0]!.id;
      });
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setErrorBanner((err as Error).message);
    }
  }, [filters, queryInput, resume, activeRoles]);

  const loadJobsRef = useRef(loadJobs);
  loadJobsRef.current = loadJobs;

  const loadAuxiliary = useCallback(async () => {
    try {
      const [saved, blocked, cfg] = await Promise.all([
        api.listSaved(),
        api.listBlocked(),
        api.getSettings(),
      ]);
      setSavedJobs(saved);
      setBlockedCompanies(blocked);
      setSettings(cfg.settings);
      setDetectedBrowsers(cfg.detectedBrowsers);
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    void loadAuxiliary();
    return api.subscribeScrape((run) => {
      setScrapeRun(run);
      if (run.status === 'completed') {
        void loadJobsRef.current();
      }
    });
  }, [loadAuxiliary]);

  const handleUploadResume = async (file: File) => {
    setUploadingResume(true);
    setErrorBanner(null);
    try {
      const analysis = await api.analyzeResume(file);
      setResume(analysis);
      setActiveRoles(analysis.suggestedRoles);
      setTab('all');
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setUploadingResume(false);
    }
  };

  const handleScrapeLive = async (overrideQuery?: string) => {
    setErrorBanner(null);
    try {
      const q = overrideQuery ?? (queryInput.trim() || activeRoles[0] || '');
      const activeLocation = filters.city?.trim() || filters.country?.trim() || undefined;
      const run = await api.scrapeLive({ query: q, location: activeLocation });
      setScrapeRun(run);
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const handleUpdateDb = async () => {
    setErrorBanner(null);
    try {
      const run = await api.updateDb();
      setScrapeRun(run);
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const runMutation = async (fn: () => Promise<void>) => {
    setErrorBanner(null);
    try {
      await fn();
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const handleSaveStatus = (jobId: string, status: SavedStatus | null, notes: string) =>
    runMutation(async () => {
      if (!status) await api.unsaveJob(jobId);
      else await api.saveJob(jobId, status, notes);
      await Promise.all([loadJobs(), loadAuxiliary()]);
    });

  const handleBlockCompany = (displayName: string, reason: string) =>
    runMutation(async () => {
      await api.blockCompany(displayName, reason);
      await Promise.all([loadJobs(), loadAuxiliary()]);
    });

  const selectedJob = jobs.find((j) => j.id === selectedId) ?? null;

  if (serverStopped) {
    return (
      <div
        className="h-screen flex items-center justify-center p-6"
        style={{ backgroundColor: 'var(--bg-canvas)' }}
      >
        <div
          className="max-w-md w-full rounded border p-6 text-center space-y-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
        >
          <div className="inline-flex items-center gap-2 font-bold text-lg" style={{ color: 'var(--accent-primary)' }}>
            <Radar size={22} />
            <span>Job Radar Stopped</span>
          </div>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            The local Job Radar server has shut down cleanly. You can close this tab now, or double-click{' '}
            <strong>Job Radar.exe</strong> (Windows) / <strong>Job Radar.command</strong> (macOS) whenever you want to run it again.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden">
      <header
        className="px-4 py-3 border-b flex flex-wrap items-center gap-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
      >
        <div className="flex items-center gap-2 font-bold text-lg mr-2" style={{ color: 'var(--accent-primary)' }}>
          <Radar size={22} />
          <span>Job Radar</span>
        </div>

        <div className="flex-1 min-w-60 max-w-md flex items-center gap-2">
          <div className="flex-1 relative">
            <Search size={16} className="absolute left-3 top-2.5" style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              placeholder="Search role, skill, or company..."
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void loadJobs();
              }}
              className="w-full rounded border pl-9 pr-3 py-2 text-sm"
              style={{ borderColor: 'var(--border-default)' }}
            />
          </div>
          <label
            className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap cursor-pointer select-none px-2 py-2 rounded border"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
            title="Match keywords in job titles only"
          >
            <input
              type="checkbox"
              checked={filters.titleOnly ?? false}
              onChange={(e) => setFilters((prev) => ({ ...prev, titleOnly: e.target.checked || undefined }))}
            />
            <span>Title only</span>
          </label>
        </div>

        {!resume && (
          <ResumeDropBar
            analysis={null}
            activeRoles={activeRoles}
            uploading={uploadingResume}
            onUploadFile={handleUploadResume}
            onToggleRole={() => {}}
            onScrapeForRoles={() => {}}
            onClear={() => {}}
          />
        )}

        <button
          type="button"
          onClick={() => void handleScrapeLive()}
          className="px-3.5 py-2 rounded text-sm font-medium cursor-pointer"
          style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--text-inverse)' }}
        >
          Scrape Live
        </button>

        <button
          type="button"
          onClick={() => void handleUpdateDb()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded border text-sm font-medium cursor-pointer"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
        >
          <RefreshCw size={14} /> Update DB
        </button>

        <nav className="ml-auto flex items-center gap-1 text-sm">
          {(
            [
              ['all', `All Jobs (${jobs.length})`],
              ['saved', `Saved (${savedJobs.length})`],
              ['blocked', `Blocked (${blockedCompanies.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className="px-3 py-1.5 rounded font-medium cursor-pointer"
              style={{
                backgroundColor: tab === id ? 'var(--accent-soft)' : 'transparent',
                color: tab === id ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="p-2 rounded cursor-pointer"
            title="Settings"
          >
            <Settings size={18} />
          </button>
        </nav>
      </header>

      {resume && (
        <ResumeDropBar
          analysis={resume}
          activeRoles={activeRoles}
          uploading={uploadingResume}
          onUploadFile={handleUploadResume}
          onToggleRole={(role) =>
            setActiveRoles((prev) => (prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]))
          }
          onScrapeForRoles={() => void handleScrapeLive(activeRoles[0] || resume.suggestedRoles[0] || '')}
          onClear={() => {
            setResume(null);
            setActiveRoles([]);
          }}
        />
      )}

      {errorBanner && (
        <div
          className="px-4 py-2 text-xs flex justify-between items-center"
          style={{ backgroundColor: 'var(--legit-risk-bg)', color: 'var(--legit-risk-text)' }}
        >
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      <ScrapeProgressStrip run={scrapeRun} onCancel={() => void runMutation(() => api.cancelScrape())} />

      {tab === 'all' && (
        <main className="flex-1 flex min-h-0 overflow-hidden">
          <FilterRail filters={filters} onChange={setFilters} onReset={() => setFilters(DEFAULT_FILTERS)} />

          <section
            className="w-96 shrink-0 border-r flex flex-col overflow-hidden"
            style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
          >
            <div
              className="px-4 py-2 border-b flex items-center justify-between text-xs shrink-0"
              style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                {jobs.length} {jobs.length === 1 ? 'vacancy' : 'vacancies'}
              </span>
              {!resume && (
                <label className="inline-flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                  <span>Sort:</span>
                  <select
                    value={filters.sort ?? (queryInput.trim() ? 'relevance' : 'legit')}
                    onChange={(e) => setFilters((prev) => ({ ...prev, sort: e.target.value as JobSort }))}
                    className="rounded border px-1.5 py-0.5 text-xs"
                    style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
                  >
                    <option value="relevance">Best Match</option>
                    <option value="legit">Highest Legit</option>
                    <option value="newest">Newest</option>
                  </select>
                </label>
              )}
            </div>
            <div className="flex-1 overflow-y-auto">
              {jobs.length === 0 ? (
                <div className="p-6 text-sm space-y-2" style={{ color: 'var(--text-muted)' }}>
                  <p>No matching vacancies in the local database yet.</p>
                  <p>Click <strong>Scrape Live</strong> or <strong>Update DB</strong> above to pull fresh listings.</p>
                </div>
              ) : (
                jobs.map((job) => (
                  <JobCard
                    key={job.id}
                    job={job}
                    selected={job.id === selectedId}
                    onSelect={() => setSelectedId(job.id)}
                  />
                ))
              )}
            </div>
          </section>

          <JobDetailDrawer
            job={selectedJob}
            onSaveStatus={handleSaveStatus}
            onBlockCompany={handleBlockCompany}
          />
        </main>
      )}

      {tab === 'saved' && (
        <SavedView
          jobs={savedJobs}
          onChangeStatus={(id, status, notes) => handleSaveStatus(id, status, notes)}
          onRemove={(id) => handleSaveStatus(id, null, '')}
        />
      )}

      {tab === 'blocked' && (
        <BlockedCompaniesView
          companies={blockedCompanies}
          onBlock={handleBlockCompany}
          onUnblock={(norm) =>
            runMutation(async () => {
              await api.unblockCompany(norm);
              await Promise.all([loadJobs(), loadAuxiliary()]);
            })
          }
        />
      )}

      <SettingsDrawer
        open={settingsOpen}
        settings={settings}
        detectedBrowsers={detectedBrowsers}
        onClose={() => setSettingsOpen(false)}
        onSave={(patch) =>
          runMutation(async () => {
            const updated = await api.updateSettings(patch);
            setSettings(updated);
          })
        }
        onClearUnsaved={(thenRefresh) =>
          runMutation(async () => {
            await api.clearUnsavedJobs();
            await loadJobs();
            if (thenRefresh) {
              const run = await api.updateDb();
              setScrapeRun(run);
            }
          })
        }
        onStopServer={() =>
          runMutation(async () => {
            await api.shutdownServer();
            setServerStopped(true);
          })
        }
      />
    </div>
  );
}
