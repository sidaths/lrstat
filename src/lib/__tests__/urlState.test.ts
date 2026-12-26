import { expect, it } from 'vitest';
import { DEFAULT_VIEW_LABELS, selectChartView } from '../chartViews';
import {
  createNavigation, explorerPanelKey, filterKey, formatHash, formatViewLinkHash,
  parseUrlState, readSelectionFilters, type NavigationState,
} from '../urlState';
import { chartIssue, configureExplorer, editExplorer } from '../explorerRules';
import { editExplorerChartType } from '../explorerSubjects';
import { createDefaultFilters } from '../sqlQueryBuilder';

function roundTrip(hash: string) {
  const { state, warning } = parseUrlState(hash);
  expect(warning).toBe(false);
  expect(formatHash(state)).toBe(hash);
  return state;
}

it('keeps heatmap axis limits and sort order independent across named views and legacy links', () => {
  const source = parseUrlState('#/explorer?e.type=heatmap&e.x=city&e.y=year&e.sort=metric_desc').state;
  expect(source.explorer.heatmapXOrder).toBeUndefined();
  expect(source.explorer.heatmapYLimit).toBeUndefined();
  const state = createNavigation();
  state.tab = 'explorer';
  state.explorer = {
    ...source.explorer, chartType: 'heatmap', xDim: 'city', yDim: 'year',
    heatmapXLimit: 12, heatmapYLimit: 4, heatmapXOrder: 'metric_desc', heatmapYOrder: 'dim_desc',
    viewSwitch: {
      active: 0, labels: ['Popular cities', 'Recent models'],
      alternates: [{ ...source.explorer, chartType: 'heatmap', xDim: 'camera', yDim: 'year', heatmapYLimit: 7 }],
    },
  };
  const { explorer } = roundTrip(formatHash(state));
  expect(explorer).toMatchObject({
    heatmapXLimit: 12, heatmapYLimit: 4, heatmapXOrder: 'metric_desc', heatmapYOrder: 'dim_desc',
  });
  const alternate = selectChartView(explorer, 1);
  expect(alternate.heatmapYLimit).toBe(7);
  expect(alternate.heatmapXLimit).toBeUndefined();
  expect(alternate.heatmapYOrder).toBeUndefined();
});

it('defaults new doughnuts to Top 10 and Other while keeping legacy limits', () => {
  const legacy = roundTrip('#/explorer?e.type=pie&e.x=city&e.top=all');
  expect(legacy.explorer.topMode).toBe('all');
  expect(legacy.explorer.pieRemainder).toBeUndefined();
  const source = roundTrip('#/explorer?e.type=bar&e.x=city&e.by=none');
  const created = editExplorerChartType(source.explorer, 'pie');
  const restored = roundTrip(formatHash({ ...legacy, explorer: created })).explorer;
  expect(restored).toMatchObject({ topN: 10, pieRemainder: true, sortOrder: 'metric_desc' });
  expect(restored.topMode).not.toBe('all');
  const timeline = editExplorerChartType({ ...source.explorer, xDim: 'year_month' }, 'pie');
  expect(timeline).toMatchObject({ xTopN: 10, pieRemainder: true, sortOrder: 'metric_desc' });
  const olderTimeline = roundTrip('#/explorer?e.type=pie&e.x=year_month');
  expect(olderTimeline.explorer.xTopN).toBeUndefined();
  const fromMean = editExplorerChartType({ ...source.explorer, metric: 'avg_iso' }, 'pie');
  expect(editExplorer(fromMean, { metric: 'count' })).toMatchObject({ topN: 10, pieRemainder: true });
});

it.each([
  ['e.type=bar&e.x=camera&e.by=lens&e.top=6&e.xtop=3', { topN: 3 }],
  ['e.type=bar&e.x=camera&e.by=lens&e.top=6&e.xtop=70p', { topMode: 'percentile', topPercentile: 70 }],
  ['e.type=bar&e.x=city&e.by=none&e.top=all', { topMode: 'all' }],
  ['e.type=bar&e.x=year&e.by=camera&e.xtop=3', { xTopN: 3 }],
  ['e.type=scatter&e.x=year_month&e.top=3', { xTopN: 3 }],
] as const)('retains an explicit doughnut source limit from %s', (fields, limit) => {
  const { explorer } = parseUrlState('#/explorer?' + fields + '&e.sort=dim_desc').state;
  const converted = editExplorerChartType(explorer, 'pie');
  expect(converted).toMatchObject({ ...limit, sortOrder: 'dim_desc' });
  expect(converted.pieRemainder).toBeUndefined();
});

it('keeps an explicitly chosen Top 10 as a limit without adding Other', () => {
  const { explorer } = roundTrip('#/explorer?e.type=bar&e.x=city&e.by=none&e.top=all');
  const chosen = editExplorer(explorer, { topMode: 'count' });
  const converted = editExplorerChartType(chosen, 'pie');
  expect(converted).toMatchObject({ topMode: 'count', topN: 10, sortOrder: 'dim_asc' });
  expect(converted.pieRemainder).toBeUndefined();
});

it('uses only fragments and keeps the default overview clean', () => {
  expect(roundTrip('')).toEqual(createNavigation());
  expect(roundTrip('#/gear').tab).toBe('gear');
  expect(roundTrip('#/overview?sample=1').sample).toBe(true);
  expect(formatHash(parseUrlState('#gear?country=Japan&country=Iceland,Japan').state))
    .toBe('#/gear?country=Iceland,Japan');
});

