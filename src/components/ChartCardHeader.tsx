import { createContext, useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChartActions, type ChartAction } from './ChartActions';
import './ChartCardHeader.css';

export const CompactChartViews = createContext(false);
export const ChartTableHeaderTarget = createContext<RefObject<HTMLDivElement | null> | null>(null);

interface ChartCardHeaderProps {
  title: string;
  subtitle?: ReactNode;
  scope?: ReactNode;
  toolbar?: ReactNode;
  viewControl?: ReactNode;
  tableToolsRef: RefObject<HTMLDivElement | null>;
  optionReserve?: readonly ReactNode[];
  actions: readonly ChartAction[];
  fullscreen: ReactNode;
}

interface HeaderLayout {
  below: boolean;
  compactActions: boolean;
  compactViews: boolean;
  tableTools: 'icon' | 'label' | 'count';
}

const narrowLayout: HeaderLayout = { below: true, compactActions: true, compactViews: true, tableTools: 'icon' };
const width = (element: Element | null) => element?.getBoundingClientRect().width ?? 0;

function measureHeader(header: HTMLDivElement, actionCount: number): HeaderLayout {
  const available = width(header);
  const style = getComputedStyle(header);
  const metrics = (name: string) => parseFloat(style.getPropertyValue(`--chart-${name}`));
  const actionSize = metrics('action-size');
  const actionGap = metrics('action-gap');
  const headerGap = metrics('header-gap');
  const toolbarGap = metrics('toolbar-gap');
  const reset = header.querySelector('.chart-table-header-slot')?.hasChildNodes() ? metrics('view-height') : 0;
  const title = width(header.querySelector('.chart-header-title-size'));
  const views = width(header.querySelector('.chart-view-tabs-size'));
  const picker = width(header.querySelector('.chart-view-picker-size'));
  const options = header.querySelector('.chart-header-options');

  // Options use their natural width up to the space available to the row.
  // Static samples account for optional controls from the other saved views.
  const liveOptions = Math.max(width(options), options?.scrollWidth ?? 0);
  const optionWidth = Math.max(liveOptions, ...Array.from(header.querySelectorAll('.chart-header-option-size'), width));

  const toolsWidth = (viewWidth: number) => optionWidth + viewWidth + (optionWidth && viewWidth ? toolbarGap : 0);
  const firstRow = (actions: number, tools: number) => title + actions + headerGap + (tools ? headerGap + tools : 0);
  const directActions = actionSize + actionCount * (actionSize + actionGap);
  const collapsedActions = actionCount > 1 ? actionSize * 2 + actionGap : directActions;
  function wrappedTitleHeight(availableWidth: number) {
    const sample = header.querySelector<HTMLElement>('.chart-header-title-wrap')!;
    sample.style.inlineSize = `${availableWidth}px`;
    return sample.getBoundingClientRect().height;
  }

  // Use spare room for the label and count. A wrapped title can also make
  // room for the label if it still fits in the same number of lines.
  const withTableTools = (below: boolean, compactActions: boolean, compactViews: boolean): HeaderLayout => {
    const actions = compactActions ? collapsedActions : directActions;
    const tools = toolsWidth(compactViews ? picker : views);
    const used = below ? tools : firstRow(actions, tools);
    const spare = available - used - (tools ? toolbarGap : headerGap);
    const label = metrics('reset-label-width');
    const count = metrics('reset-count-width') + toolbarGap;
    const titleWithLabel = title + spare - label;
    const titleWithIcon = title + spare - reset;
    const canUseLabel = spare >= label || (!below && reset > 0 && titleWithLabel > 0 &&
      wrappedTitleHeight(titleWithLabel) <= wrappedTitleHeight(titleWithIcon));
    const tableTools = !reset || !canUseLabel ? 'icon' : spare < label + count ? 'label' : 'count';
    return { below, compactActions, compactViews, tableTools };
  };
  const directTools = toolsWidth(views);

  if (!directTools) return withTableTools(false, actionCount > 1 && firstRow(directActions, 0) > available, false);
  if (firstRow(directActions, directTools) <= available) {
    return withTableTools(false, false, false);
  }
  const compactActions = actionCount > 1;
  if (firstRow(collapsedActions, directTools) <= available) {
    return withTableTools(false, compactActions, false);
  }
  if (picker && picker < views && firstRow(collapsedActions, toolsWidth(picker)) <= available) {
    return withTableTools(false, compactActions, true);
  }
  // Once the tools move below the subtitle, only the title competes with the actions.
  return withTableTools(
    true,
    compactActions && firstRow(directActions, 0) > available,
    views > 0 && directTools + (reset ? reset + toolbarGap : 0) > available,
  );
}

export function ChartCardHeader({
  title, subtitle, scope, toolbar, viewControl, tableToolsRef, optionReserve, actions, fullscreen,
}: ChartCardHeaderProps) {
  const header = useRef<HTMLDivElement>(null);
  const observer = useRef<ResizeObserver>(null);
  const observed = useRef<Element[]>([]);
  const previous = useRef(narrowLayout);
  const [layout, setLayout] = useState(narrowLayout);
  const measure = useCallback(() => {
    const element = header.current;
    if (!element || !width(element)) return;
    const next = measureHeader(element, actions.length);
    const current = previous.current;
    if (next.below === current.below && next.compactActions === current.compactActions
      && next.compactViews === current.compactViews && next.tableTools === current.tableTools) return;
    previous.current = next;
    setLayout(next);
  }, [actions.length]);

  useLayoutEffect(() => {
    const resize = new ResizeObserver(measure);
    observer.current = resize;
    return () => {
      resize.disconnect();
      observed.current = [];
    };
  }, [measure]);
  useLayoutEffect(() => {
    const element = header.current;
    const resize = observer.current;
    if (!element || !resize) return;
    const next = [element, ...element.querySelectorAll(
      '.chart-header-title-size, .chart-header-options, .chart-header-option-size, .chart-view-tabs-size, .chart-view-picker-size, .chart-table-header-slot'
    )];
    if (next.length === observed.current.length && next.every((target, index) => target === observed.current[index])) return;
    resize.disconnect();
    for (const target of next) resize.observe(target);
    observed.current = next;
    measure();
  });

  return (
    <div ref={header} className="card-header chart-card-header"
      data-tools-below={layout.below || undefined} data-table-tools={layout.tableTools}>
      <h3 className="card-title">{title}</h3>
      {(subtitle || scope) && <div className="chart-header-context">
        {subtitle && <p className="card-subtitle">{subtitle}</p>}
        {scope}
      </div>}
      <div className="card-toolbar">
        <CompactChartViews value={layout.compactViews}>
          {toolbar && <div className="chart-header-options">{toolbar}</div>}
          <div className="chart-header-views">
            <div className="chart-table-header-slot" ref={tableToolsRef} />
            {viewControl}
          </div>
        </CompactChartViews>
      </div>
      <ChartActions title={title} actions={actions} fullscreen={fullscreen} collapsed={layout.compactActions} />
      <div className="chart-header-sizes" aria-hidden="true" inert>
        <span className="chart-header-title-size" data-title={title} />
        <span className="chart-header-title-wrap" data-title={title} />
        {optionReserve?.map((sample, index) => <div className="chart-header-option-size" key={index}>{sample}</div>)}
      </div>
    </div>
  );
}
