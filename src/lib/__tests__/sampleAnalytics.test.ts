import { beforeAll, describe, expect, it } from 'vitest';
import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';
import { selectChartView } from '../chartViews';
import { topDevelopToolUse } from '../developActivity';
import { buildSeriesOption } from '../chartOptions';
import { ISO_BUCKET_ORDER } from '../exifFormat';
import type { DevelopStats, DuckDbEngine, ExplorerRow, FilterOptions } from '../duckdbEngine';
import { PARAMETER_AVERAGES_CONFIG } from '../parameterAverages';
import { SAVED_MASK_TYPES } from '../savedMaskTypes';
import {
  SAMPLE_BATCH_ROWS,
  SAMPLE_CAMERA_EXPORT_RATE_ROWS,
  SAMPLE_CAMERA_EXPORT_ROWS,
  SAMPLE_CAPTURE_YEAR_ROWS,
  SAMPLE_COUNTRY_ROWS,
  SAMPLE_DENOISE_ROWS,
  SAMPLE_DEVELOP_TIMELINE,
  SAMPLE_EDIT_YEAR_ROWS,
  SAMPLE_EXPORT_YEAR_ROWS,
  SAMPLE_FIRST_EXPORT_ROWS,
  SAMPLE_FOCAL_BY_CAMERA_ROWS,
  SAMPLE_GPS_POINTS,
  SAMPLE_HOUR_ROWS,
  SAMPLE_ISO_BY_HOUR_CELLS,
  SAMPLE_KEYWORD_PICK_ROWS,
  SAMPLE_LENS_USE_ROWS,
  SAMPLE_OVERVIEW_CAMERA_ROWS,
  SAMPLE_PICK_ROWS,
} from '../sampleShowcaseData';
import { SHOWCASE_CLUSTERS, SHOWCASE_DEVELOP, SHOWCASE_QUERIES, showcaseExplorerConfig } from '../showcaseQueries';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openSnapshot } from './analyticsHarness';

const CANON = 'Canon EOS 5D Mark IV';
const SONY = 'Sony α7R III';

function countRows(rows: readonly { row_count: number }[]) {
  return rows.reduce((sum, row) => sum + row.row_count, 0);
}

