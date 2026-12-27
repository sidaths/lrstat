import { beforeAll, describe, expect, it } from 'vitest';
import type { GpsViewportBounds } from '../../types/photo';
import { normalizeCatalogRow, type CatalogLookups } from '../../workers/lrcatSql';
import { catalogRow } from '../../workers/__tests__/catalogRow';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { lookupCountryMatch } from '../geoLookup';
import { preloadTestCountryLookup } from './atlasFixture';
import { clipEChartsViewportBounds, padBounds } from '../gpsMapUtils';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { WORLD_PHOTO_MAP } from '../mapConfig';
import { TOP_COUNTRIES_CONFIG } from '../../components/dashboards/dashboardChartViews';
import { openAnalyticsCatalog } from './analyticsHarness';

const lookups: CatalogLookups = {
  cameras: new Map(), cameraSNs: new Map(), lenses: new Map(),
  countries: new Map([[1, 'Fiji']]), isoCountryCodes: new Map(), states: new Map(),
  cities: new Map(), subLocations: new Map(), folders: new Map(), rootFolders: new Map(),
  keywordsByImage: new Map(), collectionsByImage: new Map(), faceCountsByImage: new Map(),
  videoDurationsByImage: new Map(),
};

function photo(id: number, lat: number | null, lon: number | null, {
  flag = true, offline = false, country = null as number | null,
} = {}) {
  const row = catalogRow({
    id_local: id, captureTime: '2024-06-15T10:00:00', fileFormat: 'RAW', rating: 3, pick: 0,
    hasGPS: Number(flag), gpsLatitude: lat, gpsLongitude: lon, countryRef: country,
  });
  return normalizeCatalogRow(row, lookups, offline);
}

it('preserves location evidence while filtering all GPS-inferred countries together', async () => {
  await preloadTestCountryLookup();
  const encoder = createPhotoArrowAccumulator();
  const land = photo(1, 51.5074, -0.1278, { offline: true });
  const coast = photo(2, 50.75, -0.14, { offline: true });
  const supplied = photo(3, 50.75, -0.14, { offline: true, country: 1 });
  const ocean = photo(4, 25, -40, { offline: true });
  expect.soft(land).toMatchObject({ country_raw: 'United Kingdom', location_source: 'gps_polygon' });
  expect.soft(coast).toMatchObject({ country_raw: 'United Kingdom', location_source: 'gps_coastal' });
  expect(supplied).toMatchObject({ country_raw: 'Fiji', location_source: 'lightroom' });
  expect(ocean).toMatchObject({ country_raw: 'Unknown', location_source: 'none' });

  for (const entry of [land, coast, supplied, ocean]) encoder.append(entry);
  // An existing snapshot can record inference without saying how it was done.
  encoder.append({ ...land, id: 5, location_source: 'offline_gps' });
  // @ts-expect-error A restored mixed snapshot can contain a null source.
  encoder.append({ ...photo(6, null, null), location_source: null });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const filters = createDefaultFilters();
    const rows = await engine.queryExplorer({
      chartType: 'pie', xDim: 'location_source', yDim: 'month', breakdownDim: 'none',
      metric: 'count', topN: 6, sortOrder: 'dim_asc', hideUnknown: false,
    }, filters);
    expect(rows.map(r => [r.x_val, r.row_count])).toEqual([
      ['Included in Lightroom', 1], ['GPS polygon match', 1], ['GPS coastal estimate', 1],
      ['Filled by LRStat', 1], ['No Location Name', 1], ['Unknown', 1],
    ]);
    expect(await engine.queryLocationStats(filters)).toMatchObject({
      total: 6, withGps: 5, offlineGpsFilled: 3, lightroomLocations: 1, noLocationName: 1,
    });
    const excluded = { ...filters, includeOfflineGps: false };
    expect((await engine.queryFilterOptions(excluded)).gpsCounts.offlineGps).toBe(3);
    expect(await engine.queryLocationStats(excluded)).toMatchObject({
      total: 3, withGps: 2, offlineGpsFilled: 0, lightroomLocations: 1, noLocationName: 1,
    });
  } finally {
    close();
  }
});

it('shares the full country population with the top 18 ranked bars', async () => {
  const encoder = createPhotoArrowAccumulator();
  for (let country = 1; country <= 60; country++) {
    encoder.append({
      ...photo(country, null, null),
      country_raw: `Country ${String(country).padStart(2, '0')}`,
    });
  }
  encoder.append({ ...photo(61, null, null), country_raw: 'Country 60' });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const filters = createDefaultFilters();
    const full = await engine.queryExplorer(WORLD_PHOTO_MAP, filters);
    const ranking = await engine.queryExplorer(TOP_COUNTRIES_CONFIG, filters);
    expect(full).toHaveLength(60);
    expect(full.slice(0, 18)).toEqual(ranking);
    expect(ranking).toHaveLength(18);
    expect(ranking[0]).toMatchObject({ x_val: 'Country 60', row_count: 2 });
    expect(ranking.at(-1)).toMatchObject({ x_val: 'Country 17', row_count: 1 });
    expect(full[18]).toMatchObject({ x_val: 'Country 18', row_count: 1 });
  } finally {
    close();
  }
});

