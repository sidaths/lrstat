import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BarChartHorizontal,
  BookmarkPlus,
  Download,
  Grid2x2,
  PieChart,
  Table2,
  TrendingUp,
} from 'lucide-react';
import { EChartCard } from './EChart';
import { PanelCard } from './PanelCard';
import { SearchableSelectDropdown } from './SearchableSelectDropdown';
import {
  buildHeatmapEChartOption,
  buildSeriesOption,
  ensureWorldMapRegistered,
  formatChartDataSummary,
} from '../lib/chartOptions';
import { chartIssue, configureExplorer, metricIssue, supportsBreakdown } from '../lib/explorerRules';
import { explorerLimitTarget } from '../lib/sqlQueryBuilder';
import { duckdbEngine, type ExplorerRow, type HeatmapResult } from '../lib/duckdbEngine';
import {
  getPresetChartTone,
  type SelectOptionGroup,
} from '../lib/selectDropdownState';
import type {
  ChartKind,
  DimensionKey,
  ExplorerChartConfig,
  GlobalFilters,
  MetricKey,
  SavedChart,
  SavedChartHeight,
  SavedChartWidth,
  SortOrder,
} from '../types/photo';

interface ExplorerViewProps {
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  seedConfig: ExplorerChartConfig | null;
  onSaveChart: (chart: SavedChart) => void;
}

const CHART_TYPE_GROUPS: SelectOptionGroup<ChartKind>[] = [
  {
    id: 'bar',
    label: 'Bar Charts',
    options: [
      { value: 'bar', label: 'Bar (Vertical)', keywords: ['column', 'vertical'] },
      { value: 'hbar', label: 'Bar (Horizontal)', keywords: ['row', 'ranking'] },
      { value: 'stacked_bar', label: 'Stacked Bar (Vertical)', keywords: ['series', 'breakdown'] },
      { value: 'stacked_bar_100', label: '100% Stacked Bar (Vertical)', keywords: ['share', 'percent', 'mix'] },
      { value: 'stacked_hbar', label: 'Stacked Bar (Horizontal)', keywords: ['series', 'breakdown'] },
      { value: 'stacked_hbar_100', label: '100% Stacked Bar (Horizontal)', keywords: ['share', 'percent', 'mix'] },
    ],
  },
  {
    id: 'trend',
    label: 'Trend & Distribution',
    options: [
      { value: 'line', label: 'Line', keywords: ['trend', 'median', 'series'] },
      { value: 'area', label: 'Area', keywords: ['distribution', 'median', 'filled'] },
    ],
  },
  {
    id: 'spatial',
    label: 'Part-to-Whole & Spatial',
    options: [
      { value: 'pie', label: 'Donut / Pie', keywords: ['share', 'proportion', 'ring'] },
      { value: 'treemap', label: 'Treemap', keywords: ['hierarchy', 'proportion'] },
      { value: 'heatmap', label: '2D Heatmap', keywords: ['matrix', 'grid', 'x y'] },
      { value: 'world_map', label: 'World Map', keywords: ['geo', 'country', 'choropleth'] },
    ],
  },
  {
    id: 'data',
    label: 'Raw Data',
    options: [
      { value: 'table', label: 'Data Table', keywords: ['rows', 'csv', 'grid'] },
    ],
  },
];

