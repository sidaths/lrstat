import {
  buildLegendOption,
  computeLegendLayout,
  createStackedTooltipFormatter,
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

  const legendNames = TIMELINE_SERIES.map((s) => s.name);
  const legendLayout = computeLegendLayout(legendNames);
  const hasRotatedYears = years.length > 14;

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
      confine: !isLine ? true : undefined,
      extraCssText: !isLine
        ? `${tc.tooltipShadow} max-height: 360px; overflow-y: auto;`
        : tc.tooltipShadow,
      formatter: !isLine ? createStackedTooltipFormatter({ tc }) : undefined,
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
    series: TIMELINE_SERIES.map((s) => ({
      name: s.name,
      type: isLine ? 'line' : 'bar',
      stack: isLine ? undefined : 'total',
      symbolSize: isLine ? 4 : undefined,
      smooth: isLine ? 0.25 : undefined,
      triggerLineEvent: isLine ? true : undefined,
      emphasis: { focus: 'series' },
      data: timeline.map((r) => r[s.key]),
    })),
  };
}
