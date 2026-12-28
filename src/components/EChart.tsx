import { useEffect, useRef, useState, type ReactNode } from 'react';
import { echarts, type ECharts, type EChartsOption, type XAXisComponentOption, type YAXisComponentOption } from '../lib/echartsCore';
import { Camera, ChevronLeft, ChevronRight } from 'lucide-react';
import type { TooltipComponentOption } from 'echarts';
import {
  applyResponsiveHeatmapGrid,
  applyResponsiveHorizontalGrid,
  buildActiveLegendPatch,
  buildActiveMedianPatch,
  buildActiveTooltipPatch,
  buildFullLegendExport,
  buildHeatmapEChartOption,
  buildSeriesOption,
  createSeriesColorResolver,
  ensureWorldMapRegistered,
  extractLegendNames,
  getRemainderSeriesName,
  hasInteractiveSeriesLegend,
  hasSeriesMedians,
  heatmapAxisLabels,
  isWorldMapRegistered,
  MEDIAN_SERIES_ID_PREFIX,
  resolveResponsiveLegend,
  seriesMedianLabels,
} from '../lib/chartOptions';
import { FullscreenButton, usePanelFullscreen } from './PanelCard';
import { ChartCardHeader } from './ChartCardHeader';
import { chartNavigationActions, type ChartAction } from './ChartActions';
import { perfMonitor } from '../lib/perfMonitor';
import type { ExplorerRow, HeatmapCell } from '../lib/duckdbEngine';
import type { ResolvedTheme } from '../types/photo';

/**
 * Clears ZRender's cached hover target on global pointer exit so re-entering
 * directly onto the same element fires `mouseover` cleanly.
 */
export function clearZRenderHoverTarget(chart: ECharts): void {
  if (chart.isDisposed()) return;
  const zr = chart.getZr() as unknown as {
    handler?: {
      _hovered?: {
        target?: unknown;
        topTarget?: unknown;
      };
    };
  };
  const hovered = zr.handler?._hovered;
  if (hovered) {
    hovered.target = undefined;
    hovered.topTarget = undefined;
  }
}

export interface EChartCardProps {
  title: string;
  subtitle?: ReactNode;
  scope?: ReactNode;
  option: EChartsOption;
  height?: number;
  className?: string;
  loading?: boolean;
  emptyMessage?: string;
  emptyAction?: ReactNode;
  mergeOption?: boolean;
  /** Clear the old map layers when the coordinate system changes in place. */
  optionResetKey?: string;
  bare?: boolean;
  headerRight?: React.ReactNode;
  viewControl?: ReactNode;
  optionReserve?: readonly ReactNode[];
  actions?: readonly ChartAction[];
  fullscreen?: ReturnType<typeof usePanelFullscreen>;
  /** Show the underlying data inside the fullscreen boundary or as a separate card. */
  renderDataTable?: (inline: boolean) => ReactNode;
  onPointClick?: (params: { name: string; seriesName?: string; value?: unknown; dataIndex?: number }) => void;
  barFilter?: { canSelect: (name: string) => boolean; select: (name: string) => void };
  onChartReady?: (chart: ECharts | null) => void;
  onMapViewChange?: (source: 'roam' | 'resize' | 'render') => void;
  onOpenInExplorer?: () => void;
  onAddToDashboard?: (title: string, trigger: HTMLButtonElement) => void;
}

const inactiveBarFilter = { canSelect: () => false, select: () => {} };
const MAX_PNG_PIXELS = 16_000_000;
const MAX_PNG_EDGE = 8192;

type BarFilter = NonNullable<EChartCardProps['barFilter']>;

function chartItems<T>(option: T | T[] | undefined): T[] {
  return Array.isArray(option) ? option : option ? [option] : [];
}

function hasSelectableBar(option: EChartsOption, filter?: BarFilter) {
  return Boolean(filter && chartItems(option.series).some(series => series.type === 'bar') &&
    [...chartItems(option.xAxis), ...chartItems(option.yAxis)].some(axis =>
      axis.type === 'category' && axis.data?.some(name => typeof name === 'string' && filter.canSelect(name))));
}

