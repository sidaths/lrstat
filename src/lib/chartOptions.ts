import {
  echarts,
  type EChartsOption,
  type SeriesOption,
  type XAXisComponentOption,
  type YAXisComponentOption,
} from './echartsCore';
import type { LineSeriesOption, TooltipComponentPositionCallback } from 'echarts';
import type { ExplorerRow, GpsPointRow, HeatmapCell, HeatmapGrid } from './duckdbEngine';
import {
  APERTURE_BUCKET_LIMITS,
  COMPENSATION_ORDER,
  APERTURE_BUCKET_ORDER,
  bucketAperture,
  bucketFocalLength,
  bucketIso,
  type BucketLimits,
  bucketShutter,
  FOCAL_LENGTH_BUCKET_LIMITS,
  FOCAL_LENGTH_BUCKET_ORDER,
  formatShutterLabel,
  ISO_BUCKET_LIMITS,
  ISO_BUCKET_ORDER,
  SENSOR_FORMAT_ORDER,
  SHUTTER_BUCKET_LIMITS,
  SHUTTER_BUCKET_ORDER,
} from './exifFormat';
import { UNKNOWN_VIDEO_FORMAT } from './catalogFilters';
import { atlasCountry } from './atlasCountry';
import { isCullingRateStack, metricIssue } from './explorerRules';
import { dimensionLabel, hasAlphabeticOrder } from './explorerOptions';
import { formatActivityMedianDate } from './dateFilters';
import {
  LENS_APERTURE_TYPE_ORDER,
  LENS_FOCAL_CLASS_ORDER,
  LENS_SPEED_ORDER,
  LENS_TYPE_ORDER,
} from './lensSpecsParser';
import { countUnit, formatEditTimeValue, membershipUnit, populationDetail, populationValue, stackShareRows } from './metricPresentation';
import { countPercentage, DEVELOP_TOOL_ACTION_BUCKETS, isActivityMetric, isCountMetric, isEditTimeMetric, METRIC_DEFINITIONS, metricSuffix } from './metrics';
import { formatStorageMb, formatStorageTick } from './fileSize';
import { medianAxis, ORDERED_AREA_MEDIAN_DIMS } from './medianRules';
import { loadWorldGeoJson, type WorldGeoJson } from './geoLookup';
import {
  DEFAULT_ECHARTS_WORLD_ZOOM,
  ECHARTS_MERCATOR_WORLD_BOUNDS,
  ECHARTS_MERCATOR_WORLD_CENTER,
  gpsClusterLabel,
  MAX_ECHARTS_WORLD_ZOOM,
  projectMercatorY,
  projectWorldGeoJsonToMercator,
} from './gpsMapUtils';
import { LOCATION_SOURCE_LABELS } from '../types/photo';
import type { ColorScaleMode, DimensionKey, ExplorerChartConfig, MediaFilter, SortOrder } from '../types/photo';

export const CHART_PALETTE_DARK = [
  '#f59e0b',
  '#06b6d4',
  '#6366f1',
  '#10b981',
  '#f43f5e',
  '#a855f7',
  '#14b8a6',
  '#f97316',
  '#3b82f6',
  '#ec4899',
  '#84cc16',
  '#94a3b8',
];

export const CHART_PALETTE_LIGHT = [
  '#eb8a4d',
  '#4ca9c4',
  '#7b84eb',
  '#4eb58c',
  '#e8738a',
  '#a47ee0',
  '#4eb3a8',
  '#dea44b',
  '#6299e6',
  '#df79ad',
  '#85ba5c',
  '#8494aa',
];

const HEATMAP_ADAPTIVE_MEDIAN_TARGET = 0.3;
const HEATMAP_ADAPTIVE_GAMMA_MIN = 0.45;
const HEATMAP_ADAPTIVE_GAMMA_MAX = 1.0;

/**
 * Pick gamma in [0.45, 1.0] from positive values so skewed data keeps
 * peaks vivid while even distributions remain linear.
 */
export function computeAdaptiveHeatmapGamma(values: readonly number[]): number {
  const pos = values
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  if (pos.length < 3) {
    return HEATMAP_ADAPTIVE_GAMMA_MAX;
  }
  const mid = Math.floor(pos.length / 2);
  const median = pos.length % 2 === 1 ? pos[mid] : (pos[mid - 1] + pos[mid]) / 2;
  const maxVal = pos[pos.length - 1];
  if (median <= 0 || maxVal <= 0 || median >= maxVal) {
    return HEATMAP_ADAPTIVE_GAMMA_MAX;
  }
  const ratio = median / maxVal;
  if (ratio >= HEATMAP_ADAPTIVE_MEDIAN_TARGET) {
    return HEATMAP_ADAPTIVE_GAMMA_MAX;
  }
  const raw = Math.log(HEATMAP_ADAPTIVE_MEDIAN_TARGET) / Math.log(ratio);
  return Math.max(HEATMAP_ADAPTIVE_GAMMA_MIN, Math.min(HEATMAP_ADAPTIVE_GAMMA_MAX, raw));
}

/** Scale a heatmap value into [0, 1] using an adaptive power curve. */
export function scaleAdaptiveHeatmapValue(
  value: number,
  maxVal: number,
  gamma: number
): number {
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(maxVal) || maxVal <= 0) {
    return 0;
  }
  return Math.min(1, value / maxVal) ** gamma;
}

/**
 * Inverts `scaleAdaptiveHeatmapValue` back to a raw value for legend labels
 * and tooltips across heatmaps, calendars and world choropleths.
 */
export function unscaleAdaptiveHeatmapValue(
  scaled: number,
  maxVal: number,
  gamma: number
): number {
  if (
    !Number.isFinite(scaled) ||
    scaled <= 0 ||
    !Number.isFinite(maxVal) ||
    maxVal <= 0 ||
    !Number.isFinite(gamma) ||
    gamma <= 0
  ) {
    return 0;
  }
  return maxVal * Math.min(1, scaled) ** (1 / gamma);
}

/** Use the same curve for cell fills and the inverse readout on the legend. */
export function buildHeatmapScale(values: readonly number[], mode: ColorScaleMode = 'adaptive') {
  const maxVal = values.reduce((max, n) => n > max ? n : max, 0);
  const gamma = mode === 'linear' ? 1 : computeAdaptiveHeatmapGamma(values);
  return {
    maxVal,
    scale: (raw: number) => scaleAdaptiveHeatmapValue(raw, maxVal, gamma),
    unscale: (value: number) => unscaleAdaptiveHeatmapValue(value, maxVal, gamma),
  };
}

// ECharts links a 12 CSS pixel band to the matching values in the chart.
// For HTML legends, measure the gradient itself, excluding labels and handles.
export function legendHoverRange(offset: number, width: number): [number, number] | null {
  if (width <= 0) return null;
  const x = Math.max(0, Math.min(width, offset));
  return [Math.max(0, (x - 6) / width), Math.min(1, (x + 6) / width)];
}

export interface ChartThemeColors {
  palette: string[];
  surface: string;
  text: string;
  muted: string;
  axisLine: string;
  splitLine: string;
  axisPointerLine: string;
  axisPointerShadow: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipShadow: string;
  tooltipActiveText: string;
  tooltipActiveBg: string;
  tooltipActiveBorder: string;
  heatmapRange: string[];
  heatmapSplitArea: string;
  heatmapBorder: string;
  heatmapEmphasisShadow: string;
  mapArea: string;
  mapOcean: string;
  mapBorder: string;
  mapVisualRange: string[];
  mapEmphasisArea: string;
  mapEmphasisLabel: string;
  mapEmphasisLabelBorder: string;
  gpsPoint: string;
  gpsPointBorder: string;
  gpsPointEmphasis: string;
  treemapLabel: string;
  treemapLabelShadow: string;
  areaOpacity: number;
  medianLine: string;
  medianLabelBg: string;
  medianLabelBorder: string;
  medianLabelText: string;
}

let worldMapRegistered = false;
let worldMapPromise: Promise<void> | null = null;

export function isWorldMapRegistered(): boolean {
  return worldMapRegistered;
}

export function registerMercatorMap(name: string, geo: WorldGeoJson) {
  echarts.registerMap(
    name,
    projectWorldGeoJsonToMercator(geo) as unknown as Parameters<typeof echarts.registerMap>[1]
  );
}

export async function ensureWorldMapRegistered(): Promise<void> {
  if (worldMapRegistered) return;
  if (!worldMapPromise) {
    worldMapPromise = loadWorldGeoJson()
      .then((geo) => {
        registerMercatorMap('world', geo);
        worldMapRegistered = true;
      })
      .catch((err) => {
        worldMapPromise = null;
        throw err;
      });
  }
  return worldMapPromise;
}

export function getThemeColors(theme: 'dark' | 'light'): ChartThemeColors {
  return theme === 'dark'
    ? {
        palette: CHART_PALETTE_DARK,
        surface: '#151922',
        text: '#cbd5e1',
        muted: '#7c8da6',
        axisLine: 'rgba(148, 163, 184, 0.22)',
        splitLine: 'rgba(148, 163, 184, 0.12)',
        axisPointerLine: 'rgba(148, 163, 184, 0.35)',
        axisPointerShadow: 'rgba(148, 163, 184, 0.08)',
        tooltipBg: '#1b2130',
        tooltipBorder: '#343f5a',
        tooltipShadow: 'box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);',
        tooltipActiveText: '#ffffff',
        tooltipActiveBg: 'rgba(148, 163, 184, 0.18)',
        tooltipActiveBorder: 'rgba(203, 213, 225, 0.32)',
        heatmapRange: ['#1b2636', '#1c4252', '#216e70', '#c49a2a', '#f0701e', '#f43f3f'],
        heatmapSplitArea: 'rgba(148, 163, 184, 0.04)',
        heatmapBorder: '#151922',
        heatmapEmphasisShadow: 'rgba(0, 0, 0, 0.5)',
        mapArea: '#1e2433',
        mapOcean: '#151922',
        mapBorder: '#343f5a',
        mapVisualRange: ['#1d334d', '#1d4d5e', '#217475', '#c49a2a', '#f0701e', '#f43f3f'],
        mapEmphasisArea: '#fbbf24',
        mapEmphasisLabel: '#0f172a',
        mapEmphasisLabelBorder: 'rgba(255, 255, 255, 0.65)',
        gpsPoint: '#f59e0b',
        gpsPointBorder: 'rgba(13, 15, 20, 0.45)',
        gpsPointEmphasis: '#fbbf24',
        treemapLabel: '#ffffff',
        treemapLabelShadow: 'rgba(0, 0, 0, 0.45)',
        areaOpacity: 0.22,
        medianLine: '#fb7185',
        medianLabelBg: '#1b2130',
        medianLabelBorder: 'rgba(251, 113, 133, 0.55)',
        medianLabelText: '#fda4af',
      }
    : {
        palette: CHART_PALETTE_LIGHT,
        surface: '#ffffff',
        text: '#334155',
        muted: '#5b6b82',
        axisLine: 'rgba(15, 23, 42, 0.16)',
        splitLine: 'rgba(15, 23, 42, 0.08)',
        axisPointerLine: 'rgba(15, 23, 42, 0.25)',
        axisPointerShadow: 'rgba(15, 23, 42, 0.05)',
        tooltipBg: '#ffffff',
        tooltipBorder: '#cbd5e1',
        tooltipShadow: 'box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);',
        tooltipActiveText: '#020617',
        tooltipActiveBg: 'rgba(15, 23, 42, 0.08)',
        tooltipActiveBorder: 'rgba(15, 23, 42, 0.18)',
        heatmapRange: ['#edf2f6', '#c4dcdf', '#c4d8ad', '#f0c465', '#e6732e', '#bd2a3e'],
        heatmapSplitArea: 'rgba(15, 23, 42, 0.025)',
        heatmapBorder: '#ffffff',
        heatmapEmphasisShadow: 'rgba(15, 23, 42, 0.22)',
        mapArea: '#e8edf3',
        mapOcean: '#ffffff',
        mapBorder: '#a3b1c2',
        mapVisualRange: ['#d2e3ef', '#aed2d7', '#b8d19e', '#f0c465', '#e6732e', '#bd2a3e'],
        mapEmphasisArea: '#5aa7d4',
        mapEmphasisLabel: '#0f172a',
        mapEmphasisLabelBorder: 'rgba(255, 255, 255, 0.75)',
        gpsPoint: '#e57f45',
        gpsPointBorder: 'rgba(255, 255, 255, 0.85)',
        gpsPointEmphasis: '#c25424',
        treemapLabel: '#0f172a',
        treemapLabelShadow: 'rgba(255, 255, 255, 0.45)',
        areaOpacity: 0.22,
        medianLine: '#c2410c',
        medianLabelBg: '#fff7ed',
        medianLabelBorder: 'rgba(194, 65, 12, 0.45)',
        medianLabelText: '#9a3412',
      };
}

export interface LegendLayout {
  mode: 'single' | 'two-row' | 'paged';
  rows: 1 | 2;
  bottomPadding: number;
  pages: string[][][];
}

export interface ResponsiveLegendResult {
  option: EChartsOption;
  page: number;
  totalPages: number;
}

let chartMeasureCtx: CanvasRenderingContext2D | null | undefined;

function measureChartTextWidth(text: string): number {
  if (chartMeasureCtx === undefined) {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      chartMeasureCtx = canvas.getContext('2d');
      if (chartMeasureCtx) {
        chartMeasureCtx.font = '12px sans-serif';
      }
    } else {
      chartMeasureCtx = null;
    }
  }
  const raw = chartMeasureCtx ? chartMeasureCtx.measureText(text).width : text.length * 7.2;
  return raw * 1.06;
}

function measureLegendRowWidth(widths: number[], start: number, end: number, itemGap: number): number {
  if (end <= start) return 0;
  let total = 0;
  for (let i = start; i < end; i++) {
    total += widths[i];
    if (i > start) total += itemGap;
  }
  return total;
}

function splitIntoTwoBalancedRows(
  sliceNames: string[],
  sliceWidths: number[],
  maxRowWidth: number,
  itemGap: number
): [string[], string[]] | null {
  let bestSplit = -1;
  let bestDiff = Infinity;
  let bestTopWidth = -1;
  for (let split = 1; split < sliceNames.length; split++) {
    const w1 = measureLegendRowWidth(sliceWidths, 0, split, itemGap);
    const w2 = measureLegendRowWidth(sliceWidths, split, sliceNames.length, itemGap);
    if (w1 <= maxRowWidth && w2 <= maxRowWidth) {
      const diff = Math.abs(w1 - w2);
      if (diff < bestDiff - 0.5 || (Math.abs(diff - bestDiff) <= 0.5 && w1 > bestTopWidth)) {
        bestDiff = diff;
        bestSplit = split;
        bestTopWidth = w1;
      }
    }
  }
  if (bestSplit === -1) return null;
  return [sliceNames.slice(0, bestSplit), sliceNames.slice(bestSplit)];
}

/**
 * Picks a 1-row plain, balanced 2-row plain, or ordered multi-page 2-row
 * legend layout depending on measured legend labels vs. available chart width.
 */
export function computeLegendLayout(names: string[], containerWidth = 640): LegendLayout {
  if (names.length === 0) {
    return { mode: 'single', rows: 1, bottomPadding: 46, pages: [[[]]] };
  }
  const maxRowWidth = Math.max(200, containerWidth - 24);
  const itemGap = 10;
  const itemWidths = names.map((name) => Math.min(maxRowWidth, 32 + measureChartTextWidth(name)));
  const totalWidth = measureLegendRowWidth(itemWidths, 0, names.length, itemGap);

  if (totalWidth <= maxRowWidth) {
    return { mode: 'single', rows: 1, bottomPadding: 46, pages: [[names]] };
  }

  const twoRow = totalWidth <= 2 * maxRowWidth + itemGap
    ? splitIntoTwoBalancedRows(names, itemWidths, maxRowWidth, itemGap) : null;
  if (twoRow) {
    return {
      mode: 'two-row',
      rows: 2,
      bottomPadding: 70,
      pages: [twoRow],
    };
  }

  // Overflow beyond 2 plain rows: pack ordered 2-row pages sequentially.
  const packRowEnd = (start: number): number => {
    let width = itemWidths[start];
    let idx = start + 1;
    while (idx < names.length && width + itemGap + itemWidths[idx] <= maxRowWidth) {
      width += itemGap + itemWidths[idx];
      idx += 1;
    }
    return idx;
  };

  const pages: string[][][] = [];
  let cursor = 0;
  while (cursor < names.length) {
    const row1End = packRowEnd(cursor);
    if (row1End >= names.length) {
      pages.push([names.slice(cursor, row1End)]);
      cursor = row1End;
      break;
    }
    const row2End = packRowEnd(row1End);
    const balanced = splitIntoTwoBalancedRows(
      names.slice(cursor, row2End),
      itemWidths.slice(cursor, row2End),
      maxRowWidth,
      itemGap
    );
    if (balanced) {
      pages.push(balanced);
    } else {
      pages.push([names.slice(cursor, row1End), names.slice(row1End, row2End)]);
    }
    cursor = row2End;
  }

  return {
    mode: 'paged',
    rows: 2,
    bottomPadding: 70,
    pages,
  };
}

