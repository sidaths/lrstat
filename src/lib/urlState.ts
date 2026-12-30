import type {
  CleanupRules, ColorScaleMode, ExplorerChartConfig, ExplorerViewConfig, GlobalFilters, GpsViewportBounds, MetricKey, SavedChart,
} from '../types/photo';
import { ACTIVITY_TYPES, CALENDAR_OPENINGS } from '../types/photo';
import { DEFAULT_VIEW_LABELS, MAX_CHART_VIEWS, selectChartView, validViewLabels } from './chartViews';
import { canFilterClockResets, createDefaultFilters } from './catalogFilters';
import { DEVELOP_KPI_KEYS } from './developKpis';
import { BUILT_IN_DASHBOARDS, DASHBOARD_UTILITY_TITLES, isNamedDashboardId } from './dashboards';
import { EDIT_FEATURE_DEFS } from './editFeatures';
import { DEFAULT_CALENDAR_BREAKDOWNS, validCalendarPeriod } from './activityCalendar';
import {
  CHART_TYPES, CROP_METRICS, DEFAULT_EXPLORER_CONFIG, READABLE_DIMENSIONS, METRICS, SORT_ORDERS,
} from './explorerOptions';
import {
  canOrderExplorerSeries, configureExplorer, defaultExplorerGroupSize, explorerLimitTarget, SERIES_ORDERS,
  DEFAULT_GROUP_SIZE, supportsBreakdown, supportsGroupSize, supportsUnratedExclusion,
  usesSeparateExplorerCategoryLimit, validCalendarBreakdown, validGroupSize, validHeatmapLimit,
} from './explorerRules';
import { selectedDevelopTools, validDevelopTool, validDevelopTools } from './developToolSelection';
import { isDevelopToolUseDimension } from './developToolUseDimensions';
import {
  DATE_PRESETS, compressYearRuns, createDateFilters, dateBoundsError, hasDateFilter, isDateFilterYear,
  validActivityRange, yearSetFilter,
} from './dateFilters';
import { isMedianChoice } from './medianRules';
import { isActivityMetric, type CullingRate } from './metrics';
import { supportsExposureAverageRounding, validTableColumns } from './tableColumns';

export const TAB_TITLES = {
  overview: BUILT_IN_DASHBOARDS.overview.title, gear: BUILT_IN_DASHBOARDS.gear.title, travel: BUILT_IN_DASHBOARDS.travel.title,
  culling: BUILT_IN_DASHBOARDS.culling.title, develop: BUILT_IN_DASHBOARDS.develop.title,
  custom: 'Custom Board', ...DASHBOARD_UTILITY_TITLES,
};
export type ActiveTab = keyof typeof TAB_TITLES | `board-${string}`;

// Link values are stable even when a label changes with the media filter.
// The first entry is the original dashboard and needs no URL parameter.
const dashboardViews = {
  years: ['overview', 'models', 'brands', 'sensor'],
  activity: ['overview', 'photos', 'days', 'calendar'],
  completeness: ['overview', 'coverage', 'edit-time'],
  lenses: ['gear', 'camera', 'focal', 'year'],
  focal: ['gear', 'total', 'type', 'pick'],
  compensation: ['gear', 'year', 'program', 'metering'],
  countries: ['travel', 'photos', 'days', 'all'],
  gps: ['travel', 'gps', 'source'],
  tags: ['culling', 'year', 'flag'],
  collections: ['culling', 'year', 'flag'],
  crop: ['develop', 'plot', 'table'],
} satisfies Record<string, [ActiveTab, ...string[]]>;
export type DashboardViewKey = keyof typeof dashboardViews;
export type ViewSelections = Partial<Record<DashboardViewKey, number>>;
export function dashboardKeys(tab: ActiveTab) {
  return (Object.keys(dashboardViews) as DashboardViewKey[]).filter(key => dashboardViews[key][0] === tab);
}

export interface TravelState {
  mode: 'choropleth' | 'gps';
  colorScale?: ColorScaleMode;
  bounds: GpsViewportBounds | null;
  gpsYearMode: 'stacked_bar' | 'stacked_bar_100';
  breakdownMode: 'gps' | 'source';
}

export const DEFAULT_TRAVEL: TravelState = {
  mode: 'choropleth', bounds: null, gpsYearMode: 'stacked_bar_100', breakdownMode: 'gps',
};

type GearStackedMode = 'stacked_hbar' | 'stacked_hbar_100';

export interface GearState {
  cameraMode: GearStackedMode;
  lensMode: GearStackedMode;
  compensationCount?: true;
}

export interface NavigationState {
  viewSelections: ViewSelections;
  tab: ActiveTab;
  sample: boolean;
  filters: GlobalFilters;
  explorer: ExplorerChartConfig;
  // Browser history may remember which card was opened for editing.
  explorerSource?: { boardId: string; card: SavedChart; sessionId?: string; saveSequence?: number };
  // A dashboard can seed the live Explorer camera. Never put this in a
  // hash, shared link or saved chart. Only explicit area filters travel.
  explorerCamera?: GpsViewportBounds | null;
  travel: TravelState;
  gear: GearState;
  cleanup: keyof CleanupRules;
  yearCameraMode: 'stacked_bar' | 'stacked_bar_100';
  ratingsExcludeUnrated?: true;
  timelineMode: 'line' | 'stacked_bar';
  cameraRate: CullingRate;
  lensRate: CullingRate;
  cameraRateMinimum?: number;
  lensRateMinimum?: number;
}

