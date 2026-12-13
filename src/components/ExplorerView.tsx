import { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, Download, Table2 } from 'lucide-react';
import { EChartCard } from './EChart';
import { PanelCard } from './PanelCard';
import {
  buildHeatmapEChartOption,
  buildSeriesOption,
  ensureWorldMapRegistered,
  formatChartDataSummary,
} from '../lib/chartOptions';
import { duckdbEngine, type ExplorerRow, type HeatmapCell } from '../lib/duckdbEngine';
import type {
  ChartKind,
  DimensionKey,
  ExplorerChartConfig,
  GlobalFilters,
  MetricKey,
  SavedChart,
  SortOrder,
} from '../types/photo';

interface ExplorerViewProps {
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  seedConfig: ExplorerChartConfig | null;
  onSaveChart: (chart: SavedChart) => void;
}

const CHART_TYPES: { id: ChartKind; label: string }[] = [
  { id: 'bar', label: 'Bar (Vertical)' },
  { id: 'hbar', label: 'Bar (Horizontal)' },
  { id: 'stacked_bar', label: 'Stacked Bar (Vertical)' },
  { id: 'stacked_bar_100', label: '100% Stacked Bar (Vertical)' },
  { id: 'stacked_hbar', label: 'Stacked Bar (Horizontal)' },
  { id: 'stacked_hbar_100', label: '100% Stacked Bar (Horizontal)' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
  { id: 'pie', label: 'Donut / Pie' },
  { id: 'treemap', label: 'Treemap' },
  { id: 'heatmap', label: '2D Heatmap' },
  { id: 'world_map', label: 'World Map' },
  { id: 'table', label: 'Data Table' },
];

const DIMENSIONS: { id: DimensionKey; label: string }[] = [
  { id: 'year', label: 'Year' },
  { id: 'year_month', label: 'Year-Month' },
  { id: 'month', label: 'Month of Year' },
  { id: 'day_of_week', label: 'Day of Week' },
  { id: 'hour', label: 'Hour of Day' },
  { id: 'camera', label: 'Camera' },
  { id: 'camera_brand', label: 'Camera Brand' },
  { id: 'sensor_format', label: 'Sensor Format' },
  { id: 'camera_type', label: 'Camera Type' },
  { id: 'camera_mount', label: 'Lens Mount' },
  { id: 'crop_factor', label: 'Crop Factor' },
  { id: 'lens', label: 'Lens' },
  { id: 'lens_brand', label: 'Lens Brand' },
  { id: 'focal_length_35mm_bucket', label: 'Focal Length (35mm)' },
  { id: 'focal_length_bucket', label: 'Focal Length (Actual)' },
  { id: 'aperture_bucket', label: 'Aperture Bucket' },
  { id: 'aperture_35mm_bucket', label: 'Aperture (35mm DoF Eq.)' },
  { id: 'shutter_bucket', label: 'Shutter Speed Bucket' },
  { id: 'iso_bucket', label: 'ISO Bucket' },
  { id: 'country', label: 'Country' },
  { id: 'state', label: 'State / Region' },
  { id: 'city', label: 'City' },
  { id: 'gps_status', label: 'GPS Status' },
  { id: 'location_source', label: 'Location Source' },
  { id: 'shoot_name', label: 'Shoot / Trip Folder' },
  { id: 'root_folder', label: 'Root Folder' },
  { id: 'file_format', label: 'File Format' },
  { id: 'rating', label: 'Star Rating' },
  { id: 'pick_label', label: 'Pick Flag' },
  { id: 'color_label', label: 'Color Label' },
  { id: 'orientation', label: 'Orientation' },
  { id: 'edit_status', label: 'Edit Status' },
  { id: 'edit_state', label: 'Develop State' },
  { id: 'merge_type', label: 'Photo Merge (HDR/Pano)' },
  { id: 'retouch_type', label: 'Retouch / Generative Tool' },
  { id: 'enhance_type', label: 'AI Enhance / Denoise' },
  { id: 'white_balance', label: 'White Balance' },
  { id: 'process_version', label: 'Process Version' },
  { id: 'crop_status', label: 'Crop Status' },
  { id: 'keyword', label: 'Keyword (UNNEST)' },
  { id: 'collection', label: 'Collection (UNNEST)' },
];

const METRICS: { id: MetricKey; label: string }[] = [
  { id: 'count', label: 'Photo Count' },
  { id: 'pct', label: '% of Total' },
  { id: 'cumulative', label: 'Cumulative Count' },
  { id: 'keeper_rate', label: 'Keeper Rate (%)' },
  { id: 'avg_iso', label: 'Average ISO' },
  { id: 'median_iso', label: 'Median ISO' },
  { id: 'avg_focal_length_35mm', label: 'Average Focal Length (35mm)' },
  { id: 'avg_focal_length', label: 'Average Focal Length (Actual)' },
  { id: 'avg_crop_factor', label: 'Average Crop Factor' },
  { id: 'avg_aperture', label: 'Average Aperture (f/)' },
  { id: 'avg_aperture_35mm', label: 'Average Aperture (35mm DoF Eq.)' },
  { id: 'distinct_days', label: 'Distinct Shooting Days' },
  { id: 'total_megapixels', label: 'Total Megapixels (MP)' },
];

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
  const [config, setConfig] = useState<ExplorerChartConfig>(() => seedConfig ?? DEFAULT_CONFIG);
  const [rows, setRows] = useState<ExplorerRow[]>([]);
  const [heatCells, setHeatCells] = useState<HeatmapCell[]>([]);
  const [loading, setLoading] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveWidth, setSaveWidth] = useState<'half' | 'full'>('half');
  const [saveHeight, setSaveHeight] = useState<'half' | 'full'>('half');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  useEffect(() => {
    if (seedConfig) setConfig(seedConfig);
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

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        if (queryConfig.chartType === 'heatmap') {
          const cells = await duckdbEngine.queryHeatmap(
            queryConfig.xDim,
            queryConfig.yDim,
            queryConfig.metric,
            filters
          );
          if (!cancelled) {
            setHeatCells(cells);
            setRows(
              cells.map((c) => ({
                x_val: c.x_val,
                series_val: c.y_val,
                metric_val: c.metric_val,
                row_count: c.metric_val,
              }))
            );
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
          if (!cancelled) setRows(data);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [queryConfig, filters]);

  const xLabel = DIMENSIONS.find((d) => d.id === config.xDim)?.label ?? config.xDim;
  const yLabel = DIMENSIONS.find((d) => d.id === config.yDim)?.label ?? config.yDim;
  const mLabel = METRICS.find((m) => m.id === config.metric)?.label ?? config.metric;
  const bLabel =
    config.breakdownDim === 'none'
      ? null
      : DIMENSIONS.find((d) => d.id === config.breakdownDim)?.label ?? config.breakdownDim;

  const autoTitle =
    config.chartType === 'heatmap'
      ? `${mLabel}: ${xLabel} × ${yLabel}`
      : bLabel
        ? `${mLabel} by ${xLabel} (${bLabel})`
        : `${mLabel} by ${xLabel}`;

  const chartOption = useMemo(() => {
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
  }, [config, heatCells, rows, theme]);

  const handleExportCsv = () => {
    const header = ['x_value', 'series', 'metric_value', 'row_count'].join(',');
    const lines = rows.map((r) =>
      [
        `"${r.x_val.replace(/"/g, '""')}"`,
        `"${r.series_val.replace(/"/g, '""')}"`,
        r.metric_val,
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

  const patch = (p: Partial<ExplorerChartConfig>) => setConfig((c) => ({ ...c, ...p }));

  return (
    <div className="explorer-layout">
      <aside className="explorer-sidebar" aria-label="Chart configuration">
        <div className="form-group">
          <label>Quick Presets</label>
          <div className="preset-list">
            {STARTER_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="btn btn-sm"
                onClick={() => setConfig(p.config)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="exp-chart-type">Chart Type</label>
          <select
            id="exp-chart-type"
            value={config.chartType}
            onChange={(e) => patch({ chartType: e.target.value as ChartKind })}
          >
            {CHART_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label htmlFor="exp-x-dim">
            {config.chartType === 'heatmap' ? 'X Axis Dimension' : 'Primary Dimension (X)'}
          </label>
          <select
            id="exp-x-dim"
            value={config.xDim}
            onChange={(e) => patch({ xDim: e.target.value as DimensionKey })}
          >
            {DIMENSIONS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>

        {config.chartType === 'heatmap' ? (
          <div className="form-group">
            <label htmlFor="exp-y-dim">Y Axis Dimension</label>
            <select
              id="exp-y-dim"
              value={config.yDim}
              onChange={(e) => patch({ yDim: e.target.value as DimensionKey })}
            >
              {DIMENSIONS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="form-group">
            <label htmlFor="exp-breakdown">Breakdown / Color By</label>
            <select
              id="exp-breakdown"
              value={config.breakdownDim}
              onChange={(e) =>
                patch({ breakdownDim: e.target.value as DimensionKey | 'none' })
              }
            >
              <option value="none">None (Single Series)</option>
              {DIMENSIONS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="form-group">
          <label htmlFor="exp-metric">Metric (Y)</label>
          <select
            id="exp-metric"
            value={config.metric}
            onChange={(e) => patch({ metric: e.target.value as MetricKey })}
          >
            {METRICS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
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

        <div className="form-group">
          <label htmlFor="exp-sort">Sort Order</label>
          <select
            id="exp-sort"
            value={config.sortOrder}
            onChange={(e) => patch({ sortOrder: e.target.value as SortOrder })}
          >
            <option value="metric_desc">Metric Descending</option>
            <option value="metric_asc">Metric Ascending</option>
            <option value="dim_asc">Dimension Ascending</option>
            <option value="dim_desc">Dimension Descending</option>
          </select>
        </div>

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
                : `Top N Series / Categories (${config.topN})`}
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
                Includes top series covering {config.topPercentile ?? 90}% of shots (max 50)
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
            <select
              aria-label="Saved card width"
              value={saveWidth}
              onChange={(e) => setSaveWidth(e.target.value as 'half' | 'full')}
              style={{ flex: '1 1 110px' }}
            >
              <option value="half">Half Width</option>
              <option value="full">Full Width</option>
            </select>
            <select
              aria-label="Saved card height"
              value={saveHeight}
              onChange={(e) => setSaveHeight(e.target.value as 'half' | 'full')}
              style={{ flex: '1 1 110px' }}
            >
              <option value="half">Half Height</option>
              <option value="full">Full Height</option>
            </select>
            <button
              type="button"
              className="btn btn-primary"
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
        {config.chartType !== 'table' && (
          <EChartCard
            title={autoTitle}
            subtitle={formatChartDataSummary(config, rows, heatCells)}
            option={chartOption}
            height={saveHeight === 'full' ? 680 : 440}
            className="col-12"
            loading={loading}
            emptyMessage={rows.length === 0 && !loading ? 'No matching data' : undefined}
            headerRight={
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowTable((s) => !s)}
                >
                  <Table2 size={13} aria-hidden="true" />
                  <span>{showTable ? 'Hide Table' : 'Show Table'}</span>
                </button>
                <button type="button" className="btn btn-sm" onClick={handleExportCsv}>
                  <Download size={13} aria-hidden="true" />
                  <span>CSV</span>
                </button>
              </div>
            }
          />
        )}

        {(showTable || config.chartType === 'table') && (
          <PanelCard
            title={`${autoTitle} — Underlying Data`}
            subtitle={`${rows.length.toLocaleString()} rows`}
            headerRight={
              <button type="button" className="btn btn-sm" onClick={handleExportCsv}>
                <Download size={13} aria-hidden="true" />
                <span>Export CSV</span>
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
                  {rows.map((r, i) => (
                    <tr key={`${r.x_val}-${r.series_val}-${i}`}>
                      <td>{r.x_val}</td>
                      <td>{r.series_val}</td>
                      <td className="num">{r.metric_val.toLocaleString()}</td>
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
