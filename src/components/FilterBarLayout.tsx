import { Component, createRef, type ReactNode } from 'react';
import { MEDIA_NOUNS } from '../lib/metricPresentation';
import type { MediaFilter } from '../types/photo';
import { ChevronDown, Pin } from 'lucide-react';
import { GlobalFilterIcon } from './GlobalFilterIcon';
import { FilterTriggerFallbackContext, ResetArrowIcon } from './SearchableFilterDropdown';

export interface FilterSelection {
  icon: string;
  label: string;
}

interface FilterBarLayoutProps {
  selections: FilterSelection[];
  media: MediaFilter;
  counts: { matching: number; eligible: number } | 'pending' | 'failed';
  controlsId: string;
  onReset: () => void;
  children: ReactNode;
  extras: ReactNode;
}

const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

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
}

interface FilterBarLayoutState {
  isPhone: boolean;
  phoneExpanded: boolean;
  desktopExpanded: boolean;
  pinned: boolean;
  docked: boolean;
}

const PHONE_FILTER_QUERY = '(max-width: 760px)';

export class FilterBarLayout extends Component<FilterBarLayoutProps, FilterBarLayoutState> {
  private readonly phoneMedia = typeof window === 'undefined'
    ? null
    : window.matchMedia(PHONE_FILTER_QUERY);

  state: FilterBarLayoutState = {
    isPhone: this.phoneMedia?.matches ?? false,
    phoneExpanded: false,
    desktopExpanded: true,
    pinned: true,
    docked: false,
  };

  private readonly bar = createRef<HTMLElement>();
  private readonly controls = createRef<HTMLDivElement>();
  private readonly disclosure = createRef<HTMLButtonElement>();
  private readonly pinMarker = createRef<HTMLSpanElement>();
  private pinObserver?: IntersectionObserver;

  componentDidMount() {
    this.observePinMarker();
    this.phoneMedia?.addEventListener('change', this.handlePhoneMediaChange);
    if (this.phoneMedia && this.phoneMedia.matches !== this.state.isPhone) {
      this.handlePhoneMediaChange(this.phoneMedia);
    }
  }

  componentWillUnmount() {
    this.pinObserver?.disconnect();
    this.phoneMedia?.removeEventListener('change', this.handlePhoneMediaChange);
  }

  private readonly togglePin = () => {
    if (this.state.pinned) {
      this.pinObserver?.disconnect();
      this.setState({ pinned: false, docked: false });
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
      if (this.state.pinned && docked !== this.state.docked) this.setState({ docked });
    }, { rootMargin: '0px 0px 100%' });
    this.pinObserver.observe(marker);
  };

  private readonly handlePhoneMediaChange = ({ matches }: MediaQueryListEvent | MediaQueryList) => {
    // Rotating a phone mid-edit must leave the picker anchored and its draft intact.
    const editing = !!this.controls.current?.querySelector('.sfd-box.is-open');
    this.setState(state => ({
      isPhone: matches,
      phoneExpanded: state.phoneExpanded || (matches && editing),
      desktopExpanded: state.desktopExpanded || (!matches && editing),
    }));
  };

  private readonly toggleExpanded = () => {
    if (this.state.docked) {
      // Let the observer release the row once it sees the return. Setting
      // docked here can miss a second scroll in the same animation frame.
      this.setState(state => ({
        phoneExpanded: state.isPhone || state.phoneExpanded,
        desktopExpanded: !state.isPhone || state.desktopExpanded,
      }), () => this.bar.current?.scrollIntoView({ block: 'start' }));
      return;
    }
    if (this.state.isPhone) {
      this.setState(state => ({ phoneExpanded: !state.phoneExpanded }));
    } else {
      this.setState(state => ({ desktopExpanded: !state.desktopExpanded }));
    }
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
    const focused = this.bar.current?.contains(active) ? active : null;
    const animate = previousState.isPhone && this.state.isPhone &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return { fields: animate ? this.fieldPositions() : new Map(), focused };
  }

  componentDidUpdate(
    _props: FilterBarLayoutProps,
    _state: FilterBarLayoutState,
    snapshot: LayoutSnapshot
  ) {
    const { fields: before, focused } = snapshot;
    if (focused && !focused.getClientRects().length) {
      requestAnimationFrame(() => {
        const active = document.activeElement;
        // The browser may still report the hidden control until it dispatches
        // blur. Leave focus alone if the user chose another visible control.
        if (
          (active === document.body || active === focused) &&
          !focused.getClientRects().length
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
    const { isPhone, phoneExpanded, desktopExpanded, pinned, docked } = this.state;
    const expanded = isPhone ? phoneExpanded : desktopExpanded;
    const mode = expanded ? 'expanded' : isPhone ? 'compact' : 'collapsed';
    const showGrid = expanded && !docked;
    const disclosureLabel = showGrid ? 'Hide filters' : 'Show filters';
    const canReset = selections.length > 0;
    const description = selections.map(selection => selection.label).join(' · ');
    return (
      <search ref={this.bar} className="filter-bar" aria-label="Catalog filters">
        <div className="filter-summary-slot">
          <span ref={this.pinMarker} className="filter-pin-marker" aria-hidden="true" />
          <div className="filter-summary" data-docked={docked}>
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
                  {index > 0 && ' · '}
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
              <button
                type="button"
                className="filter-reset-btn"
                aria-label="Reset all filters"
                title="Reset all filters"
                aria-disabled={!canReset}
                onClick={() => { if (canReset) onReset(); }}
              >
                <ResetArrowIcon size={14} strokeWidth={2.2} />
                <span>Reset all</span>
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
                <span>{disclosureLabel}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
        <div
          ref={this.controls}
          id={controlsId}
          className="filter-controls"
          data-mode={mode}
        >
          <FilterTriggerFallbackContext.Provider value={this.disclosure}>
            {children}
          </FilterTriggerFallbackContext.Provider>
        </div>
        {extras}
      </search>
    );
  }
}
