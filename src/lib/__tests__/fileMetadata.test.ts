import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { beforeAll, describe, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const storage = {
  chartType: 'table', xDim: 'file_extension', yDim: 'month', breakdownDim: 'none',
  metric: 'total_file_size_mb', topN: 10, sortOrder: 'dim_asc', hideUnknown: false,
} as const;

function catalog() {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  const source = {
    ...photo, file_extension: 'ARW', file_size_bytes: 5_000_000_000n, source_file_id: 11n,
    last_export_time: '2024-12-31T23:59:59.999Z',
  };
  encoder.append(source);
  encoder.append({ ...source, id: 2, source_file_id: 4294967307n, last_export_time: null });
  encoder.append({
    ...source, id: 3, is_virtual_copy: true, color_label: 'Red',
    last_export_time: '2025-01-01T00:00:00.000Z',
  });
  encoder.append({ ...source, id: 4, source_file_id: 14n, file_size_bytes: null, last_export_time: null });
  encoder.append({ ...source, id: 5, source_file_id: 15n, file_extension: null, file_size_bytes: null });
  return encoder.finish();
}

const filters = { ...createDefaultFilters(), excludeVirtualCopies: false };

describe('recorded file sizes and last exports', () => {
  let engine: DuckDbEngine;
  beforeAll(async () => {
    const db = await openAnalyticsCatalog(catalog());
    engine = db.engine;
    return db.close;
  });

  it('counts equal-sized source files separately, including a copy only once per group', async () => {
    expect(await engine.queryCullingKpis(filters)).toMatchObject({
      sourceFiles: 4, sizedFiles: 2, lastExportDate: '2025-01-01',
    });
    expect(await engine.querySourceSizeCoverage(filters)).toEqual({
      knownFiles: 4, measuredFiles: 2, bytes: 10_000_000_000,
    });
    expect(await engine.querySourceSizeCoverage({ ...filters, colorLabels: ['Red'] })).toEqual({
      knownFiles: 1, measuredFiles: 1, bytes: 5_000_000_000,
    });
    expect(await engine.querySourceSizeCoverage({ ...filters, camerasMatchNone: true })).toEqual({
      knownFiles: 0, measuredFiles: 0, bytes: null,
    });
    const { rows } = await engine.queryExplorerPage(storage, filters, 0);
    expect(rows).toMatchObject([
      { x_val: 'ARW', metric_val: 10000, row_count: 4, eligible_count: 3 },
      { x_val: 'Unknown', metric_val: null, row_count: 1, eligible_count: 0 },
    ]);
    expect(explorerCsv(storage, rows, 'photos')).toContain('"ARW","Total",10000,4,photos,3');
    const copyOnly = await engine.queryExplorer(storage, { ...filters, colorLabels: ['Red'] });
    expect(copyOnly).toMatchObject([{ metric_val: 5000, row_count: 1, eligible_count: 1 }]);
    expect(await engine.queryHeatmap('file_extension', 'year', storage.metric, filters))
      .toMatchObject([{ x_val: 'ARW', y_val: '2022', metric_val: 10000, eligible_count: 3 }]);
  });

  it('uses each entry’s last UTC export date independently of its capture date', async () => {
    const count = { ...storage, metric: 'count', xDim: 'last_export_date' } as const;
    expect(await engine.queryExplorer(count, filters)).toMatchObject([
      { x_val: '2024-12-31', row_count: 2 }, { x_val: '2025-01-01', row_count: 1 },
      { x_val: 'Unknown', row_count: 2 },
    ]);
    const breakdown = { ...storage, breakdownDim: 'last_export_month', hideUnknown: true } as const;
    expect(await engine.queryExplorer(breakdown, filters)).toMatchObject([
      { series_val: '2024-12', metric_val: 5000 }, { series_val: '2025-01', metric_val: 5000 },
    ]);
  });
});

it('totals and finds the median of known sizes once per source file', async () => {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  const files = [
    { source_file_id: 11n, file_size_bytes: 100n },
    { source_file_id: 11n, file_size_bytes: 200n, is_virtual_copy: true },
    { source_file_id: 12n, file_size_bytes: 200n },
    { source_file_id: 13n, file_size_bytes: 1000n },
    { source_file_id: 14n, file_size_bytes: 0n },
    { source_file_id: 15n, file_size_bytes: null },
    { source_file_id: null, file_size_bytes: 1n },
  ];
  for (const [index, file] of files.entries()) encoder.append({ ...photo, ...file, id: index + 1 });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    expect(await engine.queryCatalogDiagnostics()).toMatchObject({
      recordedSourceBytes: 1400, medianSourceBytes: 200,
    });
  } finally {
    close();
  }
});

