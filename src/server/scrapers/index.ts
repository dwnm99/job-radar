import type { SourceId } from '../../shared/types.js';
import type { JobSourceAdapter } from './types.js';
import { glintsAdapter } from './glints.js';
import { jobstreetAdapter } from './jobstreet.js';
import { kalibrrAdapter } from './kalibrr.js';
import { deallsAdapter } from './dealls.js';
import { kitalulusAdapter } from './kitalulus.js';
import { techinasiaAdapter } from './techinasia.js';
import { linkedinAdapter } from './linkedin.js';
import { baytAdapter } from './bayt.js';
import { himalayasAdapter } from './himalayas.js';
import { arbeitnowAdapter } from './arbeitnow.js';
import { workingnomadsAdapter } from './workingnomads.js';
import { remotiveAdapter } from './remotive.js';
import { remoteokAdapter } from './remoteok.js';
import { jobicyAdapter } from './jobicy.js';
import { wwrAdapter } from './wwr.js';

export const ADAPTER_REGISTRY: Record<SourceId, JobSourceAdapter> = {
  glints: glintsAdapter,
  jobstreet: jobstreetAdapter,
  kalibrr: kalibrrAdapter,
  dealls: deallsAdapter,
  kitalulus: kitalulusAdapter,
  techinasia: techinasiaAdapter,
  linkedin: linkedinAdapter,
  bayt: baytAdapter,
  himalayas: himalayasAdapter,
  arbeitnow: arbeitnowAdapter,
  workingnomads: workingnomadsAdapter,
  remotive: remotiveAdapter,
  remoteok: remoteokAdapter,
  jobicy: jobicyAdapter,
  wwr: wwrAdapter,
};
