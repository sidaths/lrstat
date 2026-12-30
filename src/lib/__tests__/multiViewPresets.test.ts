import { beforeAll, describe, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { MAX_CHART_VIEWS, selectChartView, validViewLabels } from '../chartViews';
import type { DuckDbEngine } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { EXPLORER_PRESETS } from '../explorerPresets';
import { chartIssue, explorerLimitTarget } from '../explorerRules';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { createNavigation, formatHash, parseUrlState } from '../urlState';
import { openSnapshot } from './analyticsHarness';

const presets = EXPLORER_PRESETS.filter(preset => preset.config.viewSwitch);

function presetViews(label: string) {
  const { config } = presets.find(preset => preset.label === label)!;
  return config.viewSwitch!.labels.map((_, index) => selectChartView(config, index));
}

function linkedView({ viewSwitch: _, ...view }: ExplorerChartConfig) {
  // Links omit the limit when this chart has no category or series ranking.
  return explorerLimitTarget(view) ? view : { ...view, topN: DEFAULT_EXPLORER_CONFIG.topN };
}

function countsByCategory(rows: readonly { x_val: string; row_count: number }[]) {
  const total = new Map<string, number>();
  for (const { x_val, row_count } of rows) {
    total.set(x_val, (total.get(x_val) ?? 0) + row_count);
  }
  return total;
}

it.each(presets)('round-trips every view of $label in tab order', ({ config }) => {
  const { active, labels, alternates } = config.viewSwitch!;
  expect(active).toBe(0);
  expect(validViewLabels(labels)).toBe(true);
  expect(alternates.length).toBeGreaterThan(0);
  expect(alternates.length).toBeLessThan(MAX_CHART_VIEWS);
  expect(labels).toHaveLength(alternates.length + 1);

  const views = [config, ...alternates].map(linkedView);
  for (const [index, view] of views.entries()) {
    expect(chartIssue(view)).toBeNull();
    const explorer = selectChartView(config, index);
    const hash = formatHash({ ...createNavigation(), tab: 'explorer', explorer });
    const restored = parseUrlState(hash);
    expect(restored.warning).toBe(false);
    expect(restored.state.explorer).toEqual({
      ...view,
      viewSwitch: { active: index, labels, alternates: views.filter((_, i) => index !== i) },
    });
  }
});

describe('multi-view presets on the bundled sample', () => {
  let engine: DuckDbEngine;
  const filters = createDefaultFilters();

  beforeAll(async () => {
    const sample = await openSnapshot();
    engine = sample.engine;
    return sample.close;
  });

  it('compares the same shoots with different denominators and both rates on one plot', async () => {
    const [, coverage, picks, scatter] = presetViews('Flag Coverage');
    const [flagged, picked, points] = await Promise.all(
      [coverage, picks, scatter].map(view => engine.queryExplorer(view, filters)),
    );
    expect(countsByCategory(flagged)).toEqual(countsByCategory(picked));
    const shoot = '2022.02 London';
    expect(flagged.find(row => row.x_val === shoot)).toMatchObject({
      metric_val: 54.55, eligible_count: 6, denominator_count: 11,
    });
    expect(picked.find(row => row.x_val === shoot)).toMatchObject({
      metric_val: 83.33, eligible_count: 5, denominator_count: 6,
    });
    expect(points.find(row => row.x_val === shoot)).toMatchObject({ metric_val: 54.55, metric_y_val: 83.33 });
  });

  it.each([['Lens History', 'lens', 19], ['Camera History', 'camera', 7]] as const)(
    'compares ordered use dates and shooting days in %s', async (name, dimension, groups) => {
      const [dates, days, picks] = presetViews(name);
      expect(dates.viewSwitch!.labels).toEqual(['Use Dates', 'Active Days', 'Pick Rate']);
      expect(dates).toMatchObject({
        metric: 'most_recent_use', sortOrder: 'metric_desc', tableColumns: ['first_use', 'most_recent_use'],
      });
      const [dateRows, dayRows] = await Promise.all([dates, days].map(view => engine.queryExplorer(view, filters)));
      expect(dateRows).toHaveLength(groups);
      const latest = dateRows.map(row => row.tableValues?.most_recent_use);
      expect(latest).toEqual(latest.toSorted((left, right) => Number(right) - Number(left)));
      expect(dateRows.every(row => Number(row.tableValues?.first_use) <= Number(row.tableValues?.most_recent_use))).toBe(true);
      const [header, first] = explorerCsv(dates, dateRows, 'photos').split('\n');
      expect(header).toBe(`${dimension},first_use,most_recent_use`);
      expect(first).toMatch(/,20\d\d-\d\d-\d\d,2026-12-27$/);
      expect(days).toMatchObject({
        metric: 'distinct_days', tableColumns: ['distinct_days', 'photos_per_shooting_day'],
      });
      expect(dayRows).toHaveLength(groups);
      expect(dayRows.every(row => Number(row.tableValues?.photos_per_shooting_day) >= 1)).toBe(true);
      expect(picks.metric).toBe('pick_rate');
    },
  );

  it('compares different gear breakdowns over the same years', async () => {
    const [models, brands, sensors] = await Promise.all(
      presetViews('Camera Use over Time').map(view => engine.queryExplorer(view, filters)),
    );
    const modelTotals = countsByCategory(models);
    expect(modelTotals.size).toBe(8);
    expect(countsByCategory(brands)).toEqual(modelTotals);
    expect(countsByCategory(sensors)).toEqual(modelTotals);
    expect(models.some(row => row.series_val === 'Canon EOS 5D Mark IV')).toBe(true);
    expect(brands.some(row => row.series_val === 'Canon')).toBe(true);
    expect(new Set(sensors.map(row => row.series_val)).size).toBeGreaterThan(1);
  });

  it('compares equivalent focal length counts, pick rates and camera distributions', async () => {
    const [counts, picks, cameras] = await Promise.all(
      presetViews('Focal Length and Picks').map(view => engine.queryExplorer(view, filters)),
    );
    const focalTotals = countsByCategory(counts);
    expect(focalTotals.size).toBeGreaterThan(1);
    expect(countsByCategory(picks)).toEqual(new Map([...focalTotals].filter(([, count]) => count >= 50)));
    expect(picks.some(row => (row.metric_val ?? 0) > 0)).toBe(true);
    expect(countsByCategory(cameras)).toEqual(focalTotals);
    expect(new Set(cameras.map(row => row.series_val)).size).toBeGreaterThan(1);
  });

  it('provides the map counts as a country table and more detail by city', async () => {
    const [map, table, cities] = presetViews('Photo Locations');
    const mapRows = await engine.queryExplorer(map, filters);
    const tablePage = await engine.queryExplorerPage(table, filters, 0);
    const cityRows = await engine.queryExplorer(cities, filters);
    expect(mapRows).toHaveLength(22);
    expect(tablePage).toEqual({ rows: mapRows, totalRows: mapRows.length });
    expect(cityRows).toHaveLength(25);
    expect(cityRows).toEqual(expect.arrayContaining([
      expect.objectContaining({ x_val: 'London', row_count: 368 }),
    ]));
  });

  it('compares the day-and-hour pattern with hourly totals and pick rates', async () => {
    const [heatmap, hours, picks] = presetViews('Shooting Rhythm');
    const cells = await engine.queryHeatmap(
      heatmap.xDim, heatmap.yDim, heatmap.metric, filters, heatmap.hideUnknown,
    );
    const hourly = await engine.queryExplorer(hours, filters);
    const rates = await engine.queryExplorer(picks, filters);
    const hourTotals = countsByCategory(hourly);
    expect(hourTotals.size).toBeGreaterThan(1);
    expect(countsByCategory(cells)).toEqual(hourTotals);
    expect(countsByCategory(rates)).toEqual(new Map([...hourTotals].filter(([, count]) => count >= 50)));
    expect(new Set(rates.map(row => row.metric_val)).size).toBeGreaterThan(1);
  });

  it('keeps the camera clock and each recorded activity population separate', async () => {
    const totals = [];
    for (const view of presetViews('Shoot, Edit and Export')) {
      const { cells } = await engine.queryExplorerHeatmap(view, filters);
      totals.push(cells.reduce((sum, cell) => sum + (cell.metric_val ?? 0), 0));
    }
    expect(totals).toEqual([3415, 14470, 1517]);
  });

  it('ranks keyword assignments and picks independently', async () => {
    const [total, picks] = await Promise.all(
      presetViews('Top Keywords').map(view => engine.queryExplorer(view, filters)),
    );
    expect(total.slice(0, 3).map(row => row.x_val)).toEqual(['golden hour', 'mountains', 'coast']);
    expect(picks[0]).toMatchObject({ x_val: 'golden hour', metric_val: 88, row_count: 342 });
    expect(picks.slice(1, 3).map(row => row.x_val).sort()).toEqual(['architecture', 'mountains']);
  });

  it('retains the same camera populations when switching between exposure and metering', async () => {
    const [exposure, metering] = await Promise.all(
      presetViews('Modes by Camera Type').map(view => engine.queryExplorer(view, filters)),
    );
    expect(countsByCategory(exposure)).toEqual(countsByCategory(metering));
    for (const rows of [exposure, metering]) {
      expect(rows.some(row => row.series_val === 'Unknown' && row.row_count > 0)).toBe(true);
    }
  });

  it('compares yearly averages against the photo median in each focal length unit', async () => {
    const [equivalent, actual] = await Promise.all(
      presetViews('Focal Length over Time').map(view => engine.queryExplorer(view, filters)),
    );
    const drone = { series_val: 'Drone / Action' };
    expect(equivalent).toContainEqual(expect.objectContaining({ ...drone, y_median: 28 }));
    expect(actual).toContainEqual(expect.objectContaining({ ...drone, y_median: 10.3 }));
  });

  it('accounts for the same recorded source sizes by extension, camera and year', async () => {
    for (const view of presetViews('Recorded Storage')) {
      const rows = await engine.queryExplorer(view, filters);
      const mb = rows.reduce((sum, row) => sum + (row.metric_val ?? 0), 0);
      expect(Math.round(mb * 1_000_000)).toBe(105_346_733_034);
    }
  });
});

it('exports only configured table columns in display order, and keeps the old schema for default tables', () => {
  const config: ExplorerChartConfig = {
    ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'camera', breakdownDim: 'country',
    metric: 'most_recent_use', tableColumns: ['photos_per_shooting_day', 'most_recent_use'],
  };
  const rows = [
    { x_val: 'Camera "A"', series_val: 'Japan', metric_val: 20089, row_count: 5,
      tableValues: { photos_per_shooting_day: 1.25, most_recent_use: 20089 } },
    { x_val: 'Camera B', series_val: 'United States', metric_val: null, row_count: 2,
      tableValues: { photos_per_shooting_day: null, most_recent_use: null } },
  ];
  expect(explorerCsv(config, rows, 'photos').split('\n')).toEqual([
    'camera,country,photos_per_shooting_day,most_recent_use',
    '"Camera ""A""","Japan",1.25,2025-01-01',
    '"Camera B","United States",,',
  ]);
  expect(explorerCsv({ ...config, tableColumns: undefined }, rows, 'photos').split('\n')[0])
    .toMatch(/^x_value,series,metric_value,row_count,/);
});
