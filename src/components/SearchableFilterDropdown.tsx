import { isDateFilterYear, parseIsoDate } from '../lib/dateFilters';
import { useDropdownSheet } from '../lib/useDropdownSheet';
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import {
  bulkUpdateShown,
  checkboxCountsCurrent,
  checkboxRows,
  checkboxValue,
  gearSelection,
  clearGearInclusions,
  createDefaultDropdownValue,
  filterDatePresets,
  getDateDraftError,
  isDatePresetActive,
  isDropdownValueActive,
  matchesSearch,
  resolveSearchEnter,
  selectOnlyOption,
  selectRadioOption,
  setDateRangeBounds,
  setRangeBounds,
  setToggleValue,
  toggleCheckboxOption,
  toggleDatePreset,
  toggleModelExclusion,
  withMissingSelections,
  type CheckboxSectionConfig,
  type FilterDropdownValue,
  type FilterOptionItem,
  type FilterSectionConfig,
} from '../lib/filterDropdownState';
import { GlobalFilterIcon } from './GlobalFilterIcon';

export interface SearchableFilterDropdownProps {
  id: string;
  label: string;
  headerLabel?: string;
  defaultSummary: string;
  summary: string;
  sections: FilterSectionConfig[] | ((draft: FilterDropdownValue) => FilterSectionConfig[]);
  value: FilterDropdownValue;
  onApply: (next: FilterDropdownValue) => void;
  onReset?: () => void;
  getDraftCount?: (draft: FilterDropdownValue) => Promise<number>;
  searchable?: boolean;
  searchPlaceholder?: string;
  popoverWidth?: number;
}

interface PopoverCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: 'bottom' | 'top' | 'sheet';
}

function getDraftError(draft: FilterDropdownValue): string | null {
  for (const value of Object.values(draft)) {
    if (value.kind === 'date-range') {
      const error = getDateDraftError(value);
      if (error) return error;
    }
    if (value.kind === 'range' && value.from !== null && value.to !== null && value.from > value.to) {
      return 'Start must come first';
    }
  }
  return null;
}

export function ResetArrowIcon({
  size = 13,
  strokeWidth = 2.2,
}: {
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4.5 16A8.5 8.5 0 1 0 4.5 8" />
      <path d="M4.5 3.6V8H8.9" />
    </svg>
  );
}

export const FilterControlsContext = createContext<{
  fallbackFocus: RefObject<HTMLButtonElement | null> | null;
  controlLocation: 'inline' | 'docked' | 'hidden';
  countsReady: boolean;
}>({ fallbackFocus: null, controlLocation: 'inline', countsReady: false });

function AllOption({ label, count, active, onSelect }: {
  label: string;
  count?: number;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <div className="sfd-option-row">
      <button
        type="button"
        className="sfd-option sfd-unrestricted"
        aria-pressed={active}
        onClick={onSelect}
      >
        <Check aria-hidden="true" size={14} />
        <span className="sfd-option-label">{label}</span>
        {count !== undefined && <span className="sfd-count">{count.toLocaleString()}</span>}
      </button>
    </div>
  );
}

