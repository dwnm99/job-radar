import { describe, expect, it } from 'vitest';
import { ALL_SOURCES, SOURCE_META } from '../src/shared/types.js';

describe('shared metadata', () => {
  it('defines metadata for all 8 Phase 1 job sources', () => {
    expect(ALL_SOURCES).toHaveLength(8);
    for (const id of ALL_SOURCES) {
      expect(SOURCE_META[id].label.length).toBeGreaterThan(0);
    }
  });
});
