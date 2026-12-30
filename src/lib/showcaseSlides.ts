import type { ResolvedTheme } from '../types/photo';
import {
  buildCountryMapData, buildCountryMapOption, buildGpsClusterOption, buildHeatmapEChartOption, buildSeriesOption,
  getThemeColors,
} from './chartOptions';
import type { ExplorerRow } from './duckdbEngine';
import { buildDevelopTimelineOption } from './developTimeline';
import type { EChartsOption } from './echartsCore';
import { DEFAULT_ECHARTS_WORLD_ZOOM, ECHARTS_MERCATOR_WORLD_CENTER } from './gpsMapUtils';
import {
  SAMPLE_BATCH_ROWS,
  SAMPLE_CAMERA_EXPORT_RATE_ROWS,
  SAMPLE_CAMERA_EXPORT_ROWS,
  SAMPLE_CAPTURE_YEAR_ROWS,
  SAMPLE_COUNTRY_ROWS,
  SAMPLE_DENOISE_ROWS,
  SAMPLE_DEVELOP_TIMELINE,
  SAMPLE_EDIT_YEAR_ROWS,
  SAMPLE_EXPORT_YEAR_ROWS,
  SAMPLE_FIRST_EXPORT_ROWS,
  SAMPLE_FOCAL_BY_CAMERA_ROWS,
  SAMPLE_GPS_POINTS,
  SAMPLE_HOUR_ROWS,
  SAMPLE_ISO_BY_HOUR_CELLS,
  SAMPLE_KEYWORD_PICK_ROWS,
  SAMPLE_LENS_USE_ROWS,
  SAMPLE_OVERVIEW_CAMERA_ROWS,
  SAMPLE_PICK_ROWS,
} from './sampleShowcaseData';
import { buildScatterOption } from './scatter';
import { SHOWCASE_CLUSTERS, SHOWCASE_DEVELOP, SHOWCASE_QUERIES, showcaseExplorerConfig } from './showcaseQueries';
import { createNavigation, formatHash } from './urlState';

export const SHOWCASE_MAP = 'showcase-world';

type SlideId = keyof typeof SHOWCASE_QUERIES | 'clusters' | 'develop';
interface ShowcaseStory {
  title: string;
  caption: string;
  views?: readonly { id: string; label: string }[];
  defaultViewId?: string;
}

export type ShowcaseSlide = ShowcaseStory & (
  | {
      id: Exclude<SlideId, 'batch'>;
      build: (theme: ResolvedTheme, viewId?: string, compact?: boolean) => EChartsOption;
    }
  | { id: 'batch' }
);

export function showcaseHref(id: ShowcaseSlide['id'], viewId?: string): string {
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
    state.explorer = showcaseExplorerConfig(id, viewId);
  }
  return formatHash(state);
}