export function SearchableFilterDropdown({
  id,
  label,
  headerLabel,
  defaultSummary,
  summary,
  sections: suppliedSections,
  value,
  onApply,
  onReset,
  getDraftCount,
  searchable = true,
  searchPlaceholder = 'Search...',
  popoverWidth = 360,
}: SearchableFilterDropdownProps) {
  const { fallbackFocus, controlLocation, countsReady } = useContext(FilterControlsContext);
  const isHidden = controlLocation === 'hidden';
  const reactId = useId();
  const popoverId = `sfd-popover-${id}-${reactId}`;

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FilterDropdownValue>(value);
  const sectionValue = open && typeof suppliedSections === 'function' ? draft : value;
  const sections = useMemo(
    () => withMissingSelections(
      typeof suppliedSections === 'function' ? suppliedSections(sectionValue) : suppliedSections,
      value
    ),
    [suppliedSections, sectionValue, value]
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedZeros, setExpandedZeros] = useState<Record<string, boolean>>({});
  const [liveCount, setLiveCount] = useState<{ draft: FilterDropdownValue; count: number } | null>(null);
  const [multipleYears, setMultipleYears] = useState(false);
  const [dateInputRevision, setDateInputRevision] = useState(0);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const boxRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const backdropPointerDownRef = useRef(false);

  const isActive = useMemo(() => isDropdownValueActive(sections, value), [sections, value]);
  const isDraftActive = useMemo(() => isDropdownValueActive(sections, draft), [sections, draft]);
  const draftError = getDraftError(draft);

  const restoreTriggerFocus = useCallback(() => {
    requestAnimationFrame(() => {
      const trigger = triggerRef.current;
      if (trigger?.getClientRects().length && !trigger.closest('[inert]')) {
        trigger.focus({ preventScroll: true });
      } else {
        fallbackFocus?.current?.focus({ preventScroll: true });
      }
    });
  }, [fallbackFocus]);

  const closeDiscard = useCallback(
    (refocusTrigger: boolean) => {
      backdropPointerDownRef.current = false;
      setOpen(false);
      setDraft(value);
      setSearchQuery('');
      if (refocusTrigger) restoreTriggerFocus();
    },
    [restoreTriggerFocus, value]
  );

  const openPopover = useCallback(() => {
    setDraft(value);
    setSearchQuery('');
    setExpandedZeros({});
    setLiveCount(null);
    setMultipleYears(false);
    setOpen(true);
  }, [value]);

  const commitAndClose = useCallback(
    (nextValue: FilterDropdownValue) => {
      if (getDraftError(nextValue)) return;
      backdropPointerDownRef.current = false;
      onApply(nextValue);
      setOpen(false);
      setSearchQuery('');
      restoreTriggerFocus();
    },
    [onApply, restoreTriggerFocus]
  );

  const handleInlineReset = () => {
    setOpen(false);
    setSearchQuery('');
    if (onReset) {
      onReset();
    } else {
      onApply(createDefaultDropdownValue(sections));
    }
    restoreTriggerFocus();
  };

  const updatePosition = useCallback(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vh < 540 || vw < 520) {
      setCoords({ left: 0, width: 0, maxHeight: 0, placement: 'sheet' });
      return;
    }

    const el = boxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    const gap = 6;
    const width = Math.min(popoverWidth, Math.max(240, vw - margin * 2));

    let left = rect.left;
    if (left + width > vw - margin) {
      left = vw - margin - width;
    }
    if (left < margin) {
      left = margin;
    }

    const spaceBelow = vh - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    const flipAbove = spaceBelow < 320 && spaceAbove > spaceBelow;

    if (flipAbove) {
      setCoords({
        bottom: vh - rect.top + gap,
        left,
        width,
        maxHeight: Math.max(180, Math.min(460, spaceAbove)),
        placement: 'top',
      });
    } else {
      setCoords({
        top: rect.bottom + gap,
        left,
        width,
        maxHeight: Math.max(180, Math.min(460, spaceBelow)),
        placement: 'bottom',
      });
    }
  }, [popoverWidth]);

  useLayoutEffect(() => {
    if (!open || controlLocation === 'hidden') return;
    updatePosition();
  }, [controlLocation, open, updatePosition]);

  useEffect(() => {
    if (!open || isHidden) return;
    const onResizeOrScroll = () => updatePosition();
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [isHidden, open, updatePosition]);

  const isSheet = open && !isHidden && coords?.placement === 'sheet';
  useDropdownSheet(isSheet);

  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [searchQuery]);

  const clearSearch = useCallback(() => {
    setSearchQuery('');
    searchInputRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!open) return;
    const focusTimer = requestAnimationFrame(() => {
      if (isHidden) return;
      const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
      if (isSheet && isCoarsePointer) {
        popoverRef.current?.focus({ preventScroll: true });
        return;
      }
      if (searchable && searchInputRef.current) {
        searchInputRef.current.focus({ preventScroll: true });
      } else {
        const firstFocusable = popoverRef.current?.querySelector<HTMLElement>(
          'input, select, button:not([disabled])'
        );
        firstFocusable?.focus({ preventScroll: true });
      }
    });

    const onOutsidePress = (e: MouseEvent) => {
      if (isSheet) return;
      const target = e.target as Node;
      if (isHidden && fallbackFocus?.current?.contains(target)) return;
      if (boxRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      closeDiscard(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented || e.isComposing) return;
        // A picker hidden behind the pinned summary must not intercept Escape.
        if (!popoverRef.current?.getClientRects().length) return;
        e.preventDefault();
        if (e.repeat) return;
        if (searchInputRef.current?.value) clearSearch();
        else closeDiscard(true);
        return;
      }

      const popover = popoverRef.current;
      if (e.key !== 'Tab' || !isSheet || !popover) return;
      const controls = popover.querySelectorAll<HTMLElement>(
        'button:not(:disabled), select:not(:disabled), input:not(:disabled):not([type="radio"]), input[type="radio"]:checked:not(:disabled)'
      );
      const first = controls[0];
      const last = controls[controls.length - 1];
      const active = document.activeElement;
      const atBoundary = e.shiftKey ? active === first : active === last;
      if (atBoundary || active === popover || !popover.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };

    const onTraverse = () => closeDiscard(isSheet);
    window.addEventListener('popstate', onTraverse);
    window.addEventListener('hashchange', onTraverse);
    document.addEventListener('pointerdown', onOutsidePress);
    // Keyboard activation of Hide filters has no pointerdown. Check the
    // target before React can remove the pressed button from its picker.
    document.addEventListener('click', onOutsidePress, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(focusTimer);
      window.removeEventListener('popstate', onTraverse);
      window.removeEventListener('hashchange', onTraverse);
      document.removeEventListener('pointerdown', onOutsidePress);
      document.removeEventListener('click', onOutsidePress, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [clearSearch, closeDiscard, fallbackFocus, isHidden, isSheet, open, searchable]);

  useEffect(() => {
    if (!open || !getDraftCount || draftError) return;
    let active = true;
    getDraftCount(draft)
      .then((count) => {
        if (active) setLiveCount({ draft, count });
      })
      .catch(() => {
        // Ignore transient query errors during rapid draft updates
      });
    return () => {
      active = false;
    };
  }, [draft, draftError, getDraftCount, open]);

  const queryActive = searchQuery.trim().length > 0;

  const visibleSections = useMemo<
    { sec: FilterSectionConfig; filteredOptions: FilterOptionItem[] | null }[]
  >(() => {
    return sections.map((sec) => {
      if (sec.kind === 'checkbox' || sec.kind === 'radio') {
        const filteredOptions = queryActive
          ? sec.options.filter((opt) => matchesSearch(opt, searchQuery))
          : sec.options;
        return { sec, filteredOptions };
      }
      if (sec.kind === 'toggle' && queryActive) {
        const matched = matchesSearch(
          { value: sec.id, label: `${sec.label} ${sec.optionLabel}` },
          searchQuery
        );
        return { sec, filteredOptions: matched ? [{ value: sec.id, label: sec.optionLabel }] : [] };
      }
      return { sec, filteredOptions: null };
    });
  }, [queryActive, searchQuery, sections]);

  const hasAnyVisibleContent = useMemo(() => {
    if (!queryActive) return true;
    return visibleSections.some(
      ({ sec, filteredOptions }) =>
        sec.kind === 'range' ||
        sec.kind === 'date-range' ||
        (filteredOptions !== null && filteredOptions.length > 0)
    );
  }, [queryActive, visibleSections]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (draftError) return;
    const res = resolveSearchEnter(sections, draft, searchQuery);
    if (res.applied) {
      commitAndClose(res.nextValue);
    }
  };

  const gear = sections.some(sec => sec.kind === 'checkbox' && sec.gear)
    ? gearSelection(draft) : null;

  const renderCheckboxSection = (
    sec: CheckboxSectionConfig,
    filteredOptions: CheckboxSectionConfig['options']
  ) => {
    if (queryActive && filteredOptions.length === 0) return null;

    const state = draft[sec.id];
    const listId = `${popoverId}-options-${sec.id}`;
    const expanded = expandedZeros[sec.id] ?? false;
    const { rows, zeroCount } = checkboxRows(sec, filteredOptions, draft, {
      canCollapse: !queryActive && countsReady && (
        typeof suppliedSections === 'function' || checkboxCountsCurrent(sec, draft, value)
      ),
      expanded,
    });
    const shownEnabledValues = queryActive
      ? filteredOptions.filter(o => !o.disabled).map(o => o.value) : [];

    // Undoing a zero-count selection or exclusion can remove the focused row.
    const restoreListFocus = (control: HTMLElement) => {
      if (expanded || queryActive || control !== document.activeElement) return;
      requestAnimationFrame(() => {
        if (!control.isConnected && document.activeElement === document.body) {
          document.getElementById(`${listId}-toggle`)?.focus();
        }
      });
    };

    return (
      <div key={sec.id} className="sfd-section" role="group" aria-label={sec.label}>
        <div className="sfd-section-header">
          <span className="sfd-section-title">{sec.label}</span>
          {zeroCount > 0 && (
            <button
              type="button"
              id={`${listId}-toggle`}
              className="sfd-zero-toggle"
              aria-controls={listId}
              aria-expanded={expanded}
              onClick={() => setExpandedZeros(prev => ({ ...prev, [sec.id]: !expanded }))}
            >
              {expanded ? 'Hide' : 'Show'} {zeroCount} with 0 matches
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          )}
          {queryActive && shownEnabledValues.length > 0 && (
            <div className="sfd-bulk-actions">
              <button
                type="button"
                className="sfd-link-btn"
                onClick={() =>
                  setDraft((prev) =>
                    bulkUpdateShown(sections, prev, sec.id, shownEnabledValues, 'select')
                  )
                }
              >
                Select shown
              </button>
              <span className="sfd-bulk-sep" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                className="sfd-link-btn"
                onClick={() =>
                  setDraft((prev) =>
                    bulkUpdateShown(sections, prev, sec.id, shownEnabledValues, 'deselect')
                  )
                }
              >
                Deselect shown
              </button>
            </div>
          )}
        </div>

        <div className="sfd-option-list" id={listId}>
          {sec.unrestricted && !queryActive && (
            <AllOption
              {...sec.unrestricted}
              active={state?.kind === 'checkbox' && state.mode === 'all'}
              onSelect={() => setDraft(prev => ({
                ...prev, [sec.id]: checkboxValue([], false),
              }))}
            />
          )}
          {rows.map(({ option: opt, checked, covered, isExcluded }) => (
            <div
              key={opt.value}
              className={`sfd-option-row${opt.count === 0 ? ' is-zero' : ''}`}
            >
              <label className="sfd-option">
                <input
                  type="checkbox"
                  disabled={opt.disabled || covered}
                  checked={checked}
                  onChange={event => {
                    if (opt.count === 0 && checked) restoreListFocus(event.currentTarget);
                    setDraft(prev => toggleCheckboxOption(sections, prev, sec.id, opt.value));
                  }}
                />
                <span className="sfd-option-label" title={opt.label}>
                  {opt.label}
                </span>
                {covered && !isExcluded && <span className="sfd-count">via brand</span>}
                {opt.count !== undefined && (
                  <span className="sfd-count">{opt.count.toLocaleString()}</span>
                )}
              </label>
              {sec.gear === 'model' && !opt.disabled && (
                <button
                  type="button"
                  className="sfd-link-btn"
                  aria-label={isExcluded ? `Undo exclusion of ${opt.label}` : `Exclude ${opt.label}`}
                  onClick={event => {
                    if (opt.count === 0 && isExcluded) restoreListFocus(event.currentTarget);
                    setDraft(prev => toggleModelExclusion(prev, opt.value));
                  }}
                >
                  {isExcluded ? 'Excluded ×' : 'Exclude'}
                </button>
              )}
              {!opt.disabled && (
                <button
                  type="button"
                  className="sfd-only-btn"
                  aria-label={`Select only ${opt.label}`}
                  onClick={() =>
                    setDraft((prev) => selectOnlyOption(sections, prev, sec.id, opt.value))
                  }
                >
                  (only)
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const popoverStyle: CSSProperties | undefined =
    coords && coords.placement !== 'sheet'
      ? {
          position: 'fixed',
          left: coords.left,
          width: coords.width,
          maxBlockSize: coords.maxHeight,
          ...(coords.top !== undefined ? { top: coords.top } : {}),
          ...(coords.bottom !== undefined ? { bottom: coords.bottom } : {}),
        }
      : undefined;

  const boxElement = (
    <div
      ref={boxRef}
      className={`sfd-box${isActive ? ' is-active' : ''}${open ? ' is-open' : ''}`}
      data-filter-id={id}
    >
      <button
        ref={triggerRef}
        type="button"
        className="sfd-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={`${label}: ${summary}`}
        title={isActive ? `${label}: ${summary} (default: ${defaultSummary})` : `${label}: ${summary}`}
        onClick={() => (open ? closeDiscard(false) : openPopover())}
      >
        {headerLabel && (
          <span className="sfd-field-label">
            <GlobalFilterIcon id={id} />
            {headerLabel}
          </span>
        )}
        <span className="sfd-trigger-label">{summary}</span>
      </button>

      {isActive && (
        <button
          type="button"
          className="sfd-reset-btn"
          aria-label={`Reset ${label.toLowerCase()} filter`}
          title={`Reset ${label.toLowerCase()} filter`}
          onClick={handleInlineReset}
        >
          <ResetArrowIcon />
        </button>
      )}

      <span
        className="sfd-chevron"
        aria-hidden="true"
        onClick={() => (open ? closeDiscard(false) : openPopover())}
      >
        <ChevronDown size={14} />
      </span>

      {open &&
        coords &&
        createPortal(
          (() => {
            const popoverNode = (
              <div
                ref={popoverRef}
                id={popoverId}
                role="dialog"
                aria-modal={coords.placement === 'sheet' ? true : undefined}
                aria-label={`${label} filter`}
                hidden={isHidden}
                tabIndex={coords.placement === 'sheet' ? -1 : undefined}
                className={`sfd-popover sfd-placement-${coords.placement}`}
                style={popoverStyle}
              >
            {searchable && (
              <div className="sfd-search-wrap">
                <Search size={14} className="sfd-search-icon" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="text"
                  className="sfd-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={searchPlaceholder}
                  aria-label={`Search ${label.toLowerCase()} options`}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="sfd-search-clear"
                    aria-label="Clear search"
                    onClick={clearSearch}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            <div ref={bodyRef} className="sfd-body">
              {gear && !queryActive && (
                <AllOption
                  label={gear.excluded.length ? 'All except excluded' : defaultSummary}
                  active={!gear.matchNone && !gear.brands.length && !gear.models.length}
                  onSelect={() => setDraft(clearGearInclusions)}
                />
              )}
              {!hasAnyVisibleContent ? (
                <div className="sfd-empty">No options matching “{searchQuery.trim()}”</div>
              ) : (
                visibleSections.map(({ sec, filteredOptions }) => {
                  if (sec.kind === 'radio') {
                    const opts = filteredOptions ?? sec.options;
                    if (queryActive && opts.length === 0) return null;
                    const cur = draft[sec.id];
                    const selectedVal = cur?.kind === 'radio' ? cur.value : sec.defaultValue;

                    return (
                      <div key={sec.id} className="sfd-section" role="radiogroup" aria-label={sec.label}>
                        <div className="sfd-section-header">
                          <span className="sfd-section-title">{sec.label}</span>
                        </div>
                        <div className="sfd-option-list">
                          {opts.map((opt) => (
                            <div
                              key={opt.value}
                              className={`sfd-option-row${opt.count === 0 ? ' is-zero' : ''}`}
                            >
                              <label className="sfd-option">
                                <input
                                  type="radio"
                                  name={`${popoverId}-${sec.id}`}
                                  value={opt.value}
                                  disabled={opt.disabled}
                                  checked={selectedVal === opt.value}
                                  onChange={() =>
                                    setDraft((prev) =>
                                      selectRadioOption(sections, prev, sec.id, opt.value)
                                    )
                                  }
                                />
                                <span className="sfd-option-label" title={opt.label}>
                                  {opt.label}
                                </span>
                                {opt.count !== undefined && (
                                  <span className="sfd-count">{opt.count.toLocaleString()}</span>
                                )}
                              </label>
                              {!opt.disabled && (
                                <button
                                  type="button"
                                  className="sfd-only-btn"
                                  aria-label={`Select only ${opt.label}`}
                                  onClick={() =>
                                    setDraft((prev) =>
                                      selectOnlyOption(sections, prev, sec.id, opt.value)
                                    )
                                  }
                                >
                                  (only)
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  }

                  if (sec.kind === 'checkbox') {
                    return renderCheckboxSection(sec, filteredOptions ?? sec.options);
                  }

                  if (sec.kind === 'toggle') {
                    if (queryActive && (!filteredOptions || filteredOptions.length === 0)) {
                      return null;
                    }
                    const cur = draft[sec.id];
                    const checked = cur?.kind === 'toggle' ? cur.checked : sec.defaultChecked;
                    return (
                      <div key={sec.id} className="sfd-section" role="group" aria-label={sec.label}>
                        <div className="sfd-section-header">
                          <span className="sfd-section-title">{sec.label}</span>
                        </div>
                        <div className="sfd-option-list">
                          <div className="sfd-option-row">
                            <label className="sfd-option">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setDraft((prev) =>
                                    setToggleValue(prev, sec.id, e.target.checked)
                                  )
                                }
                              />
                              <span className="sfd-option-label">{sec.optionLabel}</span>
                              {sec.count !== undefined && (
                                <span className="sfd-count">{sec.count.toLocaleString()}</span>
                              )}
                            </label>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  if (sec.kind === 'range') {
                    const cur = draft[sec.id];
                    const fromVal = cur?.kind === 'range' ? cur.from : null;
                    const toVal = cur?.kind === 'range' ? cur.to : null;
                    return (
                      <div key={sec.id} className="sfd-section" role="group" aria-label={sec.label}>
                        <div className="sfd-section-header">
                          <span className="sfd-section-title">{sec.label}</span>
                        </div>
                        <div className="sfd-range">
                          <label className="sfd-range-field">
                            <span>{sec.fromLabel ?? 'From'}</span>
                            {sec.availableValues ? (
                              <select
                                aria-label={`${sec.label} ${sec.fromLabel ?? 'From'}`}
                                value={fromVal ?? ''}
                                onChange={(e) =>
                                  setDraft((prev) =>
                                    setRangeBounds(prev, sec.id, {
                                      from: e.target.value ? Number(e.target.value) : null,
                                    })
                                  )
                                }
                              >
                                <option value="">{sec.placeholderFrom ?? 'Any'}</option>
                                {sec.availableValues.map((v) => (
                                  <option key={v} value={v}>
                                    {v}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="number"
                                min={sec.min}
                                max={sec.max}
                                placeholder={sec.placeholderFrom ?? 'Any'}
                                value={fromVal ?? ''}
                                onChange={(e) =>
                                  setDraft((prev) =>
                                    setRangeBounds(prev, sec.id, {
                                      from: e.target.value ? Number(e.target.value) : null,
                                    })
                                  )
                                }
                              />
                            )}
                          </label>
                          <label className="sfd-range-field">
                            <span>{sec.toLabel ?? 'To'}</span>
                            {sec.availableValues ? (
                              <select
                                aria-label={`${sec.label} ${sec.toLabel ?? 'To'}`}
                                value={toVal ?? ''}
                                onChange={(e) =>
                                  setDraft((prev) =>
                                    setRangeBounds(prev, sec.id, {
                                      to: e.target.value ? Number(e.target.value) : null,
                                    })
                                  )
                                }
                              >
                                <option value="">{sec.placeholderTo ?? 'Any'}</option>
                                {sec.availableValues.map((v) => (
                                  <option key={v} value={v}>
                                    {v}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="number"
                                min={sec.min}
                                max={sec.max}
                                placeholder={sec.placeholderTo ?? 'Any'}
                                value={toVal ?? ''}
                                onChange={(e) =>
                                  setDraft((prev) =>
                                    setRangeBounds(prev, sec.id, {
                                      to: e.target.value ? Number(e.target.value) : null,
                                    })
                                  )
                                }
                              />
                            )}
                          </label>
                        </div>
                      </div>
                    );
                  }

                  if (sec.kind === 'date-range') {
                    const cur = draft[sec.id];
                    const range = cur?.kind === 'date-range' ? cur : undefined;
                    const fromVal = range?.from ?? null;
                    const toVal = range?.to ?? null;
                    const minBound = sec.minDate
                      ? [sec.minDate, fromVal, toVal].filter((d): d is string => Boolean(d)).sort()[0]
                      : undefined;
                    const maxBound = sec.maxDate
                      ? [sec.maxDate, fromVal, toVal].filter((d): d is string => Boolean(d)).sort().at(-1)
                      : undefined;
                    const { decades, years } = filterDatePresets(
                      sec.availableYears ?? [],
                      searchQuery
                    );
                    const updateDateBound = (side: 'from' | 'to', input: HTMLInputElement) => {
                      const value = input.value || null;
                      const incomplete = input.validity.badInput;
                      const patch = side === 'from'
                        ? { from: value, fromIncomplete: incomplete }
                        : { to: value, toIncomplete: incomplete };
                      setDraft((prev) => setDateRangeBounds(prev, sec.id, patch));
                    };
                    const choosePreset = (years: number[], useModifier: boolean) => {
                      setDraft((prev) => toggleDatePreset(prev, sec.id, years, multipleYears || useModifier));
                      // A partial native input may have an empty value and still
                      // keep its typed segments until the control is recreated.
                      setDateInputRevision((revision) => revision + 1);
                    };
                    return (
                      <Fragment key={sec.id}>
                        <div className="sfd-section" role="group" aria-label={sec.label}>
                          <div className="sfd-section-header">
                            <span className="sfd-section-title">{sec.label}</span>
                          </div>
                          <div className="sfd-range" key={dateInputRevision}>
                            <label className="sfd-range-field">
                              <span>{sec.fromLabel ?? 'Start date'}</span>
                              <input
                                type="date"
                                aria-label={`${sec.label} ${sec.fromLabel ?? 'Start date'}`}
                                min={minBound}
                                max={maxBound}
                                defaultValue={fromVal ?? ''}
                                aria-invalid={range?.fromIncomplete || (fromVal !== null && !parseIsoDate(fromVal))}
                                onInput={(e) => updateDateBound('from', e.currentTarget)}
                                // Native date parts can change without firing input
                                // while the entire date still has an empty value.
                                onKeyUp={(e) => updateDateBound('from', e.currentTarget)}
                                onBlur={(e) => updateDateBound('from', e.currentTarget)}
                              />
                            </label>
                            <label className="sfd-range-field">
                              <span>{sec.toLabel ?? 'End date'}</span>
                              <input
                                type="date"
                                aria-label={`${sec.label} ${sec.toLabel ?? 'End date'}`}
                                min={minBound}
                                max={maxBound}
                                defaultValue={toVal ?? ''}
                                aria-invalid={range?.toIncomplete || (toVal !== null && !parseIsoDate(toVal))}
                                onInput={(e) => updateDateBound('to', e.currentTarget)}
                                onKeyUp={(e) => updateDateBound('to', e.currentTarget)}
                                onBlur={(e) => updateDateBound('to', e.currentTarget)}
                              />
                            </label>
                          </div>
                        </div>
                        {!!sec.availableYears?.length && (
                          <div className="sfd-section">
                            <label className="sfd-option">
                              <input
                                type="checkbox"
                                checked={multipleYears}
                                onChange={(e) => setMultipleYears(e.target.checked)}
                              />
                              <span>Select multiple years or decades</span>
                            </label>
                          </div>
                        )}
                        {decades.length > 0 && (
                          <div className="sfd-section" role="group" aria-label="Decades">
                            <div className="sfd-section-header">
                              <span className="sfd-section-title">Decades</span>
                            </div>
                            <div className="sfd-year-presets">
                              {decades.map((d) => {
                                const decadeYears = Array.from({ length: 10 }, (_, i) => d + i)
                                  .filter(isDateFilterYear);
                                const active = isDatePresetActive(cur, decadeYears);
                                return (
                                  <button
                                    key={d}
                                    type="button"
                                    className={`sfd-year-pill${active ? ' is-active' : ''}`}
                                    aria-pressed={active}
                                    onClick={(e) => choosePreset(decadeYears, e.metaKey || e.ctrlKey)}
                                  >
                                    {`${d}s`}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {years.length > 0 && (
                          <div className="sfd-section" role="group" aria-label="Years">
                            <div className="sfd-section-header">
                              <span className="sfd-section-title">Years</span>
                            </div>
                            <div className="sfd-year-presets">
                              {years.map((y) => {
                                const active = isDatePresetActive(cur, [y]);
                                return (
                                  <button
                                    key={y}
                                    type="button"
                                    className={`sfd-year-pill${active ? ' is-active' : ''}`}
                                    aria-pressed={active}
                                    onClick={(e) => choosePreset([y], e.metaKey || e.ctrlKey)}
                                  >
                                    {y}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </Fragment>
                    );
                  }

                  return null;
                })
              )}
            </div>

            <div className="sfd-footer">
              <span className="sfd-footer-meta" aria-live="polite">
                {draftError ?? (liveCount?.draft === draft ? `${liveCount.count.toLocaleString()} matching` : '\u00A0')}
              </span>
              <div className="sfd-footer-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label="Clear filter"
                  title="Clear filter"
                  disabled={!isDraftActive && !draftError}
                  onClick={() => {
                    setDraft(createDefaultDropdownValue(sections));
                    setDateInputRevision((revision) => revision + 1);
                  }}
                >
                  Clear
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => closeDiscard(true)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={Boolean(draftError)}
                  onClick={() => commitAndClose(draft)}
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
            );
            return coords.placement === 'sheet' ? (
              <div
                className="sfd-sheet-backdrop"
                hidden={isHidden}
                onPointerDown={(e) => {
                  backdropPointerDownRef.current = e.target === e.currentTarget;
                  if (e.target === e.currentTarget) e.stopPropagation();
                }}
                onClick={(e) => {
                  const shouldClose =
                    e.target === e.currentTarget && backdropPointerDownRef.current;
                  backdropPointerDownRef.current = false;
                  if (shouldClose) {
                    e.preventDefault();
                    e.stopPropagation();
                    closeDiscard(true);
                  }
                }}
              >
                {popoverNode}
              </div>
            ) : (
              popoverNode
            );
          })(),
          document.body
        )}
    </div>
  );

  return headerLabel ? <div className="sfd-field">{boxElement}</div> : boxElement;
}