it('round-trips cities in current and saved selections, including explicit none', () => {
  const state = roundTrip("#/travel?country=Japan&city=Ann's+Town,Tokyo%2C+JP");
  expect(state.filters.cities).toEqual(["Ann's Town", 'Tokyo, JP']);
  expect(readSelectionFilters(filterKey(state.filters))).toEqual(state.filters);
  const none = roundTrip('#/travel?none=city').filters;
  expect(none.citiesMatchNone).toBe(true);
  expect(readSelectionFilters(filterKey(none))).toEqual(none);
});

it('keeps relative dates through URL and saved filter round trips', () => {
  const { filters } = roundTrip('#/overview?d.preset=last_12_months&country=Japan');
  expect(filters).toMatchObject({ datePreset: 'last_12_months', dateFrom: null, dateTo: null });
  expect(readSelectionFilters(filterKey(filters))).toEqual(filters);
  expect(readSelectionFilters('d.preset=last_fortnight')).toBeNull();
  expect(readSelectionFilters('d.preset=last_year&y=2025')).toBeNull();
});

it('keeps Develop KPI filters alongside independent Edits choices', () => {
  const { filters } = roundTrip('#/develop?edit=yes&feat=cropped,masks&develop=ai_masks,merged');
  expect(filters).toMatchObject({
    editStatus: 'edited', editFeatures: ['cropped', 'masks'], developKpis: ['ai_masks', 'merged'],
  });
  expect(readSelectionFilters(filterKey(filters))).toEqual(filters);
  expect(readSelectionFilters('develop=unknown')).toBeNull();
});

it('encodes punctuation inside list atoms and preserves personal labels exactly', () => {
  const state = createNavigation();
  const lens = 'RF 50mm, v2 + 1/2 & #=100% 🇮🇸';
  Object.assign(state.filters, {
    lenses: [lens], cameraBrands: ['One', 'Two'], shootNames: ['A+B, C?'],
    collection: 'a=b', keywords: ['夜 %2C'], excludedCameras: ["A's"], excludedLenses: ['v3'],
  });
  const hash = formatHash(state);
  expect(hash).toContain('RF+50mm%2C+v2+%2B+1%2F2+%26+%23%3D100%25');
  expect(hash).toContain('lens.exclude=v3');
  expect(new URL('https://lrstat.com/' + hash).hash).toBe(hash);
  expect(roundTrip(hash)).toEqual(state);
});

it('round-trips repeated keywords and shoots without splitting legacy names on commas', () => {
  const { state: { filters }, warning } = parseUrlState(
    '#/travel?kw=A,+B&kw=A%2C+B&kw=O%27Brien%7C+Night&shoot=X%2BY&shoot=%22Park%2C+North%22&col=Print',
  );
  expect(warning).toBe(false);
  expect(filters).toMatchObject({
    keywords: ['A, B', "O'Brien| Night"], shootNames: ['"Park, North"', 'X+Y'], collection: 'Print',
  });
  expect(readSelectionFilters(filterKey(filters))).toEqual(filters);
  expect(filterKey(filters)).toBe("kw=A%2C+B&kw=O'Brien%7C+Night&col=Print&shoot=%22Park%2C+North%22&shoot=X%2BY");
  expect(readSelectionFilters('kw=A,+B&shoot=West,East')).toMatchObject({
    keywords: ['A, B'], shootNames: ['West,East'],
  });
  expect(readSelectionFilters('kw=Known&kw=%00')).toBeNull();
});

it('retains population switches, mixed gear, selections and explicit none', () => {
  const state = createNavigation();
  Object.assign(state.filters, {
    yearFrom: 1948, yearTo: 2025, cameras: ['X'], cameraBrands: ['Y'],
    lenses: ['Z'], lensBrands: ['W'], cameraMounts: ['mount'], sensorFormats: ['M'],
    cameraTypes: ['DSLR'], lensTypes: ['Prime'], lensSpeedClasses: ['Fast (≤ f/2)'],
    lensApertureTypes: ['Constant'], lensFocalClasses: ['Standard'],
    lensFocalCoverages: ['Wide'], lensTraits: ['Macro'],
    countries: ['Japan'], fileFormats: ['RAW'], media: 'videos',
    ratings: [3, 5], picks: ['picked', 'rejected'], gps: 'with_gps', colorLabels: ['Red'],
    editStatus: 'edited', editFeatures: ['bw', 'masks'], onlyHdr: true, onlyBw: true,
    includeOfflineGps: false, includeSuspectedClockResets: true, excludeVirtualCopies: false,
    focalLengthBucket: '50 mm', focalLength35mmBuckets: ['75 mm'], apertureBuckets: ['f/4'],
    isoBuckets: ['100'], shutterBuckets: ['1/250'],
  });
  expect(roundTrip(formatHash(state)).filters).toEqual(state.filters);
  for (const key of Object.keys(createDefaultFilters()).filter(k => k.endsWith('MatchNone'))) {
    const empty = { ...state, filters: { ...createDefaultFilters(), [key]: true } };
    expect(roundTrip(formatHash(empty))).toEqual(empty);
  }
  const lensSpecNone = parseUrlState(
    '#/gear?none=ltype,lspeed,laptype,lfocal,lcov,ltrait&ltype=Prime&lspeed=Fast&laptype=Constant&lfocal=Wide&lcov=Standard&ltrait=Macro'
  );
  expect(lensSpecNone.warning).toBe(true);
  expect(formatHash(lensSpecNone.state)).toBe('#/gear?none=laptype,lcov,lfocal,lspeed,ltrait,ltype');
  expect(lensSpecNone.state.filters).toMatchObject({
    lensTypesMatchNone: true,
    lensSpeedClassesMatchNone: true,
    lensApertureTypesMatchNone: true,
    lensFocalClassesMatchNone: true,
    lensFocalCoveragesMatchNone: true,
    lensTraitsMatchNone: true,
  });
  expect(roundTrip('#/gear?invdate=1').filters.excludeInvalidDates).toBe(false);
  expect(roundTrip('#/gear?r=4-').filters.minRating).toBe(4);
  expect(roundTrip('#/gear?r=4').filters.ratings).toEqual([4]);
  expect(roundTrip('#/gear?pick=picked').filters.pick).toBe('picked');
});

