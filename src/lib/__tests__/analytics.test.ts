import { beforeAll, describe, expect, it, vi } from 'vitest';
import { tableFromIPC, tableToIPC } from 'apache-arrow';
import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';
import { TOP_CAMERAS_CONFIG, TOP_LENSES_CONFIG } from '../../components/dashboards/gearStats';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { buildSeriesOption } from '../chartOptions';
import { explorerCsv } from '../explorerCsv';
import { metricLabel, stackShareRows } from '../metricPresentation';
import { perfMonitor } from '../perfMonitor';
import { deriveMediaCounts } from '../mediaFacets';
import { deriveExposureFacets } from '../exposureFacets';
import type { DuckDbEngine } from '../duckdbEngine';
import { buildExplorerQuery, createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const annual: ExplorerChartConfig = {
  chartType: 'bar', xDim: 'year', yDim: 'month', breakdownDim: 'none',
  metric: 'count', topN: 10, sortOrder: 'dim_asc', hideUnknown: false,
};

describe('analytics on a small catalog', () => {
  let engine: DuckDbEngine;
  const defaults = createDefaultFilters();

  beforeAll(async () => {
    const encoder = createPhotoArrowAccumulator();
    for (const row of createAnalyticsCatalog()) encoder.append(row);
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    return catalog.close;
  });

  it('uses chart buckets and counts exposure alternatives with sibling selections applied', async () => {
    const distribution = await engine.queryExposureDistribution(defaults);
    const exposure = deriveExposureFacets(distribution, defaults);
    expect(exposure.matching).toBe(await engine.queryFilterCount(defaults));
    const unknown = { ...defaults, isoBuckets: ['Unknown'] };
    expect(deriveExposureFacets(distribution, unknown).matching).toBe(1);
    expect(await engine.queryFilterCount(unknown)).toBe(1);
    for (const [key, xDim] of [
      ['isoBuckets', 'iso_bucket'],
      ['apertureBuckets', 'aperture_bucket'],
      ['shutterBuckets', 'shutter_bucket'],
    ] as const) {
      const chart = await engine.queryExplorer({ ...annual, xDim }, defaults);
      expect(exposure[key].all).toBe(11);
      expect(exposure[key].buckets).toEqual(chart.map(row => ({
        value: row.x_val, count: row.row_count,
      })));
    }

    const filters = {
      ...defaults, yearFrom: 2022, yearTo: 2022, isoBuckets: ['250–400'],
      apertureBuckets: ['f/1.8–2.0'], shutterBuckets: ['>1/2000–1/500s'],
    };
    const selected = deriveExposureFacets(await engine.queryExposureDistribution(filters), filters);
    expect(selected.isoBuckets.all).toBe(0);
    expect(selected.isoBuckets.buckets.every(row => row.count === 0)).toBe(true);
    expect(selected.apertureBuckets.all).toBe(1);
    expect(selected.apertureBuckets.buckets.find(row => row.value === 'f/3.2–4.0')?.count).toBe(1);
    expect(selected.shutterBuckets.all).toBe(1);
    expect(selected.shutterBuckets.buckets.find(row => row.value === '>1/500–1/125s')?.count).toBe(1);
    expect(selected.matching).toBe(0);
    expect(selected.matching).toBe(await engine.queryFilterCount(filters));
    expect(await engine.queryFilterCount({
      ...filters, shutterBuckets: [], focalLength35mmBuckets: ['50–69 mm'],
    })).toBe(1);
    expect(await engine.queryFilterCount({
      ...filters, shutterBuckets: [], focalLength35mmBuckets: ['35–49 mm'],
    })).toBe(0);
  });

  it('takes the union within each exposure field and intersects the fields', async () => {
    const filters = {
      ...defaults, yearTo: 2022,
      isoBuckets: ['<=100', '250–400'],
      apertureBuckets: ['f/1.8–2.0', 'f/3.2–4.0'],
      shutterBuckets: ['>1/2000–1/500s', '>1/500–1/125s'],
    };
    const distribution = await engine.queryExposureDistribution(filters);
    const exposure = deriveExposureFacets(distribution, filters);
    expect(exposure.isoBuckets.buckets.filter(row => row.count > 0)).toEqual([
      { value: '<=100', count: 1 }, { value: '125–200', count: 1 },
      { value: '250–400', count: 2 }, { value: '500–800', count: 1 },
    ]);
    expect(exposure.apertureBuckets.all).toBe(3);
    expect(exposure.shutterBuckets.all).toBe(3);
    expect(exposure.matching).toBe(3);
    expect(exposure.matching).toBe(await engine.queryFilterCount(filters));
    expect((await engine.queryFilterOptions(filters)).mediaCounts.photos).toBe(3);

    const keys = ['isoBuckets', 'apertureBuckets', 'shutterBuckets'] as const;
    for (const key of keys) {
      const none = { ...filters, [key]: [], [`${key}MatchNone`]: true };
      const facets = deriveExposureFacets(distribution, none);
      expect(facets.matching).toBe(0);
      expect(facets.matching).toBe(await engine.queryFilterCount(none));
      expect(facets[key]).toEqual(exposure[key]);
      for (const sibling of keys) {
        if (sibling === key) continue;
        expect(facets[sibling].all).toBe(0);
        expect(facets[sibling].buckets.every(row => row.count === 0)).toBe(true);
      }
    }
  });

  it('includes missing bucket data when clearing an exposure field', () => {
    const distribution = [
      { isoBucket: null, apertureBucket: 'f/1.8–2.0', shutterBucket: null, count: 2 },
      { isoBucket: '<=100', apertureBucket: 'f/3.2–4.0', shutterBucket: '>10s', count: 1 },
      { isoBucket: 'Unknown', apertureBucket: 'f/1.8–2.0', shutterBucket: null, count: 1 },
    ];
    const filters = { ...defaults, apertureBuckets: ['f/1.8–2.0'] };
    const exposure = deriveExposureFacets(distribution, filters);
    expect(exposure.matching).toBe(3);
    expect(exposure.isoBuckets).toEqual({ all: 3, buckets: [
      { value: '<=100', count: 0 }, { value: 'Unknown', count: 1 },
    ] });
    expect(exposure.shutterBuckets).toEqual({ all: 3, buckets: [{ value: '>10s', count: 0 }] });
    expect(exposure.apertureBuckets.all).toBe(4);
    const selected = deriveExposureFacets(distribution, { ...filters, isoBuckets: ['Unknown'] });
    expect(selected.matching).toBe(1);
    expect(selected.shutterBuckets.all).toBe(1);
  });

  it('only reruns option queries whose own population changed', async () => {
    const encoder = createPhotoArrowAccumulator();
    for (const photo of createAnalyticsCatalog()) encoder.append(photo);
    const catalog = await openAnalyticsCatalog(encoder.finish());
    const db = catalog.engine;
    const wasEnabled = perfMonitor.isEnabled();
    perfMonitor.setEnabled(true);
    async function read(filters: GlobalFilters) {
      perfMonitor.reset();
      const options = await db.queryFilterOptions(filters);
      const queries = perfMonitor.getReport().queries
        .filter(q => q.name.startsWith('filterOpts:')).map(q => q.name);
      expect(queries).not.toContain('filterOpts:exposure');
      expect(queries).not.toContain('filterOpts:cities');
      return { options, queries };
    }
    async function openExposure(filters: GlobalFilters) {
      perfMonitor.reset();
      // Reopening before the first request resolves shares the same query.
      const [rows, concurrent] = await Promise.all([
        db.queryExposureDistribution(filters), db.queryExposureDistribution({ ...filters }),
      ]);
      expect(concurrent).toBe(rows);
      return { rows, queries: perfMonitor.getReport().queries.map(q => q.name) };
    }
    try {
      const initial = await read(defaults);
      expect(initial.queries).toHaveLength(11);
      expect(initial.queries.filter(name => name === 'filterOpts:lensSpecs')).toHaveLength(1);
      const canon = { ...defaults, cameraBrands: ['Canon'] };
      const chosen = await read(canon);
      expect(chosen.queries).toHaveLength(9);
      expect(chosen.queries).toContain('filterOpts:lensSpecs');
      expect(chosen.queries).not.toContain('filterOpts:years');
      expect(chosen.queries).not.toContain('filterOpts:cameras');
      expect(chosen.options.cameras).toEqual(initial.options.cameras);
      expect(chosen.options.lenses).not.toEqual(initial.options.lenses);
      expect(await read({ ...canon })).toEqual({ options: chosen.options, queries: [] });

      const originals = await openExposure(canon);
      expect(originals.queries).toEqual(['filterOpts:exposure']);
      const withCopies = { ...canon, excludeVirtualCopies: false };
      const copies = await read(withCopies);
      expect(copies.queries).toHaveLength(10);
      expect(copies.queries).not.toContain('filterOpts:fileFormats');
      expect(copies.options.mediaFacetRows).toBe(chosen.options.mediaFacetRows);
      expect(copies.options.cameras).not.toEqual(initial.options.cameras);
      const expanded = await openExposure(withCopies);
      expect(expanded.queries).toEqual(['filterOpts:exposure']);
      expect(expanded.rows).not.toEqual(originals.rows);

      const edits = {
        ...withCopies, isoBuckets: ['<=100', '125–200'],
        apertureBuckets: ['f/1.8–2.0'], shutterBucketsMatchNone: true,
      };
      await read(edits);
      const reopened = await openExposure(edits);
      expect(reopened.queries).toEqual([]);
      expect(reopened.rows).toBe(expanded.rows);

      await db.applyCleanupRules(createDefaultCleanupRules());
      expect((await read(withCopies)).queries).toHaveLength(11);
      expect((await openExposure(withCopies)).queries).toEqual(['filterOpts:exposure']);
    } finally {
      perfMonitor.reset();
      perfMonitor.setEnabled(wasEnabled);
      catalog.close();
    }
  });

  it('shares pending Explorer data and median SQL while keeping the returned rows independent', async () => {
    const config: ExplorerChartConfig = { ...annual, chartType: 'line' };
    const query = vi.spyOn(engine['session']!.conn, 'query');
    try {
      const [first, second] = await Promise.all([
        engine.queryExplorer(config, defaults),
        engine.queryExplorer({ ...config }, { ...defaults }),
      ]);
      expect(query).toHaveBeenCalledTimes(2);
      expect(first[0]?.x_median).toBeTypeOf('number');
      expect(second).toEqual(first);
      expect(second[0]).not.toBe(first[0]);

      const excluded = { ...defaults, yearFrom: 2024 };
      const [reopened, narrower] = await Promise.all([
        engine.queryExplorer(config, defaults),
        engine.queryExplorer(config, excluded),
      ]);
      expect(query).toHaveBeenCalledTimes(6);
      expect(reopened).toEqual(first);
      expect(narrower.length).toBeLessThan(first.length);

      query.mockRejectedValueOnce(new Error('Transient read failure'));
      const outcomes = await Promise.allSettled([
        engine.queryExplorer(config, defaults),
        engine.queryExplorer(config, defaults),
      ]);
      expect(outcomes.map(outcome => outcome.status)).toEqual(['rejected', 'rejected']);
      expect(await engine.queryExplorer(config, defaults)).toEqual(first);
      expect(query).toHaveBeenCalledTimes(10);
    } finally {
      query.mockRestore();
    }
  });

  it('keeps reads after cleanup separate from an older pending chart query', async () => {
    const config: ExplorerChartConfig = { ...annual, xDim: 'camera' };
    const conn = engine['session']!.conn;
    const execute = conn.query.bind(conn);
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const query = vi.spyOn(conn, 'query').mockImplementationOnce(async sql => {
      const original = await execute(sql);
      await held;
      return original;
    });
    const first = engine.queryExplorer(config, defaults);
    try {
      const oldName = 'Canon EOS R5';
      const rules = createDefaultCleanupRules();
      rules.camera.aliases.push({ id: 'pending-chart', from: oldName, to: 'Updated fixture camera', enabled: true });
      const update = engine.applyCleanupRules(rules);
      const second = engine.queryExplorer(config, defaults);
      await update;
      expect((await second).map(row => row.x_val)).toContain('Updated fixture camera');
      release();
      expect((await first).map(row => row.x_val)).toContain(oldName);
      expect(query.mock.calls.filter(([sql]) => sql === buildExplorerQuery(config, defaults))).toHaveLength(2);
    } finally {
      release();
      query.mockRestore();
      await engine.applyCleanupRules(createDefaultCleanupRules());
    }
  });

  it('counts picks and star ratings separately and returns the capture bounds', async () => {
    expect(await engine.querySummaryKpis(defaults)).toEqual({
      totalShots: 11, pickedCount: 4, rated3PlusCount: 5,
      camerasCount: 2, lensesCount: 2, cameraBrandsCount: 2, lensBrandsCount: 2,
      countriesCount: 0, citiesCount: 0, shootingDays: 11, datedCount: 11,
      isoCount: 10, editedCount: 0, editedPct: 0, firstCaptureDate: '2022-01-05', lastCaptureDate: '2024-06-15',
      clockCount: 11, gpsCount: 0, exposureBiasCount: 0, stillCount: 11, timedEditCount: 0,
      cameraModelCount: 11, lensLabelCount: 11, focalLengthCount: 10, focalLength35mmCount: 10,
      apertureCount: 10, shutterCount: 10,
    });
    const rows = await engine.queryExplorer(annual, defaults);
    expect(rows.map(r => [r.x_val, r.metric_val, r.row_count])).toEqual([
      ['2022', 5, 5], ['2023', 4, 4], ['2024', 2, 2],
    ]);
  });

  it('estimates time and finds edit dates only for photos in the capture selection', async () => {
    const [first, , , , , second, , , , , , , , video] = createAnalyticsCatalog();
    const hours = (date: string, develop_actions: number, export_events: number) => ({
      epoch_hour: Date.parse(date) / 3_600_000, develop_actions, export_events,
    });
    const encoder = createPhotoArrowAccumulator();
    encoder.append({ ...first, develop_history_steps: 2, develop_history_seconds_120: 0, activity_hours: [
      hours('2021-01-01T00:00Z', 0, 1), hours('2023-12-12T23:00Z', 3, 0),
    ] });
    encoder.append({ ...second, develop_history_steps: 4, develop_history_seconds_120: 150, activity_hours: [
      hours('2023-12-13T23:00Z', 2, 0), hours('2024-01-01T00:00Z', 2, 1), hours('2025-01-01T00:00Z', 0, 1),
    ] });
    encoder.append({ ...video, develop_history_steps: 2, develop_history_seconds_120: 10, activity_hours: [
      hours('2020-01-01T00:00Z', 1, 0),
    ] });
    const buffer = encoder.finish();
    const catalog = await openAnalyticsCatalog(buffer);
    try {
      const db = catalog.engine;
      expect(await db.querySelectionEditTime({ ...defaults, media: 'all' }))
        .toEqual({ seconds: 150, from: '2023-12-12', to: '2024-01-01' });
      expect(await db.querySelectionEditTime({ ...defaults, years: [2022] }))
        .toEqual({ seconds: 0, from: '2023-12-12', to: '2023-12-12' });
      expect(await db.querySelectionEditTime({ ...defaults, years: [2026] }))
        .toEqual({ seconds: null, from: null, to: null });
      expect(await db.querySelectionEditTime({ ...defaults, media: 'videos' })).toBeNull();
    } finally {
      catalog.close();
    }

    const photos = tableFromIPC(buffer);
    const withoutHours = photos.select(photos.schema.fields.map(field => field.name).filter(name => name !== 'activity_hours'));
    const earlier = await openAnalyticsCatalog(tableToIPC(withoutHours));
    try {
      expect(await earlier.engine.querySelectionEditTime(defaults)).toEqual({ seconds: 150, from: null, to: null });
    } finally {
      earlier.close();
    }
  });

  it('keeps unrated picks, starred rejects and unflagged ratings independent', async () => {
    const encoder = createPhotoArrowAccumulator();
    const [photo] = createAnalyticsCatalog();
    // The pick and the rating can each qualify, both qualify or neither qualify.
    [[1, 0], [-1, 5], [0, 3], [1, 4], [0, 2]].forEach(([pick, rating], id) =>
      encoder.append({ ...photo, id: id + 1, pick, rating })
    );
    const catalog = await openAnalyticsCatalog(encoder.finish());
    try {
      const db = catalog.engine;
      expect(await db.querySummaryKpis(defaults)).toMatchObject({
        totalShots: 5, pickedCount: 2, rated3PlusCount: 3,
      });
      expect(await db.querySummaryKpis({ ...defaults, picks: ['rejected'] })).toMatchObject({
        totalShots: 1, pickedCount: 0, rated3PlusCount: 1,
      });
      expect(await db.querySummaryKpis({ ...defaults, ratings: [0] })).toMatchObject({
        totalShots: 1, pickedCount: 1, rated3PlusCount: 0,
      });
      for (const [metric, value, rejectedValue] of [
        ['pick_count', 2, 0], ['reject_count', 1, 1],
        ['pick_rate', 40, 0], ['rated_3_plus_rate', 60, 100],
      ] as const) {
        expect(await db.queryExplorer({ ...annual, metric }, defaults))
          .toMatchObject([{ metric_val: value, row_count: 5 }]);
        const flags = await db.queryExplorer({ ...annual, metric, breakdownDim: 'pick_label' }, defaults);
        expect(flags.find(row => row.series_val === 'Rejected'))
          .toMatchObject({ metric_val: rejectedValue, row_count: 1 });
        const heatmap = await db.queryHeatmap('year', 'month', metric, defaults);
        expect(heatmap).toMatchObject([{ metric_val: value, row_count: 5 }]);
      }
    } finally {
      catalog.close();
    }
  });

  it('distinguishes Top N by flag count from frequency and rolls up the other slices', async () => {
    const chart = { ...annual, xDim: 'camera', metric: 'reject_count', sortOrder: 'metric_desc', topN: 1 } as const;
    expect(await engine.queryExplorer(chart, defaults)).toMatchObject([
      { x_val: 'Nikon Z 6', row_count: 5, metric_val: 2 },
    ]);
    expect(await engine.queryExplorer({ ...chart, sortOrder: 'frequency_desc' }, defaults)).toMatchObject([
      { x_val: 'Canon EOS R5', row_count: 6, metric_val: 0 },
    ]);
    expect(await engine.queryExplorer({ ...chart, chartType: 'pie', pieRemainder: true }, defaults)).toMatchObject([
      { x_val: 'Nikon Z 6', row_count: 5, metric_val: 2 },
      { series_is_remainder: true, row_count: 6, metric_val: 0 },
    ]);
  });

  it('keeps group size separate from flag totals, including zero and 100% stacks', async () => {
    const config = { ...annual, metric: 'pick_count', chartType: 'stacked_bar_100', breakdownDim: 'camera' } as const;
    const counts = await engine.queryExplorer(config, defaults);
    const rows = stackShareRows(counts, config.metric);
    expect(metricLabel(config, 'photos')).toBe('Share of Picks (%)');
    expect(rows.map(r => [r.x_val, r.row_count, r.eligible_count, r.denominator_count, r.metric_val])).toEqual([
      ['2022', 3, 2, 2, 100], ['2022', 2, 0, 2, 0],
      ['2023', 2, 0, 2, 0], ['2023', 2, 2, 2, 100],
      ['2024', 1, 0, 0, 0], ['2024', 1, 0, 0, 0],
    ]);
    expect(explorerCsv(config, rows, 'photos')).toContain('100,3,photos,2,2,within_year');
    const option = buildSeriesOption(config, rows, 'dark');
    expect(option.series).toMatchObject([{ data: [100, 0, 0] }, { data: [0, 100, 0] }]);
    expect(buildSeriesOption(config, counts, 'dark').series).toEqual(option.series);
    const filtered = await engine.queryExplorer({ ...annual, metric: 'reject_count' }, { ...defaults, picks: ['picked'] });
    expect(filtered).toEqual(['2022', '2023'].map(x_val => ({ x_val, series_val: 'Total', row_count: 2, metric_val: 0 })));
  });

  it('stacks up to twenty years of culling rates over the full gear population', async () => {
    const encoder = createPhotoArrowAccumulator();
    const [canon, nikon] = createAnalyticsCatalog();
    for (let i = 0; i < 21; i++) {
      const year = 2000 + i;
      const qualifies = i === 0 || i === 20;
      encoder.append({
        ...canon, id: i + 1, year, capture_time: `${year}-01-05T10:00:00`,
        pick: qualifies ? 1 : 0, rating: qualifies ? 3 : 0,
      });
    }
    encoder.append({ ...canon, id: 22, year: 2000, capture_time: '2000-01-05T10:00:00', pick: 0, rating: 3 });
    encoder.append({ ...canon, id: 23, year: 2000, capture_time: '2000-01-05T10:00:00', pick: -1, rating: 5 });
    encoder.append({ ...canon, id: 24, year: null, capture_time: null, date_valid: false, pick: 1, rating: 0 });
    encoder.append({ ...nikon, id: 25, pick: 1, rating: 0 });
    encoder.append({ ...nikon, id: 26, pick: 1, rating: 0 });
    const { engine: db, close } = await openAnalyticsCatalog(encoder.finish());
    try {
      const filters = { ...defaults, excludeInvalidDates: false };
      for (const xDim of ['camera', 'lens'] as const) {
        for (const [metric, numerator, firstYear] of [
          ['pick_rate', 3, 1], ['rated_3_plus_rate', 4, 3],
        ] as const) {
          const config: ExplorerChartConfig = {
            ...annual, chartType: 'stacked_hbar', xDim, breakdownDim: 'year',
            metric, minGroupSize: 3, topN: 20, xTopN: 1,
            sortOrder: 'metric_desc', hideUnknown: true, showUnknownBreakdown: true,
          };
          const rows = await db.queryExplorer(config, filters);
          expect(rows).toHaveLength(22);
          expect(rows.every(row => row.denominator_count === 24)).toBe(true);
          expect(rows.reduce((sum, row) => sum + row.row_count, 0)).toBe(24);
          expect(rows.reduce((sum, row) => sum + row.eligible_count!, 0)).toBe(numerator);
          expect(rows.reduce((sum, row) => sum + row.metric_val!, 0)).toBeCloseTo(100 * numerator / 24, 12);
          expect(rows.find(row => row.series_val === '2000'))
            .toMatchObject({ row_count: 3, eligible_count: firstYear });
          expect(rows.find(row => row.series_val === 'Other years'))
            .toMatchObject({ row_count: 1, eligible_count: 1, series_is_remainder: true });
          expect(rows.find(row => row.series_val === 'Unknown'))
            .toMatchObject({ row_count: 1, eligible_count: metric === 'pick_rate' ? 1 : 0 });
          const option = buildSeriesOption(config, rows, 'light');
          expect((option.series as { name: string }[]).map(series => series.name)).toEqual([
            ...Array.from({ length: 20 }, (_, i) => String(2000 + i)), 'Unknown', 'Other years',
          ]);

          const overall = await db.queryExplorer({
            ...config, chartType: 'hbar', breakdownDim: 'none', topN: 1, xTopN: undefined,
          }, filters);
          expect(overall).toMatchObject([{ x_val: rows[0].x_val, row_count: 24 }]);
          if (metric === 'pick_rate') {
            const [ranked] = await db.queryExplorer({ ...config, minGroupSize: 1 }, filters);
            expect(ranked.x_val).not.toBe(overall[0].x_val);
            expect(ranked.metric_val).toBe(100);
          }
        }
      }
    } finally {
      close();
    }
  });

  it.each<[Partial<GlobalFilters>, number]>([
    [{ media: 'all', excludeInvalidDates: false, excludeVirtualCopies: false }, 17],
    [{ media: 'all' }, 12],
    [{ media: 'videos' }, 1],
    [{ excludeVirtualCopies: false }, 13],
    [{ excludeInvalidDates: false }, 12],
    [{ media: 'all', dateTo: '2022-01-31', isoBuckets: ['125–200'] }, 1],
    [{ media: 'videos', cameraBrands: ['Canon'], excludeVirtualCopies: false }, 2],
    [{ yearFrom: 2022, yearTo: 2023, cameras: ['Nikon Z 6'] }, 4],
    [{ ratings: [3, 4], picks: ['picked', 'unflagged'] }, 4],
    [{ keywords: ['Travel'] }, 4],
    [{ collection: 'Portfolio' }, 4],
    [{ keywords: ['Travel'], collection: 'Portfolio' }, 2],
    [{ camerasMatchNone: true }, 0],
  ])('agrees across preview, Overview, Develop and Travel for %j', async (changes, total) => {
    const filters = { ...defaults, ...changes };
    expect(await engine.queryFilterCount(filters)).toBe(total);
    expect((await engine.queryFilterOptions(filters)).mediaCounts[filters.media]).toBe(total);
    expect((await engine.querySummaryKpis(filters)).totalShots).toBe(total);
    expect((await engine.queryDevelopStats(filters)).total).toBe(total);
    expect((await engine.queryLocationStats(filters)).total).toBe(total);
  });

  it('omits only the facet being counted and keeps the full year range available', async () => {
    const options = await engine.queryFilterOptions({
      ...defaults, cameras: ['Canon EOS R5'], yearTo: 2022, ratings: [5],
    });
    expect(options.years).toEqual([2022, 2023, 2024]);
    expect(options.cameras.map(c => [c.value, c.count])).toEqual([
      ['Canon EOS R5', 1], ['Nikon Z 6', 0],
    ]);
    expect(options.ratingCounts).toEqual({ 0: 0, 1: 0, 2: 1, 3: 0, 4: 1, 5: 1 });
    expect(options.pickCounts).toEqual({ picked: 1, unflagged: 0, rejected: 0 });
  });

  it('counts each item once per tag and keeps alternatives under the other selections', async () => {
    const encoder = createPhotoArrowAccumulator();
    const [photo] = createAnalyticsCatalog();
    encoder.append({ ...photo, keywords: ['Travel', 'Travel', 'Other'], collections: ['Print', 'Print'] });
    encoder.append({ ...photo, id: 2, keywords: ['Travel'], collections: ['Draft'] });
    encoder.append({ ...photo, id: 3, keywords: ['Other'], collections: ['Print'] });
    encoder.append({ ...photo, id: 4, keywords: ['Unused'], collections: [], rating: 2 });
    encoder.append({
      ...photo, id: 5, keywords: ['Copy Only'], collections: ['Print'], is_virtual_copy: true,
    });
    const catalog = await openAnalyticsCatalog(encoder.finish());
    try {
      const filters = { ...defaults, keywords: ['Travel'], collection: 'Print', ratings: [5] };
      const options = await catalog.engine.queryTagOptions(filters);
      expect(options.keywords).toEqual([
        { value: 'Other', count: 2 }, { value: 'Travel', count: 1 }, { value: 'Unused', count: 0 },
      ]);
      expect(options.collections).toEqual([{ value: 'Draft', count: 1 }, { value: 'Print', count: 1 }]);
      expect(await catalog.engine.queryFilterCount(filters)).toBe(1);
      const union = { ...filters, keywords: ['Other', 'Travel', 'Missing'] };
      const changed = await catalog.engine.queryTagOptions(union);
      expect(changed.keywords).toBe(options.keywords);
      expect(changed.collections).toEqual([{ value: 'Print', count: 2 }, { value: 'Draft', count: 1 }]);
      expect(await catalog.engine.queryFilterCount(union)).toBe(2);
      expect((await catalog.engine.querySummaryKpis(union)).totalShots).toBe(2);
      expect((await catalog.engine.queryFilterOptions(union)).mediaCounts.photos).toBe(2);
      expect(await catalog.engine.queryFilterCount({ ...union, collection: null })).toBe(3);
      expect(await catalog.engine.queryFilterCount({ ...union, ratings: [2] })).toBe(0);
      expect(await catalog.engine.queryFilterCount({ ...union, keywords: ['Missing'] })).toBe(0);
      for (const { value, count } of options.keywords) {
        expect(await catalog.engine.queryFilterCount({ ...filters, keywords: [value] })).toBe(count);
      }
      for (const { value, count } of options.collections) {
        expect(await catalog.engine.queryFilterCount({ ...filters, collection: value })).toBe(count);
      }
      const withCopies = await catalog.engine.queryTagOptions({ ...filters, excludeVirtualCopies: false });
      expect(withCopies.keywords).toContainEqual({ value: 'Copy Only', count: 1 });
    } finally {
      catalog.close();
    }
  });

  it('loads distinct search names on demand and reuses them for the same population', async () => {
    const encoder = createPhotoArrowAccumulator();
    const [photo] = createAnalyticsCatalog();
    encoder.append({
      ...photo, city: 'Zürich', keywords: ['Travel', 'Landscape', 'Travel', ''], collections: ['Print', 'Print', ''],
    });
    encoder.append({ ...photo, id: 2, city: 'Berlin', keywords: ['Unused'], collections: ['Draft'], rating: 0 });
    encoder.append({ ...photo, id: 3, city: '', keywords: [], collections: [] });
    encoder.append({
      ...photo, id: 4, city: 'Copy Only', keywords: ['Copy Only'], collections: ['Copy Only'], is_virtual_copy: true,
    });
    encoder.append({
      ...photo, id: 5, city: 'Undated', keywords: ['Undated'], collections: ['Undated'], capture_time: null,
    });
    encoder.append({
      ...photo, id: 6, city: 'Clock Reset', keywords: ['Clock Reset'], collections: ['Clock Reset'],
      is_video: true, file_format: 'VIDEO', capture_time: '1970-01-01T00:00:00',
    });
    const catalog = await openAnalyticsCatalog(encoder.finish());
    const db = catalog.engine;
    const wasEnabled = perfMonitor.isEnabled();
    perfMonitor.setEnabled(true);
    try {
      perfMonitor.reset();
      await db.queryFilterOptions(defaults);
      expect(perfMonitor.getReport().queries.some(query => query.name.startsWith('filterSearch:'))).toBe(false);

      const withOtherSelections = {
        ...defaults, cities: ['Missing'], keywords: ['Missing'], collection: 'Missing', ratings: [5],
        media: 'videos' as const, yearFrom: 2025,
      };
      for (const [field, names] of [
        ['cities', ['Berlin', 'Zürich']],
        ['keywords', ['Landscape', 'Travel', 'Unused']],
        ['collections', ['Draft', 'Print']],
      ] as const) {
        perfMonitor.reset();
        const [values, concurrent] = await Promise.all([
          db.queryFilterSearchValues(defaults, field), db.queryFilterSearchValues(withOtherSelections, field),
        ]);
        expect(values).toEqual(names.map(value => ({ value })));
        expect(concurrent).toBe(values);
        expect(perfMonitor.getReport().queries.map(query => query.name)).toEqual([`filterSearch:${field}`]);

        const withCopies = await db.queryFilterSearchValues({ ...defaults, excludeVirtualCopies: false }, field);
        expect(withCopies).toContainEqual({ value: 'Copy Only' });
        const withClockResets = await db.queryFilterSearchValues({
          ...withOtherSelections, includeSuspectedClockResets: true,
        }, field);
        expect(withClockResets).toContainEqual({ value: 'Clock Reset' });
        expect(withClockResets).not.toContainEqual({ value: 'Undated' });
        const withInvalidDates = await db.queryFilterSearchValues({ ...defaults, excludeInvalidDates: false }, field);
        expect(withInvalidDates).toContainEqual({ value: 'Undated' });
      }

      const beforeCleanup = await db.queryFilterSearchValues(defaults, 'cities');
      await db.applyCleanupRules(createDefaultCleanupRules());
      const afterCleanup = await db.queryFilterSearchValues(defaults, 'cities');
      expect(afterCleanup).toEqual(beforeCleanup);
      expect(afterCleanup).not.toBe(beforeCleanup);
      db.clear();
      expect(await db.queryFilterSearchValues(defaults, 'cities')).toEqual([]);
    } finally {
      perfMonitor.reset();
      perfMonitor.setEnabled(wasEnabled);
      catalog.close();
    }
  });

  it('reuses the Media distribution for shoot, format and copy edits in the same draft', async () => {
    const encoder = createPhotoArrowAccumulator();
    const [photo] = createAnalyticsCatalog();
    const video = { ...photo, is_video: true, file_format: 'VIDEO' };
    encoder.append({ ...photo, shoot_name: 'First' });
    encoder.append({ ...video, id: 2, file_extension: 'MOV', shoot_name: 'First' });
    encoder.append({ ...video, id: 3, file_extension: 'MOV', shoot_name: 'Second' });
    encoder.append({ ...video, id: 4, file_extension: 'MP4', shoot_name: 'Second' });
    encoder.append({ ...video, id: 5, file_extension: 'MOV', shoot_name: 'Second', is_virtual_copy: true });
    encoder.append({ ...video, id: 6, file_extension: 'MOV', shoot_name: 'Third' });
    const catalog = await openAnalyticsCatalog(encoder.finish());
    try {
      const applied = { ...defaults, shootNames: ['First'] };
      const { mediaFacetRows } = await catalog.engine.queryFilterOptions(applied);
      const draft = {
        ...applied, media: 'videos' as const, fileFormats: ['MOV'],
        shootNames: ['First', 'Second', 'Missing'], excludeVirtualCopies: false,
      };
      const counts = deriveMediaCounts(mediaFacetRows, draft);
      expect(counts.shoots).toEqual([
        { value: 'Second', count: 2 }, { value: 'First', count: 1 }, { value: 'Third', count: 1 },
      ]);
      expect(counts.fileFormats).toEqual([
        { value: 'MOV', count: 3 }, { value: 'MP4', count: 1 }, { value: 'RAW', count: 0 },
      ]);
      expect(counts.virtualCopyCount).toBe(1);
      expect(counts.mediaCounts.videos).toBe(3);
      expect(await catalog.engine.queryFilterCount(draft)).toBe(3);
      expect((await catalog.engine.queryFilterOptions(draft)).mediaFacetRows).toBe(mediaFacetRows);
      const legacy = deriveMediaCounts(mediaFacetRows, { ...draft, fileFormats: ['VIDEO'] });
      expect(legacy.fileFormats).toContainEqual({ value: 'VIDEO', count: 4 });
      expect(legacy.mediaCounts.videos).toBe(4);
    } finally {
      catalog.close();
    }
  });

  it('lets an empty selection recover via its own facet', async () => {
    const options = await engine.queryFilterOptions({ ...defaults, camerasMatchNone: true });
    expect(options.cameras.map(c => c.count)).toEqual([6, 5]);
    expect(options.mediaCounts.all).toBe(0);
    expect(options.editCounts.all).toBe(0);
  });

  it('checks model coverage against brands outside the current population', async () => {
    const encoder = createPhotoArrowAccumulator();
    const [canon, nikon] = createAnalyticsCatalog();
    encoder.append(canon);
    encoder.append({ ...nikon, is_virtual_copy: true });
    const catalog = await openAnalyticsCatalog(encoder.finish());
    try {
      const rules = createDefaultCleanupRules();
      rules.camera.regexes.push({ id: 'one', pattern: '^.+$', replacement: 'Body', enabled: true });
      await catalog.engine.applyCleanupRules(rules);
      expect((await catalog.engine.queryFilterOptions(defaults)).cameraBrands)
        .toEqual([{ value: 'Canon', count: 1 }]);
      expect(catalog.engine.gearBrands.cameras.get('Body')?.slice().sort()).toEqual(['Canon', 'Nikon']);
    } finally {
      catalog.close();
    }
  });

  it('counts each brand independently when cleanup merges camera names', async () => {
    const rules = createDefaultCleanupRules();
    rules.camera.regexes.push({ id: 'one', pattern: '^.+$', replacement: 'Body', enabled: true });
    try {
      await engine.applyCleanupRules(rules);
      const facets = await engine.queryFilterOptions(defaults);
      expect(facets.cameras).toMatchObject([{ value: 'Body', count: 11 }]);
      expect(facets.cameraBrands).toEqual([{ value: 'Canon', count: 6 }, { value: 'Nikon', count: 5 }]);
      for (const brand of facets.cameraBrands) {
        expect(await engine.queryFilterCount({ ...defaults, cameraBrands: [brand.value] })).toBe(brand.count);
      }
    } finally {
      await engine.applyCleanupRules(createDefaultCleanupRules());
    }
  });

  it('reapplies user aliases and crop factors while preserving native 35 mm EXIF', async () => {
    const rules = createDefaultCleanupRules();
    rules.camera.aliases.push({ id: 'z6', from: 'NIKON Z 6', to: 'My Nikon', enabled: true });
    rules.cropFactor.aliases.push({ id: 'crop', from: 'My Nikon', to: '2', enabled: true });
    try {
      await engine.applyCleanupRules(rules);
      const rows = await engine.queryExplorer(
        { ...annual, metric: 'avg_focal_length_35mm' },
        { ...defaults, yearTo: 2022, cameras: ['My Nikon'] }
      );
      // Row 2 has native 55 mm. Row 4 uses 35 mm × the override of 2.
      expect(rows).toMatchObject([{ row_count: 2, metric_val: 62.5 }]);
    } finally {
      await engine.applyCleanupRules(createDefaultCleanupRules());
    }
  });

  it.each([
    // Date exclusion, copy exclusion, eligible photos, eligible videos.
    [true, true, 11, 1],
    [true, false, 13, 2],
    [false, true, 12, 1],
    [false, false, 15, 2],
  ] as const)('scopes facets with excludeInvalidDates=%s and excludeVirtualCopies=%s',
    async (excludeInvalidDates, excludeVirtualCopies, photos, videos) => {
      const filters = { ...defaults, excludeInvalidDates, excludeVirtualCopies };
      const options = await engine.queryFilterOptions(filters);
      expect(options.totalCount).toBe(photos + videos);
      expect(options.mediaCounts).toEqual({ photos, videos, all: photos + videos });
      expect(options.mediaTotals).toEqual({ photos, videos, all: photos + videos });
      expect(options.editCounts.all).toBe(photos);
      expect(options.cameras.reduce((sum, c) => sum + c.count, 0)).toBe(photos);
      expect(options.colorLabels).toEqual(excludeVirtualCopies ? [] : [{ value: 'Red', count: 1 }]);
    }
  );

  it('keeps other filters active when counting alternatives that include copies', async () => {
    const filters = {
      ...defaults, excludeVirtualCopies: false, yearTo: 2022, cameras: ['Nikon Z 6'],
    };
    const options = await engine.queryFilterOptions(filters);
    expect(options.cameras.map(c => [c.value, c.count])).toEqual([
      ['Canon EOS R5', 4], ['Nikon Z 6', 2],
    ]);
    expect(options.mediaCounts).toEqual({ photos: 2, videos: 0, all: 2 });
    expect(options.mediaTotals).toEqual({ photos: 13, videos: 2, all: 15 });
    expect(options.colorLabels).toEqual([{ value: 'Red', count: 0 }]);
  });

  it('updates eligible media totals when suspected clock resets are included', async () => {
    const encoder = createPhotoArrowAccumulator();
    const rows = createAnalyticsCatalog();
    const [video] = rows.filter(row => row.is_video && !row.is_virtual_copy);
    for (const row of rows) encoder.append(row);
    encoder.append({ ...video, id: 18, capture_time: '1970-01-01T00:00:00' });
    const catalog = await openAnalyticsCatalog(encoder.finish());
    try {
      const db = catalog.engine;
      for (const includeSuspectedClockResets of [false, true]) {
        const filters = { ...defaults, media: 'videos' as const, includeSuspectedClockResets };
        const options = await db.queryFilterOptions(filters);
        const videos = includeSuspectedClockResets ? 2 : 1;
        expect(options.mediaTotals).toEqual({ photos: 11, videos, all: 11 + videos });
        expect(options.mediaCounts[filters.media]).toBe(await db.queryFilterCount(filters));
      }
    } finally {
      catalog.close();
    }
  });

  it.each<[
    changes: Partial<GlobalFilters>,
    total: number,
    virtualCopies: number,
    totalIncludingVirtualCopies: number,
    withFaces: number,
    rejectedCount: number,
    withKeywords: number,
    inCollections: number,
  ]>([
    // Original 1 has two keywords and two detected faces. It counts once in each KPI.
    [{}, 11, 2, 13, 2, 2, 4, 4],
    [{ yearTo: 2022, cameras: ['Canon EOS R5'] }, 3, 1, 4, 1, 0, 1, 2],
    [{ yearFrom: 2023, yearTo: 2023 }, 4, 0, 4, 1, 0, 2, 1],
    [{ colorLabels: ['Red'] }, 0, 1, 1, 0, 0, 0, 0],
    [{ keywords: ['Travel'] }, 4, 0, 4, 2, 0, 4, 2],
    [{ collection: 'Portfolio' }, 4, 0, 4, 2, 0, 2, 4],
    [{ picks: ['rejected'] }, 2, 1, 3, 0, 2, 0, 0],
    [{ media: 'videos' }, 1, 1, 2, 0, 0, 0, 0],
    [{ excludeInvalidDates: false }, 12, 3, 15, 2, 2, 4, 4],
    [{ excludeVirtualCopies: false }, 13, 2, 13, 3, 3, 4, 4],
    [{ media: 'all', excludeVirtualCopies: false, excludeInvalidDates: false }, 17, 4, 17, 3, 3, 4, 4],
    [{ camerasMatchNone: true }, 0, 0, 0, 0, 0, 0, 0],
  ])('counts copies separately in Culling while Develop follows the selection for %j',
    async (changes, total, virtualCopies, totalIncludingVirtualCopies,
      withFaces, rejectedCount, withKeywords, inCollections) => {
      const filters = { ...defaults, ...changes };
      const stats = await engine.queryDevelopStats(filters);
      expect(stats.total).toBe(total);
      expect(stats.adjusted + stats.reset + stats.untouched).toBe(total);
      const { pickedCount, rated3PlusCount } = await engine.querySummaryKpis(filters);
      expect(await engine.queryCullingKpis(filters)).toEqual({
        totalShots: total, pickedCount, rated3PlusCount, rejectedCount,
        withFaces, withKeywords, inCollections,
        sourceFiles: 0, sizedFiles: 0, lastExportDate: null,
        virtualCopies, totalIncludingVirtualCopies,
      });
    }
  );

  it('keeps the heatmap row count independent of the ISO average', async () => {
    const cells = await engine.queryHeatmap('year', 'month', 'avg_iso', defaults);
    // Two photos at ISO 100 and 300 make an average of 200.
    expect(cells).toContainEqual({ x_val: '2022', y_val: 'Jan', metric_val: 200, row_count: 2, eligible_count: 2 });
  });

  it('retains an empty measurement for a populated cell without EXIF', async () => {
    const cells = await engine.queryHeatmap('year', 'month', 'avg_iso', defaults);
    expect(cells).toContainEqual({ x_val: '2023', y_val: 'Nov', metric_val: null, row_count: 1, eligible_count: 0 });
  });

  it('shares a denominator across all heatmap cells after filtering', async () => {
    const cells = await engine.queryHeatmap('year', 'month', 'pct', {
      ...defaults, yearFrom: 2023,
    });
    // Four shots in 2023 and two in 2024. Two of the six were in February 2023.
    expect(cells).toContainEqual({ x_val: '2023', y_val: 'Feb', metric_val: 33.33, row_count: 2, denominator_count: 6 });
    expect(cells).toContainEqual({ x_val: '2024', y_val: 'Jun', metric_val: 16.67, row_count: 1, denominator_count: 6 });
  });

  it('applies Hide Unknown before calculating the heatmap denominator', async () => {
    const known = await engine.queryHeatmap('year', 'iso_bucket', 'pct', defaults, true);
    const all = await engine.queryHeatmap('year', 'iso_bucket', 'pct', defaults, false);
    expect(known.reduce((sum, c) => sum + c.row_count, 0)).toBe(10);
    expect(all.reduce((sum, c) => sum + c.row_count, 0)).toBe(11);
    expect(all).toContainEqual({ x_val: '2023', y_val: 'Unknown', metric_val: 9.09, row_count: 1, denominator_count: 11 });
    expect(known).toContainEqual({ x_val: '2023', y_val: '<=100', metric_val: 10, row_count: 1, denominator_count: 10 });
  });

  it('computes gear KPI counts excluding Unknown and exact medians across filters', async () => {
    const options = await engine.queryFilterOptions(defaults);
    const expectedFormats = options.sensorFormats.filter(f => f.value !== 'Unknown' && f.count > 0).length;
    const expectedMounts = options.cameraMounts.filter(m => m.value !== 'Unknown' && m.count > 0).length;

    expect(await engine.queryGearKpis(defaults)).toEqual({
      totalShots: 11,
      topCamera: { name: 'Canon EOS R5', count: 6 },
      topLens: { name: 'RF50mm F1.8 STM', count: 6 },
      camerasCount: 2,
      lensesCount: 2,
      cameraBrandsCount: 2,
      lensBrandsCount: 2,
      unknownLensBrands: 0,
      inferredLensBrands: 0,
      sensorFormatsCount: expectedFormats,
      cameraMountsCount: expectedMounts,
      // 10 EXIF rows: [35,35,35,35,50,50,50,50,50,55] -> 50; aperture 5x f/2, 5x f/4 -> 3; ISO -> 350.
      focalCount: 10, apertureCount: 10, isoCount: 10,
      medianFocalLength35mm: 50,
      medianAperture: 3,
      medianIso: 350,
    });

    const nikonFilters: GlobalFilters = { ...defaults, cameraBrands: ['Nikon'] };
    const nikonOptions = await engine.queryFilterOptions(nikonFilters);
    expect(await engine.queryGearKpis(nikonFilters)).toEqual({
      totalShots: 5,
      topCamera: { name: 'Nikon Z 6', count: 5 },
      topLens: { name: 'NIKKOR Z 35mm f/1.8 S', count: 5 },
      camerasCount: 1,
      lensesCount: 1,
      cameraBrandsCount: 1,
      lensBrandsCount: 1,
      unknownLensBrands: 0,
      inferredLensBrands: 0,
      sensorFormatsCount: nikonOptions.sensorFormats.filter(f => f.value !== 'Unknown' && f.count > 0).length,
      cameraMountsCount: nikonOptions.cameraMounts.filter(m => m.value !== 'Unknown' && m.count > 0).length,
      // 5 Nikon rows: focal [35,35,35,35,55] -> 35; aperture all f/4 -> 4; ISO [100,300,600,800,800] -> 600.
      focalCount: 5, apertureCount: 5, isoCount: 5,
      medianFocalLength35mm: 35,
      medianAperture: 4,
      medianIso: 600,
    });

    expect(await engine.queryGearKpis({ ...defaults, camerasMatchNone: true })).toEqual({
      totalShots: 0,
      topCamera: null,
      topLens: null,
      camerasCount: 0,
      lensesCount: 0,
      cameraBrandsCount: 0,
      lensBrandsCount: 0,
      unknownLensBrands: 0,
      inferredLensBrands: 0,
      sensorFormatsCount: 0,
      cameraMountsCount: 0,
      focalCount: 0, apertureCount: 0, isoCount: 0,
      medianFocalLength35mm: null,
      medianAperture: null,
      medianIso: null,
    });

    // Adding a photo with Unknown camera/lens/brand/format/mount raises totalShots only.
    const encoder = createPhotoArrowAccumulator();
    const base = createAnalyticsCatalog();
    for (const row of base) encoder.append(row);
    encoder.append({
      ...base[0],
      id: 99,
      camera_raw: 'Unknown',
      lens_raw: 'Unknown',
      focal_length: null,
      focal_length_35mm_raw: null,
      aperture: null,
      iso: null,
    });
    const catalog = await openAnalyticsCatalog(encoder.finish());
    try {
      const kpis = await catalog.engine.queryGearKpis(defaults);
      expect(kpis).toEqual({
        totalShots: 12,
        topCamera: { name: 'Canon EOS R5', count: 6 },
        topLens: { name: 'RF50mm F1.8 STM', count: 6 },
        camerasCount: 2,
        lensesCount: 2,
        cameraBrandsCount: 2,
        lensBrandsCount: 2,
        unknownLensBrands: 1,
        inferredLensBrands: 0,
        sensorFormatsCount: expectedFormats,
        cameraMountsCount: expectedMounts,
        focalCount: 10, apertureCount: 10, isoCount: 10,
        medianFocalLength35mm: 50,
        medianAperture: 3,
        medianIso: 350,
      });
    } finally {
      catalog.close();
    }
  });

  it('ranks known Gear winners independently when camera or lens data is absent', async () => {
    const encoder = createPhotoArrowAccumulator();
    const [base] = createAnalyticsCatalog();
    const groups = [
      { camera: 'Camera A', lens: 'Unknown', count: 10 },
      { camera: 'Camera B', lens: 'Lens A', count: 2 },
      { camera: 'Unknown', lens: 'Lens B', count: 9 },
      { camera: 'Unknown', lens: 'Unknown', count: 3 },
    ];
    let id = 0;
    for (const { camera, lens, count } of groups) {
      for (let n = 0; n < count; n++) {
        encoder.append({ ...base, id: ++id, camera_raw: camera, lens_raw: lens });
      }
    }
    // Video enters the denominator only for the active media selection.
    encoder.append({ ...base, id: ++id, camera_raw: 'Camera C', lens_raw: 'Unknown', is_video: true });
    const { engine: fixture, close } = await openAnalyticsCatalog(encoder.finish());
    try {
      const kpis = await fixture.queryGearKpis(defaults);
      expect(kpis).toMatchObject({
        totalShots: 24,
        camerasCount: 2,
        lensesCount: 2,
        topCamera: { name: 'Camera A', count: 10 },
        topLens: { name: 'Lens B', count: 9 },
      });
      const videos = { ...defaults, media: 'videos' } as const;
      expect(await fixture.queryGearKpis(videos)).toMatchObject({
        totalShots: 1, topCamera: { name: 'Camera C', count: 1 }, topLens: null,
      });
      expect((await fixture.queryGearKpis({ ...defaults, media: 'all' })).totalShots).toBe(25);
    } finally {
      close();
    }
  });

  it('keeps missing Gear stacks outside both limits and agrees with primary clicks', async () => {
    const [base] = createAnalyticsCatalog();
    const encoder = createPhotoArrowAccumulator();
    const groups = [
      ['Camera A', 'Unknown', 10],
      ['Camera A', 'Lens X', 4],
      ['Camera A', 'Lens Y', 2],
      ['Camera A', 'Lens Z', 1],
      ['Camera B', 'Lens X', 2],
      ['Unknown', 'Lens Z', 9],
      ['Unknown', 'Unknown', 20],
    ] as const;
    let id = 0;
    for (const [camera_raw, lens_raw, count] of groups) {
      for (let n = 0; n < count; n++) encoder.append({ ...base, id: ++id, camera_raw, lens_raw });
    }
    const { engine: fixture, close } = await openAnalyticsCatalog(encoder.finish());
    try {
      const cameraChart = { ...TOP_CAMERAS_CONFIG, xTopN: 1, topN: 2 };
      const rows = await fixture.queryExplorer(cameraChart, defaults);
      expect(rows.map(({ x_val, series_val, row_count }) => [x_val, series_val, row_count])).toEqual([
        ['Camera A', 'Unknown', 10],
        ['Camera A', 'Lens X', 4],
        ['Camera A', 'Lens Y', 2],
        ['Camera A', 'Other', 1],
      ]);
      expect(rows.at(-1)?.series_is_remainder).toBe(true);
      expect(await fixture.queryFilterCount({ ...defaults, cameras: ['Camera A'] })).toBe(17);
      expect(rows.reduce((sum, row) => sum + row.row_count, 0)).toBe(17);

      const asShare = { ...cameraChart, chartType: 'stacked_hbar_100' } as const;
      const option = buildSeriesOption(asShare, rows, 'light') as {
        series: { name: string; data: number[] }[];
      };
      expect(option.series.map(({ name, data }) => [name, data[0]])).toEqual([
        ['Unknown', 58.82], ['Lens X', 23.53], ['Lens Y', 11.76], ['Other', 5.88],
      ]);

      const percentile = await fixture.queryExplorer({
        ...cameraChart, topMode: 'percentile', topPercentile: 50,
      }, defaults);
      expect(percentile.map(({ series_val, row_count }) => [series_val, row_count]))
        .toEqual([['Unknown', 10], ['Lens X', 4], ['Other', 3]]);
      const visibleBoth = await fixture.queryExplorer({ ...cameraChart, hideUnknown: false }, defaults);
      expect([...new Set(visibleBoth.map(row => row.x_val))]).toEqual(['Unknown']);

      const reverse = await fixture.queryExplorer({ ...TOP_LENSES_CONFIG, xTopN: 1 }, defaults);
      expect(reverse.map(({ x_val, series_val, row_count }) => [x_val, series_val, row_count])).toEqual([
        ['Lens Z', 'Unknown', 9], ['Lens Z', 'Camera A', 1],
      ]);
      expect(await fixture.queryFilterCount({ ...defaults, lenses: ['Lens Z'] })).toBe(10);
      expect(await fixture.queryGearKpis(defaults)).toMatchObject({
        totalShots: 48,
        topCamera: { name: 'Camera A', count: 17 },
        topLens: { name: 'Lens Z', count: 10 },
      });
    } finally {
      close();
    }
  });

  it('limits percentage stacks by camera frequency in both sort directions', async () => {
    const [base] = createAnalyticsCatalog();
    const encoder = createPhotoArrowAccumulator();
    const groups = [
      ['Camera C', 'Lens X', 2],
      ['Camera D', 'Lens X', 6],
      ['Camera D', 'Lens Y', 3],
      ['Camera D', 'Lens Z', 1],
      ['Camera A', 'Lens X', 1],
      ['Camera A', 'Lens W', 1],
      ['Camera B', 'Lens W', 1],
    ] as const;
    let id = 0;
    for (const [camera_raw, lens_raw, count] of groups) {
      for (let n = 0; n < count; n++) encoder.append({ ...base, id: ++id, camera_raw, lens_raw });
    }
    const { engine: fixture, close } = await openAnalyticsCatalog(encoder.finish());
    try {
      const chart = {
        ...TOP_CAMERAS_CONFIG, chartType: 'stacked_hbar_100', metric: 'pct', xTopN: 2, topN: 2,
      } as const;
      const descending = await fixture.queryExplorer({ ...chart, sortOrder: 'metric_desc' }, defaults);
      // Camera A wins the count tie with Camera C at the cutoff in both directions.
      expect(descending.map(({ x_val, series_val, row_count, denominator_count, metric_val }) =>
        [x_val, series_val, row_count, denominator_count, metric_val])).toEqual([
        ['Camera D', 'Lens X', 6, 10, 60],
        ['Camera D', 'Lens Y', 3, 10, 30],
        ['Camera D', 'Other', 1, 10, 10],
        ['Camera A', 'Lens X', 1, 2, 50],
        ['Camera A', 'Other', 1, 2, 50],
      ]);

      const ascending = await fixture.queryExplorer({ ...chart, sortOrder: 'metric_asc' }, defaults);
      expect(ascending.map(({ x_val, series_val, row_count, denominator_count, metric_val }) =>
        [x_val, series_val, row_count, denominator_count, metric_val])).toEqual([
        ['Camera B', 'Lens W', 1, 1, 100],
        ['Camera A', 'Lens W', 1, 2, 50],
        ['Camera A', 'Lens X', 1, 2, 50],
      ]);
    } finally {
      close();
    }
  });

  it('rounds a share halfway between two hundredths consistently on stacks and tables', async () => {
    const [base] = createAnalyticsCatalog();
    const encoder = createPhotoArrowAccumulator();
    for (let id = 1; id <= 4000; id++) {
      encoder.append({ ...base, id, camera_raw: id <= 23 ? 'Camera A' : 'Camera B' });
    }
    const { engine: fixture, close } = await openAnalyticsCatalog(encoder.finish());
    try {
      const chart = { ...annual, chartType: 'stacked_bar', breakdownDim: 'camera' } as const;
      const counts = await fixture.queryExplorer(chart, defaults);
      const table = await fixture.queryExplorer({ ...chart, chartType: 'table', metric: 'pct' }, defaults);
      expect(stackShareRows(counts)).toEqual(table);
      expect(table.find(row => row.series_val === 'Camera A')).toMatchObject({
        metric_val: 0.58, row_count: 23, denominator_count: 4000,
      });
    } finally {
      close();
    }
  });

  it('limits camera shares by exact counts when the displayed percentages tie', async () => {
    const [base] = createAnalyticsCatalog();
    const encoder = createPhotoArrowAccumulator();
    // Out of 25,000 photos, A and B both round to 0.01%, and C and D both round to 24%.
    const groups = [
      ['Camera A', 3], ['Camera B', 2], ['Camera C', 6_000],
      ['Camera D', 6_001], ['Camera E', 12_994],
    ] as const;
    let id = 0;
    for (const [camera_raw, count] of groups) {
      for (let n = 0; n < count; n++) encoder.append({ ...base, id: ++id, camera_raw });
    }
    const { engine: fixture, close } = await openAnalyticsCatalog(encoder.finish());
    try {
      const chart = { ...annual, xDim: 'camera', metric: 'pct', topN: 2 } as const;
      const descending = await fixture.queryExplorer({ ...chart, sortOrder: 'metric_desc' }, defaults);
      expect(descending.map(row => [row.x_val, row.row_count, row.metric_val])).toEqual([
        ['Camera E', 12_994, 51.98], ['Camera D', 6_001, 24],
      ]);

      const ascending = await fixture.queryExplorer({ ...chart, sortOrder: 'metric_asc' }, defaults);
      expect(ascending.map(row => [row.x_val, row.row_count, row.metric_val])).toEqual([
        ['Camera B', 2, 0.01], ['Camera A', 3, 0.01],
      ]);
    } finally {
      close();
    }
  });
});
