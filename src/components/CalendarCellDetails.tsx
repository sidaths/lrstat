import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { applyChartTooltipStyle, tooltipOffset } from '../lib/chartTooltip';
import type { ResolvedTheme } from '../types/photo';
import './CalendarCellDetails.css';

interface CalendarDetail {
  label: string;
  count: number;
}

interface Props {
  anchor: HTMLButtonElement;
  initialPoint?: { x: number; y: number };
  theme: ResolvedTheme;
  id: string;
  title: string;
  status: string;
  breakdownLabel: string;
  rows: readonly CalendarDetail[];
  emptyMessage: string;
  onEnter: () => void;
  onLeave: () => void;
}

export function CalendarCellDetails({
  anchor, initialPoint, theme, id, title, status, breakdownLabel, rows, emptyMessage, onEnter, onLeave,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current) applyChartTooltipStyle(box.current, theme);
  }, [theme]);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const body = anchor.closest('.activity-calendar-body');
    let rect = anchor.getBoundingClientRect();
    // Keep the cursor relative to its cell across scrolling and late breakdown results.
    let dx = initialPoint ? initialPoint.x - rect.left : 0;
    let dy = initialPoint ? initialPoint.y - rect.top : 0;
    let width: number, height: number, viewportWidth: number, viewportHeight: number;
    let scrollable = false;
    const place = () => {
      // Put enterable lists against the cell edge so the pointer can reach
      // them without passing over another date. Keep the focused cell clear too.
      const followCursor = initialPoint && !scrollable;
      const center = rect.left + (initialPoint ? dx : rect.width / 2);
      const x = followCursor ? tooltipOffset(center, width, viewportWidth)
        : Math.max(0, Math.min(center - width / 2, viewportWidth - width));
      const y = followCursor ? tooltipOffset(rect.top + dy, height, viewportHeight)
        : rect.bottom + height + 2 <= viewportHeight ? rect.bottom + 2 : Math.max(0, rect.top - height - 2);
      element.toggleAttribute('data-following', !!followCursor && !!element.style.transform);
      element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    };
    const measure = () => {
      rect = anchor.getBoundingClientRect();
      width = element.offsetWidth;
      height = element.offsetHeight;
      viewportWidth = document.documentElement.clientWidth;
      viewportHeight = window.innerHeight;
      const list = element.querySelector('dl');
      scrollable = !!list && list.scrollHeight > list.clientHeight;
      element.toggleAttribute('data-scrollable', scrollable);
      const bounds = body?.getBoundingClientRect();
      const visible = anchor.isConnected && rect.bottom > Math.max(0, bounds?.top ?? 0) &&
        rect.top < Math.min(viewportHeight, bounds?.bottom ?? viewportHeight);
      element.style.visibility = visible ? 'visible' : 'hidden';
      place();
    };
    const follow = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      dx = event.clientX - rect.left;
      dy = event.clientY - rect.top;
      place();
    };
    const scrollFromCell = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
      const list = element.querySelector('dl');
      if (!list || list.scrollHeight <= list.clientHeight) return;
      const offsets: Record<string, number> = {
        ArrowDown: 24, ArrowUp: -24, PageDown: list.clientHeight, PageUp: -list.clientHeight,
        Home: -list.scrollHeight, End: list.scrollHeight,
      };
      if (!Object.hasOwn(offsets, event.key)) return;
      event.preventDefault();
      list.scrollTop += offsets[event.key];
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(anchor);
    if (initialPoint) anchor.addEventListener('pointermove', follow);
    anchor.addEventListener('keydown', scrollFromCell);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      observer.disconnect();
      anchor.removeEventListener('pointermove', follow);
      anchor.removeEventListener('keydown', scrollFromCell);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [anchor, initialPoint, theme]);

  return createPortal(
    <div className="activity-calendar-tooltip" role="tooltip" id={id} ref={box}
      onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <div aria-hidden="true"><strong className="activity-calendar-tooltip-title">{title}</strong>{status}</div>
      {breakdownLabel && <>
        <div className="activity-calendar-tooltip-label">{breakdownLabel}</div>
        {rows.length ? (
          <dl key={title} className="activity-calendar-tooltip-list">{rows.map(row => (
            <div key={row.label}><dt>{row.label}</dt><dd>{row.count.toLocaleString()}</dd></div>
          ))}</dl>
        ) : <div>{emptyMessage}</div>}
      </>}
    </div>, anchor.closest('.card.is-fullscreen') ?? document.body,
  );
}
