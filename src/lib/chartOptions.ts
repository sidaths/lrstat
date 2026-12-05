import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import type { ExplorerRow, HeatmapCell } from './duckdbEngine';
import { getWorldGeoJson } from './geoLookup';
import type { ExplorerChartConfig } from '../types/photo';

export const CHART_PALETTE = [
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
  '#64748b',
];

let worldMapRegistered = false;

export function ensureWorldMapRegistered(): void {
  if (worldMapRegistered) return;
  const geo = getWorldGeoJson();
  echarts.registerMap('world', geo as unknown as Parameters<typeof echarts.registerMap>[1]);
  worldMapRegistered = true;
}

export function getThemeColors(theme: 'dark' | 'light') {
  return theme === 'dark'
    ? {
        text: '#cbd5e1',
        muted: '#64748b',
        splitLine: 'rgba(148, 163, 184, 0.12)',
        tooltipBg: '#1b2130',
        tooltipBorder: '#343f5a',
        mapArea: '#1e2433',
        mapBorder: '#343f5a',
      }
    : {
        text: '#334155',
        muted: '#64748b',
        splitLine: 'rgba(15, 23, 42, 0.08)',
        tooltipBg: '#ffffff',
        tooltipBorder: '#cbd5e1',
        mapArea: '#e2e8f0',
        mapBorder: '#94a3b8',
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

  const isPct = config.metric === 'pct' || config.chartType === 'stacked_bar_100';
  const ySuffix = isPct || config.metric === 'keeper_rate' ? '%' : '';

  if (config.chartType === 'pie') {
    const totals = categories.map((cat) => {
      let sum = 0;
      for (const s of seriesNames) sum += lookup.get(`${cat}:::${s}`) ?? 0;
      return { name: cat, value: sum };
    });
    return {
      color: CHART_PALETTE,
      tooltip: {
        trigger: 'item',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        formatter: `{b}: {c}${ySuffix} ({d}%)`,
      },
      legend: {
        type: 'scroll',
        bottom: 0,
        textStyle: { color: tc.text },
      },
      series: [
        {
          type: 'pie',
          radius: ['42%', '72%'],
          center: ['50%', '46%'],
          itemStyle: { borderRadius: 4, borderColor: 'transparent', borderWidth: 2 },
          label: { color: tc.text, formatter: '{b}: {d}%' },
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
      color: CHART_PALETTE,
      tooltip: {
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
      },
      series: [
        {
          type: 'treemap',
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          label: { show: true, formatter: '{b}\n{c}' },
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
      return { name: cat, value: sum };
    });
    const maxVal = Math.max(1, ...mapData.map((d) => d.value));
    return {
      tooltip: {
        trigger: 'item',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
      },
      visualMap: {
        min: 0,
        max: maxVal,
        left: 12,
        bottom: 12,
        text: ['High', 'Low'],
        calculable: true,
        inRange: { color: ['#1e293b', '#0891b2', '#f59e0b'] },
        textStyle: { color: tc.text },
      },
      series: [
        {
          type: 'map',
          map: 'world',
          roam: true,
          emphasis: {
            label: { show: true, color: '#ffffff' },
            itemStyle: { areaColor: '#fbbf24' },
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

  const isHorizontal = config.chartType === 'hbar';
  const isStacked =
    config.chartType === 'stacked_bar' || config.chartType === 'stacked_bar_100';
  const isLine = config.chartType === 'line' || config.chartType === 'area';

  // For 100% stacked bar, normalize each category column to sum to 100
  const colSums = new Map<string, number>();
  if (config.chartType === 'stacked_bar_100') {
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
    areaStyle: config.chartType === 'area' ? { opacity: 0.22 } : undefined,
    emphasis: { focus: 'series' },
    data: orderedCategories.map((cat) => {
      const raw = lookup.get(`${cat}:::${name}`) ?? 0;
      if (config.chartType === 'stacked_bar_100') {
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
      rotate: !isHorizontal && orderedCategories.length > 12 ? 32 : 0,
      width: 130,
      overflow: 'truncate',
    },
    axisLine: { lineStyle: { color: tc.splitLine } },
  };

  const valueAxis: echarts.XAXisComponentOption | echarts.YAXisComponentOption = {
    type: 'value',
    max: config.chartType === 'stacked_bar_100' ? 100 : undefined,
    axisLabel: {
      color: tc.text,
      formatter: ySuffix ? `{value}${ySuffix}` : undefined,
    },
    splitLine: { lineStyle: { color: tc.splitLine } },
  };

  return {
    color: CHART_PALETTE,
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: isLine ? 'line' : 'shadow' },
      backgroundColor: tc.tooltipBg,
      borderColor: tc.tooltipBorder,
      textStyle: { color: tc.text },
    },
    legend:
      seriesNames.length > 1
        ? {
            type: 'scroll',
            bottom: 0,
            textStyle: { color: tc.text },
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

  const data: [number, number, number][] = [];
  let maxVal = 1;
  for (const c of cells) {
    const xi = xIdx.get(c.x_val);
    const yi = yIdx.get(c.y_val);
    if (xi === undefined || yi === undefined) continue;
    data.push([xi, yi, c.metric_val]);
    if (c.metric_val > maxVal) maxVal = c.metric_val;
  }

  return {
    tooltip: {
      position: 'top',
      backgroundColor: tc.tooltipBg,
      borderColor: tc.tooltipBorder,
      textStyle: { color: tc.text },
      formatter: (params: unknown) => {
        const p = params as { value: [number, number, number] };
        return `${xs[p.value[0]]} × ${ys[p.value[1]]}: <b>${p.value[2].toLocaleString()}</b>`;
      },
    },
    grid: { left: 95, right: 20, top: 14, bottom: 56 },
    xAxis: {
      type: 'category',
      data: xs,
      axisLabel: { color: tc.text, rotate: xs.length > 12 ? 30 : 0 },
      splitArea: { show: true },
    },
    yAxis: {
      type: 'category',
      data: ys,
      axisLabel: { color: tc.text },
      splitArea: { show: true },
    },
    visualMap: {
      min: 0,
      max: maxVal,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 4,
      inRange: { color: ['#1e293b', '#0e7490', '#f59e0b'] },
      textStyle: { color: tc.text },
    },
    series: [
      {
        type: 'heatmap',
        data,
        emphasis: { itemStyle: { shadowBlur: 8, shadowColor: 'rgba(0,0,0,0.5)' } },
      },
    ],
  };
}
