import type { SourceId } from '../../shared/types.js';
import type { JobSourceAdapter } from './types.js';
import { glintsAdapter } from './glints.js';
import { jobstreetAdapter } from './jobstreet.js';
import { kalibrrAdapter } from './kalibrr.js';
import { deallsAdapter } from './dealls.js';
import { remotiveAdapter } from './remotive.js';
import { remoteokAdapter } from './remoteok.js';
import { jobicyAdapter } from './jobicy.js';
import { wwrAdapter } from './wwr.js';

export const ADAPTER_REGISTRY: Record<SourceId, JobSourceAdapter> = {
  glints: glintsAdapter,
  jobstreet: jobstreetAdapter,
  kalibrr: kalibrrAdapter,
  dealls: deallsAdapter,
  remotive: remotiveAdapter,
  remoteok: remoteokAdapter,
  jobicy: jobicyAdapter,
  wwr: wwrAdapter,
};
