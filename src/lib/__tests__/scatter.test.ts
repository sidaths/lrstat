import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DimensionKey } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { ExplorerRow } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { buildScatterOption, hasScatterPoint, scatterAxisCoverage, scatterAxisCoverageCount, scatterCoverageNote, scatterSummary } from '../scatter';
import { CROP_SCATTER_CONFIG } from '../scatterConfig';
import { DIMENSIONS } from '../explorerOptions';
import { chartIssue } from '../explorerRules';
import { selectChartView } from '../chartViews';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

describe('Explorer scatter', () => {
  it('keeps neighboring storage ticks distinct on a tight scatter domain', () => {
    const config = { ...CROP_SCATTER_CONFIG, metric: 'total_file_size_mb', yMetric: 'median_file_size_mb' } as const;
    const rows = [
      { x_val: 'A', series_val: 'Total', row_count: 4, metric_val: 2_000_000, metric_y_val: 75 },
      { x_val: 'B', series_val: 'Total', row_count: 4, metric_val: 2_000_020, metric_y_val: 5000 },
    ];
    const option = buildScatterOption(config, rows, 'light');
    const x = option.xAxis as { name: string; axisLabel: { formatter: (value: number) => string } };
    const y = option.yAxis as typeof x;
    expect(x.name).toBe('Recorded File Size');
    expect(x.axisLabel.formatter(2_000_000)).toBe('2 TB');
    expect(x.axisLabel.formatter(2_000_005)).toBe(`${(2.000005).toLocaleString(undefined, { maximumFractionDigits: 6 })} TB`);
    expect(y.axisLabel.formatter(5000)).toBe('5 GB');
    expect(option.series).toMatchObject([{ data: [{ value: [2_000_000, 75] }, { value: [2_000_020, 5000] }] }]);
  });

  it('ranks crop groups by cropped count then crop rate, and keeps unmeasured crops', async () => {
    const photos = createPhotoArrowAccumulator();
    const base = createAnalyticsCatalog()[0];
    let id = 0;
    function group(lens: string, total: number, cropRatios: (number | null)[]) {
      for (let i = 0; i < total; i++) {
        photos.append({
          ...base, id: ++id, lens_raw: lens, is_cropped: i < cropRatios.length,
          // An uncropped image with a recorded ratio does not measure a crop.
          crop_ratio: i < cropRatios.length ? cropRatios[i] : 1,
        });
      }
    }
    group('Study lens A', 10, [0.5, 0.9, null, 0.7]);
    group('Study lens B', 12, [null, null, null, null]);
    group('Study lens C', 11, [0.9, null, null, null, null]);
    group('Study lens D', 10, []);
    group('Small group', 9, Array(9).fill(0.8));
    group('Unknown', 10, Array(10).fill(0.8));
    photos.append({ ...base, id: ++id, lens_raw: 'Study lens A', is_cropped: true, crop_ratio: 0.3, is_virtual_copy: true });
    photos.append({ ...base, id: ++id, lens_raw: 'Study lens A', is_cropped: true, crop_ratio: 0.3, is_video: true });

    const { engine, close } = await openAnalyticsCatalog(photos.finish());
    const filters = createDefaultFilters();
    try {
      const plot = CROP_SCATTER_CONFIG;
      const table = selectChartView(plot, 1);
      const rows = await engine.queryExplorer(table, filters);
      expect(rows.map(row => row.x_val)).toEqual(['Study lens C', 'Study lens A', 'Study lens B', 'Study lens D']);
      expect(rows[1]).toMatchObject({
        row_count: 10, metric_val: 40, metric_y_val: 70,
        cropped_count: 4, measured_crops: 3, denominator_count: 10, denominator_y_count: 4, eligible_y_count: 3,
      });
      expect(rows[2]).toMatchObject({ metric_val: 33.3, metric_y_val: null, measured_crops: 0 });
      expect(rows[3]).toMatchObject({ metric_val: 0, metric_y_val: null, cropped_count: 0 });
      expect(scatterCoverageNote(table, rows)).toBe('Frame retention uses measured crops only.');
      expect(scatterAxisCoverage(CROP_SCATTER_CONFIG, rows[2], 'y', 'photos')).toBe('0 of 4 crops measured');
      expect(scatterAxisCoverage(CROP_SCATTER_CONFIG, rows[3], 'y', 'photos')).toBe('');
      expect(rows.filter(hasScatterPoint).map(row => row.x_val)).toEqual(['Study lens C', 'Study lens A']);
      expect(scatterSummary({ ...plot, topN: 4 }, rows, 'photos')).toBe(
        'Top 4 groups by cropped count · At least 10 photos per group · ' +
        'Frame retention uses measured crops only. Frame retention unavailable for 2 of 4 groups. The table includes all groups. · ' +
        'Size = matching photos · Unique extremes ↑ highest crop rate, ↓ lowest frame retention'
      );
      expect(await engine.queryExplorer(plot, filters)).toEqual(rows);
      expect(await engine.queryExplorer({ ...plot, topN: 1 }, filters)).toEqual(rows.slice(0, 1));
      expect(await engine.queryExplorer({ ...plot, topN: 1, topMode: 'all' }, filters)).toEqual(rows);
      expect(await engine.queryExplorer(plot, { ...filters, lenses: ['Study lens B'] })).toEqual([rows[2]]);
    } finally {
      close();
    }
  });

  it('only flags missing crop measurements, including when retention is on the X axis', () => {
    const plot = CROP_SCATTER_CONFIG;
    const table = selectChartView(plot, 1);
    const complete = {
      x_val: 'A', series_val: 'Total', row_count: 20, metric_val: 25, metric_y_val: 64,
      cropped_count: 5, measured_crops: 5, eligible_y_count: 5, denominator_y_count: 5,
    };
    const uncropped = {
      ...complete, x_val: 'B', metric_val: 0, metric_y_val: null,
      cropped_count: 0, measured_crops: 0, eligible_y_count: 0, denominator_y_count: 0,
    };
    expect(scatterCoverageNote(plot, [complete])).toBe('');
    expect(scatterCoverageNote(table, [complete, uncropped])).toBe('');
    expect(scatterCoverageNote(plot, [complete, uncropped])).toBe(
      'Frame retention unavailable for 1 of 2 groups. The table includes all groups.'
    );
    const reversed = { ...plot, metric: 'avg_frame_retained_pct', yMetric: 'crop_rate' } as const;
    const partial = { ...complete, measured_crops: 4, eligible_count: 4, denominator_count: 5 };
    expect(scatterAxisCoverage(reversed, complete, 'x', 'photos')).toBe('');
    expect(scatterAxisCoverage(reversed, partial, 'x', 'photos')).toBe('4 of 5 crops measured');
    expect(scatterAxisCoverageCount(reversed, complete, 'x')).toBeNull();
    expect(scatterAxisCoverageCount(reversed, partial, 'x')).toBe(4);
    expect(scatterAxisCoverageCount(reversed, uncropped, 'x')).toBeNull();
    expect(scatterCoverageNote(reversed, [partial])).toBe('Frame retention uses measured crops only.');
    expect(scatterCoverageNote({ ...plot, yMetric: 'avg_iso' }, [partial])).toBe('');
    const csv = explorerCsv(plot, [complete], 'photos');
    expect(csv.split('\n')[0]).toMatch(/,cropped_count,measured_crops$/);
    expect(csv.split('\n')[1]).toMatch(/,5,5$/);
  });

  it('retains missing scatter readings, zeroes and unique CSV column names', () => {
    const data = [{
      x_val: 'Lens "B"', series_val: 'Total', row_count: 10, metric_val: 0, metric_y_val: null,
      cropped_count: 0, eligible_y_count: 0, denominator_y_count: 0, measured_crops: 0,
    }];
    const [header, row] = explorerCsv({ ...CROP_SCATTER_CONFIG, metric: 'cropped_count' }, data, 'photos').split('\n');
    expect(new Set(header.split(',')).size).toBe(header.split(',').length);
    expect(row).toBe('"Lens ""B""",0,,10,photos,,,0,0,0');
  });

  describe('with the analytics fixture', () => {
    let catalog: Awaited<ReturnType<typeof openAnalyticsCatalog>>;

    beforeAll(async () => {
      const photos = createPhotoArrowAccumulator();
      createAnalyticsCatalog().forEach(row => photos.append(row));
      catalog = await openAnalyticsCatalog(photos.finish());
    });

    afterAll(() => catalog?.close());

    it('groups by every available dimension and orders groups before limiting', async () => {
      const expected: Partial<Record<DimensionKey, [string, number][]>> = {
        year: [['2022', 5], ['2023', 4]],
        year_month: [['2022-01', 2], ['2022-03', 2]],
        month: [['Jan', 4], ['Feb', 2]],
        camera: [['Canon EOS R5', 6], ['Nikon Z 6', 5]],
        focal_length_bucket: [['35–49 mm', 5], ['50–69 mm', 5]],
        rating: [['Unrated', 3], ['1 ★', 1]],
        keyword: [['Landscape', 1], ['Travel', 4]],
      };
      const filters = createDefaultFilters();
      for (const xDim of DIMENSIONS) {
        if (xDim === 'develop_tool') {
          expect(chartIssue({ ...CROP_SCATTER_CONFIG, xDim })).toMatch(/Develop Actions/);
          continue;
        }
        if (xDim === 'edit_year') {
          expect(chartIssue({ ...CROP_SCATTER_CONFIG, xDim })).toMatch(/group by Edit Year/);
          continue;
        }
        const rows = await catalog.engine.queryExplorer({
          ...CROP_SCATTER_CONFIG, xDim, metric: 'count', yMetric: 'avg_iso',
          scatterRank: undefined, minGroupSize: 1, topN: 2, sortOrder: 'dim_asc', hideUnknown: false,
        }, filters);
        expect(rows.length, xDim).toBeLessThanOrEqual(2);
        // The fixture has no lens traits or saved mask types to expand.
        if (xDim !== 'lens_trait' && xDim !== 'saved_mask_type') {
          expect(rows.length, xDim).toBeGreaterThan(0);
        }
        const groups = expected[xDim];
        if (groups) {
          expect(rows.map(row => [row.x_val, row.metric_val]), xDim).toEqual(groups);
        }
        for (const row of rows) {
          expect(hasScatterPoint(row), xDim).toBe(true);
          expect(row.metric_val, xDim).toBe(row.row_count);
        }
      }
    });

    it('computes two independent measurements with coverage for each group', async () => {
      const config = {
        ...CROP_SCATTER_CONFIG, xDim: 'year', metric: 'avg_iso', yMetric: 'avg_aperture',
        scatterRank: undefined, minGroupSize: 3, topMode: 'all', sortOrder: 'dim_asc',
      } as const;
      const rows = await catalog.engine.queryExplorer(config, createDefaultFilters());
      expect(rows.map(row => row.x_val)).toEqual(['2022', '2023']);
      expect(rows[1]).toMatchObject({ row_count: 4, metric_val: 300, metric_y_val: 3.33, eligible_count: 3, eligible_y_count: 3 });
      expect(scatterAxisCoverage(config, rows[1], 'x', 'photos')).toBe('3 of 4 photos measured');
      expect(scatterAxisCoverage(config, rows[1], 'y', 'photos')).toBe('3 of 4 photos measured');
    });
  });

  it('identifies the measurement behind each tooltip count, including overlapping groups', () => {
    const config = {
      ...CROP_SCATTER_CONFIG, metric: 'avg_iso', yMetric: 'avg_aperture', scatterRank: undefined,
    } as const;
    const first: ExplorerRow = {
      x_val: 'A', series_val: 'Total', metric_val: 300, metric_y_val: 4,
      row_count: 4, eligible_count: 3, eligible_y_count: 2,
    };
    const tooltipText = (...rows: ExplorerRow[]) => {
      const option = buildScatterOption(config, rows, 'light');
      const tooltip = option.tooltip as { formatter: (params: { dataIndex: number }) => string };
      return tooltip.formatter({ dataIndex: 0 }).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    };
    expect(tooltipText(first)).toContain(
      'Average ISO · 300 3 of 4 photos measured Avg Aperture (f/) · f/4 2 of 4 photos measured'
    );
    const equal = tooltipText({ ...first, eligible_y_count: 3 });
    expect(equal.match(/3 of 4 photos measured/g)).toHaveLength(1);
    const overlap = tooltipText(first, { ...first, x_val: 'B', eligible_count: 2, eligible_y_count: 3 });
    expect(overlap).toContain('A Average ISO · 3 of 4 photos measured Avg Aperture (f/) · 2 of 4 photos measured');
    expect(overlap).toContain('B Average ISO · 2 of 4 photos measured Avg Aperture (f/) · 3 of 4 photos measured');
  });

  it.each([
    { x: [100, 100], y: [82, 86] },
    { x: [0], y: [80] },
    { x: [93, 100], y: [98.5, 100] },
  ])('uses a bounded local percentage domain for x=$x and y=$y', ({ x, y }) => {
    const config = CROP_SCATTER_CONFIG;
    const rows = x.map((value, index) => ({
      x_val: `Lens ${index}`, series_val: 'Total', row_count: 100,
      metric_val: value, metric_y_val: y[index],
    }));
    const option = buildScatterOption(config, rows, 'light');
    const axes = [option.xAxis, option.yAxis] as { min: number; max: number }[];
    [x, y].forEach((values, index) => {
      const low = Math.min(...values);
      const high = Math.max(...values);
      const { min, max } = axes[index];
      expect(min).toBeGreaterThanOrEqual(0);
      expect(max).toBeLessThanOrEqual(100);
      expect(min).toBeLessThanOrEqual(low);
      expect(max).toBeGreaterThanOrEqual(high);
      expect(max - min).toBeGreaterThan(0);
      expect(max - min).toBeLessThanOrEqual(Math.max(10, 2 * (high - low)));
    });
    expect(option.series).toMatchObject([{ data: x.map((value, i) => ({ value: [value, y[i]] })) }]);
  });

  it('leaves a nonpercentage axis and out-of-range readings to automatic scaling', () => {
    const config = { ...CROP_SCATTER_CONFIG, yMetric: 'avg_iso' } as const;
    const option = buildScatterOption(config, [{
      x_val: 'A', series_val: 'Total', row_count: 1, metric_val: 101, metric_y_val: 400,
    }], 'light');
    expect(option.xAxis).not.toHaveProperty('max');
    expect(option.yAxis).not.toHaveProperty('max');
  });

  it('sizes lens crop bubbles by matching population and identifies only unique plotted extremes', () => {
    const config = CROP_SCATTER_CONFIG;
    const point = (name: string, total: number, rate: number, retention: number | null): ExplorerRow => ({
      x_val: name, series_val: 'Total', row_count: total, metric_val: rate, metric_y_val: retention,
    });
    const mostOften = point('Crop often', 100, 100, 50);
    const mostRetained = point('Crop slightly', 36, 25, 80);
    const leastRetained = point('Crop heavily', 25, 40, 10);
    const missing = point('Missing retention', 10_000, 100, null);
    const rows = [mostOften, mostRetained, leastRetained, missing];
    const option = buildScatterOption(config, rows, 'light');
    const [series] = option.series as { data: { symbolSize: number; label?: { formatter: () => string } }[] }[];
    expect(series.data).toHaveLength(3);
    const [largest, ordinary, smallest] = series.data;
    expect((largest.symbolSize / smallest.symbolSize) ** 2).toBeCloseTo(4);
    expect(largest.label?.formatter()).toBe('↑ Crop often');
    expect(smallest.label?.formatter()).toBe('↓ Crop heavily');
    expect(ordinary.label).toBeUndefined();

    const tied = buildScatterOption(config, [...rows, point('Tied with both', 25, 100, 10)], 'light');
    expect((tied.series as typeof series[])[0].data.every(point => !point.label)).toBe(true);

    // Other dimensions keep fixed scatter points.
    const camera = buildScatterOption({ ...config, xDim: 'camera' }, rows, 'light');
    expect(camera.series).toMatchObject([{ data: [{ symbolSize: 12 }, { symbolSize: 12 }, { symbolSize: 12 }] }]);
  });

  it('shows exact overlaps together and leaves missing coordinates out of the plot', () => {
    const first: ExplorerRow = {
      x_val: 'Lens <A>', series_val: 'Total', metric_val: 0, metric_y_val: 90,
      row_count: 10000, cropped_count: 4, measured_crops: 4,
      eligible_y_count: 4, denominator_y_count: 4,
    };
    const second: ExplorerRow = {
      ...first, x_val: 'Lens B', row_count: 20000, cropped_count: 5, measured_crops: 3,
      eligible_y_count: 3, denominator_y_count: 5,
    };
    const single: ExplorerRow = { ...first, x_val: 'Lens C', metric_val: 5 };
    const missing: ExplorerRow = { ...first, x_val: 'Lens D', metric_y_val: null };
    const option = buildScatterOption(CROP_SCATTER_CONFIG, [first, second, single, missing], 'dark');
    expect(option.series).toMatchObject([{
      type: 'scatter', data: [
        { value: [0, 90], name: '', label: { formatter: '2' } },
        { value: [5, 90], name: 'Lens C' },
      ],
    }]);
    const tooltip = option.tooltip as { formatter: (params: { dataIndex: number }) => string };
    const content = tooltip.formatter({ dataIndex: 0 });
    expect(content).toContain('2 overlapping groups');
    expect(content).toContain(`${(first.row_count + second.row_count).toLocaleString()} matching photos across these groups`);
    expect(content).not.toMatch(/Highest crop rate|Lowest frame retention/);
    expect(content).toContain('Lens &lt;A&gt;');
    expect(content).not.toContain('4 of 4 crops measured');
    expect(content).toContain('Lens B');
    expect(content).toContain('Frame Retained · 3 of 5 crops measured');
    expect(content).not.toContain('Lens D');
    const ordinary = tooltip.formatter({ dataIndex: 1 });
    expect(ordinary).toContain(`4 of ${single.row_count.toLocaleString()} photos cropped`);
    expect(ordinary).not.toContain('crops measured');
  });
});