it('totals original pixel dimensions, recorded video seconds and Develop evidence across the entire catalog', async () => {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  const entry = {
    ...photo, width: 6011, height: 4001, megapixels: 24.05, video_duration: 199,
    develop_history_steps: 5, develop_history_tool_steps: 3, develop_history_seconds_120: 90.5,
  };
  encoder.append(entry);
  encoder.append({ ...entry, id: 2, is_virtual_copy: true, capture_time: null, develop_history_seconds_120: null });
  encoder.append({ ...entry, id: 3, width: null, height: null, megapixels: 8.4, develop_history_steps: null });
  for (const [index, duration] of [12.5, 60, 0, -1, NaN, Infinity, null].entries()) {
    encoder.append({ ...entry, id: 4 + index, is_video: true, video_duration: duration });
  }
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const diagnostics = await engine.queryCatalogDiagnostics();
    expect(diagnostics).toMatchObject({ videoSeconds: 72.5, toolActions: 6, editSeconds: 90.5 });
    expect(diagnostics?.totalMegapixels).toBeCloseTo(2 * 6011 * 4001 / 1e6 + 8.4, 6);
  } finally {
    close();
  }
});

it('preserves zero tool actions without implying measured edit time or duration', async () => {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  encoder.append({ ...photo, width: null, height: null, megapixels: null,
    develop_history_steps: 0, develop_history_tool_steps: 0, develop_history_seconds_120: null });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    expect(await engine.queryCatalogDiagnostics()).toMatchObject({
      totalMegapixels: null, videoSeconds: null, toolActions: 0, editSeconds: null,
    });
  } finally {
    close();
  }
});

it('opens older snapshots and keeps their missing measurements unavailable', async () => {
  const table = tableFromIPC(catalog());
  const added = [
    'source_file_id', 'file_extension', 'file_size_bytes', 'last_export_time', 'location_source',
    'xmp_status', 'xmp_gps_altitude', 'xmp_exposure_bias_ev', 'develop_history_seconds_120',
    'video_duration', 'width', 'height', 'develop_history_tool_steps',
  ];
  const legacy = table.select(table.schema.fields.map(field => field.name).filter(name => !added.includes(name)));
  const { engine, close } = await openAnalyticsCatalog(tableToIPC(legacy, 'stream'));
  try {
    expect(await engine.querySourceSizeCoverage(filters)).toBeNull();
    expect(await engine.querySummaryKpis(filters)).toMatchObject({
      totalShots: 5, exposureBiasCount: null, timedEditCount: null,
    });
    expect(await engine.queryCatalogDiagnostics()).toMatchObject({
      altitudeCount: null, recordedSourceBytes: null, medianSourceBytes: null,
      videoSeconds: null, toolActions: null, editSeconds: null,
    });
    expect(await engine.queryCullingKpis(filters)).toMatchObject({
      sourceFiles: 0, sizedFiles: 0, lastExportDate: null,
    });
    expect(await engine.queryExplorer(storage, filters))
      .toMatchObject([{ x_val: 'Unknown', row_count: 5, metric_val: null, eligible_count: 0 }]);
    expect(await engine.queryExplorer({
      ...storage, xDim: 'last_export_date', metric: 'count', hideUnknown: true,
    }, filters)).toEqual([]);
  } finally {
    close();
  }
});
