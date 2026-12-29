import { Component, createRef, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { MEDIA_NOUNS } from '../lib/metricPresentation';
import type { filterSearchShortcuts } from '../lib/filterSearchShortcuts';
import type { MediaFilter } from '../types/photo';
import { Bookmark, ChevronDown, Columns2, Pin, Search } from 'lucide-react';
import { GlobalFilterIcon } from './GlobalFilterIcon';
import { FilterControlsContext, ResetArrowIcon } from './SearchableFilterDropdown';

export interface FilterSelection {
  icon: string;
  label: string;
}

export type FilterSelectionDialogKind = 'search' | 'saved' | 'compare';

interface FilterBarLayoutProps {
  shortcuts: ReturnType<typeof filterSearchShortcuts>;
  selections: FilterSelection[];
  media: MediaFilter;
  counts: { matching: number; eligible: number } | 'pending' | 'failed';
  controlsId: string;
  onReset: () => void;
  activeSelectionDialog?: FilterSelectionDialogKind | null;
  onOpenSelectionDialog: (kind: FilterSelectionDialogKind) => void;
  children: ReactNode;
  extras: ReactNode;
}

const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const FILTER_GROUP_SEPARATOR = ' / ';

function FilterSummaryValues({ selections }: { selections: FilterSelection[] }) {
  const container = useRef<HTMLSpanElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const [kept, setKept] = useState(selections.length);
  const hidden = Math.max(0, selections.length - kept);
  const description = selections.map(selection => selection.label).join(FILTER_GROUP_SEPARATOR);
  const pickerKey = selections.map(selection => selection.icon).join('/');
  useLayoutEffect(() => {
    const row = container.current;
    if (!row || !marker.current) return;
    const indicator = marker.current;
    const items = Array.from(row.querySelectorAll('.filter-summary-value'));
    const measure = () => {
      if (!row.clientWidth || !items.length) return;
      const { right } = row.getBoundingClientRect();
      const ends = items.map(item => item.getBoundingClientRect().right);
      const max = right - indicator.getBoundingClientRect().width;
      const firstHidden = ends.findIndex(end => end > max);
      setKept(ends.at(-1)! <= right || firstHidden === -1 ? items.length : firstHidden);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(indicator);
    for (const item of items) observer.observe(item);
    measure();
    return () => observer.disconnect();
    // The keyed nodes persist when labels change. Their resize entries cover
    // new text and fonts without reattaching the observer on every render.
  }, [pickerKey]);
  return (
    <span ref={container} className="filter-summary-values" title={description}>
      {selections.map(({ icon, label }, index) => (
        <span key={icon} className="filter-summary-value" data-clipped={index >= kept}>
          {index > 0 && FILTER_GROUP_SEPARATOR}
          <GlobalFilterIcon id={icon} />
          {label}
        </span>
      ))}
      {selections.length > 0 && <span ref={marker} className="filter-summary-more" data-measure aria-hidden="true">
        +{selections.length} more
      </span>}
      {hidden > 0 && <span className="filter-summary-more" aria-hidden="true">+{hidden} more</span>}
    </span>
  );
}

function FilterResult({ counts, media }: Pick<FilterBarLayoutProps, 'counts' | 'media'>) {
  if (counts === 'pending') return <>Updating…</>;
  if (counts === 'failed') return <>Count unavailable</>;
  const { matching, eligible } = counts;
  const plural = MEDIA_NOUNS[media].toLowerCase();
  const unit = eligible === 1 ? plural.slice(0, -1) : plural;
  const share = eligible ? matching / eligible : null;
  // Keep tiny selections distinct from zero and near-complete sets from all.
  const percentage = share === null ? null
    : share > 0 && share < 0.001 ? '<0.1%'
    : share < 1 && share > 0.999 ? '>99.9%'
    : percent.format(share);
  return (
    <>
      <strong>{matching.toLocaleString()}</strong>
      <span className="filter-summary-eligible"> of {eligible.toLocaleString()}</span>
      <span className="filter-summary-unit"> {unit}</span>
      {percentage && <span className="filter-summary-percent"> ({percentage})</span>}
    </>
  );
}

interface LayoutSnapshot {
  fields: Map<HTMLElement, { x: number; y: number }>;
  focused: Element | null;
  inlineEditorHeight?: number;
  returningMarker?: number;
}

interface FilterBarLayoutState {
  isPhone: boolean;
  phoneExpanded: boolean;
  desktopExpanded: boolean;
  pinned: boolean;
  docked: { inlineHeight: number } | null;
  dockExpansion: 'hover' | 'explicit' | null;
  animateLayout: boolean;
}

const PHONE_FILTER_QUERY = '(max-width: 760px)';
const HOVER_OPEN_DELAY = 150;
const HOVER_CLOSE_DELAY = 600;

function focusVisibleContent(bar: HTMLElement) {
  const main = bar.closest('main');
  if (!main) return;
  // Continue in reading order without sending the next Tab back up to the filters.
  const controls = main.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]');
  for (const control of controls) {
    if (bar.contains(control) || control.tabIndex < 0 || control.matches(':disabled')) continue;
    const { top, bottom, left, right, width, height } = control.getBoundingClientRect();
    if (!width || !height || top < 0 || bottom > innerHeight) continue;
    if (!control.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) continue;
    control.focus({ preventScroll: true });
    if (document.activeElement === control) return;
  }

  // A tall plot can fill the viewport with all its buttons offscreen.
  const card = document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('section');
  const target = card && main.contains(card) ? card : main;
  if (!target.hasAttribute('tabindex')) {
    target.tabIndex = -1;
    target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
  }
  target.focus({ preventScroll: true });
}

export class FilterBarLayout extends Component<FilterBarLayoutProps, FilterBarLayoutState> {
  private readonly phoneMedia = typeof window === 'undefined'
    ? null
    : window.matchMedia(PHONE_FILTER_QUERY);

  state: FilterBarLayoutState = {
    isPhone: this.phoneMedia?.matches ?? false,
    phoneExpanded: false,
    desktopExpanded: true,
    pinned: true,
    docked: null,
    dockExpansion: null,
    animateLayout: false,
  };

  private readonly bar = createRef<HTMLElement>();
  private readonly controls = createRef<HTMLDivElement>();
  private readonly editorSlot = createRef<HTMLDivElement>();
  private readonly disclosure = createRef<HTMLButtonElement>();
  private readonly pinMarker = createRef<HTMLSpanElement>();
  private pinObserver?: IntersectionObserver;
  private inlineEditorAnimation?: Animation;
  private hoverTimer?: number;
  private hoverSuppressed = false;

  componentDidMount() {
    this.observePinMarker();
    document.addEventListener('pointerdown', this.dismissOnOutsideInteraction);
    document.addEventListener('focusin', this.dismissOnOutsideInteraction);
    document.addEventListener('keydown', this.dismissOnEscape);
    document.addEventListener('keydown', this.openSearchOnShortcut);
    this.phoneMedia?.addEventListener('change', this.handlePhoneMediaChange);
    if (this.phoneMedia && this.phoneMedia.matches !== this.state.isPhone) {
      this.handlePhoneMediaChange(this.phoneMedia);
    }
  }

  componentWillUnmount() {
    document.removeEventListener('pointerdown', this.dismissOnOutsideInteraction);
    document.removeEventListener('focusin', this.dismissOnOutsideInteraction);
    document.removeEventListener('keydown', this.dismissOnEscape);
    document.removeEventListener('keydown', this.openSearchOnShortcut);
    window.clearTimeout(this.hoverTimer);
    this.pinObserver?.disconnect();
    this.phoneMedia?.removeEventListener('change', this.handlePhoneMediaChange);
    this.inlineEditorAnimation?.cancel();
  }

  // The picker is portalled outside the bar. Follow the trigger's ownership
  // link so a different dialog on the page never counts as part of this one.
  private openPicker() {
    const id = this.controls.current?.querySelector('.sfd-trigger[aria-controls]')
      ?.getAttribute('aria-controls');
    return id ? document.getElementById(id) : null;
  }

  private readonly togglePin = ({ currentTarget: pin, detail }: MouseEvent<HTMLButtonElement>) => {
    if (this.state.pinned) {
      this.pinObserver?.disconnect();
      window.clearTimeout(this.hoverTimer);
      const keyboardUnpin = detail === 0 && !!this.state.docked;
      this.setState({ pinned: false, docked: null, dockExpansion: null, animateLayout: false }, () => {
        const bar = this.bar.current;
        if (keyboardUnpin && bar && document.activeElement === pin && pin.getBoundingClientRect().top < 0) {
          focusVisibleContent(bar);
        }
      });
      return;
    }
    this.setState({ pinned: true }, this.observePinMarker);
  };

  private readonly observePinMarker = () => {
    const marker = this.pinMarker.current;
    if (!marker) return;
    // CSS places the marker at the handoff, including the safe area. Extend
    // the bottom edge so a jump back past a tall phone grid still registers.
    this.pinObserver = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      const docked = entry.boundingClientRect.bottom < 0;
      if (this.state.pinned && docked !== !!this.state.docked) {
        window.clearTimeout(this.hoverTimer);
        this.hoverSuppressed = false;
        // Reserve the original space until the panel returns inline. If
        // the grid changes height, closing it must not move the chart.
        const inlineHeight = docked ? this.bar.current?.getBoundingClientRect().height ?? 0 : 0;
        const editing = !docked && this.state.dockExpansion !== null && !!this.openPicker();
        this.setState(state => ({
          docked: docked ? { inlineHeight } : null,
          dockExpansion: null,
          animateLayout: false,
          phoneExpanded: state.phoneExpanded || (state.isPhone && editing),
          desktopExpanded: state.desktopExpanded || (!state.isPhone && editing),
        }));
      }
    }, { rootMargin: '0px 0px 100%' });
    this.pinObserver.observe(marker);
  };

  private readonly handlePhoneMediaChange = ({ matches }: MediaQueryListEvent | MediaQueryList) => {
    // Rotating a phone mid-edit must leave the picker anchored and its draft intact.
    const editing = !!this.openPicker();
    this.setState(state => ({
      isPhone: matches,
      phoneExpanded: state.phoneExpanded || (matches && editing),
      desktopExpanded: state.desktopExpanded || (!matches && editing),
      animateLayout: false,
    }));
  };

  private readonly toggleExpanded = ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
    if (this.state.docked) {
      const closing = this.state.dockExpansion !== null;
      this.hoverSuppressed = closing && !!currentTarget.closest('.filter-surface')?.matches(':hover');
      this.setDockExpansion(closing ? null : 'explicit', true);
      return;
    }
    if (this.state.isPhone) {
      this.setState(state => ({ phoneExpanded: !state.phoneExpanded, animateLayout: true }));
    } else {
      this.setState(state => ({ desktopExpanded: !state.desktopExpanded, animateLayout: true }));
    }
  };

  private setDockExpansion(dockExpansion: FilterBarLayoutState['dockExpansion'], animateLayout = false) {
    window.clearTimeout(this.hoverTimer);
    this.setState({ dockExpansion, animateLayout });
  }

  private canRevealOnHover() {
    const { docked, dockExpansion, isPhone, phoneExpanded, desktopExpanded } = this.state;
    return docked && !dockExpansion && !this.hoverSuppressed && (isPhone ? phoneExpanded : desktopExpanded) &&
      !this.disclosure.current?.matches(':hover');
  }

  private readonly revealOnHover = ({ currentTarget, pointerType, target }: PointerEvent<HTMLDivElement>) => {
    if (pointerType !== 'mouse' || !currentTarget.contains(target as Node)) return;
    window.clearTimeout(this.hoverTimer);
    if (!this.canRevealOnHover()) return;
    // Reverse an in-progress exit. A settled summary still uses hover intent.
    if (currentTarget.getAnimations().length) {
      this.setDockExpansion('hover', true);
      return;
    }
    this.hoverTimer = window.setTimeout(() => {
      if (this.canRevealOnHover()) this.setDockExpansion('hover', true);
    }, HOVER_OPEN_DELAY);
  };

  private readonly endHover = () => {
    window.clearTimeout(this.hoverTimer);
    this.hoverSuppressed = false;
    // A picker lives outside the bar. Crossing the gap to it must not
    // dismiss a draft, even when the pointer briefly passes over a chart.
    if (this.state.dockExpansion === 'hover' && !this.openPicker()) {
      this.hoverTimer = window.setTimeout(() => {
        if (this.state.dockExpansion === 'hover' && !this.openPicker()) {
          this.setDockExpansion(null, true);
        }
      }, HOVER_CLOSE_DELAY);
    }
  };

  private readonly dismissOnOutsideInteraction = (event: globalThis.PointerEvent | FocusEvent) => {
    if (!this.state.dockExpansion) return;
    const target = event.target as Node;
    if (this.bar.current?.contains(target)) return;
    if (target instanceof Element && target.closest('.filter-selection-dialog:modal')) return;
    const picker = this.openPicker();
    if ((picker?.closest('.sfd-sheet-backdrop') ?? picker)?.contains(target)) return;
    this.setDockExpansion(null);
  };

  private readonly dismissOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.isComposing ||
      !this.state.dockExpansion || this.openPicker() || document.querySelector('dialog:modal')) return;
    event.preventDefault();
    this.setDockExpansion(null);
  };

  private readonly openSearchOnShortcut = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || event.isComposing || !this.props.shortcuts.matches(event)) return;
    const target = event.target;
    if ((target instanceof HTMLElement && target.isContentEditable) ||
      (target instanceof Element && target.closest(
        'input, select, textarea, [role="textbox"], [role="searchbox"], [role="combobox"]'
      ))) return;
    if (this.props.activeSelectionDialog || this.bar.current?.closest('[inert]') ||
      document.fullscreenElement || document.querySelector(
      'dialog[open], [aria-modal="true"], .sfd-popover:not([hidden]), .sfd-sheet-backdrop, .header-menu, .chart-popup'
    )) return;
    event.preventDefault();
    this.openSelectionDialog('search');
  };

  private readonly handleEditorFocus = () => {
    // Apply and Cancel return focus to the trigger. If the mouse was
    // already outside the bar, removing the picker sends no further leave.
    if (this.state.dockExpansion === 'hover' && !this.bar.current?.matches(':hover')) {
      this.endHover();
    }
  };

  private readonly openSelectionDialog = (kind: FilterSelectionDialogKind) => {
    if (this.state.dockExpansion === 'hover') this.setDockExpansion('explicit');
    this.props.onOpenSelectionDialog(kind);
  };

  private fieldPositions() {
    const positions: LayoutSnapshot['fields'] = new Map();
    const controls = this.controls.current;
    if (!controls) return positions;
    const { left, top } = controls.getBoundingClientRect();
    for (const field of controls.querySelectorAll<HTMLElement>('.sfd-field')) {
      if (!field.getClientRects().length) continue;
      const rect = field.getBoundingClientRect();
      positions.set(field, { x: rect.left - left, y: rect.top - top });
    }
    return positions;
  }

  // Preserve focus when controls disappear. Measure field positions only for phone transitions.
  getSnapshotBeforeUpdate(
    _props: FilterBarLayoutProps,
    previousState: FilterBarLayoutState
  ): LayoutSnapshot {
    const active = document.activeElement;
    const hidingPicker = !previousState.docked && this.state.docked && this.openPicker()?.contains(active);
    const focused = this.bar.current?.contains(active) || hidingPicker ? active : null;
    const animate = !previousState.docked && !this.state.docked &&
      previousState.isPhone && this.state.isPhone &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const returningMarker = previousState.docked && !this.state.docked && this.state.pinned && window.scrollY > 0
      ? this.pinMarker.current?.getBoundingClientRect().bottom
      : undefined;
    const resizingPhoneEditor = animate && this.state.animateLayout &&
      previousState.phoneExpanded !== this.state.phoneExpanded;
    return {
      fields: animate ? this.fieldPositions() : new Map(),
      focused,
      inlineEditorHeight: resizingPhoneEditor ? this.editorSlot.current?.getBoundingClientRect().height : undefined,
      returningMarker,
    };
  }

  componentDidUpdate(
    previousProps: FilterBarLayoutProps,
    previousState: FilterBarLayoutState,
    snapshot: LayoutSnapshot
  ) {
    const { fields: before, focused, inlineEditorHeight, returningMarker } = snapshot;
    if (inlineEditorHeight !== undefined || this.state.docked || previousState.isPhone !== this.state.isPhone) {
      this.inlineEditorAnimation?.cancel();
      this.inlineEditorAnimation = undefined;
    }
    const slot = this.editorSlot.current;
    if (slot && inlineEditorHeight !== undefined) {
      // A compact phone grid keeps its applied groups. Animate between its
      // measured heights while the fields move to their new positions.
      const height = slot.getBoundingClientRect().height;
      if (height !== inlineEditorHeight) {
        const style = getComputedStyle(slot);
        this.inlineEditorAnimation = slot.animate([
          { blockSize: `${inlineEditorHeight}px`, overflow: 'clip' },
          { blockSize: `${height}px`, overflow: 'clip' },
        ], {
          duration: Number(style.getPropertyValue('--filter-slide-duration')),
          easing: style.getPropertyValue('--filter-slide-easing').trim(),
        });
      }
    }
    // Only on the scroll back into the page. A changed row count can
    // otherwise move the marker above the viewport and pin the bar again.
    if (returningMarker !== undefined && this.pinMarker.current) {
      const shift = this.pinMarker.current.getBoundingClientRect().bottom - returningMarker;
      if (Math.abs(shift) >= 1) window.scrollBy({ top: shift, behavior: 'instant' });
    }
    const isHidden = (element: Element) =>
      !!element.closest('[inert]') || !element.getClientRects().length ||
      getComputedStyle(element).visibility === 'hidden';
    // Some touch browsers leave focus on the body when a dialog closes.
    const closedDialog = previousProps.activeSelectionDialog;
    if (closedDialog && !this.props.activeSelectionDialog && document.activeElement === document.body) {
      const bar = this.bar.current;
      const trigger = bar?.querySelector<HTMLElement>(`[data-selection-dialog='${closedDialog}']`);
      const bounds = trigger?.getBoundingClientRect();
      // A shortcut can start from the page body with the bar unpinned and offscreen.
      if (closedDialog === 'search' && bar && bounds && (bounds.top < 0 || bounds.bottom > innerHeight)) {
        focusVisibleContent(bar);
      } else {
        trigger?.focus({ preventScroll: true });
      }
    }
    if (focused && isHidden(focused)) {
      requestAnimationFrame(() => {
        const active = document.activeElement;
        // The browser may still report the hidden control until it dispatches
        // blur. Leave focus alone if the user chose another visible control.
        if (
          (active === document.body || active === focused) &&
          isHidden(focused)
        ) {
          this.disclosure.current?.focus({ preventScroll: true });
        }
      });
    }

    if (!before.size) return;
    const controls = this.controls.current;
    if (!controls) return;
    const after = [...controls.querySelectorAll<HTMLElement>('.sfd-field')]
      .filter(field => field.getClientRects().length);
    if (before.size === after.length && after.every(field => before.has(field))) return;

    for (const field of after) {
      for (const animation of field.getAnimations()) animation.cancel();
    }
    for (const [field, position] of this.fieldPositions()) {
      const previous = before.get(field);
      if (!previous) {
        field.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
        continue;
      }
      const dx = previous.x - position.x;
      const dy = previous.y - position.y;
      if (dx || dy) {
        field.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
          { duration: 195, easing: 'cubic-bezier(.2,.75,.3,1)' }
        );
      }
    }
  }

  render() {
    const { selections, counts, media, controlsId, onReset, children, extras } = this.props;
    const { isPhone, phoneExpanded, desktopExpanded, pinned, docked, dockExpansion, animateLayout } = this.state;
    const expanded = isPhone ? phoneExpanded : desktopExpanded;
    const mode = expanded ? 'expanded' : isPhone ? 'compact' : 'collapsed';
    const showGrid = docked ? dockExpansion !== null : expanded;
    const controlLocation = docked ? (dockExpansion ? 'docked' : 'hidden') : 'inline';
    const disclosureAction = showGrid ? 'Hide' : 'Show';
    const disclosureLabel = `${disclosureAction} filters`;
    const canReset = selections.length > 0;
    return (
      <search
        ref={this.bar}
        className="filter-bar"
        aria-label="Catalog filters"
        style={{ blockSize: docked?.inlineHeight }}
        onKeyDownCapture={event => {
          if (event.key === 'Tab' && dockExpansion === 'hover') this.setDockExpansion('explicit');
        }}
      >
        <span ref={this.pinMarker} className="filter-pin-marker" aria-hidden="true" />
        <div
          className="filter-surface"
          data-docked={!!docked}
          data-open={dockExpansion !== null}
          data-animate={animateLayout}
          onPointerOver={this.revealOnHover}
          onPointerLeave={this.endHover}
        >
          <div className="filter-summary" data-docked={!!docked}>
            <div className="filter-bar-heading">
              <span>Filters</span>
              {canReset && (
                <span className="filter-bar-count">{selections.length} active</span>
              )}
            </div>
            <strong className={canReset ? 'is-active' : undefined}>
              {canReset
                ? `${selections.length} active ${selections.length === 1 ? 'filter' : 'filters'}`
                : 'No active filters'}
            </strong>
            <FilterSummaryValues selections={selections} />
            <span
              className="filter-summary-count"
              role="status"
              title="Share of eligible media under the current date, time and virtual copy settings"
            >
              <FilterResult counts={counts} media={media} />
            </span>
            <div className="filter-bar-actions">
              <button type="button" className="filter-selection-btn"
                data-selection-dialog="search" aria-label="Search filters" aria-haspopup="dialog"
                aria-keyshortcuts={this.props.shortcuts.aria}
                title={this.props.shortcuts.title} onClick={() => this.openSelectionDialog('search')}>
                <Search size={16} aria-hidden="true" />
                <span>Search</span>
              </button>
              <button type="button" className="filter-selection-btn"
                data-selection-dialog="saved" aria-label="Saved filters" aria-haspopup="dialog"
                title="Saved filters" onClick={() => this.openSelectionDialog('saved')}>
                <Bookmark size={16} aria-hidden="true" />
                <span>Saved</span>
              </button>
              <button type="button" className="filter-selection-btn"
                data-selection-dialog="compare" aria-label="Compare selections" aria-haspopup="dialog"
                title="Compare selections" onClick={() => this.openSelectionDialog('compare')}>
                <Columns2 size={16} aria-hidden="true" />
                <span>Compare</span>
              </button>
              <button
                type="button"
                className="filter-reset-btn"
                aria-label="Reset all filters"
                title="Reset all filters"
                aria-disabled={!canReset}
                onClick={() => { if (canReset) onReset(); }}
              >
                <ResetArrowIcon size={14} strokeWidth={2.2} />
                <span className="filter-action-label-full">Reset</span>
              </button>
              <button
                type="button"
                className="filter-pin"
                aria-label="Pin filter summary"
                title={pinned ? 'Unpin filter summary' : 'Keep the filter summary in view while scrolling'}
                aria-pressed={pinned}
                onClick={this.togglePin}
              >
                <Pin size={16} aria-hidden="true" />
              </button>
              <button
                ref={this.disclosure}
                type="button"
                className="filter-disclosure"
                aria-controls={controlsId}
                aria-expanded={showGrid}
                aria-label={disclosureLabel}
                title={disclosureLabel}
                onClick={this.toggleExpanded}
              >
                <span className="filter-action-label-full">{disclosureLabel}</span>
                <span className="filter-action-label-short">{disclosureAction}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div ref={this.editorSlot} className="filter-editor-slot">
            <div
              ref={this.controls}
              className="filter-editor"
              data-location={controlLocation}
              inert={controlLocation === 'hidden'}
              onFocus={this.handleEditorFocus}
              onPointerDown={event => {
                if (event.pointerType !== 'mouse' && dockExpansion === 'hover') {
                  this.setDockExpansion('explicit');
                }
              }}
            >
              <div id={controlsId} className="filter-controls" data-mode={docked ? 'expanded' : mode}
                inert={!docked && mode === 'collapsed'}>
                <FilterControlsContext.Provider value={{
                  fallbackFocus: this.disclosure, controlLocation, countsReady: typeof counts === 'object',
                }}>
                  {children}
                </FilterControlsContext.Provider>
              </div>
              {extras}
            </div>
          </div>
        </div>
      </search>
    );
  }
}
