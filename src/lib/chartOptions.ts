import {
  echarts,
  type EChartsOption,
  type SeriesOption,
  type XAXisComponentOption,
  type YAXisComponentOption,
} from './echartsCore';
import type { ExplorerRow, HeatmapCell } from './duckdbEngine';
import { loadWorldGeoJson } from './geoLookup';
import type { ColorScaleMode, DimensionKey, ExplorerChartConfig } from '../types/photo';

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

export const CHART_PALETTE = CHART_PALETTE_DARK;

const HEATMAP_ADAPTIVE_MEDIAN_TARGET = 0.3;
const HEATMAP_ADAPTIVE_GAMMA_MIN = 0.45;
const HEATMAP_ADAPTIVE_GAMMA_MAX = 1.0;

/**
 * Picks a distribution-adaptive power exponent gamma in [0.45, 1.0] from
 * positive 2D heatmap or world choropleth values so skewed data keeps peaks
 * vivid while even distributions remain linear.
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

/**
 * Scales a 2D heatmap or world choropleth value into [0, 1] using an
 * adaptive power curve.
 */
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
 * and tooltips across 2D heatmaps and world choropleths.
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
  heatmapRange: string[];
  heatmapSplitArea: string;
  heatmapBorder: string;
  heatmapEmphasisShadow: string;
  mapArea: string;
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
}

let worldMapRegistered = false;
let worldMapPromise: Promise<void> | null = null;

export function isWorldMapRegistered(): boolean {
  return worldMapRegistered;
}

