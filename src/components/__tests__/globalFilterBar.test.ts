import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createEmptyFilterOptions } from '../../lib/duckdbEngine';
import { createDefaultFilters } from '../../lib/sqlQueryBuilder';
import type { GlobalFilters } from '../../types/photo';
import { GlobalFilterBar } from '../GlobalFilterBar';
import { selectionScope } from '../filterDescriptions';

function render(filters: Partial<GlobalFilters>) {
  return renderToStaticMarkup(createElement(GlobalFilterBar, {
    revision: 1,
    countsStatus: 'ready',
    filters: { ...createDefaultFilters(), ...filters },
    options: createEmptyFilterOptions(),
    onChange: () => {},
    onOpenSelectionDialog: () => {},
  }));
}

it('keeps inclusions in one Media selection without extra filter rows', () => {
  expect(render({})).toContain('No active filters');
  expect(render({ excludeVirtualCopies: false })).toContain('Media: Photos only · Virtual copies');
  const both = render({ media: 'all', excludeVirtualCopies: false, includeSuspectedClockResets: true });
  expect(both).toContain('Media: Photos + Videos · Virtual copies · Clock resets');
  expect(both).toContain('1 active filter');
  expect(both).not.toContain('filter-chips');
  expect(both).not.toContain('1 Jan 1970');
  const invalid = render({ excludeInvalidDates: false });
  expect(invalid).toContain('Media: Invalid dates');
  expect(invalid).toContain('1 active filter');
});

it('summarizes file formats, shoots, and tags in their pickers without extra filter rows', () => {
  const active = render({
    fileFormats: ['RAW'], shootNames: ['West', 'Root'], ratings: [5], keywords: ['Travel', 'Coast'], collection: 'Portfolio',
  });
  expect(active).toContain('Media: RAW · 2 shoots: Root');
  expect(active).toContain('Ratings &amp; Tags: 5 ★ · 2 keywords: Coast · Collection: Portfolio');
  expect(active).toContain('2 active filters');
  expect(active).not.toContain('filter-chips');
});

it('shows each global filter in one panel with one summary and a reset action', () => {
  // Exercise each field separately so another active choice cannot mask a missing one.
  const panels: Record<string, Partial<GlobalFilters>> = {
    Dates: {
      yearFrom: 2020, yearTo: 2025, years: [2021, 2023],
      dateFrom: '2020-01-02', dateTo: '2025-12-30', datePreset: 'last_12_months',
    },
    'Camera Specs': {
      sensorFormats: ['Full Frame'], sensorFormatsMatchNone: true,
      cameraTypes: ['DSLR'], cameraTypesMatchNone: true,
      cameraMounts: ['EF'], cameraMountsMatchNone: true,
    },
    'Camera Models': {
      cameras: ['X'], cameraBrands: ['A'], excludedCameras: ['X'], camerasMatchNone: true,
    },
    'Lens Specs': {
      lensTypes: ['Prime'], lensTypesMatchNone: true,
      lensSpeedClasses: ['Fast'], lensSpeedClassesMatchNone: true,
      lensApertureTypes: ['Constant'], lensApertureTypesMatchNone: true,
      lensFocalClasses: ['Wide'], lensFocalClassesMatchNone: true,
      lensFocalCoverages: ['Wide'], lensFocalCoveragesMatchNone: true,
      lensTraits: ['Macro'], lensTraitsMatchNone: true,
      focalLength35mmBuckets: ['50–69 mm'], focalLength35mmBucketsMatchNone: true,
      focalLengthBucket: '50–69 mm',
    },
    Lenses: { lenses: ['Y'], lensBrands: ['B'], excludedLenses: ['Y'], lensesMatchNone: true },
    Exposure: {
      apertureBuckets: ['f/4'], apertureBucketsMatchNone: true,
      isoBuckets: ['100'], isoBucketsMatchNone: true,
      shutterBuckets: ['1/250'], shutterBucketsMatchNone: true,
    },
    Locations: {
      countries: ['Japan'], countriesMatchNone: true, gps: 'with_gps', includeOfflineGps: false,
      cities: ['Tokyo'], citiesMatchNone: true,
      locationBounds: { minLat: 1, maxLat: 2, minLon: 3, maxLon: 4 },
    },
    'Ratings & Tags': {
      minRating: 3, ratings: [5], ratingsMatchNone: true,
      pick: 'picked', picks: ['picked', 'rejected'], picksMatchNone: true,
      colorLabels: ['Red'], colorLabelsMatchNone: true, keywords: ['Travel'], collection: 'Print',
    },
    Edits: {
      editStatus: 'edited', editFeatures: ['masks'], editFeaturesMatchNone: true, onlyHdr: true, onlyBw: true,
      developKpis: ['cropped'],
    },
    Media: {
      media: 'videos', excludeInvalidDates: false, excludeVirtualCopies: false, includeSuspectedClockResets: true,
      fileFormats: ['MP4'], fileFormatsMatchNone: true, shootNames: ['London'],
    },
  };
  const fields = Object.values(panels).flatMap(values => Object.keys(values));
  expect(fields.sort()).toEqual(Object.keys(createDefaultFilters()).sort());

  for (const [panel, values] of Object.entries(panels)) {
    const expectedLabel = renderToStaticMarkup(panel.toLowerCase());
    for (const [key, value] of Object.entries(values)) {
      const filters = key === 'includeSuspectedClockResets' ? { media: 'videos' as const } : {};
      const html = render({ ...filters, [key]: value });
      const resets = [...html.matchAll(/aria-label="Reset ([^"]+) filter"/g)].map(match => match[1]);
      expect(resets, key).toEqual([expectedLabel]);
      expect(html, key).toContain('1 active filter</strong>');
      expect(html, key).not.toContain('filter-chips');
    }
  }
});

it('describes saved selection scope with the same labels as the active filters', () => {
  const filters = {
    ...createDefaultFilters(), years: [2023], isoBuckets: ['≤100'], countries: ['Japan', 'France'],
    ratings: [5], pick: 'picked' as const, cameraBrands: ['Sony'], excludedCameras: ['Cyber-shot'],
    editFeatures: ['masks' as const], sensorFormats: ['Full Frame'], lensTypes: ['Zoom'],
  };
  const bar = render(filters);
  const scope = selectionScope(filters);
  for (const summary of ['2023', 'ISO ≤100', '2 countries', '5 ★ · Picked', 'Sony · 1 excluded',
    'Masks', 'Full Frame', 'Zoom']) {
    expect(bar).toContain(summary);
    expect(scope).toContain(summary);
  }
});
