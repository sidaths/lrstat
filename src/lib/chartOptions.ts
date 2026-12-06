import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import type { ExplorerRow, HeatmapCell } from './duckdbEngine';
import { getWorldGeoJson } from './geoLookup';
import type { ExplorerChartConfig } from '../types/photo';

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

const HEATMAP_LOG_EXPONENT = 1.25;

/**
 * Applies a gentle logarithmic curve (ln(1 + v)^1.25) so heavily skewed
 * counts (e.g., a photographer's home country) do not compress all other
 * destinations or cells into the bottom of the color ramp.
 */
export function scaleHeatmapValue(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.log1p(value) ** HEATMAP_LOG_EXPONENT;
}

export function unscaleHeatmapValue(scaled: number): number {
  if (!Number.isFinite(scaled) || scaled <= 0) return 0;
  return Math.expm1(scaled ** (1 / HEATMAP_LOG_EXPONENT));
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
  heatmapSplitArea: [string, string];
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

export function ensureWorldMapRegistered(): void {
  if (worldMapRegistered) return;
  const geo = getWorldGeoJson();
  echarts.registerMap('world', geo as unknown as Parameters<typeof echarts.registerMap>[1]);
  worldMapRegistered = true;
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
        heatmapRange: ['#1e3a5f', '#0e7490', '#14b8a6', '#eab308', '#f97316', '#ef4444'],
        heatmapSplitArea: ['rgba(148, 163, 184, 0.03)', 'rgba(148, 163, 184, 0.07)'],
        heatmapBorder: '#151922',
        heatmapEmphasisShadow: 'rgba(0, 0, 0, 0.5)',
        mapArea: '#1e2433',
        mapBorder: '#343f5a',
        mapVisualRange: ['#234c7e', '#0891b2', '#10b981', '#eab308', '#f97316', '#ef4444'],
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
        heatmapRange: ['#e0f2fe', '#7dd3c8', '#a3d977', '#f6c453', '#e57a3c', '#b8324a'],
        heatmapSplitArea: ['rgba(15, 23, 42, 0.015)', 'rgba(15, 23, 42, 0.04)'],
        heatmapBorder: '#ffffff',
        heatmapEmphasisShadow: 'rgba(15, 23, 42, 0.22)',
        mapArea: '#e8edf3',
        mapBorder: '#a3b1c2',
        mapVisualRange: ['#cfe8fc', '#6dc7be', '#9fd474', '#f4bc46', '#df6f33', '#ad2844'],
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

export function buildSeriesOption(
  config: Pick<ExplorerChartConfig, 'chartType' | 'metric'>,
  rows: ExplorerRow[],
  theme: 'dark' | 'light'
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
      legend: {
        type: 'scroll',
        bottom: 0,
        textStyle: { color: tc.text },
        pageIconColor: tc.text,
        pageIconInactiveColor: tc.muted,
        pageTextStyle: { color: tc.text },
      },
      series: [
        {
          type: 'pie',
          radius: ['42%', '72%'],
          center: ['50%', '46%'],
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
    ensureWorldMapRegistered();
    const mapData = categories.map((cat) => {
      let sum = 0;
      for (const s of seriesNames) sum += lookup.get(`${cat}:::${s}`) ?? 0;
      return { name: cat, value: scaleHeatmapValue(sum), rawValue: sum };
    });
    const maxVal = Math.max(1, ...mapData.map((d) => d.rawValue));
    const maxScaled = scaleHeatmapValue(maxVal);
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
                ? Math.round(unscaleHeatmapValue(Number(p.value)))
                : null;
          if (raw === null || Number.isNaN(raw)) {
            return `${label}: No data`;
          }
          return `${label}: <b>${raw.toLocaleString()}${ySuffix}</b>`;
        },
      },
      visualMap: {
        min: 0,
        max: maxScaled,
        left: 12,
        bottom: 12,
        text: ['High', 'Low'],
        calculable: true,
        formatter: (val: unknown) =>
          `${Math.round(unscaleHeatmapValue(Number(val ?? 0))).toLocaleString()}${ySuffix}`,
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

  const series: echarts.SeriesOption[] = seriesNames.map((name) => ({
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

  const categoryAxis: echarts.XAXisComponentOption | echarts.YAXisComponentOption = {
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

  const valueAxis: echarts.XAXisComponentOption | echarts.YAXisComponentOption = {
    type: 'value',
    max: isStacked100 ? 100 : undefined,
    axisLabel: {
      color: tc.text,
      formatter: ySuffix ? `{value}${ySuffix}` : undefined,
    },
    splitLine: { lineStyle: { color: tc.splitLine } },
  };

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
      extraCssText: tc.tooltipShadow,
    },
    legend:
      seriesNames.length > 1
        ? {
            type: 'scroll',
            bottom: 0,
            textStyle: { color: tc.text },
            pageIconColor: tc.text,
            pageIconInactiveColor: tc.muted,
            pageTextStyle: { color: tc.text },
          }
        : undefined,
    grid: {
      left: isHorizontal ? 140 : 52,
      right: 18,
      top: 18,
      bottom: seriesNames.length > 1 ? 46 : !isHorizontal && orderedCategories.length > 12 ? 64 : 34,
    },
    xAxis: isHorizontal
      ? (valueAxis as echarts.XAXisComponentOption)
      : (categoryAxis as echarts.XAXisComponentOption),
    yAxis: isHorizontal
      ? (categoryAxis as echarts.YAXisComponentOption)
      : (valueAxis as echarts.YAXisComponentOption),
    series,
  };
}

export function buildHeatmapEChartOption(
  cells: HeatmapCell[],
  theme: 'dark' | 'light',
  xOrder?: string[],
  yOrder?: string[]
): EChartsOption {
  const tc = getThemeColors(theme);
  const xs = xOrder ?? Array.from(new Set(cells.map((c) => c.x_val)));
  const ys = yOrder ?? Array.from(new Set(cells.map((c) => c.y_val)));
  const xIdx = new Map(xs.map((v, i) => [v, i]));
  const yIdx = new Map(ys.map((v, i) => [v, i]));

  const data: [number, number, number, number][] = [];
  let maxVal = 1;
  for (const c of cells) {
    const xi = xIdx.get(c.x_val);
    const yi = yIdx.get(c.y_val);
    if (xi === undefined || yi === undefined) continue;
    data.push([xi, yi, c.metric_val, scaleHeatmapValue(c.metric_val)]);
    if (c.metric_val > maxVal) maxVal = c.metric_val;
  }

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
    grid: { left: 95, right: 20, top: 14, bottom: 56 },
    xAxis: {
      type: 'category',
      data: xs,
      axisLabel: { color: tc.text, rotate: xs.length > 12 ? 30 : 0 },
      axisLine: { lineStyle: { color: tc.axisLine } },
      axisTick: { lineStyle: { color: tc.axisLine } },
      splitArea: { show: true, areaStyle: { color: tc.heatmapSplitArea } },
    },
    yAxis: {
      type: 'category',
      data: ys,
      axisLabel: { color: tc.text },
      axisLine: { lineStyle: { color: tc.axisLine } },
      axisTick: { lineStyle: { color: tc.axisLine } },
      splitArea: { show: true, areaStyle: { color: tc.heatmapSplitArea } },
    },
    visualMap: {
      dimension: 3,
      min: 0,
      max: scaleHeatmapValue(maxVal),
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 4,
      text: [maxVal.toLocaleString(), '0'],
      formatter: (val: unknown) =>
        Math.round(unscaleHeatmapValue(Number(val ?? 0))).toLocaleString(),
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
