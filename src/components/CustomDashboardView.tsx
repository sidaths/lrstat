import { useMemo, type CSSProperties } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Compass,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { buildExplorerCardOptions, EChartCard } from './EChart';
import { ChartViewSwitch } from './ChartViewSwitch';
import { ExplorerTable } from './ExplorerTable';
import { PanelCard, usePanelFullscreen } from './PanelCard';
import { formatChartDataSummary } from '../lib/chartOptions';
import { selectChartView } from '../lib/chartViews';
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
import { displayMetricConfig, metricLabel } from '../lib/metricPresentation';
import { useExplorerData } from './useExplorerData';
import type {
  ExplorerChartConfig,
  GlobalFilters,
  SavedChart,
} from '../types/photo';

export interface CustomDashboardViewProps {
  charts: SavedChart[];
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  onUpdateCharts: (update: (current: SavedChart[]) => SavedChart[], targetId: string) => void;
  onEditInExplorer: (config: ExplorerChartConfig) => void;
}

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
  onChangeView: (active: number) => void;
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
  onChangeView,
  onMove,
  onDelete,
  onEditInExplorer,
}: SavedChartCardProps) {
  const { config } = chart;
  const fullscreen = usePanelFullscreen();
  const { rows, heatCells, issue, loading, pagination, limitNote } = useExplorerData(config, filters);

  const mLabel = metricLabel(displayMetricConfig(config), filters.media, true);

  const summary = config.chartType === 'table'
    ? `${pagination.total.toLocaleString()} rows`
    : formatChartDataSummary(config, rows, heatCells) + limitNote;
  const subtitle = issue ? undefined : `${mLabel} · ${summary}`;

  const isFullHeight = chart.height === 'full';
  const cardHeight = isFullHeight ? 700 : 340;
  const gridClass = 'col-12';

  const chartOptions = useMemo(
    () => issue ? { option: {} } : buildExplorerCardOptions({ ...config, media: filters.media }, rows, heatCells, theme),
    [config, filters.media, heatCells, rows, theme, issue]
  );

  const nextWidthLabel: Record<SavedChart['width'], string> = {
    third: '1/2 width',
    half: '2/3 width',
    two_thirds: 'full width',
    full: '1/3 width',
  };

  const headerButtons = (
    <>
      <ChartViewSwitch config={config} onSelect={onChangeView} />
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
        title={isFullHeight ? 'Switch to 1/2 height' : 'Switch to full height'}
        aria-label={
          isFullHeight
            ? `Switch ${chart.title} to 1/2 height`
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
        fullscreen={fullscreen}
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

        {issue ? (
          <div className="error-banner">{issue}</div>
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
          <ExplorerTable config={config} rows={rows} media={filters.media}
            label={chart.title} height={cardHeight} pagination={pagination} />
        )}
      </PanelCard>
    );
  }

  const isEmpty =
    config.chartType === 'heatmap' ? heatCells.length === 0 : rows.length === 0;

  return (
    <EChartCard
      fullscreen={fullscreen}
      title={chart.title}
      subtitle={subtitle}
      {...chartOptions}
      height={cardHeight}
      className={gridClass}
      loading={loading}
      emptyMessage={issue ?? (isEmpty && !loading ? 'No matching data' : undefined)}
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
    onUpdateCharts(current => cycleChartWidthInBoard(current, chartId), chartId);
  };

  const handleToggleHeight = (chartId: string) => {
    onUpdateCharts(current => current.map(c =>
      c.id === chartId ? { ...c, height: c.height === 'full' ? 'half' : 'full' } : c
    ), chartId);
  };

  const handleChangeView = (chartId: string, active: number) => {
    onUpdateCharts(current => {
      const chart = current.find(item => item.id === chartId);
      if (!chart) return current;
      const config = selectChartView(chart.config, active);
      return config === chart.config ? current : current.map(item => item === chart ? { ...chart, config } : item);
    }, chartId);
  };

  const handleMove = (chartId: string, dir: BoardMoveDirection) => {
    onUpdateCharts(current => moveChartInBoard(current, chartId, dir), chartId);
  };

  const handleDelete = (chartId: string) => {
    onUpdateCharts(current => flattenRows(packChartsIntoRows(current.filter(c => c.id !== chartId))), chartId);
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
                  onChangeView={active => handleChangeView(chart.id, active)}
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