function withClickableLabels(option: EChartsOption): EChartsOption {
  function axisWithEvents<T extends XAXisComponentOption | YAXisComponentOption>(axis: T): T {
    return axis.type === 'category' ? { ...axis, triggerEvent: true } : axis;
  }
  const { xAxis, yAxis, tooltip } = option;
  const positionScrollableTooltip = (item: TooltipComponentOption): TooltipComponentOption => {
    if (!item.enterable) return item;
    return {
      ...item,
      position: ([x, y], _params, element, _rect, { contentSize, viewSize }) => {
        const gap = 12;
        const aboveSpace = y - gap;
        const belowSpace = viewSize[1] - y - gap;
        const above = aboveSpace > belowSpace;
        const available = Math.max(aboveSpace, belowSpace);
        // A confined tooltip can otherwise sit on top of the bar. Keep
        // its scrolling region available on the other side of the pointer.
        if (element instanceof HTMLElement) element.style.maxHeight = `${Math.min(360, available)}px`;
        const height = element instanceof HTMLElement ? element.offsetHeight : Math.min(contentSize[1], available);
        return [Math.max(0, Math.min(x + gap, viewSize[0] - contentSize[0])), above ? y - gap - height : y + gap];
      },
    };
  };
  return {
    ...option,
    xAxis: Array.isArray(xAxis) ? xAxis.map(axisWithEvents) : xAxis && axisWithEvents(xAxis),
    yAxis: Array.isArray(yAxis) ? yAxis.map(axisWithEvents) : yAxis && axisWithEvents(yAxis),
    tooltip: Array.isArray(tooltip) ? tooltip.map(positionScrollableTooltip)
      : tooltip && positionScrollableTooltip(tooltip),
  };
}

function barOrLabelName(params: unknown): string | undefined {
  const event = params as { componentType?: string; seriesType?: string; targetType?: string; name?: string; value?: unknown };
  if (event.componentType === 'series' && event.seriesType === 'bar') return event.name;
  if (event.targetType === 'axisLabel' && typeof event.value === 'string') return event.value;
}

export function buildExplorerCardOptions(
  config: Parameters<typeof buildSeriesOption>[0],
  rows: ExplorerRow[],
  heatCells: HeatmapCell[],
  theme: ResolvedTheme,
  axes?: { xs: string[]; ys: string[] },
): Pick<EChartCardProps, 'option' | 'emptyMessage'> & { plotLimit?: { columns: number; rows: number } } {
  if (config.chartType === 'heatmap') {
    const xs = axes?.xs ?? heatmapAxisLabels(config.xDim, heatCells.map(cell => cell.x_val));
    const ys = axes?.ys ?? heatmapAxisLabels(config.yDim, heatCells.map(cell => cell.y_val));
    if (xs.length > 120 || ys.length > 48 || xs.length * ys.length > 3000) {
      return {
        option: {},
        plotLimit: { columns: xs.length, rows: ys.length },
        emptyMessage: `This heatmap has ${xs.length.toLocaleString()} ${xs.length === 1 ? 'column' : 'columns'} × ` +
          `${ys.length.toLocaleString()} ${ys.length === 1 ? 'row' : 'rows'}. ` +
          'Limit the X or Y axis, or narrow the filters to plot it. ' +
          'The data table and CSV are available in Chart Explorer.',
      };
    }
    return {
      option: buildHeatmapEChartOption(
        heatCells, theme, xs, ys, undefined, config.colorScale, config.metric, config
      ),
    };
  }
  if (config.chartType === 'pie') {
    const sliceCount = rows.filter(row => row.metric_val !== null).length;
    if (sliceCount > 40) return {
      option: {},
      plotLimit: { columns: sliceCount, rows: 1 },
      emptyMessage: `This doughnut has ${sliceCount.toLocaleString()} slices. ` +
        'Show 40 or fewer slices, or narrow the filters. ' +
        'The data table and CSV are available in Chart Explorer.',
    };
  }
  return { option: config.chartType === 'table' ? {} : buildSeriesOption(config, rows, theme) };
}

function optionUsesWorldMap(opt: EChartsOption): boolean {
  const geo = (opt as { geo?: { map?: string } | Array<{ map?: string }> }).geo;
  if (Array.isArray(geo)) {
    if (geo.some((g) => g?.map === 'world')) return true;
  } else if (geo?.map === 'world') {
    return true;
  }
  const series = (opt as { series?: { map?: string } | Array<{ map?: string }> }).series;
  if (Array.isArray(series)) {
    if (series.some((s) => s?.map === 'world')) return true;
  } else if (series?.map === 'world') {
    return true;
  }
  return false;
}

function applyAnimationDefaults(opt: EChartsOption): EChartsOption {
  if (opt.animation === false || opt.animationDuration !== undefined) {
    return opt;
  }
  return {
    animationDuration: 250,
    animationDurationUpdate: 200,
    ...opt,
  };
}

function prepareChartOption(option: EChartsOption, width: number, clickableLabels: boolean): EChartsOption {
  const adaptive = adaptChartGrid(option, width);
  return applyAnimationDefaults(clickableLabels ? withClickableLabels(adaptive) : adaptive);
}

function adaptChartGrid(option: EChartsOption, width: number): EChartsOption {
  return applyResponsiveHorizontalGrid(applyResponsiveHeatmapGrid(option, width), width);
}

function preserveBarScroll(chart: ECharts | null, option: EChartsOption): EChartsOption {
  if (!option.dataZoom || !chart) return option;
  const dataZoom = chart.getOption().dataZoom as EChartsOption['dataZoom'];
  return dataZoom ? { ...option, dataZoom } : option;
}

