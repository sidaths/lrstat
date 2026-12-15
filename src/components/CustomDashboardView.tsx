import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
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
import {
  canMoveChart,
  computeRowPlacements,
  cycleChartWidthInBoard,
  flattenRows,
  formatHeightButtonLabel,
  formatWidthButtonLabel,
  moveChartInBoard,
  packChartsIntoRows,
  type BoardMoveDirection,
} from '../lib/customBoardLayout';
import { chartIssue } from '../lib/explorerRules';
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
  canMoveLeft: boolean;
  canMoveRight: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onCycleWidth: () => void;
  onToggleHeight: () => void;
  onMove: (dir: BoardMoveDirection) => void;
  onDelete: () => void;
  onEditInExplorer: (config: ExplorerChartConfig) => void;
}

function SavedChartCard({
  chart,
  filters,
  theme,
  canMoveLeft,
  canMoveRight,
  canMoveUp,
  canMoveDown,
  onCycleWidth,
  onToggleHeight,
  onMove,
  onDelete,
  onEditInExplorer,
}: SavedChartCardProps) {
  const [rows, setRows] = useState<ExplorerRow[]>([]);
  const [heatCells, setHeatCells] = useState<HeatmapCell[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { config } = chart;
  const issue = chartIssue(config);

  useEffect(() => {
    if (issue) return;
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
            filters,
            config.hideUnknown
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
  }, [config, filters, issue]);

  const xLabel = DIMENSION_LABELS[config.xDim];
  const mLabel = METRIC_LABELS[config.metric];
  const bLabel =
    config.breakdownDim === 'none' ? null : DIMENSION_LABELS[config.breakdownDim];

  const subtitle = `${mLabel} · ${formatChartDataSummary(config, rows, heatCells)}`;

  const isFullHeight = chart.height === 'full';
  const cardHeight = isFullHeight ? 700 : 340;
  const gridClass = 'col-12';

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
    if (config.chartType === 'table') {
      return {};
    }
    return buildSeriesOption(config, rows, theme);
  }, [config, heatCells, rows, theme, issue]);

  const nextWidthLabel: Record<SavedChart['width'], string> = {
    third: '1/2 width',
    half: '2/3 width',
    two_thirds: 'full width',
    full: '1/3 width',
  };

  const headerButtons = (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onCycleWidth}
        title={`Cycle width (${formatWidthButtonLabel(chart.width)} → switch to ${nextWidthLabel[chart.width]})`}
        aria-label={`Switch ${chart.title} width from ${formatWidthButtonLabel(chart.width)} to ${nextWidthLabel[chart.width]}`}
      >
        <span>{formatWidthButtonLabel(chart.width)}</span>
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
        <span>{formatHeightButtonLabel(chart.height)}</span>
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => onMove('left')}
        disabled={!canMoveLeft}
        title="Move left"
        aria-label={`Move ${chart.title} left`}
      >
        <ArrowLeft size={13} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => onMove('right')}
        disabled={!canMoveRight}
        title="Move right"
        aria-label={`Move ${chart.title} right`}
      >
        <ArrowRight size={13} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => onMove('up')}
        disabled={!canMoveUp}
        title="Move up (or isolate onto row above)"
        aria-label={`Move ${chart.title} up`}
      >
        <ArrowUp size={13} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => onMove('down')}
        disabled={!canMoveDown}
        title="Move down (or isolate onto row below)"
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
                    <td className="num">{r.metric_val?.toLocaleString() ?? '—'}</td>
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
      loading={!issue && loading}
      emptyMessage={issue ?? error ?? (isEmpty && !loading ? 'No matching data' : undefined)}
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
  const rows = useMemo(() => packChartsIntoRows(charts), [charts]);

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

  const handleCycleWidth = (chartId: string) => {
    onUpdateCharts(cycleChartWidthInBoard(charts, chartId));
  };

  const handleToggleHeight = (chartId: string) => {
    onUpdateCharts(
      charts.map((c) =>
        c.id === chartId ? { ...c, height: c.height === 'full' ? 'half' : 'full' } : c
      )
    );
  };

  const handleMove = (chartId: string, dir: BoardMoveDirection) => {
    onUpdateCharts(moveChartInBoard(charts, chartId, dir));
  };

  const handleDelete = (chartId: string) => {
    onUpdateCharts(flattenRows(packChartsIntoRows(charts.filter((c) => c.id !== chartId))));
  };

  return (
    <div className="custom-board-rows">
      {rows.map((row, rowIdx) => {
        const placements = computeRowPlacements(row);
        const rowKey = row.map((c) => c.id).join('|') || String(rowIdx);
        return (
          <div key={rowKey} className="custom-board-row">
            {placements.map(({ chart, colStart, colSpan }, colIdx) => (
              <div
                key={chart.id}
                className="custom-board-slot"
                style={
                  {
                    '--card-col-start': colStart,
                    '--card-col-span': colSpan,
                  } as CSSProperties
                }
              >
                <SavedChartCard
                  chart={chart}
                  filters={filters}
                  theme={theme}
                  canMoveLeft={canMoveChart(rows, rowIdx, colIdx, 'left')}
                  canMoveRight={canMoveChart(rows, rowIdx, colIdx, 'right')}
                  canMoveUp={canMoveChart(rows, rowIdx, colIdx, 'up')}
                  canMoveDown={canMoveChart(rows, rowIdx, colIdx, 'down')}
                  onCycleWidth={() => handleCycleWidth(chart.id)}
                  onToggleHeight={() => handleToggleHeight(chart.id)}
                  onMove={(dir) => handleMove(chart.id, dir)}
                  onDelete={() => handleDelete(chart.id)}
                  onEditInExplorer={onEditInExplorer}
                />
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