export function createNavigation(): NavigationState {
  return {
    viewSelections: {},
    tab: 'overview', sample: false, filters: createDefaultFilters(),
    explorer: { ...DEFAULT_EXPLORER_CONFIG }, travel: { ...DEFAULT_TRAVEL },
    gear: { cameraMode: 'stacked_hbar', lensMode: 'stacked_hbar' },
    cleanup: 'camera', yearCameraMode: 'stacked_bar', timelineMode: 'line',
    cameraRate: 'pick_rate', lensRate: 'pick_rate',
  };
}

// Keep the public vocabulary independent of field names and catalogue contents.
const lists = {
  cam: 'cameras', cbrand: 'cameraBrands', 'cam.exclude': 'excludedCameras',
  sensor: 'sensorFormats', ctype: 'cameraTypes', mount: 'cameraMounts',
  lens: 'lenses', lbrand: 'lensBrands', 'lens.exclude': 'excludedLenses',
  ltype: 'lensTypes', lspeed: 'lensSpeedClasses', laptype: 'lensApertureTypes',
  lfocal: 'lensFocalClasses', lcov: 'lensFocalCoverages', ltrait: 'lensTraits',
  country: 'countries', city: 'cities', color: 'colorLabels', file: 'fileFormats',
  fl35: 'focalLength35mmBuckets',
  ap: 'apertureBuckets', iso: 'isoBuckets', shutter: 'shutterBuckets',
} as const;
const matchNone = {
  cam: 'camerasMatchNone', lens: 'lensesMatchNone', sensor: 'sensorFormatsMatchNone',
  ctype: 'cameraTypesMatchNone', mount: 'cameraMountsMatchNone',
  ltype: 'lensTypesMatchNone', lspeed: 'lensSpeedClassesMatchNone',
  laptype: 'lensApertureTypesMatchNone', lfocal: 'lensFocalClassesMatchNone',
  lcov: 'lensFocalCoveragesMatchNone', ltrait: 'lensTraitsMatchNone',
  country: 'countriesMatchNone', city: 'citiesMatchNone', file: 'fileFormatsMatchNone', r: 'ratingsMatchNone',
  pick: 'picksMatchNone', color: 'colorLabelsMatchNone', feat: 'editFeaturesMatchNone',
  fl35: 'focalLength35mmBucketsMatchNone',
  ap: 'apertureBucketsMatchNone', iso: 'isoBucketsMatchNone', shutter: 'shutterBucketsMatchNone',
} as const;
const cleanupKeys = {
  camera: 'cam', cameraBrand: 'cbrand', lens: 'lens', lensBrand: 'lbrand',
  cropFactor: 'crop', country: 'country',
} satisfies Record<keyof CleanupRules, string>;

const atom = (s: string) => encodeURIComponent(s).replace(/%20/g, '+');
const canonical = (items: readonly string[]) => [...new Set(items)].sort();

class Writer {
  parts: string[] = [];

  set(key: string, value: string | null, fallback?: string) {
    if (value && value !== fallback) this.parts.push(key + '=' + atom(value));
  }

  list(key: string, values: readonly string[]) {
    if (values.length) this.parts.push(key + '=' + canonical(values).map(atom).join(','));
  }

  bounds(key: string, b: GpsViewportBounds | null) {
    // Geographic order matters, including west > east at the date line.
    if (b) this.parts.push(key + '=' + [b.minLat, b.maxLat, b.minLon, b.maxLon].join(','));
  }
}

function writeFilters(q: Writer, f: GlobalFilters) {
  if (f.datePreset) {
    q.set('d.preset', f.datePreset);
  } else if (f.years.length > 0) {
    const runs = compressYearRuns(f.years);
    if (runs.length > 0) {
      const tokens = runs.map(([start, end]) => (start === end ? String(start) : `${start}-${end}`));
      q.parts.push('y=' + tokens.join(','));
    }
  } else if (f.dateFrom !== null || f.dateTo !== null) {
    q.set('d', f.dateFrom === f.dateTo ? f.dateFrom! : `${f.dateFrom ?? ''}..${f.dateTo ?? ''}`);
  } else if (f.yearFrom !== null || f.yearTo !== null) {
    q.set('y', f.yearFrom === f.yearTo ? String(f.yearFrom) : (f.yearFrom ?? '') + '-' + (f.yearTo ?? ''));
  }
  for (const [key, field] of Object.entries(lists)) {
    if (key === 'city' && f.citiesMatchNone) continue;
    if ((key === 'fl35' || key === 'ap' || key === 'iso' || key === 'shutter') && f[matchNone[key]]) continue;
    q.list(key, f[field]);
  }
  if (f.gps !== 'all') q.set('gps', f.gps === 'with_gps' ? 'yes' : 'no');
  if (!f.includeOfflineGps) q.set('offgps', '0');
  q.bounds('bbox', f.locationBounds);
  if (f.minRating) q.set('r', f.minRating + '-');
  else q.list('r', f.ratings.map(String));
  q.list('pick', f.pick === 'all' ? f.picks : [f.pick]);
  if (f.editStatus === 'edited') q.set('edit', 'yes');
  else if (f.editStatus === 'unedited') q.set('edit', 'no');
  q.list('feat', f.editFeatures);
  q.list('develop', f.developKpis);
  if (f.onlyHdr) q.set('hdr', '1');
  if (f.onlyBw) q.set('bw', '1');
  if (f.media === 'all' && !f.excludeVirtualCopies) {
    q.set('media', 'all');
  } else if (f.media !== 'photos' || !f.excludeVirtualCopies) {
    const types = [];
    if (f.media !== 'videos') types.push('p');
    if (f.media !== 'photos') types.push('v');
    if (!f.excludeVirtualCopies) types.push('vc');
    q.list('media', types);
  }
  if (!f.excludeInvalidDates) q.set('invdate', '1');
  if (f.includeSuspectedClockResets) q.set('resets', '1');
  q.set('fl', f.focalLengthBucket);
  // Keep each name in its own parameter so legacy single names can contain commas.
  for (const keyword of canonical(f.keywords)) q.set('kw', keyword);
  q.set('col', f.collection);
  for (const shoot of canonical(f.shootNames)) q.set('shoot', shoot);
  q.list('none', Object.entries(matchNone).filter(([, field]) => f[field]).map(([key]) => key));
}