it('counts tagged entries and capture days independently of country and GPS coverage', async () => {
  const encoder = createPhotoArrowAccumulator();
  for (const entry of [
    { ...photo(1, 1, 1), country_raw: 'unknown', city: ' Harbour ' },
    { ...photo(2, 1, 1), country_raw: 'unknown', city: '\tUNKNOWN\t' },
    { ...photo(3, null, null), country_raw: 'Canada', city: 'Harbour', capture_time: '2024-06-16T12:00:00' },
    { ...photo(4, null, null), country_raw: 'Austria', city: '\n', capture_time: '2024-06-16T12:30:00' },
    { ...photo(5, 1, 1), city: 'Port', capture_time: '2024-02-30T10:00:00' },
  ]) encoder.append(entry);
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const filters = createDefaultFilters();
    expect(await engine.queryLocationStats(filters)).toMatchObject({
      total: 4, withCity: 2, citiesCount: 1, countriesCount: 2, shootingDays: 2, gpsDays: 1,
    });
    expect(await engine.querySummaryKpis(filters)).toMatchObject({ citiesCount: 1 });
    const rank = (xDim: 'city' | 'country') => engine.queryExplorer({
      chartType: 'hbar', xDim, yDim: 'month', breakdownDim: 'none',
      metric: 'count', topN: 10, sortOrder: 'metric_desc', hideUnknown: true,
    }, filters);
    expect((await rank('city')).map(r => [r.x_val, r.row_count])).toEqual([['Harbour', 2]]);
    expect((await rank('country')).map(r => r.x_val)).toEqual(['Austria', 'Canada']);
    expect(await engine.queryLocationStats({ ...filters, excludeInvalidDates: false })).toMatchObject({
      total: 5, withCity: 3, citiesCount: 2, shootingDays: 2, gpsDays: 1,
    });
    expect(await engine.queryLocationStats({ ...filters, gps: 'without_gps' })).toMatchObject({
      total: 2, withCity: 1, shootingDays: 1, gpsDays: 0,
    });
    expect(await engine.queryLocationStats({ ...filters, countries: ['Fiji'] })).toMatchObject({
      total: 0, withCity: 0, citiesCount: 0, shootingDays: 0, gpsDays: 0,
    });
  } finally {
    close();
  }
});

it('labels GPS cells only from locations shared by the whole group', async () => {
  const encoder = createPhotoArrowAccumulator();
  let id = 0;
  function cell(lon: number, places: [country: string, city: string][]) {
    for (const [country_raw, city] of places) {
      encoder.append({ ...photo(++id, 49, lon), country_raw, city });
    }
  }
  // The same city name on either side of a border denotes two places.
  cell(1, [['Canada', 'Bridge'], ['United States', 'Bridge'], ['United States of America', 'Bridge']]);
  // Counts and coordinates must weight repeated places by their photo count.
  encoder.append({ ...photo(++id, 49.5, 1.5), country_raw: 'Canada', city: 'Bridge' });
  cell(2, [['England', ' London '], ['United Kingdom', 'London'], ['United Kingdom', 'Oxford']]);
  cell(3, [['Canada', 'North'], ['Canada', '   '], ['Canada', 'Unknown']]);
  cell(4, [['Canada', 'North'], ['Unknown', '']]);
  cell(5, [['', 'Harbour'], ['Unknown', 'Harbour']]);
  cell(6, [['Canada', 'North'], ['United States', '']]);
  cell(7, [['Canada', 'North'], ['United States', 'North'], ['unknown', ' UNKNOWN ']]);
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const filters = createDefaultFilters();
    const options = { gridStepDeg: 1 };
    const result = await engine.queryGpsPoints(filters, options);
    expect(result.totalPhotosInView).toBe(id);
    expect(result.points[0].cnt).toBe(4);
    expect(result.points.sort((a, b) => a.lon - b.lon)).toEqual([
      { lat: 49.125, lon: 1.125, cnt: 4, country: 'Unknown', city: '', countryCount: 2, cityCount: 2 },
      { lat: 49, lon: 2, cnt: 3, country: 'United Kingdom', city: '', cityCount: 2 },
      { lat: 49, lon: 3, cnt: 3, country: 'Canada', city: '' },
      { lat: 49, lon: 4, cnt: 2, country: 'Unknown', city: '', hasUnknownCountry: true },
      { lat: 49, lon: 5, cnt: 2, country: 'Unknown', city: 'Harbour' },
      { lat: 49, lon: 6, cnt: 2, country: 'Unknown', city: '', countryCount: 2 },
      { lat: 49, lon: 7, cnt: 3, country: 'Unknown', city: '', countryCount: 2, cityCount: 2, hasUnknownCountry: true },
    ]);
    const us = await engine.queryGpsPoints({ ...filters, countries: ['United States'] }, options);
    expect(us.points).toContainEqual({ lat: 49, lon: 1, cnt: 2, country: 'United States', city: 'Bridge' });
  } finally {
    close();
  }
});