export async function ensureWorldMapRegistered(): Promise<void> {
  if (worldMapRegistered) return;
  if (!worldMapPromise) {
    worldMapPromise = loadWorldGeoJson()
      .then((geo) => {
        echarts.registerMap('world', geo as unknown as Parameters<typeof echarts.registerMap>[1]);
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
        heatmapRange: ['#1b2636', '#1c4252', '#216e70', '#c49a2a', '#f0701e', '#f43f3f'],
        heatmapSplitArea: 'rgba(148, 163, 184, 0.04)',
        heatmapBorder: '#151922',
        heatmapEmphasisShadow: 'rgba(0, 0, 0, 0.5)',
        mapArea: '#1e2433',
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
        heatmapRange: ['#edf2f6', '#c4dcdf', '#c4d8ad', '#f0c465', '#e6732e', '#bd2a3e'],
        heatmapSplitArea: 'rgba(15, 23, 42, 0.025)',
        heatmapBorder: '#ffffff',
        heatmapEmphasisShadow: 'rgba(15, 23, 42, 0.22)',
        mapArea: '#e8edf3',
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

  const twoRow = splitIntoTwoBalancedRows(names, itemWidths, maxRowWidth, itemGap);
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

function createLegendRowOption(
  data: string[],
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
  selected?: Record<string, boolean>
): NonNullable<EChartsOption['legend']> {
  const safePage = Math.max(0, Math.min(pageIndex, layout.pages.length - 1));
  const pageRows = layout.pages[safePage] ?? [[]];
  if (layout.rows === 1) {
    return createLegendRowOption(pageRows[0] ?? [], 0, tc, itemGap, selected);
  }
  if (pageRows.length === 1) {
    return createLegendRowOption(pageRows[0], 24, tc, itemGap, selected);
  }
  return [
    createLegendRowOption(pageRows[0], 24, tc, itemGap, selected),
    createLegendRowOption(pageRows[1], 0, tc, itemGap, selected),
  ];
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
  return seriesArr
    .map((s) => String((s as { name?: unknown })?.name ?? ''))
    .filter(Boolean);
}

/**
 * Resolves a chart option's responsive legend (1-row, balanced 2-row, or unified
 * 2-row paged) along with the clamped page index and total page count.
 */
export function resolveResponsiveLegend(
  option: EChartsOption,
  containerWidth: number,
  page = 0,
  selected?: Record<string, boolean>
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
  const first = seriesArr[0] as { type?: unknown; data?: unknown };
  const isPie = first?.type === 'pie';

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

  if (isPie) {
    const nextFirst = {
      ...first,
      center: layout.rows === 2 ? ['50%', '41%'] : ['50%', '46%'],
      radius: layout.rows === 2 ? ['38%', '64%'] : ['42%', '72%'],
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

  return {
    option: next,
    page: safePage,
    totalPages: layout.pages.length,
  };
}

/**
 * Adapts an existing EChartsOption's legend (`plain` 1/2 rows vs. unified 2-row
 * paged) and bottom spacing/pie center when the host container resizes.
 */
export function applyResponsiveLegend(
  option: EChartsOption,
  containerWidth: number,
  page = 0,
  selected?: Record<string, boolean>
): EChartsOption {
  return resolveResponsiveLegend(option, containerWidth, page, selected).option;
}

const HEATMAP_LEFT_OVERHEAD = 16;
const HEATMAP_MIN_LEFT = 28;
const HEATMAP_MAX_LEFT = 140;
const HEATMAP_NARROW_MIN_CAP = 72;

/**
 * Computes the left grid margin and maximum Y-axis label width for a 2D
 * heatmap based on measured label lengths and optional container width.
 */
export function computeHeatmapLeftLayout(
  yLabels: readonly string[],
  containerWidth?: number
): { left: number; maxLabelWidth: number } {
  const maxLeft =
    containerWidth && containerWidth > 0
      ? Math.min(
          HEATMAP_MAX_LEFT,
          Math.max(HEATMAP_NARROW_MIN_CAP, Math.floor(containerWidth * 0.3))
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
  if (
    currentGrid.left === left &&
    currentAxisLabel?.width === maxLabelWidth &&
    currentAxisLabel?.overflow === 'truncate'
  ) {
    return option;
  }

  return {
    ...option,
    grid: {
      ...option.grid,
      left,
    },
    yAxis: {
      ...option.yAxis,
      axisLabel: {
        ...(currentAxisLabel ?? {}),
        width: maxLabelWidth,
        overflow: 'truncate',
      },
    } as EChartsOption['yAxis'],
  };
}

const DIMENSION_COUNT_NOUNS: Record<DimensionKey, [string, string]> = {
  year: ['year', 'years'],
  year_month: ['month', 'months'],
  month: ['month', 'months'],
  day_of_week: ['day of week', 'days of week'],
  hour: ['hour', 'hours'],
  camera: ['camera', 'cameras'],
  camera_brand: ['camera brand', 'camera brands'],
  sensor_format: ['sensor format', 'sensor formats'],
  camera_type: ['camera type', 'camera types'],
  camera_mount: ['lens mount', 'lens mounts'],
  crop_factor: ['crop factor', 'crop factors'],
  lens: ['lens', 'lenses'],
  lens_brand: ['lens brand', 'lens brands'],
  focal_length_35mm_bucket: ['focal length (35mm) bucket', 'focal length (35mm) buckets'],
  focal_length_bucket: ['focal length bucket', 'focal length buckets'],
  aperture_bucket: ['aperture bucket', 'aperture buckets'],
  aperture_35mm_bucket: ['aperture (35mm) bucket', 'aperture (35mm) buckets'],
  shutter_bucket: ['shutter speed bucket', 'shutter speed buckets'],
  iso_bucket: ['ISO bucket', 'ISO buckets'],
  country: ['country', 'countries'],
  state: ['state / region', 'states / regions'],
  city: ['city', 'cities'],
  gps_status: ['GPS status', 'GPS statuses'],
  location_source: ['location source', 'location sources'],
  shoot_name: ['shoot / trip folder', 'shoot / trip folders'],
  root_folder: ['root folder', 'root folders'],
  file_format: ['file format', 'file formats'],
  rating: ['star rating', 'star ratings'],
  pick_label: ['pick flag', 'pick flags'],
  color_label: ['color label', 'color labels'],
  orientation: ['orientation', 'orientations'],
  edit_status: ['edit status', 'edit statuses'],
  edit_state: ['develop state', 'develop states'],
  merge_type: ['photo merge', 'photo merges'],
  retouch_type: ['retouch tool', 'retouch tools'],
  enhance_type: ['AI enhance mode', 'AI enhance modes'],
  white_balance: ['white balance mode', 'white balance modes'],
  process_version: ['process version', 'process versions'],
  crop_status: ['crop status', 'crop statuses'],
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
  config: Pick<ExplorerChartConfig, 'chartType' | 'xDim' | 'yDim' | 'breakdownDim'>,
  rows: ExplorerRow[],
  heatCells?: HeatmapCell[]
): string {
  if (config.chartType === 'heatmap') {
    const source = heatCells && heatCells.length > 0 ? heatCells : rows;
    const xCount = new Set(source.map((c) => c.x_val)).size;
    const yCount = new Set(
      source.map((c) => ('y_val' in c ? c.y_val : c.series_val))
    ).size;
    const cellCount = source.length;
    return `${formatDimensionCount(config.xDim, xCount)} × ${formatDimensionCount(config.yDim, yCount)} (${cellCount.toLocaleString()} ${cellCount === 1 ? 'cell' : 'cells'})`;
  }

  const xCount = new Set(rows.map((r) => r.x_val)).size;
  const seriesCount = new Set(rows.map((r) => r.series_val)).size;
  const isStacked =
    config.chartType === 'stacked_bar' ||
    config.chartType === 'stacked_bar_100' ||
    config.chartType === 'stacked_hbar' ||
    config.chartType === 'stacked_hbar_100';

  if (config.breakdownDim !== 'none') {
    if (isStacked) {
      return `${formatDimensionCount(config.xDim, xCount)}, stacked with ${formatDimensionCount(config.breakdownDim, seriesCount)}`;
    }
    if (
      config.chartType === 'bar' ||
      config.chartType === 'hbar' ||
      config.chartType === 'line' ||
      config.chartType === 'area'
    ) {
      return `${formatDimensionCount(config.xDim, xCount)}, broken down by ${formatDimensionCount(config.breakdownDim, seriesCount)}`;
    }
  }

  return formatDimensionCount(config.xDim, xCount);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTooltipNumber(val: number): string {
  return Number.isInteger(val)
    ? val.toLocaleString()
    : val.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export interface StackedTooltipOptions {
  tc: ChartThemeColors;
  ySuffix?: string;
  isStacked100?: boolean;
  rawLookup?: Map<string, number>;
  colSums?: Map<string, number>;
  rawSuffix?: string;
}

/**
 * Creates a stacked bar tooltip formatter that omits zero-valued series,
 * sorts non-zero items descending, and displays a bar Total footer row.
 */
export function createStackedTooltipFormatter(
  opts: StackedTooltipOptions
): (params: unknown) => string {
  const ySuffix = opts.ySuffix ?? '';
  const rawSuffix = opts.rawSuffix ?? '';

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
          : Number(rawPVal);

      if (opts.isStacked100 && opts.rawLookup) {
        const rawVal = opts.rawLookup.get(`${rawCategory}:::${seriesName}`) ?? 0;
        if (!Number.isFinite(rawVal) || rawVal === 0) continue;
        entries.push({
          marker: typeof p.marker === 'string' ? p.marker : '',
          seriesName,
          val: Number.isFinite(numVal) ? numVal : 0,
          rawVal,
        });
      } else {
        if (!Number.isFinite(numVal) || numVal === 0) continue;
        entries.push({
          marker: typeof p.marker === 'string' ? p.marker : '',
          seriesName,
          val: numVal,
          rawVal: numVal,
        });
      }
    }

    entries.sort((a, b) =>
      opts.isStacked100 && opts.rawLookup ? b.rawVal - a.rawVal : b.val - a.val
    );

    let valSum = 0;
    let rawSum = 0;
    const rowsHtml = entries
      .map((entry) => {
        valSum += entry.val;
        rawSum += entry.rawVal;
        const formattedVal =
          opts.isStacked100 && opts.rawLookup
            ? `${formatTooltipNumber(entry.val)}% (${formatTooltipNumber(entry.rawVal)}${rawSuffix})`
            : `${formatTooltipNumber(entry.val)}${ySuffix}`;
        return (
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;line-height:1.5">' +
          `<span>${entry.marker}${escapeHtml(entry.seriesName)}</span>` +
          `<span style="font-variant-numeric:tabular-nums;font-weight:500">${formattedVal}</span>` +
          '</div>'
        );
      })
      .join('');

    let totalStr: string;
    if (opts.isStacked100 && opts.rawLookup) {
      const fullColSum = opts.colSums?.get(rawCategory) ?? 0;
      if (rawSum === 0) {
        totalStr = `0% (0${rawSuffix})`;
      } else if (fullColSum > 0 && Math.abs(rawSum - fullColSum) < 1e-6) {
        totalStr = `100% (${formatTooltipNumber(rawSum)}${rawSuffix})`;
      } else {
        totalStr = `${formatTooltipNumber(Math.round(valSum * 10) / 10)}% (${formatTooltipNumber(rawSum)}${rawSuffix})`;
      }
    } else {
      totalStr = `${formatTooltipNumber(Math.round(valSum * 100) / 100)}${ySuffix}`;
    }

    return (
      `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(axisLabel)}</div>` +
      rowsHtml +
      `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;border-top:1px solid ${opts.tc.tooltipBorder};margin-top:6px;padding-top:6px;font-weight:700">` +
      '<span>Total</span>' +
      `<span style="font-variant-numeric:tabular-nums">${totalStr}</span>` +
      '</div>'
    );
  };
}

export function buildSeriesOption(
  config: Pick<ExplorerChartConfig, 'chartType' | 'metric' | 'colorScale'>,
  rows: ExplorerRow[],
  theme: 'dark' | 'light',
  containerWidth = 640
): EChartsOption {
  const tc = getThemeColors(theme);
  const categories = Array.from(new Set(rows.map((r) => r.x_val)));
  const seriesNames = Array.from(new Set(rows.map((r) => r.series_val)));

  const lookup = new Map<string, number>();
  for (const r of rows) {
    lookup.set(`${r.x_val}:::${r.series_val}`, r.metric_val);
  }

  const isStacked100 =
    config.chartType === 'stacked_bar_100' || config.chartType === 'stacked_hbar_100';
  const isPct = config.metric === 'pct' || isStacked100;
  const ySuffix = isPct || config.metric === 'keeper_rate' ? '%' : '';

  if (config.chartType === 'pie') {
    const totals = categories.map((cat) => {
      let sum = 0;
      for (const s of seriesNames) sum += lookup.get(`${cat}:::${s}`) ?? 0;
      return { name: cat, value: sum };
    });
    const legendLayout = computeLegendLayout(categories, containerWidth);
    return {
      color: tc.palette,
      tooltip: {
        trigger: 'item',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        extraCssText: tc.tooltipShadow,
        formatter: `{b}: {c}${ySuffix} ({d}%)`,
      },
      legend: buildLegendOption(categories, tc, containerWidth),
      series: [
        {
          type: 'pie',
          radius: legendLayout.rows === 2 ? ['38%', '64%'] : ['42%', '72%'],
          center: legendLayout.rows === 2 ? ['50%', '41%'] : ['50%', '46%'],
          itemStyle: { borderRadius: 4, borderColor: tc.surface, borderWidth: 2 },
          label: { color: tc.text, formatter: '{b}: {d}%' },
          labelLine: { lineStyle: { color: tc.muted } },
          data: totals,
        },
      ],
    };
  }

  if (config.chartType === 'treemap') {
    const totals = categories.map((cat) => {
      let sum = 0;
      for (const s of seriesNames) sum += lookup.get(`${cat}:::${s}`) ?? 0;
      return { name: cat, value: sum };
    });
    return {
      color: tc.palette,
      tooltip: {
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
            formatter: '{b}\n{c}',
            color: tc.treemapLabel,
            textShadowColor: tc.treemapLabelShadow,
            textShadowBlur: 3,
          },
          data: totals,
        },
      ],
    };
  }

  if (config.chartType === 'world_map') {
    const rawEntries = categories.map((cat) => {
      let sum = 0;
      for (const s of seriesNames) sum += lookup.get(`${cat}:::${s}`) ?? 0;
      return { name: cat, rawValue: sum };
    });
    const maxVal = Math.max(1, ...rawEntries.map((d) => d.rawValue));
    const gamma =
      config.colorScale === 'linear'
        ? 1
        : computeAdaptiveHeatmapGamma(rawEntries.map((d) => d.rawValue));
    const mapData = rawEntries.map((d) => ({
      name: d.name,
      value: scaleAdaptiveHeatmapValue(d.rawValue, maxVal, gamma),
      rawValue: d.rawValue,
    }));
    return {
      tooltip: {
        trigger: 'item',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        extraCssText: tc.tooltipShadow,
        formatter: (params: unknown) => {
          const p = params as {
            name?: string;
            data?: { rawValue?: number };
            value?: unknown;
          };
          const label = p.name || 'Unknown';
          const raw =
            typeof p.data?.rawValue === 'number'
              ? p.data.rawValue
              : Number.isFinite(Number(p.value))
                ? Math.round(unscaleAdaptiveHeatmapValue(Number(p.value), maxVal, gamma))
                : null;
          if (raw === null || Number.isNaN(raw)) {
            return `${label}: No data`;
          }
          return `${label}: <b>${raw.toLocaleString()}${ySuffix}</b>`;
        },
      },
      visualMap: {
        min: 0,
        max: 1,
        precision: 4,
        left: 12,
        bottom: 12,
        text: ['High', 'Low'],
        calculable: true,
        formatter: (val: unknown) =>
          `${Math.round(unscaleAdaptiveHeatmapValue(Number(val ?? 0), maxVal, gamma)).toLocaleString()}${ySuffix}`,
        inRange: { color: tc.mapVisualRange },
        outOfRange: { color: [tc.mapArea] },
        textStyle: { color: tc.text },
      },
      series: [
        {
          type: 'map',
          map: 'world',
          roam: true,
          emphasis: {
            label: {
              show: true,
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
          data: mapData,
        },
      ],
    };
  }

  const isHorizontal =
    config.chartType === 'hbar' ||
    config.chartType === 'stacked_hbar' ||
    config.chartType === 'stacked_hbar_100';
  const isStacked =
    config.chartType === 'stacked_bar' ||
    config.chartType === 'stacked_bar_100' ||
    config.chartType === 'stacked_hbar' ||
    config.chartType === 'stacked_hbar_100';
  const isLine = config.chartType === 'line' || config.chartType === 'area';

  // For 100% stacked bar, normalize each category column to sum to 100
  const colSums = new Map<string, number>();
  if (isStacked100) {
    for (const cat of categories) {
      let sum = 0;
      for (const s of seriesNames) sum += lookup.get(`${cat}:::${s}`) ?? 0;
      colSums.set(cat, sum);
    }
  }

  const orderedCategories = isHorizontal ? [...categories].reverse() : categories;

  const series: SeriesOption[] = seriesNames.map((name) => ({
    name,
    type: isLine ? 'line' : 'bar',
    stack: isStacked ? 'total' : undefined,
    smooth: isLine ? 0.25 : undefined,
    areaStyle: config.chartType === 'area' ? { opacity: tc.areaOpacity } : undefined,
    emphasis: { focus: 'series' },
    data: orderedCategories.map((cat) => {
      const raw = lookup.get(`${cat}:::${name}`) ?? 0;
      if (isStacked100) {
        const tot = colSums.get(cat) ?? 0;
        return tot > 0 ? Math.round((raw / tot) * 1000) / 10 : 0;
      }
      return raw;
    }),
  }));

  const categoryAxis: XAXisComponentOption | YAXisComponentOption = {
    type: 'category',
    data: orderedCategories,
    axisLabel: {
      color: tc.text,
      fontSize: isHorizontal && orderedCategories.length > 20 ? 11 : 12,
      rotate: !isHorizontal && orderedCategories.length > 12 ? 32 : 0,
      width: 130,
      overflow: 'truncate',
    },
    axisLine: { lineStyle: { color: tc.axisLine } },
    axisTick: { lineStyle: { color: tc.axisLine } },
  };

  const valueAxis: XAXisComponentOption | YAXisComponentOption = {
    type: 'value',
    max: isStacked100 ? 100 : undefined,
    axisLabel: {
      color: tc.text,
      formatter: ySuffix ? `{value}${ySuffix}` : undefined,
    },
    splitLine: { lineStyle: { color: tc.splitLine } },
  };

  const hasRotatedX = !isHorizontal && orderedCategories.length > 12;
  const legendLayout =
    seriesNames.length > 1 ? computeLegendLayout(seriesNames, containerWidth) : null;
  const gridBottom = legendLayout
    ? legendLayout.rows === 2
      ? hasRotatedX
        ? 96
        : 70
      : hasRotatedX
        ? 74
        : 46
    : hasRotatedX
      ? 64
      : 34;

  const rawSuffix = config.metric === 'pct' || config.metric === 'keeper_rate' ? '%' : '';

  return {
    color: tc.palette,
    tooltip: {
      trigger: 'axis',
      axisPointer: {
        type: isLine ? 'line' : 'shadow',
        lineStyle: { color: tc.axisPointerLine },
        shadowStyle: { color: tc.axisPointerShadow },
      },
      backgroundColor: tc.tooltipBg,
      borderColor: tc.tooltipBorder,
      textStyle: { color: tc.text },
      confine: isStacked ? true : undefined,
      extraCssText: isStacked
        ? `${tc.tooltipShadow} max-height: 360px; overflow-y: auto;`
        : tc.tooltipShadow,
      formatter: isStacked
        ? createStackedTooltipFormatter({
            tc,
            ySuffix,
            isStacked100,
            rawLookup: isStacked100 ? lookup : undefined,
            colSums: isStacked100 ? colSums : undefined,
            rawSuffix,
          })
        : undefined,
    },
    legend:
      seriesNames.length > 1 ? buildLegendOption(seriesNames, tc, containerWidth) : undefined,
    grid: {
      left: isHorizontal ? 140 : 52,
      right: 18,
      top: 18,
      bottom: gridBottom,
    },
    xAxis: isHorizontal
      ? (valueAxis as XAXisComponentOption)
      : (categoryAxis as XAXisComponentOption),
    yAxis: isHorizontal
      ? (categoryAxis as YAXisComponentOption)
      : (valueAxis as YAXisComponentOption),
    series,
  };
}

export function buildHeatmapEChartOption(
  cells: HeatmapCell[],
  theme: 'dark' | 'light',
  xOrder?: string[],
  yOrder?: string[],
  containerWidth?: number,
  colorScale: ColorScaleMode = 'adaptive'
): EChartsOption {
  const tc = getThemeColors(theme);
  const xs = xOrder ?? Array.from(new Set(cells.map((c) => c.x_val)));
  const ys = yOrder ?? Array.from(new Set(cells.map((c) => c.y_val)));
  const xIdx = new Map(xs.map((v, i) => [v, i]));
  const yIdx = new Map(ys.map((v, i) => [v, i]));
  const { left, maxLabelWidth } = computeHeatmapLeftLayout(ys, containerWidth);

  const plotted: [number, number, number][] = [];
  let maxVal = 1;
  for (const c of cells) {
    const xi = xIdx.get(c.x_val);
    const yi = yIdx.get(c.y_val);
    if (xi === undefined || yi === undefined) continue;
    plotted.push([xi, yi, c.metric_val]);
    if (c.metric_val > maxVal) maxVal = c.metric_val;
  }
  const gamma =
    colorScale === 'linear'
      ? 1
      : computeAdaptiveHeatmapGamma(plotted.map((p) => p[2]));
  const data: [number, number, number, number][] = plotted.map(([xi, yi, rawVal]) => [
    xi,
    yi,
    rawVal,
    scaleAdaptiveHeatmapValue(rawVal, maxVal, gamma),
  ]);

  return {
    tooltip: {
      position: 'top',
      backgroundColor: tc.tooltipBg,
      borderColor: tc.tooltipBorder,
      textStyle: { color: tc.text },
      extraCssText: tc.tooltipShadow,
      formatter: (params: unknown) => {
        const p = params as { value: [number, number, number, number?] };
        return `${xs[p.value[0]]} × ${ys[p.value[1]]}: <b>${p.value[2].toLocaleString()}</b>`;
      },
    },
    grid: { left, right: 20, top: 14, bottom: 56 },
    xAxis: {
      type: 'category',
      data: xs,
      axisLabel: { color: tc.text, rotate: xs.length > 12 ? 30 : 0 },
      axisLine: { lineStyle: { color: tc.axisLine } },
      axisTick: { lineStyle: { color: tc.axisLine } },
      splitArea: { show: true, areaStyle: { color: [tc.heatmapSplitArea] } },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'category',
      data: ys,
      axisLabel: { color: tc.text, width: maxLabelWidth, overflow: 'truncate' },
      axisLine: { lineStyle: { color: tc.axisLine } },
      axisTick: { lineStyle: { color: tc.axisLine } },
      splitArea: { show: false },
      splitLine: { show: false },
    },
    visualMap: {
      dimension: 3,
      min: 0,
      max: 1,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 4,
      text: [maxVal.toLocaleString(), '0'],
      formatter: (val: unknown) =>
        Math.round(unscaleAdaptiveHeatmapValue(Number(val ?? 0), maxVal, gamma)).toLocaleString(),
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
}