export function filterKey(filters: GlobalFilters): string {
  const q = new Writer();
  writeFilters(q, filters);
  return q.parts.join('&');
}

// Workspaces accept retired metric names for repair. Bookmarks never expose
// arbitrary stored names. Browser history uses a fixed marker for repair.
const linkMetrics = [...METRICS, ...CROP_METRICS.options.map(o => o.value), 'keeper_rate' as MetricKey];
const unavailableMetric = 'unavailable' as MetricKey;
const readableMetrics = [...linkMetrics, unavailableMetric];
const viewPositions = Array.from({ length: MAX_CHART_VIEWS }, (_, i) => String(i + 1));
const alternateViewPrefixes = ['e.alt', 'e.alt2', 'e.alt3'] as const;
type ExplorerViewPrefix = 'e' | (typeof alternateViewPrefixes)[number];

function writeExplorerView(q: Writer, c: ExplorerViewConfig, prefix: ExplorerViewPrefix, markUnavailable: boolean) {
  q.set(`${prefix}.type`, c.chartType, DEFAULT_EXPLORER_CONFIG.chartType);
  if (c.chartType === 'gps_clusters') return;
  if (c.chartType === 'develop-tool-table') {
    q.set(`${prefix}.x`, c.xDim, DEFAULT_EXPLORER_CONFIG.xDim);
    if (!c.hideUnknown) q.set(`${prefix}.unk`, '1');
    if (c.includeLikelyBatches) q.set(`${prefix}.batch`, '1');
    return;
  }
  if (c.chartType === 'calendar') {
    q.set(`${prefix}.activity`, c.calendarMetric ?? 'captures', 'captures');
    if (validCalendarPeriod(c.calendarPeriod)) q.set(`${prefix}.period`, c.calendarPeriod);
    if (c.calendarOpen && CALENDAR_OPENINGS.includes(c.calendarOpen)) q.set(`${prefix}.open`, c.calendarOpen);
    for (const activity of ACTIVITY_TYPES) {
      const breakdown = c.calendarBreakdowns?.[activity];
      if (validCalendarBreakdown(activity, breakdown)) {
        q.set(`${prefix}.by.${activity}`, breakdown, DEFAULT_CALENDAR_BREAKDOWNS[activity]);
      }
    }
  } else {
    writeExplorerFields(q, c, prefix, markUnavailable);
  }
  if (validActivityRange(c.activityRange)) {
    q.set(`${prefix}.from`, c.activityRange.from);
    q.set(`${prefix}.to`, c.activityRange.to);
  }
  if (c.colorScale === 'linear' || (c.chartType === 'world_map' && c.colorScale === 'log')) q.set(`${prefix}.scale`, c.colorScale);
  if (isMedianChoice(c, c.median)) q.set(`${prefix}.median`, c.median);
}