// Short names fit on phones. Explorer and CSVs retain the catalogue values.
function relabel(rows: ExplorerRow[], names: Record<string, string>) {
  return rows.map(row => ({ ...row, x_val: names[row.x_val] ?? row.x_val }));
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

function cameraExports(theme: ResolvedTheme, viewId?: string): EChartsOption {
  const config = showcaseExplorerConfig('exports', viewId);
  const rate = config.metric === 'recorded_export_rate';
  const rows = rate ? SAMPLE_CAMERA_EXPORT_RATE_ROWS : SAMPLE_CAMERA_EXPORT_ROWS;
  const option = buildSeriesOption(config, relabel(rows, { 'Canon EOS 5D Mark IV': 'Canon 5D IV' }), theme);
  const bars = Array.isArray(option.series) && option.series[0];
  if (bars && bars.type === 'bar') {
    bars.label = {
      show: true, position: 'right', color: getThemeColors(theme).text, fontWeight: 600,
      formatter: rate ? '{c}%' : '{c}',
    };
    // Leave space for the values at the end of the longest bar.
    option.grid = { ...option.grid, right: 54 };
  }
  return option;
}

function keywords(theme: ResolvedTheme, compact = false): EChartsOption {
  const { config } = SHOWCASE_QUERIES.keywords;
  // The treemap's small cells clip full keyword names on phones.
  const option = buildSeriesOption(
    compact ? { ...config, chartType: 'hbar' } : config, SAMPLE_KEYWORD_PICK_ROWS, theme,
  );
  if (!compact) return option;
  const bars = Array.isArray(option.series) && option.series[0];
  if (bars && bars.type === 'bar') {
    bars.label = { show: true, position: 'right', color: getThemeColors(theme).text, formatter: '{c}' };
    option.grid = { ...option.grid, right: 32 };
  }
  return option;
}

function lensScatter(theme: ResolvedTheme): EChartsOption {
  const option = buildScatterOption(SHOWCASE_QUERIES.lenses.config, SAMPLE_LENS_USE_ROWS, theme);
  const points = Array.isArray(option.series) && option.series[0];
  if (!points || points.type !== 'scatter' || !Array.isArray(points.data)) return option;
  const colors = getThemeColors(theme);
  for (const point of points.data) {
    if (!point || typeof point !== 'object' || Array.isArray(point) || !('name' in point) || !point.name) continue;
    const fujinon = point.name === 'Fujinon 23mm f/2';
    if (fujinon || point.name === 'Sigma 85mm F1.4 DG HSM Art') {
      point.label = {
        show: true, formatter: fujinon ? 'Fujinon 23 mm' : 'Sigma 85 mm',
        position: fujinon ? 'top' : 'right',
        align: fujinon ? 'right' : 'left',
        offset: fujinon ? [5, -6] : [2, 0],
        color: colors.text, backgroundColor: colors.surface, padding: [2, 4], borderRadius: 3,
      };
    }
  }
  return option;
}

function annualActivity(theme: ResolvedTheme, viewId?: string): EChartsOption {
  const config = showcaseExplorerConfig('edits', viewId);
  const rows = config.metric === 'count' ? SAMPLE_CAPTURE_YEAR_ROWS
    : config.metric === 'export_events' ? SAMPLE_EXPORT_YEAR_ROWS : SAMPLE_EDIT_YEAR_ROWS;
  return showAllTicks(buildSeriesOption(config, rows, theme), 48);
}

const sharpeningWithoutBatches = SAMPLE_BATCH_ROWS.reduce((sum, row) => sum + row.outsideBatches, 0);
const sharpeningWithBatches = SAMPLE_BATCH_ROWS.reduce((sum, row) => sum + row.includingBatches, 0);

// Only mounted cards build chart options. The static rows are generated
// with the same filters and metrics as their live sample views.
export const SHOWCASE_SLIDES: readonly ShowcaseSlide[] = [
  {
    id: 'hour',
    title: 'When do I take the most photos?',
    caption: 'The busiest hour starts at 18:00, with 396 photos. There’s a smaller peak at 07:00.',
    build: theme => showAllTicks(
      buildSeriesOption(SHOWCASE_QUERIES.hour.config, SAMPLE_HOUR_ROWS, theme), 48, 42
    ),
  },
  {
    id: 'picks',
    title: 'At 50 mm, which lens had the higher pick rate?',
    caption: 'On the Canon 5D Mark IV, I picked 59 of 178 prime shots (33%) and 4 of 55 zoom shots (7%).',
    build: theme => buildSeriesOption(SHOWCASE_QUERIES.picks.config, relabel(SAMPLE_PICK_ROWS, {
      'EF 50mm f/1.2L USM': '50 mm prime',
      'EF 24-70mm f/2.8L II USM': '24–70 zoom',
    }), theme),
  },
  {
    id: 'denoise',
    title: 'How often do I use AI Denoise at high ISO?',
    caption: 'Of 352 edited photos shot at ISO 1600 or higher in 2023–26, 173 used Denoise (49%).',
    build: theme => showAllTicks(
      buildSeriesOption(SHOWCASE_QUERIES.denoise.config, SAMPLE_DENOISE_ROWS, theme), 120, 94
    ),
  },
  {
    id: 'exports',
    title: 'Which camera led on exports?',
    caption: 'Counting repeat exports, Canon led 377 to 302. Sony had the higher share of photos with a recorded export.',
    views: [{ id: 'exports', label: 'Exports' }, { id: 'rate', label: 'Export rate' }],
    defaultViewId: 'exports',
    build: cameraExports,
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
    id: 'keywords',
    title: 'Which keywords appear on the most picks?',
    caption: 'Golden hour leads with 88 picks. Architecture and mountains share second place with 83 each.',
    build: (theme, _viewId, compact) => keywords(theme, compact),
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
    id: 'lenses',
    title: 'Did my most-used lens have the highest pick rate?',
    caption: 'I used the Fujinon 23 mm on 512 days and picked 25% of its photos. The Sigma 85 mm saw 82 days and 42% picks.',
    build: lensScatter,
  },
  {
    id: 'focal',
    title: 'Did I shoot wider on the Sony?',
    caption: 'The Sony median was 35 mm and the Canon median was 50 mm, both in 35 mm equivalents.',
    build: theme => showAllTicks(
      buildSeriesOption(SHOWCASE_QUERIES.focal.config, SAMPLE_FOCAL_BY_CAMERA_ROWS, theme), 116, 80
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
    id: 'develop',
    title: 'Which edits appear in my newer photos?',
    caption: 'By capture year, AI Masks first appear in 2022, AI Denoise in 2023 and Generative Remove in 2024.',
    build: theme => showAllTicks(buildDevelopTimelineOption(SAMPLE_DEVELOP_TIMELINE, 'line', theme), 96),
  },
  {
    id: 'edits',
    title: 'Did I shoot and edit most in the same year?',
    caption: 'Captures peaked in 2024 with 589 photos. Recorded Develop actions peaked a year later at 3,209.',
    views: [
      { id: 'photos', label: 'Photos' },
      { id: 'edits', label: 'Edits (UTC)' },
      { id: 'exports', label: 'Exports (UTC)' },
    ],
    defaultViewId: 'edits',
    build: annualActivity,
  },
  {
    id: 'first',
    title: 'How long until the first recorded export?',
    caption: 'The median was three calendar days for 2023 captures and two for 2024. Compare London, Tokyo and Vík in By Shoot.',
    build: theme => showAllTicks(buildSeriesOption(SHOWCASE_QUERIES.first.config, SAMPLE_FIRST_EXPORT_ROWS, theme), 48),
  },
  {
    id: 'batch',
    title: 'What changes when I include likely batch edits?',
    caption: `With likely batches included, Sharpening rises from ${sharpeningWithoutBatches.toLocaleString('en-US')} ` +
      `to ${sharpeningWithBatches.toLocaleString('en-US')} photos.`,
    views: [{ id: 'include', label: 'Include likely batches' }, { id: 'exclude', label: 'Exclude likely batches' }],
    defaultViewId: 'include',
  },
];
