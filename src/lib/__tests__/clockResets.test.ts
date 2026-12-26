import { beforeAll, expect, it } from 'vitest';
import { normalizeCatalogRow, type CatalogLookups } from '../../workers/lrcatSql';
import { catalogRow } from '../../workers/__tests__/catalogRow';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { deriveMediaCounts } from '../mediaFacets';
import { createDefaultFilters, UNKNOWN_VIDEO_FORMAT } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';

const defaults = createDefaultFilters();
const videos = { ...defaults, media: 'videos' as const };
const included = { ...videos, includeSuspectedClockResets: true };
let engine: DuckDbEngine;

beforeAll(async () => {
  const lookups: CatalogLookups = {
    cameras: new Map(), cameraSNs: new Map(), lenses: new Map(), countries: new Map(),
    isoCountryCodes: new Map(), states: new Map(), cities: new Map(), subLocations: new Map(),
    folders: new Map(), rootFolders: new Map(), keywordsByImage: new Map(),
    collectionsByImage: new Map(), faceCountsByImage: new Map(), videoDurationsByImage: new Map(),
  };
  const encoder = createPhotoArrowAccumulator();
  const row = (id: number, time: string, rating = 0, format = 'VIDEO', master?: number) =>
    normalizeCatalogRow(catalogRow({
      id_local: id, captureTime: time, fileFormat: format, rating, pick: 0, masterImage: master,
    }), lookups, false);

  encoder.append(row(1, '1948-02-29', 0, 'RAW'));
  encoder.append(row(2, '1970-01-01T00:00', 0, 'RAW'));
  encoder.append(row(3, '1970-01-01'));
  encoder.append(row(4, '1970-01-01T00:00:00.001'));
  encoder.append(row(5, '1970-01-01T01:00:00+01:00'));
  encoder.append(row(6, '1970-01-02T00:00:00'));
  encoder.append(row(8, '1970-02-30T00:00'));
  encoder.append(row(13, '1904-01-01T00:00', 5, 'RAW'));
  encoder.append(row(14, '1904-01-01'));
  encoder.append(row(15, '1904-01-01T00:00:00.001'));

  // Only these videos have an explicit local midnight on an epoch date.
  encoder.append(row(9, '1970-01-01T00:00', 5));
  encoder.append(row(10, '1970-01-01 00:00:00.000+05:30', 4));
  encoder.append(row(11, '1970-01-01T00:00:00Z', 5, 'VIDEO', 9));
  // Some snapshots kept the original timestamp but cleared all date fields.
  for (const [id, time] of [[7, '1904-01-01 00:00:00.000-05:30'], [12, '1970-01-01T00:00']] as const) {
    encoder.append({
      ...row(id, time, 5),
      date_valid: false, year: null, month: null, day: null, hour: null, day_of_week: null,
    });
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('keeps historical photos and valid videos outside the exact reset midnights', async () => {
  expect(await engine.querySummaryKpis(defaults)).toMatchObject({
    totalShots: 2, shootingDays: 2, firstCaptureDate: '1948-02-29', lastCaptureDate: '1970-01-01',
  });
  expect(await engine.querySummaryKpis(videos)).toMatchObject({
    totalShots: 6, shootingDays: 3, firstCaptureDate: '1904-01-01', lastCaptureDate: '1970-01-02',
  });
  expect(await engine.queryFilterCount({ ...videos, media: 'all' })).toBe(8);
  expect(await engine.queryFilterCount({ ...included, media: 'all', excludeVirtualCopies: false })).toBe(13);
  expect(await engine.queryFilterCount({
    ...defaults, media: 'all', excludeInvalidDates: false, excludeVirtualCopies: false,
  })).toBe(15);
});

it('plots both reset dates and their local midnight in Explorer', async () => {
  const hours = {
    chartType: 'line', xDim: 'hour', yDim: 'month', breakdownDim: 'none',
    metric: 'count', topN: 10, sortOrder: 'dim_asc', hideUnknown: false,
  } as const;
  for (const [filters, midnight] of [[videos, 3], [included, 7]] as const) {
    const rows = await engine.queryExplorer(hours, filters);
    expect(rows.map(r => [r.x_val, r.row_count])).toEqual([
      ['00:00', midnight], ['01:00', 1], ['Unknown', 2],
    ]);
  }
  const rated = { ...included, minRating: 4 };
  expect(await engine.querySummaryKpis(rated)).toMatchObject({
    totalShots: 4, datedCount: 4, shootingDays: 2, firstCaptureDate: '1904-01-01', lastCaptureDate: '1970-01-01',
  });
  const monthly = { ...hours, xDim: 'year_month' } as const;
  const months = await engine.queryExplorer(monthly, rated);
  expect(months.map(r => [r.x_val, r.row_count])).toEqual([['1904-01', 1], ['1970-01', 3]]);

  const historic = { ...rated, dateFrom: '1904-01-01', dateTo: '1904-01-01' };
  expect(await engine.queryExplorer({ ...monthly, xDim: 'year' }, historic)).toMatchObject([
    { x_val: '1904', row_count: 1, x_median: Date.UTC(1904, 0, 1) / 86_400_000 },
  ]);
  expect(await engine.queryExplorer(hours, historic)).toMatchObject([
    { x_val: '00:00', row_count: 1, x_median: 0 },
  ]);
});

it('reports only the videos the switch can change, even for an empty result', async () => {
  for (const filters of [videos, included]) {
    const options = await engine.queryFilterOptions(filters);
    const count = await engine.queryFilterCount(filters);
    expect(options.suspectedClockResetCount).toBe(4);
    expect(options.mediaCounts).toEqual({ videos: count, photos: 2, all: count + 2 });
    expect(options.totalCount).toBe(count + 2);
    expect(options.ratingCounts[5]).toBe(filters === included ? 3 : 0);
  }
  const rated = { ...videos, ratings: [5] };
  expect(await engine.queryFilterCount(rated)).toBe(0);
  expect((await engine.queryFilterOptions(rated)).suspectedClockResetCount).toBe(3);
  expect((await engine.queryFilterOptions({ ...rated, excludeVirtualCopies: false }))
    .suspectedClockResetCount).toBe(4);
  const historic = { ...videos, years: [1904] };
  expect(await engine.queryFilterCount(historic)).toBe(2);
  expect((await engine.queryFilterOptions(historic)).suspectedClockResetCount).toBe(1);
  expect(await engine.queryFilterCount({ ...historic, includeSuspectedClockResets: true })).toBe(3);
  expect((await engine.queryFilterOptions({ ...included, yearFrom: 1971 }))
    .suspectedClockResetCount).toBe(0);
  expect((await engine.queryFilterOptions(defaults)).suspectedClockResetCount).toBe(0);
});

it('updates media and checkbox counts from one distribution when both opt-ins overlap', async () => {
  const applied = { ...defaults, ratings: [5], fileFormats: ['RAW'] };
  const { mediaFacetRows } = await engine.queryFilterOptions(applied);
  const videoDraft = { ...applied, media: 'videos' as const, fileFormats: ['VIDEO'] };

  for (const [includeSuspectedClockResets, excludeVirtualCopies, matching, resetCount, copyCount] of [
    [false, true, 0, 3, 0],
    [false, false, 0, 4, 0],
    [true, true, 3, 3, 1],
    [true, false, 4, 4, 1],
  ] as const) {
    const filters = { ...videoDraft, includeSuspectedClockResets, excludeVirtualCopies };
    const counts = deriveMediaCounts(mediaFacetRows, filters);
    expect(counts.mediaCounts).toEqual({ photos: 0, videos: matching, all: matching });
    expect(counts.suspectedClockResetCount).toBe(resetCount);
    expect(counts.virtualCopyCount).toBe(copyCount);
    expect(counts.fileFormats).toEqual(expect.arrayContaining([
      { value: 'RAW', count: 0 },
      { value: 'VIDEO', count: matching },
      { value: UNKNOWN_VIDEO_FORMAT, count: matching },
    ]));
    expect(await engine.queryFilterCount(filters)).toBe(matching);
  }

  const selected = { ...videoDraft, includeSuspectedClockResets: true };
  expect(deriveMediaCounts(mediaFacetRows, { ...selected, fileFormats: ['RAW'] })).toMatchObject({
    mediaCounts: { photos: 0, videos: 0, all: 0 },
    suspectedClockResetCount: 0,
    virtualCopyCount: 0,
  });
  const none = deriveMediaCounts(mediaFacetRows, { ...selected, fileFormatsMatchNone: true });
  expect(none.mediaCounts).toEqual({ photos: 0, videos: 0, all: 0 });
  expect(none.fileFormats).toEqual(expect.arrayContaining([
    { value: 'VIDEO', count: 3 },
    { value: UNKNOWN_VIDEO_FORMAT, count: 3 },
  ]));
});

it('previews invalid dates and clock resets from the same distribution', async () => {
  const { mediaFacetRows } = await engine.queryFilterOptions(defaults);
  for (const [excludeInvalidDates, includeSuspectedClockResets, photos, videos, resetCount, invalidDateCount, copyCount] of [
    [true, false, 2, 6, 5, 7, 0],
    [true, true, 2, 11, 5, 2, 1],
    [false, false, 3, 12, 0, 7, 1],
  ] as const) {
    const draft = {
      ...defaults,
      media: 'all' as const,
      excludeVirtualCopies: false,
      excludeInvalidDates,
      includeSuspectedClockResets,
    };
    expect(deriveMediaCounts(mediaFacetRows, draft)).toMatchObject({
      mediaCounts: { photos, videos, all: photos + videos },
      suspectedClockResetCount: resetCount,
      invalidDateCount,
      virtualCopyCount: copyCount,
    });
    expect(await engine.queryFilterCount(draft)).toBe(photos + videos);
  }
});

it('keeps date bounds when the draft includes invalid dates', async () => {
  const applied = {
    ...defaults, media: 'all' as const, dateFrom: '1970-01-01', dateTo: '1970-01-01',
  };
  const { mediaFacetRows } = await engine.queryFilterOptions(applied);
  const draft = { ...applied, excludeInvalidDates: false };
  expect(deriveMediaCounts(mediaFacetRows, draft)).toMatchObject({
    mediaCounts: { photos: 1, videos: 6, all: 7 },
    invalidDateCount: 3,
    virtualCopyCount: 1,
    suspectedClockResetCount: 0,
  });
  expect(await engine.queryFilterCount(draft)).toBe(7);
});

it('applies the clock reset choice to culling and editing totals', async () => {
  expect((await engine.queryDevelopStats(videos)).total).toBe(6);
  expect((await engine.queryDevelopStats(included)).total).toBe(10);
  expect(await engine.queryCullingKpis(videos)).toMatchObject({
    totalShots: 6, virtualCopies: 0, totalIncludingVirtualCopies: 6,
  });
  expect(await engine.queryCullingKpis(included)).toMatchObject({
    totalShots: 10, virtualCopies: 1, totalIncludingVirtualCopies: 11,
  });
});