it.each([
  ['', 'photos', false],
  ['p,vc', 'photos', true],
  ['v', 'videos', false],
  ['v,vc', 'videos', true],
  ['p,v', 'all', false],
  ['all', 'all', true],
] as const)('round-trips media "%s" in links and saved filters', (code, media, copies) => {
  for (const resets of media === 'photos' ? [false] : [false, true]) {
    const key = (code ? 'media=' + code : '') + (resets ? '&resets=1' : '');
    const { filters } = roundTrip(key ? '#/overview?' + key : '');
    expect(filters).toMatchObject({
      media, excludeVirtualCopies: !copies, includeSuspectedClockResets: resets,
    });
    expect(filterKey(filters)).toBe(key);
    expect(readSelectionFilters(key)).toEqual(filters);
  }
});

it('normalizes equivalent media lists and rejects a copy flag without a media type', () => {
  for (const [input, expected] of [
    ['p', ''], ['v%2Cp', '#/overview?media=p,v'], ['vc,v,p', '#/overview?media=all'],
  ]) {
    const { state, warning } = parseUrlState('#/overview?media=' + input);
    expect(warning).toBe(false);
    expect(formatHash(state)).toBe(expected);
  }
  for (const key of ['media=vc', 'media=all,vc', 'media=v,unknown', 'media=p,vc&resets=1']) {
    expect(parseUrlState('#/overview?' + key).warning).toBe(true);
    expect(readSelectionFilters(key)).toBeNull();
  }
});

it('keeps individual 35mm links and saves multiple ranges independently of lens and actual focal classes', () => {
  const single = 'fl35=50%E2%80%9369+mm';
  const { filters } = roundTrip('#/gear?' + single);
  expect(filters.focalLength35mmBuckets).toEqual(['50–69 mm']);
  expect(readSelectionFilters(single)).toEqual(filters);
  const multiple = roundTrip('#/gear?lfocal=Wide&fl35=25%E2%80%9334+mm,50%E2%80%9369+mm&fl=Unknown');
  expect(multiple.filters).toMatchObject({
    lensFocalClasses: ['Wide'], focalLength35mmBuckets: ['25–34 mm', '50–69 mm'], focalLengthBucket: 'Unknown',
  });
  expect(readSelectionFilters(filterKey(multiple.filters))).toEqual(multiple.filters);
  expect(filterKey({ ...filters, focalLength35mmBucketsMatchNone: true })).toBe('none=fl35');
  expect(readSelectionFilters('none=fl35&' + single)).toBeNull();
});

it('restores legacy single-bucket links and round trips multiple exposure ranges', () => {
  const single = roundTrip('#/gear?ap=f%2F4&iso=100&shutter=1%2F250');
  expect(single.filters).toMatchObject({
    apertureBuckets: ['f/4'], isoBuckets: ['100'], shutterBuckets: ['1/250'],
  });

  const multiple = parseUrlState(
    '#/gear?iso=250%E2%80%93400,%3C%3D100&iso=%3C%3D100&ap=f%2F4,Unknown&shutter=1%2F250,Unknown'
  );
  expect(multiple.warning).toBe(false);
  expect(multiple.state.filters).toMatchObject({
    apertureBuckets: ['Unknown', 'f/4'],
    isoBuckets: ['250–400', '<=100'],
    shutterBuckets: ['1/250', 'Unknown'],
  });
  expect(roundTrip(formatHash(multiple.state))).toEqual(multiple.state);
});

it('keeps explicit empty exposure lists even when a link includes conflicting ranges', () => {
  const hash = '#/gear?none=ap,iso,shutter';
  const result = parseUrlState(hash + '&ap=f%2F4&iso=100&shutter=1%2F250');
  expect(result.warning).toBe(true);
  expect(formatHash(result.state)).toBe(hash);
  expect(result.state.filters).toMatchObject({
    apertureBuckets: [], apertureBucketsMatchNone: true,
    isoBuckets: [], isoBucketsMatchNone: true,
    shutterBuckets: [], shutterBucketsMatchNone: true,
  });
  expect(roundTrip(hash)).toEqual(result.state);
  const conflicting = {
    ...result.state,
    filters: { ...result.state.filters, isoBuckets: ['100'] },
  };
  expect(formatHash(conflicting)).toBe(hash);
});

it.each(['1948', '1948-', '-2024', '1948-2024'])('restores year range %s', year => {
  roundTrip('#/gear?y=' + year);
});

it.each([
  ['2023-03-01', '2023-03-01', '2023-03-01'],
  ['2023-03-01..', '2023-03-01', null],
  ['..2023-06-30', null, '2023-06-30'],
  ['2023-03-01..2023-06-30', '2023-03-01', '2023-06-30'],
  ['0099-12-31', '0099-12-31', '0099-12-31'],
  ['0004-02-29..', '0004-02-29', null],
])('restores date range %s', (param, dateFrom, dateTo) => {
  const state = roundTrip('#/gear?d=' + param);
  expect(state.filters.dateFrom).toBe(dateFrom);
  expect(state.filters.dateTo).toBe(dateTo);
});