describe('GPS analytics across the antimeridian', () => {
  const defaults = createDefaultFilters();
  const wrapped: GpsViewportBounds = { minLat: -20, maxLat: 20, minLon: 170, maxLon: -170 };
  let engine: DuckDbEngine;

  beforeAll(async () => {
    await preloadTestCountryLookup();
    const encoder = createPhotoArrowAccumulator();
    [
      photo(1, -20, 170), // South and west edges
      photo(2, 20, -170), // North and east edges
      photo(3, -17.75, 178.45, { offline: true }), // Inferred from land in Fiji
      photo(4, -16, 180), // Both encodings of the antimeridian are valid
      photo(5, -16, -180, { country: 1 }),
      photo(6, 0, 169),
      photo(7, 0, -169),
      photo(8, 21, -175),
      photo(9, null, 179, { country: 1 }),
      photo(10, 0, 0, { flag: false }), // Lightroom's absent-GPS placeholder
      photo(11, 0, 0), // Explicitly recorded GPS at the same coordinate
      { ...photo(12, 0, 181), lat: 0, lon: 181, has_gps: true }, // Older saved entry
    ].forEach(row => encoder.append(row));
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    return catalog.close;
  });

  it('agrees between the map viewport, applied filter and dashboard at both inclusive edges', async () => {
    const filters = { ...defaults, locationBounds: wrapped };
    const map = await engine.queryGpsPoints(defaults, { bounds: wrapped, gridStepDeg: 0.1 });
    expect(map.totalPhotosInView).toBe(5);
    expect(map.points.map(point => Math.round(point.lon)).sort((a, b) => a - b))
      .toEqual([-180, -170, 170, 178, 180]);
    expect(await engine.queryFilterCount(filters)).toBe(5);
    expect((await engine.querySummaryKpis(filters)).totalShots).toBe(5);
    expect(await engine.queryLocationStats(filters)).toMatchObject({
      total: 5, withGps: 5, withoutGps: 0, gpsDays: 1, shootingDays: 1,
    });
    expect((await engine.queryGpsPoints(filters)).totalPhotosInView).toBe(5);
    expect((await engine.queryGpsPoints(filters, {
      bounds: { ...wrapped, minLon: -178, maxLon: -160 },
    })).totalPhotosInView).toBe(1);
  });

  it('matches either stored date-line longitude when it lies on a viewport edge', async () => {
    for (const bounds of [
      { ...wrapped, minLon: 179, maxLon: 180 },
      { ...wrapped, minLon: -180, maxLon: -179 },
    ]) {
      expect((await engine.queryGpsPoints(defaults, { bounds })).totalPhotosInView).toBe(2);
      expect(await engine.queryFilterCount({ ...defaults, locationBounds: bounds })).toBe(2);
    }
  });

  it('matches the offline map’s single visible world and excludes its blank margins', async () => {
    const eastEdge = clipEChartsViewportBounds(170, -20, 210, 20);
    const westEdge = clipEChartsViewportBounds(-210, -20, -170, 20);
    const blank = clipEChartsViewportBounds(181, -20, 210, 20);
    for (const [bounds, total] of [[eastEdge, 4], [westEdge, 3], [blank, 0]] as const) {
      expect((await engine.queryGpsPoints(defaults, { bounds })).totalPhotosInView).toBe(total);
      expect(await engine.queryFilterCount({ ...defaults, locationBounds: bounds })).toBe(total);
    }
  });

  it('counts precise viewport membership when clusters are loaded for a padded area', async () => {
    const viewport = { ...wrapped, minLat: -16, maxLat: 20, minLon: 175, maxLon: -170 };
    const options = { bounds: padBounds(viewport), countBounds: viewport };
    const result = await engine.queryGpsPoints(defaults, options);
    expect(result.points.reduce((total, point) => total + point.cnt, 0)).toBeGreaterThan(3);
    const dates = { minDate: '2024-06-15', maxDate: '2024-06-15' };
    expect(result).toMatchObject({ totalPhotosInView: 3, ...dates });
    expect(await engine.queryGpsViewSummary(defaults, viewport)).toEqual({ total: 3, ...dates });
  });

  it('distinguishes mappable coordinates from Lightroom location names and GPS placeholders', async () => {
    expect((await engine.queryGpsPoints(defaults)).totalPhotosInView).toBe(9);
    expect(await engine.queryLocationStats(defaults)).toMatchObject({
      total: 12, withGps: 9, withoutGps: 3, lightroomLocations: 2, offlineGpsFilled: 1,
    });
    const withoutGps = { ...defaults, gps: 'without_gps' as const };
    expect(await engine.queryFilterCount(withoutGps)).toBe(3);
    expect((await engine.queryGpsPoints(withoutGps)).points).toEqual([]);
    expect(await engine.queryFilterCount({ ...withoutGps, locationBounds: wrapped })).toBe(0);
    expect(await engine.queryFilterCount({ ...defaults, locationBounds: wrapped, includeOfflineGps: false })).toBe(4);
  });

  it('infers names from local land or nearby coast and leaves open ocean unnamed', () => {
    expect(lookupCountryMatch(-17.75, 178.45)?.country).toBe('Fiji');
    expect(lookupCountryMatch(-16.82, -179.99)?.country).toBe('Fiji');
    expect(lookupCountryMatch(50.75, -0.14)?.country).toBe('United Kingdom');
    expect(lookupCountryMatch(0, 179)).toBeNull();
    expect(photo(20, -17.75, 178.45, { offline: false })).toMatchObject({
      has_gps: true, country_raw: 'Unknown', location_source: 'none',
    });
    expect(photo(21, -17.75, 178.45, { country: 1, offline: true })).toMatchObject({
      country_raw: 'Fiji', location_source: 'lightroom',
    });
    expect(photo(22, 0, 181, { offline: true })).toMatchObject({
      has_gps: false, lat: null, lon: null, location_source: 'none',
    });
  });
});

