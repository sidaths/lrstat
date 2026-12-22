import { beforeAll, expect, it } from 'vitest';
import { normalizeCatalogRow, type CatalogLookups } from '../../workers/lrcatSql';
import { catalogRow } from '../../workers/__tests__/catalogRow';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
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
  encoder.append(row(7, '1904-01-01T00:00'));
  encoder.append(row(8, '1970-02-30T00:00'));

  // Only these videos have an explicit local midnight on the epoch date.
  encoder.append(row(9, '1970-01-01T00:00', 5));
  encoder.append(row(10, '1970-01-01 00:00:00.000+05:30', 4));
  encoder.append(row(11, '1970-01-01T00:00:00Z', 5, 'VIDEO', 9));
  // Some snapshots kept the original timestamp but cleared all date fields.
  encoder.append({
    ...row(12, '1970-01-01T00:00', 5),
    date_valid: false, year: null, month: null, day: null, hour: null, day_of_week: null,
  });
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('keeps historical photos and only omits videos at the exact local epoch', async () => {
  expect(await engine.querySummaryKpis(defaults)).toMatchObject({
    totalShots: 2, shootingDays: 2, minYear: 1948, maxYear: 1970,
  });
  expect(await engine.querySummaryKpis(videos)).toMatchObject({
    totalShots: 4, shootingDays: 2, minYear: 1970, maxYear: 1970,
  });
  expect(await engine.queryFilterCount({ ...videos, media: 'all' })).toBe(6);
  expect(await engine.queryFilterCount({
    ...defaults, media: 'all', excludeInvalidDates: false, excludeVirtualCopies: false,
  })).toBe(12);
});

it('restores midnight in Explorer without adding clocks to date-only entries', async () => {
  const hours = {
    chartType: 'bar', xDim: 'hour', yDim: 'month', breakdownDim: 'none',
    metric: 'count', topN: 10, sortOrder: 'dim_asc', hideUnknown: false,
  } as const;
  for (const [filters, midnight] of [[videos, 2], [included, 5]] as const) {
    const rows = await engine.queryExplorer(hours, filters);
    expect(rows.map(r => [r.x_val, r.row_count])).toEqual([
      ['00:00', midnight], ['01:00', 1], ['Unknown', 1],
    ]);
  }
  expect(await engine.querySummaryKpis({ ...included, minRating: 4 })).toMatchObject({
    totalShots: 3, shootingDays: 1, minYear: 1970, maxYear: 1970,
  });
});

it('reports only the videos the switch can change, even for an empty result', async () => {
  for (const filters of [videos, included]) {
    const options = await engine.queryFilterOptions(filters);
    const count = await engine.queryFilterCount(filters);
    expect(options.suspectedClockResetCount).toBe(3);
    expect(options.mediaCounts).toEqual({ videos: count, photos: 2, all: count + 2 });
    expect(options.totalCount).toBe(count + 2);
    expect(options.ratingCounts[5]).toBe(filters === included ? 2 : 0);
  }
  const rated = { ...videos, ratings: [5] };
  expect(await engine.queryFilterCount(rated)).toBe(0);
  expect((await engine.queryFilterOptions(rated)).suspectedClockResetCount).toBe(2);
  expect((await engine.queryFilterOptions({ ...rated, excludeVirtualCopies: false }))
    .suspectedClockResetCount).toBe(3);
  expect((await engine.queryFilterOptions({ ...included, yearFrom: 1971 }))
    .suspectedClockResetCount).toBe(0);
  expect((await engine.queryFilterOptions(defaults)).suspectedClockResetCount).toBe(0);
});

it('keeps the copy denominator and the 1904 exclusion separate from the opt-in', async () => {
  expect((await engine.queryDevelopStats(videos)).total).toBe(4);
  expect((await engine.queryDevelopStats(included)).total).toBe(7);
  expect(await engine.queryCullingKpis(videos)).toMatchObject({
    totalShots: 4, virtualCopies: 0, totalIncludingVirtualCopies: 4,
  });
  expect(await engine.queryCullingKpis(included)).toMatchObject({
    totalShots: 7, virtualCopies: 1, totalIncludingVirtualCopies: 8,
  });
});
