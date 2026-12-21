import type { CleanupRules, ExplorerChartConfig, GlobalFilters, GpsViewportBounds, MetricKey } from '../types/photo';
import {
  createDefaultFilters,
  EDIT_FEATURE_DEFS,
} from './sqlQueryBuilder';
import {
  CHART_TYPES, DEFAULT_EXPLORER_CONFIG, READABLE_DIMENSIONS, METRICS, SORT_ORDERS,
} from './explorerOptions';
import { canLimitExplorerCategories, configureExplorer, explorerLimitTarget, supportsBreakdown } from './explorerRules';
import {
  compressYearRuns, createDateFilters, dateBoundsError, hasDateFilter, isDateFilterYear, yearSetFilter,
} from './dateFilters';
import { isMedianChoice } from './medianRules';
import type { CullingRate } from './metrics';

export const TAB_TITLES = {
  overview: 'Overview', gear: 'Gear & Optics', travel: 'Travel & Map',
  culling: 'Culling & Tags', develop: 'Develop & AI', explorer: 'Chart Explorer',
  custom: 'Custom Board', cleanup: 'Cleanup Rules',
};
export type ActiveTab = keyof typeof TAB_TITLES;

export interface TravelState {
  mode: 'choropleth' | 'gps';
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
}

export interface NavigationState {
  tab: ActiveTab;
  sample: boolean;
  filters: GlobalFilters;
  explorer: ExplorerChartConfig;
  travel: TravelState;
  gear: GearState;
  cleanup: keyof CleanupRules;
  yearCameraMode: 'stacked_bar' | 'stacked_bar_100';
  timelineMode: 'line' | 'stacked_bar';
  cameraRate: CullingRate;
  lensRate: CullingRate;
}