function readBarWindow(option: EChartsOption) {
  const { yAxis, dataZoom } = option;
  const axis = Array.isArray(yAxis) ? yAxis[0] : yAxis;
  const total = axis?.type === 'category' ? axis.data?.length ?? 0 : 0;
  const zoom = Array.isArray(dataZoom) ? dataZoom[0] : dataZoom;
  const { startValue: start, endValue: end } = zoom ?? {};
  if (total && typeof start === 'number' && typeof end === 'number') return { start, end, total };
}

type BarWindow = NonNullable<ReturnType<typeof readBarWindow>>;

function barPageStart(range: BarWindow, direction: 'next' | 'previous'): number {
  const size = range.end - range.start + 1;
  const offset = range.total - range.end - 1;
  // Page anchors run from the top of the reversed ECharts axis. Reuse
  // those anchors when the final full window overlaps the previous page.
  const page = direction === 'next' ? Math.floor(offset / size) + 1 : Math.ceil(offset / size) - 1;
  return range.total - size - page * size;
}

function moveBarWindow(chart: ECharts | null, range: BarWindow, start: number) {
  const span = range.end - range.start;
  const next = Math.max(0, Math.min(range.total - span - 1, start));
  chart?.dispatchAction({ type: 'dataZoom', startValue: next, endValue: next + span });
}

