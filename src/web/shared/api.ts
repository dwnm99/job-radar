import type {
  AppSettings,
  BlockedCompany,
  JobRecord,
  JobSearchFilters,
  ResumeAnalysis,
  SavedStatus,
  ScrapeRun,
  SourceId,
} from '../../shared/types.js';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Request failed (${res.status})`);
  }
  if (!res.ok) {
    throw new Error((data as { error?: string } | null)?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  async listJobs(filters: JobSearchFilters): Promise<JobRecord[]> {
    const params = new URLSearchParams();
    if (filters.q) params.set('q', filters.q);
    if (filters.titleOnly) params.set('titleOnly', 'true');
    if (filters.sort) params.set('sort', filters.sort);
    if (filters.workModes?.length) params.set('workModes', filters.workModes.join(','));
    if (filters.country) params.set('country', filters.country);
    if (filters.city) params.set('city', filters.city);
    if (typeof filters.minLegitScore === 'number') params.set('minLegitScore', String(filters.minLegitScore));
    if (filters.hideFlagged) params.set('hideFlagged', 'true');
    if (filters.hideStale) params.set('hideStale', 'true');
    if (filters.sources?.length) params.set('sources', filters.sources.join(','));
    if (filters.postedWithinDays) params.set('postedWithinDays', String(filters.postedWithinDays));
    const res = await requestJson<{ jobs: JobRecord[] }>(`/api/jobs?${params.toString()}`);
    return res.jobs;
  },

  async analyzeResume(file: File): Promise<ResumeAnalysis> {
    const fd = new FormData();
    fd.append('file', file);
    const res = await requestJson<{ analysis: ResumeAnalysis }>('/api/resume/analyze', {
      method: 'POST',
      body: fd,
    });
    return res.analysis;
  },

  async matchResume(payload: {
    rawText: string;
    skills: string[];
    roles: string[];
    filters: JobSearchFilters;
  }): Promise<JobRecord[]> {
    const res = await requestJson<{ jobs: JobRecord[] }>('/api/resume/match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.jobs;
  },

  async scrapeLive(payload: { query: string; location?: string; sources?: SourceId[] }): Promise<ScrapeRun> {
    const res = await requestJson<{ run: ScrapeRun }>('/api/scrape/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.run;
  },

  async updateDb(): Promise<ScrapeRun> {
    const res = await requestJson<{ run: ScrapeRun }>('/api/scrape/update-db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    return res.run;
  },

  async clearUnsavedJobs(): Promise<number> {
    const res = await requestJson<{ deleted: number }>('/api/jobs/unsaved', { method: 'DELETE' });
    return res.deleted;
  },

  async shutdownServer(): Promise<void> {
    await requestJson('/api/server/shutdown', { method: 'POST' });
  },

  async cancelScrape(): Promise<void> {
    await requestJson('/api/scrape/cancel', { method: 'POST' });
  },

  async listSaved(): Promise<JobRecord[]> {
    const res = await requestJson<{ jobs: JobRecord[] }>('/api/saved');
    return res.jobs;
  },

  async saveJob(jobId: string, status: SavedStatus, notes = ''): Promise<void> {
    await requestJson(`/api/saved/${jobId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, notes }),
    });
  },

  async unsaveJob(jobId: string): Promise<void> {
    await requestJson(`/api/saved/${jobId}`, { method: 'DELETE' });
  },

  async listBlocked(): Promise<BlockedCompany[]> {
    const res = await requestJson<{ companies: BlockedCompany[] }>('/api/blocked');
    return res.companies;
  },

  async blockCompany(displayName: string, reason = ''): Promise<void> {
    await requestJson('/api/blocked', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName, reason }),
    });
  },

  async unblockCompany(companyNormalized: string): Promise<void> {
    await requestJson(`/api/blocked/${encodeURIComponent(companyNormalized)}`, { method: 'DELETE' });
  },

  async getSettings(): Promise<{ settings: AppSettings; detectedBrowsers: { chrome: string | null; firefox: string | null } }> {
    return requestJson('/api/settings');
  },

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const res = await requestJson<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    return res.settings;
  },

  subscribeScrape(onUpdate: (run: ScrapeRun) => void): () => void {
    const es = new EventSource('/api/scrape/stream');
    es.addEventListener('scrape', (ev) => {
      try {
        onUpdate(JSON.parse((ev as MessageEvent).data) as ScrapeRun);
      } catch {
        // ignore malformed event
      }
    });
    return () => es.close();
  },
};
