import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useDropdownSheet } from '../lib/useDropdownSheet';
import {
  filterSelectGroups,
  moveHighlightIndex,
  resolveSelectEnterValue,
  type SelectOptionGroup,
} from '../lib/selectDropdownState';

export interface SearchableSelectDropdownProps<T extends string = string> {
  id: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  groups: SelectOptionGroup<T>[];
  value: T;
  placeholder?: string;
  iconTrigger?: { icon: ReactNode; title: string };
  onChange: (next: T) => void;
  searchable?: boolean;
  searchPlaceholder?: string;
  popoverWidth?: number;
  className?: string;
  popoverClassName?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}

interface PopoverCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: 'bottom' | 'top' | 'sheet';
}

export function SearchableSelectDropdown<T extends string = string>({
  id,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  groups,
  value,
  placeholder,
  iconTrigger,
  onChange,
  searchable = true,
  searchPlaceholder = 'Filter options...',
  popoverWidth = 340,
  className = '',
  popoverClassName = '',
  autoFocus,
  disabled,
}: SearchableSelectDropdownProps<T>) {
  const reactId = useId();
  const popoverId = `ssd-popover-${id}-${reactId}`;
  const listboxId = `ssd-listbox-${id}-${reactId}`;

  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const boxRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const backdropPointerDownRef = useRef(false);

  const selectedLabel = useMemo(() => {
    for (const group of groups) {
      const found = group.options.find((opt) => opt.value === value);
      if (found) return found.label;
    }
    return placeholder ?? value;
  }, [groups, value, placeholder]);

  const { groups: visibleGroups, flatOptions } = useMemo(
    () => filterSelectGroups(groups, searchQuery),
    [groups, searchQuery]
  );

  const valueToFlatIndex = useMemo(() => {
    const map = new Map<T, number>();
    flatOptions.forEach((opt, idx) => {
      map.set(opt.value, idx);
    });
    return map;
  }, [flatOptions]);

  const restoreTriggerFocus = useCallback(() => {
    requestAnimationFrame(() => {
      triggerRef.current?.focus();
    });
  }, []);

  const closePopover = useCallback(
    (refocusTrigger: boolean) => {
      backdropPointerDownRef.current = false;
      setOpen(false);
      setSearchQuery('');
      setHighlightedIndex(-1);
      if (refocusTrigger) {
        restoreTriggerFocus();
      }
    },
    [restoreTriggerFocus]
  );

  const resetSearch = useCallback(() => {
    const { flatOptions: initialFlat } = filterSelectGroups(groups, '');
    const selectedIdx = initialFlat.findIndex((opt) => opt.value === value);
    setSearchQuery('');
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : initialFlat.length > 0 ? 0 : -1);
  }, [groups, value]);

  const clearSearch = useCallback(() => {
    resetSearch();
    searchInputRef.current?.focus({ preventScroll: true });
  }, [resetSearch]);

  const handleEscape = useCallback((e: KeyboardEvent | ReactKeyboardEvent) => {
    const native = 'nativeEvent' in e ? e.nativeEvent : e;
    if (e.key !== 'Escape' || e.defaultPrevented || native.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (searchInputRef.current?.value) clearSearch();
    else closePopover(true);
  }, [clearSearch, closePopover]);

  const openPopover = () => {
    resetSearch();
    setOpen(true);
  };

  useEffect(() => {
    if (disabled && open) closePopover(false);
  }, [disabled, open, closePopover]);

  const commitValue = useCallback(
    (nextValue: T) => {
      onChange(nextValue);
      closePopover(true);
    },
    [closePopover, onChange]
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
    const width = Math.min(Math.max(rect.width, popoverWidth), Math.max(220, vw - margin * 2));

    let left = rect.left;
    if (left + width > vw - margin) {
      left = vw - margin - width;
    }
    if (left < margin) {
      left = margin;
    }

    const spaceBelow = vh - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    const flipAbove = spaceBelow < 260 && spaceAbove > spaceBelow;

    if (flipAbove) {
      setCoords({
        bottom: vh - rect.top + gap,
        left,
        width,
        maxHeight: Math.max(180, Math.min(440, spaceAbove)),
        placement: 'top',
      });
    } else {
      setCoords({
        top: rect.bottom + gap,
        left,
        width,
        maxHeight: Math.max(180, Math.min(440, spaceBelow)),
        placement: 'bottom',
      });
    }
  }, [popoverWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onResizeOrScroll = () => updatePosition();
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [open, updatePosition]);

  const isSheet = open && !disabled && coords?.placement === 'sheet';
  const isPositioned = coords !== null;
  useDropdownSheet(isSheet, backdropRef);

  useLayoutEffect(() => {
    const listbox = listboxRef.current;
    if (!open || !isPositioned || !listbox) return;
    listbox.scrollTop = 0;
    const selected = optionRefs.current.get(value);
    if (!searchQuery && selected && !selected.disabled) selected.scrollIntoView({ block: 'nearest' });
  }, [isPositioned, open, searchQuery, value]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = requestAnimationFrame(() => {
      const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
      if (!searchable) {
        listboxRef.current?.focus({ preventScroll: true });
      } else if (isSheet && isCoarsePointer) {
        popoverRef.current?.focus();
      } else if (searchInputRef.current) {
        searchInputRef.current.focus();
      } else {
        popoverRef.current?.focus();
      }
    });

    return () => cancelAnimationFrame(focusTimer);
  }, [isSheet, open, searchable]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (isSheet) return;
      const target = e.target as Node;
      if (boxRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      closePopover(isSheet);
    };

    const onNavigate = () => closePopover(isSheet);
    window.addEventListener('popstate', onNavigate);
    window.addEventListener('hashchange', onNavigate);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('popstate', onNavigate);
      window.removeEventListener('hashchange', onNavigate);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [handleEscape, closePopover, isSheet, open]);

  const scrollOptionIntoView = (index: number) => {
    const opt = flatOptions[index];
    if (!opt) return;
    optionRefs.current.get(opt.value)?.scrollIntoView({ block: 'nearest' });
  };

  const handleSearchChange = (nextQuery: string) => {
    if (!nextQuery) {
      resetSearch();
      return;
    }
    setSearchQuery(nextQuery);
    const { flatOptions: nextFlat } = filterSelectGroups(groups, nextQuery);
    setHighlightedIndex(nextFlat.length > 0 ? 0 : -1);
  };

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (open) handleEscape(e);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        openPopover();
      }
    }
  };

  const handlePopoverKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      handleEscape(e);
      return;
    }
    if (e.key === 'Tab') {
      // Resume native tab order at the trigger, outside the portalled picker.
      flushSync(() => closePopover(false));
      triggerRef.current?.focus({ preventScroll: true });
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = moveHighlightIndex(highlightedIndex, 1, flatOptions.length);
      setHighlightedIndex(nextIdx);
      scrollOptionIntoView(nextIdx);
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const nextIdx = moveHighlightIndex(highlightedIndex, -1, flatOptions.length);
      setHighlightedIndex(nextIdx);
      scrollOptionIntoView(nextIdx);
      return;
    }

    if (e.key === 'Home' && !searchable) {
      e.preventDefault();
      if (flatOptions.length > 0) {
        setHighlightedIndex(0);
        scrollOptionIntoView(0);
      }
      return;
    }

    if (e.key === 'End' && !searchable) {
      e.preventDefault();
      if (flatOptions.length > 0) {
        const last = flatOptions.length - 1;
        setHighlightedIndex(last);
        scrollOptionIntoView(last);
      }
      return;
    }

    if (e.key === 'Enter') {
      if (e.target instanceof HTMLElement && e.target.closest('.sfd-search-clear')) {
        return;
      }
      e.preventDefault();
      const chosen = resolveSelectEnterValue(flatOptions, highlightedIndex);
      if (chosen !== null) {
        commitValue(chosen);
      }
    }
  };

  const activeOption =
    highlightedIndex >= 0 && highlightedIndex < flatOptions.length
      ? flatOptions[highlightedIndex]
      : undefined;
  const activeOptionDomId = activeOption ? `${popoverId}-opt-${activeOption.value}` : undefined;

  return (
    <div
      ref={boxRef}
      className={`sfd-box ssd-box${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="sfd-trigger ssd-trigger"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-haspopup="listbox"
        aria-expanded={open && !disabled}
        aria-controls={open && !disabled ? popoverId : undefined}
        title={iconTrigger?.title}
        autoFocus={autoFocus}
        disabled={disabled}
        onClick={() => (open ? closePopover(false) : openPopover())}
        onKeyDown={handleTriggerKeyDown}
      >
        {iconTrigger ? iconTrigger.icon : (
          <>
            <span className="sfd-trigger-label">{selectedLabel}</span>
            <span className="sfd-chevron ssd-chevron" aria-hidden="true">
              <ChevronDown size={14} />
            </span>
          </>
        )}
      </button>

      {open &&
        !disabled &&
        coords &&
        createPortal(
          (() => {
            const isSheetMode = coords.placement === 'sheet';
            const popoverStyle: CSSProperties = isSheetMode
              ? {}
              : {
                  position: 'fixed',
                  top: coords.top,
                  bottom: coords.bottom,
                  left: coords.left,
                  width: coords.width,
                  maxHeight: coords.maxHeight,
                };

            const popoverNode = (
              <div
                ref={popoverRef}
                id={popoverId}
                className={`sfd-popover ssd-popover${isSheetMode ? ' sfd-placement-sheet' : ''} ${popoverClassName}`}
                style={popoverStyle}
                tabIndex={-1}
                onKeyDown={handlePopoverKeyDown}
              >
                {searchable && (
                  <div className="sfd-search-wrap">
                    <Search size={13} className="sfd-search-icon" aria-hidden="true" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      className="sfd-search-input"
                      role="combobox"
                      aria-expanded={open}
                      aria-controls={listboxId}
                      aria-activedescendant={activeOptionDomId}
                      aria-autocomplete="list"
                      placeholder={searchPlaceholder}
                      value={searchQuery}
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      onChange={(e) => handleSearchChange(e.target.value)}
                    />
                    {searchQuery.length > 0 && (
                      <button
                        type="button"
                        className="sfd-search-clear"
                        aria-label="Clear search"
                        onClick={clearSearch}
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}

                <div
                  ref={listboxRef}
                  id={listboxId}
                  className="sfd-body"
                  role="listbox"
                  aria-label={ariaLabel}
                  aria-labelledby={ariaLabelledBy}
                  aria-activedescendant={searchable ? undefined : activeOptionDomId}
                  tabIndex={searchable ? undefined : -1}
                >
                  {visibleGroups.length === 0 ? (
                    <div className="sfd-empty">No matching options</div>
                  ) : (
                    visibleGroups.map((group) => {
                      const groupHeadingId = `${popoverId}-grp-${group.id}`;
                      return (
                        <div
                          key={group.id}
                          className="sfd-section"
                          role="group"
                          aria-labelledby={group.label ? groupHeadingId : undefined}
                        >
                          {group.label && (
                            <div className="sfd-section-header">
                              <span id={groupHeadingId} className="sfd-section-title">
                                {group.label}
                              </span>
                            </div>
                          )}
                          <div className="sfd-option-list">
                            {group.options.map((opt) => {
                              const isSelected = opt.value === value;
                              const flatIdx = valueToFlatIndex.get(opt.value) ?? -1;
                              const isHighlighted = !opt.disabled && flatIdx === highlightedIndex;
                              const optionDomId = `${popoverId}-opt-${opt.value}`;

                              return (
                                <button
                                  key={opt.value}
                                  ref={(el) => {
                                    if (el) {
                                      optionRefs.current.set(opt.value, el);
                                    } else {
                                      optionRefs.current.delete(opt.value);
                                    }
                                  }}
                                  id={optionDomId}
                                  type="button"
                                  role="option"
                                  tabIndex={-1}
                                  disabled={opt.disabled}
                                  aria-selected={isSelected}
                                  className={`ssd-option-btn${isSelected ? ' is-selected' : ''}${isHighlighted ? ' is-highlighted' : ''}`}
                                  onMouseEnter={() => {
                                    if (!opt.disabled && flatIdx >= 0) {
                                      setHighlightedIndex(flatIdx);
                                    }
                                  }}
                                  onClick={() => {
                                    if (!opt.disabled) {
                                      commitValue(opt.value);
                                    }
                                  }}
                                >
                                  <span className="ssd-option-text">
                                    <span className="sfd-option-label">{opt.label}</span>
                                    {opt.description && (
                                      <span className="ssd-option-desc">{opt.description}</span>
                                    )}
                                  </span>
                                  {isSelected && (
                                    <Check size={14} className="ssd-check" aria-hidden="true" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );

            return isSheetMode ? (
              <div
                ref={backdropRef}
                className={`sfd-sheet-backdrop ${popoverClassName}`}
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
                    closePopover(true);
                  }
                }}
              >
                {popoverNode}
              </div>
            ) : (
              popoverNode
            );
          })(),
          boxRef.current?.closest('dialog, .card.is-fullscreen') ?? document.body
        )}
    </div>
  );
}