it('prefers d= over y= and omits y= when formatting a date range', () => {
  const parsed = parseUrlState('#/gear?y=2022&d=2023-03-01..2023-06-30');
  expect(parsed.warning).toBe(true);
  expect(parsed.state.filters).toMatchObject({
    yearFrom: null,
    yearTo: null,
    dateFrom: '2023-03-01',
    dateTo: '2023-06-30',
  });
  expect(formatHash(parsed.state)).toBe('#/gear?d=2023-03-01..2023-06-30');

  const both = createNavigation();
  both.tab = 'gear';
  both.filters.yearFrom = 2020;
  both.filters.yearTo = 2024;
  both.filters.dateFrom = '2023-03-01';
  both.filters.dateTo = '2023-03-01';
  expect(formatHash(both)).toBe('#/gear?d=2023-03-01');
});

it('never widens the date-line filter to the visible map or rounds boundary values', () => {
  const hash = '#/travel?bbox=-10.1234567890123,20,170,-170&v.map=gps&v.view=-25,25,165,-165';
  const { filters, travel } = roundTrip(hash);
  expect(filters.locationBounds).toEqual({
    minLat: -10.1234567890123, maxLat: 20, minLon: 170, maxLon: -170,
  });
  expect(travel.bounds?.minLon).toBe(165);
});

it.each([
  '#/missing', '#/gear?y=2024-2023', '#/travel?bbox=1,1,0,1',
  '#/travel?v.view=0,1,190,0', '#/gear?r=6', '#/gear?feat=madeup',
  '#/gear?kw=%XX', '#/gear?media=bad', '#/gear?none=__proto__',
  '#/cleanup?v.field=constructor', '#/gear?unknown=1', '#/gear?cam=%00',
  '#/explorer?e.top=51', '#/explorer?e.top=1', '#/explorer?e.m=not_a_metric', '#/explorer?e.top=150p', '#/gear?y=0',
  '#/explorer?e.x=camera&e.by=lens&e.xtop=0', '#/explorer?e.x=camera&e.by=lens&e.xtop=51',
  '#/explorer?e.x=camera&e.by=lens&e.xtop=150p',
  '#/explorer?e.median=y', '#/explorer?e.type=line&e.median=y',
  '#/explorer?e.type=line&e.m=avg_iso&e.median=x', '#/explorer?e.type=area&e.median=bogus',
  '#/gear?d=2024-02-30', '#/gear?d=0000-01-01', '#/gear?d=2023-06-30..2023-03-01',
  '#/gear?d=..', '#/gear?d=2023-03-01..2023-06-30..2023-09-01',
])('reports dropped criteria on %s', hash => {
  const parsed = parseUrlState(hash);
  expect(parsed.warning).toBe(true);
  expect(parsed.state.filters).toEqual(createDefaultFilters());
  roundTrip(formatHash(parsed.state));
});

it('preserves a valid sibling when a parameter is corrupt', () => {
  const parsed = parseUrlState('#/gear?cam=incomplete%&country=Japan');
  expect(parsed.warning).toBe(true);
  expect(formatHash(parsed.state)).toBe('#/gear?country=Japan');
});

it('handles active chart settings and never includes inactive state in a link', () => {
  const state = createNavigation();
  state.tab = 'explorer';
  state.explorer = configureExplorer({
    ...state.explorer, chartType: 'heatmap', xDim: 'hour', yDim: 'day_of_week',
    metric: 'pick_rate', hideUnknown: false, colorScale: 'linear',
  });
  state.cleanup = 'lens';
  const hash = formatHash(state);
  expect(hash).not.toContain('v.field');
  expect(roundTrip(hash).explorer).toEqual(state.explorer);
  expect(roundTrip('#/explorer?e.top=85p').explorer).toMatchObject({
    topMode: 'percentile', topPercentile: 85,
  });
  expect(formatHash({ ...state, tab: 'cleanup' })).toBe('#/cleanup?v.field=lens');
  expect(roundTrip('#/cleanup?v.field=crop').cleanup).toBe('cropFactor');
});

it('round-trips log shading in Travel and in either Explorer country map view', () => {
  expect(roundTrip('#/travel?sample=1&v.map=gps&v.scale=log').travel.colorScale).toBe('log');
  expect(roundTrip('#/explorer?e.type=world_map&e.x=country&e.scale=log').explorer.colorScale).toBe('log');
  const alternate = roundTrip('#/explorer?e.view=2&e.alt.type=world_map&e.alt.x=country&e.alt.scale=log');
  expect(alternate.explorer.viewSwitch?.alternates[0].colorScale).toBe('log');
  const heatmap = parseUrlState('#/explorer?e.type=heatmap&e.scale=log');
  expect(heatmap.warning).toBe(true);
  expect(heatmap.state.explorer.colorScale).toBeUndefined();
});

it('excludes unrecognized metric names in either view from links', () => {
  const state = roundTrip('#/explorer?e.view=2&e.alt.m=keeper_rate');
  Object.assign(state.explorer, { metric: 'PRIVATE' });
  expect(formatViewLinkHash(state)).toBe('#/explorer?e.view=2&e.alt.m=keeper_rate');
  Object.assign(state.explorer.viewSwitch!.alternates[0], { metric: 'PRIVATE' });
  expect(formatViewLinkHash(state)).toBe('#/explorer?e.view=2');
  expect(formatViewLinkHash(state, true)).toBe('#/explorer?e.view=2');
});