type LegendRowDataItem =
  | string
  | {
      name: string;
      itemStyle: { opacity: number };
      lineStyle: { opacity: number };
      textStyle: { opacity: number };
    };

function createLegendRowOption(
  data: LegendRowDataItem[],
  bottom: number,
  tc: ChartThemeColors,
  itemGap = 10,
  selected?: Record<string, boolean>
) {
  return {
    type: 'plain' as const,
    left: 'center' as const,
    bottom,
    padding: [2, 5] as [number, number],
    itemGap,
    data,
    textStyle: { color: tc.text },
    pageIconColor: tc.text,
    pageIconInactiveColor: tc.muted,
    pageTextStyle: { color: tc.text },
    ...(selected && Object.keys(selected).length > 0 ? { selected } : {}),
  };
}

function buildLegendOptionForPage(
  layout: LegendLayout,
  pageIndex: number,
  tc: ChartThemeColors,
  itemGap = 10,
  selected?: Record<string, boolean>,
  activeSeriesName: string | null = null
): NonNullable<EChartsOption['legend']> {
  const safePage = Math.max(0, Math.min(pageIndex, layout.pages.length - 1));
  const pageRows = layout.pages[safePage] ?? [[]];
  const mapRowData = (names: string[]): LegendRowDataItem[] => {
    if (activeSeriesName === null) {
      return names;
    }
    return names.map((name) => {
      const opacity = name === activeSeriesName ? 1 : 0.25;
      return {
        name,
        itemStyle: { opacity },
        lineStyle: { opacity },
        textStyle: { opacity },
      };
    });
  };
  if (layout.rows === 1) {
    return createLegendRowOption(mapRowData(pageRows[0] ?? []), 0, tc, itemGap, selected);
  }
  if (pageRows.length === 1) {
    return createLegendRowOption(mapRowData(pageRows[0]), 24, tc, itemGap, selected);
  }
  return [
    createLegendRowOption(mapRowData(pageRows[0]), 24, tc, itemGap, selected),
    createLegendRowOption(mapRowData(pageRows[1]), 0, tc, itemGap, selected),
  ];
}

/**
 * Returns true if the ECharts option renders a multi-series legend that can
 * dim inactive legend items when hovering a series or legend entry.
 */
export function hasInteractiveSeriesLegend(option: EChartsOption): boolean {
  if (!option.legend) return false;
  const seriesArr = Array.isArray(option.series)
    ? option.series
    : option.series
      ? [option.series]
      : [];
  if (seriesArr.length === 0) return false;
  const first = seriesArr[0] as { type?: unknown };
  if (first?.type === 'pie') return false;
  return extractLegendNames(option).length > 1;
}

/**
 * Builds a partial `{ legend }` patch dimming non-active legend items when a
 * series is hovered (or restoring full opacity when `activeSeriesName` is null).
 */
export function buildActiveLegendPatch(
  option: EChartsOption,
  containerWidth: number,
  page: number,
  activeSeriesName: string | null,
  selected?: Record<string, boolean>
): Pick<EChartsOption, 'legend'> | null {
  if (!hasInteractiveSeriesLegend(option) || containerWidth <= 0) {
    return null;
  }
  const baseLegend = (Array.isArray(option.legend) ? option.legend[0] : option.legend) as
    | {
        itemGap?: number;
        textStyle?: { color?: string };
        pageIconInactiveColor?: string;
      }
    | undefined;
  if (!baseLegend) {
    return null;
  }
  const names = extractLegendNames(option);
  if (names.length <= 1) {
    return null;
  }
  const itemGap = baseLegend.itemGap ?? 10;
  const textColor = String(baseLegend.textStyle?.color ?? '#c8cdd5');
  const mutedColor = String(baseLegend.pageIconInactiveColor ?? '#8e96a3');
  const tc = { text: textColor, muted: mutedColor } as ChartThemeColors;
  const layout = computeLegendLayout(names, containerWidth);
  const safePage = Math.max(0, Math.min(page, layout.pages.length - 1));
  return {
    legend: buildLegendOptionForPage(
      layout,
      safePage,
      tc,
      itemGap,
      selected,
      activeSeriesName
    ),
  };
}

export function buildLegendOption(
  names: string[],
  tc: ChartThemeColors,
  containerWidth = 640,
  page = 0
): NonNullable<EChartsOption['legend']> {
  const layout = computeLegendLayout(names, containerWidth);
  return buildLegendOptionForPage(layout, page, tc);
}

/**
 * Extracts ordered legend label names from a chart option's series or pie data.
 */
export function extractLegendNames(option: EChartsOption): string[] {
  if (!option.legend) return [];
  const seriesArr = Array.isArray(option.series)
    ? option.series
    : option.series
      ? [option.series]
      : [];
  if (seriesArr.length === 0) return [];

  const first = seriesArr[0] as { type?: unknown; data?: unknown };
  if (first?.type === 'pie') {
    return (Array.isArray(first.data) ? first.data : [])
      .map((d) => String((d as { name?: unknown })?.name ?? ''))
      .filter(Boolean);
  }
  return Array.from(
    new Set(
      seriesArr
        .map((s) => String((s as { name?: unknown })?.name ?? ''))
        .filter(Boolean)
    )
  );
}

/**
 * Resolves a chart option's responsive legend (1-row, balanced 2-row, or unified
 * 2-row paged) along with the clamped page index and total page count.
 */
export function resolveResponsiveLegend(
  option: EChartsOption,
  containerWidth: number,
  page = 0,
  selected?: Record<string, boolean>,
  previousMedian?: string | null
): ResponsiveLegendResult {
  if (!option.legend || containerWidth <= 0) {
    return { option, page: 0, totalPages: 1 };
  }

  const baseLegend = (Array.isArray(option.legend) ? option.legend[0] : option.legend) as
    | {
        itemGap?: number;
        textStyle?: { color?: string };
        pageIconColor?: string;
        pageIconInactiveColor?: string;
      }
    | undefined;
  if (!baseLegend) {
    return { option, page: 0, totalPages: 1 };
  }

  const names = extractLegendNames(option);
  if (names.length === 0) {
    return { option, page: 0, totalPages: 1 };
  }

  const seriesArr = Array.isArray(option.series)
    ? option.series
    : option.series
      ? [option.series]
      : [];
  const first = seriesArr[0];

  const itemGap = baseLegend.itemGap ?? 10;
  const textColor = String(baseLegend.textStyle?.color ?? '#c8cdd5');
  const mutedColor = String(baseLegend.pageIconInactiveColor ?? '#8e96a3');
  const tc = { text: textColor, muted: mutedColor } as ChartThemeColors;
  const layout = computeLegendLayout(names, containerWidth);
  const safePage = Math.max(0, Math.min(page, layout.pages.length - 1));
  const legendOption = buildLegendOptionForPage(layout, safePage, tc, itemGap, selected);

  const next: EChartsOption = {
    ...option,
    legend: legendOption,
  };

  if (first?.type === 'pie') {
    // Outside labels compete with the circle on narrow cards. Keep the names
    // in the key, leaving room for a percentage and its leader on each side.
    // The welcome doughnut already labels its slices on the inside.
    const compact = containerWidth < 500 && layout.mode !== 'paged' && first.label?.position !== 'inside';
    const radius = layout.rows === 2 ? [38, 64] : [42, 72];
    // Radius is a percentage of the shorter side. Allow 68px per label.
    const outer = Math.max(36, Math.floor(100 * (1 - 2 * 68 / containerWidth)));
    const scale = compact ? Math.min(1, outer / radius[1]) : 1;
    const nextFirst = {
      ...first,
      center: layout.rows === 2 ? ['50%', '41%'] : ['50%', '46%'],
      radius: radius.map(r => `${Math.round(r * scale)}%`),
      ...(compact && {
        label: { ...first.label, formatter: '{d}%', bleedMargin: 4, distanceToLabelLine: 3 },
        labelLine: { ...first.labelLine, length: 8, length2: 6 },
      }),
    };
    next.series = Array.isArray(option.series)
      ? ([nextFirst, ...seriesArr.slice(1)] as EChartsOption['series'])
      : (nextFirst as EChartsOption['series']);
  } else if (option.grid && !Array.isArray(option.grid)) {
    const xAxisObj = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis;
    const rotate = Number(
      (xAxisObj as { axisLabel?: { rotate?: number } } | undefined)?.axisLabel?.rotate ?? 0
    );
    const hasRotatedX = rotate > 0;
    next.grid = {
      ...option.grid,
      bottom: layout.rows === 2 ? (hasRotatedX ? 96 : 70) : hasRotatedX ? 74 : 46,
    };
  }

  // A resize rebuilds the option. Restore the inspected horizontal reference
  // and keep the line and label consistent with the visible series.
  if (previousMedian || (selected && Object.values(selected).includes(false))) {
    const patch = buildActiveMedianPatch(option, null, { selected, previous: previousMedian, containerWidth });
    if (Array.isArray(patch?.series)) {
      const updates = new Map(patch.series.map(s => [s.id, s]));
      next.series = seriesArr.map(s => {
        const update = updates.get(s.id);
        return update ? { ...s, markLine: { ...s.markLine, ...update.markLine } } : s;
      });
    }
  }
  return {
    option: next,
    page: safePage,
    totalPages: layout.pages.length,
  };
}

/** Reuse the interactive row widths while giving every row its own space. */
export function buildFullLegendExport(
  option: EChartsOption,
  width: number,
  height: number,
  selected: Record<string, boolean>,
  previousMedian: string | null,
): { option: EChartsOption; height: number } | undefined {
  const names = extractLegendNames(option);
  const layout = computeLegendLayout(names, width);
  const maxTextWidth = width - 56;
  if (layout.mode !== 'paged' && !names.some(name => measureChartTextWidth(name) > maxTextWidth)) return;
  const resolved = resolveResponsiveLegend(option, width, 0, selected, previousMedian).option;
  const baseLegend = Array.isArray(resolved.legend) ? resolved.legend[0] : resolved.legend;
  let legendHeight = 0;
  const legend = layout.pages.flat().reverse().map(data => {
    const labels = new Map(data.map(name => [name, wrapLegendLabel(name, maxTextWidth)]));
    const bottom = legendHeight;
    legendHeight += 24 + 16 * Math.max(0, ...Array.from(labels.values(), lines => lines.length - 1));
    return {
      ...baseLegend, data, bottom, selectedMode: false as const,
      textStyle: { ...baseLegend?.textStyle, lineHeight: 16 },
      formatter: (name: string) => labels.get(name)?.join('\n') ?? name,
    };
  }).reverse();
  const extra = Math.max(0, legendHeight - layout.rows * 24);
  const grid = resolved.grid;
  const series = Array.isArray(resolved.series) ? resolved.series : [resolved.series];
  return {
    height: height + extra,
    option: {
      ...resolved, animation: false, legend,
      grid: grid && !Array.isArray(grid) && typeof grid.bottom === 'number'
        ? { ...grid, bottom: grid.bottom + extra } : grid,
      series: series.map(item => item?.type === 'pie' ? { ...item, bottom: extra } : item)
        .filter(item => item !== undefined),
    },
  };
}

function wrapLegendLabel(name: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const character of name) {
    if (line && measureChartTextWidth(line + character) > maxWidth) {
      const space = line.lastIndexOf(' ');
      lines.push(space > 0 ? line.slice(0, space) : line);
      line = space > 0 ? line.slice(space + 1) : '';
    }
    line += line || character !== ' ' ? character : '';
  }
  return [...lines, line];
}

const HEATMAP_LEFT_OVERHEAD = 16;
const HEATMAP_MIN_LEFT = 28;
const HEATMAP_MAX_LEFT = 140;
const HEATMAP_NARROW_MIN_CAP = 72;
const HEATMAP_RIGHT = 20;
const HEATMAP_BOTTOM = 72;
const nominalHeatmaps = new WeakMap<EChartsOption, readonly string[]>();

function shortenAxisLabel(label: string, width: number): string {
  if (measureChartTextWidth(label) <= width) return label;
  const chars = Array.from(label);
  let low = 0;
  let high = chars.length - 1;
  const middle = (keep: number) => {
    const head = Math.ceil(keep / 2);
    const tail = keep - head;
    return chars.slice(0, head).join('') + '…' + (tail ? chars.slice(-tail).join('') : '');
  };
  while (low < high) {
    const keep = Math.ceil((low + high) / 2);
    if (measureChartTextWidth(middle(keep)) > width) high = keep - 1;
    else low = keep;
  }
  return middle(low);
}

function categoryLabelFormatter(labels: readonly string[], width: number) {
  const short = new Map(labels.map(label => [label, shortenAxisLabel(label, width)]));
  const groups = new Map<string, string[]>();
  for (const [label, display] of short) {
    const group = groups.get(display) ?? [];
    group.push(label);
    groups.set(display, group);
  }
  const used = new Set(groups.keys());
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // If both ends are shared, show the part where the original labels differ.
    const chars = group.map(label => Array.from(label));
    const first = chars[0];
    let head = 0;
    while (head < first.length && chars.every(value => value[head] === first[head])) head++;
    let tail = 0;
    while (tail < first.length - head && chars.every(value => value.length - tail > head
      && value.at(-tail - 1) === first.at(-tail - 1))) tail++;
    while (head > 0 && !/\s/.test(first[head - 1])) head--;
    while (tail > 0 && !/\s/.test(first[first.length - tail])) tail--;
    for (const [index, label] of group.entries()) {
      if (label === short.get(label)) continue;
      const value = chars[index];
      const uniquePart = value.slice(head, value.length - tail).join('');
      const prefix = head ? '…' : '';
      const suffix = tail ? '…' : '';
      const concise = prefix + shortenAxisLabel(uniquePart, width - measureChartTextWidth(prefix + suffix)) + suffix;
      let display = concise;
      let ordinal = 1;
      while (used.has(display)) {
        const marker = ` #${ordinal++}`;
        display = shortenAxisLabel(concise, width - measureChartTextWidth(marker)) + marker;
      }
      used.add(display);
      short.set(label, display);
    }
  }
  return (label: string) => short.get(label) ?? label;
}

function layoutHeatmapColumns(labels: readonly string[], left: number, availableWidth?: number) {
  let rotate = labels.length > 12 ? 30 : 0;
  let width = rotate ? 84 : undefined;
  let interval: number | 'auto' = 'auto';
  let formatter: ((label: string) => string) | undefined;
  const labelWidths = labels.map(measureChartTextWidth);
  const longest = labelWidths.reduce((max, size) => Math.max(max, size), 0);
  let widestDisplay: number | undefined;
  if (availableWidth && labels.length) {
    const step = (availableWidth - left - HEATMAP_RIGHT) / labels.length;
    const angle = longest <= step - 6 ? 0 : 35;
    const radians = angle * Math.PI / 180;
    const budget = Math.floor((step - 6 - 14 * Math.sin(radians)) / Math.cos(radians));
    if (step > 0 && budget < 84 && labelWidths.filter(size => size > 120).length > 1) {
      // Give long names room for identifying text. Space their rotated
      // bounds apart horizontally, even if that means painting fewer ticks.
      rotate = 60;
      width = 120;
      const formatColumn = categoryLabelFormatter(labels, width);
      formatter = formatColumn;
      widestDisplay = labels.reduce((max, label) => Math.max(max, measureChartTextWidth(formatColumn(label))), 0);
      const horizontalSpan = widestDisplay * 0.5 + 14 * Math.sin(Math.PI / 3);
      interval = Math.max(0, Math.ceil((horizontalSpan + 6) / step) - 1);
    } else if (budget >= Math.min(36, longest)) {
      rotate = angle;
      width = Math.min(130, budget);
      interval = 0;
    }
  }
  const bottom = HEATMAP_BOTTOM + (rotate && width !== undefined
    ? Math.ceil((widestDisplay ?? Math.min(width, longest)) * Math.sin(rotate * Math.PI / 180))
    : 0);
  return {
    bottom,
    axisLabel: {
      rotate, interval, width, overflow: width === undefined ? undefined : 'truncate' as const,
      hideOverlap: interval !== 'auto',
      formatter: formatter ?? (width === undefined ? undefined : categoryLabelFormatter(labels, width)),
    },
  };
}

/**
 * Computes the left grid margin and maximum Y-axis label width for a 2D
 * heatmap based on measured label lengths and optional container width.
 */
export function computeHeatmapLeftLayout(
  yLabels: readonly string[],
  containerWidth?: number
): { left: number; maxLabelWidth: number } {
  return computeCategoryLeftLayout(yLabels, containerWidth, 0.3);
}

function computeCategoryLeftLayout(
  yLabels: readonly string[],
  containerWidth: number | undefined,
  maxWidthShare: number
): { left: number; maxLabelWidth: number } {
  const maxLeft =
    containerWidth && containerWidth > 0
      ? Math.min(
          containerWidth >= 960 ? 300 : HEATMAP_MAX_LEFT,
          Math.max(HEATMAP_NARROW_MIN_CAP, Math.floor(containerWidth * maxWidthShare))
        )
      : HEATMAP_MAX_LEFT;
  const maxMeasured = yLabels.reduce(
    (max, label) => Math.max(max, measureChartTextWidth(label)),
    0
  );
  const left = Math.min(
    maxLeft,
    Math.max(HEATMAP_MIN_LEFT, Math.ceil(maxMeasured) + HEATMAP_LEFT_OVERHEAD)
  );
  const maxLabelWidth = Math.max(16, maxLeft - HEATMAP_LEFT_OVERHEAD);
  return { left, maxLabelWidth };
}

