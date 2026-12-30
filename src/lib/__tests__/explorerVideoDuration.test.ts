import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { ExplorerTable } from '../../components/ExplorerTable';
import { WorldPhotoCoverageCard } from '../../components/WorldPhotoCoverageCard';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { buildCountryMapData, buildCountryMapOption, buildHeatmapEChartOption, buildSeriesOption } from '../chartOptions';
import type { DuckDbEngine } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { chartIssue } from '../explorerRules';
import { formatTableMetricValue } from '../metricPresentation';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { formatHash, parseUrlState } from '../urlState';
import { createDefaultWorkspace, parseWorkspaceImport } from '../workspaceStore';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';
import { workspaceWithLegacyDashboard } from './fixtures/legacyWorkspace';

const config = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'camera', breakdownDim: 'none', topMode: 'all',
  metric: 'total_video_minutes', sortOrder: 'dim_asc',
} as const;
const canon = 'Canon EOS R5';
const nikon = 'Nikon Z 6';
const allMedia = { ...createDefaultFilters(), media: 'all' } as const;

let engine: DuckDbEngine;
let fixture: Uint8Array;

beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  encoder.append({ ...photo, video_duration: 9000, camera_raw: 'Stills only' });
  const clip = { ...photo, is_video: true, file_format: 'VIDEO', file_extension: 'MP4' };
  const rows = [
    [canon, '2024-03-01T12:00', 75],
    [canon, '2024-03-02T12:00', 15],
    [canon, '2024-03-03T12:00', null],
    [nikon, '2024-03-01T12:00', 30],
    [nikon, '2024-03-02T12:00', -10],
    [nikon, '2024-03-03T12:00', Infinity],
    ['Unmeasured', '2025-04-01T12:00', 0],
  ] as const;
  rows.forEach(([camera_raw, capture_time, video_duration], index) => encoder.append({
    ...clip, id: index + 2, camera_raw, capture_time, video_duration,
    country_raw: index < 3 ? 'Japan' : index < 6 ? 'Canada' : 'Iceland',
  }));
  fixture = encoder.finish();
  const catalog = await openAnalyticsCatalog(fixture);
  engine = catalog.engine;
  return catalog.close;
});

it('converts known positive seconds to minutes and preserves the active selection', async () => {
  const rows = await engine.queryExplorer(config, allMedia);
  expect(rows).toEqual([
    { x_val: canon, series_val: 'Total', metric_val: 1.5, row_count: 3, eligible_count: 2 },
    { x_val: nikon, series_val: 'Total', metric_val: 0.5, row_count: 3, eligible_count: 1 },
    { x_val: 'Unmeasured', series_val: 'Total', metric_val: null, row_count: 1, eligible_count: 0 },
  ]);
  expect(await engine.queryExplorer(config, { ...allMedia, media: 'videos' })).toEqual(rows);
  expect(await engine.queryExplorer(config, { ...allMedia, media: 'photos' })).toEqual([]);
  expect(await engine.queryExplorer(config, { ...allMedia, cameras: [nikon], dateTo: '2024-03-01' }))
    .toMatchObject([{ x_val: nikon, metric_val: 0.5, row_count: 1, eligible_count: 1 }]);
  const csv = explorerCsv(config, rows, 'all');
  expect(csv).toContain('"Canon EOS R5","Total",1.5,3,videos,2,,,total_video_minutes');
  expect(csv).toContain('"Unmeasured","Total",,1,videos,0,,,total_video_minutes');
});

