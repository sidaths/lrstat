import { FixedFilterScope, useEffectiveCardFilters } from './CardFilters';
import { canCrossFilterCard, readCardFilters } from '../lib/cardFilters';
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  GripVertical,
  Pencil,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import { EChartCard } from './EChart';
import { ActivityCalendarCard } from './ActivityCalendarCard';
import { ChartViewSwitch } from './ChartViewSwitch';
import { findChartAction, type ChartAction } from './ChartActions';
import { ChartPopulationControls, ChartPopulationControlWidths, type ChartPopulationPatch } from './ChartPopulationControls';
import { DashboardActionDialog, newDashboardChartId } from './DashboardDestination';
import { DashboardSelect } from './DashboardSelect';
import { useCardLayoutDrag } from './useCardLayoutDrag';
import { ExplorerTable } from './ExplorerTable';
import { DevelopToolTable } from './DevelopToolTable';
import { PanelCard, usePanelFullscreen } from './PanelCard';
import { ScatterTable } from './ScatterTable';
import { WorldPhotoCoverageCard } from './WorldPhotoCoverageCard';
import { selectChartView } from '../lib/chartViews';
import {
  canMoveChart,
  computeRowPlacements,
  cycleChartWidthInBoard,
  formatHeightButtonLabel,
  formatWidthButtonLabel,
  moveChartInBoard,
  packChartsIntoRows,
  reorderChartInBoard,
  type RemovedDashboardCard,
} from '../lib/customBoardLayout';
import { CUSTOM_DASHBOARD_ID, DASHBOARD_CHANGED } from '../lib/dashboards';
import { metricLabel } from '../lib/metricPresentation';
import { useExplorerPreview } from './useExplorerPreview';
import type {
  Dashboard,
  ExplorerChartConfig,
  GlobalFilters,
  GpsViewportBounds,
  SavedChart,
} from '../types/photo';

export interface CustomDashboardViewProps {
  dashboard: Dashboard;
  dashboards: readonly Dashboard[];
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  onUpdateCharts: (update: (current: SavedChart[]) => SavedChart[], targetId: string, expected?: SavedChart) => Promise<boolean>;
  onRemoveCard: (card: SavedChart) => Promise<boolean>;
  removedCards: readonly RemovedDashboardCard[];
  onRestoreCard: (removed: RemovedDashboardCard) => Promise<boolean>;
  onTransferCard: (cardId: string, destinationId: string, copyId?: string) => Promise<boolean>;
  onCrossFilter: (patch: Partial<GlobalFilters>) => void;
  onEditInExplorer: (chart: SavedChart, bounds?: GpsViewportBounds | null, draftConfig?: ExplorerChartConfig) => void;
  onOpenExplorer?: () => void;
}

interface SavedChartCardProps {
  camera?: GpsViewportBounds;
  onCameraChange: (bounds: GpsViewportBounds | null) => void;
  chart: SavedChart;
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  onChangeView: (active: number) => void;
  onChangePopulation: (patch: ChartPopulationPatch) => void;
  populationPending: boolean;
  onCrossFilter: CustomDashboardViewProps['onCrossFilter'];
  onEditInExplorer: CustomDashboardViewProps['onEditInExplorer'];
}