const DIMENSION_GROUPS: SelectOptionGroup<DimensionKey>[] = [
  {
    id: 'time',
    label: 'Time & Cadence',
    options: [
      { value: 'year', label: 'Year', keywords: ['annual', 'timeline'] },
      { value: 'year_month', label: 'Year-Month', keywords: ['monthly', 'timeline'] },
      { value: 'month', label: 'Month of Year', keywords: ['seasonal', 'calendar'] },
      { value: 'day_of_week', label: 'Day of Week', keywords: ['weekday', 'weekend'] },
      { value: 'hour', label: 'Hour of Day', keywords: ['time', 'cadence', '24h'] },
    ],
  },
  {
    id: 'camera',
    label: 'Camera & Body',
    options: [
      { value: 'camera', label: 'Camera', keywords: ['body', 'model'] },
      { value: 'camera_brand', label: 'Camera Brand', keywords: ['make', 'manufacturer'] },
      { value: 'sensor_format', label: 'Sensor Format', keywords: ['full frame', 'aps-c', 'mft'] },
      { value: 'camera_type', label: 'Camera Type', keywords: ['mirrorless', 'dslr', 'phone'] },
      { value: 'camera_mount', label: 'Lens Mount', keywords: ['mount', 'ef', 'rf', 'fe'] },
      { value: 'crop_factor', label: 'Crop Factor', keywords: ['multiplier', 'sensor'] },
    ],
  },
  {
    id: 'optics',
    label: 'Lens & Optics',
    options: [
      { value: 'lens', label: 'Lens', keywords: ['glass', 'optic'] },
      { value: 'lens_brand', label: 'Lens Brand', keywords: ['sigma', 'tamron', 'zeiss'] },
      { value: 'focal_length_35mm_bucket', label: 'Focal Length (35mm)', keywords: ['wide', 'telephoto', 'equivalent'] },
      { value: 'focal_length_bucket', label: 'Focal Length (Actual)', keywords: ['mm', 'native'] },
      { value: 'aperture_bucket', label: 'Aperture Bucket', keywords: ['f-stop', 'f/', 'iris'] },
      { value: 'aperture_35mm_bucket', label: 'Aperture (35mm DoF Eq.)', keywords: ['dof', 'depth of field', 'equivalent'] },
    ],
  },
  {
    id: 'exposure',
    label: 'Exposure',
    options: [
      { value: 'shutter_bucket', label: 'Shutter Speed Bucket', keywords: ['exposure', 'seconds'] },
      { value: 'iso_bucket', label: 'ISO Bucket', keywords: ['sensitivity', 'gain'] },
    ],
  },
  {
    id: 'location',
    label: 'Location & Folders',
    options: [
      { value: 'country', label: 'Country', keywords: ['travel', 'nation', 'geo'] },
      { value: 'state', label: 'State / Region', keywords: ['province', 'geo'] },
      { value: 'city', label: 'City', keywords: ['town', 'place', 'geo'] },
      { value: 'gps_status', label: 'GPS Status', keywords: ['coordinates', 'geotag'] },
      { value: 'location_source', label: 'Location Source', keywords: ['lightroom', 'offline', 'natural earth'] },
      { value: 'shoot_name', label: 'Shoot / Trip Folder', keywords: ['trip', 'session', 'event'] },
      { value: 'root_folder', label: 'Root Folder', keywords: ['directory', 'disk', 'path'] },
    ],
  },
  {
    id: 'culling',
    label: 'Culling & File',
    options: [
      { value: 'file_format', label: 'File Format', keywords: ['raw', 'dng', 'jpeg', 'cr3'] },
      { value: 'rating', label: 'Star Rating', keywords: ['stars', 'favorite'] },
      { value: 'pick_label', label: 'Pick Flag', keywords: ['picked', 'rejected', 'flag'] },
      { value: 'color_label', label: 'Color Label', keywords: ['red', 'yellow', 'green', 'blue'] },
      { value: 'orientation', label: 'Orientation', keywords: ['portrait', 'landscape', 'square'] },
    ],
  },
  {
    id: 'develop',
    label: 'Develop & AI',
    options: [
      { value: 'edit_status', label: 'Edit Status', keywords: ['edited', 'unedited'] },
      { value: 'edit_state', label: 'Develop State', keywords: ['adjusted', 'reset', 'untouched'] },
      { value: 'merge_type', label: 'Photo Merge (HDR/Pano)', keywords: ['hdr', 'panorama', 'stitch'] },
      { value: 'retouch_type', label: 'Retouch / Generative Tool', keywords: ['heal', 'clone', 'generative'] },
      { value: 'enhance_type', label: 'AI Enhance / Denoise', keywords: ['denoise', 'super resolution'] },
      { value: 'white_balance', label: 'White Balance', keywords: ['as shot', 'custom', 'wb'] },
      { value: 'process_version', label: 'Process Version', keywords: ['pv', 'engine'] },
      { value: 'crop_status', label: 'Crop Status', keywords: ['cropped', 'uncropped', 'aspect'] },
    ],
  },
  {
    id: 'organization',
    label: 'Tags & Collections',
    options: [
      { value: 'keyword', label: 'Keyword (UNNEST)', keywords: ['tag', 'iptc'] },
      { value: 'collection', label: 'Collection (UNNEST)', keywords: ['album', 'set'] },
    ],
  },
];