it('keeps unsupported metrics repairable in local history and distinct from Count', () => {
  const state = roundTrip('#/explorer?e.view=2');
  const initialKey = explorerPanelKey(state.explorer);
  Object.assign(state.explorer, { metric: 'Private active metric' });
  expect(explorerPanelKey(state.explorer)).not.toBe(initialKey);
  const editedKey = explorerPanelKey(state.explorer);
  Object.assign(state.explorer.viewSwitch!.alternates[0], { metric: 'Private alternate metric' });
  expect(explorerPanelKey(state.explorer)).not.toBe(editedKey);

  const hash = formatHash(state, { markUnavailable: true });
  expect(hash).toBe('#/explorer?e.m=unavailable&e.view=2&e.alt.m=unavailable');
  const restored = parseUrlState(hash);
  expect(restored.warning).toBe(false);
  expect(chartIssue(restored.state.explorer)).toMatch(/supported metric/);
  expect(chartIssue(restored.state.explorer.viewSwitch!.alternates[0])).toMatch(/supported metric/);
  expect(explorerPanelKey(restored.state.explorer)).toBe(explorerPanelKey(state.explorer));
  expect(formatViewLinkHash(restored.state, true)).toBe('#/explorer?e.view=2');
});

it.each([0, 1] as const)('round trips both chart views with view %i active', active => {
  const views = [
    roundTrip('#/explorer?e.type=stacked_hbar&e.x=camera&e.by=lens&e.bunk=1&e.top=50&e.xtop=80p').explorer,
    roundTrip('#/explorer?e.type=heatmap&e.x=hour&e.y=day_of_week&e.m=pick_rate&e.unk=1&e.scale=linear').explorer,
  ] as const;
  const state: NavigationState = {
    ...createNavigation(),
    tab: 'explorer',
    explorer: {
      ...views[active],
      viewSwitch: {
        active,
        labels: ['夜, A+B & #1', 'Keepers ✅'],
        alternates: [views[active === 0 ? 1 : 0]],
      },
    },
  };
  const hash = formatHash(state);
  expect(hash).toContain(`e.view=${active + 1}&e.label1=`);
  expect(hash).toContain('&e.alt.type=');
  expect(roundTrip(hash)).toEqual(state);
});

it('shares both chart views while omitting custom names and filters by default', () => {
  const chart = 'e.type=pie&e.x=country&e.top=all&e.view=2';
  const alternate = 'e.alt.type=line&e.alt.m=avg_iso&e.alt.median=y';
  const names = 'e.label1=Camera+gear&e.label2=My+hidden+places';
  const full = `#/explorer?bbox=-10,20,170,-170&kw=Private+tag&${chart}&${names}&${alternate}`;
  const state = roundTrip(full);
  const shared = `#/explorer?${chart}&${alternate}`;

  expect(formatViewLinkHash(state)).toBe(shared);
  expect(roundTrip(shared).explorer).toEqual({
    ...state.explorer,
    viewSwitch: { ...state.explorer.viewSwitch, labels: DEFAULT_VIEW_LABELS.slice(0, 2) },
  });
  expect(formatViewLinkHash(state, true)).toBe(full);
});

it('retains a switch without publishing defaults, even when both views use defaults', () => {
  const { explorer } = roundTrip('#/explorer?e.view=1');
  expect(explorer.viewSwitch).toEqual({
    active: 0,
    labels: DEFAULT_VIEW_LABELS.slice(0, 2),
    alternates: [createNavigation().explorer],
  });
});

it('shares a named single view as an ordinary chart by default', () => {
  const chart = '#/explorer?e.type=pie&e.x=country&e.top=all';
  const named = `${chart}&e.view=1&e.n=1&e.label1=Keepers+%E2%9C%85`;
  const state = roundTrip(named);
  expect(state.explorer.viewSwitch).toEqual({ active: 0, labels: ['Keepers ✅'], alternates: [] });
  expect(formatViewLinkHash(state)).toBe(chart);
  expect(formatViewLinkHash(state, true)).toBe(named);
  const unnamed = parseUrlState(`${chart}&e.view=1&e.n=1`);
  expect(unnamed.warning).toBe(false);
  expect(formatHash(unnamed.state)).toBe(chart);
  expect(unnamed.state.explorer.viewSwitch).toBeUndefined();
});

it('keeps a default alternate in place when a later alternate has settings', () => {
  const hash = '#/explorer?e.view=2&e.n=3&e.label3=Places&e.alt2.type=pie&e.alt2.x=country';
  const { explorer } = roundTrip(hash);
  expect(explorer.viewSwitch).toEqual({
    active: 1,
    labels: ['View 1', 'View 2', 'Places'],
    alternates: [createNavigation().explorer, roundTrip('#/explorer?e.type=pie&e.x=country').explorer],
  });
});

it.each([0, 1, 2, 3])('round trips four chart views with view %i active', active => {
  const views = [
    roundTrip('#/explorer?e.type=stacked_hbar&e.x=camera&e.by=lens&e.top=30&e.xtop=3').explorer,
    roundTrip('#/explorer?e.type=heatmap&e.x=hour&e.y=day_of_week&e.scale=linear').explorer,
    roundTrip('#/explorer?e.type=line&e.m=avg_iso&e.median=y').explorer,
    roundTrip('#/explorer?e.type=pie&e.x=country&e.top=all').explorer,
  ];
  const labels = ['Gear', 'Weekend', 'ISO', 'Trips'];
  const state: NavigationState = {
    ...createNavigation(),
    tab: 'explorer',
    explorer: { ...views[active], viewSwitch: { active, labels, alternates: views.filter((_, i) => i !== active) } },
  };
  const hash = formatHash(state);
  expect(hash).toContain(`e.view=${active + 1}&e.n=4`);
  expect(hash).toContain('&e.alt3.type=');
  expect(roundTrip(hash)).toEqual(state);
  const shared = formatViewLinkHash(state);
  expect(shared).not.toContain('e.label');
  expect(roundTrip(shared).explorer).toEqual({
    ...state.explorer,
    viewSwitch: { ...state.explorer.viewSwitch, labels: DEFAULT_VIEW_LABELS },
  });
});

