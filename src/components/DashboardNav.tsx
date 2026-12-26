import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronDown, LayoutDashboard } from 'lucide-react';
import type { DashboardPage } from '../lib/dashboardRoutes';
import type { ActiveTab } from '../lib/urlState';
import { DashboardIcon } from './DashboardIcon';
import './DashboardNav.css';

interface Props {
  pages: readonly DashboardPage[];
  activeTab: ActiveTab;
  tabHref: (tab: ActiveTab) => string;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenDashboardManager: () => void;
}

function headerContentBounds(header: HTMLElement, style = getComputedStyle(header)) {
  const { left, right } = header.getBoundingClientRect();
  return {
    left: left + parseFloat(style.paddingLeft),
    right: right - parseFloat(style.paddingRight),
  };
}

function tabContent(item: DashboardPage, overflowed = false) {
  return (
    <>
      <span className="nav-tab-icon"><DashboardIcon icon={item.icon} /></span>
      {overflowed
        ? <span className="dashboard-overflow-title">{item.label}</span>
        : <span className="nav-tab-label" aria-hidden="true">
          <span className="nav-tab-label-text">{item.label}</span>
        </span>}
    </>
  );
}

export function DashboardNav({
  pages, activeTab, tabHref, onSelectTab, onOpenDashboardManager,
}: Props) {
  const nav = useRef<HTMLElement>(null);
  const sizingRow = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement>(null);
  const overflow = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const focusOnOpen = useRef(0);
  const focusBeforeResize = useRef<HTMLElement | null>(null);
  const hoveredTab = useRef<HTMLAnchorElement | null>(null);
  const measuredWidth = useRef(-1);
  const iconWidth = useRef(34);
  const labelWidths = useRef(new Map<string, number>());
  const labelLimit = useRef(0);
  const panelId = useId();
  const [limit, setLimit] = useState(0);
  const [open, setOpen] = useState(false);
  const visible = pages.slice(0, limit);
  const activeIndex = pages.findIndex(item => item.id === activeTab);
  const lastIndex = limit > 0 && activeIndex >= limit ? activeIndex : limit - 1;
  const last = pages[lastIndex];
  const remaining = pages.filter((_, index) => index >= limit - 1 && index !== lastIndex);
  const firstOverflowId = remaining[0]?.id;

  function sizeLabels() {
    nav.current?.querySelectorAll<HTMLElement>('a.nav-tab[data-dashboard-tab]').forEach(link => {
      const width = labelWidths.current.get(link.dataset.dashboardTab ?? '') ?? 0;
      link.style.setProperty('--dashboard-tab-label-width', Math.min(width, labelLimit.current) + 'px');
    });
  }

  function clearHover() {
    hoveredTab.current?.style.removeProperty('--dashboard-hover-padding');
    hoveredTab.current = null;
    if (tail.current) delete tail.current.dataset.linkHover;
  }

  function clearInputMode() {
    clearHover();
    if (nav.current) delete nav.current.dataset.pointerLabel;
  }

  function hoverTab(link: HTMLAnchorElement, clientX: number, focused?: HTMLAnchorElement | null) {
    if (hoveredTab.current === link) return;
    const container = nav.current;
    const previous = hoveredTab.current?.isConnected ? hoveredTab.current :
      focused ?? container?.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
    const carriedWidth = parseFloat(previous?.style.getPropertyValue('--dashboard-hover-padding') ?? '') || 0;
    const cap = labelLimit.current;
    const labelWidth = Math.min(cap, labelWidths.current.get(link.dataset.dashboardTab ?? '') ?? 0);
    const previousWidth = Math.min(cap, (labelWidths.current.get(previous?.dataset.dashboardTab ?? '') ?? 0) + carriedWidth);
    const difference = previousWidth - labelWidth;
    const padding = previous && previous !== link && difference > 0
      ? handoffPadding(previous, link, clientX, labelWidth, difference) : 0;

    clearHover();
    hoveredTab.current = link;
    if (link.parentElement === tail.current && tail.current) tail.current.dataset.linkHover = 'true';
    if (padding > 0) link.style.setProperty('--dashboard-hover-padding', padding + 'px');
  }

  function handoffPadding(previous: HTMLAnchorElement, link: HTMLAnchorElement,
    clientX: number, labelWidth: number, difference: number) {
    const icon = iconWidth.current;
    const incoming = link.getBoundingClientRect();
    const oldVisible = previous.getBoundingClientRect().width - icon;
    const newVisible = incoming.width - icon;
    const before = previous.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING;
    const rtl = getComputedStyle(link).direction === 'rtl';
    const inlineStart = rtl ? -incoming.right : incoming.left;
    const naturalStart = inlineStart + (oldVisible + newVisible - labelWidth) / 2 - (before ? oldVisible : 0);
    const naturalEnd = naturalStart + icon + labelWidth;
    const previousCenter = naturalStart + icon / 2 + (before ? difference : -difference) / 2;
    const pointer = rtl ? -clientX : clientX;
    // Keep the pointer and the old icon center in range as the centered labels trade places.
    const distance = Math.min(Math.min(pointer, previousCenter) - naturalStart, naturalEnd - Math.max(pointer, previousCenter));
    return Math.min(difference, 2 * (2 - distance));
  }

  function enterTab(event: ReactPointerEvent<HTMLAnchorElement>) {
    if (event.pointerType === 'touch' || open) return;
    if (!nav.current?.dataset.pointerLabel && nav.current?.querySelector('.nav-tab:focus-visible')) return;
    hoverTab(event.currentTarget, event.clientX);
  }

  function preferPointerLabel(event: ReactPointerEvent<HTMLElement>) {
    if (event.pointerType === 'touch' || event.currentTarget.dataset.pointerLabel || open) return;
    const focused = event.currentTarget.querySelector<HTMLAnchorElement>('a.nav-tab:focus-visible');
    event.currentTarget.dataset.pointerLabel = 'true';
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a.nav-tab') : null;
    if (link) hoverTab(link, event.clientX, focused);
  }

  function trackHover(event: ReactPointerEvent<HTMLElement>) {
    if (!(event.target instanceof Element) || event.target.closest('a.nav-tab')) return;
    if (tail.current?.dataset.linkHover && tail.current.contains(event.target)) return;
    clearHover();
  }

  function positionPanel() {
    const container = nav.current;
    const header = container?.parentElement;
    const control = trigger.current;
    const menu = panel.current;
    if (!container || !header || !control || !menu) return;
    const bounds = headerContentBounds(header);
    const target = control.getBoundingClientRect();
    const width = menu.getBoundingClientRect().width;
    const desired = getComputedStyle(container).direction === 'rtl' ? target.left : target.right - width;
    const left = Math.max(bounds.left, Math.min(desired, bounds.right - width));
    menu.style.left = (left - container.getBoundingClientRect().left) + 'px';
  }

  useLayoutEffect(() => {
    const container = nav.current;
    const header = container?.parentElement;
    const actions = header?.querySelector('.header-actions');
    const row = sizingRow.current;
    const sample = row?.querySelector('.nav-tab');
    const chevron = row?.querySelector('.dashboard-overflow-trigger');
    if (!container || !header || !actions || !row || !sample || !chevron) return;
    let lastLimit = -1;
    let frame = 0;

    function measure() {
      if (!container || !header || !actions || !row || !sample || !chevron) return;
      const gap = parseFloat(getComputedStyle(row).columnGap);
      iconWidth.current = sample.getBoundingClientRect().width;
      const tabWidth = iconWidth.current + gap;
      const chevronWidth = chevron.getBoundingClientRect().width + gap;
      const iconsWidth = (count: number) =>
        Math.max(0, count * tabWidth + (count < pages.length ? chevronWidth : 0) - gap);
      const minimumCount = Math.min(1, pages.length);
      const widths = new Map(Array.from(
        container.querySelectorAll<HTMLElement>('[data-nav-name-size]'),
        el => [el.dataset.navNameSize ?? '', el.getBoundingClientRect().width] as const));
      const maximumLabel = parseFloat(getComputedStyle(container).getPropertyValue('--dashboard-nav-label-max'));
      const widestLabel = Math.min(maximumLabel, Math.max(0, ...widths.values()));
      // At the single-dashboard limit only one label can be open.
      const navMinimum = iconsWidth(minimumCount) + Math.min(72, widestLabel);

      const headerStyle = getComputedStyle(header);
      const bounds = headerContentBounds(header, headerStyle);
      const headerWidth = bounds.right - bounds.left;
      const actionsWidth = actions.getBoundingClientRect().width;
      const brandMinimum = parseFloat(headerStyle.getPropertyValue('--header-brand-min'));
      const sideMinimum = Math.max(brandMinimum, actionsWidth);
      const centralBudget = headerWidth - 2 * parseFloat(headerStyle.columnGap);
      const edgeBudget = (centralBudget - navMinimum) / 2;
      const wrapped = edgeBudget < sideMinimum;
      const allFitEdge = (centralBudget - iconsWidth(pages.length) - widestLabel) / 2;
      // Equal outer tracks anchor the dashboard strip to the header center.
      const sideTrack = Math.max(sideMinimum, Math.min(242, edgeBudget, allFitEdge));
      header.dataset.navWrapped = String(wrapped);
      header.style.setProperty('--header-side-track', sideTrack + 'px');

      const available = container.getBoundingClientRect().width;
      if (available !== measuredWidth.current) {
        clearHover();
        measuredWidth.current = available;
      }
      const cap = Math.max(0, Math.min(widestLabel, available - iconsWidth(minimumCount)));
      const count = iconsWidth(pages.length) + cap <= available ? pages.length :
        Math.max(minimumCount, Math.floor((available + gap - chevronWidth - cap) / tabWidth));
      labelWidths.current = widths;
      labelLimit.current = cap;
      sizeLabels();
      positionPanel();
      if (count === lastLimit) return;
      lastLimit = count;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && container.contains(focused)) focusBeforeResize.current = focused;
      setLimit(count);
    }

    measure();
    // A row change can change the header's block size. Apply it outside observer delivery.
    const observer = new ResizeObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    });
    observer.observe(header, { box: 'border-box' });
    observer.observe(actions, { box: 'border-box' });
    observer.observe(row, { box: 'border-box' });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [pages]);

  useLayoutEffect(() => {
    sizeLabels();
    const previous = focusBeforeResize.current;
    focusBeforeResize.current = null;
    if (previous && !previous.isConnected && document.activeElement === document.body) {
      const tab = previous.dataset.dashboardTab;
      const direct = [...(nav.current?.querySelectorAll<HTMLElement>('a.nav-tab[data-dashboard-tab]') ?? [])];
      const target = direct.find(item => item.dataset.dashboardTab === tab) ??
        trigger.current ?? direct.find(item => item.dataset.dashboardTab === activeTab) ?? direct[limit - 1];
      target?.focus();
    }
    if (!firstOverflowId) setOpen(false);
  }, [limit, firstOverflowId, activeTab]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      // Direct tabs close on activation so the link keeps focus.
      const directTab = event.target.closest('a.nav-tab');
      if (!overflow.current?.contains(event.target) && !(directTab && nav.current?.contains(directTab))) setOpen(false);
    };
    const onHistory = () => setOpen(false);
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('popstate', onHistory);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('popstate', onHistory);
    };
  }, [open]);

  function panelItems() {
    return [...(panel.current?.querySelectorAll<HTMLElement>('a, button') ?? [])];
  }

  useLayoutEffect(() => {
    if (!open) return;
    positionPanel();
    const step = focusOnOpen.current;
    if (step) panelItems().at(step > 0 ? 0 : -1)?.focus();
    focusOnOpen.current = 0;
  }, [open, firstOverflowId, limit]);

  function closePanel() {
    trigger.current?.focus();
    setOpen(false);
  }

  function keydown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const { key } = event;
    if (key === 'Escape' && open) {
      event.stopPropagation();
      event.preventDefault();
      closePanel();
      return;
    }
    if (key !== 'ArrowDown' && key !== 'ArrowUp' && (!open || (key !== 'Home' && key !== 'End'))) return;
    event.preventDefault();
    const step = key === 'ArrowDown' ? 1 : -1;
    if (!open) {
      focusOnOpen.current = step;
      setOpen(true);
      return;
    }
    const items = panelItems();
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1 :
      current < 0 ? (step > 0 ? 0 : items.length - 1) : (current + step + items.length) % items.length;
    items[next]?.focus();
  }

  function link(item: DashboardPage, overflowed = false) {
    return (
      <a
        key={item.id}
        href={tabHref(item.id)}
        className={overflowed ? 'header-menu-item' : 'nav-tab'}
        data-dashboard-tab={item.id}
        aria-label={item.title}
        title={item.title}
        aria-current={activeTab === item.id ? 'page' : undefined}
        onPointerOver={overflowed ? undefined : enterTab}
        onClick={event => {
          if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          event.preventDefault();
          if (overflowed) {
            clearHover();
            closePanel();
          } else if (open) {
            event.currentTarget.focus({ preventScroll: true });
            setOpen(false);
          }
          onSelectTab(item.id);
        }}
      >
        {tabContent(item, overflowed)}
      </a>
    );
  }

  return (
    <nav ref={nav} className="main-nav dashboard-nav" aria-label="Primary views" data-overflow-open={open}
      onFocus={event => { if (event.target.matches(':focus-visible')) clearInputMode(); }}
      onPointerOver={trackHover} onPointerMove={preferPointerLabel} onPointerLeave={clearInputMode}>
      {visible.slice(0, -1).map(item => link(item))}
      {remaining.length ? (
        <div ref={tail} className="dashboard-nav-tail"
          onPointerLeave={event => { delete event.currentTarget.dataset.linkHover; }}>
          {last && link(last)}
          <div ref={overflow} className="dashboard-overflow" onKeyDown={keydown}
            onBlur={event => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
            }}>
            <button ref={trigger} type="button" className="dashboard-overflow-trigger"
              aria-label="More dashboards" aria-expanded={open} aria-controls={open ? panelId : undefined}
              title="More dashboards"
              onClick={event => {
                clearHover();
                event.currentTarget.focus();
                setOpen(value => !value);
              }}>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            {open && (
              <div ref={panel} id={panelId} className="header-menu dashboard-overflow-panel">
                {remaining.map(item => link(item, true))}
                <div className="header-menu-divider" role="separator" />
                <button type="button" className="header-menu-item" onClick={() => {
                  closePanel();
                  onOpenDashboardManager();
                }}>
                  <LayoutDashboard size={16} aria-hidden="true" />
                  Dashboard Manager
                </button>
              </div>
            )}
          </div>
        </div>
      ) : last && link(last)}
      <div className="dashboard-nav-sizer" aria-hidden="true">
        <div ref={sizingRow} className="dashboard-nav-sizer-row">
          <span className="nav-tab"><span className="nav-tab-icon" /></span>
          <span className="dashboard-overflow-trigger" />
        </div>
        {pages.map(item => <span key={item.id} data-nav-name-size={item.id}>{item.label}</span>)}
      </div>
    </nav>
  );
}
