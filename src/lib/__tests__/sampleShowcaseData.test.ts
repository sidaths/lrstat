import { describe, expect, it } from 'vitest';
import previewAtlas from 'world-atlas/countries-110m.json?raw';
import { buildWorldGeoJson } from '../geoLookup';
import {
  buildShowcaseGpsClusterOption,
  computeCyclicSlideOffset,
} from '../../components/ShowcaseCarousel';
import { buildCountryMapData, buildCountryMapOption, buildHeatmapEChartOption, buildSeriesOption } from '../chartOptions';
import {
  APERTURE_BUCKET_ORDER,
  FOCAL_LENGTH_BUCKET_ORDER,
  ISO_BUCKET_ORDER,
  SHUTTER_BUCKET_ORDER,
} from '../exifFormat';
import {
  SAMPLE_COUNTRY_ROWS,
  SAMPLE_DEVELOP_TIMELINE_ROWS,
  SAMPLE_FOCAL_APERTURE_CELLS,
  SAMPLE_FOCAL_BY_CAMERA_ROWS,
  SAMPLE_GPS_POINTS,
  SAMPLE_HOUR_ROWS,
  SAMPLE_KEYWORDS_ROWS,
  SAMPLE_LENS_BRAND_BY_LENS_ROWS,
  SAMPLE_SENSOR_FORMAT_YEAR_ROWS,
  SAMPLE_SHUTTER_ISO_CELLS,
  SAMPLE_SUMMARY,
  SAMPLE_TOP_LENSES_PICK_ROWS,
  SAMPLE_YEAR_CAMERA_ROWS,
} from '../sampleShowcaseData';