it.each(['e.label1=View+2', 'e.label2=+spaced', 'e.label1=%XX', `e.label2=${'a'.repeat(25)}`])(
  'restores default names and warns when a chart view name is invalid (%s)', invalid => {
    const hash = '#/explorer?e.view=1&e.alt.type=bar&e.alt.x=camera&e.alt.by=none';
    const result = parseUrlState(`${hash}&${invalid}`);
    expect(result.warning).toBe(true);
    expect(formatHash(result.state)).toBe(hash);
  },
);

it('ignores misplaced, malformed and nested switch parameters without losing valid chart settings', () => {
  for (const prefix of ['', '&e.view=3', '&e.view=1&e.view=2', '&e.n=3']) {
    const result = parseUrlState(`#/explorer?e.x=lens${prefix}&e.alt.type=bar`);
    expect(result.warning).toBe(true);
    expect(formatHash(result.state)).toBe('#/explorer?e.x=lens');
  }

  const hash = '#/explorer?e.x=lens&e.view=2&e.alt.type=pie&e.alt.x=city';
  const result = parseUrlState(`${hash}&e.alt.m=unknown&e.alt.view=1&e.alt.alt.x=camera`);
  expect(result.warning).toBe(true);
  expect(formatHash(result.state)).toBe(hash);
  expect(result.state.explorer.viewSwitch?.alternates[0]).not.toHaveProperty('viewSwitch');
});

it.each(['e.view=1&e.n=0', 'e.view=1&e.n=5', 'e.view=1&e.n=3.0', 'e.view=1&e.n=3&e.n=4',
  'e.view=4&e.n=3', 'e.view=2&e.n=1', 'e.view=5&e.n=4'])(
  'retains the active chart when a view count or selection is invalid (%s)', invalid => {
    const hash = '#/explorer?e.x=lens';
    const result = parseUrlState(`${hash}&${invalid}&e.alt.type=pie`);
    expect(result.warning).toBe(true);
    expect(result.state.explorer.viewSwitch).toBeUndefined();
    expect(formatHash(result.state)).toBe(hash);
  },
);

it('warns about duplicate names and fields beyond the declared view count', () => {
  const hash = '#/explorer?e.view=3&e.n=3&e.alt2.type=pie&e.alt2.x=city';
  const result = parseUrlState(`${hash}&e.label1=view+3&e.label4=Extra&e.alt3.type=line`);
  expect(result.warning).toBe(true);
  expect(result.state.explorer.viewSwitch?.labels).toEqual(DEFAULT_VIEW_LABELS.slice(0, 3));
  expect(formatHash(result.state)).toBe(hash);
});

it('shares the chosen median axis and forgets inapplicable choices on a chart change', () => {
  const frequency = roundTrip('#/explorer?e.type=line&e.median=off').explorer;
  expect(frequency.median).toBe('off');
  const measurement = roundTrip('#/explorer?e.type=area&e.m=avg_iso&e.median=y').explorer;
  expect(measurement.median).toBe('y');
  expect(configureExplorer({ ...measurement, metric: 'avg_focal_length' }).median).toBe('y');
  expect(configureExplorer({ ...measurement, metric: 'count' }).median).toBeUndefined();
  expect(configureExplorer({ ...measurement, chartType: 'bar' }).median).toBeUndefined();
  expect(configureExplorer({ ...frequency, xDim: 'camera' }).median).toBeUndefined();
  const byCamera = configureExplorer({ ...measurement, xDim: 'camera', sortOrder: 'metric_asc' });
  expect(byCamera.median).toBe('y');
});

it('distinguishes dashboard measures from temporary UI controls', () => {
  const s = createNavigation();
  s.cameraRate = 'rated_3_plus_rate';
  s.timelineMode = 'stacked_bar';
  s.yearCameraMode = 'stacked_bar_100';
  s.travel.breakdownMode = 'source';
  s.travel.gpsYearMode = 'stacked_bar';
  for (const tab of ['culling', 'develop', 'overview', 'travel'] as const) {
    const hash = formatHash({ ...s, tab });
    expect(hash).toContain('v.');
    roundTrip(hash);
  }
});

it('links individual Culling floors and shares a floor on supported Explorer rate views', () => {
  expect(roundTrip('#/culling?v.cam=stars').cameraRateMinimum).toBeUndefined();
  expect(roundTrip('#/culling?v.cam.min=1').cameraRateMinimum).toBe(1);
  const culling = parseUrlState('#/culling?v.cam=stars&v.cam.min=50&v.lens.min=100').state;
  expect(culling).toMatchObject({ cameraRate: 'rated_3_plus_rate', cameraRateMinimum: 50, lensRateMinimum: 100 });
  const state = roundTrip('#/explorer?e.type=hbar&e.x=camera&e.by=none&e.m=pick_rate');
  expect(state.explorer.minGroupSize).toBe(50);
  for (const patch of [{ chartType: 'heatmap' }, { breakdownDim: 'year' }, { metric: 'count' }] as const) {
    const explorer = editExplorer(state.explorer, patch);
    expect(explorer.minGroupSize).toBeUndefined();
    expect(formatHash({ ...state, explorer })).not.toContain('e.min');
  }
  for (const invalid of [
    '#/culling?v.cam.min=0', '#/explorer?e.m=pick_rate&e.min=1.5', '#/explorer?e.type=heatmap&e.min=50',
  ]) expect(parseUrlState(invalid).warning).toBe(true);
});