export function createNavigation(): NavigationState {
  return {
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
  country: 'countries', color: 'colorLabels', file: 'fileFormats',
  ap: 'apertureBuckets', iso: 'isoBuckets', shutter: 'shutterBuckets',
} as const;
const chips = {
  fl35: 'focalLength35mmBucket', fl: 'focalLengthBucket',
  kw: 'keyword', col: 'collection', shoot: 'shootName',
} as const;
const matchNone = {
  cam: 'camerasMatchNone', lens: 'lensesMatchNone', sensor: 'sensorFormatsMatchNone',
  ctype: 'cameraTypesMatchNone', mount: 'cameraMountsMatchNone',
  ltype: 'lensTypesMatchNone', lspeed: 'lensSpeedClassesMatchNone',
  laptype: 'lensApertureTypesMatchNone', lfocal: 'lensFocalClassesMatchNone',
  lcov: 'lensFocalCoveragesMatchNone', ltrait: 'lensTraitsMatchNone',
  country: 'countriesMatchNone', file: 'fileFormatsMatchNone', r: 'ratingsMatchNone',
  pick: 'picksMatchNone', color: 'colorLabelsMatchNone', feat: 'editFeaturesMatchNone',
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
  if (f.years.length > 0) {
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
    if ((key === 'ap' || key === 'iso' || key === 'shutter') && f[matchNone[key]]) continue;
    q.list(key, f[field]);
  }
  if (f.gps !== 'all') q.set('gps', f.gps === 'with_gps' ? 'yes' : 'no');
  if (!f.includeOfflineGps) q.set('offgps', '0');
  q.bounds('bbox', f.locationBounds);
  if (f.minRating) q.set('r', f.minRating + '-');
  else q.list('r', f.ratings.map(String));
  q.list('pick', f.pick === 'all' ? f.picks : [f.pick]);
  if (f.onlyEdited || f.editStatus === 'edited') q.set('edit', 'yes');
  else if (f.editStatus === 'unedited') q.set('edit', 'no');
  q.list('feat', f.editFeatures);
  if (f.onlyHdr) q.set('hdr', '1');
  if (f.onlyBw) q.set('bw', '1');
  q.set('media', f.media, 'photos');
  if (!f.excludeInvalidDates) q.set('invdate', '1');
  if (!f.excludeVirtualCopies) q.set('vc', '1');
  if (f.includeSuspectedClockResets) q.set('resets', '1');
  for (const [key, field] of Object.entries(chips)) q.set(key, f[field]);
  q.list('none', Object.entries(matchNone).filter(([, field]) => f[field]).map(([key]) => key));
}

export function filterKey(filters: GlobalFilters): string {
  const q = new Writer();
  writeFilters(q, filters);
  return q.parts.join('&');
}

function writeExplorer(q: Writer, c: ExplorerChartConfig) {
  const d = DEFAULT_EXPLORER_CONFIG;
  q.set('e.type', c.chartType, d.chartType);
  q.set('e.x', c.xDim, d.xDim);
  if (c.chartType === 'heatmap') q.set('e.y', c.yDim, d.yDim);
  else if (supportsBreakdown(c.chartType)) {
    q.set('e.by', c.breakdownDim, d.breakdownDim);
    if (explorerLimitTarget(c) === 'series' && c.showUnknownBreakdown) q.set('e.bunk', '1');
  }
  q.set('e.m', c.metric, d.metric);
  if (explorerLimitTarget(c)) {
    if (c.topMode === 'percentile') q.set('e.top', (c.topPercentile ?? 90) + 'p');
    else if (c.topMode === 'all') q.set('e.top', 'all');
    else q.set('e.top', String(c.topN), String(d.topN));
  }
  if (explorerLimitTarget(c) === 'series' && canLimitExplorerCategories(c)) {
    if (c.xTopMode === 'percentile') q.set('e.xtop', (c.xTopPercentile ?? 90) + 'p');
    else if (c.xTopN !== undefined) q.set('e.xtop', String(c.xTopN));
  }
  q.set('e.sort', c.sortOrder, d.sortOrder);
  if (!c.hideUnknown) q.set('e.unk', '1');
  if (c.colorScale === 'linear') q.set('e.scale', 'linear');
  if (isMedianChoice(c, c.median)) q.set('e.median', c.median);
}

export function formatHash(s: NavigationState): string {
  const q = new Writer();
  if (s.sample) q.set('sample', '1');
  writeFilters(q, s.filters);
  switch (s.tab) {
    case 'explorer': writeExplorer(q, s.explorer); break;
    case 'cleanup': q.set('v.field', cleanupKeys[s.cleanup], 'cam'); break;
    case 'travel':
      q.set('v.map', s.travel.mode, 'choropleth');
      q.bounds('v.view', s.travel.bounds);
      if (s.travel.gpsYearMode === 'stacked_bar') q.set('v.year', 'count');
      if (s.travel.breakdownMode === 'source') q.set('v.by', 'source');
      break;
    case 'gear':
      if (s.gear.cameraMode === 'stacked_hbar_100') q.set('v.cam', 'pct');
      if (s.gear.lensMode === 'stacked_hbar_100') q.set('v.lens', 'pct');
      break;
    case 'culling':
      if (s.cameraRate === 'rated_3_plus_rate') q.set('v.cam', 'stars');
      if (s.lensRate === 'rated_3_plus_rate') q.set('v.lens', 'stars');
      break;
    case 'overview':
      if (s.yearCameraMode === 'stacked_bar_100') q.set('v.year', 'pct');
      break;
    case 'develop': q.set('v.timeline', s.timelineMode, 'line'); break;
  }
  if (s.tab === 'overview' && !q.parts.length) return '';
  return '#/' + s.tab + (q.parts.length ? '?' + q.parts.join('&') : '');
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

  take(key: string, list = false): string[] {
    const raw = this.pending.get(key);
    if (!raw) return [];
    this.pending.delete(key);
    if (!list && raw.length !== 1) { this.warning = true; return []; }
    const result: string[] = [];
    for (const part of list ? raw.flatMap(s => s.split(',')) : raw) {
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
    return canonical(this.take(key, true)).filter((v): v is T => {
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
  for (const [key, field] of Object.entries(lists)) f[field] = canonical(q.take(key, true));
  const gps = q.choice('gps', ['yes', 'no'], '');
  if (gps) f.gps = gps === 'yes' ? 'with_gps' : 'without_gps';
  f.includeOfflineGps = !q.flag('offgps', '0');
  f.locationBounds = q.bounds('bbox');
  const ratings = canonical(q.take('r', true));
  if (ratings.length === 1 && /^[1-5]-$/.test(ratings[0])) f.minRating = Number(ratings[0][0]);
  else if (ratings.every(r => /^[0-5]$/.test(r))) f.ratings = ratings.length === 6 ? [] : ratings.map(Number);
  else q.warning = true;
  const picks = q.members('pick', ['picked', 'unflagged', 'rejected'] as const);
  if (picks.length === 1) f.pick = picks[0];
  else if (picks.length !== 3) f.picks = picks;
  const edit = q.choice('edit', ['yes', 'no'], '');
  if (edit) f.editStatus = edit === 'yes' ? 'edited' : 'unedited';
  f.editFeatures = q.members('feat', EDIT_FEATURE_DEFS.map(d => d.key));
  f.onlyHdr = q.flag('hdr');
  f.onlyBw = q.flag('bw');
  f.media = q.choice('media', ['photos', 'all', 'videos'], 'photos');
  f.excludeInvalidDates = !q.flag('invdate');
  f.excludeVirtualCopies = !q.flag('vc');
  f.includeSuspectedClockResets = q.flag('resets');
  if (f.includeSuspectedClockResets && (f.media === 'photos' || !f.excludeInvalidDates)) {
    f.includeSuspectedClockResets = false;
    q.warning = true;
  }
  for (const [key, field] of Object.entries(chips)) f[field] = q.one(key);
  return f;
}

function readExplorer(q: Reader) {
  const c = { ...DEFAULT_EXPLORER_CONFIG };
  c.chartType = q.choice('e.type', CHART_TYPES, c.chartType);
  c.xDim = q.choice('e.x', READABLE_DIMENSIONS, c.xDim);
  if (c.chartType === 'heatmap') c.yDim = q.choice('e.y', READABLE_DIMENSIONS, c.yDim);
  else if (supportsBreakdown(c.chartType)) {
    c.breakdownDim = q.choice('e.by', [...READABLE_DIMENSIONS, 'none'] as const, c.breakdownDim);
    if (q.flag('e.bunk')) c.showUnknownBreakdown = true;
  }
  // Preserve the existing explanation for legacy saved charts opened in Explorer.
  c.metric = q.choice('e.m', [...METRICS, 'keeper_rate' as MetricKey], c.metric);
  c.sortOrder = q.choice('e.sort', SORT_ORDERS, c.sortOrder);
  c.hideUnknown = !q.flag('e.unk');
  if (q.flag('e.scale', 'linear')) c.colorScale = 'linear';
  const config = configureExplorer(c);
  const median = q.one('e.median');
  if (isMedianChoice(config, median)) config.median = median;
  else if (median) q.warning = true;
  const target = explorerLimitTarget(config);
  const top = q.one('e.top');
  if (top && target) {
    if (top === 'all' && target === 'categories') {
      config.topMode = 'all';
    } else if (/^[5-9]\dp$/.test(top)) {
      config.topMode = 'percentile';
      config.topPercentile = Number(top.slice(0, -1));
    } else if (/^\d{1,2}$/.test(top) && Number(top) >= (target === 'series' ? 2 : 1) && Number(top) <= 50) {
      config.topN = Number(top);
    } else q.warning = true;
  }
  const xtop = q.one('e.xtop');
  if (xtop && target === 'series' && canLimitExplorerCategories(config)) {
    if (/^[5-9]\dp$/.test(xtop)) {
      config.xTopMode = 'percentile';
      config.xTopPercentile = Number(xtop.slice(0, -1));
    } else if (/^\d{1,2}$/.test(xtop) && Number(xtop) >= 1 && Number(xtop) <= 50) {
      config.xTopN = Number(xtop);
    } else q.warning = true;
  }
  return config;
}

export function parseUrlState(hash: string) {
  const [path, ...query] = hash.replace(/^#\/?/, '').split('?');
  const q = new Reader(query.join('?'));
  const state = createNavigation();
  if (path && Object.hasOwn(TAB_TITLES, path)) state.tab = path as ActiveTab;
  else if (path) q.warning = true;
  state.sample = q.flag('sample');
  state.filters = readFilters(q);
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
    case 'travel':
      if (q.flag('v.map', 'gps')) state.travel.mode = 'gps';
      state.travel.bounds = q.bounds('v.view');
      if (q.flag('v.year', 'count')) state.travel.gpsYearMode = 'stacked_bar';
      if (q.flag('v.by', 'source')) state.travel.breakdownMode = 'source';
      break;
    case 'gear':
      if (q.flag('v.cam', 'pct')) state.gear.cameraMode = 'stacked_hbar_100';
      if (q.flag('v.lens', 'pct')) state.gear.lensMode = 'stacked_hbar_100';
      break;
    case 'culling':
      if (q.flag('v.cam', 'stars')) state.cameraRate = 'rated_3_plus_rate';
      if (q.flag('v.lens', 'stars')) state.lensRate = 'rated_3_plus_rate';
      break;
    case 'overview':
      if (q.flag('v.year', 'pct')) state.yearCameraMode = 'stacked_bar_100';
      break;
    case 'develop':
      if (q.flag('v.timeline', 'stacked_bar')) state.timelineMode = 'stacked_bar';
      break;
  }
  return { state, warning: q.warning || q.pending.size > 0 };
}
