import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { beforeAll, describe, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { selectChartTableRows, type ChartColumn } from '../chartTable';
import type { DuckDbEngine } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { formatStorageMb } from '../fileSize';
import { createDefaultFilters, UNKNOWN_VIDEO_FORMAT } from '../sqlQueryBuilder';
import { filterKey, parseUrlState, readSelectionFilters } from '../urlState';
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

describe('video file formats', () => {
  const formats = { ...storage, xDim: 'file_format', metric: 'count' } as const;
  const allMedia = { ...createDefaultFilters(), media: 'all' } as const;

  function videoCatalog() {
    const [photo] = createAnalyticsCatalog();
    const video = { ...photo, is_video: true, file_format: 'VIDEO' };
    const encoder = createPhotoArrowAccumulator();
    encoder.append({ ...photo, file_extension: 'CR3' });
    encoder.append({ ...video, id: 2, file_extension: ' mp4 ' });
    encoder.append({ ...video, id: 3, file_extension: 'MP4', is_virtual_copy: true });
    encoder.append({ ...video, id: 4, file_format: 'AVI', file_extension: 'MOV' });
    encoder.append({ ...video, id: 5, file_format: ' Unknown ', file_extension: ' video ' });
    encoder.append({ ...video, id: 6, file_format: ' mp4 ', file_extension: 'UNKNOWN' });
    return encoder.finish();
  }

  it('uses video extensions for both facets and charts while keeping photo categories', async () => {
    const { engine, close } = await openAnalyticsCatalog(videoCatalog());
    try {
      const { fileFormats } = await engine.queryFilterOptions(allMedia);
      expect(fileFormats).toHaveLength(4);
      expect(fileFormats).toEqual(expect.arrayContaining([
        { value: 'MP4', count: 2 }, { value: 'MOV', count: 1 },
        { value: 'RAW', count: 1 }, { value: UNKNOWN_VIDEO_FORMAT, count: 1 },
      ]));
      const rows = await engine.queryExplorer(formats, allMedia);
      expect(rows).toHaveLength(4);
      const known = await engine.queryExplorer({ ...formats, hideUnknown: true }, allMedia);
      expect(known.map(row => row.x_val)).toEqual(['MOV', 'MP4', 'RAW']);
      for (const { x_val: label, row_count: count } of rows) {
        const filtered = { ...allMedia, fileFormats: [label] };
        expect(fileFormats).toContainEqual({ value: label, count });
        expect(await engine.queryFilterCount(filtered)).toBe(count);
        expect((await engine.queryFilterOptions(filtered)).mediaCounts.all).toBe(count);
      }
      expect(await engine.queryFilterCount({ ...allMedia, fileFormats: ['CR3'] })).toBe(0);
      expect(await engine.queryFilterCount({ ...allMedia, fileFormats: ['MP4', 'MOV'] })).toBe(3);
      expect(await engine.queryFilterCount({
        ...allMedia, fileFormats: ['MP4'], excludeVirtualCopies: false,
      })).toBe(3);

      const legacy = parseUrlState('#/overview?file=VIDEO&media=p,v').state.filters;
      expect(await engine.queryFilterCount(legacy)).toBe(4);
      expect(await engine.queryFilterOptions(legacy)).toMatchObject({
        mediaCounts: { photos: 0, videos: 4, all: 4 },
        fileFormats: expect.arrayContaining([{ value: 'VIDEO', count: 4 }]),
      });
      const savedKey = 'file=MP4,RAW,VIDEO&media=p,v';
      const combined = readSelectionFilters(savedKey)!;
      expect(combined.fileFormats).toEqual(['MP4', 'RAW', 'VIDEO']);
      expect(filterKey(combined)).toBe(savedKey);
      expect(await engine.queryFilterCount(combined)).toBe(5);
      expect((await engine.queryFilterOptions(combined)).mediaCounts).toEqual({ photos: 1, videos: 4, all: 5 });
    } finally {
      close();
    }
  });

  it('opens snapshots without an extension column and retains exact and legacy selections', async () => {
    const table = tableFromIPC(videoCatalog());
    const names = table.schema.fields.map(field => field.name).filter(name => name !== 'file_extension');
    const { engine, close } = await openAnalyticsCatalog(tableToIPC(table.select(names), 'stream'));
    try {
      expect((await engine.queryFilterOptions(allMedia)).fileFormats).toEqual([
        { value: UNKNOWN_VIDEO_FORMAT, count: 2 }, { value: 'AVI', count: 1 },
        { value: 'MP4', count: 1 }, { value: 'RAW', count: 1 },
      ]);
      expect(await engine.queryFilterCount({ ...allMedia, fileFormats: [UNKNOWN_VIDEO_FORMAT] })).toBe(2);
      expect(await engine.queryFilterCount({ ...allMedia, fileFormats: ['VIDEO'] })).toBe(4);
    } finally {
      close();
    }
  });
});

describe('recorded file sizes and last exports', () => {
  it('treats nonpositive source file IDs as missing', async () => {
    const encoder = createPhotoArrowAccumulator();
    const [photo] = createAnalyticsCatalog();
    for (const [index, id] of [null, -1n, 0n, 1n].entries()) {
      encoder.append({ ...photo, id: index + 1, source_file_id: id, file_size_bytes: 25_000_000n });
    }
    const { engine, close } = await openAnalyticsCatalog(encoder.finish());
    try {
      expect(await engine.queryCullingKpis(filters)).toMatchObject({ totalShots: 4, sourceFiles: 1, sizedFiles: 1 });
      expect(await engine.querySourceSizeCoverage(filters)).toEqual({ knownFiles: 1, measuredFiles: 1, bytes: 25_000_000 });
    } finally {
      close();
    }
  });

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
    expect((await engine.queryExplorerPage(storage, filters, 0, { filters: { metric: '>= 10 GB' } })).rows).toEqual([rows[0]]);
    expect((await engine.queryExplorerPage(storage, filters, 0, { filters: { metric: '—' } })).rows).toEqual([rows[1]]);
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
    { source_file_id: 11n, file_size_bytes: 100n, color_label: 'Red' },
    { source_file_id: 11n, file_size_bytes: 200n, color_label: 'Yellow', is_virtual_copy: true },
    { source_file_id: 12n, file_size_bytes: 200n, color_label: 'Purple' },
    { source_file_id: 13n, file_size_bytes: 1000n, color_label: 'Green' },
    { source_file_id: 14n, file_size_bytes: 0n, color_label: 'Blue' },
    { source_file_id: 15n, file_size_bytes: null, color_label: 'Blue' },
    { source_file_id: null, file_size_bytes: 1n, file_extension: 'Unmeasured' },
  ];
  for (const [index, file] of files.entries()) encoder.append({ ...photo, file_extension: 'ARW', ...file, id: index + 1 });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    expect(await engine.queryCatalogDiagnostics()).toMatchObject({
      recordedSourceBytes: 1400, medianSourceBytes: 200,
    });
    expect(await engine.querySourceSizeCoverage(filters)).toEqual({
      knownFiles: 5, measuredFiles: 3, bytes: 1400,
    });
    const { rows } = await engine.queryExplorerPage(storage, filters, 0);
    expect(rows).toMatchObject([
      { x_val: 'ARW', metric_val: 0.0014, row_count: 6, eligible_count: 4 },
      { x_val: 'Unmeasured', metric_val: null, row_count: 1, eligible_count: 0 },
    ]);
    expect(explorerCsv(storage, rows, 'photos')).toContain('"ARW","Total",0.0014,6,photos,4');
    expect((await engine.queryExplorerPage(storage, filters, 0, { filters: { metric: '= 0.001' } })).rows).toEqual([rows[0]]);
    expect((await engine.queryExplorerPage(storage, filters, 0, { filters: { metric: '1.4 kB' } })).rows).toEqual([rows[0]]);
    expect(await engine.queryHeatmap('file_extension', 'year', storage.metric, filters)).toMatchObject([
      { x_val: 'ARW', y_val: '2022', metric_val: 0.0014, eligible_count: 4 },
      { x_val: 'Unmeasured', y_val: '2022', metric_val: null, eligible_count: 0 },
    ]);
    const grouped = { ...storage, chartType: 'bar', breakdownDim: 'color_label', topN: 1 } as const;
    const groupedRows = await engine.queryExplorer(grouped, filters);
    expect(groupedRows).toEqual(expect.arrayContaining([
      expect.objectContaining({ x_val: 'ARW', series_val: 'Blue', metric_val: null, eligible_count: 0 }),
      expect.objectContaining({ x_val: 'ARW', series_val: 'Green', metric_val: 0.001, eligible_count: 1 }),
      expect.objectContaining({ x_val: 'ARW', series_val: 'Other', metric_val: 0.0004, eligible_count: 3 }),
    ]));
    const copyOnly = { ...filters, colorLabels: ['Yellow'] };
    expect(await engine.queryExplorer(storage, copyOnly)).toMatchObject([
      { x_val: 'ARW', metric_val: 0.0002, row_count: 1, eligible_count: 1 },
    ]);
  } finally {
    close();
  }
});

