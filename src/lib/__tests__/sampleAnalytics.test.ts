import { beforeAll, describe, expect, it } from 'vitest';
import type { DuckDbEngine } from '../duckdbEngine';
import { SAMPLE_HOUR_ROWS, SAMPLE_SHUTTER_ISO_CELLS, SAMPLE_TOP_LENSES_PICK_ROWS } from '../sampleShowcaseData';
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
      totalShots: 3415, pickedCount: 817, rated3PlusCount: 1129,
      camerasCount: 7, lensesCount: 19, countriesCount: 22, shootingDays: 1913,
      medianIso: 400, editedPct: 56.7, minYear: 2019, maxYear: 2026,
    });
  });

  it('shows the same top ten lens pick rates on the landing page and in Explorer', async () => {
    const rows = await engine.queryExplorer({
      chartType: 'hbar', xDim: 'lens', yDim: 'month', breakdownDim: 'none',
      metric: 'pick_rate', topN: 10, sortOrder: 'metric_desc', hideUnknown: true,
    }, defaults);
    expect(rows[0]).toMatchObject({ metric_val: 42.17, row_count: 83 });
    expect(rows).toEqual(SAMPLE_TOP_LENSES_PICK_ROWS);
  });

  it('separates GPS coverage from the source of location names', async () => {
    expect(await engine.queryLocationStats(allEntries)).toMatchObject({
      total: 3600, withGps: 3175, withoutGps: 425,
      lightroomLocations: 2645, offlineGpsFilled: 530, noLocationName: 425,
    });
  });

  it('matches the landing page shutter and ISO heatmap across all exposure ranges', async () => {
    const cells = await engine.queryHeatmap('shutter_bucket', 'iso_bucket', 'count', defaults);
    expect(cells).toHaveLength(SAMPLE_SHUTTER_ISO_CELLS.length);
    for (const cell of SAMPLE_SHUTTER_ISO_CELLS) {
      expect(cells).toContainEqual({ ...cell, row_count: cell.metric_val });
    }
  });

  it('accounts for every default photo in the 96 populated months', async () => {
    const cells = await engine.queryHeatmap('year', 'month', 'count', defaults);
    expect(cells).toHaveLength(96);
    expect(cells.every(cell => cell.metric_val === cell.row_count)).toBe(true);
    expect(cells.reduce((sum, cell) => sum + cell.row_count, 0)).toBe(3415);
  });

  it('matches the landing page hourly chart and its exact median', async () => {
    const rows = await engine.queryExplorer({
      chartType: 'area', xDim: 'hour', yDim: 'month', breakdownDim: 'none',
      metric: 'count', topN: 24, sortOrder: 'dim_asc', hideUnknown: true,
    }, defaults);
    expect(rows).toEqual(SAMPLE_HOUR_ROWS);
  });

  it('uses the recorded median of 15:52:35.5 across the 532 photos in 2023', async () => {
    const rows = await engine.queryExplorer({
      chartType: 'area', xDim: 'hour', yDim: 'month', breakdownDim: 'none',
      metric: 'count', topN: 24, sortOrder: 'dim_asc', hideUnknown: true,
    }, { ...defaults, yearFrom: 2023, yearTo: 2023 });
    expect(rows.reduce((sum, row) => sum + row.row_count, 0)).toBe(532);
    expect(new Set(rows.map(row => row.x_median))).toEqual(new Set([57155.5]));
  });

  it('reports all matching copies without changing the default Develop total', async () => {
    expect(await engine.queryDevelopStats(defaults)).toMatchObject({
      total: 3415, virtualCopies: 53, totalIncludingVirtualCopies: 3468,
    });
  });

  it.each([
    ['none', 'count'],
    ['none', 'percentile'],
    ['camera', 'count'],
    ['camera', 'percentile'],
  ] as const)('keeps every month with %s breakdown and %s ranking', async (breakdownDim, topMode) => {
    const rows = await engine.queryExplorer({
      chartType: 'line', xDim: 'year_month', yDim: 'month', breakdownDim,
      topN: 3, topMode, topPercentile: 50,
      metric: 'count', sortOrder: 'dim_asc', hideUnknown: false,
    }, defaults);
    const months = [...new Set(rows.map(r => r.x_val))];
    expect(months).toHaveLength(96);
    expect(months[0]).toBe('2019-01');
    expect(months.at(-1)).toBe('2026-12');
    expect(rows.reduce((sum, r) => sum + r.row_count, 0)).toBe(3415);
    expect(rows.reduce((sum, r) => sum + (r.metric_val ?? 0), 0)).toBe(3415);
    if (breakdownDim === 'camera') {
      const series = new Set(rows.map(r => r.series_val));
      expect(series.has('Other')).toBe(true);
      if (topMode === 'count') expect(series.size).toBe(4);
    }
  });

  it.each([3, 15])('returns exactly the requested top %i lenses', async (topN) => {
    const rows = await engine.queryExplorer({
      chartType: 'hbar', xDim: 'lens', yDim: 'month', breakdownDim: 'none',
      metric: 'count', topN, sortOrder: 'metric_desc', hideUnknown: true,
    }, defaults);
    expect(rows).toHaveLength(topN);
    const counts = rows.map(r => Number(r.metric_val));
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });
});