function writeExplorerFields(q: Writer, c: ExplorerViewConfig, prefix: ExplorerViewPrefix, markUnavailable: boolean) {
  const d = DEFAULT_EXPLORER_CONFIG;
  const target = explorerLimitTarget(c);
  const separate = usesSeparateExplorerCategoryLimit(c);
  if (c.chartType === 'scatter') {
    const y = c.yMetric && linkMetrics.includes(c.yMetric) ? c.yMetric : markUnavailable ? unavailableMetric : null;
    q.set(`${prefix}.ym`, y);
  }
  if (supportsGroupSize(c) && (c.minGroupSize === undefined || validGroupSize(c.minGroupSize))) {
    const defaultSize = defaultExplorerGroupSize(c);
    q.set(`${prefix}.min`, String(c.minGroupSize ?? defaultSize), String(defaultSize));
    if (c.showThreshold) q.set(`${prefix}.showmin`, '1');
  }
  if (c.chartType === 'scatter') {
    if (c.scatterRank === 'cropped') q.set(`${prefix}.rank`, 'cropped');
    if (c.scatterView === 'table') q.set(`${prefix}.display`, 'table');
  }
  if (supportsUnratedExclusion(c)) {
    if (c.excludeUnrated) q.set(`${prefix}.rated`, '1');
    if (c.showExcludeUnrated) q.set(`${prefix}.showrated`, '1');
  }
  q.set(`${prefix}.x`, c.xDim, d.xDim);
  if (c.chartType === 'heatmap') {
    q.set(`${prefix}.y`, c.yDim, d.yDim);
    if (validHeatmapLimit(c.heatmapXLimit)) q.set(`${prefix}.hx`, String(c.heatmapXLimit));
    if (validHeatmapLimit(c.heatmapYLimit)) q.set(`${prefix}.hy`, String(c.heatmapYLimit));
    q.set(`${prefix}.hxs`, c.heatmapXOrder ?? null, 'dim_asc');
    q.set(`${prefix}.hys`, c.heatmapYOrder ?? null, 'dim_asc');
  }
  else if (supportsBreakdown(c.chartType)) {
    q.set(`${prefix}.by`, c.breakdownDim, d.breakdownDim);
    if (target === 'series' && c.showUnknownBreakdown) q.set(`${prefix}.bunk`, '1');
  }
  const metric = linkMetrics.includes(c.metric) ? c.metric : markUnavailable ? unavailableMetric : null;
  q.set(`${prefix}.m`, metric, d.metric);
  if (validTableColumns(c, c.tableColumns)) q.set(`${prefix}.cols`, c.tableColumns.join(','));
  if (c.roundExposureAverages === true && supportsExposureAverageRounding(c)) q.set(`${prefix}.round`, '1');
  if (metric === 'develop_actions') {
    const tools = selectedDevelopTools(c);
    if (tools.length === 1) q.set(`${prefix}.tool`, tools[0]);
    else q.list(`${prefix}.tools`, tools);
  }
  if (target === 'series' || (target === 'categories' && !separate)) {
    if (c.topMode === 'percentile') q.set(`${prefix}.top`, (c.topPercentile ?? 90) + 'p');
    else if (c.topMode === 'all') q.set(`${prefix}.top`, 'all');
    else q.set(`${prefix}.top`, String(c.topN), String(d.topN));
  }
  if (separate) {
    if (c.xTopMode === 'percentile') q.set(`${prefix}.xtop`, (c.xTopPercentile ?? 90) + 'p');
    else if (c.xTopN !== undefined) q.set(`${prefix}.xtop`, String(c.xTopN));
  }
  if (c.chartType === 'pie' && c.pieRemainder) q.set(`${prefix}.other`, '1');
  q.set(`${prefix}.sort`, c.sortOrder, d.sortOrder);
  if (c.seriesOrder && SERIES_ORDERS.includes(c.seriesOrder) && canOrderExplorerSeries(c)) {
    q.set(`${prefix}.series`, c.seriesOrder);
  }
  if (!c.hideUnknown) q.set(`${prefix}.unk`, '1');
}

function writeExplorer(q: Writer, config: ExplorerChartConfig, markUnavailable: boolean) {
  writeExplorerView(q, config, 'e', markUnavailable);
  const views = config.viewSwitch;
  if (!views) return;
  const count = views.alternates.length + 1;
  const slot = viewPositions[views.active];
  const hasLabels = validViewLabels(views.labels) && views.labels.length === count;
  if (!slot || views.active >= count || count > MAX_CHART_VIEWS) return;
  if (count === 1 && (!hasLabels || views.labels[0] === DEFAULT_VIEW_LABELS[0])) return;
  q.set('e.view', slot);
  q.set('e.n', String(count), '2');
  if (hasLabels) views.labels.forEach((label, i) => q.set(`e.label${i + 1}`, label, DEFAULT_VIEW_LABELS[i]));
  views.alternates.forEach((view, i) => writeExplorerView(q, view, alternateViewPrefixes[i], markUnavailable));
}

// Use the same applicable fields and defaults as a bookmark. Looking at
// another tab changes the URL, but does not edit the panel or its labels.
export function explorerPanelKey(config: ExplorerChartConfig): string {
  const q = new Writer();
  writeExplorer(q, selectChartView(config, 0), true);
  return q.parts.join('&');
}

export function formatHash(s: NavigationState, { markUnavailable = false, explicitOverview = false } = {}): string {
  const q = new Writer();
  if (s.sample) q.set('sample', '1');
  writeFilters(q, s.filters);
  for (const key of dashboardKeys(s.tab)) {
    const [, ...values] = dashboardViews[key];
    const index = s.viewSelections[key] ?? 0;
    if (index > 0 && values[index]) q.set(`v.${key}`, values[index]);
  }
  switch (s.tab) {
    case 'explorer': writeExplorer(q, s.explorer, markUnavailable); break;
    case 'cleanup': q.set('v.field', cleanupKeys[s.cleanup], 'cam'); break;
    case 'travel':
      q.set('v.map', s.travel.mode, 'choropleth');
      q.set('v.scale', s.travel.colorScale ?? 'adaptive', 'adaptive');
      q.bounds('v.view', s.travel.bounds);
      if (s.travel.gpsYearMode === 'stacked_bar') q.set('v.year', 'count');
      if (s.travel.breakdownMode === 'source') q.set('v.by', 'source');
      break;
    case 'gear':
      if (s.gear.cameraMode === 'stacked_hbar_100') q.set('v.cam', 'pct');
      if (s.gear.lensMode === 'stacked_hbar_100') q.set('v.lens', 'pct');
      if (s.gear.compensationCount) q.set('v.comp.scale', 'count');
      break;
    case 'culling':
      if (s.cameraRate === 'rated_3_plus_rate') q.set('v.cam', 'stars');
      if (s.lensRate === 'rated_3_plus_rate') q.set('v.lens', 'stars');
      if (validGroupSize(s.cameraRateMinimum)) q.set('v.cam.min', String(s.cameraRateMinimum), String(DEFAULT_GROUP_SIZE));
      if (validGroupSize(s.lensRateMinimum)) q.set('v.lens.min', String(s.lensRateMinimum), String(DEFAULT_GROUP_SIZE));
      break;
    case 'overview':
      if (s.yearCameraMode === 'stacked_bar_100') q.set('v.year', 'pct');
      break;
    case 'develop': q.set('v.timeline', s.timelineMode, 'line'); break;
  }
  if ((s.tab === 'overview' || s.tab === 'culling') && s.ratingsExcludeUnrated) q.set('v.rated', '1');
  if (s.tab === 'overview' && !q.parts.length && !explicitOverview) return '';
  return '#/' + s.tab + (q.parts.length ? '?' + q.parts.join('&') : '');
}