export function EChartCard({
  title,
  subtitle,
  scope,
  option,
  height = 320,
  className = 'col-6',
  loading = false,
  emptyMessage,
  emptyAction,
  mergeOption = false,
  optionResetKey,
  bare = false,
  headerRight,
  viewControl,
  optionReserve,
  actions = [],
  fullscreen,
  renderDataTable,
  onPointClick,
  barFilter,
  onChartReady,
  onMapViewChange,
  onOpenInExplorer,
  onAddToDashboard,
}: EChartCardProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const medianStatusRef = useRef<HTMLSpanElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const clickRef = useRef(onPointClick);
  clickRef.current = onPointClick;
  const chartReadyRef = useRef(onChartReady);
  chartReadyRef.current = onChartReady;
  const mapViewChangeRef = useRef(onMapViewChange);
  mapViewChangeRef.current = onMapViewChange;
  const optionRef = useRef(option);
  const [resolveColors] = useState(createSeriesColorResolver);
  const mergeOptionRef = useRef(mergeOption);
  mergeOptionRef.current = mergeOption;
  const titleRef = useRef(title);
  titleRef.current = title;
  const hostWidthRef = useRef(0);
  const appliedOptionRef = useRef<EChartsOption | null>(null);
  const appliedResetKeyRef = useRef(optionResetKey);
  const [renderedOption, setRenderedOption] = useState<EChartsOption | null>(null);
  const [pngError, setPngError] = useState<{ option: EChartsOption; message: string }>();
  const [barScroll, setBarScroll] = useState<{ option: EChartsOption; range: BarWindow }>();
  const barFilterRef = useRef(barFilter);
  const clickableLabels = hasSelectableBar(option, barFilter);
  const clickableLabelsRef = useRef(clickableLabels);
  clickableLabelsRef.current = clickableLabels;
  // The previous plot can still be on the canvas during an option change.
  barFilterRef.current = !loading && option === renderedOption ? barFilter : barFilter && inactiveBarFilter;
  const [legendPage, setLegendPage] = useState(0);
  const [legendTotalPages, setLegendTotalPages] = useState(1);
  const legendPageRef = useRef(0);
  const legendSelectedRef = useRef<Record<string, boolean>>({});
  const legendNamesKeyRef = useRef('');
  const legendRemainderRef = useRef<string | undefined>(undefined);
  const activeMedianSeriesRef = useRef<string | null>(null);
  const lastMedianSeriesRef = useRef<string | null>(null);
  const clearMedianRafRef = useRef<number | null>(null);
  const internalHighlightRef = useRef(false);
  const hasHost = !emptyMessage;
  const inspectMedians = hasHost && hasSeriesMedians(option);
  const scrollBars = hasHost && Boolean(option.dataZoom);
  const barWindow = scrollBars && (barScroll?.option === option ? barScroll.range : readBarWindow(option));
  const [worldMapReady, setWorldMapReady] = useState(() => isWorldMapRegistered());
  const localFullscreen = usePanelFullscreen();
  const { panelRef, isFullscreen, toggleFullscreen } = fullscreen ?? localFullscreen;

  const syncSelectionForOption = (opt: EChartsOption) => {
    const names = extractLegendNames(opt);
    // Explorer briefly clears its series while a replacement query runs.
    if (loading && names.length === 0 && legendRemainderRef.current !== undefined) return;
    const remainder = getRemainderSeriesName(opt);
    const key = JSON.stringify([names, remainder]);
    if (key === legendNamesKeyRef.current) return;
    const previousRemainder = legendRemainderRef.current;
    legendNamesKeyRef.current = key;
    legendRemainderRef.current = remainder;
    legendPageRef.current = 0;
    setLegendPage(0);
    // A new filter can rename the remainder when a literal series shares
    // its previous label. Carry visibility forward by role in that case.
    const selected = legendSelectedRef.current;
    legendSelectedRef.current = Object.fromEntries(names.flatMap(name => {
      const previousName = name === remainder ? previousRemainder
        : name === previousRemainder ? undefined : name;
      return previousName !== undefined && Object.hasOwn(selected, previousName)
        ? [[name, selected[previousName]]] : [];
    }));
  };

  useEffect(() => {
    if (!hasHost) {
      setRenderedOption(null);
      chartReadyRef.current?.(null);
      return;
    }
    const el = hostRef.current;
    if (!el) return;

    const endMountSpan = perfMonitor.isEnabled()
      ? perfMonitor.start('chart', `chart:mount:${titleRef.current}`)
      : null;
    const chart = echarts.init(el);
    // Canvas export captures the current frame, including any animated clip.
    // Listen before applying options since static charts can finish inline.
    if (!bare) chart.on('finished', () => setRenderedOption(appliedOptionRef.current));
    chartRef.current = chart;
    hostWidthRef.current = el.clientWidth || 640;
    appliedOptionRef.current = null;
    endMountSpan?.();
    chartReadyRef.current?.(chart);

    // ECharts replaces the axis tooltip HTML when the category or highlight
    // changes. Reveal the active row once per new list, leaving manual scroll
    // alone while that list stays open.
    const tooltipObserver = new MutationObserver(records => {
      if (!records.some(({ target }) =>
        target instanceof HTMLElement && target.classList.contains('chart-axis-tooltip')
      )) return;
      const region = el.querySelector<HTMLElement>('.chart-axis-tooltip > [data-tooltip-series]');
      const row = region?.querySelector('[data-active-series]')?.parentElement;
      if (!region || !row || region.clientHeight >= region.scrollHeight) return;
      const top = row.offsetTop;
      const height = row.offsetHeight;
      if (top < region.scrollTop || top + height > region.scrollTop + region.clientHeight) {
        region.scrollTop = top - (region.clientHeight - height) / 2;
      }
    });
    tooltipObserver.observe(el, { childList: true, subtree: true });

    const cancelPendingMedianClear = () => {
      if (clearMedianRafRef.current !== null) {
        cancelAnimationFrame(clearMedianRafRef.current);
        clearMedianRafRef.current = null;
      }
    };

    const applyActiveMedianSeries = (
      nextSeries: string | null,
      selectionChanged = false,
      pointer?: { offsetX: number; offsetY: number },
    ) => {
      cancelPendingMedianClear();
      if (
        chart.isDisposed() ||
        (!hasSeriesMedians(optionRef.current) &&
          !hasInteractiveSeriesLegend(optionRef.current))
      ) {
        return;
      }
      if (nextSeries !== null && legendSelectedRef.current[nextSeries] === false) {
        return;
      }
      const prevSeries = activeMedianSeriesRef.current;
      if (prevSeries === nextSeries && !selectionChanged) {
        return;
      }
      activeMedianSeriesRef.current = nextSeries;
      if (nextSeries !== null && seriesMedianLabels(optionRef.current).some(item => item.name === nextSeries)) {
        lastMedianSeriesRef.current = nextSeries;
      }
      const medianPatch = buildActiveMedianPatch(optionRef.current, nextSeries, {
        selected: legendSelectedRef.current, previous: lastMedianSeriesRef.current, containerWidth: hostWidthRef.current,
      });
      const legendPatch = buildActiveLegendPatch(
        optionRef.current,
        hostWidthRef.current || 640,
        legendPageRef.current,
        nextSeries,
        legendSelectedRef.current
      );
      const tooltipPatch = buildActiveTooltipPatch(optionRef.current, nextSeries);
      if (!medianPatch && !legendPatch && !tooltipPatch) {
        return;
      }
      chart.setOption(
        {
          ...(medianPatch ?? {}),
          ...(legendPatch ?? {}),
          ...(tooltipPatch ?? {}),
        },
        { notMerge: false }
      );
      internalHighlightRef.current = true;
      try {
        // The axis tooltip is cached by category. Moving between two
        // series at the same X does not invalidate its previous formatter.
        // Refresh at the actual pointer, including line segments where
        // ECharts supplies no data index.
        if (tooltipPatch && pointer) {
          chart.dispatchAction({ type: 'hideTip' });
          chart.dispatchAction({ type: 'updateAxisPointer', x: pointer.offsetX, y: pointer.offsetY });
        }
        if (prevSeries !== null) {
          chart.dispatchAction({ type: 'downplay', seriesName: prevSeries });
        }
        if (nextSeries !== null) {
          chart.dispatchAction({ type: 'highlight', seriesName: nextSeries });
        }
      } finally {
        internalHighlightRef.current = false;
      }
    };

    // A shared X value may put multiple lines at exactly the same pixel.
    // Traverse the actual markers instead of trying to hit a one-pixel line.
    const inspect = (step: number) => {
      const items = seriesMedianLabels(optionRef.current)
        .filter(item => legendSelectedRef.current[item.name] !== false);
      if (!items.length) return;
      const index = items.findIndex(item => item.name === activeMedianSeriesRef.current);
      const next = items[(Math.max(0, index) + step + items.length) % items.length];
      applyActiveMedianSeries(next.name);
      if (medianStatusRef.current) medianStatusRef.current.textContent = next.label;
    };
    const focus = () => {
      if (el.matches(':focus-visible')) inspect(0);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.target !== el || event.altKey || event.metaKey || event.ctrlKey) return;
      if (optionRef.current.dataZoom) {
        const range = readBarWindow(chart.getOption() as EChartsOption);
        if (!range) return;
        const span = range.end - range.start;
        const nextStart = {
          Home: range.total - span - 1,
          End: 0,
          ArrowUp: range.start + 1,
          ArrowDown: range.start - 1,
          PageUp: barPageStart(range, 'previous'),
          PageDown: barPageStart(range, 'next'),
        }[event.key];
        if (nextStart === undefined) return;
        event.preventDefault();
        moveBarWindow(chart, range, nextStart);
        return;
      }
      if (!medianStatusRef.current) return;
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      inspect(event.key === 'ArrowDown' ? 1 : -1);
    };
    const blur = () => {
      if (medianStatusRef.current) {
        medianStatusRef.current.textContent = '';
        applyActiveMedianSeries(null);
      }
    };
    el.addEventListener('focus', focus);
    el.addEventListener('keydown', keyDown);
    el.addEventListener('blur', blur);

    // A tap synthesises mouseout after click. Keep the chosen series
    // readable until the next tap, including taps on the empty plot.
    let touch = false;
    const pointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.chart-axis-tooltip')) return;
      touch = event.pointerType === 'touch' &&
        (!!medianStatusRef.current || hasInteractiveSeriesLegend(optionRef.current));
      if (touch) applyActiveMedianSeries(null);
    };
    const pointerEnter = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') touch = false;
    };
    el.addEventListener('pointerenter', pointerEnter);
    el.addEventListener('pointerdown', pointerDown);

    const scheduleMedianClear = () => {
      if (touch || activeMedianSeriesRef.current === null || clearMedianRafRef.current !== null) {
        return;
      }
      clearMedianRafRef.current = requestAnimationFrame(() => {
        clearMedianRafRef.current = null;
        applyActiveMedianSeries(null);
      });
    };

    chart.on('legendselectchanged', (params: unknown) => {
      const sel = (params as { selected?: Record<string, boolean> })?.selected;
      if (sel) {
        legendSelectedRef.current = { ...legendSelectedRef.current, ...sel };
        const last = lastMedianSeriesRef.current;
        if (last !== null && legendSelectedRef.current[last] === false) {
          lastMedianSeriesRef.current = null;
        }
        const current = activeMedianSeriesRef.current;
        if (current !== null && legendSelectedRef.current[current] === false) {
          applyActiveMedianSeries(null, true);
        } else if (current === null && hasSeriesMedians(optionRef.current)) {
          applyActiveMedianSeries(null, true);
        }
      }
    });

    chart.on('mouseover', (params: unknown) => {
      const p = params as {
        componentType?: unknown;
        seriesName?: unknown;
        seriesId?: unknown;
        event?: { offsetX: number; offsetY: number };
      };
      const seriesId = String(p?.seriesId ?? '');
      const isRealSeries =
        p?.componentType === 'series' && !seriesId.startsWith(MEDIAN_SERIES_ID_PREFIX);
      if (
        isRealSeries &&
        typeof p.seriesName === 'string' &&
        p.seriesName.length > 0
      ) {
        applyActiveMedianSeries(p.seriesName, false, p.event);
      }
    });

    chart.on('mouseout', (params: unknown) => {
      const p = params as { componentType?: unknown };
      if (p?.componentType === 'series') {
        scheduleMedianClear();
      }
    });

    chart.on('globalout', () => {
      clearZRenderHoverTarget(chart);
      if (!touch) applyActiveMedianSeries(null);
    });

    chart.on('highlight', (params: unknown) => {
      if (internalHighlightRef.current) return;
      const p = params as {
        notBlur?: boolean;
        seriesName?: unknown;
        batch?: Array<{ seriesName?: unknown }>;
      };
      if (p?.notBlur) return;
      const name =
        typeof p?.seriesName === 'string' && p.seriesName.length > 0
          ? p.seriesName
          : typeof p?.batch?.[0]?.seriesName === 'string' && p.batch[0].seriesName.length > 0
            ? p.batch[0].seriesName
            : null;
      if (name) {
        applyActiveMedianSeries(name);
      }
    });

    chart.on('downplay', (params: unknown) => {
      if (internalHighlightRef.current) return;
      const p = params as { notBlur?: boolean };
      if (p?.notBlur) return;
      scheduleMedianClear();
    });

    chart.on('mousemove', (params: unknown) => {
      const filter = barFilterRef.current;
      const name = barOrLabelName(params);
      if (filter && name !== undefined) chart.getZr().setCursorStyle(filter.canSelect(name) ? 'pointer' : 'default');
    });

    chart.on('click', (params: unknown) => {
      const filter = barFilterRef.current;
      const name = barOrLabelName(params);
      if (name && filter?.canSelect(name)) filter.select(name);
    });

    chart.on('click', (params: unknown) => {
      const p = params as {
        componentType?: unknown;
        seriesId?: unknown;
        dataIndex?: number;
        name?: string;
        seriesName?: string;
        value?: unknown;
      };
      if (
        p?.componentType === 'markLine' ||
        String(p?.seriesId ?? '').startsWith(MEDIAN_SERIES_ID_PREFIX)
      ) {
        return;
      }
      if (touch && p.seriesName) applyActiveMedianSeries(p.seriesName);
      if (clickRef.current && p?.name !== undefined) {
        clickRef.current({
          name: String(p.name),
          dataIndex: p.dataIndex,
          seriesName: p.seriesName ? String(p.seriesName) : undefined,
          value: p.value,
        });
      }
    });

    chart.on('georoam', () => mapViewChangeRef.current?.('roam'));
    chart.on('datazoom', () => {
      const applied = appliedOptionRef.current;
      if (!applied?.dataZoom) return;
      const range = readBarWindow(chart.getOption() as EChartsOption);
      if (range) setBarScroll({ option: applied, range });
    });

    let resizeRafId: number | null = null;
    const ro = new ResizeObserver(() => {
      if (resizeRafId !== null) return;
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;
        if (chart.isDisposed()) return;
        const w = el.clientWidth;
        const h = el.clientHeight;
        if (w <= 0 || h <= 0) return;
        chart.resize();
        if (appliedOptionRef.current) mapViewChangeRef.current?.('resize');
        if (Math.abs(w - hostWidthRef.current) >= 24) {
          if (optionRef.current.legend) {
            hostWidthRef.current = w;
            const resolved = resolveResponsiveLegend(
              optionRef.current,
              w,
              legendPageRef.current,
              legendSelectedRef.current,
              lastMedianSeriesRef.current
            );
            legendPageRef.current = resolved.page;
            setLegendPage(resolved.page);
            setLegendTotalPages(resolved.totalPages);
            cancelPendingMedianClear();
            activeMedianSeriesRef.current = null;
            if (medianStatusRef.current) medianStatusRef.current.textContent = '';
            setRenderedOption(null);
            chart.setOption(
              prepareChartOption(preserveBarScroll(chart, resolved.option), w, clickableLabelsRef.current),
              mergeOptionRef.current
                ? { notMerge: false, replaceMerge: ['legend'] }
                : { notMerge: true }
            );
          } else {
            const adapted = adaptChartGrid(optionRef.current, w);
            hostWidthRef.current = w;
            if (adapted !== optionRef.current) {
              cancelPendingMedianClear();
              activeMedianSeriesRef.current = null;
              setRenderedOption(null);
              chart.setOption(
                preserveBarScroll(chart,
                  applyAnimationDefaults(clickableLabelsRef.current ? withClickableLabels(adapted) : adapted)),
                mergeOptionRef.current ? { notMerge: false } : { notMerge: true }
              );
            }
          }
        }
      });
    });
    ro.observe(el);

    return () => {
      el.removeEventListener('focus', focus);
      el.removeEventListener('keydown', keyDown);
      el.removeEventListener('blur', blur);
      el.removeEventListener('pointerenter', pointerEnter);
      el.removeEventListener('pointerdown', pointerDown);
      if (resizeRafId !== null) {
        cancelAnimationFrame(resizeRafId);
      }
      cancelPendingMedianClear();
      activeMedianSeriesRef.current = null;
      lastMedianSeriesRef.current = null;
      ro.disconnect();
      tooltipObserver.disconnect();
      appliedOptionRef.current = null;
      chartReadyRef.current?.(null);
      // ZRender 6.1 can queue another frame even for small heatmaps. Disposal
      // drops the layers but leaves that paint pending. An empty synchronous
      // refresh supersedes it without advancing animations or firing finished.
      const zr = chart.getZr();
      if (zr.storage.getDisplayList().some(item => item.incremental)) {
        zr.clear();
        zr.refreshImmediately(true);
      }
      chart.dispose();
      chartRef.current = null;
    };
  }, [bare, hasHost]);

  useEffect(() => {
    if (!chartRef.current || !hasHost) return;
    setRenderedOption(null);
    if (optionUsesWorldMap(option) && !isWorldMapRegistered()) {
      let cancelled = false;
      void ensureWorldMapRegistered()
        .then(() => {
          if (!cancelled) setWorldMapReady(true);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
    const endSetOptionSpan = perfMonitor.isEnabled()
      ? perfMonitor.start('chart', `chart:setOption:${titleRef.current}`)
      : null;
    const w = hostRef.current?.clientWidth || hostWidthRef.current || 640;
    hostWidthRef.current = w;
    syncSelectionForOption(option);
    optionRef.current = resolveColors(option);
    const resolved = resolveResponsiveLegend(
      optionRef.current,
      w,
      legendPageRef.current,
      legendSelectedRef.current
    );
    legendPageRef.current = resolved.page;
    setLegendPage(resolved.page);
    setLegendTotalPages(resolved.totalPages);
    const replaceOption = !appliedOptionRef.current || !mergeOption || appliedResetKeyRef.current !== optionResetKey;
    appliedOptionRef.current = option;
    appliedResetKeyRef.current = optionResetKey;
    if (clearMedianRafRef.current !== null) {
      cancelAnimationFrame(clearMedianRafRef.current);
      clearMedianRafRef.current = null;
    }
    activeMedianSeriesRef.current = null;
    lastMedianSeriesRef.current = null;
    if (medianStatusRef.current) medianStatusRef.current.textContent = '';
    chartRef.current.setOption(
      prepareChartOption(resolved.option, w, clickableLabels),
      replaceOption
        ? { notMerge: true }
        : { notMerge: false, replaceMerge: ['legend'] }
    );
    endSetOptionSpan?.();
    if (!mapViewChangeRef.current) return;
    let renderedRafId: number | null = requestAnimationFrame(() => {
      renderedRafId = null;
      mapViewChangeRef.current?.('render');
    });
    return () => {
      if (renderedRafId !== null) {
        cancelAnimationFrame(renderedRafId);
      }
    };
  }, [option, bare, hasHost, mergeOption, optionResetKey, worldMapReady, clickableLabels]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      chartRef.current?.resize();
    });
    return () => cancelAnimationFrame(id);
  }, [isFullscreen]);

  const handleLegendPageChange = (nextPage: number) => {
    const clamped = Math.max(0, Math.min(nextPage, legendTotalPages - 1));
    if (clearMedianRafRef.current !== null) {
      cancelAnimationFrame(clearMedianRafRef.current);
      clearMedianRafRef.current = null;
    }
    activeMedianSeriesRef.current = null;
    if (medianStatusRef.current) medianStatusRef.current.textContent = '';
    legendPageRef.current = clamped;
    setLegendPage(clamped);
    const resolved = resolveResponsiveLegend(
      optionRef.current,
      hostWidthRef.current || 640,
      clamped,
      legendSelectedRef.current
    );
    // ECharts also applies replaceMerge to the active media rule. A rule
    // that only sets tick spacing would then remove the new legend.
    if (resolved.option.media?.length) {
      const next = prepareChartOption(preserveBarScroll(chartRef.current, resolved.option), hostWidthRef.current || 640, clickableLabels);
      chartRef.current?.setOption({ ...next, animation: false }, { notMerge: true });
      return;
    }
    chartRef.current?.setOption(
      {
        legend: resolved.option.legend,
        ...buildActiveMedianPatch(optionRef.current, null, {
          selected: legendSelectedRef.current, previous: lastMedianSeriesRef.current, containerWidth: hostWidthRef.current,
        }),
        ...(buildActiveTooltipPatch(optionRef.current, null) ?? {}),
      },
      { notMerge: false, replaceMerge: ['legend'] }
    );
  };

  const handleDownloadPng = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const exportSettings = {
      type: 'png' as const,
      pixelRatio: 2,
      backgroundColor: getComputedStyle(hostRef.current ?? document.documentElement)
        .getPropertyValue('--bg-surface').trim() || '#151922',
    };
    const width = chart.getWidth();
    const fullLegend = buildFullLegendExport(
      optionRef.current, width, chart.getHeight(), legendSelectedRef.current, lastMedianSeriesRef.current,
    );
    const pixelWidth = width * exportSettings.pixelRatio;
    const pixelHeight = (fullLegend?.height ?? chart.getHeight()) * exportSettings.pixelRatio;
    if (pixelWidth > MAX_PNG_EDGE || pixelHeight > MAX_PNG_EDGE || pixelWidth * pixelHeight > MAX_PNG_PIXELS) {
      setPngError({ option, message: 'This chart is too large to save as PNG. Use fewer series or categories in Chart Explorer.' });
      return;
    }
    let exportChart: ECharts | undefined;
    try {
      if (fullLegend) {
        exportChart = echarts.init(document.createElement('div'), undefined, { width, height: fullLegend.height });
        exportChart.setOption(adaptChartGrid(preserveBarScroll(chart, fullLegend.option), width));
      }
      const url = (exportChart ?? chart).getDataURL(exportSettings);
      if (!url?.startsWith('data:image/png')) throw new Error('PNG rendering failed');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
      a.click();
      setPngError(undefined);
    } catch {
      setPngError({ option, message: 'Could not save this chart as PNG. Try fewer series or categories in Chart Explorer.' });
    } finally {
      exportChart?.dispose();
    }
  };

  const blockSize = bare ? (isFullscreen ? '100%' : height || '100%') : isFullscreen ? undefined : height;
  let content: ReactNode;
  if (emptyMessage) {
    content = (
      <div role="status"
        style={{
          blockSize,
          flex: !bare && isFullscreen ? 1 : undefined,
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr)',
          placeItems: 'center',
          textAlign: 'center',
          overflowWrap: 'anywhere',
          paddingInline: 16,
          color: 'var(--text-muted)',
        }}
      >
        <div className="chart-empty" style={{ maxInlineSize: '100%' }}>
          <span>{emptyMessage}</span>
          {emptyAction}
        </div>
      </div>
    );
  } else {
    content = (
      <>
        <div
          ref={hostRef}
          className="chart-host"
          aria-busy={bare ? undefined : loading || option !== renderedOption}
          tabIndex={inspectMedians || scrollBars ? 0 : undefined}
          role={inspectMedians || scrollBars ? 'group' : undefined}
          aria-label={scrollBars ? `${title}. Use arrow keys to scroll the bars.`
            : inspectMedians ? `${title}. Use up and down arrows to inspect medians.` : undefined}
          style={{ blockSize, opacity: loading ? 0.5 : 1 }}
        />
        {inspectMedians && <span ref={medianStatusRef} role="status" className="visually-hidden" />}
      </>
    );
  }
  const legendPager = hasHost && legendTotalPages > 1 && (
    <div className="chart-legend-pager" role="navigation" aria-label="Legend pages">
      <button
        type="button"
        className="btn btn-ghost btn-sm chart-legend-pager-btn"
        onClick={() => handleLegendPageChange(legendPage - 1)}
        disabled={legendPage <= 0}
        aria-label="Previous legend page"
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <span className="chart-legend-pager-label">
        {legendPage + 1} / {legendTotalPages}
      </span>
      <button
        type="button"
        className="btn btn-ghost btn-sm chart-legend-pager-btn"
        onClick={() => handleLegendPageChange(legendPage + 1)}
        disabled={legendPage >= legendTotalPages - 1}
        aria-label="Next legend page"
      >
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
  const barPager = barWindow && (
    <div className="chart-bar-pager" role="navigation" aria-label="Chart rows">
      <button type="button" className="btn btn-ghost btn-sm" aria-label="Previous bars"
        disabled={loading || option !== renderedOption || barWindow.end === barWindow.total - 1}
        onClick={() => moveBarWindow(chartRef.current, barWindow, barPageStart(barWindow, 'previous'))}>
        <ChevronLeft size={16} aria-hidden="true" />
      </button>
      <span role="status">
        {`${(barWindow.total - barWindow.end).toLocaleString()}–${(barWindow.total - barWindow.start).toLocaleString()} of ${barWindow.total.toLocaleString()}`}
      </span>
      <button type="button" className="btn btn-ghost btn-sm" aria-label="Next bars"
        disabled={loading || option !== renderedOption || barWindow.start === 0}
        onClick={() => moveBarWindow(chartRef.current, barWindow, barPageStart(barWindow, 'next'))}>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
  if (bare) return <>{content}{legendPager}{barPager}</>;

  const card = (
    <section ref={panelRef} className={`card ${className} ${isFullscreen ? 'is-fullscreen' : ''}`.trim()}
      role={isFullscreen ? 'dialog' : undefined}
      aria-modal={isFullscreen || undefined}
      aria-label={isFullscreen ? title : undefined}
    >
      <ChartCardHeader
        title={title}
        subtitle={subtitle}
        scope={scope}
        toolbar={headerRight}
        viewControl={viewControl}
        optionReserve={optionReserve}
        actions={[
          ...chartNavigationActions(title, onOpenInExplorer, onAddToDashboard),
          ...actions,
          {
            id: 'png', icon: Camera, label: 'Save chart as PNG',
            ariaLabel: `Save ${title} screenshot as PNG`, tooltip: 'Save chart screenshot (PNG)',
            disabled: loading || Boolean(emptyMessage) || option !== renderedOption,
            run: handleDownloadPng,
          },
        ]}
        fullscreen={<FullscreenButton isFullscreen={isFullscreen} onToggle={toggleFullscreen} title={title} />}
      />

      {pngError?.option === option && <p className="card-subtitle" role="status">{pngError.message}</p>}
      {content}
      {legendPager}
      {barPager}
      {isFullscreen && renderDataTable?.(true)}
    </section>
  );
  return <>{card}{!isFullscreen && renderDataTable?.(false)}</>;
}
