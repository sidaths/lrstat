import { DATE_PRESET_LABELS, isDateFilterYear } from '../lib/dateFilters';
import { useDropdownSheet } from '../lib/useDropdownSheet';
import { useLocalDay } from '../lib/useLocalDay';
import { createFilterMatcher, indexFilterOptions } from '../lib/filterSearch';
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import {
  bulkUpdateShown,
  sectionCountsCurrent,
  checkboxRows,
  checkboxValue,
  gearSelection,
  clearGearInclusions,
  createDefaultDropdownValue,
  filterDatePresets,
  filterSectionInitiallyExpanded,
  filterSectionSelectionSummary,
  filterSelectionSummary,
  getDateDraftError,
  isFilterGroupInitiallyExpanded,
  isFilterSectionActive,
  matchingRelativePresets,
  selectedPresetYears,
  isDropdownValueActive,
  resolveSearchEnter,
  selectOnlyOption,
  selectRadioOption,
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
import type { GlobalFilters } from '../types/photo';
import { DateRangeFields, dateRangeLabel } from './DateRangeFields';

export type DraftOptions = (draft: FilterDropdownValue, base: {
  sections: FilterSectionConfig[];
  applied: FilterDropdownValue;
  countsReady: boolean;
}) => {
  sections: FilterSectionConfig[];
  matching?: number;
  warning?: string;
};

interface DraftCount {
  scope: { filters: GlobalFilters; revision: number };
  query: (draft: FilterDropdownValue) => Promise<number>;
}

interface SearchableFilterDropdownProps {
  id: string;
  label: string;
  defaultSummary: string;
  summary: string;
  wrapSummaryAt?: string;
  sections: FilterSectionConfig[];
  loadDraftOptions?: () => Promise<DraftOptions>;
  deriveDraft?: DraftOptions;
  value: FilterDropdownValue;
  onApply: (next: FilterDropdownValue) => void;
  draftCount?: DraftCount;
  searchPlaceholder: string;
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

function FilterGroup({ label, listId, expanded, onToggle, active, description, headerAction, radio, contentClass, retainContent, children }: {
  label: string;
  listId: string;
  expanded: boolean;
  onToggle?: () => void;
  active?: boolean;
  description?: string;
  headerAction?: ReactNode;
  radio?: boolean;
  contentClass?: string;
  retainContent?: boolean;
  children: ReactNode;
}) {
  const summary = !expanded && description;
  return (
    <div className="sfd-section" role="group" aria-label={label}>
      <div className={active ? 'sfd-section-header is-active' : 'sfd-section-header'}>
        {onToggle ? (
          <button
            type="button"
            id={`${listId}-disclosure`}
            className="sfd-section-disclosure"
            aria-label={label}
            aria-controls={listId}
            aria-expanded={expanded}
            aria-describedby={summary ? `${listId}-selected` : undefined}
            onClick={onToggle}
          >
            <ChevronDown size={14} aria-hidden="true" />
            <span className="sfd-section-title">{label}</span>
            {summary && <span className="sfd-count" id={`${listId}-selected`} title={summary}>{summary}</span>}
          </button>
        ) : <span className="sfd-section-title">{label}</span>}
        {headerAction}
      </div>
      <div id={listId} hidden={!expanded} className={contentClass}
        role={radio ? 'radiogroup' : undefined} aria-label={radio ? label : undefined}>
        {(expanded || retainContent) && children}
      </div>
    </div>
  );
}

export function SearchableFilterDropdown({
  id,
  label,
  defaultSummary,
  summary,
  wrapSummaryAt,
  sections: suppliedSections,
  loadDraftOptions,
  deriveDraft,
  value,
  onApply,
  draftCount,
  searchPlaceholder,
}: SearchableFilterDropdownProps) {
  const { fallbackFocus, controlLocation, countsReady } = useContext(FilterControlsContext);
  const isHidden = controlLocation === 'hidden';
  const reactId = useId();
  const popoverId = `sfd-popover-${id}-${reactId}`;

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FilterDropdownValue>(value);
  const [loadedOptions, setLoadedOptions] = useState<{
    load: () => Promise<DraftOptions>;
    derive: DraftOptions | null;
  } | null>(null);

  // A picker can close or change scope before the database answers. Keep
  // the trigger usable, and never describe pending linked values as missing.
  useEffect(() => {
    if (!open || !loadDraftOptions) return;
    let current = true;
    loadDraftOptions().then(
      derive => { if (current) setLoadedOptions({ load: loadDraftOptions, derive }); },
      () => { if (current) setLoadedOptions({ load: loadDraftOptions, derive: null }); },
    );
    return () => { current = false; };
  }, [open, loadDraftOptions]);

  const derive = deriveDraft ?? (loadedOptions?.load === loadDraftOptions ? loadedOptions?.derive : undefined);
  // A deferred picker can use fresh facet data without reloading its linked options.
  const baseOptions = useMemo(() => ({ sections: suppliedSections, applied: value, countsReady }),
    [suppliedSections, value, countsReady]);
  const appliedOptions = useMemo(() => open ? derive?.(value, baseOptions) : undefined,
    [baseOptions, derive, open, value]);
  const draftOptions = useMemo(() => open ? (draft === value ? appliedOptions : derive?.(draft, baseOptions)) : undefined,
    [appliedOptions, baseOptions, derive, draft, open, value]);
  const optionsUnavailable = Boolean(loadDraftOptions && !draftOptions);
  const sections = useMemo(
    () => open && !optionsUnavailable
      ? withMissingSelections(draftOptions?.sections ?? suppliedSections, value)
      : suppliedSections,
    [open, optionsUnavailable, draftOptions, suppliedSections, value]
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedZeros, setExpandedZeros] = useState<Record<string, boolean>>({});
  const [optionLimits, setOptionLimits] = useState<Record<string, number>>({});
  const [sectionExpansion, setSectionExpansion] = useState<{
    all?: boolean;
    overrides: Record<string, boolean>;
  }>({ overrides: {} });
  const [groupActionsUsed, setGroupActionsUsed] = useState(false);
  // Base the defaults on the applied scope. Selecting an option can change
  // the draft counts or available rows, but must never flip these disclosures.
  const initiallyExpanded = useMemo(() => {
    if (!open || optionsUnavailable) return new Map<string, boolean>();
    const appliedSections = withMissingSelections(appliedOptions?.sections ?? suppliedSections, value);
    const canCollapseZeros = appliedOptions?.matching !== undefined || countsReady;
    return new Map(appliedSections.map(section => [
      section.id, filterSectionInitiallyExpanded(section, value, canCollapseZeros),
    ]));
  }, [appliedOptions, countsReady, open, optionsUnavailable, suppliedSections, value]);
  const [liveCount, setLiveCount] = useState<{
    draft: FilterDropdownValue;
    day: string | undefined;
    scope: DraftCount['scope'];
    count: number;
  } | null>(null);
  const countScope = draftCount?.scope;
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const boxRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const groupActionsRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const backdropPointerDownRef = useRef(false);
  const presetAnchor = useRef<readonly number[] | undefined>(undefined);

  const isActive = useMemo(() => isDropdownValueActive(sections, value), [sections, value]);
  const isDraftActive = useMemo(() => isDropdownValueActive(sections, draft), [sections, draft]);
  const draftError = getDraftError(draft);
  const relativeDraft = draft.dates?.kind === 'date-range' && !!draft.dates.datePreset;
  const draftDay = useLocalDay(open && relativeDraft);
  const matching = draftOptions?.matching ??
    (liveCount?.draft === draft && liveCount.scope === countScope && liveCount.day === draftDay
      ? liveCount.count : undefined);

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
    setLoadedOptions(null);
    setSearchQuery('');
    setExpandedZeros({});
    setOptionLimits({});
    setSectionExpansion({ overrides: {} });
    setGroupActionsUsed(false);
    setLiveCount(null);
    presetAnchor.current = undefined;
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
    const width = 360;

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
        maxHeight: Math.max(180, spaceAbove),
        placement: 'top',
      });
    } else {
      setCoords({
        top: rect.bottom + gap,
        left,
        width,
        maxHeight: Math.max(180, spaceBelow),
        placement: 'bottom',
      });
    }
  }, []);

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
  const hasPopover = open && !isHidden && coords !== null;
  useEffect(() => {
    const panel = popoverRef.current;
    const body = bodyRef.current;
    if (!hasPopover || !panel || !body) return;
    const stopChaining = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY) return;
      if (body.contains(event.target as Node) && body.scrollHeight > body.clientHeight) return;
      // Fixed controls do not scroll. Keep a wheel gesture over them in
      // the picker, where the normal body boundary behavior still applies.
      event.preventDefault();
      const deltaUnit = event.deltaMode === 2 ? body.clientHeight : event.deltaMode === 1 ? 16 : 1;
      body.scrollTop += event.deltaY * deltaUnit;
    };
    panel.addEventListener('wheel', stopChaining, { passive: false });
    return () => panel.removeEventListener('wheel', stopChaining);
  }, [hasPopover, isSheet]);
  useDropdownSheet(isSheet);

  const changeSearch = useCallback((query: string) => {
    setSearchQuery(query);
    setOptionLimits({});
    setGroupActionsUsed(false);
  }, []);

  const clearSearch = useCallback(() => {
    changeSearch('');
    searchInputRef.current?.focus({ preventScroll: true });
  }, [changeSearch]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = requestAnimationFrame(() => {
      // The user may already be typing in a date field by the first frame.
      if (isHidden || popoverRef.current?.contains(document.activeElement)) return;
      const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
      if (isSheet && isCoarsePointer) {
        popoverRef.current?.focus({ preventScroll: true });
        return;
      }
      searchInputRef.current?.focus({ preventScroll: true });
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
  }, [clearSearch, closeDiscard, fallbackFocus, isHidden, isSheet, open]);

  // A new set of option labels or counts does not change the SQL population.
  const queryDraftCount = useEffectEvent((value: FilterDropdownValue) => draftCount?.query(value));
  useEffect(() => {
    if (!open || !countScope || draftError) return;
    let active = true;
    queryDraftCount(draft)
      ?.then((count) => {
        if (active) setLiveCount({ draft, day: draftDay, scope: countScope, count });
      })
      .catch(() => {
        // Ignore transient query errors during rapid draft updates
      });
    return () => {
      active = false;
    };
  }, [countScope, draft, draftDay, draftError, open]);

  const queryActive = searchQuery.trim().length > 0;

  const groupCount = useMemo(() => {
    if (!open || queryActive || optionsUnavailable) return 0;
    return sections.reduce((count, section) => {
      if (section.kind === 'toggle' && !section.label) return count;
      if (section.kind === 'date-range') {
        const { decades, years } = filterDatePresets(section.availableYears, '');
        count += Number(!!section.relativePresets) + Number(decades.length > 0) + Number(years.length > 0);
      }
      if (section.kind === 'checkbox' && section.groups?.length) {
        const groupsWithOptions = new Set(section.options.map(option => option.group));
        count += section.groups.filter(group => groupsWithOptions.has(group.id)).length;
      }
      return count + 1;
    }, 0);
  }, [open, optionsUnavailable, queryActive, sections]);
  const hasGroupActions = groupCount > 1;

  useLayoutEffect(() => {
    if (hasPopover && bodyRef.current) {
      bodyRef.current.scrollTop = groupActionsRef.current?.offsetHeight ?? 0;
    }
  }, [hasGroupActions, hasPopover, isSheet, searchQuery]);

  // Normalize long keyword and folder lists only once while searching.
  const indexes = useMemo(() => queryActive ? sections.map(sec =>
    sec.kind === 'checkbox' || sec.kind === 'radio' ? indexFilterOptions(sec.options) : null
  ) : [], [queryActive, sections]);

  const visibleSections = useMemo<
    { sec: FilterSectionConfig; filteredOptions: FilterOptionItem[] | null }[]
  >(() => {
    const matcher = createFilterMatcher(searchQuery);
    return sections.map((sec, i) => {
      if (sec.kind === 'checkbox' || sec.kind === 'radio') {
        const filteredOptions = indexes[i] ? matcher.filter(indexes[i]) : sec.options;
        return { sec, filteredOptions };
      }
      if (sec.kind === 'toggle' && queryActive) {
        const matched = matcher.test({ value: sec.id, label: `${sec.label ?? ''} ${sec.optionLabel}` });
        return { sec, filteredOptions: matched ? [{ value: sec.id, label: sec.optionLabel }] : [] };
      }
      return { sec, filteredOptions: null };
    });
  }, [indexes, queryActive, searchQuery, sections]);

  const hasAnyVisibleContent = useMemo(() => {
    if (!queryActive) return true;
    return visibleSections.some(
      ({ sec, filteredOptions }) =>
        sec.kind === 'date-range' ||
        (filteredOptions !== null && filteredOptions.length > 0)
    );
  }, [queryActive, visibleSections]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (draftError || optionsUnavailable) return;
    const res = resolveSearchEnter(sections, draft, searchQuery);
    if (res.applied) {
      commitAndClose(res.nextValue);
    }
  };

  const gear = sections.some(sec => sec.kind === 'checkbox' && sec.gear)
    ? gearSelection(draft) : null;

  function groupControls(groupId: string, defaultExpanded = true) {
    const expanded = queryActive || (sectionExpansion.overrides[groupId] ?? sectionExpansion.all
      ?? initiallyExpanded.get(groupId) ?? defaultExpanded);
    return {
      listId: `${popoverId}-options-${groupId}`,
      expanded,
      onToggle: queryActive ? undefined : () => setSectionExpansion(prev => ({
        ...prev, overrides: { ...prev.overrides, [groupId]: !expanded },
      })),
    };
  }

  function setAllGroupsExpanded(expanded: boolean) {
    setGroupActionsUsed(true);
    setSectionExpansion({ all: expanded, overrides: {} });
  }

  const renderCheckboxSection = (
    sec: CheckboxSectionConfig,
    filteredOptions: CheckboxSectionConfig['options']
  ) => {
    if (queryActive && filteredOptions.length === 0) return null;

    const state = draft[sec.id];
    const group = groupControls(sec.id);
    const { listId } = group;
    const expanded = expandedZeros[sec.id] ?? false;
    const { rows, zeroCount } = !group.expanded ? { rows: [], zeroCount: 0 } : checkboxRows(sec, filteredOptions, draft, {
      canCollapse: !sec.groups?.length && !queryActive && (
        draftOptions?.matching !== undefined || (countsReady && sectionCountsCurrent(sec, draft, value))
      ),
      expanded,
    });
    const pageSize = sec.optionPageSize ?? rows.length;
    const limit = optionLimits[sec.id] ?? pageSize;
    const shownRows = rows.filter((row, index) => index < limit || row.checked);
    const hasMore = shownRows.length < rows.length;
    const pageAction = hasMore ? 'Show more' : 'Show fewer';
    const shownValues = queryActive
      ? shownRows.map(({ option }) => option.value) : [];

    // Undoing a zero-count selection or exclusion can remove the focused row.
    const restoreListFocus = (control: HTMLElement) => {
      if (control !== document.activeElement) return;
      requestAnimationFrame(() => {
        if (!control.isConnected && document.activeElement === document.body) {
          const fallback = document.getElementById(`${listId}-toggle`)
            ?? document.getElementById(`${listId}-page`)
            ?? document.getElementById(`${listId}-disclosure`) ?? searchInputRef.current;
          fallback?.focus();
        }
      });
    };

    const renderRow = ({ option: opt, checked, covered, isExcluded }: (typeof shownRows)[number]) => (
      <div
        key={opt.value}
        className={`sfd-option-row${opt.count === 0 ? ' is-zero' : ''}`}
      >
        <label className="sfd-option">
          <input
            type="checkbox"
            disabled={covered}
            checked={checked}
            onChange={event => {
              if (checked) restoreListFocus(event.currentTarget);
              setDraft(prev => toggleCheckboxOption(sections, prev, sec.id, opt.value));
            }}
          />
          <span className="sfd-option-label" title={opt.accessibleLabel ?? opt.label}>
            {opt.accessibleLabel ? <>
              <span className="visually-hidden">{opt.accessibleLabel}</span>
              <span aria-hidden="true">{opt.label}</span>
            </> : opt.label}
          </span>
          {covered && !isExcluded && <span className="sfd-count">via brand</span>}
          {opt.count !== undefined && (
            <span className="sfd-count">{opt.count.toLocaleString()}</span>
          )}
        </label>
        {sec.gear === 'model' && (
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
        <button
          type="button"
          className="sfd-only-btn"
          aria-label={`Select only ${opt.accessibleLabel ?? opt.label}`}
          onClick={() =>
            setDraft((prev) => selectOnlyOption(sections, prev, sec.id, opt.value))
          }
        >
          (only)
        </button>
      </div>
    );

    return (
      <FilterGroup key={sec.id} label={sec.label} {...group} contentClass="sfd-option-list"
        active={isFilterSectionActive(sec, state)}
        description={group.expanded ? undefined : filterSectionSelectionSummary(sec, state)}
        headerAction={<>
          {zeroCount > 0 && (
            <button
              type="button"
              id={`${listId}-toggle`}
              className="sfd-section-action"
              aria-controls={listId}
              aria-expanded={expanded}
              onClick={() => setExpandedZeros(prev => ({ ...prev, [sec.id]: !expanded }))}
            >
              {expanded ? 'Hide' : 'Show'} {zeroCount} with 0 matches
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          )}
          {queryActive && shownValues.length > 0 && (
            <div className="sfd-bulk-actions">
              <button
                type="button"
                className="sfd-link-btn"
                onClick={() =>
                  setDraft((prev) =>
                    bulkUpdateShown(sections, prev, sec.id, shownValues, 'select')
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
                    bulkUpdateShown(sections, prev, sec.id, shownValues, 'deselect')
                  )
                }
              >
                Deselect shown
              </button>
            </div>
          )}
        </>}>
        {sec.unrestricted && !queryActive && (
          <AllOption
            {...sec.unrestricted}
            active={state?.kind === 'checkbox' && state.mode === 'all'}
            onSelect={() => setDraft(prev => ({
              ...prev, [sec.id]: checkboxValue([], false),
            }))}
          />
        )}
        {shownRows.filter(({ option }) => !option.group).map(renderRow)}
        {sec.groups?.map(({ id, label, initiallyExpanded = false }) => {
          const options = shownRows.filter(row => row.option.group === id);
          if (!options.length) return null;
          const selected = sec.options.filter(option => option.group === id &&
            state?.kind === 'checkbox' && state.selected.includes(option.value));
          const controls = groupControls(`${sec.id}-${id}`, initiallyExpanded);
          return <FilterGroup key={id} label={label} {...controls} contentClass="sfd-option-list"
            active={selected.length > 0}
            description={selected.length ? filterSelectionSummary(selected.map(option => option.label)) : undefined}>
            {controls.expanded && options.map(renderRow)}
          </FilterGroup>;
        })}
        {(hasMore || limit > pageSize) && (
          <button
            type="button"
            className="sfd-section-action"
            id={`${listId}-page`}
            aria-controls={listId}
            aria-label={`${pageAction} ${sec.label.toLowerCase()}`}
            onClick={() => setOptionLimits(prev => ({
              ...prev, [sec.id]: hasMore ? limit + pageSize : pageSize,
            }))}
          >
            {pageAction}
          </button>
        )}
      </FilterGroup>
    );
  };

  const popoverStyle: CSSProperties | undefined =
    coords && coords.placement !== 'sheet'
      ? {
          position: 'fixed',
          left: coords.left,
          width: coords.width,
          maxBlockSize: `min(${coords.maxHeight}px, var(--sfd-height-limit))`,
          ...(coords.top !== undefined ? { top: coords.top } : {}),
          ...(coords.bottom !== undefined ? { bottom: coords.bottom } : {}),
        }
      : undefined;

  const splitAt = wrapSummaryAt ? summary.indexOf(wrapSummaryAt) : -1;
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
        data-wrap-summary={splitAt >= 0 || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={`${label}: ${summary}`}
        title={isActive ? `${label}: ${summary} (default: ${defaultSummary})` : `${label}: ${summary}`}
        onClick={() => (open ? closeDiscard(false) : openPopover())}
      >
        <span className="sfd-field-label">
          <GlobalFilterIcon id={id} />
          {label}
        </span>
        <span className="sfd-trigger-label">
          {splitAt >= 0 && wrapSummaryAt ? (
            <>
              <span>{summary.slice(0, splitAt)}</span>
              {wrapSummaryAt}
              <span>{summary.slice(splitAt + wrapSummaryAt.length)}</span>
            </>
          ) : summary}
        </span>
      </button>

      {isActive && (
        <button
          type="button"
          className="sfd-reset-btn"
          aria-label={`Reset ${label.toLowerCase()} filter`}
          title={`Reset ${label.toLowerCase()} filter`}
          onClick={() => commitAndClose(createDefaultDropdownValue(sections))}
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
            <div className="sfd-search-wrap">
              <Search size={14} className="sfd-search-icon" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                className="sfd-search-input"
                value={searchQuery}
                onChange={(e) => changeSearch(e.target.value)}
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

            <div ref={bodyRef} className="sfd-body">
              {hasGroupActions && (
                <div ref={groupActionsRef} className="sfd-group-actions" data-used={groupActionsUsed || undefined}>
                  <button type="button" className="sfd-link-btn"
                    onClick={() => setAllGroupsExpanded(false)}>
                    Collapse all {groupCount.toLocaleString()} groups
                  </button>
                  <button type="button" className="sfd-link-btn"
                    onClick={() => setAllGroupsExpanded(true)}>
                    Expand all {groupCount.toLocaleString()} groups
                  </button>
                </div>
              )}
              <div className="sfd-body-options">
                {gear && !queryActive && (
                  <AllOption
                    label={gear.excluded.length ? 'All except excluded' : defaultSummary}
                    active={!gear.matchNone && !gear.brands.length && !gear.models.length}
                    onSelect={() => setDraft(clearGearInclusions)}
                  />
                )}
                {draftOptions?.warning && <div role="status" className="sfd-empty">{draftOptions.warning}</div>}
                {optionsUnavailable ? (
                  <div role="status" className="sfd-empty">
                    {derive === null
                      ? `Could not load ${label.toLowerCase()} options. Reopen the filter to try again.`
                      : `Loading ${label.toLowerCase()} options…`}
                  </div>
                ) : !hasAnyVisibleContent ? (
                  <div className="sfd-empty">No options matching “{searchQuery.trim()}”</div>
                ) : (
                  visibleSections.map(({ sec, filteredOptions }) => {
                    if (sec.kind === 'radio') {
                      const opts = filteredOptions ?? sec.options;
                      if (queryActive && opts.length === 0) return null;
                      const cur = draft[sec.id];
                      const selectedVal = cur?.kind === 'radio' ? cur.value : sec.defaultValue;
                      const group = groupControls(sec.id, !initiallyExpanded.has(sec.id)
                        ? filterSectionInitiallyExpanded(sec, draft, false) : true);
                      const pageSize = sec.optionPageSize ?? opts.length;
                      const limit = optionLimits[sec.id] ?? pageSize;
                      // Reserve a row for an off-page selection so Show fewer
                      // always shortens the list, even with one extra result.
                      const selectedIndex = opts.length > limit ? opts.findIndex(opt => opt.value === selectedVal) : -1;
                      const shown = selectedIndex >= limit
                        ? [...opts.slice(0, limit - 1), opts[selectedIndex]]
                        : opts.slice(0, limit);
                      const hasMore = shown.length < opts.length;
                      const pageAction = hasMore ? 'Show more' : 'Show fewer';

                      return (
                        <FilterGroup key={sec.id} label={sec.label} {...group} radio contentClass="sfd-option-list"
                          active={isFilterSectionActive(sec, cur)}
                          description={group.expanded ? undefined : filterSectionSelectionSummary(sec, cur)}>
                          {group.expanded && shown.map((opt) => (
                            <div
                              key={opt.value}
                              className={`sfd-option-row${opt.count === 0 ? ' is-zero' : ''}`}
                            >
                              <label className="sfd-option">
                                <input
                                  type="radio"
                                  name={`${popoverId}-${sec.id}`}
                                  value={opt.value}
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
                              {sec.showOnlyAction !== false && (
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
                          {group.expanded && opts.length > pageSize && (
                            <button
                              type="button"
                              className="sfd-section-action"
                              aria-label={`${pageAction} ${sec.label.toLowerCase()}`}
                              onClick={() => setOptionLimits(prev => ({
                                ...prev, [sec.id]: hasMore ? limit + pageSize : pageSize,
                              }))}
                            >
                              {pageAction}
                            </button>
                          )}
                        </FilterGroup>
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
                      const option = (
                        <div className="sfd-option-row">
                          <label className="sfd-option">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const checked = e.currentTarget.checked;
                                setDraft(prev => setToggleValue(prev, sec.id, checked));
                              }}
                            />
                            <span className="sfd-option-label sfd-toggle-label">{sec.optionLabel}</span>
                            {sec.count !== undefined && (
                              <span className="sfd-count">{sec.count.toLocaleString()}</span>
                            )}
                          </label>
                        </div>
                      );
                      return sec.label ? (
                        <FilterGroup key={sec.id} label={sec.label} {...groupControls(sec.id)} contentClass="sfd-option-list"
                          active={isFilterSectionActive(sec, cur)}
                          description={filterSectionSelectionSummary(sec, cur)}>
                          {option}
                        </FilterGroup>
                      ) : (
                        <div key={sec.id} className="sfd-section sfd-toggle">
                          <div className="sfd-option-list">
                            {option}
                          </div>
                        </div>
                      );
                    }

                    if (sec.kind === 'date-range') {
                      const cur = draft[sec.id];
                      const range = cur?.kind === 'date-range' ? cur : undefined;
                      const { decades, years } = filterDatePresets(sec.availableYears, searchQuery);
                      const relative = matchingRelativePresets(sec, searchQuery);
                      const selected = selectedPresetYears(range);
                      const isSelected = (preset: readonly number[]) => preset.every(year => selected.has(year));
                      const decadeYears = (decade: number) => Array.from({ length: 10 }, (_, i) => decade + i)
                        .filter(isDateFilterYear);
                      const selectedDecades = decades.filter(d => isSelected(decadeYears(d)));
                      const selectedYears = years.filter(y => selected.has(y));
                      const dateGroup = groupControls(sec.id);
                      const relativeGroup = groupControls(`${sec.id}-quick-ranges`, isFilterGroupInitiallyExpanded(relative.length));
                      const decadeGroup = groupControls(`${sec.id}-decades`, isFilterGroupInitiallyExpanded(decades.length));
                      const yearGroup = groupControls(`${sec.id}-years`, isFilterGroupInitiallyExpanded(years.length));
                      const presetSummary = (choices: string[]) => choices.length ? filterSelectionSummary(choices) : undefined;
                      const choosePreset = (event: React.MouseEvent, years: number[]) => {
                        // Repeated Shift-clicks grow or shrink the same interval.
                        const start = presetAnchor.current;
                        const anchor = event.shiftKey && start && isSelected(start) ? start : undefined;
                        if (!anchor) presetAnchor.current = years;
                        const touch = 'pointerType' in event.nativeEvent
                          ? event.nativeEvent.pointerType === 'touch'
                          : window.matchMedia('(pointer: coarse)').matches;
                        const multi = event.metaKey || event.ctrlKey || touch;
                        setDraft(prev => toggleDatePreset(prev, sec.id, years, multi, anchor));
                      };
                      const presetButton = (label: string, preset: number[]) => {
                        const active = isSelected(preset);
                        return (
                          <button
                            key={label}
                            type="button"
                            className={`sfd-year-pill${active ? ' is-active' : ''}`}
                            aria-pressed={active}
                            title="Cmd/Ctrl-click to toggle. Shift-click to select a range."
                            onClick={e => choosePreset(e, preset)}
                          >
                            {label}
                          </button>
                        );
                      };
                      return (
                        <Fragment key={sec.id}>
                          <FilterGroup label={sec.label} {...dateGroup} retainContent
                            active={!!range && (range.from !== null || range.to !== null)}
                            description={dateGroup.expanded ? undefined : dateRangeLabel(range)}>
                            <DateRangeFields
                              section={sec}
                              range={range}
                              onChange={dates => {
                                presetAnchor.current = undefined;
                                setDraft(prev => ({ ...prev, [sec.id]: dates }));
                              }}
                            />
                          </FilterGroup>
                          {relative.length > 0 && (
                            <FilterGroup label="Quick ranges" {...relativeGroup} contentClass="sfd-year-presets"
                              active={!!range?.datePreset && relative.includes(range.datePreset)}
                              description={range?.datePreset ? DATE_PRESET_LABELS[range.datePreset] : undefined}>
                              {relative.map(datePreset => (
                                <button key={datePreset} type="button"
                                  className={`sfd-year-pill${range?.datePreset === datePreset ? ' is-active' : ''}`}
                                  aria-pressed={range?.datePreset === datePreset}
                                  onClick={() => {
                                    presetAnchor.current = undefined;
                                    setDraft(prev => ({
                                      ...prev, [sec.id]: { kind: 'date-range', from: null, to: null, datePreset },
                                    }));
                                  }}>
                                  {DATE_PRESET_LABELS[datePreset]}
                                </button>
                              ))}
                            </FilterGroup>
                          )}
                          {decades.length > 0 && (
                            <FilterGroup label="Decades" {...decadeGroup} contentClass="sfd-year-presets"
                              active={selectedDecades.length > 0}
                              description={decadeGroup.expanded ? undefined
                                : presetSummary(selectedDecades.map(d => `${d}s`))}>
                              {decadeGroup.expanded && decades.map(d => presetButton(`${d}s`, decadeYears(d)))}
                            </FilterGroup>
                          )}
                          {years.length > 0 && (
                            <FilterGroup label="Years" {...yearGroup} contentClass="sfd-year-presets"
                              active={selectedYears.length > 0}
                              description={yearGroup.expanded ? undefined : presetSummary(selectedYears.map(String))}>
                              {yearGroup.expanded && years.map(y => presetButton(String(y), [y]))}
                            </FilterGroup>
                          )}
                        </Fragment>
                      );
                    }

                    return null;
                  })
                )}
              </div>
            </div>

            <div className="sfd-footer">
              <span className="sfd-footer-meta" aria-live="polite">
                {draftError ?? (matching === 0 && relativeDraft
                  ? 'No matching captures' : matching !== undefined ? `${matching.toLocaleString()} matching` : '\u00A0')}
              </span>
              <div className="sfd-footer-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label="Clear filter"
                  title="Clear filter"
                  disabled={optionsUnavailable || (!isDraftActive && !draftError)}
                  onClick={() => {
                    presetAnchor.current = undefined;
                    setDraft(createDefaultDropdownValue(sections));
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
                  disabled={optionsUnavailable || Boolean(draftError)}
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

  return <div className="sfd-field">{boxElement}</div>;
}