export function formatViewLinkHash(state: NavigationState, includePrivateDetails = false): string {
  if (includePrivateDetails) return formatHash(state, { explicitOverview: true });
  const { viewSwitch, activityRange: _range, ...view } = state.explorer;
  const explorer = viewSwitch?.alternates.length
    ? { ...view, viewSwitch: {
      active: viewSwitch.active,
      alternates: viewSwitch.alternates.map(({ activityRange, ...rest }) => rest),
      labels: DEFAULT_VIEW_LABELS.slice(0, viewSwitch.alternates.length + 1),
    } }
    : view;
  return formatHash({
    ...state, explorer, filters: createDefaultFilters(), travel: { ...state.travel, bounds: null },
  }, { explicitOverview: true });
}

// Split raw list delimiters before decoding, so a literal comma, plus or
// percent in a catalogue name survives a round trip. Never read location.search.
class Reader {
  pending = new Map<string, string[]>();
  warning = false;

  constructor(query: string) {
    for (const pair of query.split('&')) {
      if (!pair) continue;
      const i = pair.indexOf('=');
      if (i <= 0) { this.warning = true; continue; }
      const key = pair.slice(0, i);
      if (!this.pending.has(key)) this.pending.set(key, []);
      this.pending.get(key)!.push(pair.slice(i + 1));
    }
  }

  take(key: string, mode: 'single' | 'list' | 'repeat' = 'single'): string[] {
    const raw = this.pending.get(key);
    if (!raw) return [];
    this.pending.delete(key);
    if (mode === 'single' && raw.length !== 1) { this.warning = true; return []; }
    const result: string[] = [];
    for (const part of mode === 'list' ? raw.flatMap(s => s.split(',')) : raw) {
      try {
        const value = decodeURIComponent(part.replace(/\+/g, ' '));
        if (value && !value.includes('\0')) result.push(value);
        else this.warning = true;
      } catch { this.warning = true; }
    }
    return result;
  }

  one(key: string) { return this.take(key)[0] ?? null; }

  choice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
    const value = this.one(key);
    if (value === null) return fallback;
    const selected = allowed.find(v => v === value);
    if (selected === undefined) this.warning = true;
    return selected ?? fallback;
  }

  flag(key: string, on = '1') { return this.choice(key, [on], '') === on; }

  members<T extends string>(key: string, allowed: readonly T[]): T[] {
    return canonical(this.take(key, 'list')).filter((v): v is T => {
      if (allowed.some(x => x === v)) return true;
      this.warning = true;
      return false;
    });
  }

  bounds(key: string): GpsViewportBounds | null {
    const raw = this.one(key);
    if (!raw) return null;
    const parts = raw.split(',');
    const [minLat, maxLat, minLon, maxLon] = parts.map(Number);
    if (parts.length === 4 && parts.every(s => /^-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?$/i.test(s))
      && minLat >= -90 && maxLat <= 90 && minLat < maxLat
      && Math.abs(minLon) <= 180 && Math.abs(maxLon) <= 180
      && minLon !== maxLon && !(minLon === 180 && maxLon === -180)) {
      return { minLat, maxLat, minLon, maxLon };
    }
    this.warning = true;
    return null;
  }
}