it('reports GPS view date bounds respecting viewport bounds and filters', async () => {
  const dated = (id: number, lat: number, lon: number, captureTime: string | null, rating = 0) =>
    normalizeCatalogRow(
      catalogRow({
        id_local: id,
        captureTime,
        fileFormat: 'RAW',
        rating,
        pick: 0,
        hasGPS: 1,
        gpsLatitude: lat,
        gpsLongitude: lon,
      }),
      lookups,
      false
    );
  const encoder = createPhotoArrowAccumulator();
  encoder.append(dated(1, 35.6, 139.7, '2019-07-01T10:00:00', 5));
  encoder.append(dated(2, 35.7, 139.8, '2024-03-14T10:00:00', 2));
  encoder.append(dated(3, 48.8, 2.3, '2025-10-31T10:00:00', 5));
  encoder.append(dated(4, 35.8, 139.9, null, 5));
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const defaults = createDefaultFilters();
    expect(await engine.queryGpsViewSummary(defaults)).toEqual({
      total: 3, minDate: '2019-07-01', maxDate: '2025-10-31',
    });
    const includeUndated = { ...defaults, excludeInvalidDates: false };
    expect(await engine.queryGpsViewSummary(includeUndated)).toEqual({
      total: 4, minDate: '2019-07-01', maxDate: '2025-10-31',
    });
    const allPoints = await engine.queryGpsPoints(includeUndated);
    expect(allPoints).toMatchObject({
      totalPhotosInView: 4, minDate: '2019-07-01', maxDate: '2025-10-31',
    });

    const tokyo: GpsViewportBounds = { minLat: 35, maxLat: 36, minLon: 139, maxLon: 140 };
    expect(await engine.queryGpsViewSummary(includeUndated, tokyo)).toEqual({
      total: 3, minDate: '2019-07-01', maxDate: '2024-03-14',
    });
    const padded = await engine.queryGpsPoints(includeUndated, {
      bounds: { minLat: 30, maxLat: 55, minLon: 0, maxLon: 145 },
      countBounds: tokyo,
    });
    expect(padded).toMatchObject({
      totalPhotosInView: 3, minDate: '2019-07-01', maxDate: '2024-03-14',
    });

    const highRated = { ...includeUndated, minRating: 5 };
    expect(await engine.queryGpsViewSummary(highRated, tokyo)).toEqual({
      total: 2, minDate: '2019-07-01', maxDate: '2019-07-01',
    });
    const empty = await engine.queryGpsViewSummary(
      includeUndated,
      { minLat: -10, maxLat: -5, minLon: -10, maxLon: -5 }
    );
    expect(empty).toEqual({ total: 0, minDate: null, maxDate: null });
  } finally {
    close();
  }
});