/**
 * Adapts a heatmap EChartsOption's `grid.left` and Y-axis label truncation
 * width for the current container width while keeping short-label heatmaps
 * tightly sized.
 */
export function applyResponsiveHeatmapGrid(
  option: EChartsOption,
  containerWidth: number
): EChartsOption {
  if (containerWidth <= 0) {
    return option;
  }
  const seriesArr = Array.isArray(option.series)
    ? option.series
    : option.series
      ? [option.series]
      : [];
  const first = seriesArr[0] as { type?: unknown } | undefined;
  if (
    first?.type !== 'heatmap' ||
    !option.grid ||
    Array.isArray(option.grid) ||
    !option.yAxis ||
    Array.isArray(option.yAxis)
  ) {
    return option;
  }

  const yAxisObj = option.yAxis as {
    data?: unknown;
    axisLabel?: Record<string, unknown>;
  };
  if (!Array.isArray(yAxisObj.data)) {
    return option;
  }
  const labels = yAxisObj.data.map((v) => String(v ?? ''));
  const { left, maxLabelWidth } = computeHeatmapLeftLayout(labels, containerWidth);

  const currentGrid = option.grid as { left?: unknown };
  const currentAxisLabel = yAxisObj.axisLabel;
  const nominal = nominalHeatmaps.get(option);
  const xAxis = option.xAxis && !Array.isArray(option.xAxis) ? option.xAxis : undefined;
  const columns = nominal && xAxis?.type === 'category' && layoutHeatmapColumns(nominal, left, containerWidth);
  if (
    !columns &&
    currentGrid.left === left &&
    currentAxisLabel?.width === maxLabelWidth &&
    currentAxisLabel?.overflow === 'truncate'
  ) {
    return option;
  }

  const adjusted: EChartsOption = {
    ...option,
    grid: {
      ...option.grid,
      left,
      ...(columns && { bottom: columns.bottom }),
    },
    ...(columns && xAxis?.type === 'category' && { xAxis: { ...xAxis, axisLabel: { ...xAxis.axisLabel, ...columns.axisLabel } } }),
    yAxis: {
      ...option.yAxis,
      axisLabel: {
        ...(currentAxisLabel ?? {}),
        formatter: categoryLabelFormatter(labels, maxLabelWidth),
        width: maxLabelWidth,
        overflow: 'truncate',
      },
    } as EChartsOption['yAxis'],
  };
  if (nominal) nominalHeatmaps.set(adjusted, nominal);
  return adjusted;
}

export function applyResponsiveHorizontalGrid(option: EChartsOption, containerWidth: number): EChartsOption {
  const series = Array.isArray(option.series) ? option.series[0] : option.series;
  const { grid, yAxis } = option;
  if (series?.type !== 'bar' || !grid || Array.isArray(grid) || !yAxis || Array.isArray(yAxis)
    || yAxis.type !== 'category' || !yAxis.data) return option;
  const labels = yAxis.data.map(value => String(value));
  // Compact cards can devote more width to category labels while leaving
  // most of the card available for the bars.
  const layout = computeCategoryLeftLayout(labels, containerWidth, containerWidth < 480 ? 0.42 : 0.3);
  const left = Math.max(48, layout.left);
  return {
    ...option,
    grid: { ...grid, left },
    yAxis: {
      ...yAxis,
      axisLabel: {
        ...yAxis.axisLabel, formatter: categoryLabelFormatter(labels, layout.maxLabelWidth), width: layout.maxLabelWidth,
      },
    },
  };
}

const DIMENSION_COUNT_NOUNS: Record<DimensionKey, [string, string]> = {
  year: ['year', 'years'],
  edit_year: ['edit year', 'edit years'],
  capture_year: ['capture year', 'capture years'],
  capture_date: ['shooting day', 'shooting days'],
  year_month: ['month', 'months'],
  last_export_month: ['export month', 'export months'],
  last_export_date: ['export date', 'export dates'],
  month: ['month', 'months'],
  day_of_week: ['day of week', 'days of week'],
  hour: ['hour', 'hours'],
  camera: ['camera model', 'camera models'],
  camera_brand: ['camera brand', 'camera brands'],
  sensor_format: ['sensor format', 'sensor formats'],
  camera_type: ['camera type', 'camera types'],
  camera_mount: ['lens mount', 'lens mounts'],
  crop_factor: ['crop factor', 'crop factors'],
  lens: ['lens', 'lenses'],
  lens_brand: ['lens brand', 'lens brands'],
  lens_brand_source: ['lens brand source', 'lens brand sources'],
  lens_type: ['lens type', 'lens types'],
  lens_speed_class: ['speed class', 'speed classes'],
  lens_aperture_type: ['aperture type', 'aperture types'],
  lens_focal_class: ['focal class', 'focal classes'],
  lens_focal_coverage: ['focal band', 'focal bands'],
  lens_trait: ['trait', 'traits'],
  focal_length_35mm_bucket: ['focal length (35mm) bucket', 'focal length (35mm) buckets'],
  focal_length_35mm_source: ['35mm focal length source', '35mm focal length sources'],
  focal_length_bucket: ['focal length bucket', 'focal length buckets'],
  aperture_bucket: ['aperture bucket', 'aperture buckets'],
  aperture_35mm_bucket: ['aperture (35mm) bucket', 'aperture (35mm) buckets'],
  shutter_bucket: ['shutter speed bucket', 'shutter speed buckets'],
  iso_bucket: ['ISO bucket', 'ISO buckets'],
  exposure_compensation: ['compensation group', 'compensation groups'],
  exposure_compensation_thirds: ['third-stop bin', 'third-stop bins'],
  nonzero_compensation_thirds: ['third-stop bin', 'third-stop bins'],
  exposure_program: ['exposure program', 'exposure programs'],
  metering_mode: ['metering mode', 'metering modes'],
  country: ['country', 'countries'],
  state: ['state / region', 'states / regions'],
  city: ['city', 'cities'],
  gps_status: ['GPS status', 'GPS statuses'],
  location_source: ['location source', 'location sources'],
  shoot_name: ['shoot', 'shoots'],
  root_folder: ['root folder', 'root folders'],
  file_format: ['file format', 'file formats'],
  file_extension: ['file extension', 'file extensions'],
  is_virtual_copy: ['copy status', 'copy statuses'],
  rating: ['star rating', 'star ratings'],
  pick_label: ['pick flag', 'pick flags'],
  color_label: ['color label', 'color labels'],
  orientation: ['orientation', 'orientations'],
  edit_status: ['edit status', 'edit statuses'],
  edit_state: ['develop state', 'develop states'],
  develop_tool: ['Develop tool', 'Develop tools'],
  develop_tool_actions: ['tool-action band', 'tool-action bands'],
  saved_mask_type: ['mask category', 'mask categories'],
  saved_develop_tool: ['saved tool category', 'saved tool categories'],
  merge_type: ['photo merge', 'photo merges'],
  retouch_type: ['retouch tool', 'retouch tools'],
  enhance_type: ['AI enhance mode', 'AI enhance modes'],
  white_balance: ['white balance mode', 'white balance modes'],
  process_version: ['process version', 'process versions'],
  crop_status: ['crop status', 'crop statuses'],
  has_profile_corrections: ['correction status', 'correction statuses'],
  has_ca_removal: ['CA removal status', 'CA removal statuses'],
  has_faces: ['face record status', 'face record statuses'],
  keyword: ['keyword', 'keywords'],
  collection: ['collection', 'collections'],
};

function formatDimensionCount(dim: DimensionKey, count: number): string {
  const [singular, plural] = DIMENSION_COUNT_NOUNS[dim];
  return `${count.toLocaleString()} ${count === 1 ? singular : plural}`;
}

/**
 * Formats a human-readable chart data summary such as
 * "2 years, stacked with 30 lenses" instead of raw Cartesian row counts.
 */
export function formatChartDataSummary(
  config: Pick<ExplorerChartConfig, 'chartType' | 'xDim' | 'yDim' | 'breakdownDim'>
    & Partial<Pick<ExplorerChartConfig, 'metric'>>,
  rows: ExplorerRow[],
  heatCells?: HeatmapCell[],
  axes?: Pick<HeatmapGrid, 'xs' | 'ys'>,
  topCategories = false,
): string {
  if (config.chartType === 'heatmap') {
    const source = heatCells && heatCells.length > 0 ? heatCells : rows;
    const xCount = axes?.xs.length ?? new Set(source.map((c) => c.x_val)).size;
    const yCount = axes?.ys.length ?? new Set(
      source.map((c) => ('y_val' in c ? c.y_val : c.series_val))
    ).size;
    const cellCount = source.length;
    return `${formatDimensionCount(config.xDim, xCount)} × ${formatDimensionCount(config.yDim, yCount)} (${cellCount.toLocaleString()} ${cellCount === 1 ? 'cell' : 'cells'})`;
  }

  const plotted = config.chartType === 'pie' ? rows.filter(row => row.metric_val !== null) : rows;
  const xCount = new Set(plotted.map((r) => r.x_val)).size;
  const pieOther = config.chartType === 'pie' && plotted.find(row => row.series_is_remainder);
  const categorySummary = (topCategories ? 'Top ' : '') + formatDimensionCount(config.xDim, pieOther ? xCount - 1 : xCount);
  if (pieOther) return `${categorySummary} + ${pieOther.x_val}`;
  const seriesCount = new Set(rows.map((r) => r.series_val)).size;
  const isStacked =
    config.chartType === 'stacked_bar' ||
    config.chartType === 'stacked_bar_100' ||
    config.chartType === 'stacked_hbar' ||
    config.chartType === 'stacked_hbar_100';

  if (config.breakdownDim !== 'none') {
    if (isStacked) {
      const summary = `${categorySummary}, stacked with ${formatDimensionCount(config.breakdownDim, seriesCount)}`;
      const unit = membershipUnit(config);
      if (unit && config.chartType.endsWith('_100') && (!config.metric || METRIC_DEFINITIONS[config.metric]?.kind !== 'sum')) {
        return `${summary} · Each bar shows the share of ${unit}`;
      }
      return summary;
    }
    if (
      config.chartType === 'bar' ||
      config.chartType === 'hbar' ||
      config.chartType === 'line' ||
      config.chartType === 'area'
    ) {
      return `${categorySummary}, broken down by ${formatDimensionCount(config.breakdownDim, seriesCount)}`;
    }
  }

  return categorySummary;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function populationNote(detail: string, inline = false): string {
  if (!detail) return '';
  const style = 'font-size:12px;line-height:1.4;opacity:0.8';
  return inline
    ? `<span style="${style};font-weight:400;margin-right:4px">${escapeHtml(detail)}</span> `
    : `<div style="${style};text-align:right">${escapeHtml(detail)}</div>`;
}

function formatTooltipNumber(val: number): string {
  return Number.isInteger(val)
    ? val.toLocaleString()
    : val.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function formatStackPercentage(value: number, amount: number, amountUnit?: string, formatAmount?: (value: number) => string): string {
  const share = value < 0.005 && amount > 0 ? '&lt;0.01%' : `${formatTooltipNumber(value)}%`;
  if (formatAmount) return `${share} (${escapeHtml(formatAmount(amount))})`;
  return amountUnit ? `${share} (${formatTooltipNumber(amount)} ${amountUnit})` : share;
}

// Use one duration unit and round tick intervals in that unit. Series data,
// tooltips and median marker coordinates continue to use the raw seconds.
export function editTimeAxis(maximum: number, minimum = 0) {
  const secondsPerUnit = maximum >= 3600 ? 3600 : maximum >= 60 ? 60 : 1;
  const unit = secondsPerUnit === 3600 ? 'h' : secondsPerUnit === 60 ? 'min' : 's';
  const span = (maximum - minimum) / secondsPerUnit;
  const step = span > 0 ? echarts.number.nice(span / 4, true) : 1;
  const digits = Math.min(12, Math.max(0, -Math.floor(Math.log10(step))));
  const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: digits });
  const interval = step * secondsPerUnit;
  const min = Math.floor(minimum / interval) * interval;
  const max = Math.max(min + interval, Math.ceil(maximum / interval) * interval);
  return { min, max, interval, formatter: (value: number | string) => `${format.format(Number(value) / secondsPerUnit)} ${unit}` };
}

const TOOLTIP_VISIBLE_ROWS = 8;

function axisTooltipPosition(mayScroll: boolean, median: boolean): TooltipComponentPositionCallback {
  let vertical: {
    element: HTMLElement; x: number; y: number;
    top: number; bottom: number; width: number;
  } | null = null;
  return ([x, y], _params, element, _rect, { contentSize, viewSize }) => {
    const [viewWidth, viewHeight] = viewSize;
    let [width, height] = contentSize;
    // Keep the median badge clear when a tap leaves the tooltip open.
    let top = median ? 32 : 0;
    let bottom = viewHeight;
    if (mayScroll && element instanceof HTMLElement && element.parentElement) {
      const chartTop = element.parentElement.getBoundingClientRect().top;
      const pinned = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      top = Math.max(top, pinned - chartTop);
      bottom = Math.min(bottom, window.innerHeight - chartTop);
      const maxHeight = Math.max(0, Math.min(360, viewHeight * 0.9, bottom - top));
      element.style.maxHeight = `${maxHeight}px`;
      width = element.offsetWidth;
      height = element.offsetHeight;
      const region = element.querySelector<HTMLElement>('[data-tooltip-series]');
      const scrollable = !!region && region.scrollHeight > region.clientHeight;
      element.style.pointerEvents = scrollable ? 'auto' : 'none';
      if (region) region.tabIndex = scrollable ? 0 : -1;
      if (scrollable) {
        // Keep the inspected pixel clickable and put the list on the very
        // next pixel. A gap would follow the mouse on a slow approach.
        const right = x + 1 + width <= viewWidth;
        if (right || width <= x) {
          vertical = null;
          return [right ? x + 1 : x - width, Math.max(top, Math.min(y - height / 2, bottom - height))];
        }
        // Leave room for rounding between the canvas and the HTML tooltip.
        const gap = 2;
        // Hold the placement while the pointer crosses that gap. Moving the
        // tooltip on each pixel would prevent a gradual approach from entering.
        if (vertical?.element !== element || vertical.top !== top || vertical.bottom !== bottom ||
          vertical.width !== width || Math.abs(vertical.x - x) > gap || Math.abs(vertical.y - y) > gap) {
          vertical = { element, x, y, top, bottom, width };
        }
        const above = vertical.y - top - gap;
        const below = bottom - vertical.y - gap;
        element.style.maxHeight = `${Math.max(0, Math.min(maxHeight, Math.max(above, below)))}px`;
        return [vertical.x - width / 2,
          above > below ? vertical.y - gap - element.offsetHeight : vertical.y + gap];
      }
    }
    vertical = null;
    const gap = median ? 12 : 20;
    const left = x + width + gap <= viewWidth ? x + gap : x - width - gap;
    const preferredTop = median ? y - height / 2 : y + height + gap <= bottom ? y + gap : y - height - gap;
    return [left, Math.max(top, Math.min(preferredTop, bottom - height))];
  };
}

function seriesCellKey(category: string, seriesName: string): string {
  return JSON.stringify([category, seriesName]);
}

export interface StackedTooltipOptions {
  tc: ChartThemeColors;
  ySuffix?: string;
  formatValue?: (value: number) => string;
  singleSeriesLabel?: string;
  inlineDetails?: boolean;
  percentStack?: {
    values: ReadonlyMap<string, number>;
    totals: ReadonlyMap<string, number>;
    amountUnit?: string;
    populationUnit?: string;
  };
  activeSeriesName?: string | null;
  seriesOrder?: ReadonlyMap<string, number>;
}

const axisSeries = new WeakMap<EChartsOption, {
  names: string[];
  palette: string[];
  remainderName?: string;
  dimension?: SeriesConfig['breakdownDim'];
  markers: MedianMarker[];
  categoryCount: number;
  theme: 'light' | 'dark';
}>();
const pieRemainders = new WeakMap<EChartsOption, string>();

export function getRemainderSeriesName(option: EChartsOption): string | undefined {
  return axisSeries.get(option)?.remainderName ?? pieRemainders.get(option);
}

// Each mounted chart owns its assignments. Reserve the surviving series'
// colours before allocating any to newcomers, even if a newcomer ranks first.
export function createSeriesColorResolver() {
  const remainder = Symbol('remainder');
  let dimension: SeriesConfig['breakdownDim'];
  let previous = new Map<string | symbol, number>();
  return (option: EChartsOption): EChartsOption => {
    const meta = axisSeries.get(option);
    if (!meta?.names.length || !Array.isArray(option.series)) return option;
    if (dimension !== meta.dimension) previous.clear();
    dimension = meta.dimension;
    const { names, palette: basePalette, remainderName, theme, markers, categoryCount } = meta;
    const tc = getThemeColors(theme);
    const keys = names.map(name => name === remainderName ? remainder : name);
    const free = new Set(basePalette.keys());
    const retained = keys.map(key => {
      const slot = previous.get(key);
      return slot !== undefined && free.delete(slot) ? slot : undefined;
    });
    const unused = free.values();
    const slots = keys.map((key, i) => {
      const slot = previous.get(key) ?? basePalette.length;
      return retained[i] ?? unused.next().value ?? (slot < basePalette.length ? slot : i % basePalette.length);
    });
    previous = new Map(keys.map((key, i) => [key, slots[i]]));
    if (slots.every((slot, i) => slot === i % basePalette.length)) return option;

    const palette = slots.map(slot => basePalette[slot]);
    const series = option.series.slice(0, names.length);
    markers.forEach((marker, i) => {
      const semanticColor = marker.name !== remainderName ? categoryColor(meta.dimension, marker.name, tc) : undefined;
      series.push(medianSeries(marker, names.length > 1, i, categoryCount, theme, { ...tc, palette }, semanticColor));
    });
    const colored = { ...option, color: palette, series };
    axisSeries.set(colored, meta);
    const factory = tooltipFormatterFactories.get(option);
    if (factory) tooltipFormatterFactories.set(colored, factory);
    return colored;
  };
}