const BREAKDOWN_GROUPS: SelectOptionGroup<DimensionKey | 'none'>[] = [
  {
    id: 'none',
    label: 'Series Mode',
    options: [
      { value: 'none', label: 'None (Single Series)', keywords: ['single', 'total', 'flat'] },
    ],
  },
  ...DIMENSION_GROUPS,
];

const METRIC_GROUPS: SelectOptionGroup<MetricKey>[] = [
  {
    id: 'volume',
    label: 'Volume & Activity',
    options: [
      { value: 'count', label: 'Photo Count', keywords: ['total', 'shots', 'number'] },
      { value: 'pct', label: '% of Total', keywords: ['percent', 'share', 'ratio'] },
      { value: 'cumulative', label: 'Cumulative Count', keywords: ['running total', 'growth'] },
      { value: 'distinct_days', label: 'Distinct Shooting Days', keywords: ['active days', 'calendar'] },
      { value: 'total_megapixels', label: 'Total Megapixels (MP)', keywords: ['resolution', 'pixels'] },
    ],
  },
  {
    id: 'culling',
    label: 'Culling & Quality',
    options: [
      { value: 'keeper_rate', label: 'Keeper Rate (%)', keywords: ['pick', 'selection', 'rate'] },
    ],
  },
  {
    id: 'exif',
    label: 'Exposure & Optics',
    options: [
      { value: 'avg_iso', label: 'Average ISO', keywords: ['sensitivity', 'mean'] },
      { value: 'median_iso', label: 'Median ISO', keywords: ['sensitivity', 'middle'] },
      { value: 'avg_focal_length_35mm', label: 'Average Focal Length (35mm)', keywords: ['equivalent', 'mm'] },
      { value: 'avg_focal_length', label: 'Average Focal Length (Actual)', keywords: ['native', 'mm'] },
      { value: 'avg_crop_factor', label: 'Average Crop Factor', keywords: ['sensor', 'multiplier'] },
      { value: 'avg_aperture', label: 'Average Aperture (f/)', keywords: ['f-stop', 'actual'] },
      { value: 'avg_aperture_35mm', label: 'Average Aperture (35mm DoF Eq.)', keywords: ['dof', 'equivalent'] },
    ],
  },
];

const SORT_ORDER_GROUPS: SelectOptionGroup<SortOrder>[] = [
  {
    id: 'metric',
    label: 'By Metric Value',
    options: [
      { value: 'metric_desc', label: 'Metric Descending', keywords: ['highest', 'top'] },
      { value: 'metric_asc', label: 'Metric Ascending', keywords: ['lowest', 'bottom'] },
    ],
  },
  {
    id: 'dimension',
    label: 'By Dimension Order',
    options: [
      { value: 'dim_asc', label: 'Dimension Ascending', keywords: ['chronological', 'a-z', 'ascending'] },
      { value: 'dim_desc', label: 'Dimension Descending', keywords: ['reverse', 'z-a', 'newest'] },
    ],
  },
];

const SAVE_WIDTH_GROUPS: SelectOptionGroup<SavedChartWidth>[] = [
  {
    id: 'width',
    label: 'Card Width',
    options: [
      { value: 'third', label: '1/3 Width' },
      { value: 'half', label: '1/2 Width' },
      { value: 'two_thirds', label: '2/3 Width' },
      { value: 'full', label: 'Full Width' },
    ],
  },
];

const SAVE_HEIGHT_GROUPS: SelectOptionGroup<SavedChartHeight>[] = [
  {
    id: 'height',
    label: 'Card Height',
    options: [
      { value: 'half', label: 'Half Height' },
      { value: 'full', label: 'Full Height' },
    ],
  },
];

const DIMENSION_LABELS = new Map<DimensionKey, string>(
  DIMENSION_GROUPS.flatMap((g) => g.options.map((o) => [o.value, o.label]))
);

const METRIC_LABELS = new Map<MetricKey, string>(
  METRIC_GROUPS.flatMap((g) => g.options.map((o) => [o.value, o.label]))
);

