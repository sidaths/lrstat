import { createContext, useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChartActions, type ChartAction } from './ChartActions';
import './ChartCardHeader.css';

export const CompactChartViews = createContext(false);

interface ChartCardHeaderProps {
  title: string;
  subtitle?: ReactNode;
  scope?: ReactNode;
  toolbar?: ReactNode;
  viewControl?: ReactNode;
  optionReserve?: readonly ReactNode[];
  actions: readonly ChartAction[];
  fullscreen: ReactNode;
}

interface HeaderLayout {
  below: boolean;
  compactActions: boolean;
  compactViews: boolean;
}

const narrowLayout: HeaderLayout = { below: true, compactActions: true, compactViews: true };
const width = (element: Element | null) => element?.getBoundingClientRect().width ?? 0;

function measureHeader(header: HTMLDivElement, actionCount: number): HeaderLayout {
  const available = width(header);
  const style = getComputedStyle(header);
  const metrics = (name: string) => parseFloat(style.getPropertyValue(`--chart-${name}`));
  const actionSize = metrics('action-size');
  const actionGap = metrics('action-gap');
  const headerGap = metrics('header-gap');
  const toolbarGap = metrics('toolbar-gap');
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
  const directTools = toolsWidth(views);

  if (firstRow(directActions, directTools) <= available) {
    return { below: false, compactActions: false, compactViews: false };
  }
  const compactActions = actionCount > 1;
  if (firstRow(collapsedActions, directTools) <= available) {
    return { below: false, compactActions, compactViews: false };
  }
  if (picker && picker < views && firstRow(collapsedActions, toolsWidth(picker)) <= available) {
    return { below: false, compactActions, compactViews: true };
  }
  // Once the tools move below the subtitle, only the title competes with the actions.
  return {
    below: true,
    compactActions: compactActions && firstRow(directActions, 0) > available,
    compactViews: views > 0 && directTools > available,
  };
}

export function ChartCardHeader({ title, subtitle, scope, toolbar, viewControl, optionReserve, actions, fullscreen }: ChartCardHeaderProps) {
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
    if (next.below === current.below && next.compactActions === current.compactActions && next.compactViews === current.compactViews) return;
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
      '.chart-header-title-size, .chart-header-options, .chart-header-option-size, .chart-view-tabs-size, .chart-view-picker-size'
    )];
    if (next.length === observed.current.length && next.every((target, index) => target === observed.current[index])) return;
    resize.disconnect();
    for (const target of next) resize.observe(target);
    observed.current = next;
    measure();
  });

  const hasToolbar = Boolean(toolbar || viewControl);
  return (
    <div ref={header} className={`card-header chart-card-header${hasToolbar ? ' has-toolbar' : ''}`}
      data-tools-below={layout.below || undefined}>
      <h3 className="card-title">{title}</h3>
      {(subtitle || scope) && <div className="chart-header-context">
        {subtitle && <p className="card-subtitle">{subtitle}</p>}
        {scope}
      </div>}
      {hasToolbar && <div className="card-toolbar">
        <CompactChartViews value={layout.compactViews}>
          {toolbar && <div className="chart-header-options">{toolbar}</div>}
          {viewControl}
        </CompactChartViews>
      </div>}
      <ChartActions title={title} actions={actions} fullscreen={fullscreen} collapsed={layout.compactActions} />
      <div className="chart-header-sizes" aria-hidden="true" inert>
        <span className="chart-header-title-size" data-title={title} />
        {optionReserve?.map((sample, index) => <div className="chart-header-option-size" key={index}>{sample}</div>)}
      </div>
    </div>
  );
}
