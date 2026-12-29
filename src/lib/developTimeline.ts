import {
  attachActiveAxisTooltip,
  buildLegendOption,
  computeLegendLayout,
  getThemeColors,
} from './chartOptions';
import type { DevelopTimelineRow } from './duckdbEngine';
import type { EChartsOption } from './echartsCore';

export type TimelineMode = 'line' | 'stacked_bar';

const TIMELINE_SERIES: Array<{
  name: string;
  key: keyof Omit<DevelopTimelineRow, 'year'>;
}> = [
  { name: 'AI Masks', key: 'aiMasks' },
  { name: 'Generative Remove', key: 'generativeRemove' },
  { name: 'HDR Edit Mode', key: 'hdrEdit' },
  { name: 'HDR Merge', key: 'hdrMerge' },
  { name: 'Panorama', key: 'pano' },
  { name: 'AI Denoise', key: 'aiDenoise' },
  { name: 'Cropped', key: 'cropped' },
];

export function buildDevelopTimelineOption(
  timeline: readonly DevelopTimelineRow[],
  timelineMode: TimelineMode,
  theme: 'dark' | 'light'
): EChartsOption {
  const tc = getThemeColors(theme);
  const years = timeline.map((r) => String(r.year));
  const isLine = timelineMode === 'line';

  const totals = new Map<string, number>();
  for (const s of TIMELINE_SERIES) {
    let sum = 0;
    for (const r of timeline) {
      const v = r[s.key];
      if (Number.isFinite(v) && v > 0) sum += v;
    }
    totals.set(s.name, sum);
  }
  const origIndex = new Map(TIMELINE_SERIES.map((s, i) => [s.name, i]));
  const orderedSeries = [...TIMELINE_SERIES].sort(
    (a, b) =>
      (totals.get(b.name) ?? 0) - (totals.get(a.name) ?? 0) ||
      origIndex.get(a.name)! - origIndex.get(b.name)!
  );

  const legendNames = orderedSeries.map((s) => s.name);
  const legendLayout = computeLegendLayout(legendNames);
  const hasRotatedYears = years.length > 14;

  const option: EChartsOption = {
    color: orderedSeries.map(s => tc.palette[origIndex.get(s.name)!]),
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
      confine: true,
      extraCssText: `${tc.tooltipShadow} max-height: 360px; overflow-y: auto;`,
      formatter: undefined,
    },
    legend: buildLegendOption(legendNames, tc),
    grid: {
      left: 56,
      right: 18,
      top: 18,
      bottom:
        legendLayout.rows === 2
          ? hasRotatedYears
            ? 96
            : 70
          : hasRotatedYears
            ? 74
            : 46,
    },
    xAxis: {
      type: 'category',
      data: years,
      axisLabel: {
        color: tc.text,
        rotate: hasRotatedYears ? 32 : 0,
      },
      axisLine: { lineStyle: { color: tc.axisLine } },
      axisTick: { lineStyle: { color: tc.axisLine } },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: tc.text },
      splitLine: { lineStyle: { color: tc.splitLine } },
    },
    series: orderedSeries.map((s) => ({
      name: s.name,
      type: isLine ? 'line' : 'bar',
      stack: isLine ? undefined : 'total',
      symbolSize: isLine ? 4 : undefined,
      smooth: isLine ? 0.25 : undefined,
      triggerEvent: isLine ? true : undefined,
      emphasis: { focus: 'series', ...(isLine && { lineStyle: { width: 'bolder' as const } }) },
      data: timeline.map((r) => r[s.key]),
    })),
  };
  (option.tooltip as { formatter?: (params: unknown) => string }).formatter =
    attachActiveAxisTooltip(option, { tc }, !isLine);
  return option;
}