const tooltipFormatterFactories = new WeakMap<
  EChartsOption,
  (activeSeriesName: string | null) => (params: unknown) => string
>();

/**
 * Returns a tooltip option patch highlighting `activeSeriesName` in multi-series
 * axis tooltips, or `null` when the chart option has no active tooltip factory.
 */
export function buildActiveTooltipPatch(
  option: EChartsOption,
  activeSeriesName: string | null
): Pick<EChartsOption, 'tooltip'> | null {
  const factory = tooltipFormatterFactories.get(option);
  if (!factory) return null;
  return { tooltip: { formatter: factory(activeSeriesName) } };
}

/**
 * Registers an axis tooltip formatter factory on `option` so hover/focus updates
 * can highlight the active series row, and returns the initial unhighlighted
 * formatter.
 */
export function attachActiveAxisTooltip(
  option: EChartsOption,
  opts: Omit<StackedTooltipOptions, 'activeSeriesName'>,
  stacked: boolean,
  details?: Map<string, string>,
  count = false
): (params: unknown) => string {
  const factory = (activeSeriesName: string | null) =>
    createAxisTooltipFormatter(
      activeSeriesName === null ? opts : { ...opts, activeSeriesName },
      stacked,
      details,
      count
    );
  tooltipFormatterFactories.set(option, factory);
  return factory(null);
}

function createAxisTooltipFormatter(
  opts: StackedTooltipOptions,
  stacked: boolean,
  details?: Map<string, string>,
  count = false
): (params: unknown) => string {
  const ySuffix = opts.ySuffix ?? '';
  const { percentStack, inlineDetails } = opts;

  return (params: unknown) => {
    const list = (Array.isArray(params) ? params : params ? [params] : []) as Array<{
      axisValueLabel?: unknown;
      axisValue?: unknown;
      name?: unknown;
      seriesName?: unknown;
      marker?: unknown;
      value?: unknown;
    }>;
    if (list.length === 0) return '';

    const first = list[0];
    const axisLabel = String(first.axisValueLabel ?? first.axisValue ?? first.name ?? '');
    const rawCategory = String(first.axisValue ?? first.name ?? '');

    const entries: Array<{
      marker: string;
      seriesName: string;
      val: number;
      rawVal: number;
    }> = [];

    for (const p of list) {
      const seriesName = String(p.seriesName ?? '');
      const rawPVal = p.value;
      const numVal = Array.isArray(rawPVal)
        ? Number(rawPVal[1])
        : typeof rawPVal === 'object' && rawPVal !== null && 'value' in rawPVal
          ? Number((rawPVal as { value: unknown }).value)
          : rawPVal == null ? NaN : Number(rawPVal);

      const rawVal = percentStack
        ? percentStack.values.get(seriesCellKey(rawCategory, seriesName)) ?? NaN : numVal;
      if (stacked && (!Number.isFinite(rawVal) || (rawVal === 0 && !opts.formatValue))) continue;
      entries.push({
        marker: typeof p.marker === 'string' ? p.marker : '',
        seriesName,
        val: numVal,
        rawVal,
      });
    }

    const order = opts.seriesOrder;
    if (order) {
      entries.sort((a, b) => (order.get(a.seriesName) ?? order.size) - (order.get(b.seriesName) ?? order.size));
    } else if (stacked) {
      entries.sort((a, b) => b.rawVal - a.rawVal);
    }

    const hasActive = opts.activeSeriesName != null && entries.length > 1 &&
      entries.some(entry => entry.seriesName === opts.activeSeriesName);

    let rawSum = 0;
    const rows = entries
      .map((entry) => {
        rawSum += entry.rawVal;
        const detail = details?.get(seriesCellKey(rawCategory, entry.seriesName)) ?? '';
        // A count note already contains the value and its unit, e.g.
        // "3 keyword assignments". Avoid repeating the number.
        let formattedVal = '—';
        if (count && detail) formattedVal = escapeHtml(detail);
        else if (Number.isFinite(entry.val)) {
          formattedVal = percentStack
            ? formatStackPercentage(entry.val, entry.rawVal, percentStack.amountUnit, opts.formatValue)
            : opts.formatValue ? escapeHtml(opts.formatValue(entry.val)) : formatTooltipNumber(entry.val) + ySuffix;
        }
        const isActive = hasActive && entry.seriesName === opts.activeSeriesName;
        const note = count ? '' : populationNote(detail, inlineDetails);
        const baseRowStyle =
          'display:flex;align-items:center;justify-content:space-between;gap:16px;line-height:1.5;border-radius:4px;padding:1px 6px;margin:0 -6px';
        const rowStyle = isActive
          ? `${baseRowStyle};color:${opts.tc.tooltipActiveText};background:${opts.tc.tooltipActiveBg};box-shadow:inset 0 0 0 1px ${opts.tc.tooltipActiveBorder}`
          : hasActive
            ? `${baseRowStyle};opacity:0.7`
            : baseRowStyle;
        return (
          `<div style="${rowStyle}">` +
          `<span${isActive ? ' data-active-series' : ''}>${entry.marker}${escapeHtml(opts.singleSeriesLabel ?? entry.seriesName)}</span>` +
          `<span style="font-variant-numeric:tabular-nums;font-weight:500">${inlineDetails ? note : ''}${formattedVal}</span>` +
          '</div>' + (inlineDetails ? '' : note)
        );
      });

    const limitRows = entries.length > TOOLTIP_VISIBLE_ROWS;
    const rowsHtml = limitRows || (!count && details?.size)
      ? '<div data-tooltip-series role="region" tabindex="0" aria-label="Series values" ' +
        `style="position: relative; ${limitRows ? 'max-height: 180px; ' : ''}overflow-y: auto; overscroll-behavior: contain; padding: 0 6px; margin: 0 -6px">` +
        rows.join('') + '</div>'
      : rows.join('');
    const title = `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(axisLabel)}</div>`;
    if (!stacked) return title + rowsHtml;
    if (!entries.length && opts.formatValue) return `${title}<div>—</div>`;

    let totalStr: string;
    if (percentStack) {
      // Hidden legend entries still contribute to the denominator. Adding
      // the rounded percentages can give 99.99% even with every entry visible.
      const total = percentStack.totals.get(rawCategory) ?? 0;
      const percent = countPercentage(rawSum, total);
      totalStr = formatStackPercentage(percent, rawSum, percentStack.amountUnit, opts.formatValue);
      if (percentStack.populationUnit) {
        const unit = total === 1 ? percentStack.populationUnit.slice(0, -1) : percentStack.populationUnit;
        totalStr += ` (${formatTooltipNumber(rawSum)} of ${formatTooltipNumber(total)} ${unit})`;
      }
    } else {
      totalStr = opts.formatValue ? escapeHtml(opts.formatValue(rawSum))
        : `${formatTooltipNumber(Math.round(rawSum * 100) / 100)}${ySuffix}`;
    }

    return (
      title + rowsHtml +
      `<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0 16px;border-top:1px solid ${opts.tc.tooltipBorder};margin-top:6px;padding-top:6px;font-weight:700">` +
      `<span>${percentStack?.populationUnit ? 'Total shown' : 'Total'}</span>` +
      `<span style="font-variant-numeric:tabular-nums">${totalStr}</span>` +
      '</div>'
    );
  };
}

export interface AreaMedianResult {
  xCoord: number;
  label: string;
  medianHour?: number;
}

const HOUR_CATEGORY_RE = /^(\d{2}):00$/;

type BucketedNumericDim =
  | 'focal_length_35mm_bucket'
  | 'focal_length_bucket'
  | 'aperture_bucket'
  | 'aperture_35mm_bucket'
  | 'shutter_bucket'
  | 'iso_bucket';

const BUCKETED_DIM_SET = new Set<DimensionKey>([
  'focal_length_35mm_bucket',
  'focal_length_bucket',
  'aperture_bucket',
  'aperture_35mm_bucket',
  'shutter_bucket',
  'iso_bucket',
]);

// The printed endpoints describe common settings, e.g. ISO 250–400
// actually covers (200, 400]. Logarithmic scales have no lower edge at
// zero. Leave an open interval without a range so its tick is centred.
function bucketRanges(limits: BucketLimits, roundedMillimetres = false) {
  const ranges: Record<string, readonly [number, number]> = {};
  let lower = 0;
  for (const [label, limit] of limits) {
    const upper = roundedMillimetres ? limit + 0.5 : limit;
    if (Number.isFinite(upper) && (lower > 0 || roundedMillimetres)) {
      ranges[label] = [lower, upper];
    }
    lower = upper;
  }
  return ranges;
}

const FOCAL_BUCKET_RANGES = bucketRanges(FOCAL_LENGTH_BUCKET_LIMITS, true);
const APERTURE_BUCKET_RANGES = bucketRanges(APERTURE_BUCKET_LIMITS);
const SHUTTER_BUCKET_RANGES = bucketRanges(SHUTTER_BUCKET_LIMITS);
const ISO_BUCKET_RANGES = bucketRanges(ISO_BUCKET_LIMITS);

const FOCAL_ORDER_SET = new Set<string>(
  FOCAL_LENGTH_BUCKET_ORDER.filter((b) => b !== 'Unknown')
);
const APERTURE_ORDER_SET = new Set<string>(
  APERTURE_BUCKET_ORDER.filter((b) => b !== 'Unknown')
);
const SHUTTER_ORDER_SET = new Set<string>(
  SHUTTER_BUCKET_ORDER.filter((b) => b !== 'Unknown')
);
const ISO_ORDER_SET = new Set<string>(
  ISO_BUCKET_ORDER.filter((b) => b !== 'Unknown')
);

function resolveBucketedDim(
  categories: readonly string[],
  xDim?: DimensionKey
): BucketedNumericDim | null {
  if (xDim !== undefined) {
    return BUCKETED_DIM_SET.has(xDim) ? (xDim as BucketedNumericDim) : null;
  }
  const nonUnknown = categories.filter((c) => c !== 'Unknown');
  if (nonUnknown.length === 0) return null;
  if (nonUnknown.every((c) => FOCAL_ORDER_SET.has(c))) return 'focal_length_35mm_bucket';
  if (nonUnknown.every((c) => APERTURE_ORDER_SET.has(c))) return 'aperture_bucket';
  if (nonUnknown.every((c) => SHUTTER_ORDER_SET.has(c))) return 'shutter_bucket';
  if (nonUnknown.every((c) => ISO_ORDER_SET.has(c))) return 'iso_bucket';
  return null;
}

function getBucketOrderAndRanges(dim: BucketedNumericDim): {
  order: readonly string[];
  ranges: Record<string, readonly [number, number]>;
  linear: boolean;
  bucket: (value: number) => string;
} {
  switch (dim) {
    case 'focal_length_35mm_bucket':
    case 'focal_length_bucket':
      return {
        order: FOCAL_LENGTH_BUCKET_ORDER, ranges: FOCAL_BUCKET_RANGES, linear: true, bucket: bucketFocalLength,
      };
    case 'aperture_bucket':
    case 'aperture_35mm_bucket':
      return {
        order: APERTURE_BUCKET_ORDER, ranges: APERTURE_BUCKET_RANGES, linear: false, bucket: bucketAperture,
      };
    case 'shutter_bucket':
      return {
        order: SHUTTER_BUCKET_ORDER, ranges: SHUTTER_BUCKET_RANGES, linear: false, bucket: bucketShutter,
      };
    case 'iso_bucket':
      return {
        order: ISO_BUCKET_ORDER, ranges: ISO_BUCKET_RANGES, linear: false, bucket: bucketIso,
      };
  }
}

// Give the same raw reading the same precision on both axes. Estimates
// from histogram counts cannot support the extra digits.
function formatMeasurementMedian(
  value: number, unit: typeof METRIC_DEFINITIONS[SeriesConfig['metric']]['unit'], estimate = false
): string {
  const rounded = Number(value.toFixed(estimate ? 1 : 2));
  switch (unit) {
    case 'ISO': return (estimate ? Math.round(value) : rounded).toLocaleString();
    case 'f/': return `f/${rounded}`;
    case '×': return `${rounded}×`;
    case 's': return formatEditTimeValue(value);
    case 'days': return `${rounded} ${rounded === 1 ? 'day' : 'days'}`;
    default: return `${rounded} ${unit}`;
  }
}

function formatBucketedMedianValue(dim: BucketedNumericDim, value: number, estimate = false): string {
  if (dim === 'shutter_bucket') return formatShutterLabel(value);
  if (dim === 'iso_bucket') return `ISO ${formatMeasurementMedian(value, 'ISO', estimate)}`;
  return formatMeasurementMedian(value, dim.startsWith('aperture_') ? 'f/' : 'mm', estimate);
}

const STAR_RATING_RE = /^([1-5])\s*★$/;
const YEAR_CATEGORY_RE = /^(\d{1,4})$/;
const YEAR_MONTH_CATEGORY_RE = /^(\d{4})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function parseStarRating(category: string): number | null {
  if (category === 'Unrated') {
    return 0;
  }
  const match = STAR_RATING_RE.exec(category);
  return match ? Number(match[1]) : null;
}

