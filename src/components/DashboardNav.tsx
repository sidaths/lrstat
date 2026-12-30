import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import type { DashboardPage } from '../lib/dashboardRoutes';
import { DASHBOARD_MANAGER_TITLE } from '../lib/dashboards';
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

const managerAction = { label: DASHBOARD_MANAGER_TITLE, icon: 'layout-grid' };
const pointerTolerance = 2;
const repeatedLabelMax = 76;
const repeatedLabelMin = 42;

function tailIndex(count: number, activeIndex: number) {
  return count > 0 && activeIndex >= count ? activeIndex : count - 1;
}

function repeatedDashboardIds(pages: readonly DashboardPage[], count: number, activeIndex: number) {
  const last = pages[tailIndex(count, activeIndex)];
  const directPages = [...pages.slice(0, Math.max(0, count - 1)), ...(last ? [last] : [])];
  const icons = new Map<string, number>();
  if (count === pages.length) icons.set(managerAction.icon, 1);
  for (const page of directPages) icons.set(page.icon, (icons.get(page.icon) ?? 0) + 1);
  // The current page is already labelled. Reserve space for the custom
  // boards whose icons would otherwise look like another visible control.
  return new Set(directPages.filter(page => page.board && page !== pages[activeIndex] && (icons.get(page.icon) ?? 0) > 1)
    .map(page => page.id));
}

function headerContentBounds(header: HTMLElement, style = getComputedStyle(header)) {
  const { left, right } = header.getBoundingClientRect();
  return {
    left: left + parseFloat(style.paddingLeft),
    right: right - parseFloat(style.paddingRight),
  };
}