it('starts eligible Explorer views at 50 and preserves None in links and edits', () => {
  const state = roundTrip('#/explorer?e.type=bar&e.x=city&e.by=none');
  const rate = editExplorer(state.explorer, { metric: 'pick_rate' });
  expect(rate.minGroupSize).toBe(50);
  expect(roundTrip(formatHash({ ...state, explorer: rate })).explorer.minGroupSize).toBe(50);

  const none = editExplorer(rate, { minGroupSize: 1 });
  expect(editExplorer(none, { metric: 'rated_3_plus_rate' }).minGroupSize).toBe(1);
  expect(roundTrip(formatHash({ ...state, explorer: none })).explorer.minGroupSize).toBe(1);
  expect(formatHash({ ...state, explorer: none })).toContain('e.min=1');
  expect(parseUrlState('#/explorer?e.type=scatter').state.explorer.minGroupSize).toBe(50);
  expect(editExplorer(none, { chartType: 'scatter' }).minGroupSize).toBe(50);
});

it('keeps Unrated exclusion chart-local in Overview, Culling and Explorer links', () => {
  for (const tab of ['overview', 'culling']) {
    const state = roundTrip(`#/${tab}?r=0&v.rated=1`);
    expect(state.ratingsExcludeUnrated).toBe(true);
    expect(state.filters.ratings).toEqual([0]);
  }
  const state = roundTrip('#/explorer?e.type=bar&e.rated=1&e.x=rating&e.by=none');
  expect(state.explorer.excludeUnrated).toBe(true);
  expect(state.filters).toEqual(createDefaultFilters());
  for (const patch of [{ xDim: 'camera' }, { breakdownDim: 'pick_label' }, { metric: 'pick_rate' }] as const) {
    expect(editExplorer(state.explorer, patch).excludeUnrated).toBeUndefined();
  }
  expect(parseUrlState('#/explorer?e.rated=1&e.x=camera&e.by=none').warning).toBe(true);
});

it('keeps each Explorer view’s chart controls and their values in shared links', () => {
  const rate = configureExplorer({ ...createNavigation().explorer,
    chartType: 'bar', xDim: 'camera', breakdownDim: 'none', metric: 'pick_rate', minGroupSize: 1, showThreshold: true,
  });
  const rating = configureExplorer({ ...rate, xDim: 'rating', metric: 'count', excludeUnrated: true, showExcludeUnrated: true });
  const nav = { ...createNavigation(), tab: 'explorer' as const, explorer: {
    ...rate, viewSwitch: { active: 0, labels: ['Rate', 'Ratings'], alternates: [rating] },
  } };
  const { explorer } = roundTrip(formatViewLinkHash(nav));
  expect(explorer).toMatchObject({ minGroupSize: 1, showThreshold: true });
  expect(selectChartView(explorer, 1)).toMatchObject({ excludeUnrated: true, showExcludeUnrated: true });
  expect(selectChartView(explorer, 1).showThreshold).toBeUndefined();
  expect(editExplorer(explorer, { breakdownDim: 'lens' }).showThreshold).toBeUndefined();
  expect(editExplorer(rating, { xDim: 'lens' }).showExcludeUnrated).toBeUndefined();
  expect(parseUrlState('#/explorer?e.showmin=1').warning).toBe(true);
  expect(parseUrlState('#/explorer?e.showrated=1').warning).toBe(true);
});

it('round trips Gear camera and lens modes independently', () => {
  const cameras = roundTrip('#/gear?v.cam=pct').gear;
  expect(cameras).toEqual({ cameraMode: 'stacked_hbar_100', lensMode: 'stacked_hbar' });
  const lenses = roundTrip('#/gear?v.lens=pct').gear;
  expect(lenses).toEqual({ cameraMode: 'stacked_hbar', lensMode: 'stacked_hbar_100' });
  expect(formatHash({ ...createNavigation(), tab: 'gear' })).toBe('#/gear');
});

it('keeps match-none visible instead of restoring contradictory inclusions', () => {
  const result = parseUrlState('#/gear?none=cam,r,pick&cam=A&cbrand=B&r=3-&pick=picked');
  expect(result.warning).toBe(true);
  expect(formatHash(result.state)).toBe('#/gear?none=cam,pick,r');
  expect(result.state.filters).toMatchObject({ camerasMatchNone: true, picksMatchNone: true });
});

it('omits exhaustive ratings and flags but preserves explicitly enumerated models', () => {
  const result = parseUrlState('#/gear?pick=unflagged,picked,rejected&r=0,1,2,3,4,5&cam=B,A');
  expect(result.warning).toBe(false);
  expect(formatHash(result.state)).toBe('#/gear?cam=A,B');
});

it('round trips large explicit selections without truncation or automatic brand promotion', () => {
  const state = createNavigation();
  state.filters.lenses = Array.from({ length: 160 }, (_, i) => 'Model ' + i + ', 24-70mm f/2.8').sort();
  const hash = formatHash(state);
  expect(hash.length).toBeGreaterThan(4000);
  expect(roundTrip(hash)).toEqual(state);
});

it('keeps category Top 1 and ignores inactive limits in map links', () => {
  roundTrip('#/explorer?e.type=hbar&e.x=lens&e.by=none&e.top=1');
  const map = parseUrlState('#/explorer?e.type=world_map&e.top=200').state;
  expect(formatHash(map)).toBe('#/explorer?e.type=world_map&e.x=country');
});

it('round trips an unlimited primary selection', () => {
  const { explorer } = roundTrip('#/explorer?e.type=pie&e.x=camera&e.top=all');
  expect(explorer.topMode).toBe('all');
  const { warning, state } = parseUrlState('#/explorer?e.type=bar&e.x=camera&e.by=lens&e.top=all');
  expect(warning).toBe(true);
  expect(state.explorer.topMode).toBeUndefined();
});

