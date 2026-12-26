import { useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import { EChartCard } from './EChart';
import { ActivityCalendarCard } from './ActivityCalendarCard';
import { ChartViewSwitch } from './ChartViewSwitch';
import { ExplorerTable } from './ExplorerTable';
import { PanelCard, usePanelFullscreen } from './PanelCard';
import { ScatterTable } from './ScatterTable';
import { WorldPhotoCoverageCard } from './WorldPhotoCoverageCard';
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
import { metricLabel } from '../lib/metricPresentation';
import { useExplorerPreview } from './useExplorerPreview';
import type {
  ExplorerChartConfig,
  GlobalFilters,
  GpsViewportBounds,
  SavedChart,
} from '../types/photo';

export interface CustomDashboardViewProps {
  name?: string;
  charts: SavedChart[];
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  onUpdateCharts: (update: (current: SavedChart[]) => SavedChart[], targetId: string) => void;
  onCrossFilter: (patch: Partial<GlobalFilters>) => void;
  onEditInExplorer: (config: ExplorerChartConfig, bounds?: GpsViewportBounds | null) => void;
  onOpenExplorer?: () => void;
}

interface SavedChartCardProps {
  camera?: GpsViewportBounds;
  onCameraChange: (bounds: GpsViewportBounds | null) => void;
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
  onCrossFilter: CustomDashboardViewProps['onCrossFilter'];
  onEditInExplorer: CustomDashboardViewProps['onEditInExplorer'];
}

function SavedChartCard({
  camera,
  onCameraChange,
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
  onCrossFilter,
}: SavedChartCardProps) {
  const { config } = chart;
  const activeView = config.viewSwitch?.active ?? 0;
  const [dataView, setDataView] = useState<number | null>(null);
  const showData = dataView === activeView;
  // Replace the table and its view switch together when the save commits.
  if (dataView !== null && !showData) setDataView(null);
  const dataButton = useRef<HTMLButtonElement>(null);
  const fullscreen = usePanelFullscreen();
  const { displayConfig, rows, issue, loading, pagination, scatter, table, map, calendar, option, summary, emptyMessage } =
    useExplorerPreview(config, filters, theme);
  const mLabel = metricLabel(displayConfig, filters.media, true);
  const subtitle = issue ? undefined : scatter ? summary : `${mLabel} · ${summary}`;

  const isFullHeight = chart.height === 'full';
  const cardHeight = isFullHeight ? 700 : 340;
  const gridClass = 'col-12';

  const nextWidthLabel: Record<SavedChart['width'], string> = {
    third: '1/2 width',
    half: '2/3 width',
    two_thirds: 'full width',
    full: '1/3 width',
  };

  const viewSwitch = <ChartViewSwitch config={config} onSelect={onChangeView} />;
  const actions = (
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

  if (map) {
    return (
      <WorldPhotoCoverageCard
        title={chart.title} filters={filters} theme={theme} className={gridClass} height={cardHeight}
        mode={config.chartType === 'gps_clusters' ? 'gps' : 'choropleth'}
        countryConfig={issue ? undefined : displayConfig} countryRows={rows} countryLoading={loading} countryIssue={issue}
        onCrossFilter={onCrossFilter} fullscreen={fullscreen}
        camera={camera} onCameraChange={onCameraChange}
        headerRight={<>{viewSwitch}{actions}</>}
        onOpenInExplorer={(_, bounds) => onEditInExplorer(config, bounds)}
      />
    );
  }

  // A standalone plot still needs a way to inspect overlapping or missing
  // groups. Looking at its data should not change the saved view.
  const dataToggle = scatter && !table && (
    <button
      ref={dataButton} type="button" className="btn btn-ghost btn-sm" aria-pressed={showData}
      aria-label={showData ? 'Hide underlying data table' : 'Show underlying data table'}
      title={showData ? 'Hide data table' : 'Show data table'}
      onClick={() => {
        setDataView(showData ? null : activeView);
        requestAnimationFrame(() => dataButton.current?.focus({ preventScroll: true }));
      }}
    >
      <Table2 size={14} aria-hidden="true" />
    </button>
  );
  const headerButtons = <>{viewSwitch}{dataToggle}{actions}</>;
  if (calendar) {
    return (
      <ActivityCalendarCard key={activeView} config={config} filters={filters} theme={theme} title={chart.title}
        fullscreen={fullscreen} headerRight={headerButtons} onCrossFilter={onCrossFilter}
        height={cardHeight}
        onOpenInExplorer={change => onEditInExplorer({ ...config, ...change })} />
    );
  }
  if (table || (scatter && showData)) {
    return (
      <PanelCard
        fullscreen={fullscreen}
        className={gridClass}
        title={chart.title}
        subtitle={subtitle}
        headerRight={headerButtons}
        onOpenInExplorer={() => onEditInExplorer(config)}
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
        ) : scatter ? (
          <ScatterTable config={config} rows={rows} media={filters.media}
            label={chart.title} height={cardHeight} loading={loading} />
        ) : (
          <ExplorerTable config={config} rows={rows} media={filters.media}
            label={chart.title} height={cardHeight} pagination={pagination} />
        )}
      </PanelCard>
    );
  }

  return (
    <EChartCard
      fullscreen={fullscreen}
      title={chart.title}
      subtitle={subtitle}
      option={option}
      height={cardHeight}
      className={gridClass}
      loading={loading}
      emptyMessage={emptyMessage}
      headerRight={headerButtons}
      onOpenInExplorer={() => onEditInExplorer(config)}
    />
  );
}

export function CustomDashboardView({
  name = 'Custom Board',
  charts,
  filters,
  theme,
  onUpdateCharts,
  onEditInExplorer,
  onCrossFilter,
  onOpenExplorer,
}: CustomDashboardViewProps) {
  const rows = useMemo(() => packChartsIntoRows(charts), [charts]);
  // Grid row membership changes when a user moves or resizes a card.
  // Keep positions through those remounts, outside the saved workspace.
  const [cameras, setCameras] = useState(() => new Map<string, GpsViewportBounds>());
  const rememberCamera = (id: string, bounds: GpsViewportBounds | null) => {
    setCameras(previous => {
      const next = new Map(previous);
      if (bounds) next.set(id, bounds);
      else next.delete(id);
      return next;
    });
  };

  if (charts.length === 0) {
    return (
      <section className="empty-hero" aria-label="Empty custom board">
        <Sparkles size={34} color="var(--accent)" aria-hidden="true" />
        <h2>{name}</h2>
        <p>This dashboard is empty.</p>
        <p>
          Build any chart, heatmap, map, or table in <strong>Chart Explorer</strong> and
          click <strong>Save</strong> to pin it here.
        </p>
        {onOpenExplorer && (
          <button type="button" className="btn btn-primary" onClick={onOpenExplorer}>Open Chart Explorer</button>
        )}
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
      <h2>{name}</h2>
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
                  camera={cameras.get(chart.id)}
                  onCameraChange={bounds => rememberCamera(chart.id, bounds)}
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
                  onCrossFilter={onCrossFilter}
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
