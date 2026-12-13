import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  Compass,
  Sparkles,
  Trash2,
} from 'lucide-react';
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
  DimensionKey,
  ExplorerChartConfig,
  GlobalFilters,
  MetricKey,
  SavedChart,
} from '../types/photo';

export interface CustomDashboardViewProps {
  charts: SavedChart[];
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  onUpdateCharts: (next: SavedChart[]) => void;
  onEditInExplorer: (config: ExplorerChartConfig) => void;
}

const DIMENSION_LABELS: Record<DimensionKey, string> = {
  year: 'Year',
  year_month: 'Year-Month',
  month: 'Month',
  day_of_week: 'Day of Week',
  hour: 'Hour',
  camera: 'Camera',
  camera_brand: 'Camera Brand',
  sensor_format: 'Sensor Format',
  camera_type: 'Camera Type',
  camera_mount: 'Lens Mount',
  crop_factor: 'Crop Factor',
  lens: 'Lens',
  lens_brand: 'Lens Brand',
  focal_length_35mm_bucket: 'Focal Length (35mm)',
  focal_length_bucket: 'Focal Length (Actual)',
  aperture_bucket: 'Aperture',
  aperture_35mm_bucket: 'Aperture (35mm DoF Eq.)',
  shutter_bucket: 'Shutter Speed',
  iso_bucket: 'ISO',
  country: 'Country',
  state: 'State / Region',
  city: 'City',
  gps_status: 'GPS Status',
  location_source: 'Location Source',
  shoot_name: 'Shoot / Trip',
  root_folder: 'Root Folder',
  file_format: 'File Format',
  rating: 'Rating',
  pick_label: 'Pick Flag',
  color_label: 'Color Label',
  orientation: 'Orientation',
  edit_status: 'Edit Status',
  edit_state: 'Develop State',
  merge_type: 'Photo Merge',
  retouch_type: 'Retouch Tool',
  enhance_type: 'AI Enhance',
  white_balance: 'White Balance',
  process_version: 'Process Version',
  crop_status: 'Crop Status',
  keyword: 'Keyword',
  collection: 'Collection',
};

const METRIC_LABELS: Record<MetricKey, string> = {
  count: 'Photo Count',
  pct: '% of Total',
  cumulative: 'Cumulative Count',
  keeper_rate: 'Keeper Rate (%)',
  avg_iso: 'Average ISO',
  median_iso: 'Median ISO',
  avg_focal_length_35mm: 'Avg Focal Length (35mm)',
  avg_focal_length: 'Avg Focal Length (Actual)',
  avg_crop_factor: 'Avg Crop Factor',
  avg_aperture: 'Avg Aperture (f/)',
  avg_aperture_35mm: 'Avg Aperture (35mm DoF Eq.)',
  distinct_days: 'Shooting Days',
  total_megapixels: 'Total Megapixels (MP)',
};

interface SavedChartCardProps {
  chart: SavedChart;
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  isFirst: boolean;
  isLast: boolean;
  onToggleWidth: () => void;
  onToggleHeight: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
  onEditInExplorer: (config: ExplorerChartConfig) => void;
}

