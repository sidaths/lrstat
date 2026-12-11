import { describe, expect, it } from 'vitest';
import {
  applyResponsiveHeatmapGrid,
  applyResponsiveLegend,
  buildHeatmapEChartOption,
  buildSeriesOption,
  CHART_PALETTE_DARK,
  CHART_PALETTE_LIGHT,
  computeAdaptiveHeatmapGamma,
  computeHeatmapLeftLayout,
  computeLegendLayout,
  formatChartDataSummary,
  getThemeColors,
  resolveResponsiveLegend,
  scaleAdaptiveHeatmapValue,
  unscaleAdaptiveHeatmapValue,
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
      splitArea: { show: boolean; areaStyle: { color: string[] } };
      splitLine: { show: boolean };
    };
    expect(xAxis.axisLine.lineStyle.color).toBe(lightColors.axisLine);
    expect(xAxis.splitArea.show).toBe(true);
    expect(xAxis.splitArea.areaStyle.color).toEqual([lightColors.heatmapSplitArea]);
    expect(xAxis.splitLine.show).toBe(false);

    const yAxis = opt.yAxis as {
      splitArea: { show: boolean };
      splitLine: { show: boolean };
    };
    expect(yAxis.splitArea.show).toBe(false);
    expect(yAxis.splitLine.show).toBe(false);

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

  it('uses distribution-adaptive power scaling for skewed world maps and heatmaps while showing raw tooltips', () => {
    const skewedRows: ExplorerRow[] = [
      { x_val: 'United Kingdom', series_val: 'Total', metric_val: 100000, row_count: 100000 },
      { x_val: 'Japan', series_val: 'Total', metric_val: 1000, row_count: 1000 },
      { x_val: 'Italy', series_val: 'Total', metric_val: 400, row_count: 400 },
      { x_val: 'France', series_val: 'Total', metric_val: 100, row_count: 100 },
      { x_val: 'Spain', series_val: 'Total', metric_val: 20, row_count: 20 },
    ];
    const mapGamma = computeAdaptiveHeatmapGamma(skewedRows.map((r) => r.metric_val));
    expect(mapGamma).toBeCloseTo(0.45, 6);

    const mapOpt = buildSeriesOption(
      { chartType: 'world_map', metric: 'count' },
      skewedRows,
      'dark'
    ) as {
      tooltip: { formatter: (params: unknown) => string };
      visualMap: {
        min: number;
        max: number;
        precision: number;
        formatter: (v: unknown) => string;
      };
      series: Array<{ data: Array<{ name: string; value: number; rawValue: number }> }>;
    };
    expect(mapOpt.visualMap.min).toBe(0);
    expect(mapOpt.visualMap.max).toBe(1);
    expect(mapOpt.visualMap.precision).toBe(4);
    expect(mapOpt.visualMap.formatter(1)).toBe('100,000');
    expect(mapOpt.series[0].data[1].rawValue).toBe(1000);
    expect(mapOpt.series[0].data[1].value).toBeCloseTo(
      scaleAdaptiveHeatmapValue(1000, 100000, mapGamma),
      6
    );
    expect(mapOpt.tooltip.formatter({ name: 'United Kingdom', data: { rawValue: 100000 } })).toContain(
      '100,000'
    );
    expect(mapOpt.tooltip.formatter({ name: 'Japan', value: mapOpt.series[0].data[1].value })).toContain(
      '1,000'
    );
    expect(mapOpt.tooltip.formatter({ name: 'Antarctica', value: Number.NaN })).toBe(
      'Antarctica: No data'
    );

    const cells: HeatmapCell[] = [
      { x_val: '2024', y_val: 'Jan', metric_val: 10 },
      { x_val: '2024', y_val: 'Feb', metric_val: 5000 },
    ];
    const hmOpt = buildHeatmapEChartOption(cells, 'dark') as {
      visualMap: { dimension: number; max: number; formatter: (v: unknown) => string };
      series: Array<{ data: Array<[number, number, number, number]> }>;
    };
    expect(hmOpt.visualMap.dimension).toBe(3);
    expect(hmOpt.visualMap.max).toBe(1);
    expect(hmOpt.series[0].data[0][2]).toBe(10);
    expect(hmOpt.series[0].data[0][3]).toBeCloseTo(
      scaleAdaptiveHeatmapValue(10, 5000, 1),
      6
    );
    expect(hmOpt.series[0].data[1][3]).toBeCloseTo(1, 6);
    expect(hmOpt.visualMap.formatter(1)).toBe('5,000');
  });

  it('uses distribution-adaptive power scaling and muted low stops for 2D heatmaps', () => {
    expect(computeAdaptiveHeatmapGamma([200, 300, 400, 500])).toBe(1);
    expect(computeAdaptiveHeatmapGamma([0, 0, 200, 300, 400, 500])).toBe(1);

    const modGamma = computeAdaptiveHeatmapGamma([10, 30, 60, 100, 150, 220, 350, 600, 1000]);
    expect(modGamma).toBeGreaterThan(0.5);
    expect(modGamma).toBeLessThan(0.85);

    const heavyGamma = computeAdaptiveHeatmapGamma([2, 5, 15, 30, 60, 150, 400, 1200, 5000]);
    expect(heavyGamma).toBeCloseTo(0.45, 6);

    const scaledLow = scaleAdaptiveHeatmapValue(60, 5000, heavyGamma);
    expect(scaledLow).toBeLessThan(0.2);
    expect(Math.round(unscaleAdaptiveHeatmapValue(scaledLow, 5000, heavyGamma))).toBe(60);
    expect(Math.round(unscaleAdaptiveHeatmapValue(0.5, 1000, modGamma))).toBeGreaterThan(250);

    const darkColors = getThemeColors('dark');
    expect(relativeLuminance(darkColors.heatmapRange[0])).toBeLessThan(
      relativeLuminance(darkColors.heatmapRange[darkColors.heatmapRange.length - 1])
    );
    expect(relativeLuminance(darkColors.mapVisualRange[0])).toBeLessThan(
      relativeLuminance(darkColors.mapVisualRange[darkColors.mapVisualRange.length - 1])
    );
    expect(darkColors.mapVisualRange[0].toLowerCase()).not.toBe(
      darkColors.mapArea.toLowerCase()
    );

    // Explicit linear colorScale mode disables adaptive power exponent for both heatmaps and choropleths
    const skewedCells: HeatmapCell[] = [
      { x_val: '2024', y_val: 'Jan', metric_val: 10 },
      { x_val: '2024', y_val: 'Feb', metric_val: 100 },
      { x_val: '2024', y_val: 'Mar', metric_val: 10000 },
    ];
    const adaptiveHm = buildHeatmapEChartOption(
      skewedCells,
      'dark',
      undefined,
      undefined,
      undefined,
      'adaptive'
    ) as {
      series: Array<{ data: Array<[number, number, number, number]> }>;
    };
    const linearHm = buildHeatmapEChartOption(
      skewedCells,
      'dark',
      undefined,
      undefined,
      undefined,
      'linear'
    ) as {
      visualMap: { formatter: (v: unknown) => string };
      series: Array<{ data: Array<[number, number, number, number]> }>;
    };
    expect(adaptiveHm.series[0].data[1][3]).toBeGreaterThan(0.1);
    expect(linearHm.series[0].data[1][3]).toBeCloseTo(0.01, 6);
    expect(linearHm.visualMap.formatter(0.5)).toBe('5,000');

    const skewedCountryRows: ExplorerRow[] = [
      { x_val: 'United Kingdom', series_val: 'Total', metric_val: 100000, row_count: 100000 },
      { x_val: 'Japan', series_val: 'Total', metric_val: 1000, row_count: 1000 },
      { x_val: 'Italy', series_val: 'Total', metric_val: 400, row_count: 400 },
    ];
    const linearMap = buildSeriesOption(
      { chartType: 'world_map', metric: 'count', colorScale: 'linear' },
      skewedCountryRows,
      'dark'
    ) as {
      visualMap: { formatter: (v: unknown) => string };
      series: Array<{ data: Array<{ name: string; value: number; rawValue: number }> }>;
    };
    expect(linearMap.series[0].data[1].value).toBeCloseTo(0.01, 6);
    expect(linearMap.visualMap.formatter(0.5)).toBe('50,000');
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

  it('uses 1-row plain, balanced 2-row plain, or unified 2-row paged legends', () => {
    const shortNames = ['Sony A7 IV', 'Canon R5'];
    expect(computeLegendLayout(shortNames, 640)).toEqual({
      mode: 'single',
      rows: 1,
      bottomPadding: 46,
      pages: [[shortNames]],
    });

    const mediumNames = Array.from({ length: 8 }, (_, i) => `Lens Model ${i + 1}`);
    const mediumLayout = computeLegendLayout(mediumNames, 600);
    expect(mediumLayout.mode).toBe('two-row');
    expect(mediumLayout.rows).toBe(2);
    expect(mediumLayout.bottomPadding).toBe(70);
    expect(mediumLayout.pages).toHaveLength(1);
    expect(mediumLayout.pages[0]).toHaveLength(2);
    expect(mediumLayout.pages[0].flat()).toEqual(mediumNames);
    expect(mediumLayout.pages[0][0].length).toBeGreaterThanOrEqual(mediumLayout.pages[0][1].length);

    const manyNames = Array.from({ length: 25 }, (_, i) => `Custom Lens ${i + 1}`);
    const pagedLayout = computeLegendLayout(manyNames, 500);
    expect(pagedLayout.mode).toBe('paged');
    expect(pagedLayout.rows).toBe(2);
    expect(pagedLayout.bottomPadding).toBe(70);
    expect(pagedLayout.pages.length).toBeGreaterThan(1);
    expect(pagedLayout.pages.flat(2)).toEqual(manyNames);
    for (const p of pagedLayout.pages) {
      expect(p.length).toBeGreaterThanOrEqual(1);
      expect(p.length).toBeLessThanOrEqual(2);
    }

    const pieRows: ExplorerRow[] = mediumNames.map((n, i) => ({
      x_val: n,
      series_val: 'Total',
      metric_val: 100 - i * 5,
      row_count: 100 - i * 5,
    }));
    const pie2Rows = buildSeriesOption(
      { chartType: 'pie', metric: 'count' },
      pieRows,
      'dark',
      600
    ) as {
      legend: Array<{ type: string; left: string; bottom: number; data: string[] }>;
      series: Array<{ center: [string, string]; radius: [string, string] }>;
    };
    expect(Array.isArray(pie2Rows.legend)).toBe(true);
    expect(pie2Rows.legend).toHaveLength(2);
    expect(pie2Rows.legend[0]).toMatchObject({ type: 'plain', left: 'center', bottom: 24 });
    expect(pie2Rows.legend[1]).toMatchObject({ type: 'plain', left: 'center', bottom: 0 });
    expect(pie2Rows.series[0].center).toEqual(['50%', '41%']);
    expect(pie2Rows.series[0].radius).toEqual(['38%', '64%']);

    const tenSeriesRows: ExplorerRow[] = Array.from({ length: 10 }, (_, i) => ({
      x_val: '2025',
      series_val: `Series ${String(i + 1).padStart(2, '0')} X`,
      metric_val: 50 + i,
      row_count: 50 + i,
    }));
    const tenNames = tenSeriesRows.map((r) => r.series_val);
    const baseOpt = buildSeriesOption(
      { chartType: 'stacked_bar', metric: 'count' },
      tenSeriesRows,
      'dark',
      400
    );
    const narrowPage0Res = resolveResponsiveLegend(baseOpt, 400, 0);
    expect(narrowPage0Res.page).toBe(0);
    expect(narrowPage0Res.totalPages).toBeGreaterThan(1);
    const narrowPage0 = narrowPage0Res.option as {
      legend: Array<{ type: string; left: string; bottom: number; data: string[] }>;
      grid: { bottom: number };
    };
    expect(narrowPage0.legend).toHaveLength(2);
    expect(narrowPage0.legend[0]).toMatchObject({ type: 'plain', left: 'center', bottom: 24 });
    expect(narrowPage0.legend[1]).toMatchObject({ type: 'plain', left: 'center', bottom: 0 });
    expect(narrowPage0.grid.bottom).toBe(70);

    const hiddenFirst = { [tenNames[0]]: false };
    const narrowPage1Res = resolveResponsiveLegend(baseOpt, 400, 1, hiddenFirst);
    expect(narrowPage1Res.page).toBe(1);
    const narrowPage1Legend = narrowPage1Res.option.legend;
    const page1Rows = Array.isArray(narrowPage1Legend) ? narrowPage1Legend : [narrowPage1Legend];
    const page1Names = page1Rows.flatMap((row) => (row as { data: string[] }).data);
    const page0Count = narrowPage0.legend[0].data.length + narrowPage0.legend[1].data.length;
    expect(page1Names).toEqual(tenNames.slice(page0Count, page0Count + page1Names.length));
    for (const row of page1Rows) {
      expect((row as { selected?: Record<string, boolean> }).selected).toEqual(hiddenFirst);
    }

    const clampedOut = resolveResponsiveLegend(baseOpt, 400, 99);
    expect(clampedOut.page).toBe(narrowPage0Res.totalPages - 1);

    const mediumRes = resolveResponsiveLegend(baseOpt, 900);
    expect(mediumRes.totalPages).toBe(1);
    const medium = applyResponsiveLegend(baseOpt, 900) as {
      legend: Array<{ type: string; left: string; bottom: number }>;
      grid: { bottom: number };
    };
    expect(medium.legend).toHaveLength(2);
    expect(medium.legend[0]).toMatchObject({ type: 'plain', left: 'center', bottom: 24 });
    expect(medium.legend[1]).toMatchObject({ type: 'plain', left: 'center', bottom: 0 });
    expect(medium.grid.bottom).toBe(70);

    const wideRes = resolveResponsiveLegend(baseOpt, 1800);
    expect(wideRes.totalPages).toBe(1);
    const wide = applyResponsiveLegend(baseOpt, 1800) as {
      legend: { type: string; left: string; bottom: number };
      grid: { bottom: number };
    };
    expect(Array.isArray(wide.legend)).toBe(false);
    expect(wide.legend).toMatchObject({ type: 'plain', left: 'center', bottom: 0 });
    expect(wide.grid.bottom).toBe(46);

    const worldOpt = buildSeriesOption(
      { chartType: 'world_map', metric: 'count' },
      [{ x_val: 'Japan', series_val: 'Total', metric_val: 10, row_count: 10 }],
      'dark'
    );
    expect(applyResponsiveLegend(worldOpt, 500)).toBe(worldOpt);
    expect(resolveResponsiveLegend(worldOpt, 500)).toEqual({
      option: worldOpt,
      page: 0,
      totalPages: 1,
    });
  });

  it('formats stacked and unstacked chart data summaries with singular/plural nouns', () => {
    const stackedRows: ExplorerRow[] = [];
    for (const yr of ['2024', '2025']) {
      for (let i = 1; i <= 30; i++) {
        stackedRows.push({
          x_val: yr,
          series_val: `Lens ${i}`,
          metric_val: 5,
          row_count: 5,
        });
      }
    }
    expect(
      formatChartDataSummary(
        { chartType: 'stacked_bar', xDim: 'year', yDim: 'hour', breakdownDim: 'lens' },
        stackedRows
      )
    ).toBe('2 years, stacked with 30 lenses');

    expect(
      formatChartDataSummary(
        { chartType: 'stacked_hbar_100', xDim: 'year', yDim: 'hour', breakdownDim: 'lens' },
        [{ x_val: '2025', series_val: 'FE 35mm', metric_val: 10, row_count: 10 }]
      )
    ).toBe('1 year, stacked with 1 lens');

    expect(
      formatChartDataSummary(
        { chartType: 'bar', xDim: 'year', yDim: 'hour', breakdownDim: 'camera' },
        [
          { x_val: '2024', series_val: 'Sony A7 IV', metric_val: 10, row_count: 10 },
          { x_val: '2024', series_val: 'Leica Q3', metric_val: 5, row_count: 5 },
          { x_val: '2025', series_val: 'Fujifilm X-T5', metric_val: 8, row_count: 8 },
        ]
      )
    ).toBe('2 years, broken down by 3 cameras');

    expect(
      formatChartDataSummary(
        { chartType: 'hbar', xDim: 'camera', yDim: 'hour', breakdownDim: 'none' },
        Array.from({ length: 5 }, (_, i) => ({
          x_val: `Cam ${i + 1}`,
          series_val: 'Total',
          metric_val: 10,
          row_count: 10,
        }))
      )
    ).toBe('5 cameras');

    const cells: HeatmapCell[] = Array.from({ length: 120 }, (_, i) => ({
      x_val: `D${(i % 7) + 1}`,
      y_val: String(i % 24),
      metric_val: i + 1,
    }));
    expect(
      formatChartDataSummary(
        { chartType: 'heatmap', xDim: 'day_of_week', yDim: 'hour', breakdownDim: 'none' },
        [],
        cells
      )
    ).toBe('7 days of week × 24 hours (120 cells)');
  });

  it('omits zero-valued series, escapes HTML, and appends a Total row in stacked tooltips', () => {
    const rows: ExplorerRow[] = [
      { x_val: '2024 & <New>', series_val: 'Lens A & <tag>', metric_val: 60, row_count: 60 },
      { x_val: '2024 & <New>', series_val: 'Zero Lens', metric_val: 0, row_count: 0 },
      { x_val: '2024 & <New>', series_val: 'Lens B', metric_val: 50, row_count: 50 },
    ];

    const stackedOpt = buildSeriesOption(
      { chartType: 'stacked_bar', metric: 'count' },
      rows,
      'dark'
    ) as {
      tooltip: { formatter?: (params: unknown) => string };
    };
    expect(typeof stackedOpt.tooltip.formatter).toBe('function');

    const html = stackedOpt.tooltip.formatter!([
      {
        axisValueLabel: '2024 & <New>',
        axisValue: '2024 & <New>',
        seriesName: 'Zero Lens',
        marker: '<span class="m0"></span>',
        value: 0,
      },
      {
        axisValueLabel: '2024 & <New>',
        axisValue: '2024 & <New>',
        seriesName: 'Lens B',
        marker: '<span class="m1"></span>',
        value: 50,
      },
      {
        axisValueLabel: '2024 & <New>',
        axisValue: '2024 & <New>',
        seriesName: 'Lens A & <tag>',
        marker: '<span class="m2"></span>',
        value: 60,
      },
    ]);
    expect(html).not.toContain('Zero Lens');
    expect(html).toContain('2024 &amp; &lt;New&gt;');
    expect(html).toContain('Lens A &amp; &lt;tag&gt;');
    expect(html).not.toContain('<tag>');
    expect(html).toContain('<span class="m2"></span>');
    expect(html.indexOf('Lens A')).toBeLessThan(html.indexOf('Lens B'));
    expect(html).toContain('<span>Total</span>');
    expect(html).toContain('>110<');

    const hStackedOpt = buildSeriesOption(
      { chartType: 'stacked_hbar', metric: 'count' },
      rows,
      'light'
    ) as { tooltip: { formatter?: (params: unknown) => string } };
    const hHtml = hStackedOpt.tooltip.formatter!([
      {
        axisValueLabel: '2024 & <New>',
        axisValue: '2024 & <New>',
        seriesName: 'Lens B',
        marker: '',
        value: 50,
      },
      {
        axisValueLabel: '2024 & <New>',
        axisValue: '2024 & <New>',
        seriesName: 'Lens A & <tag>',
        marker: '',
        value: 60,
      },
    ]);
    expect(hHtml).toContain('Total');
    expect(hHtml).toContain('>110<');

    const stacked100Rows: ExplorerRow[] = [
      { x_val: '2024', series_val: 'FE 35mm', metric_val: 23, row_count: 23 },
      { x_val: '2024', series_val: 'Other', metric_val: 87, row_count: 87 },
      { x_val: '2024', series_val: 'Unused', metric_val: 0, row_count: 0 },
    ];
    const stacked100Opt = buildSeriesOption(
      { chartType: 'stacked_bar_100', metric: 'count' },
      stacked100Rows,
      'dark'
    ) as { tooltip: { formatter?: (params: unknown) => string } };

    const pctAllHtml = stacked100Opt.tooltip.formatter!([
      { axisValueLabel: '2024', axisValue: '2024', seriesName: 'FE 35mm', marker: '', value: 20.9 },
      { axisValueLabel: '2024', axisValue: '2024', seriesName: 'Other', marker: '', value: 79.1 },
      { axisValueLabel: '2024', axisValue: '2024', seriesName: 'Unused', marker: '', value: 0 },
    ]);
    expect(pctAllHtml).not.toContain('Unused');
    expect(pctAllHtml).toContain('79.1% (87)');
    expect(pctAllHtml).toContain('20.9% (23)');
    expect(pctAllHtml).toContain('100% (110)');

    const pctPartialHtml = stacked100Opt.tooltip.formatter!([
      { axisValueLabel: '2024', axisValue: '2024', seriesName: 'Other', marker: '', value: 79.1 },
    ]);
    expect(pctPartialHtml).toContain('79.1% (87)');

    const barOpt = buildSeriesOption(
      { chartType: 'bar', metric: 'count' },
      rows,
      'dark'
    ) as { tooltip: { formatter?: unknown } };
    expect(barOpt.tooltip.formatter).toBeUndefined();
  });

  it('sizes heatmap left grid margin to Y-axis labels and caps long labels responsively', () => {
    const shortOpt = buildHeatmapEChartOption(
      [
        { x_val: '2024', y_val: 'Jan', metric_val: 10 },
        { x_val: '2024', y_val: 'Feb', metric_val: 20 },
        { x_val: '2024', y_val: 'Dec', metric_val: 30 },
      ],
      'dark'
    ) as {
      grid: { left: number };
      yAxis: { axisLabel: { width: number; overflow: string } };
    };
    expect(shortOpt.grid.left).toBeLessThan(50);
    expect(shortOpt.yAxis.axisLabel.overflow).toBe('truncate');

    const apertureOpt = buildHeatmapEChartOption(
      [
        { x_val: '35mm', y_val: '<=f/1.4', metric_val: 15 },
        { x_val: '35mm', y_val: 'f/2.2–2.8', metric_val: 25 },
      ],
      'dark'
    ) as { grid: { left: number } };
    expect(apertureOpt.grid.left).toBeGreaterThan(shortOpt.grid.left);
    expect(apertureOpt.grid.left).toBeLessThan(95);

    const longOpt = buildHeatmapEChartOption(
      [
        {
          x_val: '2024',
          y_val: 'FE 24-70mm F2.8 GM II Ultra Long Lens Name',
          metric_val: 40,
        },
      ],
      'light',
      undefined,
      undefined,
      900
    ) as {
      grid: { left: number };
      yAxis: { axisLabel: { width: number; overflow: string } };
    };
    expect(longOpt.grid.left).toBe(140);
    expect(longOpt.yAxis.axisLabel).toMatchObject({ width: 124, overflow: 'truncate' });

    const narrowAdapted = applyResponsiveHeatmapGrid(longOpt as never, 320) as {
      grid: { left: number };
      yAxis: { axisLabel: { width: number; overflow: string } };
    };
    expect(narrowAdapted.grid.left).toBe(96);
    expect(narrowAdapted.yAxis.axisLabel).toMatchObject({ width: 80, overflow: 'truncate' });

    const shortAtWide = applyResponsiveHeatmapGrid(shortOpt as never, 900);
    expect(shortAtWide).toBe(shortOpt);

    const layoutNarrow = computeHeatmapLeftLayout(['Jan', 'Feb'], 200);
    expect(layoutNarrow.left).toBeLessThan(50);

    const barOpt = buildSeriesOption(
      { chartType: 'bar', metric: 'count' },
      [{ x_val: '2024', series_val: 'Total', metric_val: 10, row_count: 10 }],
      'dark'
    );
    expect(applyResponsiveHeatmapGrid(barOpt, 320)).toBe(barOpt);
  });
});
