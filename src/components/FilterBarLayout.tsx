import { Component, createRef, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { MEDIA_NOUNS } from '../lib/metricPresentation';
import type { MediaFilter } from '../types/photo';
import { Bookmark, ChevronDown, Columns2, Pin } from 'lucide-react';
import { GlobalFilterIcon } from './GlobalFilterIcon';
import { FilterControlsContext, ResetArrowIcon } from './SearchableFilterDropdown';

export interface FilterSelection {
  icon: string;
  label: string;
}

export type FilterSelectionDialogKind = 'saved' | 'compare';

interface FilterBarLayoutProps {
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
      <strong>{matching.toLocaleString()}</strong> of {eligible.toLocaleString()} {unit}
      {percentage && <span> ({percentage})</span>}
    </>
  );
}

interface LayoutSnapshot {
  fields: Map<HTMLElement, { x: number; y: number }>;
  focused: Element | null;
  returningMarker?: number;
}

interface FilterBarLayoutState {
  isPhone: boolean;
  phoneExpanded: boolean;
  desktopExpanded: boolean;
  pinned: boolean;
  docked: { inlineHeight: number } | null;
  dockExpansion: 'hover' | 'explicit' | null;
}

const PHONE_FILTER_QUERY = '(max-width: 760px)';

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
  };

  private readonly bar = createRef<HTMLElement>();
  private readonly controls = createRef<HTMLDivElement>();
  private readonly disclosure = createRef<HTMLButtonElement>();
  private readonly pinMarker = createRef<HTMLSpanElement>();
  private pinObserver?: IntersectionObserver;
  private hoverTimer?: number;

  componentDidMount() {
    this.observePinMarker();
    document.addEventListener('pointerdown', this.dismissOnOutsideInteraction);
    document.addEventListener('focusin', this.dismissOnOutsideInteraction);
    document.addEventListener('keydown', this.dismissOnEscape);
    this.phoneMedia?.addEventListener('change', this.handlePhoneMediaChange);
    if (this.phoneMedia && this.phoneMedia.matches !== this.state.isPhone) {
      this.handlePhoneMediaChange(this.phoneMedia);
    }
  }

  componentWillUnmount() {
    document.removeEventListener('pointerdown', this.dismissOnOutsideInteraction);
    document.removeEventListener('focusin', this.dismissOnOutsideInteraction);
    document.removeEventListener('keydown', this.dismissOnEscape);
    window.clearTimeout(this.hoverTimer);
    this.pinObserver?.disconnect();
    this.phoneMedia?.removeEventListener('change', this.handlePhoneMediaChange);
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
      const keyboardUnpin = detail === 0 && !!this.state.docked;
      this.setState({ pinned: false, docked: null, dockExpansion: null }, () => {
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
        // Reserve the original space until the panel returns inline. If
        // an edit removes the last chip, closing must not move the chart.
        const inlineHeight = docked ? this.controls.current?.getBoundingClientRect().height ?? 0 : 0;
        const editing = !docked && this.state.dockExpansion !== null && !!this.openPicker();
        this.setState(state => ({
          docked: docked ? { inlineHeight } : null,
          dockExpansion: null,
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
    }));
  };

  private readonly toggleExpanded = () => {
    if (this.state.docked) {
      this.setState({ dockExpansion: this.state.dockExpansion ? null : 'explicit' });
      return;
    }
    if (this.state.isPhone) {
      this.setState(state => ({ phoneExpanded: !state.phoneExpanded }));
    } else {
      this.setState(state => ({ desktopExpanded: !state.desktopExpanded }));
    }
  };

  private readonly revealOnHover = ({ pointerType, target }: PointerEvent<HTMLElement>) => {
    window.clearTimeout(this.hoverTimer);
    if (pointerType !== 'mouse' || !this.state.docked || this.state.dockExpansion ||
      this.disclosure.current?.contains(target as Node)) return;
    this.hoverTimer = window.setTimeout(() => {
      const { docked, dockExpansion, isPhone, phoneExpanded, desktopExpanded } = this.state;
      if (docked && !dockExpansion && !this.disclosure.current?.matches(':hover') &&
        (isPhone ? phoneExpanded : desktopExpanded)) {
        this.setState({ dockExpansion: 'hover' });
      }
    }, 150);
  };

  private readonly endHover = () => {
    window.clearTimeout(this.hoverTimer);
    // A picker lives outside the bar. Crossing the gap to it must not
    // dismiss a draft, even when the pointer briefly passes over a chart.
    if (this.state.dockExpansion === 'hover' && !this.openPicker()) {
      this.setState({ dockExpansion: null });
    }
  };

  private readonly dismissOnOutsideInteraction = (event: globalThis.PointerEvent | FocusEvent) => {
    if (!this.state.dockExpansion) return;
    const target = event.target as Node;
    if (this.bar.current?.contains(target)) return;
    if (target instanceof Element && target.closest('.filter-selection-dialog:modal')) return;
    const picker = this.openPicker();
    if ((picker?.closest('.sfd-sheet-backdrop') ?? picker)?.contains(target)) return;
    this.setState({ dockExpansion: null });
  };

  private readonly dismissOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.isComposing ||
      !this.state.dockExpansion || this.openPicker() || document.querySelector('dialog:modal')) return;
    event.preventDefault();
    this.setState({ dockExpansion: null });
  };

  private readonly handleEditorFocus = () => {
    // Apply and Cancel return focus to the trigger. If the mouse was
    // already outside the bar, removing the picker sends no further leave.
    if (this.state.dockExpansion === 'hover' && !this.bar.current?.matches(':hover')) {
      this.endHover();
    }
  };

  private readonly openSelectionDialog = (kind: FilterSelectionDialogKind) => {
    if (this.state.dockExpansion === 'hover') this.setState({ dockExpansion: 'explicit' });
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
    return { fields: animate ? this.fieldPositions() : new Map(), focused, returningMarker };
  }

  componentDidUpdate(
    previousProps: FilterBarLayoutProps,
    _state: FilterBarLayoutState,
    snapshot: LayoutSnapshot
  ) {
    const { fields: before, focused, returningMarker } = snapshot;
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
      this.bar.current?.querySelector<HTMLElement>(`[data-selection-dialog='${closedDialog}']`)
        ?.focus({ preventScroll: true });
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
    const { isPhone, phoneExpanded, desktopExpanded, pinned, docked, dockExpansion } = this.state;
    const expanded = isPhone ? phoneExpanded : desktopExpanded;
    const mode = expanded ? 'expanded' : isPhone ? 'compact' : 'collapsed';
    const showGrid = docked ? dockExpansion !== null : expanded;
    const controlLocation = docked ? (dockExpansion ? 'docked' : 'hidden') : 'inline';
    const disclosureAction = showGrid ? 'Hide' : 'Show';
    const disclosureLabel = `${disclosureAction} filters`;
    const canReset = selections.length > 0;
    const description = selections.map(selection => selection.label).join(FILTER_GROUP_SEPARATOR);
    return (
      <search
        ref={this.bar}
        className="filter-bar"
        aria-label="Catalog filters"
        onPointerLeave={this.endHover}
        onKeyDownCapture={event => {
          if (event.key === 'Tab' && dockExpansion === 'hover') this.setState({ dockExpansion: 'explicit' });
        }}
      >
        <div className="filter-summary-slot">
          <div
            className="filter-summary"
            data-docked={!!docked}
            data-open={dockExpansion !== null}
            onPointerOver={this.revealOnHover}
          >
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
            <span className="filter-summary-values" title={description}>
              {selections.map(({ icon, label }, index) => (
                <span key={`${icon}:${label}`}>
                  {index > 0 && FILTER_GROUP_SEPARATOR}
                  <GlobalFilterIcon id={icon} />
                  {label}
                </span>
              ))}
            </span>
            <span
              className="filter-summary-count"
              role="status"
              title="Share of eligible media under the current date, time and virtual copy settings"
            >
              <FilterResult counts={counts} media={media} />
            </span>
            <div className="filter-bar-actions">
              <button type="button" className="filter-selection-btn"
                data-selection-dialog="saved" aria-label="Saved filters" aria-haspopup="dialog"
                title="Saved filters" onClick={() => this.openSelectionDialog('saved')}>
                <Bookmark size={16} aria-hidden="true" />
                <span>Saved filters</span>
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
                <span className="filter-action-label-full">Reset all</span>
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
        </div>
        <div className="filter-editor-slot" style={{ blockSize: docked?.inlineHeight }}>
          <span ref={this.pinMarker} className="filter-pin-marker" aria-hidden="true" />
          <div
            ref={this.controls}
            className="filter-editor"
            data-location={controlLocation}
            inert={controlLocation === 'hidden'}
            onFocus={this.handleEditorFocus}
            onPointerDown={event => {
              if (event.pointerType !== 'mouse' && dockExpansion === 'hover') {
                this.setState({ dockExpansion: 'explicit' });
              }
            }}
          >
            <div id={controlsId} className="filter-controls" data-mode={dockExpansion ? 'expanded' : mode}>
              <FilterControlsContext.Provider value={{
                fallbackFocus: this.disclosure, controlLocation, countsReady: typeof counts === 'object',
              }}>
                {children}
              </FilterControlsContext.Provider>
            </div>
            {extras}
          </div>
        </div>
      </search>
    );
  }
}
