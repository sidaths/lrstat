import { describe, expect, it } from 'vitest';
import {
  buildHeatmapEChartOption,
  buildSeriesOption,
  CHART_PALETTE_DARK,
  CHART_PALETTE_LIGHT,
  getThemeColors,
  scaleHeatmapValue,
  unscaleHeatmapValue,
} from '../chartOptions';
import type { ExplorerRow, HeatmapCell } from '../duckdbEngine';

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = srgbToLinear(parseInt(clean.slice(0, 2), 16));
  const g = srgbToLinear(parseInt(clean.slice(2, 4), 16));
  const b = srgbToLinear(parseInt(clean.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('chartOptions theming', () => {
  it('returns distinct theme color tokens for dark and light modes', () => {
    const dark = getThemeColors('dark');
    const light = getThemeColors('light');

    expect(dark.palette).toEqual(CHART_PALETTE_DARK);
    expect(light.palette).toEqual(CHART_PALETTE_LIGHT);
    expect(light.palette).not.toEqual(dark.palette);

    const darkSet = new Set(CHART_PALETTE_DARK.map((c) => c.toLowerCase()));
    for (const color of CHART_PALETTE_LIGHT) {
      expect(darkSet.has(color.toLowerCase())).toBe(false);
      const whiteContrast = contrastRatio(color, '#ffffff');
      expect(whiteContrast).toBeGreaterThanOrEqual(2.2);
      expect(whiteContrast).toBeLessThanOrEqual(4.0);
      expect(contrastRatio(color, light.treemapLabel)).toBeGreaterThanOrEqual(4.5);
    }

    const darkRampSet = new Set(
      [...dark.heatmapRange, ...dark.mapVisualRange, '#f59e0b', '#fbbf24', '#1e293b'].map((c) =>
        c.toLowerCase()
      )
    );
    for (const color of [...light.heatmapRange, ...light.mapVisualRange]) {
      expect(darkRampSet.has(color.toLowerCase())).toBe(false);
    }

    expect(light.surface).not.toBe(dark.surface);
    expect(light.tooltipBg).not.toBe(dark.tooltipBg);
    expect(light.heatmapRange).toHaveLength(6);
    expect(dark.heatmapRange).toHaveLength(6);
    expect(light.mapVisualRange).toHaveLength(6);
    expect(dark.mapVisualRange).toHaveLength(6);
    expect(light.heatmapRange).not.toEqual(dark.heatmapRange);
    expect(light.mapVisualRange).not.toEqual(dark.mapVisualRange);
    expect(light.mapEmphasisArea).not.toBe(dark.mapEmphasisArea);
    expect(light.gpsPoint).not.toBe(dark.gpsPoint);
  });

  it('builds light-mode heatmap options without dark-mode slate fills', () => {
    const cells: HeatmapCell[] = [
      { x_val: '2024', y_val: 'Jan', metric_val: 12 },
      { x_val: '2024', y_val: 'Feb', metric_val: 45 },
    ];
    const lightColors = getThemeColors('light');
    const opt = buildHeatmapEChartOption(cells, 'light') as Record<string, unknown>;

    const visualMap = opt.visualMap as { inRange: { color: string[] }; textStyle: { color: string } };
    expect(visualMap.inRange.color).toEqual(lightColors.heatmapRange);
    expect(visualMap.inRange.color).not.toContain('#1e293b');
    expect(visualMap.textStyle.color).toBe(lightColors.text);

    const xAxis = opt.xAxis as {
      axisLine: { lineStyle: { color: string } };
      splitArea: { areaStyle: { color: [string, string] } };
    };
    expect(xAxis.axisLine.lineStyle.color).toBe(lightColors.axisLine);
    expect(xAxis.splitArea.areaStyle.color).toEqual(lightColors.heatmapSplitArea);

    const series = opt.series as Array<{
      itemStyle: { borderColor: string };
      emphasis: { itemStyle: { shadowColor: string } };
    }>;
    expect(series[0].itemStyle.borderColor).toBe(lightColors.heatmapBorder);
    expect(series[0].emphasis.itemStyle.shadowColor).toBe(lightColors.heatmapEmphasisShadow);
  });

  it('adapts world_map, bar, pie, and treemap options for light and dark themes', () => {
    const rows: ExplorerRow[] = [
      { x_val: 'Japan', series_val: 'A7R V', metric_val: 120, row_count: 120 },
      { x_val: 'Italy', series_val: 'Z8', metric_val: 80, row_count: 80 },
    ];

    const light = getThemeColors('light');
    const dark = getThemeColors('dark');

    const mapOpt = buildSeriesOption({ chartType: 'world_map', metric: 'count' }, rows, 'light') as {
      visualMap: { inRange: { color: string[] }; outOfRange: { color: string[] } };
      series: Array<{
        itemStyle: { areaColor: string; borderColor: string };
        emphasis: { label: { color: string }; itemStyle: { areaColor: string } };
      }>;
    };
    expect(mapOpt.visualMap.inRange.color).toEqual(light.mapVisualRange);
    expect(mapOpt.visualMap.inRange.color).not.toContain('#1e293b');
    expect(mapOpt.visualMap.outOfRange.color).toEqual([light.mapArea]);
    expect(mapOpt.series[0].itemStyle.areaColor).toBe(light.mapArea);
    expect(mapOpt.series[0].emphasis.itemStyle.areaColor).toBe(light.mapEmphasisArea);
    expect(mapOpt.series[0].emphasis.label.color).toBe(light.mapEmphasisLabel);

    const barLight = buildSeriesOption({ chartType: 'bar', metric: 'count' }, rows, 'light') as {
      color: string[];
      legend: { pageIconColor: string; pageIconInactiveColor: string; pageTextStyle: { color: string } };
    };
    const barDark = buildSeriesOption({ chartType: 'bar', metric: 'count' }, rows, 'dark') as {
      color: string[];
    };
    expect(barLight.color).toEqual(light.palette);
    expect(barDark.color).toEqual(dark.palette);
    expect(barLight.legend.pageIconColor).toBe(light.text);
    expect(barLight.legend.pageIconInactiveColor).toBe(light.muted);
    expect(barLight.legend.pageTextStyle.color).toBe(light.text);

    const pieLight = buildSeriesOption({ chartType: 'pie', metric: 'count' }, rows, 'light') as {
      color: string[];
      series: Array<{ itemStyle: { borderColor: string } }>;
    };
    expect(pieLight.color).toEqual(CHART_PALETTE_LIGHT);
    expect(pieLight.series[0].itemStyle.borderColor).toBe(light.surface);

    const treeLight = buildSeriesOption({ chartType: 'treemap', metric: 'count' }, rows, 'light') as {
      color: string[];
      series: Array<{
        itemStyle: { borderColor: string };
        label: { color: string; textShadowColor: string };
      }>;
    };
    expect(treeLight.color).toEqual(CHART_PALETTE_LIGHT);
    expect(treeLight.series[0].itemStyle.borderColor).toBe(light.surface);
    expect(treeLight.series[0].label.color).toBe(light.treemapLabel);
    expect(treeLight.series[0].label.textShadowColor).toBe(light.treemapLabelShadow);
  });

  it('uses gentle log scaling for skewed world maps and heatmaps while showing raw tooltips', () => {
    expect(scaleHeatmapValue(0)).toBe(0);
    expect(scaleHeatmapValue(-10)).toBe(0);
    expect(unscaleHeatmapValue(0)).toBe(0);

    const low = scaleHeatmapValue(10);
    const mid = scaleHeatmapValue(1000);
    const high = scaleHeatmapValue(100000);
    expect(low).toBeGreaterThan(0);
    expect(mid).toBeGreaterThan(low);
    expect(high).toBeGreaterThan(mid);
    // Mid-skewed 1,000 vs 100,000 occupies ~53% of the color ramp instead of 1%
    expect(mid / high).toBeGreaterThan(0.45);
    expect(mid / high).toBeLessThan(0.65);
    expect(Math.round(unscaleHeatmapValue(mid))).toBe(1000);
    expect(Math.round(unscaleHeatmapValue(high))).toBe(100000);

    const skewedRows: ExplorerRow[] = [
      { x_val: 'United Kingdom', series_val: 'Total', metric_val: 100000, row_count: 100000 },
      { x_val: 'Japan', series_val: 'Total', metric_val: 1000, row_count: 1000 },
    ];
    const mapOpt = buildSeriesOption(
      { chartType: 'world_map', metric: 'count' },
      skewedRows,
      'dark'
    ) as {
      tooltip: { formatter: (params: unknown) => string };
      visualMap: { max: number };
      series: Array<{ data: Array<{ name: string; value: number; rawValue: number }> }>;
    };
    expect(mapOpt.visualMap.max).toBeCloseTo(high, 6);
    expect(mapOpt.series[0].data[1].rawValue).toBe(1000);
    expect(mapOpt.series[0].data[1].value).toBeCloseTo(mid, 6);
    expect(mapOpt.tooltip.formatter({ name: 'United Kingdom', data: { rawValue: 100000 } })).toContain(
      '100,000'
    );
    expect(mapOpt.tooltip.formatter({ name: 'Antarctica', value: Number.NaN })).toBe(
      'Antarctica: No data'
    );

    const cells: HeatmapCell[] = [
      { x_val: '2024', y_val: 'Jan', metric_val: 10 },
      { x_val: '2024', y_val: 'Feb', metric_val: 5000 },
    ];
    const hmOpt = buildHeatmapEChartOption(cells, 'dark') as {
      visualMap: { dimension: number; max: number };
      series: Array<{ data: Array<[number, number, number, number]> }>;
    };
    expect(hmOpt.visualMap.dimension).toBe(3);
    expect(hmOpt.visualMap.max).toBeCloseTo(scaleHeatmapValue(5000), 6);
    expect(hmOpt.series[0].data[0][2]).toBe(10);
    expect(hmOpt.series[0].data[0][3]).toBeCloseTo(scaleHeatmapValue(10), 6);
  });

  it('builds horizontal stacked and horizontal 100% stacked bar charts', () => {
    const rows: ExplorerRow[] = [
      { x_val: 'Japan', series_val: 'Sony A7 IV', metric_val: 60, row_count: 60 },
      { x_val: 'Japan', series_val: 'Fujifilm X-T5', metric_val: 40, row_count: 40 },
      { x_val: 'France', series_val: 'Sony A7 IV', metric_val: 30, row_count: 30 },
      { x_val: 'France', series_val: 'Fujifilm X-T5', metric_val: 70, row_count: 70 },
    ];

    const hStacked = buildSeriesOption(
      { chartType: 'stacked_hbar', metric: 'count' },
      rows,
      'dark'
    ) as {
      xAxis: { type: string; max?: number; axisLabel: { formatter?: string } };
      yAxis: { type: string; data: string[] };
      series: Array<{ type: string; stack?: string; data: number[] }>;
    };
    expect(hStacked.xAxis.type).toBe('value');
    expect(hStacked.xAxis.max).toBeUndefined();
    expect(hStacked.yAxis.type).toBe('category');
    expect(hStacked.yAxis.data).toEqual(['France', 'Japan']);
    expect(hStacked.series).toHaveLength(2);
    expect(hStacked.series.every((s) => s.type === 'bar' && s.stack === 'total')).toBe(true);
    expect(hStacked.series[0].data).toEqual([30, 60]);
    expect(hStacked.series[1].data).toEqual([70, 40]);

    const hStacked100 = buildSeriesOption(
      { chartType: 'stacked_hbar_100', metric: 'count' },
      rows,
      'light'
    ) as {
      xAxis: { type: string; max?: number; axisLabel: { formatter?: string } };
      yAxis: { type: string; data: string[] };
      series: Array<{ type: string; stack?: string; data: number[] }>;
    };
    expect(hStacked100.xAxis.type).toBe('value');
    expect(hStacked100.xAxis.max).toBe(100);
    expect(hStacked100.xAxis.axisLabel.formatter).toBe('{value}%');
    expect(hStacked100.yAxis.type).toBe('category');
    expect(hStacked100.yAxis.data).toEqual(['France', 'Japan']);
    expect(hStacked100.series.every((s) => s.type === 'bar' && s.stack === 'total')).toBe(true);
    expect(hStacked100.series[0].data).toEqual([30, 60]);
    expect(hStacked100.series[1].data).toEqual([70, 40]);
  });
});