function tabContent(item: Pick<DashboardPage, 'icon' | 'label'>, overflowed = false) {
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
  const hoveredTab = useRef<{ element: HTMLElement; direction: number; furthest: number } | null>(null);
  const measuredWidth = useRef(-1);
  const labelWidths = useRef(new Map<string, number>());
  const labelLimit = useRef(0);
  const repeatedLabelLimit = useRef(0);
  const panelId = useId();
  const [limit, setLimit] = useState(0);
  const [open, setOpen] = useState(false);
  const visible = pages.slice(0, limit);
  const activeIndex = pages.findIndex(item => item.id === activeTab);
  const lastIndex = tailIndex(limit, activeIndex);
  const repeatedIds = repeatedDashboardIds(pages, limit, activeIndex);
  const last = pages[lastIndex];
  const remaining = pages.filter((_, index) => index >= limit - 1 && index !== lastIndex);
  const firstOverflowId = remaining[0]?.id;

  function widthForLabel(control: HTMLElement) {
    const key = control.dataset.dashboardTab ?? managerAction.label;
    const maximum = nav.current?.dataset.repeatedLabels === 'true' && control.hasAttribute('data-repeated-icon')
      ? repeatedLabelLimit.current : labelLimit.current;
    return Math.min(maximum, labelWidths.current.get(key) ?? 0);
  }

  function sizeLabels() {
    nav.current?.querySelectorAll<HTMLElement>('.nav-tab:is(a, button)').forEach(control => {
      control.style.setProperty('--dashboard-tab-label-width', widthForLabel(control) + 'px');
    });
  }

  function clearHover() {
    if (hoveredTab.current) delete hoveredTab.current.element.dataset.pointerAnchor;
    hoveredTab.current = null;
  }

  function clearInputMode() {
    clearHover();
    if (nav.current) delete nav.current.dataset.pointerLabel;
  }

  function trackHover(event: ReactPointerEvent<HTMLElement>) {
    if (event.pointerType === 'touch' || open || !(event.target instanceof Element)) return;
    const container = event.currentTarget;
    const moved = event.type === 'pointermove';
    if (!moved && !container.dataset.pointerLabel && container.querySelector('.nav-tab:focus-visible')) return;
    const link = event.target.closest<HTMLElement>('.nav-tab');
    const previous = hoveredTab.current;
    if (link && previous?.element !== link) {
      // Hold the route from entry to the original center while the tab slides.
      // Confining it to the nav means it moves with the page on scroll.
      const { left, right, top, width, height } = link.getBoundingClientRect();
      const origin = container.getBoundingClientRect();
      const x = event.clientX;
      const center = left + width / 2;
      const start = Math.max(left, Math.min(x, center) - pointerTolerance);
      const end = Math.min(right, Math.max(x, center) + pointerTolerance);
      const direction = Math.sign(center - x);
      clearHover();
      link.style.setProperty('--dashboard-pointer-x', start - origin.left + 'px');
      link.style.setProperty('--dashboard-pointer-y', top - origin.top + 'px');
      link.style.setProperty('--dashboard-pointer-width', end - start + 'px');
      link.style.setProperty('--dashboard-pointer-height', height + 'px');
      link.dataset.pointerAnchor = '';
      hoveredTab.current = { element: link, direction, furthest: direction * x };
    } else if (link && previous && moved && previous.direction) {
      const progress = previous.direction * event.clientX;
      if (progress < previous.furthest - pointerTolerance) {
        // A change of direction may be heading for a newly positioned neighbor.
        previous.direction = 0;
        link.style.removeProperty('--dashboard-pointer-width');
      } else {
        previous.furthest = Math.max(previous.furthest, progress);
      }
    } else if (!link && !(previous?.element.parentElement === tail.current && tail.current?.contains(event.target))) {
      clearHover();
    }
    if (moved && !container.dataset.pointerLabel) container.dataset.pointerLabel = 'true';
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
      const tabWidth = sample.getBoundingClientRect().width + gap;
      const chevronWidth = chevron.getBoundingClientRect().width + gap;
      // Reserve the last slot for the manager action or the overflow chevron.
      const iconsWidth = (count: number) =>
        count * tabWidth + (count < pages.length ? chevronWidth : tabWidth) - gap;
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
      const duplicates = repeatedDashboardIds(pages, count, activeIndex);
      const remainingSpace = Math.max(0, available - iconsWidth(count));
      // Budget for persistent labels without shrinking the current label or
      // moving another dashboard into overflow when the current page changes.
      const activeWidth = Math.min(cap, widths.get(activeTab) ?? 0);
      const reservedForExpansion = Math.max(Math.min(72, cap), activeWidth);
      const perDuplicate = duplicates.size
        ? Math.max(0, Math.floor((remainingSpace - reservedForExpansion) / duplicates.size)) : 0;
      repeatedLabelLimit.current = Math.min(repeatedLabelMax, perDuplicate);
      const repeatedWidth = duplicates.size && repeatedLabelLimit.current >= repeatedLabelMin
        ? Array.from(duplicates).reduce((width, id) => width + Math.min(repeatedLabelLimit.current, widths.get(id) ?? 0), 0)
        : 0;
      container.dataset.repeatedLabels = String(repeatedWidth > 0);
      labelWidths.current = widths;
      labelLimit.current = Math.min(cap, remainingSpace - repeatedWidth);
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
  }, [pages, activeIndex, activeTab]);

  useLayoutEffect(() => {
    sizeLabels();
    const previous = focusBeforeResize.current;
    focusBeforeResize.current = null;
    if (previous && !previous.isConnected && document.activeElement === document.body) {
      const tab = previous.dataset.dashboardTab;
      const direct = [...(nav.current?.querySelectorAll<HTMLElement>('a.nav-tab[data-dashboard-tab]') ?? [])];
      const manager = previous.hasAttribute('data-dashboard-manager')
        ? nav.current?.querySelector<HTMLButtonElement>('.dashboard-manager-trigger') : null;
      const target = manager ?? direct.find(item => item.dataset.dashboardTab === tab) ??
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
      const directTab = event.target.closest('.nav-tab');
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
        data-repeated-icon={!overflowed && repeatedIds.has(item.id) ? '' : undefined}
        aria-label={item.board ? item.label : item.title}
        title={item.board ? item.label : item.title}
        aria-current={activeTab === item.id ? 'page' : undefined}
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

  function managerButton(overflowed = false) {
    return (
      <button type="button" className={`${overflowed ? 'header-menu-item' : 'nav-tab dashboard-manager-trigger'} dashboard-manager-action`}
        data-dashboard-manager="" aria-label={managerAction.label} title={managerAction.label} aria-haspopup="dialog"
        onClick={event => {
          clearHover();
          if (overflowed) {
            closePanel();
          } else {
            event.currentTarget.focus({ preventScroll: true });
          }
          onOpenDashboardManager();
        }}>
        {tabContent(managerAction, overflowed)}
      </button>
    );
  }

  return (
    <nav ref={nav} className="main-nav dashboard-nav" aria-label="Primary views" data-overflow-open={open}
      onFocus={event => { if (event.target.matches(':focus-visible')) clearInputMode(); }}
      onPointerOver={trackHover} onPointerMove={trackHover} onPointerLeave={clearInputMode}>
      {visible.slice(0, -1).map(item => link(item))}
      {remaining.length ? (
        <div ref={tail} className="dashboard-nav-tail">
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
                {managerButton(true)}
              </div>
            )}
          </div>
        </div>
      ) : <>{last && link(last)}{managerButton()}</>}
      <div className="dashboard-nav-sizer" aria-hidden="true">
        <div ref={sizingRow} className="dashboard-nav-sizer-row">
          <span className="nav-tab"><span className="nav-tab-icon" /></span>
          <span className="dashboard-overflow-trigger" />
        </div>
        {pages.map(item => <span key={item.id} data-nav-name-size={item.id}>{item.label}</span>)}
        <span data-nav-name-size={managerAction.label}>{managerAction.label}</span>
      </div>
    </nav>
  );
}
