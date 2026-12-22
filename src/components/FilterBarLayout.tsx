import { Component, createRef, type ReactNode } from 'react';
import { MEDIA_NOUNS } from '../lib/metricPresentation';
import type { MediaFilter } from '../types/photo';
import { ChevronDown } from 'lucide-react';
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
  focusedField: Element | null;
}

export class FilterBarLayout extends Component<FilterBarLayoutProps, { expanded: boolean }> {
  state = { expanded: false };

  private readonly bar = createRef<HTMLElement>();
  private readonly controls = createRef<HTMLDivElement>();
  private readonly disclosure = createRef<HTMLButtonElement>();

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

  // Read the old layout before React changes which fields the phone shows.
  getSnapshotBeforeUpdate(): LayoutSnapshot | null {
    if (!this.disclosure.current?.getClientRects().length) return null;
    const active = document.activeElement;
    const focused = this.bar.current?.contains(active) ? active : null;
    const focusedField = focused?.closest('.sfd-field') ?? null;
    const fields = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? new Map()
      : this.fieldPositions();
    return { fields, focused, focusedField };
  }

  componentDidUpdate(
    _props: FilterBarLayoutProps,
    _state: { expanded: boolean },
    snapshot: LayoutSnapshot | null
  ) {
    if (!snapshot) return;
    const { fields: before, focused, focusedField } = snapshot;
    if (
      focused &&
      (focusedField ? !focusedField.getClientRects().length : !focused.isConnected)
    ) {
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
    const { expanded } = this.state;
    const canReset = selections.length > 0;
    const description = selections.map(selection => selection.label).join(' · ');
    const reset = (phone: boolean) => (
      <button
        type="button"
        className="filter-reset-btn"
        aria-label="Reset all filters"
        aria-disabled={!canReset}
        onClick={() => { if (canReset) onReset(); }}
      >
        {!phone && <ResetArrowIcon size={14} strokeWidth={2.2} />}
        <span>{phone ? 'Reset' : 'Reset all'}</span>
      </button>
    );
    return (
      <search ref={this.bar} className="filter-bar" aria-label="Catalog filters">
        <div className="filter-bar-content">
          <div className="filter-bar-heading">
            <span>Filters</span>
            {canReset && (
              <span className="filter-bar-count">{selections.length} active</span>
            )}
          </div>
          <div className="filter-bar-phone-actions">
            {reset(true)}
            <button
              ref={this.disclosure}
              type="button"
              className="filter-disclosure"
              aria-controls={controlsId}
              aria-expanded={expanded}
              onClick={() => this.setState(state => ({ expanded: !state.expanded }))}
            >
              {expanded ? 'Show less' : 'All filters'}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </div>
          <div
            ref={this.controls}
            id={controlsId}
            className="filter-controls"
            data-expanded={expanded}
          >
            <FilterTriggerFallbackContext.Provider value={this.disclosure}>
              {children}
            </FilterTriggerFallbackContext.Provider>
          </div>
        </div>
        <div className="filter-summary">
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
          {reset(false)}
        </div>
        {extras}
      </search>
    );
  }
}
