import { describe, expect, it } from 'vitest';
import previewAtlas from 'world-atlas/countries-110m.json?raw';
import { computeCyclicSlideOffset } from '../../components/ShowcaseCarousel';
import { selectChartView } from '../chartViews';
import { EXPLORER_PRESETS } from '../explorerPresets';
import { buildCountryMapData, buildCountryMapOption } from '../chartOptions';
import { buildWorldGeoJson } from '../geoLookup';
import { DEFAULT_ECHARTS_WORLD_ZOOM, ECHARTS_MERCATOR_WORLD_CENTER, projectMercatorY } from '../gpsMapUtils';
import { SAMPLE_COUNTRY_ROWS } from '../sampleShowcaseData';
import { SHOWCASE_CLUSTERS, SHOWCASE_DEVELOP, SHOWCASE_QUERIES, showcaseExplorerConfig } from '../showcaseQueries';
import { SHOWCASE_MAP, SHOWCASE_SLIDES, showcaseHref, type ShowcaseSlide } from '../showcaseSlides';
import { parseUrlState } from '../urlState';

function slide(id: Exclude<ShowcaseSlide['id'], 'batch'>) {
  const item = SHOWCASE_SLIDES.find(item => item.id === id);
  if (!item || item.id === 'batch') throw new Error(`Missing chart: ${id}`);
  return item;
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

  it('opens the selected export comparison, activity measure and likely batches setting', () => {
    const rate = parseUrlState(showcaseHref('exports', 'rate'));
    expect(rate.warning).toBe(false);
    expect(rate.state.explorer).toEqual(showcaseExplorerConfig('exports', 'rate'));
    expect(rate.state.explorer).toMatchObject({
      metric: 'recorded_export_rate', viewSwitch: { active: 1, labels: ['Exports', 'Export rate'] },
    });
    expect(rate.state.filters.cameras).toEqual(['Canon EOS 5D Mark IV', 'Sony α7R III']);

    for (const [view, active, metric] of [['photos', 0, 'count'], ['edits', 1, 'develop_actions'], ['exports', 2, 'export_events']] as const) {
      const activity = parseUrlState(showcaseHref('edits', view));
      expect(activity.warning).toBe(false);
      expect(activity.state.explorer).toEqual(showcaseExplorerConfig('edits', view));
      expect(activity.state.explorer).toMatchObject({ metric, viewSwitch: { active } });
    }

    const batches = parseUrlState(showcaseHref('batch', 'include'));
    const individual = parseUrlState(showcaseHref('batch', 'exclude'));
    for (const result of [batches, individual]) {
      expect(result.warning).toBe(false);
      expect(result.state).toMatchObject({ sample: true, tab: 'explorer' });
      expect(result.state.explorer).toMatchObject({ chartType: 'develop-tool-table', xDim: 'year' });
    }
    expect(batches.state.explorer.includeLikelyBatches).toBe(true);
    expect(individual.state.explorer.includeLikelyBatches).toBeUndefined();
  });

  it('keeps the curated Explorer views aligned with the gallery presets', () => {
    const preset = (label: string, index = 0) => selectChartView(EXPLORER_PRESETS.find(p => p.label === label)!.config, index);
    expect(SHOWCASE_QUERIES.keywords.config).toEqual(preset('Top Keywords', 1));
    expect(SHOWCASE_QUERIES.lenses.config).toEqual(preset('Lens Use vs Pick Rate'));
    expect(SHOWCASE_QUERIES.first.config).toEqual(preset('Time to First Recorded Export'));
    expect(SHOWCASE_QUERIES.edits.config).toMatchObject(preset('Develop Actions by Edit Year'));
  });

  it('uses the agreed fifteen stories in tour order', () => {
    expect(SHOWCASE_SLIDES.map(({ id }) => id)).toEqual([
      'hour', 'picks', 'denoise', 'exports', 'countries', 'clusters', 'keywords', 'yearCamera',
      'lenses', 'focal', 'isoByHour', 'develop', 'edits', 'first', 'batch',
    ]);
  });

  it.each(['dark', 'light'] as const)('builds the previews in the %s theme', theme => {
    const chart = (id: Exclude<ShowcaseSlide['id'], 'batch'>) => slide(id).build(theme);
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
    expect(chart('picks').yAxis).toMatchObject({ data: ['24–70 zoom', '50 mm prime'] });
    expect(chart('keywords').series).toMatchObject([{
      type: 'treemap', data: expect.arrayContaining([
        { name: 'golden hour', value: 88 }, { name: 'architecture', value: 83 }, { name: 'mountains', value: 83 },
      ].map(value => expect.objectContaining(value))),
    }]);
    const compactKeywords = slide('keywords').build(theme, undefined, true);
    expect(compactKeywords.series).toMatchObject([{ type: 'bar' }]);
    expect(compactKeywords.yAxis).toMatchObject({
      data: expect.arrayContaining(['golden hour', 'architecture', 'mountains']),
    });
    expect(chart('lenses').series).toMatchObject([{
      type: 'scatter',
      data: expect.arrayContaining([
        expect.objectContaining({ value: [512, 24.74], label: expect.objectContaining({ formatter: 'Fujinon 23 mm' }) }),
        expect.objectContaining({ value: [82, 42.17], label: expect.objectContaining({ formatter: 'Sigma 85 mm' }) }),
      ]),
    }]);
    const denoise = chart('denoise');
    expect(denoise.yAxis).toMatchObject({ max: 100 });
    expect(denoise.series).toEqual(expect.arrayContaining(
      ['None', 'AI Denoise', 'Raw Details', 'Super Resolution'].map(name => expect.objectContaining({ name, stack: 'total' })),
    ));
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
    for (const id of ['edits', 'first'] as const) {
      expect(chart(id)).toMatchObject({
        xAxis: { data: years },
        series: [{ type: 'bar' }],
        media: [{ option: { xAxis: { axisLabel: { interval: 0 } } } }, expect.anything()],
      });
    }
    expect(chart('exports').yAxis).toMatchObject({ data: ['Sony α7R III', 'Canon 5D IV'] });
    const exportRate = slide('exports').build(theme, 'rate');
    expect(exportRate.yAxis).toMatchObject({ data: ['Canon 5D IV', 'Sony α7R III'] });
    expect(exportRate.series).toMatchObject([{ label: { formatter: '{c}%' } }]);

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