function renderPresetIcon(chartType: ChartKind) {
  switch (chartType) {
    case 'heatmap':
      return <Grid2x2 size={11} aria-hidden="true" />;
    case 'hbar':
    case 'stacked_hbar':
    case 'stacked_hbar_100':
      return <BarChartHorizontal size={11} aria-hidden="true" />;
    case 'line':
    case 'area':
      return <TrendingUp size={11} aria-hidden="true" />;
    case 'pie':
    case 'treemap':
    case 'world_map':
      return <PieChart size={11} aria-hidden="true" />;
    case 'table':
      return <Table2 size={11} aria-hidden="true" />;
    default:
      return <BarChart3 size={11} aria-hidden="true" />;
  }
}

const STARTER_PRESETS: { label: string; config: ExplorerChartConfig }[] = [
  {
    label: 'Cameras / Year (100%)',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'camera',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Lenses / Year',
    config: {
      chartType: 'stacked_bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'lens',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Lens Brands / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'lens_brand',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Crop Factor / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'crop_factor',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Sensor Format / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'sensor_format',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Lens Mount / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'camera_mount',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Day × Hour Heatmap',
    config: {
      chartType: 'heatmap',
      xDim: 'hour',
      yDim: 'day_of_week',
      breakdownDim: 'none',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Keeper Rate by Lens',
    config: {
      chartType: 'hbar',
      xDim: 'lens',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'keeper_rate',
      topN: 15,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Countries by Year',
    config: {
      chartType: 'stacked_bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'country',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'GPS Coverage / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'gps_status',
      metric: 'count',
      topN: 5,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Process Version / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'process_version',
      metric: 'count',
      topN: 8,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Retouch Tools',
    config: {
      chartType: 'hbar',
      xDim: 'retouch_type',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 10,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
];

const DEFAULT_CONFIG: ExplorerChartConfig = STARTER_PRESETS[0].config;

export function ExplorerView({
  filters,
  theme,
  seedConfig,
  onSaveChart,
}: ExplorerViewProps) {
  const [config, setConfig] = useState<ExplorerChartConfig>(() => configureExplorer(seedConfig ?? DEFAULT_CONFIG));
  const [rows, setRows] = useState<ExplorerRow[]>([]);
  const [heatCells, setHeatCells] = useState<HeatmapResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveWidth, setSaveWidth] = useState<SavedChartWidth>('half');
  const [saveHeight, setSaveHeight] = useState<SavedChartHeight>('half');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  useEffect(() => {
    if (seedConfig) setConfig(configureExplorer(seedConfig));
  }, [seedConfig]);

  const queryConfig = useMemo<ExplorerChartConfig>(
    () => ({
      chartType: config.chartType,
      xDim: config.xDim,
      yDim: config.yDim,
      breakdownDim: config.breakdownDim,
      metric: config.metric,
      topN: config.topN,
      topMode: config.topMode,
      topPercentile: config.topPercentile,
      sortOrder: config.sortOrder,
      hideUnknown: config.hideUnknown,
    }),
    [
      config.chartType,
      config.xDim,
      config.yDim,
      config.breakdownDim,
      config.metric,
      config.topN,
      config.topMode,
      config.topPercentile,
      config.sortOrder,
      config.hideUnknown,
    ]
  );

  const issue = chartIssue(queryConfig);
  useEffect(() => {
    if (issue) {
      setLoading(false);
      setRows([]);
      setHeatCells([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        if (queryConfig.chartType === 'heatmap') {
          const cells = await duckdbEngine.queryHeatmap(
            queryConfig.xDim,
            queryConfig.yDim,
            queryConfig.metric,
            filters,
            queryConfig.hideUnknown
          );
          if (!cancelled) {
            setHeatCells(cells);
            setRows([]);
          }
        } else {
          const data =
            queryConfig.chartType === 'world_map'
              ? (
                  await Promise.all([
                    duckdbEngine.queryExplorer(queryConfig, filters),
                    ensureWorldMapRegistered(),
                  ])
                )[0]
              : await duckdbEngine.queryExplorer(queryConfig, filters);
          if (!cancelled) {
            setRows(data);
            setHeatCells([]);
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [queryConfig, filters, issue]);

  const limitTarget = config.metric === 'cumulative' && config.breakdownDim === 'none'
    ? null : explorerLimitTarget(config);
  const metrics = METRIC_GROUPS.map(group => ({
    ...group,
    options: group.options.map(option => {
      const reason = metricIssue(config, option.value);
      return reason ? { ...option, disabled: true, description: reason } : option;
    }),
  }));
  const xLabel = DIMENSION_LABELS.get(config.xDim) ?? config.xDim;
  const yLabel = DIMENSION_LABELS.get(config.yDim) ?? config.yDim;
  const mLabel = METRIC_LABELS.get(config.metric) ?? config.metric;
  const bLabel =
    config.breakdownDim === 'none'
      ? null
      : DIMENSION_LABELS.get(config.breakdownDim) ?? config.breakdownDim;

  const autoTitle =
    config.chartType === 'heatmap'
      ? `${mLabel}: ${xLabel} × ${yLabel}`
      : bLabel
        ? `${mLabel} by ${xLabel} (${bLabel})`
        : `${mLabel} by ${xLabel}`;

  const chartOption = useMemo(() => {
    if (issue) return {};
    if (config.chartType === 'heatmap') {
      return buildHeatmapEChartOption(
        heatCells,
        theme,
        undefined,
        undefined,
        undefined,
        config.colorScale
      );
    }
    if (config.chartType === 'table') return {};
    return buildSeriesOption(config, rows, theme);
  }, [config, heatCells, rows, theme, issue]);

  const tableRows = useMemo(
    () => config.chartType === 'heatmap'
      ? heatCells.map(({ x_val, y_val, metric_val, row_count }) => ({
          x_val, series_val: y_val, metric_val, row_count,
        }))
      : rows,
    [config.chartType, heatCells, rows]
  );

  const handleExportCsv = () => {
    const header = ['x_value', 'series', 'metric_value', 'row_count'].join(',');
    const lines = tableRows.map((r) =>
      [
        `"${r.x_val.replace(/"/g, '""')}"`,
        `"${r.series_val.replace(/"/g, '""')}"`,
        r.metric_val ?? '',
        r.row_count,
      ].join(',')
    );
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lrstat-${config.xDim}-${config.metric}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSave = () => {
    const title = saveTitle.trim() || autoTitle;
    onSaveChart({
      id: `chart-${Date.now()}`,
      title,
      width: saveWidth,
      height: saveHeight,
      config: { ...config },
      createdAt: new Date().toISOString(),
    });
    setSaveTitle('');
    setSaveNotice(`Saved "${title}" to Custom Board`);
    setTimeout(() => setSaveNotice(null), 3000);
  };

  const patch = (p: Partial<ExplorerChartConfig>) => setConfig((c) => configureExplorer({ ...c, ...p }));

  return (
    <div className="explorer-layout">
      <aside className="explorer-sidebar" aria-label="Chart configuration">
        <div className="form-group">
          <label>Quick Presets</label>
          <div className="preset-list">
            {STARTER_PRESETS.map((p) => {
              const isActive =
                config.chartType === p.config.chartType &&
                config.xDim === p.config.xDim &&
                config.yDim === p.config.yDim &&
                config.breakdownDim === p.config.breakdownDim &&
                config.metric === p.config.metric &&
                config.sortOrder === p.config.sortOrder;
              return (
                <button
                  key={p.label}
                  type="button"
                  className={`preset-chip${isActive ? ' is-active' : ''}`}
                  data-tone={getPresetChartTone(p.config.chartType)}
                  aria-pressed={isActive}
                  onClick={() => setConfig(p.config)}
                >
                  {renderPresetIcon(p.config.chartType)}
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="exp-chart-type">Chart Type</label>
          <SearchableSelectDropdown
            id="exp-chart-type"
            ariaLabel="Chart Type"
            groups={CHART_TYPE_GROUPS}
            value={config.chartType}
            searchPlaceholder="Search chart types..."
            popoverWidth={330}
            onChange={(chartType) => patch({ chartType })}
          />
        </div>

        {config.chartType !== 'world_map' ? (
          <div className="form-group">
            <label htmlFor="exp-x-dim">
              {config.chartType === 'heatmap' ? 'X Axis Dimension' : 'Primary Dimension (X)'}
            </label>
            <SearchableSelectDropdown
              id="exp-x-dim"
              ariaLabel={config.chartType === 'heatmap' ? 'X Axis Dimension' : 'Primary Dimension (X)'}
              groups={DIMENSION_GROUPS}
              value={config.xDim}
              searchPlaceholder="Search dimensions..."
              popoverWidth={340}
              onChange={(xDim) => patch({ xDim })}
            />
          </div>
        ) : <span>Dimension · Country</span>}

        {config.chartType === 'heatmap' ? (
          <div className="form-group">
            <label htmlFor="exp-y-dim">Y Axis Dimension</label>
            <SearchableSelectDropdown
              id="exp-y-dim"
              ariaLabel="Y Axis Dimension"
              groups={DIMENSION_GROUPS}
              value={config.yDim}
              searchPlaceholder="Search dimensions..."
              popoverWidth={340}
              onChange={(yDim) => patch({ yDim })}
            />
          </div>
        ) : supportsBreakdown(config.chartType) && (
          <div className="form-group">
            <label htmlFor="exp-breakdown">Breakdown / Color By</label>
            <SearchableSelectDropdown
              id="exp-breakdown"
              ariaLabel="Breakdown / Color By"
              groups={BREAKDOWN_GROUPS}
              value={config.breakdownDim}
              searchPlaceholder="Search breakdown dimensions..."
              popoverWidth={340}
              onChange={(breakdownDim) => patch({ breakdownDim })}
            />
          </div>
        )}

        <div className="form-group">
          <label htmlFor="exp-metric">Metric (Y)</label>
          <SearchableSelectDropdown
            id="exp-metric"
            ariaLabel="Metric (Y)"
            groups={metrics}
            value={config.metric}
            searchPlaceholder="Search metrics..."
            popoverWidth={340}
            onChange={(metric) => patch({ metric })}
          />
        </div>

        {(config.chartType === 'heatmap' || config.chartType === 'world_map') && (
          <div className="form-group">
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <label>Color Scaling</label>
              <div className="segmented" role="group" aria-label="Color scaling mode">
                <button
                  type="button"
                  aria-pressed={config.colorScale !== 'linear'}
                  onClick={() => patch({ colorScale: 'adaptive' })}
                >
                  Adaptive
                </button>
                <button
                  type="button"
                  aria-pressed={config.colorScale === 'linear'}
                  onClick={() => patch({ colorScale: 'linear' })}
                >
                  Linear
                </button>
              </div>
            </div>
          </div>
        )}

        {config.chartType !== 'heatmap' && config.chartType !== 'world_map' && (
          <div className="form-group">
            <label htmlFor="exp-sort">Sort Order</label>
            <SearchableSelectDropdown
              id="exp-sort"
              ariaLabel="Sort Order"
              groups={config.metric === 'cumulative' ? [SORT_ORDER_GROUPS[1]] : SORT_ORDER_GROUPS}
              value={config.sortOrder}
              searchPlaceholder="Search sort orders..."
              popoverWidth={310}
              onChange={(sortOrder) => patch({ sortOrder })}
            />
          </div>
        )}

        {limitTarget && (
          <div className="form-group">
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <label htmlFor="exp-topn">
                {config.topMode === 'percentile'
                  ? `Top Percentile (${config.topPercentile ?? 90}%, max 50)`
                  : `Top N ${limitTarget} (${config.topN})`}
              </label>
              <div className="segmented" role="group" aria-label="Series limit mode">
                <button
                  type="button"
                  aria-pressed={config.topMode !== 'percentile'}
                  onClick={() => patch({ topMode: 'count' })}
                >
                  Top N
                </button>
                <button
                  type="button"
                  aria-pressed={config.topMode === 'percentile'}
                  onClick={() =>
                    patch({
                      topMode: 'percentile',
                      topPercentile: config.topPercentile ?? 90,
                    })
                  }
                >
                  Percentile
                </button>
              </div>
            </div>
            {config.topMode === 'percentile' ? (
              <>
                <input
                  id="exp-topn"
                  type="range"
                  min={50}
                  max={99}
                  step={1}
                  value={config.topPercentile ?? 90}
                  onChange={(e) => patch({ topPercentile: Number(e.target.value) })}
                />
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Includes top {limitTarget} covering {config.topPercentile ?? 90}% of shots (max 50)
                </span>
              </>
            ) : (
              <input
                id="exp-topn"
                type="range"
                min={3}
                max={50}
                value={config.topN}
                onChange={(e) => patch({ topN: Number(e.target.value) })}
              />
            )}
          </div>
        )}

        <label className="filter-toggle">
          <input
            type="checkbox"
            checked={config.hideUnknown}
            onChange={(e) => patch({ hideUnknown: e.target.checked })}
          />
          <span>Hide Unknown / Empty</span>
        </label>

        <hr style={{ border: 0, borderBlockStart: '1px solid var(--border-subtle)', inlineSize: '100%' }} />

        <div className="form-group">
          <label htmlFor="exp-save-title">Save to Custom Board</label>
          <input
            id="exp-save-title"
            type="text"
            placeholder={autoTitle}
            value={saveTitle}
            onChange={(e) => setSaveTitle(e.target.value)}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBlockStart: 4 }}>
            <div style={{ flex: '1 1 130px', minInlineSize: 0 }}>
              <SearchableSelectDropdown
                id="exp-save-width"
                ariaLabel="Saved card width"
                groups={SAVE_WIDTH_GROUPS}
                value={saveWidth}
                searchable={false}
                popoverWidth={180}
                onChange={setSaveWidth}
              />
            </div>
            <div style={{ flex: '1 1 130px', minInlineSize: 0 }}>
              <SearchableSelectDropdown
                id="exp-save-height"
                ariaLabel="Saved card height"
                groups={SAVE_HEIGHT_GROUPS}
                value={saveHeight}
                searchable={false}
                popoverWidth={180}
                onChange={setSaveHeight}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={Boolean(issue)}
              onClick={handleSave}
              style={{ flex: '1 0 100%' }}
            >
              <BookmarkPlus size={14} aria-hidden="true" />
              <span>Save</span>
            </button>
          </div>
          {saveNotice && (
            <span style={{ fontSize: 12, color: 'var(--success)' }}>{saveNotice}</span>
          )}
        </div>
      </aside>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minInlineSize: 0 }}>
        {issue && <div className="error-banner" role="status">{issue}</div>}
        {!issue && config.chartType !== 'table' && (
          <EChartCard
            title={autoTitle}
            subtitle={formatChartDataSummary(config, rows, heatCells)}
            option={chartOption}
            height={saveHeight === 'full' ? 680 : 440}
            className="col-12"
            loading={loading}
            emptyMessage={tableRows.length === 0 && !loading ? 'No matching data' : undefined}
            headerRight={
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className={`btn btn-ghost btn-sm${showTable ? ' is-active' : ''}`}
                  onClick={() => setShowTable((s) => !s)}
                  aria-pressed={showTable}
                  title={showTable ? 'Hide data table' : 'Show data table'}
                  aria-label={showTable ? 'Hide underlying data table' : 'Show underlying data table'}
                >
                  <Table2 size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={loading}
                  onClick={handleExportCsv}
                  title="Download CSV"
                  aria-label="Download underlying data as CSV"
                >
                  <Download size={14} aria-hidden="true" />
                </button>
              </div>
            }
          />
        )}

        {!issue && (showTable || config.chartType === 'table') && (
          <PanelCard
            title={`${autoTitle} — Underlying Data`}
            subtitle={`${tableRows.length.toLocaleString()} rows`}
            headerRight={
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={loading}
                onClick={handleExportCsv}
                title="Download CSV"
                aria-label="Download underlying data as CSV"
              >
                <Download size={14} aria-hidden="true" />
              </button>
            }
          >
            <div className="table-wrap" style={{ maxBlockSize: 420 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{xLabel}</th>
                    <th>{config.chartType === 'heatmap' ? yLabel : bLabel ?? 'Series'}</th>
                    <th className="num">{mLabel}</th>
                    <th className="num">Photo Count</th>
                  </tr>
                </thead>
                <tbody>
                  {tableRows.map((r, i) => (
                    <tr key={`${r.x_val}-${r.series_val}-${i}`}>
                      <td>{r.x_val}</td>
                      <td>{r.series_val}</td>
                      <td className="num">{r.metric_val?.toLocaleString() ?? '—'}</td>
                      <td className="num">{r.row_count.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>
        )}
      </div>
    </div>
  );
}