it('filters default and custom duration columns by their displayed minutes', async () => {
  const [photo] = createAnalyticsCatalog();
  const clip = { ...photo, is_video: true, file_format: 'VIDEO', capture_time: '2024-03-01T12:00' };
  const encoder = createPhotoArrowAccumulator();
  const readings = [
    ['Above boundary', 3.5100000000000002, '0.059'],
    ['Below boundary', 3.51, '0.058'],
    ['Lower reading', 3.48, '0.058'],
    ['Rounded total', 823.8, '13.73'],
    ['Unmeasured', null, '—'],
  ] as const;
  readings.forEach(([camera_raw, video_duration], index) => {
    encoder.append({ ...clip, id: index + 1, camera_raw, video_duration });
  });
  const catalog = await openAnalyticsCatalog(encoder.finish());
  const table = { ...config, chartType: 'table' } as const;
  const primary: ExplorerChartConfig = { ...table, tableColumns: [config.metric, 'count'] };
  const companion: ExplorerChartConfig = { ...primary, metric: 'count' };
  try {
    const rows = await catalog.engine.queryExplorer(table, allMedia);
    expect(rows.map(row => [row.x_val, formatTableMetricValue(config.metric, row.metric_val)]))
      .toEqual(readings.map(([group, seconds, label]) => [group, seconds === null ? label : Number(label).toLocaleString()]));
    expect(rows.map(row => row.metric_val)).toEqual(readings.map(([, seconds]) => seconds === null ? null : seconds / 60));
    const [belowBoundary, belowBoundarySeconds] = readings[1];
    const csvRow = explorerCsv(config, rows, 'all').split('\n').find(line => line.startsWith(`"${belowBoundary}",`));
    expect(Number(csvRow?.split(',')[2])).toBe(belowBoundarySeconds / 60);
    for (const [view, column] of [[table, 'metric'], [primary, 'metric:total_video_minutes'],
      [companion, 'metric:total_video_minutes']] as const) {
      const matches = async (filter: string) => {
        const result = await catalog.engine.queryExplorerPage(view, allMedia, 0, {
          filters: { [column]: filter }, sort: { column, direction: 'ascending' },
        });
        return result.rows.map(row => row.x_val);
      };
      expect(await matches('0.058')).toEqual(['Lower reading', 'Below boundary']);
      expect(await matches('=0.059')).toEqual(['Above boundary']);
      expect(await matches('13.73')).toEqual(['Rounded total']);
      expect(await matches('<13.73')).toContain('Rounded total');
      expect(await matches('=0.0585')).toEqual(['Above boundary']);
      expect(await matches('—')).toEqual(['Unmeasured']);
    }
  } finally {
    catalog.close();
  }
});

it('supports stacking and heatmap grouping with video-only coverage', async () => {
  const stacked = { ...config, chartType: 'stacked_bar', xDim: 'year', breakdownDim: 'camera' } as const;
  expect(chartIssue(stacked)).toBeNull();
  const rows = await engine.queryExplorer(stacked, allMedia);
  expect(rows).toMatchObject([
    { x_val: '2024', series_val: canon, metric_val: 1.5, row_count: 3 },
    { x_val: '2024', series_val: nikon, metric_val: 0.5, row_count: 3 },
    { x_val: '2025', series_val: 'Unmeasured', metric_val: null, row_count: 1 },
  ]);
  const { series } = buildSeriesOption(stacked, rows, 'light');
  expect(series).toMatchObject([
    { name: canon, stack: 'total', data: [1.5, '-'] },
    { name: nikon, stack: 'total', data: [0.5, '-'] },
    { name: 'Unmeasured', stack: 'total', data: ['-', '-'] },
  ]);
  expect(await engine.queryHeatmap('year', 'camera', config.metric, allMedia)).toContainEqual({
    x_val: '2024', y_val: canon, metric_val: 1.5, row_count: 3, eligible_count: 2,
  });
});

it('keeps duration and coverage consistent in mapped and heatmap cells', async () => {
  const map = { ...config, chartType: 'world_map', xDim: 'country' } as const;
  const rows = await engine.queryExplorer(map, allMedia);
  const data = buildCountryMapData(map, rows, 'light');
  expect(data.entries.map(row => [row.name, row.rawValue])).toEqual([['Canada', 0.5], ['Japan', 1.5]]);
  const option = buildCountryMapOption(data, 'light');
  const { formatter } = option.tooltip as { formatter: (params: unknown) => string };
  expect(formatter({ name: 'Japan', data: { rawValue: 1.5 } })).toContain('2 of 3 videos with a recorded duration');
  expect(formatter({ name: 'Iceland' })).toContain('Iceland: No data');
  expect(explorerCsv(map, rows, 'all')).toContain('"Iceland","Total",,1,videos,0,,,total_video_minutes');
  const html = renderToStaticMarkup(createElement(WorldPhotoCoverageCard, {
    mode: 'choropleth', filters: allMedia, theme: 'light', countryConfig: map,
    countryRows: rows.filter(row => row.x_val === 'Iceland'),
  }));
  expect(html).toContain('No matching videos have a recorded duration');

  const configHeatmap = { ...map, chartType: 'heatmap', yDim: 'year', heatmapXOrder: 'metric_desc' } as const;
  const grid = await engine.queryExplorerHeatmap(configHeatmap, allMedia);
  const plotted = buildHeatmapEChartOption(grid.cells, 'light', grid.xs, grid.ys, undefined, 'adaptive', map.metric, configHeatmap);
  const [{ data: points }] = plotted.series as { data: number[][] }[];
  const index = points.findIndex(([, , raw]) => raw === 1.5);
  expect(index).toBeGreaterThanOrEqual(0);
  expect(points).toHaveLength(2);
  const tooltip = plotted.tooltip as { formatter: (params: unknown) => string };
  expect(tooltip.formatter({ value: points[index], dataIndex: index }))
    .toContain('2 of 3 videos with a recorded duration');
});