it('includes an exact storage rounding tie and excludes the next tie in both table filters', async () => {
  const cases = [
    { lower: 1125n, upper: 1135n, label: 1.13, unit: 'kB' },
    { lower: 3925n, upper: 3935n, label: 3.93, unit: 'kB' },
    { lower: 2_015_000_000n, upper: 2_025_000_000n, label: 2.02, unit: 'GB' },
    { lower: 2_015_000_000_000n, upper: 2_025_000_000_000n, label: 2.02, unit: 'TB' },
  ];
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  for (const [group, { lower, upper }] of cases.entries()) {
    [lower - 1n, lower, upper - 1n, upper].forEach((bytes, index) => {
      const id = group * 4 + index + 1;
      encoder.append({ ...photo, id, file_extension: `T${id}`, file_size_bytes: bytes, source_file_id: BigInt(id) });
    });
  }
  const config = { ...storage, topMode: 'all' } as const;
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const { rows } = await engine.queryExplorerPage(config, filters, 0);
    const columns: ChartColumn<(typeof rows)[number]>[] = [
      { id: 'metric', label: 'Recorded File Size', numeric: true, unit: 'MB', value: row => row.metric_val },
    ];
    for (const { lower, upper, label, unit } of cases) {
      const rawMb = Number(lower) / 1_000_000;
      const shown = formatStorageMb(rawMb);
      expect(shown).toBe(`${label.toLocaleString()} ${unit}`);
      const query = { filters: { metric: shown }, sort: { column: 'metric', direction: 'ascending' } } as const;
      const expected = [rawMb, Number(upper - 1n) / 1_000_000];
      expect(selectChartTableRows(rows, columns, query).map(row => row.metric_val)).toEqual(expected);
      const page = await engine.queryExplorerPage(config, filters, 0, query);
      expect(page.rows.map(row => row.metric_val)).toEqual(expected);
    }
  } finally {
    close();
  }
});

