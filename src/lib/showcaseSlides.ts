import type { ResolvedTheme } from '../types/photo';
import {
  buildCountryMapData, buildCountryMapOption, buildGpsClusterOption, buildHeatmapEChartOption, buildSeriesOption,
} from './chartOptions';
import type { ExplorerRow } from './duckdbEngine';
import { buildDevelopTimelineOption } from './developTimeline';
import type { EChartsOption } from './echartsCore';
import { DEFAULT_ECHARTS_WORLD_ZOOM, ECHARTS_MERCATOR_WORLD_CENTER } from './gpsMapUtils';
import {
  SAMPLE_COUNTRY_ROWS,
  SAMPLE_DENOISE_ROWS,
  SAMPLE_DEVELOP_TIMELINE,
  SAMPLE_FOCAL_BY_CAMERA_ROWS,
  SAMPLE_GPS_POINTS,
  SAMPLE_HOUR_ROWS,
  SAMPLE_ISO_BY_HOUR_CELLS,
  SAMPLE_LOCATION_ROWS,
  SAMPLE_OVERVIEW_CAMERA_ROWS,
  SAMPLE_PICK_ROWS,
  SAMPLE_RATING_ROWS,
  SAMPLE_YEAR_CAMERA_ROWS,
} from './sampleShowcaseData';
import { SHOWCASE_CLUSTERS, SHOWCASE_DEVELOP, SHOWCASE_QUERIES } from './showcaseQueries';
import { createNavigation, formatHash } from './urlState';

export const SHOWCASE_MAP = 'showcase-world';

export interface ShowcaseSlide {
  id: keyof typeof SHOWCASE_QUERIES | 'clusters' | 'develop';
  title: string;
  caption: string;
  build: (theme: ResolvedTheme) => EChartsOption;
}

export function showcaseHref(id: ShowcaseSlide['id']): string {
  const state = createNavigation();
  state.sample = true;
  if (id === 'clusters') {
    state.tab = 'travel';
    state.filters = SHOWCASE_CLUSTERS.filters;
    state.travel.mode = 'gps';
  } else if (id === 'develop') {
    state.tab = 'develop';
    state.filters = SHOWCASE_DEVELOP.filters;
    state.timelineMode = 'line';
  } else if (id === 'yearCamera') {
    state.tab = 'overview';
    state.filters = SHOWCASE_QUERIES.yearCamera.filters;
    state.yearCameraMode = 'stacked_bar';
  } else {
    state.tab = id === 'countries' ? 'travel' : 'explorer';
    state.filters = SHOWCASE_QUERIES[id].filters;
    state.explorer = SHOWCASE_QUERIES[id].config;
  }
  return formatHash(state);
}

// Short names fit on phones. Explorer and CSVs retain the catalogue values.
function relabel(rows: ExplorerRow[], names: Record<string, string>) {
  return rows.map(row => ({ ...row, x_val: names[row.x_val] ?? row.x_val }));
}

function locationDonut(theme: ResolvedTheme): EChartsOption {
  const rows = relabel(SAMPLE_LOCATION_ROWS, {
    'Included in Lightroom': 'Lightroom',
    'Filled by LRStat': 'Offline GPS',
    'No Location Name': 'Unknown',
  });
  const option = buildSeriesOption(SHOWCASE_QUERIES.locations.config, rows, theme);
  // Outside labels and leader lines get cut off on phone-width cards.
  const pie = Array.isArray(option.series) && option.series[0];
  if (pie && pie.type === 'pie') {
    pie.percentPrecision = 0;
    pie.label = { position: 'inside', formatter: '{d}%', color: '#101828', fontWeight: 600 };
  }
  return option;
}

// Automatic thinning can hide the very hours or ranges a caption compares.
// Reserve space for rotated ticks above the legend or colour scale on phones.
function showAllTicks(option: EChartsOption, narrowBottom: number, wideBottom?: number): EChartsOption {
  option.media = [
    { query: { maxWidth: 580 }, option: {
      grid: { bottom: narrowBottom },
      xAxis: { axisLabel: { interval: 0, rotate: 90, fontSize: 10 } },
    } },
    { option: {
      // Eight short years fit horizontally with the dashboard's legend spacing.
      ...(wideBottom !== undefined && { grid: { bottom: wideBottom } }),
      xAxis: { axisLabel: { interval: 0, rotate: wideBottom === undefined ? 0 : 30, fontSize: 12 } },
    } },
  ];
  return option;
}

