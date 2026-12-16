export type SourceId =
  | 'glints'
  | 'jobstreet'
  | 'kalibrr'
  | 'dealls'
  | 'kitalulus'
  | 'techinasia'
  | 'linkedin'
  | 'bayt'
  | 'himalayas'
  | 'arbeitnow'
  | 'workingnomads'
  | 'remotive'
  | 'remoteok'
  | 'jobicy'
  | 'wwr';

export const PHASE_1_SOURCES: readonly SourceId[] = [
  'glints',
  'jobstreet',
  'kalibrr',
  'dealls',
  'remotive',
  'remoteok',
  'jobicy',
  'wwr',
] as const;

export const ALL_SOURCES: readonly SourceId[] = [
  'glints',
  'jobstreet',
  'kalibrr',
  'dealls',
  'kitalulus',
  'techinasia',
  'linkedin',
  'bayt',
  'himalayas',
  'arbeitnow',
  'workingnomads',
  'remotive',
  'remoteok',
  'jobicy',
  'wwr',
] as const;

export type SourceRegion = 'Indonesia' | 'Global Remote' | 'Multi-Region';

export const SOURCE_META: Record<
  SourceId,
  { label: string; kind: 'browser' | 'api'; region: SourceRegion }
> = {
  glints: { label: 'Glints', kind: 'browser', region: 'Indonesia' },
  jobstreet: { label: 'JobStreet', kind: 'browser', region: 'Indonesia' },
  kalibrr: { label: 'Kalibrr', kind: 'browser', region: 'Indonesia' },
  dealls: { label: 'Dealls', kind: 'browser', region: 'Indonesia' },
  kitalulus: { label: 'KitaLulus', kind: 'browser', region: 'Indonesia' },
  techinasia: { label: 'Tech in Asia', kind: 'api', region: 'Multi-Region' },
  linkedin: { label: 'LinkedIn', kind: 'api', region: 'Multi-Region' },
  bayt: { label: 'Bayt', kind: 'browser', region: 'Multi-Region' },
  himalayas: { label: 'Himalayas', kind: 'api', region: 'Global Remote' },
  arbeitnow: { label: 'Arbeitnow', kind: 'api', region: 'Global Remote' },
  workingnomads: { label: 'Working Nomads', kind: 'api', region: 'Global Remote' },
  remotive: { label: 'Remotive', kind: 'api', region: 'Global Remote' },
  remoteok: { label: 'RemoteOK', kind: 'api', region: 'Global Remote' },
  jobicy: { label: 'Jobicy', kind: 'api', region: 'Global Remote' },
  wwr: { label: 'We Work Remotely', kind: 'api', region: 'Global Remote' },
};

export type LinkedInRegion = 'indonesia' | 'worldwide_remote';

export const DEFAULT_LINKEDIN_REGIONS: readonly LinkedInRegion[] = [
  'indonesia',
  'worldwide_remote',
] as const;

export const DEFAULT_WATCHLIST: readonly string[] = [
  'software engineer',
  'data analyst',
  'product manager',
  'ui ux designer',
  'admin finance',
] as const;

export type WorkMode =
  | 'onsite'
  | 'hybrid'
  | 'remote_country'
  | 'remote_worldwide'
  | 'unknown';

export type SavedStatus = 'saved' | 'applied' | 'interview' | 'rejected';

export interface LegitSignal {
  code: string;
  label: string;
  impact: number;
  kind: 'positive' | 'warning' | 'red_flag';
}

export interface RawJob {
  source: SourceId;
  sourceUrl: string;
  title: string;
  company: string;
  locationRaw: string;
  workModeHint?: WorkMode;
  salaryText?: string;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  description: string;
  tags: string[];
  postedAt?: string | null;
}

export interface JobRecord {
  id: string;
  dedupeHash: string;
  source: SourceId;
  sourceUrl: string;
  title: string;
  company: string;
  companyNormalized: string;
  locationRaw: string;
  city: string | null;
  country: string | null;
  workMode: WorkMode;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  description: string;
  tags: string[];
  postedAt: string | null;
  scrapedAt: string;
  lastSeenAt: string;
  legitScore: number;
  legitSignals: LegitSignal[];
  isStale: boolean;
  savedStatus?: SavedStatus | null;
  savedNotes?: string | null;
  matchScore?: number;
  matchedSkills?: string[];
  missingSkills?: string[];
}

export interface BlockedCompany {
  companyNormalized: string;
  displayName: string;
  reason: string;
  createdAt: string;
}

export interface SourceRunSummary {
  source: SourceId;
  status: 'pending' | 'running' | 'ok' | 'blocked' | 'error';
  found: number;
  inserted: number;
  message?: string;
}

export interface ScrapeRun {
  id: string;
  triggerType: 'update_db' | 'live_search';
  query: string;
  sources: SourceRunSummary[];
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  jobsFound: number;
  jobsNew: number;
  startedAt: string;
  finishedAt: string | null;
}

export interface AppSettings {
  browser: 'chrome' | 'firefox';
  browserExecutablePath: string;
  headless: boolean;
  enabledSources: SourceId[];
  watchlistKeywords: string[];
  liveSearchMaxPages: number;
  updateDbMaxPages: number;
  linkedinRegions: LinkedInRegion[];
  knownSources?: SourceId[];
}

export interface ResumeAnalysis {
  filename: string;
  extractedSkills: string[];
  suggestedRoles: string[];
  rawText: string;
}

export type JobSort = 'relevance' | 'legit' | 'newest';

export interface JobSearchFilters {
  q?: string;
  titleOnly?: boolean;
  sort?: JobSort;
  workModes?: WorkMode[];
  country?: string;
  city?: string;
  minLegitScore?: number;
  hideFlagged?: boolean;
  hideStale?: boolean;
  sources?: SourceId[];
  postedWithinDays?: number;
  includeBlocked?: boolean;
  limit?: number;
}