describe('bundled sample snapshot', () => {
  let engine: DuckDbEngine;
  let columns: Awaited<ReturnType<typeof openSnapshot>>['columns'];
  let countMatching: Awaited<ReturnType<typeof openSnapshot>>['countMatching'];
  const defaults = createDefaultFilters();
  // The fixture never changes the snapshot. Only read a shared result when a selected case needs it.
  let focalComparison: ExplorerRow[] | undefined;
  let defaultStats: DevelopStats | undefined;
  let defaultOptions: FilterOptions | undefined;
  const readDefaultOptions = async () => defaultOptions ??= await engine.queryFilterOptions(defaults);

  const allEntries = {
    ...defaults, media: 'all' as const, excludeVirtualCopies: false, excludeInvalidDates: false,
  };

  it.each(['photos', 'videos', 'all'] as const)('matches Overview parameter averages for %s', async media => {
    const filters = { ...allEntries, media };
    const overview = await engine.queryParameterAverages(filters);
    const table = await engine.queryExplorer(PARAMETER_AVERAGES_CONFIG, filters);
    expect(table).toEqual(overview.map(row => ({
      x_val: String(row.year), series_val: 'Total', row_count: row.photos, metric_val: row.photos,
      focal35Native: row.focal35Native, focal35Database: row.focal35Database, focal35Override: row.focal35Override,
      tableValues: {
        count: row.photos, avg_aperture: row.avg_aperture, avg_iso: row.avg_iso,
        avg_focal_length_35mm: row.avg_focal_length_35mm,
        focal_length_35mm_sources: row.focal35Native + row.focal35Database + row.focal35Override,
      },
    })));
  });

  beforeAll(async () => {
    const catalog = await openSnapshot();
    engine = catalog.engine;
    columns = catalog.columns;
    countMatching = catalog.countMatching;
    return catalog.close;
  });

  it('recognizes the Fujinon lens maker without renaming the recorded model', async () => {
    const fujinon = { ...defaults, lenses: ['Fujinon 23mm f/2'] };
    expect(await engine.queryFilterCount(fujinon)).toBe(582);
    expect(await engine.queryExplorer({
      chartType: 'bar', xDim: 'lens_brand', yDim: 'month', breakdownDim: 'none',
      metric: 'count', topN: 10, sortOrder: 'dim_asc', hideUnknown: false,
    }, fujinon)).toMatchObject([{ x_val: 'Fujifilm', row_count: 582 }]);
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
      camerasCount: 7, lensesCount: 19, cameraBrandsCount: 7, lensBrandsCount: 9,
      countriesCount: 22, citiesCount: 26, shootingDays: 1913, datedCount: 3415,
      isoCount: 3415, editedCount: 1938, editedPct: 56.7, firstCaptureDate: '2019-01-01', lastCaptureDate: '2026-12-27',
      clockCount: 3415, gpsCount: 3008, exposureBiasCount: 2887, stillCount: 3415, timedEditCount: 1821,
      cameraModelCount: 3415, lensLabelCount: 3415, focalLengthCount: 3415, focalLength35mmCount: 3415,
      apertureCount: 3415, shutterCount: 3415,
    });
  });

  it('returns the top ten lens pick rates in Explorer', async () => {
    const rows = await engine.queryExplorer({
      chartType: 'hbar', xDim: 'lens', yDim: 'month', breakdownDim: 'none',
      metric: 'pick_rate', topN: 10, sortOrder: 'metric_desc', hideUnknown: true,
    }, defaults);
    expect(rows.map(r => [r.x_val, r.metric_val, r.row_count])).toEqual([
      ['Sigma 85mm F1.4 DG HSM Art', 42.17, 83],
      ['FE 35mm F1.4 ZA', 36.59, 123],
      ['FE 70-200mm F2.8 GM OSS', 35.87, 92],
      ['SUMMILUX 1:1.7/28 ASPH.', 33.43, 329],
      ['EF 50mm f/1.2L USM', 33.15, 178],
      ['Nikkor Z 85mm f/1.8 S', 31.53, 111],
      ['EF 16-35mm f/2.8L III USM', 30.43, 92],
      ['Sigma 35mm F1.4 DG HSM Art', 28.09, 89],
      ['EF 70-200mm f/2.8L IS II USM', 24.81, 129],
      ['Fujinon 23mm f/2', 24.74, 582],
    ]);
  });

  it('separates GPS coverage from the source of location names', async () => {
    expect(await engine.queryLocationStats(allEntries)).toMatchObject({
      total: 3600, withGps: 3175, withoutGps: 425,
      lightroomLocations: 2644, offlineGpsFilled: 531, noLocationName: 425,
    });
  });

  it('offers alternative cities and intersects city names with country and GPS filters', async () => {
    const cities = ['Tokyo', 'Paris'];
    const selected = { ...defaults, cities };
    expect(await engine.queryFilterCount(selected))
      .toBe(countMatching(defaults, "city IN ('Tokyo', 'Paris')"));

    const scoped = { ...selected, countries: ['Japan'], gps: 'with_gps' as const };
    const count = await engine.queryFilterCount(scoped);
    expect(count).toBeGreaterThan(0);
    expect(count).toBe(countMatching(defaults, "city = 'Tokyo' AND country = 'Japan' AND has_gps"));
    const facets = await engine.queryCityOptions(scoped);
    expect(facets).toContainEqual({ value: 'Tokyo', count });
    expect(facets).toContainEqual({ value: 'Paris', count: 0 });
    expect(facets.every(facet => facet.value && facet.value !== 'Unknown')).toBe(true);
    expect(await engine.queryFilterCount({ ...defaults, citiesMatchNone: true })).toBe(0);
  });

  it('accounts for every default photo in the shutter and ISO heatmap', async () => {
    const cells = await engine.queryHeatmap('shutter_bucket', 'iso_bucket', 'count', defaults);
    expect(cells).toHaveLength(45);
    expect(cells.every(cell => cell.metric_val === cell.row_count)).toBe(true);
    expect(countRows(cells)).toBe(3415);
    // Keep the previous preview's exposure regression outside the browser bundle.
    const counts = Object.fromEntries([...new Set(cells.map(c => c.x_val))].map(shutter => [
      shutter, ISO_BUCKET_ORDER.filter(iso => iso !== 'Unknown').map(iso =>
        cells.find(c => c.x_val === shutter && c.y_val === iso)?.row_count ?? 0),
    ]));
    expect(counts).toEqual({
      '>1/125–1/30s': [50, 82, 139, 75, 95, 86, 32, 17],
      '<=1/2000s': [107, 123, 34, 0, 0, 0, 0, 0],
      '>1/500–1/125s': [186, 246, 207, 97, 137, 119, 34, 21],
      '>1–10s': [0, 0, 23, 19, 28, 39, 43, 17],
      '>1/30–1/4s': [25, 53, 87, 47, 77, 70, 38, 33],
      '>1/2000–1/500s': [248, 257, 162, 81, 37, 54, 0, 0],
      '>1/4–1s': [0, 0, 11, 8, 18, 17, 25, 11],
    });
  });

  it('narrows to each Develop KPI count while retaining the applied edit population', async () => {
    const base: GlobalFilters = { ...defaults, editFeatures: ['cropped', 'masks', 'ai_denoise', 'hdr_merge', 'pano'] };
    const stats = await engine.queryDevelopStats(base);
    const counts = {
      adjusted: stats.adjusted, cropped: stats.cropped, masks: stats.masks, ai_masks: stats.aiMasks,
      generative_remove: stats.generativeRemove, merged: stats.merged, ai_denoise: stats.aiDenoise,
      hdr_edit: stats.hdrEdit, external_edit: stats.externalEdit,
    } as const;
    expect(counts.merged).toBe(stats.hdrMerge + stats.pano - stats.hdrPano);
    expect(counts.masks).toBeGreaterThan(0);
    expect(counts.ai_denoise).toBeGreaterThan(0);
    for (const key of Object.keys(counts) as (keyof typeof counts)[]) {
      expect(await engine.queryFilterCount({ ...base, developKpis: [key] })).toBe(counts[key]);
    }
    expect(await engine.queryFilterCount({ ...base, developKpis: ['masks', 'ai_denoise'] }))
      .toBe(countMatching(base, 'has_masks AND is_ai_denoise'));
    expect(await engine.queryFilterCount({ ...defaults, media: 'videos', developKpis: ['ai_denoise'] })).toBe(0);
  });

  it('accounts for every default photo in the 96 populated months', async () => {
    const cells = await engine.queryHeatmap('year', 'month', 'count', defaults);
    expect(cells).toHaveLength(96);
    expect(cells.every(cell => cell.metric_val === cell.row_count)).toBe(true);
    expect(cells.reduce((sum, cell) => sum + cell.row_count, 0)).toBe(3415);
  });

  it('matches the welcome hourly chart, its two peaks and its exact median', async () => {
    const { config, filters } = SHOWCASE_QUERIES.hour;
    const rows = await engine.queryExplorer(config, filters);
    expect(rows).toEqual(SAMPLE_HOUR_ROWS);
    expect(countRows(rows)).toBe(3415);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ x_val: '07:00', metric_val: 265 }),
      expect.objectContaining({ x_val: '18:00', metric_val: 396 }),
    ]));
    expect(Math.max(...rows.map(row => row.row_count))).toBe(396);
    expect(new Set(rows.map(row => row.x_median))).toEqual(new Set([57982]));
  });

  it('matches the welcome ISO heatmap and the jump from 18:00 to 19:00 in all eight years', async () => {
    const { config, filters } = SHOWCASE_QUERIES.isoByHour;
    const cells = await engine.queryHeatmap(
      config.xDim, config.yDim, config.metric, filters, config.hideUnknown,
    );
    expect(cells).toEqual(SAMPLE_ISO_BY_HOUR_CELLS);
    expect(cells).toHaveLength(152);
    expect(countRows(cells)).toBe(3415);
    const at18 = cells.filter(cell => cell.x_val === '18:00');
    const at19 = cells.filter(cell => cell.x_val === '19:00');
    expect(at18).toHaveLength(8);
    expect(new Set(at18.map(cell => cell.y_val)).size).toBe(8);
    expect(new Set(at19.map(cell => cell.y_val))).toEqual(new Set(at18.map(cell => cell.y_val)));
    expect(at18.every(cell => cell.metric_val === 400)).toBe(true);
    expect(at19.map(cell => cell.metric_val).sort()).toEqual([
      1600, 1600, 1600, 3200, 3200, 3200, 3200, 3200,
    ]);
  });

  it('matches the welcome map and counts photos in all named countries', async () => {
    const { config, filters } = SHOWCASE_QUERIES.countries;
    const rows = await engine.queryExplorer(config, filters);
    expect(rows).toEqual(SAMPLE_COUNTRY_ROWS);
    expect(rows).toHaveLength(22);
    expect(countRows(rows)).toBe(3008);
    expect(rows.slice(0, 2)).toMatchObject([
      { x_val: 'United Kingdom', row_count: 496 },
      { x_val: 'Japan', row_count: 418 },
    ]);
  });

  it('includes every geotagged photo in the worldwide cluster preview', async () => {
    const { filters, gridStepDeg } = SHOWCASE_CLUSTERS;
    const result = await engine.queryGpsPoints(filters, { gridStepDeg });
    expect(result).toMatchObject({ totalPhotosInView: 3008, gridStepDeg: 1.5, truncated: false });
    expect(SAMPLE_GPS_POINTS.reduce((n, p) => n + p.cnt, 0)).toBe(result.totalPhotosInView);
    expect(result.points).toHaveLength(SAMPLE_GPS_POINTS.length);
    expect(result.points).toEqual(expect.arrayContaining(SAMPLE_GPS_POINTS.map(point => ({
      ...point, lat: expect.closeTo(point.lat, 4), lon: expect.closeTo(point.lon, 4),
    }))));
    const uk = result.points.filter(p => p.country === 'United Kingdom');
    expect(uk).toMatchObject([
      { city: 'London', country: 'United Kingdom', cnt: 368 },
      { city: 'Edinburgh', country: 'United Kingdom', cnt: 128 },
    ]);
    const country = SAMPLE_COUNTRY_ROWS.find(row => row.x_val === 'United Kingdom');
    expect(uk[0].cnt + uk[1].cnt).toBe(country?.row_count);
  });

  it('matches the country coverage before adding offline GPS labels', async () => {
    const { config: worldConfig, filters: worldFilters } = SHOWCASE_QUERIES.countries;
    const withoutOffline = await engine.queryExplorer(worldConfig, { ...worldFilters, includeOfflineGps: false });
    expect(withoutOffline).toHaveLength(18);
    expect(countRows(withoutOffline)).toBe(2509);
  });

  it('matches the welcome lens pick rates and their numerators in the 50 mm comparison', async () => {
    const { config, filters } = SHOWCASE_QUERIES.picks;
    const rows = await engine.queryExplorer(config, filters);
    expect(rows).toEqual(SAMPLE_PICK_ROWS);
    expect(rows).toMatchObject([
      { x_val: 'EF 50mm f/1.2L USM', metric_val: 33.15, row_count: 178 },
      { x_val: 'EF 24-70mm f/2.8L II USM', metric_val: 7.27, row_count: 55 },
    ]);
    // The filter is a 50–69 mm range. The caption promises exactly 50 mm.
    expect(countMatching(filters, 'focal_length = 50 AND focal_length_35mm = 50')).toBe(countRows(rows));
    const picked = await engine.queryExplorer({ ...config, metric: 'count' }, { ...filters, pick: 'picked' });
    expect(Object.fromEntries(picked.map(row => [row.x_val, row.row_count]))).toEqual({
      'EF 50mm f/1.2L USM': 59,
      'EF 24-70mm f/2.8L II USM': 4,
    });
  });

  it('matches the welcome Denoise chart and includes all edits in each ISO denominator', async () => {
    const { config, filters } = SHOWCASE_QUERIES.denoise;
    const rows = await engine.queryExplorer(config, filters);
    expect(rows).toEqual(SAMPLE_DENOISE_ROWS);
    // The 1000–1600 bucket is included in the high-ISO share.
    const highIso = rows.filter(row => Number.parseInt(row.x_val, 10) >= 1000);
    const denoised = rows.filter(row => row.series_val === 'AI Denoise');
    expect(countRows(rows)).toBe(1182);
    expect(countRows(highIso)).toBe(352);
    expect(countRows(denoised)).toBe(173);
    expect(denoised.every(row => highIso.includes(row))).toBe(true);
    expect(countMatching(filters, "iso_bucket = '1000–1600' AND iso IS DISTINCT FROM 1600")).toBe(0);
    expect(countMatching(filters, 'iso >= 1600')).toBe(352);
    expect(countMatching(filters, 'iso >= 1600 AND is_ai_denoise')).toBe(173);
  });

  it('keeps the Overview camera shares based on all seven cameras', async () => {
    const { config, filters } = SHOWCASE_QUERIES.yearCamera;
    const rows = await engine.queryExplorer(config, filters);
    expect(rows).toEqual(SAMPLE_OVERVIEW_CAMERA_ROWS);
    expect(countRows(rows)).toBe(3415);
    expect(new Set(rows.map(row => row.series_val)).size).toBe(7);
    for (const [year, camera, share] of [['2019', CANON, 55], ['2024', SONY, 21]] as const) {
      const inYear = rows.filter(row => row.x_val === year);
      const [leader] = inYear.sort((a, b) => b.row_count - a.row_count);
      expect(leader.series_val).toBe(camera);
      expect(Math.round(100 * leader.row_count / countRows(inYear))).toBe(share);
    }
  });

  it('checks the first capture year represented for each featured edit', async () => {
    const timeline = await engine.queryDevelopTimeline(SHOWCASE_DEVELOP.filters);
    expect(timeline).toEqual(SAMPLE_DEVELOP_TIMELINE);
    expect(timeline.find(row => row.aiMasks)?.year).toBe(2022);
    expect(timeline.find(row => row.aiDenoise)?.year).toBe(2023);
    expect(timeline.find(row => row.generativeRemove)?.year).toBe(2024);
  });

  it('matches the camera export comparison for both measures', async () => {
    const { filters } = SHOWCASE_QUERIES.exports;
    const events = await engine.queryExplorer(showcaseExplorerConfig('exports'), filters);
    const rates = await engine.queryExplorer(showcaseExplorerConfig('exports', 'rate'), filters);
    expect(events).toEqual(SAMPLE_CAMERA_EXPORT_ROWS);
    expect(rates).toEqual(SAMPLE_CAMERA_EXPORT_RATE_ROWS);
    expect(events).toMatchObject([
      { x_val: CANON, metric_val: 377 }, { x_val: SONY, metric_val: 302 },
    ]);
    expect(rates).toMatchObject([
      { x_val: SONY, metric_val: 39.3, row_count: 603, eligible_count: 237 },
      { x_val: CANON, metric_val: 35.72, row_count: 683, eligible_count: 244 },
    ]);
  });

  it('matches the selected keywords and labelled lenses', async () => {
    const keywords = await engine.queryExplorer(SHOWCASE_QUERIES.keywords.config, SHOWCASE_QUERIES.keywords.filters);
    const lenses = await engine.queryExplorer(SHOWCASE_QUERIES.lenses.config, SHOWCASE_QUERIES.lenses.filters);
    expect(keywords).toEqual(SAMPLE_KEYWORD_PICK_ROWS);
    expect(lenses).toEqual(SAMPLE_LENS_USE_ROWS);
    expect(keywords.slice(0, 3)).toMatchObject([
      { x_val: 'golden hour', metric_val: 88 },
      { x_val: 'architecture', metric_val: 83 },
      { x_val: 'mountains', metric_val: 83 },
    ]);
    expect(lenses).toEqual(expect.arrayContaining([
      expect.objectContaining({ x_val: 'Fujinon 23mm f/2', metric_val: 512, metric_y_val: 24.74 }),
      expect.objectContaining({ x_val: 'Sigma 85mm F1.4 DG HSM Art', metric_val: 82, metric_y_val: 42.17 }),
    ]));
  });

  it('matches the different peak years for photos and UTC Develop actions', async () => {
    const { config, filters } = SHOWCASE_QUERIES.edits;
    const actions = await engine.queryExplorer(config, filters);
    const captures = await engine.queryExplorer(showcaseExplorerConfig('edits', 'photos'), filters);
    const exports = await engine.queryExplorer(showcaseExplorerConfig('edits', 'exports'), filters);
    expect(actions).toEqual(SAMPLE_EDIT_YEAR_ROWS);
    expect(captures).toEqual(SAMPLE_CAPTURE_YEAR_ROWS);
    expect(exports).toEqual(SAMPLE_EXPORT_YEAR_ROWS);
    const peak = (rows: ExplorerRow[]) => rows.reduce((best, row) => row.row_count > best.row_count ? row : best);
    expect(peak(actions)).toMatchObject({ x_val: '2025', metric_val: 3209 });
    expect(peak(captures)).toMatchObject({ x_val: '2024', metric_val: 589 });
    expect(peak(exports)).toMatchObject({ x_val: '2024', metric_val: 288 });
  });

  it('matches the annual first-export medians and eligible population', async () => {
    const { config, filters } = SHOWCASE_QUERIES.first;
    const rows = await engine.queryExplorer(config, filters);
    expect(rows).toEqual(SAMPLE_FIRST_EXPORT_ROWS);
    expect(rows.find(row => row.x_val === '2023')?.metric_val).toBe(3);
    expect(rows.find(row => row.x_val === '2024')?.metric_val).toBe(2);
    expect(rows.reduce((sum, row) => sum + (row.eligible_count ?? 0), 0)).toBe(1063);
    const shoots = await engine.queryExplorer(selectChartView(config, 1), filters);
    expect(shoots.slice(0, 3)).toEqual(expect.arrayContaining([
      expect.objectContaining({ x_val: '2024. London Event Delivery', row_count: 23, eligible_count: 13, metric_val: 0 }),
      expect.objectContaining({ x_val: '2023. Tokyo Street Series', row_count: 23, eligible_count: 15, metric_val: 19 }),
      expect.objectContaining({ x_val: '2019. Vík Coastal Prints', row_count: 19, eligible_count: 16, metric_val: 2336.5 }),
    ]));
    expect(shoots.some(row => row.metric_val === null && row.eligible_count === 0)).toBe(true);
  });

  it('uses the same Sharpening counts and coverage as the live tool-use table', async () => {
    const { config, filters } = SHOWCASE_QUERIES.batch;
    const table = await engine.queryDevelopToolUse(filters, config.xDim, config.hideUnknown);
    expect(table).not.toBeNull();
    if (!table) return;
    const withBatches = topDevelopToolUse(table, true).find(tool => tool.key === 'sharpening');
    expect(withBatches).toBeDefined();
    const individual = topDevelopToolUse(table, false).find(tool => tool.key === 'sharpening');
    expect(individual).toBeDefined();
    expect(SAMPLE_BATCH_ROWS).toEqual(table.groups.map(({ group, matching, covered }, i) => ({
      year: group, matching, covered,
      outsideBatches: individual?.counts[i] ?? 0,
      includingBatches: withBatches?.counts[i] ?? 0,
    })));
    expect(SAMPLE_BATCH_ROWS.reduce((sum, row) => sum + row.outsideBatches, 0)).toBe(766);
    expect(SAMPLE_BATCH_ROWS.reduce((sum, row) => sum + row.includingBatches, 0)).toBe(1329);
  });

  it.each([
    [CANON, 50, 180, 683],
    [SONY, 35, 223, 603],
  ] as const)('matches the welcome focal chart, median and long shots for %s', async (camera, median, long, total) => {
    const { config, filters } = SHOWCASE_QUERIES.focal;
    const rows = focalComparison ??= await engine.queryExplorer(config, filters);
    expect(rows).toEqual(SAMPLE_FOCAL_BY_CAMERA_ROWS);
    const cameraRows = rows.filter(row => row.series_val === camera);
    expect(countRows(cameraRows)).toBe(total);
    expect(new Set(cameraRows.map(row => row.x_median))).toEqual(new Set([median]));
    expect(countRows(cameraRows.filter(row => Number.parseInt(row.x_val, 10) >= 70))).toBe(long);
  });

  it('uses a shared focal scale for six sample camera medians', async () => {
    // Bucket edges are half a millimetre below the rounded limits.
    // The iPhone's two middle shots are in different buckets (26 and 52).
    const medians = [
      [SONY, 35, 2.5 + 0.5 / 15],
      ['Nikon Z 7', 35, 2.5 + 0.5 / 15],
      ['Fujifilm X100F', 35.1, 2.5 + 0.6 / 15],
      ['iPhone XS', 39, 2.5 + 4.5 / 15],
      [CANON, 50, 3.5 + 0.5 / 20],
      ['Hasselblad DJI Mavic 2 Pro', 28, 1.5 + 3.5 / 10],
    ] as const;
    const { config } = SHOWCASE_QUERIES.focal;
    const all = await engine.queryExplorer(config, defaults);
    expect(new Set(all.map(row => row.series_val))).toEqual(
      new Set([...medians.map(([camera]) => camera), 'Leica Q2'])
    );
    const rows = await engine.queryExplorer(config, { ...defaults, cameras: medians.map(([camera]) => camera) });
    const chart = buildSeriesOption(config, rows, 'light') as {
      series: Array<{ name: string; markLine?: { data: Array<{ xAxis: number; label: { formatter: string } }> } }>;
    };
    const markers = chart.series.filter(series => series.markLine);
    expect(markers).toHaveLength(medians.length);
    for (const [camera, mm, x] of medians) {
      const marker = markers.find(series => series.name === camera)?.markLine?.data[0];
      expect(marker?.xAxis, camera).toBeCloseTo(x);
      expect(marker?.label.formatter).toBe(`Median: ${mm} mm`);
    }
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
    const stats = defaultStats ??= await engine.queryDevelopStats(defaults);
    expect(stats.total).toBe(3415);
    expect(await engine.queryCullingKpis(defaults)).toMatchObject({
      totalShots: 3415, virtualCopies: 53, totalIncludingVirtualCopies: 3468,
    });
  });

  it('demonstrates saved global and local adjustments across capture years', async () => {
    const stats = defaultStats ??= await engine.queryDevelopStats(defaults);
    expect(stats.savedDevelopCoverage).toEqual({
      stills: 3415, complete: 3415, partial: 0,
    });
    const cells = await engine.queryHeatmap('year', 'saved_develop_tool', 'count', defaults, false);
    const tools = cells.map(cell => cell.y_val);
    expect(tools).toEqual(expect.arrayContaining([
      'Global Exposure', 'Global Point Color', 'Global Orange Hue', 'Local Exposure', 'Local Texture', 'Local Point Color',
    ]));
    expect(tools).not.toContain('Unknown');
    expect(await engine.queryFilterCount({ ...defaults, editFeatures: ['local_texture'] })).toBe(
      countRows(cells.filter(cell => cell.y_val === 'Local Texture')),
    );
    expect(countMatching(defaults, `
      NOT is_edited AND (saved_develop_global_1 <> 0 OR saved_develop_global_2 <> 0)
    `)).toBe(0);
    expect(countMatching(defaults, 'NOT has_masks AND saved_develop_local <> 0')).toBe(0);
    expect(await engine.queryHeatmap('year', 'saved_develop_tool', 'count', { ...defaults, media: 'videos' }, false))
      .toEqual([]);
  });

  it('demonstrates saved mask types and unknown status on masked photos', async () => {
    const cells = await engine.queryHeatmap('year', 'saved_mask_type', 'count', defaults, false);
    const labels = [...SAVED_MASK_TYPES.map(type => type.label), 'Unknown'];
    expect(new Set(cells.map(cell => cell.y_val))).toEqual(new Set(labels));
    expect(await engine.queryFilterCount({ ...defaults, editFeatures: ['mask_sky'] })).toBe(
      countRows(cells.filter(cell => cell.y_val === 'Sky')),
    );
    expect(countMatching(defaults, 'NOT has_masks AND mask_type_bits <> 0')).toBe(0);
    expect(countMatching(defaults, 'has_masks AND mask_type_bits IS NULL')).toBe(
      countRows(cells.filter(cell => cell.y_val === 'Unknown')),
    );
  });

  it('keeps Lens Blur available as an edit filter for Develop', async () => {
    const blurred = countMatching(defaults, 'has_lens_blur');
    expect(blurred).toBeGreaterThan(0);
    expect((await readDefaultOptions()).editCounts.features.lens_blur).toBe(blurred);
    const stats = await engine.queryDevelopStats({ ...defaults, editFeatures: ['lens_blur'] });
    expect(stats.total).toBe(blurred);
  });

  it('counts Edit style intersections and restores older style alternatives', async () => {
    const styles = { hdr_edit: 278, bw: 187, both: 28 };
    expect((await readDefaultOptions()).editCounts.styles).toEqual(styles);
    expect(await engine.queryFilterCount({ ...defaults, onlyHdr: true, onlyBw: true })).toBe(styles.both);
    expect(await engine.queryFilterCount({ ...defaults, editFeatures: ['hdr_edit', 'bw'] }))
      .toBe(styles.hdr_edit + styles.bw - styles.both);
    const linked = await engine.queryFilterOptions({ ...defaults, editFeatures: ['bw'] });
    expect(linked.editCounts.styles).toEqual(styles);
    expect(linked.editCounts.all).toBe(styles.bw);
    const withMasks: GlobalFilters = { ...defaults, editFeatures: ['masks'] };
    const counts = (await engine.queryFilterOptions(withMasks)).editCounts.styles;
    expect(counts.both).toBe(await engine.queryFilterCount({ ...withMasks, onlyHdr: true, onlyBw: true }));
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

  it('applies separate primary category and breakdown series limits in DuckDB', async () => {
    const limitedBoth = await engine.queryExplorer({
      chartType: 'stacked_hbar', xDim: 'camera', yDim: 'lens', breakdownDim: 'lens',
      metric: 'count', xTopN: 3, topN: 2, sortOrder: 'metric_desc', hideUnknown: true,
    }, defaults);
    expect(new Set(limitedBoth.map(r => r.x_val)).size).toBe(3);
    const limitedBothSeries = new Set(limitedBoth.map(r => r.series_val));
    expect(limitedBothSeries.size).toBeLessThanOrEqual(3);
    expect(limitedBothSeries.has('Other')).toBe(true);

    const wideSecondary = await engine.queryExplorer({
      chartType: 'stacked_hbar', xDim: 'lens', yDim: 'camera', breakdownDim: 'camera',
      metric: 'count', xTopN: 5, topN: 50, sortOrder: 'metric_desc', hideUnknown: true,
    }, defaults);
    expect(new Set(wideSecondary.map(r => r.x_val)).size).toBe(5);
    expect(new Set(wideSecondary.map(r => r.series_val)).has('Other')).toBe(false);

  });

  it.each([
    ['dim_asc', 'count'],
    ['dim_desc', 'count'],
    ['metric_asc', 'count'],
    ['metric_desc', 'count'],
    ['dim_asc', 'percentile'],
    ['dim_desc', 'percentile'],
    ['metric_asc', 'percentile'],
    ['metric_desc', 'percentile'],
  ] as const)('keeps primary categories with %s and a %s limit after adding lenses',
    async (sortOrder, topMode) => {
      const config: ExplorerChartConfig = {
        chartType: 'bar', xDim: 'camera', yDim: 'lens', breakdownDim: 'none',
        metric: 'count', topN: 3, topMode, topPercentile: 50, sortOrder, hideUnknown: true,
      };
      const single = await engine.queryExplorer(config, defaults);
      const grouped = await engine.queryExplorer({
        ...config, breakdownDim: 'lens', xTopN: 3, xTopMode: topMode, xTopPercentile: 50,
      }, defaults);
      expect(single.length).toBeGreaterThan(1);
      const totals = new Map<string, number>();
      for (const row of grouped) {
        totals.set(row.x_val, (totals.get(row.x_val) ?? 0) + row.row_count);
      }
      expect([...totals]).toEqual(single.map(row => [row.x_val, row.row_count]));
    }
  );

  it('materializes lens optical categories in photos_clean, populates filter options, and supports filtering & Explorer dimensions', async () => {
    const cleanCols = columns('photos_clean');
    for (const col of [
      'lens_projection', 'lens_model_source', 'lens_reason', 'lens_focal_min', 'lens_focal_max',
      'lens_max_aperture_wide', 'lens_max_aperture_tele', 'lens_spec_source', 'sensor_crop_factor_source',
    ]) {
      expect(cleanCols).not.toContain(col);
    }
    for (const col of [
      'lens_type',
      'lens_focal_class',
      'lens_focal_classes',
      'lens_speed_class',
      'lens_aperture_type',
      'lens_traits',
    ]) {
      expect(cleanCols).toContain(col);
    }

    const opts = await readDefaultOptions();
    expect(opts.lensTypes.length).toBeGreaterThan(0);
    expect(opts.lensSpeedClasses.length).toBeGreaterThan(0);
    expect(opts.lensApertureTypes.length).toBeGreaterThan(0);
    expect(opts.lensFocalClasses.length).toBeGreaterThan(0);
    expect(opts.lensFocalCoverages.length).toBeGreaterThan(0);
    expect(opts.lensTraits.length).toBeGreaterThan(0);

    const primeCount = await engine.queryFilterCount({ ...defaults, lensTypes: ['Prime'] });
    expect(primeCount).toBeGreaterThan(0);
    expect(primeCount).toBe(countMatching(defaults, "lens_type = 'Prime'"));

    const wideCovCount = await engine.queryFilterCount({
      ...defaults,
      lensFocalCoverages: ['Wide (24–<35mm)'],
    });
    expect(wideCovCount).toBeGreaterThan(0);
    expect(wideCovCount).toBe(
      countMatching(defaults, "list_contains(lens_focal_classes, 'Wide (24–<35mm)')")
    );

    const baseCfg = {
      chartType: 'hbar' as const,
      yDim: 'month' as const,
      breakdownDim: 'none' as const,
      metric: 'count' as const,
      topN: 15,
      sortOrder: 'dim_asc' as const,
      hideUnknown: true,
    };

    const byType = await engine.queryExplorer({ ...baseCfg, xDim: 'lens_type' }, defaults);
    expect(byType.map(r => r.x_val)).toEqual(['Prime', 'Zoom']);
    expect(byType.find(r => r.x_val === 'Prime')?.row_count).toBe(primeCount);

    const bySpeed = await engine.queryExplorer({ ...baseCfg, xDim: 'lens_speed_class' }, defaults);
    expect(bySpeed.length).toBeGreaterThan(0);
    expect(bySpeed.every(r => r.x_val !== 'Unknown')).toBe(true);

    const byCov = await engine.queryExplorer({ ...baseCfg, xDim: 'lens_focal_coverage' }, defaults);
    expect(byCov.length).toBeGreaterThan(0);
    expect(byCov.find(r => r.x_val === 'Wide (24–<35mm)')?.row_count).toBe(wideCovCount);

    const byTrait = await engine.queryExplorer({ ...baseCfg, xDim: 'lens_trait' }, defaults);
    expect(byTrait.length).toBeGreaterThan(0);
    expect(byTrait.every(r => r.row_count > 0)).toBe(true);
  });
});
