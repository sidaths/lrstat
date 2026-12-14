import { beforeAll, describe, expect, it } from 'vitest';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openSnapshot } from './analyticsHarness';

describe('bundled sample snapshot', () => {
  let engine: DuckDbEngine;
  const defaults = createDefaultFilters();
  const allEntries = {
    ...defaults, media: 'all' as const, excludeVirtualCopies: false, excludeInvalidDates: false,
  };

  beforeAll(async () => {
    const catalog = await openSnapshot();
    engine = catalog.engine;
    return catalog.close;
  });

  it('accounts for the full catalog before applying the photo and original filters', async () => {
    expect(await engine.queryFilterCount(allEntries)).toBe(3600);
    expect(await engine.queryFilterCount({ ...allEntries, media: 'photos' })).toBe(3468);
    expect(await engine.queryFilterCount({ ...defaults, media: 'videos' })).toBe(132);
    expect(await engine.queryFilterCount({ ...defaults, media: 'all' })).toBe(3547);
    expect(await engine.queryFilterCount(defaults)).toBe(3415);
  });

  it('reproduces the default Overview', async () => {
    expect(await engine.querySummaryKpis(defaults)).toEqual({
      totalShots: 3415, keeperCount: 1129, keeperRate: 33.1,
      camerasCount: 7, lensesCount: 19, countriesCount: 22, shootingDays: 1913,
      medianIso: 400, editedPct: 56.7, minYear: 2019, maxYear: 2026,
    });
  });

  it('separates GPS coverage from the source of location names', async () => {
    expect(await engine.queryLocationStats(allEntries)).toMatchObject({
      total: 3600, withGps: 3175, withoutGps: 425,
      lightroomLocations: 2645, offlineGpsFilled: 530, noLocationName: 425,
    });
  });

  it('accounts for every default photo in the 96 populated months', async () => {
    const cells = await engine.queryHeatmap('year', 'month', 'count', defaults);
    expect(cells).toHaveLength(96);
    expect(cells.reduce((sum, cell) => sum + cell.metric_val, 0)).toBe(3415);
  });

  it('reports all matching copies without changing the default Develop total', async () => {
    expect(await engine.queryDevelopStats(defaults)).toMatchObject({
      total: 3415, virtualCopies: 53, totalIncludingVirtualCopies: 3468,
    });
  });
});