function readFilters(q: Reader): GlobalFilters {
  const f = createDefaultFilters();
  // Match-none wins over contradictory inclusions, just as in the query.
  // Don't leave invisible selected models behind an empty picker.
  for (const key of q.members('none', Object.keys(matchNone) as (keyof typeof matchNone)[])) {
    f[matchNone[key]] = true;
    if (q.pending.delete(key)) q.warning = true;
    if (key === 'cam' && q.pending.delete('cbrand')) q.warning = true;
    if (key === 'lens' && q.pending.delete('lbrand')) q.warning = true;
  }
  const year = q.one('y');
  if (year) {
    if (year.includes(',')) {
      const runs: Array<[number, number]> = [];
      for (const token of year.split(',')) {
        const match = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(token);
        const from = Number(match?.[1]);
        const to = Number(match?.[2] ?? match?.[1]);
        if (!isDateFilterYear(from) || !isDateFilterYear(to) || from > to) {
          runs.length = 0;
          break;
        }
        runs.push([from, to]);
      }
      if (runs.length === 0) {
        q.warning = true;
      } else {
        // The four-digit year domain bounds expansion even when runs overlap.
        const years: number[] = [];
        for (const [from, to] of runs.sort((a, b) => a[0] - b[0])) {
          for (let y = Math.max(from, (years.at(-1) ?? 0) + 1); y <= to; y++) years.push(y);
        }
        Object.assign(f, yearSetFilter(years));
      }
    } else {
      const match = /^(\d{1,4})?(?:-(\d{1,4})?)?$/.exec(year);
      const from = match?.[1] ? Number(match[1]) : null;
      const to = year.includes('-') ? (match?.[2] ? Number(match[2]) : null) : from;
      if ((!from && !to) || from === 0 || to === 0 || (from && to && from > to)) q.warning = true;
      else { f.yearFrom = from; f.yearTo = to; }
    }
  }
  const dateRange = q.one('d');
  if (dateRange) {
    const match = /^(\d{4}-\d{2}-\d{2})?(?:\.\.(\d{4}-\d{2}-\d{2})?)?$/.exec(dateRange);
    const from = match?.[1] || null;
    const to = dateRange.includes('..') ? (match?.[2] || null) : from;
    if ((!from && !to) || dateBoundsError(from, to)) {
      q.warning = true;
    } else {
      if (hasDateFilter(f)) q.warning = true;
      Object.assign(f, createDateFilters({ dateFrom: from, dateTo: to }));
    }
  }
  const datePreset = q.choice('d.preset', DATE_PRESETS, '');
  if (datePreset) {
    if (hasDateFilter(f)) q.warning = true;
    Object.assign(f, createDateFilters({ datePreset }));
  }
  for (const [key, field] of Object.entries(lists)) f[field] = canonical(q.take(key, 'list'));
  const gps = q.choice('gps', ['yes', 'no'], '');
  if (gps) f.gps = gps === 'yes' ? 'with_gps' : 'without_gps';
  f.includeOfflineGps = !q.flag('offgps', '0');
  f.locationBounds = q.bounds('bbox');
  const ratings = canonical(q.take('r', 'list'));
  if (ratings.length === 1 && /^[1-5]-$/.test(ratings[0])) f.minRating = Number(ratings[0][0]);
  else if (ratings.every(r => /^[0-5]$/.test(r))) f.ratings = ratings.length === 6 ? [] : ratings.map(Number);
  else q.warning = true;
  const picks = q.members('pick', ['picked', 'unflagged', 'rejected'] as const);
  if (picks.length === 1) f.pick = picks[0];
  else if (picks.length !== 3) f.picks = picks;
  const edit = q.choice('edit', ['yes', 'no'], '');
  if (edit) f.editStatus = edit === 'yes' ? 'edited' : 'unedited';
  f.editFeatures = q.members('feat', EDIT_FEATURE_DEFS.map(d => d.key));
  f.developKpis = q.members('develop', DEVELOP_KPI_KEYS);
  f.onlyHdr = q.flag('hdr');
  f.onlyBw = q.flag('bw');
  // A copy belongs to a photo or a video. "vc" modifies those media types
  // and cannot select a population on its own. Accept encoded commas too.
  const media = q.one('media');
  if (media === 'all') {
    f.media = 'all';
    f.excludeVirtualCopies = false;
  } else if (media !== null) {
    const types = media.split(',');
    const photos = types.includes('p');
    const videos = types.includes('v');
    if ((!photos && !videos) || types.some(type => !['p', 'v', 'vc'].includes(type))) {
      q.warning = true;
    } else {
      f.media = photos && videos ? 'all' : videos ? 'videos' : 'photos';
      f.excludeVirtualCopies = !types.includes('vc');
    }
  }
  f.excludeInvalidDates = !q.flag('invdate');
  f.includeSuspectedClockResets = q.flag('resets');
  if (f.includeSuspectedClockResets && !canFilterClockResets(f)) {
    f.includeSuspectedClockResets = false;
    q.warning = true;
  }
  f.focalLengthBucket = q.one('fl');
  f.keywords = canonical(q.take('kw', 'repeat'));
  f.collection = q.one('col');
  f.shootNames = canonical(q.take('shoot', 'repeat'));
  return f;
}

export function readSelectionFilters(key: string): GlobalFilters | null {
  const reader = new Reader(key);
  const filters = readFilters(reader);
  return reader.warning || reader.pending.size ? null : filters;
}

function readActivityRange(q: Reader, prefix: ExplorerViewPrefix, view: ExplorerViewConfig) {
  const range = { from: q.one(`${prefix}.from`), to: q.one(`${prefix}.to`) };
  if (!range.from && !range.to) return;
  if (validActivityRange(range)) view.activityRange = range;
  else q.warning = true;
}

