import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { LensDecision } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import type { DuckDbEngine } from '../duckdbEngine';
import { loadLensDb } from '../lensReferenceDb';
import { LENS_SPEED_ORDER, formatLensSpecSummary } from '../lensSpecsParser';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const cameraRaw = 'EOS 5D Mark IV';
const rawZoom = 'Canon EF 100-400mm f/4.5-5.6L IS II USM';
const manual = 'Manual lens';
const adapter = 'Canon EF 70-200mm f/2.8L IS II USM + EF 2x extender III';

function fixture(entries: readonly (readonly [string, string, string, number])[]) {
  const encoder = createPhotoArrowAccumulator();
  const photo = createAnalyticsCatalog()[0];
  entries.forEach(([lens_raw, camera_sn, capture_time, focal_length], i) => encoder.append({
    ...photo, id: i + 1, camera_raw: cameraRaw, lens_raw, camera_sn, capture_time, focal_length,
  }));
  return encoder.finish();
}

function readOptics(engine: DuckDbEngine) {
  return engine['runRows'](`
    SELECT lens, lens_type, lens_focal_min, lens_focal_max, lens_max_aperture_wide,
      lens_projection, lens_traits::VARCHAR AS traits, lens_spec_source
    FROM photos_clean ORDER BY id
  `);
}

it('materializes decisions and observations independently on each body and date scope', async () => {
  const ipc = fixture([
    [manual, 'A', '2022-01-01', 24],
    [manual, 'A', '2022-12-31', 35],
    [manual, 'A', '2023-01-01', 50],
    [manual, 'B', '2022-03-02', 85],
    [manual, 'C', '2022-03-02', 105],
    [rawZoom, 'A', '2022-01-01', 50],
    [rawZoom, 'B', '2022-01-01', 50],
  ]);
  const rules = createDefaultCleanupRules();
  const draft = { cameraRaw, enabled: true, lensRaw: manual };
  const decisions: LensDecision[] = [
    { ...draft, id: 'early', model: 'Early lens', body: 'A', to: '2022-12-31' },
    { ...draft, id: 'late', model: 'Late lens', body: 'A', from: '2023-01-01' },
    { ...draft, id: 'second-body', model: 'Other lens', body: 'B' },
    { ...draft, id: 'custom', lensRaw: rawZoom, model: 'Custom 50mm f/1.4', body: 'A' },
    { ...draft, id: 'reference', lensRaw: rawZoom, model: 'Canon EF 50mm f/1.8 STM', body: 'B' },
  ];
  const check = async (engine: DuckDbEngine) => {
    await engine.applyCleanupRules(rules, decisions);
    const rows = await readOptics(engine);
    const unknown = { lens_type: 'Unknown', lens_focal_min: null, lens_focal_max: null };
    const scopedZoom = { lens: 'Early lens', lens_type: 'Zoom', lens_focal_min: 24, lens_focal_max: 35 };
    expect(rows).toMatchObject([
      scopedZoom,
      scopedZoom,
      { ...unknown, lens: 'Late lens' },
      { ...unknown, lens: 'Other lens' },
      { ...unknown, lens: manual },
      { lens: 'Custom 50mm f/1.4', lens_type: 'Prime', lens_focal_min: 50, lens_max_aperture_wide: 1.4, traits: '[]' },
      { lens: 'Canon EF 50mm f/1.8 STM', lens_type: 'Prime', lens_focal_min: 50, lens_max_aperture_wide: 1.8, traits: '[]' },
    ]);
    return rows;
  };

  const catalog = await openAnalyticsCatalog(ipc);
  try {
    const initial = await readOptics(catalog.engine);
    const applied = await check(catalog.engine);
    await catalog.engine.applyCleanupRules(rules);
    expect(await readOptics(catalog.engine)).toEqual(initial);
    await catalog.engine.loadFromArrowIPC(ipc, rules);
    expect(await check(catalog.engine)).toEqual(applied);
  } finally {
    catalog.close();
  }
});

it('publishes one reference revision for badges, photo filters and chart queries after a retry', async () => {
  const ipc = fixture([
    [adapter, 'A', '2022-01-01', 300],
    ['OLYMPUS M.12-200mm F3.5-6.3', 'B', '2022-01-02', 12],
  ]);
  const data = JSON.parse(readFileSync('public/lensfun.json', 'utf8'));
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({ ok: false, status: 503 })
    .mockResolvedValueOnce({ ok: true, json: async () => data });
  vi.stubGlobal('fetch', fetchMock);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const { engine, close } = await openAnalyticsCatalog(ipc, loadLensDb);
    try {
      expect(engine.lensReference).toBeNull();
      const [fallback, olympus] = await readOptics(engine);
      expect(fallback).toMatchObject({ lens_type: 'Unknown', lens_max_aperture_wide: null });
      expect(olympus).toMatchObject({ lens_type: 'Zoom', lens_focal_min: 12, lens_focal_max: 200 });
      await engine.applyCleanupRules(createDefaultCleanupRules());
      const found = engine.lensReference?.find(row => row.model === adapter);
      expect(found).toBeDefined();
      expect(formatLensSpecSummary(found!)).toBe('Zoom · f/5.6 · Stabilized · Teleconverter');
      const [resolved, cachedOlympus] = await readOptics(engine);
      expect(resolved).toMatchObject({ lens_type: 'Zoom', lens_focal_min: 140, lens_focal_max: 400, lens_max_aperture_wide: 5.6 });
      expect(cachedOlympus).toMatchObject({ lens_type: 'Zoom', lens_focal_min: 12, lens_focal_max: 200 });

      const defaults = createDefaultFilters();
      const standard = LENS_SPEED_ORDER[2];
      expect(await engine.queryFilterCount({ ...defaults, lensSpeedClasses: [standard] })).toBe(1);
      const chart = await engine.queryExplorer({
        chartType: 'bar', xDim: 'lens_speed_class', yDim: 'month', breakdownDim: 'none',
        metric: 'count', topN: 10, sortOrder: 'dim_asc', hideUnknown: true,
      }, defaults);
      expect(chart.find(row => row.x_val === standard)).toMatchObject({ row_count: 1 });
      const reference = engine.lensReference;
      await engine.loadFromArrowIPC(ipc, createDefaultCleanupRules());
      expect(engine.lensReference).toBe(reference);
      expect(await readOptics(engine)).toEqual([resolved, cachedOlympus]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      close();
    }
  } finally {
    warn.mockRestore();
    vi.unstubAllGlobals();
  }
});