function SavedChartCard({
  camera,
  onCameraChange,
  chart,
  filters: globalFilters,
  theme,
  onChangeView,
  onChangePopulation,
  populationPending,
  onEditInExplorer,
  onCrossFilter,
}: SavedChartCardProps) {
  const { config } = chart;
  const fixed = useMemo(() => readCardFilters(chart.fixedFilterKey), [chart.fixedFilterKey]);
  const filters = useEffectiveCardFilters(globalFilters, fixed);
  const scope = fixed && <FixedFilterScope fixed={fixed} />;
  const activeView = config.viewSwitch?.active ?? 0;
  const [dataView, setDataView] = useState<number | null>(null);
  const showData = dataView === activeView;
  // Replace the table and its view switch together when the save commits.
  if (dataView !== null && !showData) setDataView(null);
  const populationFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const control = populationFocus.current;
    if (populationPending || !control) return;
    populationFocus.current = null;
    if (control.isConnected && document.activeElement === document.body) control.focus({ preventScroll: true });
  }, [populationPending]);
  const fullscreen = usePanelFullscreen();
  const {
    displayConfig, rows, issue, loading, pagination, scatter, table, map, calendar, option, summary, emptyMessage,
    developToolUse, toolColumns,
  } = useExplorerPreview(config, filters, theme);
  const toolTable = config.chartType === 'develop-tool-table';
  const mLabel = displayConfig.tableColumns?.map(metric => metricLabel({ ...displayConfig, metric }, filters.media, true)).join(' · ')
    ?? metricLabel(displayConfig, filters.media, true);
  const subtitle = issue ? undefined : scatter || toolTable ? summary : `${mLabel} · ${summary}`;

  const isFullHeight = chart.height === 'full';
  const cardHeight = isFullHeight ? 700 : 340;
  const gridClass = 'col-12';

  const viewSwitch = <ChartViewSwitch config={config} onSelect={onChangeView} />;
  const optionReserve = config.viewSwitch?.alternates.map(view => (
    <ChartPopulationControlWidths config={view} />
  ));

  if (map) {
    return (
      <WorldPhotoCoverageCard
        title={chart.title} scope={scope} filters={filters} theme={theme} className={gridClass} height={cardHeight}
        mode={config.chartType === 'gps_clusters' ? 'gps' : 'choropleth'}
        countryConfig={issue ? undefined : displayConfig} countryRows={rows} countryLoading={loading}
        countryIssue={config.metric === 'total_video_minutes' ? emptyMessage : issue}
        onCrossFilter={canCrossFilterCard(fixed, { locationBounds: null }) ? onCrossFilter : undefined} fullscreen={fullscreen}
        camera={camera} onCameraChange={onCameraChange}
        viewControl={viewSwitch} optionReserve={optionReserve}
        onOpenInExplorer={(_, bounds) => onEditInExplorer(chart, bounds)}
      />
    );
  }

  // A standalone plot still needs a way to inspect overlapping or missing
  // groups. Looking at its data should not change the saved view.
  const actions: ChartAction[] = scatter && !table ? [{
    id: 'data', icon: Table2, label: showData ? 'Hide data table' : 'Show data table', pressed: showData,
    ariaLabel: showData ? 'Hide underlying data table' : 'Show underlying data table',
    run: trigger => {
      const document = trigger.ownerDocument;
      setDataView(showData ? null : activeView);
      requestAnimationFrame(() => {
        if (document.activeElement === trigger || document.activeElement === document.body) {
          findChartAction(fullscreen.panelRef.current, 'data')?.focus({ preventScroll: true });
        }
      });
    },
  }] : [];
  const populationOptions = (
    <ChartPopulationControls config={config} disabled={populationPending} onChange={patch => {
      const control = document.activeElement;
      if (control instanceof HTMLElement && control.matches('.chart-population-controls :is(select, input, button.chart-minimum)')) {
        populationFocus.current = control;
      }
      onChangePopulation(patch);
    }} />
  );
  if (calendar) {
    return (
      <ActivityCalendarCard key={activeView} config={config} filters={filters} theme={theme} title={chart.title} scope={scope}
        fullscreen={fullscreen} viewControl={viewSwitch} optionReserve={optionReserve}
        onCrossFilter={canCrossFilterCard(fixed, { years: [] }) ? onCrossFilter : undefined}
        height={cardHeight}
        onOpenInExplorer={change => onEditInExplorer(chart, undefined, { ...config, ...change })} />
    );
  }
  if (table || (scatter && showData)) {
    return (
      <PanelCard
        fullscreen={fullscreen}
        className={gridClass}
        title={chart.title}
        scope={scope}
        subtitle={subtitle}
        viewControl={viewSwitch}
        headerRight={populationOptions}
        optionReserve={optionReserve}
        actions={actions}
        onOpenInExplorer={() => onEditInExplorer(chart)}
      >
        {issue ? (
          <div className="error-banner">{issue}</div>
        ) : toolTable ? (
          <DevelopToolTable key={activeView} data={developToolUse} tools={toolColumns} dimension={config.xDim} label={chart.title}
            includeBatches={!!config.includeLikelyBatches} empty={emptyMessage} loading={loading} height={cardHeight} />
        ) : pagination.total === 0 && rows.length === 0 && !loading ? (
          <div
            style={{
              blockSize: cardHeight,
              display: 'grid',
              placeItems: 'center',
              color: 'var(--text-muted)',
            }}
          >
            {emptyMessage ?? 'No matching data'}
          </div>
        ) : scatter ? (
          <ScatterTable config={config} rows={rows} media={filters.media}
            label={chart.title} height={cardHeight} loading={loading} />
        ) : (
          <ExplorerTable config={config} rows={rows} media={filters.media}
            label={chart.title} height={cardHeight} pagination={pagination} loading={loading} />
        )}
      </PanelCard>
    );
  }

  return (
    <EChartCard
      fullscreen={fullscreen}
      title={chart.title}
      scope={scope}
      subtitle={subtitle}
      option={option}
      height={cardHeight}
      className={gridClass}
      loading={loading}
      emptyMessage={emptyMessage}
      viewControl={viewSwitch}
      headerRight={populationOptions}
      optionReserve={optionReserve}
      actions={actions}
      onOpenInExplorer={() => onEditInExplorer(chart)}
    />
  );
}