function SavedChartCard({
  chart,
  filters,
  theme,
  isFirst,
  isLast,
  onToggleWidth,
  onToggleHeight,
  onMoveUp,
  onMoveDown,
  onDelete,
  onEditInExplorer,
}: SavedChartCardProps) {
  const [rows, setRows] = useState<ExplorerRow[]>([]);
  const [heatCells, setHeatCells] = useState<HeatmapCell[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { config } = chart;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        if (config.chartType === 'heatmap') {
          const cells = await duckdbEngine.queryHeatmap(
            config.xDim,
            config.yDim,
            config.metric,
            filters
          );
          if (!cancelled) {
            setHeatCells(cells);
            setRows([]);
          }
        } else {
          const data =
            config.chartType === 'world_map'
              ? (
                  await Promise.all([
                    duckdbEngine.queryExplorer(config, filters),
                    ensureWorldMapRegistered(),
                  ])
                )[0]
              : await duckdbEngine.queryExplorer(config, filters);
          if (!cancelled) {
            setRows(data);
            setHeatCells([]);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Query failed');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [config, filters]);

  const xLabel = DIMENSION_LABELS[config.xDim];
  const mLabel = METRIC_LABELS[config.metric];
  const bLabel =
    config.breakdownDim === 'none' ? null : DIMENSION_LABELS[config.breakdownDim];

  const subtitle = `${mLabel} · ${formatChartDataSummary(config, rows, heatCells)}`;

  const isFullHeight = chart.height === 'full';
  const cardHeight = isFullHeight ? 700 : 340;
  const gridClass = `${chart.width === 'full' ? 'col-12' : 'col-6'}${isFullHeight ? ' row-2' : ''}`;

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
    if (config.chartType === 'table') {
      return {};
    }
    return buildSeriesOption(config, rows, theme);
  }, [config, heatCells, rows, theme]);

  const headerButtons = (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onToggleWidth}
        title={chart.width === 'full' ? 'Switch to half width' : 'Switch to full width'}
        aria-label={
          chart.width === 'full'
            ? `Switch ${chart.title} to half width`
            : `Switch ${chart.title} to full width`
        }
      >
        <ArrowLeftRight size={13} aria-hidden="true" />
        <span>{chart.width === 'full' ? 'W: Full' : 'W: Half'}</span>
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onToggleHeight}
        title={isFullHeight ? 'Switch to half height' : 'Switch to full height'}
        aria-label={
          isFullHeight
            ? `Switch ${chart.title} to half height`
            : `Switch ${chart.title} to full height`
        }
      >
        <ArrowUpDown size={13} aria-hidden="true" />
        <span>{isFullHeight ? 'H: Full' : 'H: Half'}</span>
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onMoveUp}
        disabled={isFirst}
        title="Move up / left"
        aria-label={`Move ${chart.title} up`}
      >
        <ArrowUp size={13} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onMoveDown}
        disabled={isLast}
        title="Move down / right"
        aria-label={`Move ${chart.title} down`}
      >
        <ArrowDown size={13} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onDelete}
        title="Remove chart"
        aria-label={`Delete ${chart.title}`}
      >
        <Trash2 size={13} aria-hidden="true" />
      </button>
    </>
  );

  if (config.chartType === 'table') {
    return (
      <PanelCard
        className={gridClass}
        title={chart.title}
        subtitle={subtitle}
        headerRight={
          <>
            {headerButtons}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onEditInExplorer(config)}
              title="Open in Chart Explorer"
              aria-label={`Open ${chart.title} in Chart Explorer`}
            >
              <Compass size={14} aria-hidden="true" />
            </button>
          </>
        }
      >

        {error ? (
          <div className="error-banner">{error}</div>
        ) : rows.length === 0 && !loading ? (
          <div
            style={{
              blockSize: cardHeight,
              display: 'grid',
              placeItems: 'center',
              color: 'var(--text-muted)',
            }}
          >
            No matching data
          </div>
        ) : (
          <div
            className="table-wrap"
            style={{ blockSize: cardHeight, opacity: loading ? 0.5 : 1 }}
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th>{xLabel}</th>
                  <th>{bLabel ?? 'Series'}</th>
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
        )}
      </PanelCard>
    );
  }

  const isEmpty =
    config.chartType === 'heatmap' ? heatCells.length === 0 : rows.length === 0;

  return (
    <EChartCard
      title={chart.title}
      subtitle={subtitle}
      option={chartOption}
      height={cardHeight}
      className={gridClass}
      loading={loading}
      emptyMessage={error ?? (isEmpty && !loading ? 'No matching data' : undefined)}
      headerRight={headerButtons}
      onOpenInExplorer={() => onEditInExplorer(config)}
    />
  );
}

export function CustomDashboardView({
  charts,
  filters,
  theme,
  onUpdateCharts,
  onEditInExplorer,
}: CustomDashboardViewProps) {
  if (charts.length === 0) {
    return (
      <section className="empty-hero" aria-label="Empty custom board">
        <Sparkles size={34} color="var(--accent)" aria-hidden="true" />
        <h2>Your Custom Board is Empty</h2>
        <p>
          Build any chart, heatmap, map, or table in <strong>Chart Explorer</strong> and
          click <strong>Save</strong> to pin it here.
        </p>
      </section>
    );
  }

  const handleToggleWidth = (index: number) => {
    onUpdateCharts(
      charts.map((c, i) =>
        i === index ? { ...c, width: c.width === 'full' ? 'half' : 'full' } : c
      )
    );
  };

  const handleToggleHeight = (index: number) => {
    onUpdateCharts(
      charts.map((c, i) =>
        i === index ? { ...c, height: c.height === 'full' ? 'half' : 'full' } : c
      )
    );
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= charts.length) return;
    const next = [...charts];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    onUpdateCharts(next);
  };

  const handleDelete = (index: number) => {
    onUpdateCharts(charts.filter((_, i) => i !== index));
  };

  return (
    <div className="dashboard-grid dashboard-grid-dense">
      {charts.map((chart, index) => (
        <SavedChartCard
          key={chart.id}
          chart={chart}
          filters={filters}
          theme={theme}
          isFirst={index === 0}
          isLast={index === charts.length - 1}
          onToggleWidth={() => handleToggleWidth(index)}
          onToggleHeight={() => handleToggleHeight(index)}
          onMoveUp={() => handleMove(index, -1)}
          onMoveDown={() => handleMove(index, 1)}
          onDelete={() => handleDelete(index)}
          onEditInExplorer={onEditInExplorer}
        />
      ))}
    </div>
  );
}