function readExplorerView(q: Reader, prefix: ExplorerViewPrefix): ExplorerViewConfig {
  const c: ExplorerViewConfig = { ...DEFAULT_EXPLORER_CONFIG };
  c.chartType = q.choice(`${prefix}.type`, CHART_TYPES, c.chartType);
  if (c.chartType === 'gps_clusters') return configureExplorer(c);
  if (c.chartType === 'develop-tool-table') {
    const dimension = q.choice(`${prefix}.x`, READABLE_DIMENSIONS, c.xDim);
    if (isDevelopToolUseDimension(dimension)) c.xDim = dimension;
    else q.warning = true;
    c.hideUnknown = !q.flag(`${prefix}.unk`);
    if (q.flag(`${prefix}.batch`)) c.includeLikelyBatches = true;
    return configureExplorer(c);
  }
  const colorScale = q.choice(`${prefix}.scale`, c.chartType === 'world_map' ? ['linear', 'log'] : ['linear'], 'adaptive');
  if (colorScale !== 'adaptive') c.colorScale = colorScale;
  if (c.chartType === 'calendar') {
    c.calendarMetric = q.choice(`${prefix}.activity`, ACTIVITY_TYPES, 'captures');
    if (c.calendarMetric !== 'captures') readActivityRange(q, prefix, c);
    const period = q.one(`${prefix}.period`);
    if (validCalendarPeriod(period)) c.calendarPeriod = period;
    else if (period !== null) q.warning = true;
    const opening = q.choice(`${prefix}.open`, CALENDAR_OPENINGS, '');
    if (opening) c.calendarOpen = opening;
    const calendarBreakdowns: NonNullable<ExplorerViewConfig['calendarBreakdowns']> = {};
    const legacy = q.one(`${prefix}.by`);
    if (validCalendarBreakdown(c.calendarMetric, legacy)) calendarBreakdowns[c.calendarMetric] = legacy;
    else if (legacy !== null && legacy !== 'auto') q.warning = true;
    for (const activity of ACTIVITY_TYPES) {
      const breakdown = q.one(`${prefix}.by.${activity}`);
      if (validCalendarBreakdown(activity, breakdown)) calendarBreakdowns[activity] = breakdown;
      else if (breakdown !== null) q.warning = true;
    }
    c.calendarBreakdowns = calendarBreakdowns;
    return configureExplorer(c);
  }
  c.xDim = q.choice(`${prefix}.x`, READABLE_DIMENSIONS, c.xDim);
  if (c.chartType === 'heatmap') {
    c.yDim = q.choice(`${prefix}.y`, READABLE_DIMENSIONS, c.yDim);
    for (const [suffix, key] of [['hx', 'heatmapXLimit'], ['hy', 'heatmapYLimit']] as const) {
      const value = q.one(`${prefix}.${suffix}`);
      if (value === null) continue;
      if (/^\d{1,2}$/.test(value) && validHeatmapLimit(Number(value))) c[key] = Number(value);
      else q.warning = true;
    }
    c.heatmapXOrder = q.choice(`${prefix}.hxs`, SORT_ORDERS, 'dim_asc');
    c.heatmapYOrder = q.choice(`${prefix}.hys`, SORT_ORDERS, 'dim_asc');
  }
  else if (supportsBreakdown(c.chartType)) {
    c.breakdownDim = q.choice(`${prefix}.by`, [...READABLE_DIMENSIONS, 'none'] as const, c.breakdownDim);
    if (q.flag(`${prefix}.bunk`)) c.showUnknownBreakdown = true;
  }
  // Preserve the existing explanation for legacy saved charts opened in Explorer.
  c.metric = q.choice(`${prefix}.m`, readableMetrics, c.metric);
  const columns = q.one(`${prefix}.cols`)?.split(',');
  if (columns) {
    if (validTableColumns(c, columns)) c.tableColumns = columns;
    else q.warning = true;
  }
  if (q.flag(`${prefix}.round`)) {
    if (supportsExposureAverageRounding(c)) c.roundExposureAverages = true;
    else q.warning = true;
  }
  if (supportsUnratedExclusion(c)) {
    if (q.flag(`${prefix}.rated`)) c.excludeUnrated = true;
    if (q.flag(`${prefix}.showrated`)) c.showExcludeUnrated = true;
  }
  if (isActivityMetric(c.metric)) readActivityRange(q, prefix, c);
  if (c.metric === 'develop_actions') {
    const tool = q.one(`${prefix}.tool`);
    if (validDevelopTool(tool)) c.developTool = tool;
    else if (tool !== null) q.warning = true;
    const tools = q.take(`${prefix}.tools`, 'list');
    if (tools.length) {
      if (validDevelopTools(tools)) {
        if (c.developTool) q.warning = true;
        c.developTools = tools;
      } else q.warning = true;
    }
  }
  if (supportsGroupSize(c)) {
    c.minGroupSize = readMinimumGroupSize(q, `${prefix}.min`) ?? defaultExplorerGroupSize(c);
    if (q.flag(`${prefix}.showmin`)) c.showThreshold = true;
  }
  if (c.chartType === 'scatter') {
    c.yMetric = q.choice(`${prefix}.ym`, readableMetrics, c.metric === 'pick_rate' ? 'count' : 'pick_rate');
    if (q.flag(`${prefix}.rank`, 'cropped')) c.scatterRank = 'cropped';
    if (q.flag(`${prefix}.display`, 'table')) c.scatterView = 'table';
  }
  c.sortOrder = q.choice(`${prefix}.sort`, SORT_ORDERS, c.sortOrder);
  if (c.chartType === 'pie' && q.flag(`${prefix}.other`)) c.pieRemainder = true;
  c.hideUnknown = !q.flag(`${prefix}.unk`);
  const config = configureExplorer(c);
  const seriesOrder = q.choice(`${prefix}.series`, SERIES_ORDERS, '');
  if (seriesOrder) {
    if (canOrderExplorerSeries(config)) config.seriesOrder = seriesOrder;
    else q.warning = true;
  }
  const median = q.one(`${prefix}.median`);
  if (isMedianChoice(config, median)) config.median = median;
  else if (median) q.warning = true;
  const target = explorerLimitTarget(config);
  const separate = usesSeparateExplorerCategoryLimit(config);
  const top = q.one(`${prefix}.top`);
  if (top && (target === 'series' || (target === 'categories' && !separate))) {
    if (top === 'all' && target === 'categories') {
      config.topMode = 'all';
    } else if (c.chartType !== 'scatter' && /^[5-9]\dp$/.test(top)) {
      config.topMode = 'percentile';
      config.topPercentile = Number(top.slice(0, -1));
    } else if (/^\d{1,2}$/.test(top) && Number(top) >= (target === 'series' ? 2 : 1) && Number(top) <= 50) {
      config.topN = Number(top);
    } else q.warning = true;
  }
  const xtop = q.one(`${prefix}.xtop`);
  if (xtop && separate) {
    if (/^[5-9]\dp$/.test(xtop)) {
      config.xTopMode = 'percentile';
      config.xTopPercentile = Number(xtop.slice(0, -1));
    } else if (/^\d{1,2}$/.test(xtop) && Number(xtop) >= 1 && Number(xtop) <= 50) {
      config.xTopN = Number(xtop);
    } else q.warning = true;
  }
  return config;
}

