import { Component, createRef, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { FilterTriggerFallbackContext, ResetArrowIcon } from './SearchableFilterDropdown';

interface FilterBarLayoutProps {
  activeGroupCount: number;
  canReset: boolean;
  controlsId: string;
  onReset: () => void;
  children: ReactNode;
  extras: ReactNode;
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
    const { activeGroupCount, canReset, controlsId, onReset, children, extras } = this.props;
    const { expanded } = this.state;
    const reset = (
      <button
        type="button"
        className="filter-reset-btn"
        aria-label="Reset all filters"
        aria-disabled={!canReset}
        title="Reset all filters"
        onClick={() => { if (canReset) onReset(); }}
      >
        <ResetArrowIcon size={17} strokeWidth={2.4} />
        <span>Reset</span>
      </button>
    );
    return (
      <search ref={this.bar} className="filter-bar" aria-label="Catalog filters">
        <div className="panel-corner-row">
          <div className="filter-bar-heading">
            <span>Filters</span>
            {activeGroupCount > 0 && (
              <span className="filter-bar-count">{activeGroupCount} active</span>
            )}
          </div>
          <div className="panel-corner-actions filter-bar-actions filter-bar-phone-actions">
            {reset}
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
            className="panel-corner-main filter-controls"
            data-expanded={expanded}
          >
            <FilterTriggerFallbackContext.Provider value={this.disclosure}>
              {children}
            </FilterTriggerFallbackContext.Provider>
          </div>
          <div className="panel-corner-actions filter-bar-actions filter-bar-wide-actions">
            {reset}
          </div>
        </div>
        {extras}
      </search>
    );
  }
}