it('keeps single-axis file groups, ranks and coverage aligned with the breakdown query', async () => {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  const files = [
    { file_extension: 'A', source_file_id: 1n, file_size_bytes: 10_000_000n },
    { file_extension: 'A', source_file_id: 1n, file_size_bytes: 40_010_000n, is_virtual_copy: true },
    { file_extension: 'A', source_file_id: 2n, file_size_bytes: 20_010_000n },
    { file_extension: 'A', source_file_id: 3n, file_size_bytes: null },
    { file_extension: 'B', source_file_id: 1n, file_size_bytes: 60_000_000n },
    { file_extension: 'C', source_file_id: 4n, file_size_bytes: null },
    { file_extension: 'D', source_file_id: null, file_size_bytes: null },
  ];
  files.forEach((file, index) => encoder.append({ ...photo, ...file, id: index + 1 }));
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    for (const metric of ['total_file_size_mb', 'median_file_size_mb'] as const) {
      const config = { ...storage, metric, topMode: 'all' } as const;
      const single = await engine.queryExplorer(config, filters);
      const breakdown = await engine.queryExplorer({ ...config, breakdownDim: 'year' }, filters);
      expect(single).toEqual(breakdown.map(row => ({ ...row, series_val: 'Total' })));
      const total = metric === 'total_file_size_mb';
      expect(single).toMatchObject([
        { x_val: 'A', metric_val: total ? 60.02 : 30.01, row_count: total ? 4 : 3, eligible_count: total ? 3 : 2 },
        { x_val: 'B', metric_val: 60, row_count: 1, eligible_count: 1 },
        { x_val: 'C', metric_val: null, row_count: 1, eligible_count: 0 },
        { x_val: 'D', metric_val: null, row_count: total ? 1 : 0, eligible_count: 0 },
      ]);
      expect(await engine.queryExplorerPage(config, filters, 0)).toEqual({ rows: single, totalRows: 4 });
      expect(explorerCsv(config, single, 'photos')).toContain(total ? '"A","Total",60.02,4' : '"A","Total",30.01,3');
      const top = { ...config, chartType: 'hbar', topMode: 'count', topN: 1, sortOrder: 'metric_desc' } as const;
      expect(await engine.queryExplorer(top, filters)).toEqual([single[total ? 0 : 1]]);
    }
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
    const legacySelection = parseUrlState('#/travel?offgps=0').state.filters;
    expect(legacySelection.includeOfflineGps).toBe(false);
    expect(await engine.queryFilterCount(legacySelection)).toBe(4);
    expect((await engine.queryFilterOptions(legacySelection)).gpsCounts.offlineGps).toBe(0);
    expect(await engine.queryLocationStats(legacySelection)).toMatchObject({ total: 4, offlineGpsFilled: 0 });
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