// Only mounted cards build chart options. The static rows are generated
// with the same filters and metrics as their live sample views.
export const SHOWCASE_SLIDES: readonly ShowcaseSlide[] = [
  {
    id: 'hour',
    title: 'When do I take the most photos?',
    caption: 'The busiest hour starts at 18:00, with a smaller peak at 07:00.',
    build: theme => showAllTicks(
      buildSeriesOption(SHOWCASE_QUERIES.hour.config, SAMPLE_HOUR_ROWS, theme), 48, 42
    ),
  },
  {
    id: 'isoByHour',
    title: 'What happens to ISO after 18:00?',
    caption: 'In all eight years, median ISO rose from 400 at 18:00 to at least 1600 at 19:00.',
    build: theme => {
      const { metric, colorScale } = SHOWCASE_QUERIES.isoByHour.config;
      return showAllTicks(buildHeatmapEChartOption(
        SAMPLE_ISO_BY_HOUR_CELLS, theme, undefined, undefined, undefined, colorScale, metric
      ), 76, 64);
    },
  },
  {
    id: 'yearCamera',
    title: 'How much do I rely on one camera?',
    caption: 'The Canon took 55% of my photos in 2019. In 2024, the Sony led with just 21%.',
    build: theme => showAllTicks(
      buildSeriesOption(SHOWCASE_QUERIES.yearCamera.config, SAMPLE_OVERVIEW_CAMERA_ROWS, theme), 96
    ),
  },
  {
    id: 'countries',
    title: 'Where have I taken the most photos?',
    caption: 'Of the 22 countries on the map, the UK leads with 496 photos, followed by Japan with 418.',
    build: theme => buildCountryMapOption(
      buildCountryMapData(SHOWCASE_QUERIES.countries.config, SAMPLE_COUNTRY_ROWS, theme),
      theme, SHOWCASE_MAP
    ),
  },
  {
    id: 'clusters',
    title: 'Where do my photos cluster?',
    caption: '3,008 photos have GPS data. Zoom in, then hover or tap a dot to see its count.',
    build: theme => buildGpsClusterOption(SAMPLE_GPS_POINTS, theme, {
      map: SHOWCASE_MAP,
      center: ECHARTS_MERCATOR_WORLD_CENTER,
      zoom: DEFAULT_ECHARTS_WORLD_ZOOM,
      maxZoom: 24,
    }),
  },
  {
    id: 'picks',
    title: 'At 50 mm, which lens had the higher pick rate?',
    caption: 'On the Canon 5D Mark IV, I picked 59 of 178 prime shots (33%) and 4 of 55 zoom shots (7%).',
    build: theme => buildSeriesOption(SHOWCASE_QUERIES.picks.config, relabel(SAMPLE_PICK_ROWS, {
      'EF 50mm f/1.2L USM': '50 mm prime',
      'EF 24-70mm f/2.8L II USM': '24–70 mm zoom',
    }), theme),
  },
  {
    id: 'ratings',
    title: 'Do I give stars to everything I edit?',
    caption: 'Just over half of my edited photos have no stars. That’s 1,006 out of 1,938.',
    build: theme => buildSeriesOption(SHOWCASE_QUERIES.ratings.config,
      SAMPLE_RATING_ROWS.map(row => ({ ...row, x_val: row.x_val.replace(' ★', '★') })), theme),
  },
  {
    id: 'develop',
    title: 'Which edits appear in my newer photos?',
    caption: 'By capture year, AI Masks first appear in 2022, AI Denoise in 2023 and Generative Remove in 2024.',
    build: theme => showAllTicks(buildDevelopTimelineOption(SAMPLE_DEVELOP_TIMELINE, 'line', theme), 96),
  },
  {
    id: 'denoise',
    title: 'How often do I use AI Denoise at high ISO?',
    caption: 'I used AI Denoise on 49% of edited photos shot at ISO 1600 or higher in 2023–26.',
    build: theme => showAllTicks(buildSeriesOption(SHOWCASE_QUERIES.denoise.config,
      SAMPLE_DENOISE_ROWS.map(row => row.series_val === 'None' ? { ...row, series_val: 'No Denoise' } : row),
      theme), 92, 76),
  },
  {
    id: 'locations',
    title: 'How much did offline GPS lookup add?',
    caption: 'LRStat supplied a country for 499 photos, bringing the map from 18 countries to 22.',
    build: locationDonut,
  },
  {
    id: 'cameras',
    title: 'When did I start using the Sony more?',
    caption: 'The Sony overtook the Canon in 2023, with 131 photos to 43.',
    build: theme => buildSeriesOption(SHOWCASE_QUERIES.cameras.config, SAMPLE_YEAR_CAMERA_ROWS, theme),
  },
  {
    id: 'focal',
    title: 'Did I shoot wider on the Sony?',
    caption: 'Sony’s median was 35 mm to Canon’s 50 mm. At 70 mm or longer, Sony also led by share (37% vs 26%).',
    build: theme => showAllTicks(
      buildSeriesOption(SHOWCASE_QUERIES.focal.config, SAMPLE_FOCAL_BY_CAMERA_ROWS, theme), 108, 80
    ),
  },
];