it('round trips separate primary category limits and omits them when inactive', () => {
  const count = roundTrip('#/explorer?e.type=stacked_hbar&e.x=camera&e.by=lens&e.top=50&e.xtop=15');
  expect(count.explorer).toMatchObject({ xTopN: 15, topN: 50 });
  expect(count.explorer.xTopMode).toBeUndefined();

  const pct = roundTrip('#/explorer?e.type=stacked_hbar&e.x=camera&e.by=lens&e.top=25&e.xtop=80p');
  expect(pct.explorer).toMatchObject({ xTopMode: 'percentile', xTopPercentile: 80, topN: 25 });
  expect(pct.explorer.xTopN).toBeUndefined();

  const fixedX = parseUrlState('#/explorer?e.type=stacked_bar&e.x=year_month&e.by=camera&e.xtop=5').state;
  expect(fixedX.explorer.xTopN).toBeUndefined();
  expect(formatHash(fixedX)).not.toContain('e.xtop');

  const singleDim = parseUrlState('#/explorer?e.type=hbar&e.x=camera&e.by=none&e.xtop=5').state;
  expect(singleDim.explorer.xTopN).toBeUndefined();
  expect(formatHash(singleDim)).not.toContain('e.xtop');
});

it('round trips a Year limit independently of the breakdown and its series limit', () => {
  const grouped = roundTrip('#/explorer?e.type=stacked_bar&e.top=5&e.xtop=2');
  expect(grouped.explorer).toMatchObject({ xDim: 'year', topN: 5, xTopN: 2 });

  const single = roundTrip('#/explorer?e.type=bar&e.by=none&e.xtop=75p');
  expect(single.explorer).toMatchObject({ xDim: 'year', xTopMode: 'percentile', xTopPercentile: 75 });

  const legacy = parseUrlState('#/explorer?e.type=bar&e.by=none&e.top=2').state;
  expect(legacy.explorer.xTopN).toBeUndefined();
  expect(formatHash(legacy)).toBe('#/explorer?e.type=bar&e.by=none');
});

it('round trips a visible Unknown breakdown with hidden Unknown categories', () => {
  const state = roundTrip('#/explorer?e.type=stacked_hbar_100&e.x=camera&e.by=lens&e.bunk=1&e.top=50&e.xtop=15');
  expect(state.explorer).toMatchObject({ showUnknownBreakdown: true, hideUnknown: true });
  const single = parseUrlState('#/explorer?e.type=pie&e.bunk=1').state;
  expect(single.explorer.showUnknownBreakdown).toBeUndefined();
});

it('round trips disjoint year selections and rejects invalid lists', () => {
  const parsed = parseUrlState('#/overview?y=2024,2020,2024');
  expect(parsed.warning).toBe(false);
  expect(parsed.state.filters.years).toEqual([2020, 2024]);
  expect(formatHash(parsed.state)).toBe('#/overview?y=2020,2024');

  // Disjoint decades serialize as compact comma-separated ranges.
  const decades = parseUrlState('#/overview?y=2000-2009,2020-2029');
  expect(decades.warning).toBe(false);
  expect(decades.state.filters.years).toEqual([
    ...Array.from({ length: 10 }, (_, i) => 2000 + i),
    ...Array.from({ length: 10 }, (_, i) => 2020 + i),
  ]);
  expect(formatHash(decades.state)).toBe('#/overview?y=2000-2009,2020-2029');

  // Mixed single years and ranges preserve numeric order.
  const mixed = parseUrlState('#/overview?y=2025,2020-2022,999');
  expect(mixed.warning).toBe(false);
  expect(mixed.state.filters.years).toEqual([999, 2020, 2021, 2022, 2025]);
  expect(formatHash(mixed.state)).toBe('#/overview?y=999,2020-2022,2025');

  // Contiguous unions normalize back to a single range / year.
  const union = parseUrlState('#/overview?y=2020-2022,2023-2024');
  expect(union.warning).toBe(false);
  expect(union.state.filters.years).toEqual([]);
  expect(union.state.filters.yearFrom).toBe(2020);
  expect(union.state.filters.yearTo).toBe(2024);
  expect(formatHash(union.state)).toBe('#/overview?y=2020-2024');

  const duplicate = parseUrlState('#/overview?y=2020,2020');
  expect(duplicate.warning).toBe(false);
  expect(duplicate.state.filters.years).toEqual([]);
  expect(formatHash(duplicate.state)).toBe('#/overview?y=2020');

  for (const invalid of ['2020,abc', '2024-2020,2000', '2000-,2020', '0-2024,2025', '1-2024,10000']) {
    const bad = parseUrlState(`#/overview?y=${invalid}`);
    expect(bad.warning).toBe(true);
    expect(bad.state.filters.years).toEqual([]);
  }

  const override = parseUrlState('#/overview?y=2020,2024&d=2023-03-01..2023-06-30');
  expect(override.warning).toBe(true);
  expect(override.state.filters.years).toEqual([]);
  expect(override.state.filters.dateFrom).toBe('2023-03-01');
  expect(override.state.filters.dateTo).toBe('2023-06-30');
});

it.each([
  ['1000-1500,1501-1502,2024', '1000-1502,2024', 504],
  ['1-9998,2-9997,9999', '1-9999', 0],
  ['9999,1-9997,1-9997', '1-9997,9999', 9998],
  ['0099,0001,2024,0099', '1,99,2024', 3],
])('preserves the population of a canonical year link %s', (input, canonical, size) => {
  const prefix = '#/overview?y=';
  const first = parseUrlState(prefix + input);
  expect(first.warning).toBe(false);
  expect(first.state.filters.years).toHaveLength(size);
  expect(formatHash(first.state)).toBe(prefix + canonical);
  expect(roundTrip(prefix + canonical)).toEqual(first.state);
});
