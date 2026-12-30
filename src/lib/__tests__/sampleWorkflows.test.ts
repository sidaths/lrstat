import { readFile } from 'node:fs/promises';
import { tableFromIPC } from 'apache-arrow';
import { readMetadata, readParquet } from 'parquet-wasm/node';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { topDevelopToolUse } from '../developActivity';
import type { DuckDbEngine } from '../duckdbEngine';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openSnapshot } from './analyticsHarness';

const filters = createDefaultFilters();
const config = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'year', breakdownDim: 'none',
  topMode: 'all', sortOrder: 'dim_asc',
} as const satisfies ExplorerChartConfig;

describe('bundled sample workflows', () => {
  let engine: DuckDbEngine;
  beforeAll(async () => {
    const snapshot = await openSnapshot();
    engine = snapshot.engine;
    return snapshot.close;
  });

  it('lets Canon lead on export events and Sony lead on the share of photos with a last export', async () => {
    const cameras = ['Canon EOS 5D Mark IV', 'Sony α7R III'];
    const view = { ...config, chartType: 'hbar', xDim: 'camera' } as const;
    const [events, rates] = await Promise.all([
      engine.queryExplorer({ ...view, metric: 'export_events' }, { ...filters, cameras }),
      engine.queryExplorer({ ...view, metric: 'recorded_export_rate' }, { ...filters, cameras }),
    ]);
    expect(events).toMatchObject([
      { x_val: cameras[0], metric_val: 377 },
      { x_val: cameras[1], metric_val: 302 },
    ]);
    expect(rates).toMatchObject([
      { x_val: cameras[0], metric_val: 35.72, eligible_count: 244, row_count: 683 },
      { x_val: cameras[1], metric_val: 39.30, eligible_count: 237, row_count: 603 },
    ]);
  });

  it('compares fast delivery, a multi-week series and a later print project by shoot', async () => {
    const shootNames = ['2019. Vík Coastal Prints', '2023. Tokyo Street Series', '2024. London Event Delivery'];
    const view = { ...config, chartType: 'table', xDim: 'shoot_name' } as const;
    const [delays, durations] = await Promise.all([
      engine.queryExplorer({ ...view, metric: 'median_first_export_days' }, { ...filters, shootNames }),
      engine.queryExplorer({ ...view, metric: 'total_edit_seconds' }, { ...filters, shootNames }),
    ]);
    expect(delays).toMatchObject([
      { x_val: shootNames[0], metric_val: 2336.5, eligible_count: 16, row_count: 19 },
      { x_val: shootNames[1], metric_val: 19, eligible_count: 15, row_count: 23 },
      { x_val: shootNames[2], metric_val: 0, eligible_count: 13, row_count: 23 },
    ]);
    expect(durations.map(({ x_val, eligible_count }) => [x_val, eligible_count])).toEqual([
      [shootNames[0], 14],
      [shootNames[1], 16],
      [shootNames[2], 15],
    ]);
  });

  it('provides saved retouching and enhancement edits for the Develop filters', async () => {
    expect(await engine.queryDevelopStats(filters)).toMatchObject({
      clone: 62, contentAwareRemove: 91, superRes: 32, rawDetails: 52,
    });
    for (const [feature, count] of [
      ['clone', 62], ['content_aware_remove', 91], ['super_res', 32], ['raw_details', 52],
    ] as const) {
      expect(await engine.queryFilterCount({ ...filters, editFeatures: [feature] })).toBe(count);
    }
    expect(await engine.queryFilterCount({
      ...filters, editFeatures: ['super_res', 'raw_details'], developKpis: ['ai_denoise'],
    })).toBe(0);
  });

  it('finds old photos in a later activity range and keeps batches separately selectable', async () => {
    const oldPhotos = { ...filters, yearFrom: 2019, yearTo: 2021 };
    const activityRange = { from: '2025-11-01', to: '2025-11-30' };
    const results = await Promise.all([
      engine.queryExplorer({ ...config, metric: 'develop_actions', activityRange }, oldPhotos),
      engine.queryExplorer({ ...config, metric: 'export_events', activityRange }, oldPhotos),
      engine.queryDevelopActivity(oldPhotos),
      engine.queryDevelopToolUse(filters, 'year', true),
    ]);
    const [edits, exports, history, toolUse] = results;
    expect(edits).toMatchObject([{ x_val: '2025', metric_val: 541 }]);
    expect(exports).toMatchObject([{ x_val: '2025', metric_val: 38 }]);
    expect(history?.years.map(row => row.year)).toEqual([2019, 2020, 2021]);
    expect(history?.editYears?.find(row => row.year === 2025)?.measured).toBeGreaterThan(20);
    expect(topDevelopToolUse(toolUse!, false).findIndex(row => row.key === 'sharpening')).toBe(5);
    expect(topDevelopToolUse(toolUse!, true).findIndex(row => row.key === 'sharpening')).toBe(1);
    expect(toolUse?.totals.find(row => row.tool === 'sharpening')).toMatchObject({
      outsideBatches: 766, includingBatches: 1329,
    });
  });
});

it('keeps sample copies attached to the same capture and places the scan after its activity', async () => {
  const bytes = await readFile('public/sample.lrstat');
  const metadata = readMetadata(bytes).fileMetadata().keyValueMetadata();
  const scan = Date.parse(JSON.parse(metadata.get('lrstat_meta')).ingestedAt);
  const data = tableFromIPC(readParquet(bytes).intoIPCStream());
  const originals = new Map<bigint, number>();
  const sharedColumns = [
    'capture_time', 'camera_raw', 'lens_raw', 'iso', 'shutter_seconds', 'aperture',
    'lat', 'lon', 'city', 'shoot_name', 'file_size_bytes', 'xmp_exposure_bias_ev',
  ].map(name => data.getChild(name)!);
  let copies = 0;
  for (const [index, row] of Array.from(data).entries()) {
    const captured = Date.parse(`${row!.capture_time}Z`);
    expect(captured).toBeLessThan(scan);
    if (row!.last_export_time) {
      const last = Date.parse(row!.last_export_time);
      expect(last).toBeGreaterThanOrEqual(captured);
      expect(last).toBeLessThan(scan);
    }
    const activityHour = Array.from(row!.activity_hours ?? [], (hour: { epoch_hour: number }) => hour.epoch_hour);
    expect(activityHour.every(hour => hour >= Math.floor(captured / 3_600_000) && hour * 3_600_000 < scan)).toBe(true);
    if (!row!.is_virtual_copy) {
      originals.set(row!.source_file_id, index);
      continue;
    }
    const source = originals.get(row!.source_file_id);
    expect(source).toBeDefined();
    expect(sharedColumns.map(column => column.get(index))).toEqual(sharedColumns.map(column => column.get(source!)));
    copies++;
  }
  expect(copies).toBe(53);
});