describe('sampleShowcaseData', () => {
  it('uses the same focal scale for all six camera medians on the welcome chart', () => {
    const chart = buildSeriesOption(
      { chartType: 'line', xDim: 'focal_length_35mm_bucket', metric: 'count', sortOrder: 'dim_asc' },
      SAMPLE_FOCAL_BY_CAMERA_ROWS,
      'light'
    ) as {
      series: Array<{ name: string; markLine?: { data: Array<{ xAxis: number; label: { formatter: string } }> } }>;
    };
    const markers = chart.series.filter(s => s.markLine);
    expect(markers).toHaveLength(6);
    // Actual bucket edges are half a millimetre below the rounded limits.
    // The iPhone's two middle shots are in different buckets (26 and 52).
    for (const [camera, mm, x] of [
      ['Sony α7R III', 35, 2.5 + 0.5 / 15],
      ['Nikon Z 7', 35, 2.5 + 0.5 / 15],
      ['Fujifilm X100F', 35.1, 2.5 + 0.6 / 15],
      ['iPhone XS', 39, 2.5 + 4.5 / 15],
      ['Canon EOS 5D Mark IV', 50, 3.5 + 0.5 / 20],
      ['Hasselblad DJI Mavic 2 Pro', 28, 1.5 + 3.5 / 10],
    ] as const) {
      const marker = markers.find(s => s.name === camera)?.markLine?.data[0];
      expect(marker?.xAxis, camera).toBeCloseTo(x);
      expect(marker?.label.formatter).toContain(`${mm} mm`);
      expect(marker?.label.formatter).toContain(camera);
    }
  });

  it('has a preview shape for every country in the showcase', () => {
    const { features } = buildWorldGeoJson(JSON.parse(previewAtlas));
    const names = new Set(features.map(f => f.properties.name));
    expect(SAMPLE_COUNTRY_ROWS.filter(row => !names.has(row.x_val))).toEqual([]);
  });

  it('reserves room below the preview for the colour scale on narrow screens', () => {
    const data = buildCountryMapData({ chartType: 'world_map', metric: 'count' }, SAMPLE_COUNTRY_ROWS, 'light');
    const preview = buildCountryMapOption(data, 'light', 'showcase-world');
    expect(preview.visualMap).toMatchObject({ orient: 'horizontal', left: 'center' });
    expect(preview.series).toMatchObject([{ map: 'showcase-world', layoutCenter: ['50%', '43%'] }]);
    expect(preview.media).toMatchObject([
      { query: { maxWidth: 480 }, option: { series: [{ layoutSize: '80%' }] } },
      { option: { series: [{ layoutSize: expect.any(Number) }] } },
    ]);
    const full = buildCountryMapOption(data, 'light');
    expect(full.series).toMatchObject([{ map: 'world' }]);
    expect(full.visualMap).toMatchObject({ left: 12, bottom: 12 });
  });

  it('provides coherent summary counts for the sample catalog', () => {
    expect(SAMPLE_SUMMARY.totalShots).toBeGreaterThan(2000);
    expect(SAMPLE_SUMMARY.camerasCount).toBe(7);
    expect(SAMPLE_SUMMARY.lensesCount).toBeGreaterThanOrEqual(15);
    expect(SAMPLE_SUMMARY.countriesCount).toBeGreaterThanOrEqual(15);
  });

  it.each(['dark', 'light'] as const)(
    'builds valid ECharts options for all 12 showcase charts in %s theme',
    (theme) => {
      const yearCameraOpt = buildSeriesOption(
        { chartType: 'stacked_bar', xDim: 'year', metric: 'count' },
        SAMPLE_YEAR_CAMERA_ROWS,
        theme
      );
      expect(Array.isArray(yearCameraOpt.series) && yearCameraOpt.series.length).toBeGreaterThan(0);

      const sampleCameras = new Set(SAMPLE_YEAR_CAMERA_ROWS.map((r) => r.series_val));
      for (const expectedCam of [
        'Sony α7R III',
        'Canon EOS 5D Mark IV',
        'Nikon Z 7',
        'Fujifilm X100F',
        'Leica Q2',
        'Hasselblad DJI Mavic 2 Pro',
        'iPhone XS',
      ]) {
        expect(sampleCameras.has(expectedCam)).toBe(true);
      }
      for (const post2019Cam of [
        'Sony α7R V',
        'Canon EOS R5',
        'Nikon Z 8',
        'Fujifilm X100VI',
        'Leica Q3',
        'DJI Mini 3 Pro',
        'iPhone 15 Pro',
      ]) {
        expect(sampleCameras.has(post2019Cam)).toBe(false);
      }

      const lensBrandsOpt = buildSeriesOption(
        { chartType: 'stacked_hbar', xDim: 'lens_brand', metric: 'count', sortOrder: 'metric_desc' },
        SAMPLE_LENS_BRAND_BY_LENS_ROWS,
        theme
      );
      expect(Array.isArray(lensBrandsOpt.series) && lensBrandsOpt.series.length).toBeGreaterThan(5);

      const focalOrder = FOCAL_LENGTH_BUCKET_ORDER.filter((b) => b !== 'Unknown');
      const apertureOrder = APERTURE_BUCKET_ORDER.filter((b) => b !== 'Unknown');
      const heatmapOpt = buildHeatmapEChartOption(
        SAMPLE_FOCAL_APERTURE_CELLS,
        theme,
        focalOrder,
        apertureOrder
      );
      expect(Array.isArray(heatmapOpt.series) && heatmapOpt.series.length).toBe(1);

      const worldMapOpt = buildSeriesOption(
        { chartType: 'world_map', xDim: 'country', metric: 'count' },
        SAMPLE_COUNTRY_ROWS,
        theme
      );
      expect(Array.isArray(worldMapOpt.series) && worldMapOpt.series.length).toBe(1);

      expect(SAMPLE_GPS_POINTS.length).toBeGreaterThan(20);
      const gpsClusterOpt = buildShowcaseGpsClusterOption(SAMPLE_GPS_POINTS, theme);
      expect(worldMapOpt.tooltip).toMatchObject({ borderRadius: 0 });
      expect(gpsClusterOpt.tooltip).toMatchObject({ borderRadius: 0 });
      expect(gpsClusterOpt.geo).toMatchObject({ tooltip: { show: false } });
      expect(gpsClusterOpt.series).toMatchObject([{ tooltip: { show: true } }]);
      const gpsGeo = gpsClusterOpt.geo as { map?: string; zoom?: number };
      expect(gpsGeo?.map).toBe('showcase-world');
      expect(gpsGeo?.zoom).toBeGreaterThan(1);
      expect(Array.isArray(gpsClusterOpt.series) && gpsClusterOpt.series.length).toBe(1);
      const gpsSeries = gpsClusterOpt.series as Array<{ type?: string; data?: unknown[] }>;
      expect(gpsSeries[0]?.type).toBe('scatter');
      expect(gpsSeries[0]?.data?.length).toBe(SAMPLE_GPS_POINTS.length);

      const focalByCameraOpt = buildSeriesOption(
        { chartType: 'line', xDim: 'focal_length_35mm_bucket', metric: 'count', sortOrder: 'dim_asc' },
        SAMPLE_FOCAL_BY_CAMERA_ROWS,
        theme
      );
      expect(Array.isArray(focalByCameraOpt.series) && focalByCameraOpt.series.length).toBeGreaterThan(6);
      expect(SAMPLE_FOCAL_BY_CAMERA_ROWS.some((r) => typeof r.x_median === 'number')).toBe(true);

      const developOpt = buildSeriesOption(
        { chartType: 'line', xDim: 'year', metric: 'count', sortOrder: 'dim_asc' },
        SAMPLE_DEVELOP_TIMELINE_ROWS,
        theme
      );
      expect(Array.isArray(developOpt.series) && developOpt.series.length).toBeGreaterThan(6);

      const keywordsOpt = buildSeriesOption(
        { chartType: 'treemap', xDim: 'keyword', metric: 'count' },
        SAMPLE_KEYWORDS_ROWS,
        theme
      );
      expect(Array.isArray(keywordsOpt.series) && keywordsOpt.series.length).toBe(1);

      const hourOpt = buildSeriesOption(
        { chartType: 'area', xDim: 'hour', metric: 'count' },
        SAMPLE_HOUR_ROWS,
        theme
      );
      expect(Array.isArray(hourOpt.series) && hourOpt.series.length).toBe(2);
      expect(SAMPLE_HOUR_ROWS.every((r) => /^\d{2}:00$/.test(r.x_val))).toBe(true);
      const hourSeries = hourOpt.series as Array<{
        markLine?: { data?: Array<{ label?: { formatter?: unknown } }> };
      }>;
      const medianLabel = String(hourSeries[1]?.markLine?.data?.[0]?.label?.formatter ?? '');
      expect(medianLabel).toMatch(/^Median: \d{2}:\d{2}$/);

      const sensorFormatOpt = buildSeriesOption(
        { chartType: 'stacked_bar_100', xDim: 'year', metric: 'count', sortOrder: 'dim_asc' },
        SAMPLE_SENSOR_FORMAT_YEAR_ROWS,
        theme
      );
      expect(Array.isArray(sensorFormatOpt.series) && sensorFormatOpt.series.length).toBe(4);

      const shutterOrder = SHUTTER_BUCKET_ORDER.filter((b) => b !== 'Unknown');
      const isoOrder = ISO_BUCKET_ORDER.filter((b) => b !== 'Unknown');
      const shutterIsoOpt = buildHeatmapEChartOption(
        SAMPLE_SHUTTER_ISO_CELLS,
        theme,
        shutterOrder,
        isoOrder
      );
      expect(Array.isArray(shutterIsoOpt.series) && shutterIsoOpt.series.length).toBe(1);

      const lensesOpt = buildSeriesOption(
        { chartType: 'hbar', xDim: 'lens', metric: 'pick_rate' },
        SAMPLE_TOP_LENSES_PICK_ROWS,
        theme
      );
      expect(Array.isArray(lensesOpt.series) && lensesOpt.series.length).toBe(1);
    }
  );

  it('computes continuous cyclic slide offsets around any anchor', () => {
    const count = 12;
    expect(computeCyclicSlideOffset(11, 0, count)).toBe(-1);
    expect(computeCyclicSlideOffset(0, 0, count)).toBe(0);
    expect(computeCyclicSlideOffset(1, 0, count)).toBe(1);

    expect(computeCyclicSlideOffset(10, 11, count)).toBe(-1);
    expect(computeCyclicSlideOffset(11, 11, count)).toBe(0);
    expect(computeCyclicSlideOffset(0, 11, count)).toBe(1);

    for (let anchor = 0; anchor < count; anchor++) {
      const offsets = Array.from({ length: count }, (_, idx) =>
        computeCyclicSlideOffset(idx, anchor, count)
      ).sort((a, b) => a - b);
      expect(offsets).toEqual([-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5]);
    }
  });
});