const MOVE_DIRECTIONS = [
  { direction: 'left', Icon: ArrowLeft },
  { direction: 'right', Icon: ArrowRight },
  { direction: 'up', Icon: ArrowUp },
  { direction: 'down', Icon: ArrowDown },
] as const;

type CardCommand = 'rename' | 'transfer';

function CardActionDialog({
  chart, command, destinations, onDismiss, onRename, onTransfer, trigger,
}: {
  chart: SavedChart;
  command: CardCommand;
  destinations: readonly Dashboard[];
  onDismiss: () => void;
  onRename: (title: string) => Promise<boolean>;
  onTransfer: (destinationId: string, copy: boolean) => Promise<boolean>;
  trigger: HTMLElement | null;
}) {
  const [title, setTitle] = useState(chart.title);
  const [destinationId, setDestinationId] = useState(destinations[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const validDestination = destinations.some(board => board.id === destinationId);
  const rename = command === 'rename';

  const apply = async (copy: boolean) => {
    if (busy || (rename ? !title.trim() : !validDestination)) return;
    setBusy(true);
    setFailed(false);
    const done = rename ? await onRename(title.trim()) : await onTransfer(destinationId, copy);
    if (done) onDismiss();
    else {
      setBusy(false);
      setFailed(true);
    }
  };

  return (
    <DashboardActionDialog title={rename ? 'Rename card' : 'Move or copy card'} busy={busy}
      onDismiss={onDismiss} trigger={trigger ?? undefined}>
      <form className="dashboard-action-form" onSubmit={event => {
        event.preventDefault();
        void apply(false);
      }}>
        {rename ? (
          <label className="form-group">Card title
            <input type="text" value={title} required disabled={busy}
              onChange={event => setTitle(event.target.value)} />
          </label>
        ) : (
          <label className="form-group">Destination dashboard
            <DashboardSelect value={destinationId} disabled={busy} onChange={event => setDestinationId(event.target.value)}>
              {!validDestination && <option value={destinationId} disabled>Choose a dashboard</option>}
              {destinations.map(board => <option key={board.id} value={board.id}>{board.name}</option>)}
            </DashboardSelect>
          </label>
        )}
        {failed && <small role="alert">Couldn’t update the card. Check that the card and dashboard are available.</small>}
        <div className="dashboard-save-actions">
          <button type="button" className="btn" onClick={onDismiss} disabled={busy}>Cancel</button>
          {rename ? (
            <button type="submit" className="btn btn-primary" disabled={busy || !title.trim()}>Rename card</button>
          ) : (
            <>
              <button type="button" className="btn" disabled={busy || !validDestination}
                onClick={() => apply(true)}>Copy card</button>
              <button type="submit" className="btn btn-primary" disabled={busy || !validDestination}>Move card</button>
            </>
          )}
        </div>
      </form>
    </DashboardActionDialog>
  );
}

export function CustomDashboardView({
  dashboard, dashboards, filters, theme, onUpdateCharts, onRemoveCard, removedCards, onRestoreCard, onTransferCard,
  onEditInExplorer, onCrossFilter, onOpenExplorer,
}: CustomDashboardViewProps) {
  const { charts } = dashboard;
  const rows = useMemo(() => packChartsIntoRows(charts), [charts]);
  const destinations = dashboards.filter(board => board.id !== dashboard.id);
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<{ chart: SavedChart; command: CardCommand }>();
  const removed = removedCards.filter(item => item.boardId === dashboard.id);
  const removalId = useId();
  const [focusRemoval, setFocusRemoval] = useState('');
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const gripRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (focusRemoval && !pending) {
      panel.current?.querySelector<HTMLButtonElement>(`[data-undo-removal="${CSS.escape(focusRemoval)}"]`)?.focus();
      setFocusRemoval('');
    }
  }, [focusRemoval, pending]);
  // Keep the map camera outside the saved configuration as views change.
  const [cameras, setCameras] = useState(() => new Map<string, GpsViewportBounds>());
  const rememberCamera = (id: string, bounds: GpsViewportBounds | null) => {
    setCameras(previous => {
      const next = new Map(previous);
      if (bounds) next.set(id, bounds);
      else next.delete(id);
      return next;
    });
  };

  function recoverFocus(cardId?: string) {
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      const card = cardId && panel.current?.querySelector(`[data-board-card="${CSS.escape(cardId)}"]`);
      const next = card && card.querySelector<HTMLButtonElement>('[data-card-grip]');
      (next || panel.current?.querySelector<HTMLButtonElement>('[data-board-edit]'))?.focus({ preventScroll: true });
    });
  }

  async function publish(change: () => Promise<boolean>, announcement?: string, focusCard?: string | false) {
    if (pending) return false;
    setPending(true);
    setNotice('');
    setFailed(false);
    const saved = await change();
    setPending(false);
    if (saved) {
      setNotice(announcement ?? '');
      if (focusCard !== false) recoverFocus(focusCard);
    } else setFailed(true);
    return saved;
  }

  const drag = useCardLayoutDrag((chartId, target) => {
    void publish(
      () => onUpdateCharts(current => {
        if (!current.some(card => card.id === target.id)) throw new Error(DASHBOARD_CHANGED);
        return reorderChartInBoard(current, chartId, target.id, target.position);
      }, chartId),
      'Card moved', chartId,
    );
  });

  const handleChangeView = (chartId: string, active: number) => {
    void publish(() => onUpdateCharts(current => {
      const chart = current.find(item => item.id === chartId);
      if (!chart) return current;
      const config = selectChartView(chart.config, active);
      return config === chart.config ? current : current.map(item => item === chart ? { ...chart, config } : item);
    }, chartId));
  };

  function changePopulation(expected: SavedChart, patch: ChartPopulationPatch) {
    // The card restores its own control when the population fieldset re-enables.
    void publish(() => onUpdateCharts(current => current.map(chart => {
      if (chart.id !== expected.id) return chart;
      if (chart.config.viewSwitch?.active !== expected.config.viewSwitch?.active) throw new Error(DASHBOARD_CHANGED);
      return { ...chart, config: { ...chart.config, ...patch } };
    }), expected.id, expected), undefined, false);
  }

  async function remove(chart: SavedChart) {
    if (await publish(() => onRemoveCard(chart))) {
      setFocusRemoval(chart.id);
    }
  }

  function restore(item: RemovedDashboardCard) {
    void publish(() => onRestoreCard(item), 'Card restored', item.chart.id);
  }

  function openDialog(chart: SavedChart, command: CardCommand, trigger: HTMLElement) {
    gripRef.current = trigger;
    setDialog({ chart, command });
  }

  return (
    <div ref={panel} className="custom-board">
      <div className="custom-board-toolbar">
        <h2>{dashboard.name}</h2>
        {(charts.length > 0 || editing || removed.length > 0) && (
          <button type="button" className={editing ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
            data-board-edit aria-pressed={editing} onClick={() => setEditing(current => !current)}>
            <Pencil size={14} aria-hidden="true" />
            {editing ? 'Done editing' : 'Edit layout'}
          </button>
        )}
      </div>
      {removed.length > 0 && (
        <ul className="dashboard-recent-removals" aria-label={`Cards removed from ${dashboard.name}`}>
          {removed.map((item, index) => (
            <li key={item.chart.id}>
              <span id={`${removalId}-${index}`}>Removed “{item.chart.title}”</span>
              <button type="button" className="btn btn-sm" data-undo-removal={item.chart.id} disabled={pending}
                aria-describedby={`${removalId}-${index}`}
                onClick={() => restore(item)}>
                {removed.length === 1 ? 'Undo removal' : `Restore ${item.chart.title}`}
              </button>
            </li>
          ))}
        </ul>
      )}
      {charts.some(card => card.fixedFilterKey) && <small>Fixed selections override the matching global filters.</small>}
      {notice && <small role="status">{notice}</small>}
      {failed && <p className="error-banner" role="alert">Couldn’t update this dashboard. Check the latest board and try again.</p>}
      {charts.length === 0 ? (
        <section className="empty-hero" aria-label="Empty custom board">
          <Sparkles size={34} color="var(--accent)" aria-hidden="true" />
          <h2>{dashboard.id === CUSTOM_DASHBOARD_ID && dashboard.name === 'Custom Board'
            ? 'Your Custom Board is Empty' : 'This dashboard is empty'}</h2>
          <p>Build a chart, map or table in Chart Explorer and save it here.</p>
          {onOpenExplorer && <button type="button" className="btn btn-primary" onClick={onOpenExplorer}>Open Chart Explorer</button>}
        </section>
      ) : (
        <div className="custom-board-grid">
          {rows.flatMap((row, rowIdx) => computeRowPlacements(row).map(({ chart, colStart, colSpan }, colIdx) => (
            <div key={chart.id} className="custom-board-slot" data-board-card={chart.id}
              data-board-drop={drag.target?.id === chart.id ? drag.target.position : undefined}
              data-drop-axis={drag.target?.id === chart.id ? drag.target.axis : undefined}
              style={{ '--card-row': rowIdx + 1, '--card-col-start': colStart, '--card-col-span': colSpan } as CSSProperties}>
              {editing && (
                <div className="custom-card-tools" role="group" aria-label={`Layout for ${chart.title}`}>
                  <button type="button" className="btn btn-ghost btn-sm custom-card-grip" data-card-grip
                    aria-label={`Drag ${chart.title} to reorder. Use the move buttons to reorder with the keyboard.`}
                    title="Drag to reorder" {...drag.handle(chart.id)}>
                    <GripVertical size={15} aria-hidden="true" />
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={pending}
                    aria-label={`Switch ${chart.title} width`}
                    onClick={() => publish(() =>
                      onUpdateCharts(current => cycleChartWidthInBoard(current, chart.id), chart.id),
                    'Width changed', chart.id)}>
                    {formatWidthButtonLabel(chart.width)}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={pending}
                    aria-label={`Switch ${chart.title} to ${chart.height === 'full' ? '1/2' : 'full'} height`}
                    onClick={() => publish(() => onUpdateCharts(current => current.map(card =>
                      card.id === chart.id ? { ...card, height: card.height === 'full' ? 'half' : 'full' } : card
                    ), chart.id), 'Height changed', chart.id)}>
                    {formatHeightButtonLabel(chart.height)}
                  </button>
                  {MOVE_DIRECTIONS.map(({ direction, Icon }) => (
                    <button key={direction} type="button" className="btn btn-ghost btn-sm"
                      aria-label={`Move ${chart.title} ${direction}`}
                      title={`Move ${direction}`}
                      disabled={pending || !canMoveChart(rows, rowIdx, colIdx, direction)}
                      onClick={() => publish(() => onUpdateCharts(current => moveChartInBoard(current, chart.id, direction), chart.id),
                        'Card moved', chart.id)}>
                      <Icon size={14} aria-hidden="true" />
                    </button>
                  ))}
                  <button type="button" className="btn btn-ghost btn-sm" disabled={pending}
                    onClick={event => openDialog(chart, 'rename', event.currentTarget)}>Rename</button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={pending}
                    onClick={() => publish(() => onTransferCard(chart.id, dashboard.id, newDashboardChartId()),
                      `Duplicated “${chart.title}”`, chart.id)}>Duplicate</button>
                  {destinations.length > 0 && (
                    <button type="button" className="btn btn-ghost btn-sm" disabled={pending}
                      onClick={event => openDialog(chart, 'transfer', event.currentTarget)}>Move or copy</button>
                  )}
                  <button type="button" className="btn btn-ghost btn-sm" disabled={pending}
                    title="Remove card" aria-label={`Delete ${chart.title}`} onClick={() => remove(chart)}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              )}
              <SavedChartCard chart={chart} camera={cameras.get(chart.id)}
                onCameraChange={bounds => rememberCamera(chart.id, bounds)}
                filters={filters} theme={theme}
                onChangeView={active => handleChangeView(chart.id, active)}
                populationPending={pending}
                onChangePopulation={patch => changePopulation(chart, patch)}
                onCrossFilter={onCrossFilter} onEditInExplorer={onEditInExplorer} />
            </div>
          )))}
        </div>
      )}
      {dialog && (
        <CardActionDialog chart={dialog.chart} command={dialog.command} destinations={destinations}
          trigger={gripRef.current}
          onDismiss={() => {
            setDialog(undefined);
            requestAnimationFrame(() => {
              if (gripRef.current?.isConnected && document.activeElement === document.body) gripRef.current.focus();
              else recoverFocus(dialog.chart.id);
            });
          }}
          onRename={title => publish(() => onUpdateCharts(current => current.map(card => {
            if (card.id !== dialog.chart.id) return card;
            if (card.title !== dialog.chart.title && card.title !== title) throw new Error(DASHBOARD_CHANGED);
            return { ...card, title };
          }), dialog.chart.id), 'Card renamed', dialog.chart.id)}
          onTransfer={(destination, copy) => publish(
            () => onTransferCard(dialog.chart.id, destination, copy ? newDashboardChartId() : undefined),
            copy ? 'Card copied' : 'Card moved', dialog.chart.id,
          )} />
      )}
    </div>
  );
}
