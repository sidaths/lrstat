import { describe, expect, it } from 'vitest';
import previewAtlas from 'world-atlas/countries-110m.json?raw';
import { computeCyclicSlideOffset } from '../../components/ShowcaseCarousel';
import { buildCountryMapData, buildCountryMapOption } from '../chartOptions';
import { buildWorldGeoJson } from '../geoLookup';
import { DEFAULT_ECHARTS_WORLD_ZOOM, ECHARTS_MERCATOR_WORLD_CENTER, projectMercatorY } from '../gpsMapUtils';
import { SAMPLE_COUNTRY_ROWS } from '../sampleShowcaseData';
import { SHOWCASE_CLUSTERS, SHOWCASE_DEVELOP, SHOWCASE_QUERIES } from '../showcaseQueries';
import { SHOWCASE_MAP, SHOWCASE_SLIDES, showcaseHref, type ShowcaseSlide } from '../showcaseSlides';
import { parseUrlState } from '../urlState';

function slide(id: ShowcaseSlide['id']) {
  return SHOWCASE_SLIDES.find(item => item.id === id)!;
}

describe('welcome previews', () => {
  it.each(SHOWCASE_SLIDES)('opens the matching sample view for $id', ({ id }) => {
    const { state, warning } = parseUrlState(showcaseHref(id));
    expect(warning).toBe(false);
    expect(state.sample).toBe(true);
    if (id === 'clusters') {
      expect(state.tab).toBe('travel');
      expect(state.filters).toEqual(SHOWCASE_CLUSTERS.filters);
      expect(state.travel).toMatchObject({ mode: 'gps', bounds: null });
      return;
    }
    if (id === 'develop') {
      expect(state.tab).toBe('develop');
      expect(state.timelineMode).toBe('line');
      expect(state.filters).toEqual(SHOWCASE_DEVELOP.filters);
      return;
    }
    expect(state.filters).toEqual(SHOWCASE_QUERIES[id].filters);
    if (id === 'yearCamera') {
      expect(state.tab).toBe('overview');
      expect(state.yearCameraMode).toBe('stacked_bar');
    } else if (id === 'countries') {
      expect(state.tab).toBe('travel');
      expect(state.travel.mode).toBe('choropleth');
    } else {
      expect(state.tab).toBe('explorer');
      expect(state.explorer).toEqual(SHOWCASE_QUERIES[id].config);
    }
  });

  it('follows the country map with clusters and covers every graphical family', () => {
    expect(SHOWCASE_SLIDES.map(({ id }) =>
      id === 'clusters' ? id : id === 'develop' ? 'line' : SHOWCASE_QUERIES[id].config.chartType
    )).toEqual([
      'area', 'heatmap', 'stacked_bar', 'world_map', 'clusters', 'hbar', 'treemap',
      'line', 'stacked_bar_100', 'pie', 'stacked_bar', 'line',
    ]);
  });

  it.each(['dark', 'light'] as const)('builds the previews in the %s theme', theme => {
    const chart = (id: ShowcaseSlide['id']) => slide(id).build(theme);
    expect(chart('hour').series).toMatchObject([
      { type: 'line', areaStyle: expect.any(Object) },
      { markLine: { data: [{ label: { formatter: 'Median: 16:06' } }] } },
    ]);
    const heatmap = chart('isoByHour');
    expect(heatmap.series).toMatchObject([{ type: 'heatmap', data: { length: 152 } }]);
    expect(heatmap.xAxis).toMatchObject({ data: expect.arrayContaining(['18:00', '19:00']) });
    expect(heatmap.media?.[0]).toMatchObject({
      query: { maxWidth: 580 },
      option: { xAxis: { axisLabel: { interval: 0 } } },
    });
    expect(chart('countries').series).toMatchObject([{ type: 'map', map: SHOWCASE_MAP }]);
    expect(chart('clusters')).toMatchObject({
      geo: {
        map: SHOWCASE_MAP, roam: true, tooltip: { show: false },
        center: ECHARTS_MERCATOR_WORLD_CENTER, zoom: DEFAULT_ECHARTS_WORLD_ZOOM,
      },
      tooltip: { trigger: 'item', confine: true },
      series: [{
        type: 'scatter', coordinateSystem: 'geo', tooltip: { show: true },
        data: expect.arrayContaining([
          { name: 'United Kingdom', city: 'London', value: [expect.closeTo(-0.127), expect.closeTo(projectMercatorY(51.511)), 368] },
          { name: 'Japan', city: 'Tokyo', value: [expect.closeTo(139.649), expect.closeTo(projectMercatorY(35.676)), 255] },
        ]),
      }],
    });
    expect(chart('locations').series).toMatchObject([{
      type: 'pie', label: { position: 'inside' },
      data: [
        { name: 'Lightroom', value: 2509 },
        { name: 'Offline GPS', value: 499 },
        { name: 'Unknown', value: 407 },
      ],
    }]);
    expect(chart('picks').yAxis).toMatchObject({ data: ['24–70 mm zoom', '50 mm prime'] });
    expect(chart('ratings').series).toMatchObject([{
      type: 'treemap', data: ['Unrated', '4★', '5★', '3★', '2★', '1★'].map(name => ({ name })),
    }]);
    const denoise = chart('denoise');
    expect(denoise.yAxis).toMatchObject({ max: 100 });
    expect(denoise.series).toMatchObject([
      { name: 'No Denoise', stack: 'total' },
      { name: 'AI Denoise', stack: 'total' },
      { name: 'Raw Details', stack: 'total' },
      { name: 'Super Resolution', stack: 'total' },
    ]);
    const cameras = ['Canon EOS 5D Mark IV', 'Sony α7R III'];
    const years = Array.from({ length: 8 }, (_, i) => String(2019 + i));
    expect(chart('yearCamera')).toMatchObject({
      xAxis: { data: years },
      series: Array.from({ length: 7 }, () => ({ type: 'bar', stack: 'total' })),
    });
    expect(chart('develop')).toMatchObject({
      xAxis: { data: years },
      series: Array.from({ length: 7 }, () => ({ type: 'line', stack: undefined })),
    });
    expect(chart('cameras').series).toMatchObject(cameras.map(name => ({ name, stack: 'total' })));
    const focal = chart('focal');
    expect(Array.isArray(focal.series) && focal.series.slice(0, 2))
      .toMatchObject(cameras.map(name => ({ name, type: 'line' })));
  });

  it('places both focal medians on the visible scale starting at 15–24 mm', () => {
    const { series } = slide('focal').build('light') as {
      series: Array<{ name: string; markLine?: { data: Array<{ xAxis: number; label: { formatter: string } }> } }>;
    };
    const markers = series.filter(s => s.markLine);
    expect(markers).toHaveLength(2);
    for (const [camera, mm, x] of [
      ['Sony α7R III', 35, 1.5 + 0.5 / 15],
      ['Canon EOS 5D Mark IV', 50, 2.5 + 0.5 / 20],
    ] as const) {
      const marker = markers.find(s => s.name === camera)?.markLine?.data[0];
      expect(marker?.xAxis, camera).toBeCloseTo(x);
      expect(marker?.label.formatter).toBe(`Median: ${mm} mm`);
    }
  });

  it('has a preview shape for every country in the showcase', () => {
    const { features } = buildWorldGeoJson(JSON.parse(previewAtlas));
    const names = new Set(features.map(f => f.properties.name));
    expect(SAMPLE_COUNTRY_ROWS.filter(row => !names.has(row.x_val))).toEqual([]);
  });

  it('reserves room for the colour scale on narrow screens without changing the full map', () => {
    const preview = slide('countries').build('light');
    expect(preview.visualMap).toMatchObject({ orient: 'horizontal', left: 'center' });
    expect(preview.series).toMatchObject([{ map: 'showcase-world', layoutCenter: ['50%', '43%'] }]);
    expect(preview.media).toMatchObject([
      { query: { maxWidth: 480 }, option: { series: [{ layoutSize: '80%' }] } },
      { option: { series: [{ layoutSize: expect.any(Number) }] } },
    ]);
    const data = buildCountryMapData(SHOWCASE_QUERIES.countries.config, SAMPLE_COUNTRY_ROWS, 'light');
    const full = buildCountryMapOption(data, 'light');
    expect(full.series).toMatchObject([{ map: 'world' }]);
    expect(full.visualMap).toMatchObject({ left: 12, bottom: 12 });
  });

  it('keeps a neighbour on each side across both ends of the loop', () => {
    const count = SHOWCASE_SLIDES.length;
    for (let anchor = 0; anchor < count; anchor++) {
      expect(computeCyclicSlideOffset((anchor + count - 1) % count, anchor, count)).toBe(-1);
      expect(computeCyclicSlideOffset(anchor, anchor, count)).toBe(0);
      expect(computeCyclicSlideOffset((anchor + 1) % count, anchor, count)).toBe(1);
      const offsets = SHOWCASE_SLIDES.map((_, idx) =>
        computeCyclicSlideOffset(idx, anchor, count)
      ).sort((a, b) => a - b);
      expect(offsets).toEqual(Array.from({ length: count }, (_, i) => i - Math.floor(count / 2)));
    }
  });
});