it('reaggregates Top N remaining videos, preserves unknown durations and omits summation noise from CSV', async () => {
  const [photo] = createAnalyticsCatalog();
  const clip = { ...photo, is_video: true, file_format: 'VIDEO' };
  const encoder = createPhotoArrowAccumulator();
  let id = 0;
  function append(camera_raw: string, day: string, video_duration: number | null) {
    encoder.append({ ...clip, id: ++id, camera_raw, capture_time: `${day}T12:00`, video_duration });
  }
  for (let i = 0; i < 6; i++) append('Camera A', '2024-01-01', 0.2);
  for (let i = 0; i < 5; i++) append('Camera B', '2024-01-01', 12);
  for (const [i, seconds] of [56.1, 56.1, 56.1, 57.9].entries()) append('Camera C', `2024-01-0${i + 1}`, seconds);
  append('Camera D', '2024-01-02', null);
  append('Camera D', '2025-01-01', null);
  const catalog = await openAnalyticsCatalog(encoder.finish());
  try {
    const stacked = { ...config, chartType: 'stacked_bar', xDim: 'year', breakdownDim: 'camera', topN: 2, topMode: 'count' } as const;
    const rows = await catalog.engine.queryExplorer(stacked, allMedia);
    expect(rows.filter(row => row.series_is_remainder)).toMatchObject([
      { x_val: '2024', series_val: 'Other', metric_val: 3.77, row_count: 5, eligible_count: 4 },
      { x_val: '2025', series_val: 'Other', metric_val: null, row_count: 1, eligible_count: 0 },
    ]);
    const csv = explorerCsv(stacked, rows, 'all');
    expect(csv).toContain('"2024","Other",3.77,5,videos,4,,,total_video_minutes');
    expect(csv).toContain('"2025","Other",,1,videos,0,,,total_video_minutes');
    const html = renderToStaticMarkup(createElement(ExplorerTable, { config: stacked, rows, media: 'all', label: 'Data' }));
    expect(html).toContain('<td>Other</td><td class="num">3.77</td><td class="num">4 of 5</td>');
    expect(html).toContain('<td>Other</td><td class="num">—</td><td class="num">0 of 1</td>');
    const bar = { ...config, xDim: 'capture_date' } as const;
    const tiny = buildSeriesOption(bar, [{ x_val: '2024-01-01', series_val: 'Total', metric_val: 0.2 / 60,
      row_count: 1, eligible_count: 1 }], 'light');
    const tooltip = tiny.tooltip as { formatter: (params: unknown) => string };
    expect(tooltip.formatter([{ axisValue: '2024-01-01', seriesName: 'Total', value: 0.2 / 60 }]))
      .toContain('>0.003 min<');

    const dayRatios = await catalog.engine.queryExplorer({
      ...stacked, chartType: 'bar', metric: 'photos_per_shooting_day',
    }, allMedia);
    expect(dayRatios.filter(row => row.series_is_remainder)).toMatchObject([
      { x_val: '2024', series_val: 'Other', metric_val: 1.25, eligible_count: 5, denominator_count: 4 },
      { x_val: '2025', series_val: 'Other', metric_val: 1, eligible_count: 1, denominator_count: 1 },
    ]);
  } finally {
    catalog.close();
  }
});

it('leaves video durations blank in older snapshots and keeps the video count', async () => {
  const table = tableFromIPC(fixture);
  const fields = table.schema.fields.map(field => field.name).filter(name => name !== 'video_duration');
  const catalog = await openAnalyticsCatalog(tableToIPC(table.select(fields), 'stream'));
  try {
    const rows = await catalog.engine.queryExplorer(config, allMedia);
    expect(rows.map(row => [row.x_val, row.metric_val, row.row_count, row.eligible_count])).toEqual([
      [canon, null, 3, 0], [nikon, null, 3, 0], ['Unmeasured', null, 1, 0],
    ]);
  } finally {
    catalog.close();
  }
});

it('round-trips video duration in a filtered Explorer link and a saved card', () => {
  expect(chartIssue({ ...config, chartType: 'scatter', yMetric: 'count' })).toContain('videos');
  const link = parseUrlState('#/explorer?media=v&e.type=bar&e.by=none&e.m=total_video_minutes');
  expect(link.warning).toBe(false);
  const restored = parseUrlState(formatHash(link.state)).state;
  expect(restored.explorer.metric).toBe(config.metric);
  expect(restored.filters.media).toBe('videos');
  const stored = workspaceWithLegacyDashboard();
  stored.dashboards[0].charts[0].config = config;
  const workspace = parseWorkspaceImport(JSON.stringify(stored), createDefaultWorkspace());
  expect(workspace.dashboards[0].charts[0].config.metric).toBe(config.metric);
});