function formatEpochDaysDate(epochDays: number): string {
  const d = new Date(Math.round(epochDays) * MS_PER_DAY);
  const yyyy = String(d.getUTCFullYear()).padStart(4, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function parseCalendarSpanDays(
  dim: 'year' | 'year_month',
  category: string
): readonly [number, number] | null {
  const match = (dim === 'year' ? YEAR_CATEGORY_RE : YEAR_MONTH_CATEGORY_RE).exec(category);
  if (!match) return null;
  const year = Number(match[1]);
  const month = dim === 'year' ? 1 : Number(match[2]);
  if (month < 1 || month > 12) return null;
  // Date.UTC maps years 1–99 to 1901–1999. Historical scans can carry
  // earlier dates, and DuckDB emits unpadded years on the year axis.
  const date = new Date(0);
  const start = date.setUTCFullYear(year, month - 1, 1);
  const end = date.setUTCFullYear(year, dim === 'year' ? 12 : month, 1);
  return [start / MS_PER_DAY, end / MS_PER_DAY];
}

function computeActivityDateMedian(
  categories: readonly string[], dim: DimensionKey | undefined, epochDays: number | null | undefined
): AreaMedianResult | null {
  if ((dim !== 'year' && dim !== 'year_month') || epochDays == null) return null;
  const date = formatActivityMedianDate(epochDays);
  if (!date) return null;
  const label = `${date} UTC`;
  const ticks = categories.flatMap((category, index) => {
    const span = parseCalendarSpanDays(dim, category);
    return span ? [{ span, index, day: (span[0] + span[1]) / 2 }] : [];
  }).sort((a, b) => a.day - b.day);
  if (ticks.length === 0) return null;
  const first = ticks[0];
  const last = ticks[ticks.length - 1];
  const direction = last.index < first.index ? -1 : 1;
  const points = [
    { day: first.span[0], index: first.index - direction / 2 },
    ...ticks,
    { day: last.span[1], index: last.index + direction / 2 },
  ];
  // Interpolate across the actual time between displayed periods, even when
  // there are no event counts in an intervening month or year.
  const next = points.findIndex(point => point.day >= epochDays);
  if (next < 1) return { xCoord: next === 0 ? points[0].index : points[points.length - 1].index, label };
  const a = points[next - 1];
  const b = points[next];
  return { xCoord: a.index + (b.index - a.index) * (epochDays - a.day) / (b.day - a.day), label };
}

// An exact median can fall in a bucket with no photos from this series.
// Every series uses the same tick positions, including empty buckets
// contributed by another series. Missing ticks share the gap between
// the nearest displayed neighbours.
function exactBucketMedian(
  categories: readonly string[],
  rank: (tick: string) => number,
  target: string,
  offset: number,
  label: string
): AreaMedianResult | null {
  const targetRank = rank(target);
  let previous = -1;
  let previousRank = 0;
  for (let i = 0; i < categories.length; i++) {
    if (categories[i] === 'Unknown') continue;
    const current = rank(categories[i]);
    if (current === targetRank) return { xCoord: i + offset, label };
    if (previous >= 0 && (previousRank < targetRank) !== (current < targetRank)) {
      return { xCoord: (previous + i) / 2, label };
    }
    previous = i;
    previousRank = current;
  }
  return null;
}

/**
 * Computes the weighted median position along an Area chart's category axis
 * and its formatted label (`HH:MM` for hour-of-day distributions, `YYYY-MM-DD`
 * for `year`/`year_month`, `N ★` for star ratings, or an exact / interpolated
 * numeric value for bucketed EXIF dimensions). Returns `null` when `xDim` is
 * not an ordered dimension.
 */
export function computeAreaMedian(
  categories: readonly string[],
  weights: readonly number[],
  xDim?: DimensionKey,
  exactMedian?: number | null,
  sortOrder?: SortOrder
): AreaMedianResult | null {
  // A null from DuckDB means there is no measurement. Only omitted
  // medians (such as precomputed charts) can use a bucket estimate.
  if (categories.length === 0 || exactMedian === null) {
    return null;
  }
  if (xDim !== undefined && !ORDERED_AREA_MEDIAN_DIMS.has(xDim)) {
    return null;
  }

  const nonUnknown = categories.filter((c) => c !== 'Unknown');
  const isHourSeries =
    xDim === 'hour' ||
    (xDim === undefined &&
      nonUnknown.length > 0 &&
      nonUnknown.every((c) => {
        const m = HOUR_CATEGORY_RE.exec(c);
        if (!m) return false;
        const h = Number(m[1]);
        return Number.isInteger(h) && h >= 0 && h <= 23;
      }));

  if (isHourSeries) {
    // Clock seconds are computed over captures in DuckDB. Interpolate only
    // the marker position between visible hour ticks, never the clock value.
    if (exactMedian == null || !Number.isFinite(exactMedian) || exactMedian < 0 || exactMedian >= 86400) {
      return null;
    }
    const bins = categories.flatMap((category, index) => {
      const match = HOUR_CATEGORY_RE.exec(category);
      return match && Number(match[1]) < 24 ? [{ hour: Number(match[1]), index }] : [];
    }).sort((a, b) => a.hour - b.hour);
    if (bins.length === 0) return null;
    const medianHour = exactMedian / 3600;
    const minutes = Math.min(1439, Math.round(exactMedian / 60));
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    let xCoord = bins[0].index;
    if (bins.length > 1) {
      const next = bins.findIndex(bin => bin.hour >= medianHour);
      const right = next === -1 ? bins.length - 1 : Math.max(1, next);
      const a = bins[right - 1];
      const b = bins[right];
      xCoord = a.index + (medianHour - a.hour) * (b.index - a.index) / (b.hour - a.hour);
      xCoord = Math.max(-0.5, Math.min(categories.length - 0.5, xCoord));
    }
    return { xCoord, label: `${hh}:${mm}`, medianHour };
  }

  // Unknown can be a visible tick but has no position in the measured
  // distribution. Keep its axis index when the display order is reversed.
  const weightAt = (index: number) => {
    const w = weights[index] ?? 0;
    return categories[index] !== 'Unknown' && Number.isFinite(w) && w > 0 ? w : 0;
  };
  let totalWeight = 0;
  for (let i = 0; i < categories.length; i++) totalWeight += weightAt(i);
  if (totalWeight <= 0) {
    return null;
  }

  const bucketDim = resolveBucketedDim(categories, xDim);
  const bucketMeta = bucketDim ? getBucketOrderAndRanges(bucketDim) : null;
  const isDateSeries = xDim === 'year' || xDim === 'year_month';
  const rank = (tick: string) => bucketMeta ? bucketMeta.order.indexOf(tick) : Number(tick.replace('-', ''));
  const descending = sortOrder === undefined
    ? rank(nonUnknown[0]) > rank(nonUnknown[nonUnknown.length - 1])
    : sortOrder === 'dim_desc';

  // Use the value itself even when the middle pair spans several buckets.
  // Counts determine the fallback estimate only when no value was supplied.
  if (exactMedian !== undefined) {
    if (!Number.isFinite(exactMedian)) return null;
    const direction = descending ? -1 : 1;
    if (isDateSeries) {
      const label = formatEpochDaysDate(exactMedian);
      const tick = label.slice(0, xDim === 'year' ? 4 : 7);
      const span = parseCalendarSpanDays(xDim, tick);
      if (!span) return null;
      // The day occupies a full cell around its integer epoch day. The
      // midpoint of Jan 31 and Feb 1 falls exactly on the shared edge.
      const fraction = (exactMedian - span[0] + 0.5) / (span[1] - span[0]);
      return exactBucketMedian(categories, rank, tick, direction * (fraction - 0.5), label);
    }
    if (bucketDim && bucketMeta) {
      if (exactMedian <= 0) return null;
      const tick = bucketMeta.bucket(exactMedian);
      const range = bucketMeta.ranges[tick];
      let fraction = 0.5;
      if (range) {
        const [low, high] = range;
        // Shutter classification tolerates a small APEX rounding error at
        // an inclusive edge. Keep the position inside the nominal interval.
        const value = Math.min(exactMedian, high);
        fraction = bucketMeta.linear
          ? (value - low) / (high - low)
          : Math.log(value / low) / Math.log(high / low);
      }
      const label = formatBucketedMedianValue(bucketDim, exactMedian);
      return exactBucketMedian(categories, rank, tick, direction * (fraction - 0.5), label);
    }
  }

  const isRatingSeries =
    xDim === 'rating' ||
    (xDim === undefined && categories.every((c) => parseStarRating(c) !== null));

  const half = totalWeight / 2;
  let cum = 0;
  for (let i = 0; i < categories.length; i++) {
    const w = weightAt(i);
    if (w <= 0) continue;
    const nextCum = cum + w;
    if (nextCum > half) {
      const frac = (half - cum) / w;
      const xCoord = Math.max(-0.5, Math.min(categories.length - 0.5, i + (frac - 0.5)));
      let label = categories[i];
      if (isDateSeries) {
        const span = parseCalendarSpanDays(xDim, label);
        if (span) {
          const t = descending ? 1 - frac : frac;
          const days = span[1] - span[0];
          const dayOffset = Math.min(days - 1, Math.max(0, Math.floor(t * days)));
          label = formatEpochDaysDate(span[0] + dayOffset);
        }
      } else if (isRatingSeries) {
        const starVal = parseStarRating(label);
        if (starVal !== null) {
          label = `${starVal} ★`;
        }
      } else if (bucketDim && bucketMeta) {
        const range = bucketMeta.ranges[label];
        if (range) {
          const t = descending ? 1 - frac : frac;
          const interpolated = bucketMeta.linear
            ? range[0] + t * (range[1] - range[0])
            : range[0] * (range[1] / range[0]) ** t;
          label = formatBucketedMedianValue(bucketDim, interpolated, true);
        }
      }
      return { xCoord, label: isDateSeries || bucketDim ? `≈ ${label}` : label };
    }
    if (nextCum === half) {
      let nextIdx = -1;
      for (let j = i + 1; j < categories.length; j++) {
        if (weightAt(j) > 0) {
          nextIdx = j;
          break;
        }
      }
      const xCoord = nextIdx !== -1 ? (i + nextIdx) / 2 : i;
      let label = categories[i];
      if (isDateSeries) {
        const spanA = parseCalendarSpanDays(xDim, categories[i]);
        const spanB = nextIdx !== -1 ? parseCalendarSpanDays(xDim, categories[nextIdx]) : null;
        if (spanA && spanB) {
          const [lowSpan, highSpan] = spanA[0] <= spanB[0] ? [spanA, spanB] : [spanB, spanA];
          label = formatEpochDaysDate((lowSpan[1] - 1 + highSpan[0]) / 2);
        }
      } else if (isRatingSeries) {
        const starA = parseStarRating(categories[i]);
        const starB = nextIdx !== -1 ? parseStarRating(categories[nextIdx]) : null;
        if (starA !== null && starB !== null) {
          const mid = (starA + starB) / 2;
          label = `${Number.isInteger(mid) ? mid : mid.toFixed(1)} ★`;
        } else if (starA !== null) {
          label = `${starA} ★`;
        }
      } else if (bucketDim && bucketMeta && nextIdx !== -1) {
        const rangeA = bucketMeta.ranges[categories[i]];
        const rangeB = bucketMeta.ranges[categories[nextIdx]];
        if (rangeA && rangeB) {
          const [lowRange, highRange] = rangeA[0] <= rangeB[0] ? [rangeA, rangeB] : [rangeB, rangeA];
          const boundary = bucketMeta.linear
            ? (lowRange[1] + highRange[0]) / 2
            : Math.sqrt(lowRange[1] * highRange[0]);
          label = formatBucketedMedianValue(bucketDim, boundary, true);
        }
      }
      return { xCoord, label: isDateSeries || bucketDim ? `≈ ${label}` : label };
    }
    cum = nextCum;
  }

  return null;
}

export const MAX_MULTI_SERIES_MEDIANS = 10;
export const MEDIAN_SERIES_ID_PREFIX = '__lrstat_median__:';
const MEDIAN_LABEL_INSET = 95; // Plot margins, label padding and distance from the line.

function medianLabelWidth(text: string): number {
  // measureChartTextWidth uses the legend's 12px font. Labels use 11px.
  return Math.ceil(measureChartTextWidth(text) * 11 / 12) + 4;
}

interface MedianHelper {
  id: string;
  name: string;
  markLine: {
    data: Array<{
      name?: string;
      xAxis?: number;
      yAxis?: number;
      lineStyle: Record<string, unknown>;
      label: { formatter: string };
    }>;
  };
}

// Read from our original options. ECharts can merge helper and data series
// with the same name when it prepares its own legend and tooltip models.
function medianHelpers(option: EChartsOption): MedianHelper[] {
  if (!Array.isArray(option.series)) return [];
  return option.series.filter(s =>
    typeof s.id === 'string' && s.id.startsWith(MEDIAN_SERIES_ID_PREFIX)
  ) as unknown as MedianHelper[];
}

export function hasSeriesMedians(option: EChartsOption): boolean {
  return medianHelpers(option).length > 0;
}

export function seriesMedianLabels(option: EChartsOption) {
  // The highlight identifies the series visually. Announce it separately
  // for listeners who cannot see which curve has been highlighted.
  return medianHelpers(option).map(({ name, markLine }) => {
    const label = markLine.data[0].label.formatter;
    return { name, label: option.legend ? `${label} · ${name}` : label };
  });
}

/** Show the active series' badge while dimming the remaining markers. */
export function buildActiveMedianPatch(
  option: EChartsOption,
  activeSeriesName: string | null,
  { selected = {}, previous, containerWidth = 640 }: {
    selected?: Record<string, boolean>;
    previous?: string | null;
    containerWidth?: number;
  } = {}
): EChartsOption | null {
  const helpers = medianHelpers(option);
  if (helpers.length === 0) {
    return null;
  }

  // Count plotted series, not helpers. A series with missing measurements
  // still appears in the chart even though it has no reference of its own.
  let labelled = activeSeriesName;
  if (labelled === null) {
    const visible = option.legend
      ? extractLegendNames(option).filter(name => selected[name] !== false)
      : [helpers[0].name];
    if (visible.length === 1) labelled = visible[0];
  }
  // A breakdown keeps the last horizontal line on exit for PNG export.
  const horizontal = helpers[0].markLine.data[0].yAxis !== undefined;
  let reference = labelled;
  if (horizontal && reference === null) {
    const visible = helpers.filter(s => selected[s.name] !== false);
    reference = visible.find(s => s.name === previous)?.name ?? visible[0]?.name ?? null;
  }
  // Give an inspected activity series a slot even when its volume is low.
  // The other slots follow the highest-volume series still in the legend.
  const vertical = new Set<string>();
  if (!horizontal) {
    if (reference && helpers.some(s => s.name === reference)) vertical.add(reference);
    for (const { name } of helpers) {
      if (vertical.size === MAX_MULTI_SERIES_MEDIANS) break;
      if (selected[name] !== false) vertical.add(name);
    }
  }
  const available = Math.max(80, containerWidth - MEDIAN_LABEL_INSET);
  const patchedSeries = helpers.map((s) => {
    const isActive = s.name === labelled;
    const lineOpacity = horizontal ? Number(s.name === reference)
      : !vertical.has(s.name) ? 0 : reference === null || isActive ? 1 : 0.1;
    const labelOpacity = isActive ? 1 : 0;
    const baseDataItem = s.markLine.data[0];
    const { label } = baseDataItem;
    // The short marker name retains the reading and units. Keep the full
    // wording in the original option for keyboard announcements and resize.
    const formatter = isActive && baseDataItem.name && medianLabelWidth(label.formatter) > available
      ? baseDataItem.name : label.formatter;

    return {
      id: s.id,
      markLine: {
        z: isActive ? 12 : 6,
        blur: {
          lineStyle: { opacity: lineOpacity },
          label: { opacity: labelOpacity },
        },
        data: [
          {
            ...baseDataItem,
            lineStyle: {
              ...(baseDataItem.lineStyle ?? {}),
              opacity: lineOpacity,
            },
            label: {
              ...label,
              formatter,
              show: isActive,
              opacity: labelOpacity,
            },
            blur: {
              lineStyle: { opacity: lineOpacity },
              label: { opacity: labelOpacity },
            },
          },
        ],
      },
    };
  });

  return {
    series: patchedSeries as unknown as EChartsOption['series'],
  };
}

const HEX_COLOR_RE = /^#([0-9a-f]{6})$/i;

function parseHexRgb(hex: string): [number, number, number] | null {
  const m = HEX_COLOR_RE.exec(hex.trim());
  if (!m) return null;
  const v = m[1];
  return [
    parseInt(v.slice(0, 2), 16),
    parseInt(v.slice(2, 4), 16),
    parseInt(v.slice(4, 6), 16),
  ];
}

function mixHexColor(baseHex: string, targetHex: string, amount: number): string {
  const a = parseHexRgb(baseHex);
  const b = parseHexRgb(targetHex);
  if (!a || !b) return baseHex;
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  const r = a[0] + (b[0] - a[0]) * amount;
  const g = a[1] + (b[1] - a[1]) * amount;
  const bl = a[2] + (b[2] - a[2]) * amount;
  return `#${toHex(r)}${toHex(g)}${toHex(bl)}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return hex;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

/**
 * Derives a distinct, theme-adapted median line color from a series color so
 * multi-series median lines remain visually linked to their parent series.
 */
export function deriveSeriesMedianColor(hex: string, theme: 'dark' | 'light'): string {
  return theme === 'dark'
    ? mixHexColor(hex, '#ffffff', 0.24)
    : mixHexColor(hex, '#0f172a', 0.28);
}

/**
 * Derives a high-contrast badge text color from a series color against the
 * chart tooltip/badge background surface.
 */
export function deriveSeriesMedianLabelColor(hex: string, theme: 'dark' | 'light'): string {
  return theme === 'dark'
    ? mixHexColor(hex, '#ffffff', 0.30)
    : mixHexColor(hex, '#0f172a', 0.40);
}

type SeriesConfig = Pick<ExplorerChartConfig, 'chartType' | 'metric' | 'colorScale'> &
  Partial<Pick<ExplorerChartConfig, 'xDim' | 'yDim' | 'breakdownDim' | 'sortOrder' | 'seriesOrder' | 'median'
    | 'heatmapYOrder' | 'heatmapYLimit'>> &
  { media?: MediaFilter; fillClockHours?: boolean; scrollLongBars?: boolean };

const VISIBLE_HORIZONTAL_CATEGORIES = 24;

// A second set of shades gives longer stacks more distinct legend keys.
const STACK_PALETTES = {
  dark: [...CHART_PALETTE_DARK, ...CHART_PALETTE_DARK.map(color => mixHexColor(color, '#ffffff', 0.45))],
  light: [...CHART_PALETTE_LIGHT, ...CHART_PALETTE_LIGHT.map(color => mixHexColor(color, '#0f172a', 0.45))],
};

/** Both map renderers colour normalized values but report the original measurements. */
export function buildCountryMapData(
  config: SeriesConfig,
  rows: ExplorerRow[],
  theme: 'dark' | 'light'
) {
  // Travel also uses the original count rows for its rankings. Combine
  // spellings for the map only. Other metrics already group by region in SQL.
  const byRegion = new Map<string, ExplorerRow>();
  for (const row of rows) {
    const region = atlasCountry(row.x_val);
    const previous = byRegion.get(region);
    byRegion.set(region, previous && config.metric === 'count' ? {
      ...row, x_val: region, metric_val: (previous.metric_val ?? 0) + (row.metric_val ?? 0),
      row_count: previous.row_count + row.row_count,
    } : row);
  }
  // A missing measurement still has a population and a label.
  const detailByCountry = new Map<string, string>();
  const labelByCountry = new Map<string, string>();
  const rawEntries: { name: string; rawValue: number }[] = [];
  for (const [name, row] of byRegion) {
    labelByCountry.set(name, row.x_val);
    detailByCountry.set(name, populationDetail(config, row, config.media));
    if (row.metric_val !== null && Number.isFinite(row.metric_val)) rawEntries.push({ name, rawValue: row.metric_val });
  }
  const values = rawEntries.map((entry) => entry.rawValue);
  const { scale, unscale } = config.colorScale === 'log'
    ? buildLogCountryScale(values) : buildHeatmapScale(values, config.colorScale);
  const ramp = getThemeColors(theme).mapVisualRange;
  const entries = rawEntries.map(({ name, rawValue }) => {
    const value = scale(rawValue);
    return { name, rawValue, value, color: echarts.color.lerp(value, ramp) };
  });
  const suffix = metricSuffix(config.metric);
  const { unit } = METRIC_DEFINITIONS[config.metric];
  const formatValue = unit === 's' ? formatEditTimeValue : unit === 'MB' ? formatStorageMb
    : (raw: number) => `${raw.toLocaleString()}${suffix}`;
  const integral = unit === 'entries' || unit === 'days';
  const formatScale = (scaled: number) => {
    const raw = unscale(scaled);
    return formatValue(integral ? Math.round(raw) : raw);
  };
  const formatBand = ([low, high]: [number, number]) => {
    let min = unscale(low);
    let max = unscale(high);
    if (integral) {
      // Round inwards. Test the nearest integers on the original scale so
      // floating-point error in the inverse cannot drop an exact match.
      min = Math.round(min);
      max = Math.round(max);
      if (scale(min) < low) min++;
      if (scale(max) > high) max--;
      if (min > max) return 'No matches';
    }
    const a = formatValue(min);
    const b = formatValue(max);
    return a === b ? a : `${a} – ${b}`;
  };
  return { entries, formatValue, formatScale, formatBand, detailByCountry, labelByCountry, logScale: config.colorScale === 'log' };
}

function buildLogCountryScale(values: readonly number[]) {
  const max = values.reduce((highest, value) => Math.max(highest, value), 0);
  const logMax = Math.log1p(max);
  return {
    // log1p keeps a measured zero at the start of the ramp.
    scale: (raw: number) => raw <= 0 || !max ? 0 : Math.min(1, Math.log1p(raw) / logMax),
    unscale: (value: number) => value <= 0 ? 0 : value >= 1 ? max : Math.expm1(value * logMax),
  };
}

export type CountryMapData = ReturnType<typeof buildCountryMapData>;

export function chartTooltipStyle(tc: ChartThemeColors) {
  return {
    backgroundColor: tc.tooltipBg,
    borderColor: tc.tooltipBorder,
    textStyle: { color: tc.text },
    extraCssText: tc.tooltipShadow,
  };
}

export function mapTooltipStyle(tc: ChartThemeColors) {
  return { ...chartTooltipStyle(tc), trigger: 'item' as const, borderRadius: 0 };
}

export function buildCountryMapOption(
  data: CountryMapData,
  theme: 'dark' | 'light',
  previewMap?: string
): EChartsOption {
  const tc = getThemeColors(theme);
  const { entries, formatValue, formatScale } = data;
  return {
    backgroundColor: tc.mapOcean,
    tooltip: {
      ...mapTooltipStyle(tc),
      formatter: (params: unknown) => {
        const p = params as {
          name?: string;
          data?: { rawValue?: number };
          value?: unknown;
        };
        const name = p.name || 'Unknown';
        const label = escapeHtml(data.labelByCountry.get(name) ?? name);
        const raw = p.data?.rawValue;
        const value = typeof raw === 'number' && Number.isFinite(raw)
          ? `<b>${escapeHtml(formatValue(raw))}</b>`
          : typeof p.value === 'number' && Number.isFinite(p.value)
            ? `<b>${escapeHtml(formatScale(p.value))}</b>`
            : 'No data';
        return `${label}: ${value}${populationNote(data.detailByCountry.get(name) ?? '')}`;
      },
    },
    visualMap: {
      padding: 5,
      min: 0,
      max: 1,
      precision: 4,
      // The side legend would cover North America in a phone-sized preview.
      ...(previewMap
        ? { orient: 'horizontal' as const, left: 'center', bottom: 4, itemHeight: 96, itemWidth: 12 }
        : { left: 12, bottom: 12 }),
      text: data.logScale ? [`Log · ${formatScale(1)}`, formatScale(0)] : ['High', 'Low'],
      calculable: true,
      formatter: (val: unknown) => formatScale(Number(val ?? 0)),
      inRange: { color: tc.mapVisualRange },
      outOfRange: { color: [tc.mapArea] },
      textStyle: { color: tc.text },
    },
    media: previewMap ? [
      { query: { maxWidth: 480 }, option: { series: [{ type: 'map', layoutSize: '80%' }] } },
      { option: { series: [{ type: 'map', layoutSize: 376 }] } },
    ] : undefined,
    series: [
      {
        type: 'map',
        map: previewMap ?? 'world',
        ...(previewMap ? { layoutCenter: ['50%', '43%'] } : {}),
        roam: true,
        aspectScale: 1,
        boundingCoords: ECHARTS_MERCATOR_WORLD_BOUNDS,
        center: ECHARTS_MERCATOR_WORLD_CENTER,
        zoom: DEFAULT_ECHARTS_WORLD_ZOOM,
        scaleLimit: { min: DEFAULT_ECHARTS_WORLD_ZOOM, max: MAX_ECHARTS_WORLD_ZOOM },
        emphasis: {
          label: {
            show: true,
            formatter: ({ name }: { name: string }) => data.labelByCountry.get(name) ?? name,
            color: tc.mapEmphasisLabel,
            textBorderColor: tc.mapEmphasisLabelBorder,
            textBorderWidth: 2,
          },
          itemStyle: { areaColor: tc.mapEmphasisArea },
        },
        itemStyle: {
          areaColor: tc.mapArea,
          borderColor: tc.mapBorder,
        },
        data: entries,
      },
    ],
  };
}

// Travel and the lightweight welcome map share the same Mercator camera,
// point sizing and hover details. Only Travel requeries the grid on zoom.
export function buildGpsClusterOption(
  points: GpsPointRow[],
  theme: 'dark' | 'light',
  options: {
    map: string;
    center: [number, number];
    zoom: number;
    maxZoom?: number;
    dateLine?: number;
  }
): EChartsOption {
  const { map, center, zoom, maxZoom = MAX_ECHARTS_WORLD_ZOOM, dateLine } = options;
  const tc = getThemeColors(theme);

  return {
    backgroundColor: tc.mapOcean,
    animation: false,
    tooltip: {
      ...mapTooltipStyle(tc),
      confine: true,
      formatter: (params: unknown) => {
        const p = params as {
          name?: string;
          data?: Omit<GpsPointRow, 'lat' | 'lon' | 'cnt' | 'country'>;
          value?: unknown;
        };
        const label = gpsClusterLabel({ ...(p.data ?? { city: '' }), country: p.name || 'Unknown' });
        const coords = Array.isArray(p.value) ? p.value : [];
        const cnt = Number(coords[2] ?? 0);
        return `${escapeHtml(label)}<br/>Items: <b>${cnt.toLocaleString()}</b>`;
      },
    },
    geo: {
      map,
      roam: true,
      aspectScale: 1,
      boundingCoords: ECHARTS_MERCATOR_WORLD_BOUNDS,
      scaleLimit: { min: 1, max: maxZoom },
      center,
      zoom,
      tooltip: { show: false },
      itemStyle: {
        areaColor: tc.mapArea,
        borderColor: tc.mapBorder,
      },
      emphasis: {
        label: { show: false },
        itemStyle: {
          areaColor: tc.mapArea,
        },
      },
    },
    series: [
      {
        type: 'scatter',
        coordinateSystem: 'geo',
        // Scatter inherits the basemap's disabled tooltip unless it opts back in.
        tooltip: { show: true },
        animation: false,
        progressive: 0,
        data: points.map(({ lon, lat, cnt, country, ...location }) => {
          const x = Math.abs(lon) === 180 && dateLine !== undefined ? dateLine : lon;
          return {
            name: country,
            ...location,
            value: [x, projectMercatorY(lat), cnt],
          };
        }),
        symbolSize: (val: unknown) => {
          const coords = Array.isArray(val) ? val : [];
          const cnt = Math.max(0, Number(coords[2] ?? 0));
          return Math.max(4, Math.min(20, Math.round(4 + Math.log10(cnt + 1) * 5.2)));
        },
        itemStyle: {
          color: tc.gpsPoint,
          borderColor: tc.gpsPointBorder,
          borderWidth: 0.75,
          opacity: 0.85,
        },
        emphasis: {
          scale: 1.35,
          itemStyle: {
            color: tc.gpsPointEmphasis,
            borderColor: tc.gpsPointBorder,
            borderWidth: 1,
            opacity: 1,
          },
        },
      },
    ],
  };
}

interface MedianMarker {
  axis: 'x' | 'y';
  value: number;
  label: string;
  shortLabel?: string;
  name: string;
  index: number;
}

// Helper series keep references out of the tooltip and plotted data. Only
// X positions need the extra value axis to avoid rounding to category ticks.
function medianSeries(
  marker: MedianMarker,
  multiple: boolean,
  rank: number,
  categoryCount: number,
  theme: 'dark' | 'light',
  tc: ChartThemeColors,
  seriesColor?: string,
): SeriesOption {
  const { axis, value, label, name, index } = marker;
  const horizontal = axis === 'y';
  const lineOpacity = Number(rank < (horizontal ? 1 : MAX_MULTI_SERIES_MEDIANS));
  const blur = { lineStyle: { opacity: lineOpacity }, label: { opacity: Number(!multiple) } };
  const color = seriesColor ?? tc.palette[index % tc.palette.length];
  const stroke = multiple ? deriveSeriesMedianColor(color, theme) : tc.medianLine;
  const relative = (value + 0.5) / categoryCount;
  const margin = 0.14;
  const align = relative < margin ? 'left' : relative > 1 - margin ? 'right' : 'center';
  return {
    id: MEDIAN_SERIES_ID_PREFIX + name,
    name,
    type: 'line',
    xAxisIndex: horizontal ? 0 : 1,
    // ECharts ignores markLine when scaling. One invisible sample keeps a
    // median above all the averages in range, even after a legend toggle.
    // The helper shares the series name so hiding it removes this bound.
    data: horizontal ? [value] : [],
    symbol: 'none',
    silent: true,
    showSymbol: false,
    legendHoverLink: false,
    tooltip: { show: false },
    emphasis: { disabled: true },
    markLine: {
      silent: true,
      symbol: ['none', 'none'],
      precision: 6,
      z: 6,
      animation: false,
      tooltip: { show: false },
      emphasis: { disabled: true },
      blur,
      data: [{
        ...(horizontal ? { yAxis: value } : { xAxis: value }),
        ...(marker.shortLabel ? { name: marker.shortLabel } : {}),
        emphasis: { disabled: true },
        lineStyle: {
          color: stroke, width: 1.75, type: multiple && !horizontal ? 'dotted' : 'dashed',
          opacity: lineOpacity,
        },
        label: {
          show: !multiple,
          opacity: Number(!multiple),
          position: horizontal ? 'insideEndTop' : 'end',
          distance: 4,
          align: horizontal ? 'right' : align,
          formatter: label,
          color: multiple ? deriveSeriesMedianLabelColor(color, theme) : tc.medianLabelText,
          backgroundColor: multiple ? tc.tooltipBg : tc.medianLabelBg,
          borderColor: multiple ? hexToRgba(stroke, theme === 'dark' ? 0.6 : 0.55) : tc.medianLabelBorder,
          borderWidth: 1, borderRadius: 4, padding: [2, 6], fontSize: 11, fontWeight: 'normal',
        },
        blur,
      }],
    },
  };
}

const MONTH_ORDER = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CLOCK_HOURS = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`);
const FLAG_COLOR_SLOTS = new Map([['Picked', 3], ['Unflagged', 11], ['Rejected', 4]]);
const LABEL_COLOR_SLOTS = new Map([['Red', 4], ['Yellow', 0], ['Green', 3], ['Blue', 8], ['Purple', 5], ['None', 11]]);
const BRAND_COLOR_SLOTS = new Map([
  ['canon', 4], ['nikon', 0], ['sony', 8], ['fujifilm', 3], ['apple', 11],
  ['leica', 9], ['hasselblad', 5], ['olympus', 6], ['om system', 6],
  ['panasonic', 1], ['pentax', 2], ['ricoh', 7], ['sigma', 10],
]);

function categoryColor(dimension: SeriesConfig['breakdownDim'], name: string, tc: ChartThemeColors): string | undefined {
  if (dimension === 'lens_brand' || dimension === 'camera_brand') {
    const brand = name.trim().toLowerCase();
    if (brand === 'unknown') return tc.muted;
    const slot = BRAND_COLOR_SLOTS.get(brand);
    if (slot !== undefined) return tc.palette[slot];
    let hash = 0;
    for (const character of brand) hash = (hash * 31 + character.codePointAt(0)!) % tc.palette.length;
    return tc.palette[hash];
  }
  const slots = dimension === 'pick_label' ? FLAG_COLOR_SLOTS : dimension === 'color_label' ? LABEL_COLOR_SLOTS : undefined;
  const slot = slots?.get(name);
  return slot === undefined ? undefined : tc.palette[slot];
}

function treemapLabelColor(hex: string) {
  const rgb = parseHexRgb(hex);
  if (!rgb) return '#ffffff';
  const [r, g, b] = rgb.map(channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.179 ? '#000000' : '#ffffff';
}

const DEFAULT_BREAKDOWN_VALUE_ORDER: Partial<Record<DimensionKey, readonly string[]>> = {
  month: MONTH_ORDER,
  day_of_week: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  focal_length_bucket: FOCAL_LENGTH_BUCKET_ORDER,
  focal_length_35mm_bucket: FOCAL_LENGTH_BUCKET_ORDER,
  aperture_bucket: APERTURE_BUCKET_ORDER,
  aperture_35mm_bucket: APERTURE_BUCKET_ORDER,
  iso_bucket: ISO_BUCKET_ORDER,
  exposure_compensation: COMPENSATION_ORDER,
  develop_tool_actions: DEVELOP_TOOL_ACTION_BUCKETS,
  shutter_bucket: SHUTTER_BUCKET_ORDER,
  lens_speed_class: LENS_SPEED_ORDER,
  lens_focal_class: LENS_FOCAL_CLASS_ORDER,
  lens_focal_coverage: LENS_FOCAL_CLASS_ORDER,
  pick_label: [...FLAG_COLOR_SLOTS.keys()],
};

const BREAKDOWN_VALUE_ORDER: Partial<Record<DimensionKey, readonly string[]>> = {
  ...DEFAULT_BREAKDOWN_VALUE_ORDER,
  sensor_format: SENSOR_FORMAT_ORDER,
  lens_type: LENS_TYPE_ORDER,
  lens_aperture_type: LENS_APERTURE_TYPE_ORDER,
  gps_status: ['With GPS', 'Without GPS'],
  location_source: Object.values(LOCATION_SOURCE_LABELS),
  edit_state: ['Adjusted', 'Reset', 'Untouched'],
};

export const UNRANKED_SERIES = Number.MAX_SAFE_INTEGER;
const seriesLabelOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function defaultSeriesOrder(dimension: SeriesConfig['breakdownDim']) {
  if (!dimension || dimension === 'none') return 'frequency';
  return DEFAULT_BREAKDOWN_VALUE_ORDER[dimension] || dimension === 'year' || dimension === 'capture_year' || dimension === 'year_month' ||
    dimension === 'capture_date' || dimension === 'last_export_month' || dimension === 'last_export_date' ||
    dimension === 'hour' || dimension === 'process_version'
    ? 'dim_asc' : 'frequency';
}

export function naturalSeriesRank(dimension: SeriesConfig['breakdownDim']): ((name: string) => number) | undefined {
  if (!dimension || dimension === 'none') return;
  const order = BREAKDOWN_VALUE_ORDER[dimension];
  if (order) return name => {
    const rank = order.indexOf(name);
    return rank < 0 ? UNRANKED_SERIES : rank;
  };
  if (dimension === 'year' || dimension === 'capture_year' || dimension === 'edit_year') {
    return name => Number(YEAR_CATEGORY_RE.exec(name)?.[1] ?? UNRANKED_SERIES);
  }
  if (dimension === 'hour') return name => Number(HOUR_CATEGORY_RE.exec(name)?.[1] ?? UNRANKED_SERIES);
  if (dimension === 'exposure_compensation_thirds' || dimension === 'nonzero_compensation_thirds') {
    return name => Number.isFinite(Number(name)) ? Number(name) : UNRANKED_SERIES;
  }
  if (dimension === 'capture_date' || dimension === 'last_export_date') return name => {
    const timestamp = Date.parse(name);
    return Number.isFinite(timestamp) ? timestamp : UNRANKED_SERIES;
  };
  if (dimension === 'year_month' || dimension === 'last_export_month') return name => {
    const match = YEAR_MONTH_CATEGORY_RE.exec(name);
    return match ? Number(match[1]) * 12 + Number(match[2]) : UNRANKED_SERIES;
  };
  if (dimension === 'rating') return name => parseStarRating(name) ?? UNRANKED_SERIES;
  if (dimension === 'crop_factor') return name => {
    const cropFactor = Number(name.replace(/×$/, ''));
    return cropFactor > 0 && Number.isFinite(cropFactor) ? cropFactor : UNRANKED_SERIES;
  };
  if (dimension === 'process_version') return name => {
    const version = Number(name);
    return name && Number.isFinite(version) ? version : UNRANKED_SERIES;
  };
}

function fillIsoRangePeriods(categories: string[], { xDim, sortOrder }: SeriesConfig): string[] {
  if ((xDim !== 'year' && xDim !== 'year_month') || !sortOrder?.startsWith('dim_')) return categories;
  const rank = naturalSeriesRank(xDim)!;
  const step = sortOrder === 'dim_desc' ? -1 : 1;
  const result: string[] = [];
  let previous = UNRANKED_SERIES;
  for (const category of categories) {
    const current = rank(category);
    if (previous !== UNRANKED_SERIES && current !== UNRANKED_SERIES) {
      for (let missing = previous + step; (current - missing) * step > 0; missing += step) {
        const year = Math.floor((missing - 1) / 12);
        const month = (missing - 1) % 12 + 1;
        result.push(xDim === 'year' ? String(missing)
          : `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`);
      }
    }
    result.push(category);
    previous = current;
  }
  return result;
}

function isoRangeBand(
  categories: readonly string[], ranges: ReadonlyMap<string, readonly [number, number]>, color: string,
): LineSeriesOption[] {
  const bounds = categories.map(category => ranges.get(category));
  const common = {
    type: 'line', stack: 'iso-percentile-band', stackStrategy: 'all', symbol: 'none', silent: true,
    legendHoverLink: false, tooltip: { show: false }, emphasis: { disabled: true },
    lineStyle: { opacity: 0 }, connectNulls: false, z: 2,
  } satisfies LineSeriesOption;
  // ECharts fills from the stacked base to its sum. The transparent
  // base gives the lower bound and the visible thickness reaches the upper.
  return [
    { ...common, id: 'iso-p10-base', data: bounds.map(range => range?.[0] ?? '-') },
    {
      ...common, id: 'iso-p90-fill', data: bounds.map(range => range ? range[1] - range[0] : '-'),
      areaStyle: { color, opacity: 0.25 },
      // An isolated reading has no neighbouring area segment.
      markLine: {
        silent: true, symbol: 'none', z: 2, animation: false, label: { show: false },
        tooltip: { show: false }, emphasis: { disabled: true }, precision: 1,
        lineStyle: { color, opacity: 0.35, width: 5, type: 'solid' },
        data: bounds.flatMap((range, i) => {
          if (!range || bounds[i - 1] || bounds[i + 1] || range[0] === range[1]) return [];
          return [[{ coord: [i, range[0]] }, { coord: [i, range[1]] }]];
        }),
      },
    },
  ];
}

export function buildSeriesOption(
  config: SeriesConfig,
  rows: ExplorerRow[],
  theme: 'dark' | 'light',
  containerWidth = 640
): EChartsOption {
  if (metricIssue(config, config.metric)) return {};
  if (config.chartType === 'world_map') {
    return buildCountryMapOption(buildCountryMapData(config, rows, theme), theme);
  }
  const tc = getThemeColors(theme);
  const isStacked100 =
    config.chartType === 'stacked_bar_100' || config.chartType === 'stacked_hbar_100';
  const isStacked = isStacked100 || config.chartType === 'stacked_bar' || config.chartType === 'stacked_hbar';
  const metric = METRIC_DEFINITIONS[config.metric];
  const rateStack = isCullingRateStack(config);
  const inlinePickDetails = rateStack && config.metric === 'pick_rate';
  const { kind, unit } = metric;
  const editTime = isEditTimeMetric(config.metric);
  const exportDelay = config.metric === 'median_first_export_days';
  const showIsoRange = config.metric === 'iso_percentile_range';
  const countShares = isStacked100 && (isCountMetric(config.metric) || kind === 'share');
  // Dashboards supply counts. Explorer may already have computed the
  // shares for its table and export. Never normalize a percentage twice.
  if (isStacked100 && isCountMetric(config.metric) && rows[0]?.denominator_count === undefined) {
    rows = stackShareRows(rows, config.metric);
  }
  const categories = Array.from(new Set([
    ...(config.fillClockHours && rows.length > 0 ? CLOCK_HOURS : []), ...rows.map(r => r.x_val),
  ]));
  const seriesNames = Array.from(new Set(rows.map((r) => r.series_val)));
  const remainder = rows.find(r => r.series_is_remainder);
  const remainderName = config.chartType === 'pie' ? remainder?.x_val : remainder?.series_val;

  const lookup = new Map<string, number>();
  const rowCountLookup = new Map<string, number>();
  const qualifyingCounts = new Map<string, number>();
  const colSums = new Map<string, number>();
  const details = new Map<string, string>();
  const isoRanges = new Map<string, readonly [number, number]>();
  const axis = medianAxis(config);
  const exactMedianBySeries = new Map<string, number | null>();
  for (const r of rows) {
    const key = seriesCellKey(r.x_val, r.series_val);
    const population = inlinePickDetails ? `${populationValue(r)} picked`
      : countShares ? '' : populationDetail(config, r, config.media);
    const { iso_p10: low, iso_p90: high } = r;
    if (showIsoRange && low != null && high != null) isoRanges.set(r.x_val, [low, high]);
    const detail = showIsoRange && low != null && high != null
      ? [`P10–P90 ${formatTooltipNumber(low)}–${formatTooltipNumber(high)}`, population].filter(Boolean).join(' · ')
      : population;
    if (detail) details.set(key, detail);
    if (r.metric_val !== null) lookup.set(key, r.metric_val);
    const count = countShares && kind === 'filtered_count' ? r.eligible_count ?? 0 : r.row_count;
    rowCountLookup.set(key, (rowCountLookup.get(key) ?? 0) + count);
    if (isStacked100 || (isStacked && editTime)) {
      const amount = countShares ? count : r.metric_val ?? 0;
      colSums.set(r.x_val, r.denominator_count ?? (colSums.get(r.x_val) ?? 0) + amount);
    }
    if (rateStack && r.eligible_count !== undefined && r.denominator_count !== undefined) {
      qualifyingCounts.set(key, r.eligible_count);
      colSums.set(r.x_val, r.denominator_count);
    }
    const median = axis === 'y' ? r.y_median : r.x_median;
    if (median !== undefined && !exactMedianBySeries.has(r.series_val)) {
      exactMedianBySeries.set(r.series_val, Number.isFinite(median) ? median : null);
    }
  }

  const memberships = kind === 'count' && membershipUnit(config);
  const ySuffix = isStacked100 ? '%' : exportDelay ? ' d' : metricSuffix(config.metric);
  const formatAmount = editTime ? formatEditTimeValue : unit === 'MB' ? formatStorageMb
    : unit === 'min' ? (value: number) => `${value.toLocaleString()} min`
    : exportDelay ? (value: number) => formatMeasurementMedian(value, unit) : undefined;
  const formatTooltipValue = !isStacked100 && formatAmount ? formatAmount
    : ySuffix ? (value: number) => `${value}${ySuffix}` : undefined;

  if (config.chartType === 'pie' || config.chartType === 'treemap') {
    // These queries already group by the displayed dimension. Pie shares
    // describe the displayed categories after any ranking limit.
    const totals = rows.flatMap(r => {
      if (r.metric_val === null) return [];
      const color = r.series_is_remainder ? tc.muted : categoryColor(config.xDim, r.x_val, tc);
      return [{ name: r.x_val, value: r.metric_val, ...(color ? { itemStyle: { color } } : {}) }];
    });
    const formatSlice = (params: unknown) => {
      const { name, value, percent } = params as { name: string; value: number; percent?: number };
      const detail = details.get(seriesCellKey(name, seriesNames[0])) ?? '';
      const text = kind === 'count' && detail ? escapeHtml(detail)
        : editTime ? escapeHtml(formatEditTimeValue(value)) : formatTooltipNumber(value);
      const share = config.chartType === 'pie' && percent !== undefined
        ? ` (${formatTooltipNumber(percent)}% of visible total)` : '';
      return `${escapeHtml(name)}: <b>${text}</b>${share}${kind === 'count' ? '' : populationNote(detail)}`;
    };
    if (config.chartType === 'treemap') {
      return {
        color: tc.palette,
        tooltip: {
          formatter: details.size || editTime ? formatSlice : undefined,
          backgroundColor: tc.tooltipBg,
          borderColor: tc.tooltipBorder,
          textStyle: { color: tc.text },
          extraCssText: tc.tooltipShadow,
        },
        series: [
          {
            type: 'treemap',
            roam: false,
            nodeClick: false,
            breadcrumb: { show: false },
            itemStyle: { borderColor: tc.surface, borderWidth: 2, gapWidth: 2 },
            label: {
              show: true,
              formatter: editTime ? ({ name, value }) => `${name}\n${formatEditTimeValue(Number(value))}` : '{b}\n{c}',
              color: tc.treemapLabel,
              textShadowColor: tc.treemapLabelShadow,
              textShadowBlur: 3,
            },
            data: totals.map((item, index) => {
              const color = item.itemStyle?.color ?? tc.palette[index % tc.palette.length];
              return {
                ...item, itemStyle: { color },
                label: { color: treemapLabelColor(color), textShadowBlur: 0 },
              };
            }),
          },
        ],
      };
    }
    const plottedCategories = totals.map(({ name }) => name);
    const legendLayout = computeLegendLayout(plottedCategories, containerWidth);
    const option: EChartsOption = {
      color: tc.palette,
      tooltip: {
        trigger: 'item',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        extraCssText: tc.tooltipShadow,
        formatter: formatSlice,
      },
      legend: buildLegendOption(plottedCategories, tc, containerWidth),
      series: [
        {
          type: 'pie',
          radius: legendLayout.rows === 2 ? ['38%', '64%'] : ['42%', '72%'],
          center: legendLayout.rows === 2 ? ['50%', '41%'] : ['50%', '46%'],
          itemStyle: { borderRadius: 4, borderColor: tc.surface, borderWidth: 2 },
          label: { color: tc.text, formatter: '{b}: {d}%', bleedMargin: 10 },
          minShowLabelAngle: 1.8,
          stillShowZeroSum: false,
          labelLine: { length2: 15, lineStyle: { color: tc.muted } },
          data: totals,
        },
      ],
    };
    if (remainderName) pieRemainders.set(option, remainderName);
    return option;
  }

  const isHorizontal =
    config.chartType === 'hbar' ||
    config.chartType === 'stacked_hbar' ||
    config.chartType === 'stacked_hbar_100';
  const isLine = config.chartType === 'line' || config.chartType === 'area';

  // The query has already selected the top series. Order the retained values for display.
  const seriesOrder = config.seriesOrder ?? defaultSeriesOrder(config.breakdownDim);
  const namedSeriesFirst = (a: string, b: string) =>
    Number(a === remainderName) - Number(b === remainderName);
  if (seriesNames.length > 1 && seriesOrder !== 'frequency') {
    const naturalRank = naturalSeriesRank(config.breakdownDim);
    // Reserved missing values use Unknown even for upper-case file formats.
    const isUnknown = (name: string) => name === 'Unknown' ||
      (config.breakdownDim === 'file_format' && (name === 'UNKNOWN' || name === UNKNOWN_VIDEO_FORMAT));
    const direction = seriesOrder === 'dim_desc' ? -1 : 1;
    seriesNames.sort((a, b) => {
      const aRank = naturalRank?.(a) ?? UNRANKED_SERIES;
      const bRank = naturalRank?.(b) ?? UNRANKED_SERIES;
      return namedSeriesFirst(a, b) ||
        Number(isUnknown(a)) - Number(isUnknown(b)) ||
        Number(aRank === UNRANKED_SERIES) - Number(bRank === UNRANKED_SERIES) ||
        direction * (aRank - bRank || seriesLabelOrder.compare(a, b) || a.localeCompare(b));
    });
  } else if (seriesNames.length > 1) {
    const seriesRowTotals = new Map<string, number>();
    const seriesMetricTotals = new Map<string, number>();
    for (const r of rows) {
      seriesRowTotals.set(
        r.series_val,
        (seriesRowTotals.get(r.series_val) ?? 0) + r.row_count
      );
      if (r.metric_val !== null && Number.isFinite(r.metric_val) && r.metric_val > 0) {
        seriesMetricTotals.set(
          r.series_val,
          (seriesMetricTotals.get(r.series_val) ?? 0) + r.metric_val
        );
      }
    }
    const useRowTotals = Array.from(seriesRowTotals.values()).some((v) => v > 0);
    const totals = useRowTotals ? seriesRowTotals : seriesMetricTotals;
    const origIndex = new Map(seriesNames.map((name, i) => [name, i]));
    seriesNames.sort(
      (a, b) =>
        namedSeriesFirst(a, b) ||
        (totals.get(b) ?? 0) - (totals.get(a) ?? 0) ||
        origIndex.get(a)! - origIndex.get(b)!
    );
  }

  const orderedCategories = isHorizontal ? [...categories].reverse()
    : showIsoRange ? fillIsoRangePeriods(categories, config) : categories;
  const scrollBars = isHorizontal && config.scrollLongBars && orderedCategories.length > VISIBLE_HORIZONTAL_CATEGORIES;
  const showFlagCoverage = config.chartType === 'bar' && config.xDim === 'pick_label' &&
    seriesNames.length === 1 && (config.metric === 'recorded_export_rate' || editTime);
  const flagCoverage = showFlagCoverage ? new Map(rows.map(row => [row.x_val, row])) : null;
  const seriesColor = (name: string) => name === remainderName ? undefined : categoryColor(config.breakdownDim, name, tc);
  const colorByCategory = seriesNames.length === 1 && (!config.breakdownDim || config.breakdownDim === 'none');

  const series: SeriesOption[] = seriesNames.map((name) => ({
    name,
    type: isLine ? 'line' : 'bar',
    stack: isStacked ? 'total' : undefined,
    symbolSize: isLine ? 4 : undefined,
    smooth: isLine && unit !== '%' && !showIsoRange ? 0.25 : undefined,
    areaStyle: config.chartType === 'area' ? { opacity: tc.areaOpacity } : undefined,
    emphasis: seriesNames.length > 1
      ? { focus: 'series', ...(isLine && { lineStyle: { width: 'bolder' as const } }) }
      : undefined,
    triggerEvent: isLine && (seriesNames.length > 1 || axis) ? true : undefined,
    itemStyle: { color: seriesColor(name) },
    ...(flagCoverage && {
      label: {
        show: true,
        position: 'top' as const,
        color: tc.text,
        fontSize: 11,
        formatter: ({ dataIndex }: { dataIndex: number }) => {
          const row = flagCoverage.get(orderedCategories[dataIndex]);
          if (row?.metric_val == null) return '';
          const value = editTime ? formatEditTimeValue(row.metric_val) : `${formatTooltipNumber(row.metric_val)}${ySuffix}`;
          return `${value}\n${populationValue(row)}`;
        },
      },
      labelLayout: { hideOverlap: true },
    }),
    data: orderedCategories.map((cat) => {
      const raw = lookup.get(seriesCellKey(cat, name));
      // ECharts uses '-' for an empty observation. A missing group only
      // implies zero for counts and their shares, never for an EXIF value.
      if (raw === undefined) {
        return unit === 'entries' || (unit === 'days' && !exportDelay) || kind === 'share' ? 0 : '-';
      }
      if (isStacked100 && !countShares) {
        return countPercentage(raw, colSums.get(cat) ?? 0);
      }
      const color = colorByCategory ? categoryColor(config.xDim, cat, tc) : undefined;
      return color ? { value: raw, itemStyle: { color } } : raw;
    }),
  }));
  if (showIsoRange && isoRanges.size) series.push(...isoRangeBand(orderedCategories, isoRanges, tc.palette[0]));

  const computeSeriesWeights = (seriesName: string): number[] => {
    // Shares have different denominators across X. Weight the median and
    // rank its marker by the series' row counts, as for running totals.
    if (kind === 'share' || kind === 'running') {
      const rowCountWeights = orderedCategories.map((cat) =>
        Math.max(0, rowCountLookup.get(seriesCellKey(cat, seriesName)) ?? 0)
      );
      if (kind === 'share' || rowCountWeights.some((w) => w > 0)) {
        return rowCountWeights;
      }
      let prevCum = 0;
      return orderedCategories.map((cat) => {
        const val = lookup.get(seriesCellKey(cat, seriesName)) ?? 0;
        const delta = Math.max(0, val - prevCum);
        prevCum = val;
        return delta;
      });
    }
    return orderedCategories.map((cat) => {
      const val = lookup.get(seriesCellKey(cat, seriesName)) ?? 0;
      return Number.isFinite(val) && val > 0 ? val : 0;
    });
  };

  const markers: MedianMarker[] = [];
  if (axis === 'x') {
    // Cap simultaneous vertical lines by observation count. Use a spare slot
    // for the remainder after every eligible named series has a marker.
    const candidates = seriesNames.map((name, index) => {
      const weights = computeSeriesWeights(name);
      return { name, index, weights, total: weights.reduce((sum, n) => sum + n, 0) };
    }).filter(item => item.total > 0 && exactMedianBySeries.get(item.name) !== null);
    candidates.sort((a, b) =>
      namedSeriesFirst(a.name, b.name) || b.total - a.total
    );
    const activity = isActivityMetric(config.metric);
    for (const { name, index, weights } of candidates) {
      const exact = exactMedianBySeries.get(name);
      const median = activity ? computeActivityDateMedian(orderedCategories, config.xDim, exact)
        : computeAreaMedian(orderedCategories, weights, config.xDim, exact, config.sortOrder);
      if (median) markers.push({ axis, name, index, value: median.xCoord, label: `Median: ${median.label}` });
      if (!activity && markers.length === MAX_MULTI_SERIES_MEDIANS) break;
    }
  } else if (axis === 'y' && metric.kind === 'measurement') {
    seriesNames.forEach((name, index) => {
      const value = exactMedianBySeries.get(name);
      if (value != null) {
        const reading = formatMeasurementMedian(value, unit);
        const label = `${metric.medianLabel}: ${reading}`;
        const shortLabel = unit === 'ISO' ? undefined : `Photo median: ${reading}`;
        markers.push({ axis, name, index, value, label, shortLabel });
      }
    });
    // Prefer a named series when the first visible cell is the remainder.
    markers.sort((a, b) => namedSeriesFirst(a.name, b.name));
  }
  markers.forEach((marker, i) => {
    series.push(medianSeries(marker, seriesNames.length > 1, i, orderedCategories.length, theme, tc, seriesColor(marker.name)));
  });
  const medianXAxis: XAXisComponentOption | null = axis === 'x' && markers.length
    ? {
        type: 'value', min: -0.5, max: orderedCategories.length - 0.5,
        show: false, axisPointer: { show: false },
      }
    : null;

  const hourly = isLine && config.xDim === 'hour';
  const ratingAxis = !isHorizontal && config.xDim === 'rating';
  const rankedPlaces = isHorizontal && (config.xDim === 'country' || config.xDim === 'city');
  const exifHistogram = config.chartType === 'bar' && orderedCategories.length >= 4 && [
    'focal_length_bucket', 'focal_length_35mm_bucket', 'aperture_bucket',
    'aperture_35mm_bucket', 'shutter_bucket', 'iso_bucket',
  ].some(dimension => dimension === config.xDim);
  const hasRotatedX = exifHistogram || (!isHorizontal && !hourly && orderedCategories.length > 12);
  const categoryAxis: XAXisComponentOption | YAXisComponentOption = {
    type: 'category',
    data: orderedCategories,
    axisLabel: {
      color: tc.text,
      fontSize: ratingAxis || (isHorizontal && orderedCategories.length > 20) ? 11 : 12,
      rotate: exifHistogram ? 45 : hasRotatedX ? 32 : 0,
      width: 130,
      overflow: 'truncate',
      ...(isHorizontal && { formatter: categoryLabelFormatter(orderedCategories, 130) }),
      ...(rankedPlaces || exifHistogram ? { interval: 0, hideOverlap: true } : {}),
      ...(hourly && { hideOverlap: true }),
      // There are at most six distinct ratings. The auto interval uses the
      // width of “Unrated” for every step and can drop short star labels.
      ...(ratingAxis && { interval: 0, formatter: (value: string) => value.replace(STAR_RATING_RE, '$1★') }),
      showMinLabel: true,
      showMaxLabel: true,
    },
    axisLine: { lineStyle: { color: tc.axisLine } },
    axisTick: {
      // Hour medians interpolate between clock readings. ECharts otherwise
      // draws the 16:00 tick at the boundary halfway from 15:00 to 16:00.
      ...(hourly ? { alignWithLabel: true, interval: 0 } : {}),
      lineStyle: { color: tc.axisLine },
    },
  };

  const integerTicks = !isStacked100 && (unit === 'entries' || (unit === 'days' && !exportDelay));
  const evenlySpacedCountTicks = integerTicks && isHorizontal && config.xDim === 'color_label';
  let durationAxis;
  if (editTime && !isStacked100) {
    let maximum = 0;
    for (const value of (isStacked ? colSums : lookup).values()) maximum = Math.max(maximum, value);
    for (const marker of markers) if (marker.axis === 'y') maximum = Math.max(maximum, marker.value);
    durationAxis = editTimeAxis(maximum);
  }
  const valueAxis: XAXisComponentOption | YAXisComponentOption = {
    type: 'value',
    max: isStacked100 ? 100 : undefined,
    ...(durationAxis && { min: durationAxis.min, max: durationAxis.max, interval: durationAxis.interval }),
    minInterval: integerTicks ? 1 : undefined,
    splitNumber: evenlySpacedCountTicks ? 3 : undefined,
    axisLabel: {
      color: tc.text,
      formatter: durationAxis?.formatter ?? (unit === 'MB'
        ? value => formatStorageTick(Number(value)) : ySuffix ? `{value}${ySuffix}` : undefined),
      ...(isHorizontal && durationAxis && { showMinLabel: true, showMaxLabel: true }),
      hideOverlap: isHorizontal && !evenlySpacedCountTicks &&
        (isStacked100 || isCountMetric(config.metric) || kind === 'rate' || unit === 'MB' || editTime),
    },
    splitLine: { lineStyle: { color: tc.splitLine } },
  };

  const legendLayout =
    seriesNames.length > 1 ? computeLegendLayout(seriesNames, containerWidth) : null;
  const gridBottom = (legendLayout
    ? legendLayout.rows === 2
      ? hasRotatedX
        ? 96
        : 70
      : hasRotatedX
        ? 74
        : 46
    : hasRotatedX
      ? 64
      : 34) + (exifHistogram ? 24 : 0);

  const tooltipLabel = config.metric === 'pick_rate' ? 'Pick rate'
    : kind === 'filtered_count' ? metric.plural
    : kind === 'per_day' ? 'Daily average'
    : config.metric === 'flag_coverage' ? 'Flag coverage'
    : config.metric === 'pick_share_of_flags' ? 'Picks among flags'
    : config.metric === 'rated_3_plus_rate' ? '3★+ rate'
    : exportDelay ? 'Median delay'
    : showIsoRange ? 'Median ISO'
    : editTime ? metric.compactLabel ?? metric.label : undefined;
  const tooltipBaseOpts: StackedTooltipOptions = {
    tc,
    formatValue: formatAmount,
    ySuffix: memberships && !isStacked100 ? ` ${memberships}` : ySuffix,
    singleSeriesLabel: seriesNames.length === 1 && seriesNames[0] === 'Total' ? tooltipLabel : undefined,
    inlineDetails: inlinePickDetails,
    percentStack: isStacked100 ? {
      values: countShares ? rowCountLookup : lookup,
      totals: colSums,
      amountUnit: countShares ? undefined : unit,
    } : rateStack ? {
      values: qualifyingCounts,
      totals: colSums,
      populationUnit: countUnit(config, config.media ?? 'photos'),
    } : undefined,
    seriesOrder: seriesNames.length > 1 ? new Map(seriesNames.map((name, index) => [name, index])) : undefined,
  };
  const useCustomTooltip = isStacked || details.size > 0 || seriesNames.length > 1 || Boolean(tooltipBaseOpts.singleSeriesLabel);
  const mayScrollTooltip = seriesNames.length > TOOLTIP_VISIBLE_ROWS || (kind !== 'count' && details.size > 0);
  const palette = isStacked ? STACK_PALETTES[theme] : tc.palette;

  const option: EChartsOption = {
    color: seriesNames.length > tc.palette.length ? palette : tc.palette,
    tooltip: {
      trigger: 'axis',
      valueFormatter: formatTooltipValue
        ? value => typeof value === 'number' ? formatTooltipValue(value) : '—'
        : undefined,
      axisPointer: {
        type: isLine ? 'line' : 'shadow',
        lineStyle: { color: tc.axisPointerLine },
        shadowStyle: { color: tc.axisPointerShadow },
      },
      backgroundColor: tc.tooltipBg,
      borderColor: tc.tooltipBorder,
      textStyle: { color: tc.text },
      confine: useCustomTooltip || markers.length ? true : undefined,
      className: 'chart-axis-tooltip',
      enterable: mayScrollTooltip,
      transitionDuration: mayScrollTooltip ? 0 : undefined,
      position: mayScrollTooltip || medianXAxis ? axisTooltipPosition(mayScrollTooltip, !!medianXAxis) : undefined,
      extraCssText: useCustomTooltip
        ? `${tc.tooltipShadow} max-height: min(360px, 90%); overflow-y: auto; overscroll-behavior: contain;`
          + (mayScrollTooltip ? ' display: flex; flex-direction: column; max-width: 100%; white-space: normal; overflow-wrap: anywhere;' : '')
        : tc.tooltipShadow,
      formatter: undefined,
    },
    legend:
      seriesNames.length > 1 ? buildLegendOption(seriesNames, tc, containerWidth) : undefined,
    grid: {
      left: isHorizontal && config.xDim === 'file_extension'
        ? computeHeatmapLeftLayout(orderedCategories, containerWidth).left
        : isHorizontal ? 140 : 52,
      right: scrollBars ? 40 : isHorizontal && (unit === 'MB' || editTime) ? 32 : 18,
      top: showFlagCoverage ? 45 : markers.length ? 30 : 18,
      bottom: gridBottom,
    },
    ...(scrollBars && {
      dataZoom: [{
        type: 'slider', orient: 'vertical', yAxisIndex: 0, width: 12, right: 4, top: 18, bottom: gridBottom,
        startValue: orderedCategories.length - VISIBLE_HORIZONTAL_CATEGORIES, endValue: orderedCategories.length - 1,
        rangeMode: ['value', 'value'], zoomLock: true, brushSelect: false, filterMode: 'none',
        showDetail: false, showDataShadow: false, fillerColor: tc.axisPointerLine,
      }],
    }),
    xAxis: isHorizontal
      ? (valueAxis as XAXisComponentOption)
      : medianXAxis
        ? [categoryAxis as XAXisComponentOption, medianXAxis]
        : (categoryAxis as XAXisComponentOption),
    yAxis: isHorizontal
      ? (categoryAxis as YAXisComponentOption)
      : (valueAxis as YAXisComponentOption),
    series,
  };
  axisSeries.set(option, {
    names: seriesNames, palette, dimension: config.breakdownDim, remainderName,
    markers, categoryCount: orderedCategories.length, theme,
  });
  if (seriesNames.length > 1) {
    (option.tooltip as { formatter?: (params: unknown) => string }).formatter =
      attachActiveAxisTooltip(option, tooltipBaseOpts, isStacked, details, kind === 'count');
  } else if (useCustomTooltip) {
    (option.tooltip as { formatter?: (params: unknown) => string }).formatter =
      createAxisTooltipFormatter(tooltipBaseOpts, isStacked, details, kind === 'count');
  }
  return option;
}

const HEATMAP_AXIS_ORDER: Partial<Record<DimensionKey, readonly string[]>> = {
  month: MONTH_ORDER,
  focal_length_35mm_bucket: FOCAL_LENGTH_BUCKET_LIMITS.map(([label]) => label),
  aperture_bucket: APERTURE_BUCKET_LIMITS.map(([label]) => label),
};

export function heatmapDisplayAxes(config: ExplorerChartConfig, grid: HeatmapGrid): Pick<HeatmapGrid, 'xs' | 'ys'> {
  const includeEmptyBuckets = (dimension: DimensionKey, labels: string[], order?: SortOrder, limit?: number) => {
    if (limit !== undefined || (order !== undefined && !order.startsWith('dim_'))) return labels;
    const buckets = HEATMAP_AXIS_ORDER[dimension];
    if (!buckets) return labels;
    const ordered = order === 'dim_desc' ? [...buckets].reverse() : buckets;
    return [...new Set([...ordered, ...labels])];
  };
  return {
    xs: includeEmptyBuckets(config.xDim, grid.xs, config.heatmapXOrder, config.heatmapXLimit),
    ys: includeEmptyBuckets(config.yDim, grid.ys, config.heatmapYOrder, config.heatmapYLimit),
  };
}

/** Keep empty buckets visible and retain any additional labels in the data. */
export function heatmapAxisLabels(
  dimension: DimensionKey | undefined,
  observed: string[]
): string[] {
  const ordered = dimension ? HEATMAP_AXIS_ORDER[dimension] : undefined;
  const labels = Array.from(new Set([...(ordered ?? []), ...observed]));
  // SQL rows arrive in X then Y order. The oldest capture can appear for
  // the first time in a much later edit, so sort the two axes independently.
  if (dimension === 'year' || dimension === 'capture_year' || dimension === 'year_month' ||
      dimension === 'capture_date' || dimension === 'last_export_date' || dimension === 'last_export_month' || dimension === 'hour') {
    const rank = naturalSeriesRank(dimension)!;
    labels.sort((a, b) => rank(a) - rank(b));
  }
  return labels;
}

export function buildHeatmapEChartOption(
  cells: HeatmapCell[],
  theme: 'dark' | 'light',
  xOrder?: string[],
  yOrder?: string[],
  containerWidth?: number,
  colorScale: ColorScaleMode = 'adaptive',
  metric: SeriesConfig['metric'] = 'count',
  config: SeriesConfig = { chartType: 'heatmap', metric }
): EChartsOption {
  const tc = getThemeColors(theme);
  const suffix = (value: number) => metric === 'distinct_days'
    ? (value === 1 ? ' day' : ' days') : metricSuffix(metric);
  const formatValue = isEditTimeMetric(metric) ? formatEditTimeValue
    : METRIC_DEFINITIONS[metric].unit === 'MB' ? formatStorageMb
    : (value: number, maximumFractionDigits = 3) => value.toLocaleString(undefined, { maximumFractionDigits }) + suffix(value);
  const xs = xOrder ?? heatmapAxisLabels(config.xDim, cells.map(cell => cell.x_val));
  const ys = yOrder ?? heatmapAxisLabels(config.yDim, cells.map(cell => cell.y_val));
  const xIdx = new Map(xs.map((v, i) => [v, i]));
  const yIdx = new Map(ys.map((v, i) => [v, i]));
  const { left, maxLabelWidth } = computeHeatmapLeftLayout(ys, containerWidth);
  const nominalColumns = config.xDim && hasAlphabeticOrder(config.xDim);
  const columns = layoutHeatmapColumns(xs, left, nominalColumns ? containerWidth : undefined);

  // dataIndex follows the plotted points, skipping nulls and cells
  // excluded by the explicit axes. Keep the source cell with its point.
  const plotted: HeatmapCell[] = [];
  const data: [number, number, number, number][] = [];
  for (const c of cells) {
    const xi = xIdx.get(c.x_val);
    const yi = yIdx.get(c.y_val);
    if (xi === undefined || yi === undefined || c.metric_val === null) continue;
    plotted.push(c);
    data.push([xi, yi, c.metric_val, 0]);
  }
  const { maxVal, scale, unscale } = buildHeatmapScale(data.map(point => point[2]), colorScale);
  for (const point of data) point[3] = scale(point[2]);

  const option: EChartsOption = {
    tooltip: {
      position: 'top',
      ...chartTooltipStyle(tc),
      formatter: (params: unknown) => {
        const { value: [x, y, raw], dataIndex } = params as { value: number[]; dataIndex: number };
        const cell = plotted[dataIndex];
        const detail = cell ? populationDetail(config, cell, config.media) : '';
        if (isActivityMetric(metric) && config.xDim && config.yDim) {
          const xLabel = dimensionLabel(config.xDim, metric);
          const yLabel = dimensionLabel(config.yDim, metric);
          return `${xLabel} · ${escapeHtml(xs[x])}<br>${yLabel} · ${escapeHtml(ys[y])}<br>` +
            `${METRIC_DEFINITIONS[metric].label} · <b>${raw.toLocaleString()}</b>`;
        }
        const label = `${escapeHtml(xs[x])} × ${escapeHtml(ys[y])}`;
        const value = escapeHtml(detail && metric === 'count' ? detail : formatValue(raw));
        return `${label}: <b>${value}</b>${metric === 'count' ? '' : populationNote(detail)}`;
      },
    },
    grid: { left, right: HEATMAP_RIGHT, top: 14, bottom: columns.bottom },
    xAxis: {
      type: 'category',
      data: xs,
      axisLabel: { color: tc.text, ...columns.axisLabel },
      axisLine: { lineStyle: { color: tc.axisLine } },
      axisTick: { lineStyle: { color: tc.axisLine } },
      splitArea: { show: true, areaStyle: { color: [tc.heatmapSplitArea] } },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'category',
      data: ys,
      ...(config.heatmapYOrder || config.heatmapYLimit ? { inverse: true } : {}),
      axisLabel: {
        color: tc.text, width: maxLabelWidth, overflow: 'truncate', formatter: categoryLabelFormatter(ys, maxLabelWidth),
      },
      axisLine: { lineStyle: { color: tc.axisLine } },
      axisTick: { lineStyle: { color: tc.axisLine } },
      splitArea: { show: false },
      splitLine: { show: false },
    },
    visualMap: {
      // ECharts 6 increased the default inset from 5 to 15, pushing the
      // gradient into the tick labels with an unchanged bottom offset.
      padding: 5,
      dimension: 3,
      min: 0,
      max: 1,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 4,
      text: [formatValue(maxVal), formatValue(0)],
      formatter: (val: unknown) => formatValue(unscale(Number(val ?? 0)), 2),
      inRange: { color: tc.heatmapRange },
      textStyle: { color: tc.text },
    },
    series: [
      {
        type: 'heatmap',
        data,
        itemStyle: {
          borderColor: tc.heatmapBorder,
          borderWidth: 1,
          borderRadius: 2,
        },
        emphasis: {
          itemStyle: {
            shadowBlur: 8,
            shadowColor: tc.heatmapEmphasisShadow,
          },
        },
      },
    ],
  };
  if (nominalColumns) nominalHeatmaps.set(option, xs);
  return option;
}