function readMinimumGroupSize(q: Reader, key: string): number | undefined {
  const raw = q.one(key);
  if (raw === null) return;
  const size = Number(raw);
  if (/^\d+$/.test(raw) && validGroupSize(size)) return size;
  q.warning = true;
}

function readExplorer(q: Reader): ExplorerChartConfig {
  const config = readExplorerView(q, 'e');
  const selected = q.choice('e.view', viewPositions, '');
  if (!selected) return config;
  // Existing switch links have two views and omit e.n. A prefix with no
  // settings represents a default view in that slot.
  const count = q.pending.has('e.n') ? Number(q.choice('e.n', viewPositions, '')) : 2;
  const active = Number(selected) - 1;
  if (active >= count) {
    q.warning = true;
    return config;
  }
  const defaults = DEFAULT_VIEW_LABELS.slice(0, count);
  const customLabels = defaults.map((label, i) => q.one(`e.label${i + 1}`) ?? label);
  const labelsAreValid = validViewLabels(customLabels);
  if (!labelsAreValid) q.warning = true;
  const labels = labelsAreValid ? customLabels : defaults;
  if (count === 1 && labels[0] === defaults[0]) return config;
  return {
    ...config,
    viewSwitch: {
      active,
      labels,
      alternates: alternateViewPrefixes.slice(0, count - 1).map(prefix => readExplorerView(q, prefix)),
    },
  };
}

export function parseUrlState(hash: string) {
  const [path, ...query] = hash.replace(/^#\/?/, '').split('?');
  const q = new Reader(query.join('?'));
  const state = createNavigation();
  if (path && Object.hasOwn(TAB_TITLES, path)) state.tab = path as ActiveTab;
  else if (isNamedDashboardId(path)) state.tab = path;
  else if (path) q.warning = true;
  state.sample = q.flag('sample');
  state.filters = readFilters(q);
  for (const key of dashboardKeys(state.tab)) {
    const [, ...values] = dashboardViews[key];
    const index = values.indexOf(q.choice(`v.${key}`, values, values[0]));
    if (index > 0) state.viewSelections[key] = index;
  }
  switch (state.tab) {
    case 'explorer': state.explorer = readExplorer(q); break;
    case 'cleanup': {
      const field = q.one('v.field');
      const selected = (Object.keys(cleanupKeys) as (keyof CleanupRules)[])
        .find(k => cleanupKeys[k] === field);
      if (selected) state.cleanup = selected;
      else if (field) q.warning = true;
      break;
    }
    case 'travel': {
      if (q.flag('v.map', 'gps')) state.travel.mode = 'gps';
      const colorScale = q.choice('v.scale', ['linear', 'log'], 'adaptive');
      if (colorScale !== 'adaptive') state.travel.colorScale = colorScale;
      state.travel.bounds = q.bounds('v.view');
      if (q.flag('v.year', 'count')) state.travel.gpsYearMode = 'stacked_bar';
      if (q.flag('v.by', 'source')) state.travel.breakdownMode = 'source';
      break;
    }
    case 'gear':
      if (q.flag('v.cam', 'pct')) state.gear.cameraMode = 'stacked_hbar_100';
      if (q.flag('v.lens', 'pct')) state.gear.lensMode = 'stacked_hbar_100';
      if (q.flag('v.comp.scale', 'count')) state.gear.compensationCount = true;
      break;
    case 'culling':
      if (q.flag('v.cam', 'stars')) state.cameraRate = 'rated_3_plus_rate';
      if (q.flag('v.lens', 'stars')) state.lensRate = 'rated_3_plus_rate';
      for (const [key, field] of [['v.cam.min', 'cameraRateMinimum'], ['v.lens.min', 'lensRateMinimum']] as const) {
        const size = readMinimumGroupSize(q, key);
        if (size !== undefined) state[field] = size;
      }
      break;
    case 'overview':
      if (q.flag('v.year', 'pct')) state.yearCameraMode = 'stacked_bar_100';
      break;
    case 'develop':
      if (q.flag('v.timeline', 'stacked_bar')) state.timelineMode = 'stacked_bar';
      break;
  }
  if ((state.tab === 'overview' || state.tab === 'culling') && q.flag('v.rated')) state.ratingsExcludeUnrated = true;
  return { state, explicitPage: Boolean(path), warning: q.warning || q.pending.size > 0 };
}
