import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Check, ChevronRight, Search, TriangleAlert, X } from 'lucide-react';
import type { GlobalFilters } from '../types/photo';
import type { FilterOptions } from '../lib/duckdbEngine';
import {
  createDefaultDropdownValue, isDropdownValueActive, toggleModelExclusion, type FilterDropdownValue,
} from '../lib/filterDropdownState';
import { FilterSelectionModal } from './FilterSelectionModal';
import { GlobalFilterIcon } from './GlobalFilterIcon';
import type { FilterPicker } from './filterPicker';
import { createFieldIndexer, planSearchSelection, searchGroups, searchRows } from './filterSearchFields';
import type { FilterCountsStatus } from './useFilterPickers';
import { useFilterSearch, useMatchingCount } from './useFilterSearch';
import './FilterSearchDialog.css';

interface Props {
  filters: GlobalFilters;
  options: FilterOptions;
  countsStatus: FilterCountsStatus;
  pickers: FilterPicker[];
  onApply: (filters: GlobalFilters) => void;
  onClose: () => void;
  applyShortcut: string;
  slash?: { enabled: boolean; change: (enabled: boolean) => void };
}

export function FilterSearchDialog({ filters, options, countsStatus, pickers, onApply, onClose, slash, applyShortcut }: Props) {
  const [drafts, setDrafts] = useState<Record<string, FilterDropdownValue>>({});
  const pending = useMemo(() => pickers.reduce((next, picker) =>
    drafts[picker.id] ? picker.apply(drafts[picker.id], next) : next, filters), [drafts, filters, pickers]);
  const { choices, loading, failed } = useFilterSearch(filters, pending, options, countsStatus, drafts);
  const count = useMatchingCount(filters, pending,
    countsStatus === 'ready' ? options.mediaCounts[filters.media] : undefined);

  return (
    <SearchChoices pickers={choices} loading={loading} failed={failed} slash={slash} applyShortcut={applyShortcut}
      pending={pending} count={pending === filters && countsStatus === 'failed' ? null : count}
      onClose={onClose} onApply={() => { if (pending !== filters) onApply(pending); }}
      change={updates => setDrafts(current => ({ ...current, ...updates }))} />
  );
}

interface ChoicesProps {
  slash: Props['slash'];
  applyShortcut: string;
  pickers: FilterPicker[];
  loading: boolean;
  failed: string[];
  change: (updates: Record<string, FilterDropdownValue>) => void;
  pending: GlobalFilters;
  count: number | null | undefined;
  onApply: () => void;
  onClose: () => void;
}

// Keep text input local. Only changing a selection should update the draft
// or schedule a matching count.
function SearchChoices({ pickers, loading, failed, change, onApply, onClose, pending, count, slash, applyShortcut }: ChoicesProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const applyAfterCount = useRef<GlobalFilters | null>(null);
  const hintsId = useId();
  // The modal opens in the child dialog's effect. Focus only once it is visible.
  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  const [text, setText] = useState('');
  const [scope, setScope] = useState('');
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [index] = useState(createFieldIndexer);
  const query = text.trim();
  const scoped = pickers.find(picker => picker.id === scope);
  const browse = !query && !scoped;
  const active = pickers.filter(picker => isDropdownValueActive(picker.sections, picker.value));
  const fields = useMemo(() => browse ? [] : (scoped ? [scoped] : pickers).flatMap(picker =>
    picker.sections.map(section => index(picker, section))), [browse, index, pickers, scoped]);
  const matches = searchGroups(fields, query, !!scoped, limits);
  const matchCount = matches.reduce((n, group) => n + group.total, 0);
  const shownCount = matches.reduce((n, group) => n + group.options.length, 0);
  const selection = planSearchSelection(query ? matches : []);
  const hasSearchMatches = !!query && matches.length > 0;
  const showNavigationHint = browse || matches.length > 0;
  const noMatches = count === 0;

  function search(value: string, group = scope) {
    applyAfterCount.current = null;
    setText(value);
    setScope(group);
    setLimits({});
    if (list.current) list.current.scrollTop = 0;
    input.current?.focus({ preventScroll: true });
  }

  const apply = useCallback(() => {
    applyAfterCount.current = null;
    if (!dialog.current?.open) return;
    dialog.current.close();
    onApply();
  }, [onApply]);

  // Enter and the Apply shortcut can arrive before the debounced preview.
  // Only the same, still-open draft can complete that shortcut.
  useEffect(() => {
    if (!applyAfterCount.current) return;
    if (applyAfterCount.current !== pending || count === 0) applyAfterCount.current = null;
    else if (count !== undefined) apply();
  }, [pending, count, apply]);

  function navigate(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.altKey || event.defaultPrevented) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (event.repeat || noMatches) return;
      if (count === undefined) applyAfterCount.current = pending;
      else apply();
      return;
    }
    applyAfterCount.current = null;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (event.repeat) return;
      if (text) search('');
      else if (scoped) search('', '');
      else dialog.current?.close();
      return;
    }
    if (event.key === 'Enter' && event.target === input.current && query) {
      event.preventDefault();
      if (event.repeat || !matches.length) return;
      if (selection.needsChoice) {
        list.current?.querySelector<HTMLButtonElement>('[data-choice]')?.focus();
      } else {
        // Use exactly the rows shown, including any pages opened with Show more.
        const updates = selection.select();
        if (Object.keys(updates).length) change(updates);
        input.current?.select();
      }
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    // Move one row at a time. Tab still reaches a model's Exclude action.
    const buttons = Array.from(list.current!.querySelectorAll<HTMLButtonElement>('button:not(.sfd-link-btn)'));
    const target = event.target as HTMLButtonElement;
    const i = buttons.indexOf(target.closest('.filter-search-row')?.querySelector('[data-choice]') ?? target);
    if (i < 0 && event.target !== input.current) return;
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? i + 1 : i === -1 ? buttons.length - 1 : i - 1;
    (buttons[next] ?? input.current)?.focus();
  }

  const body = (
    <div className="filter-search-body">
      <div className="filter-search-input">
        <Search size={17} aria-hidden="true" />
        <input type="search" ref={input} aria-label={scoped ? 'Search ' + scoped.label : 'Search all filters'}
          aria-describedby={[
            showNavigationHint && `${hintsId}-move`,
            hasSearchMatches && `${hintsId}-search`,
            `${hintsId}-escape`,
            noMatches ? `${hintsId}-zero` : `${hintsId}-apply`,
          ].filter(Boolean).join(' ')}
          autoComplete="off"
          placeholder={scoped ? scoped.searchPlaceholder : 'Search all filters…'}
          value={text} onChange={e => search(e.target.value)} />
        {text && <button type="button" className="btn btn-ghost" aria-label="Clear search" onClick={() => search('')}>
          <X size={15} aria-hidden="true" />
        </button>}
      </div>
      {!!active.length && <div className="filter-search-active" role="group" aria-label="Current choices">
        {active.map(picker => <button key={picker.id} type="button" title={picker.label + ' · ' + picker.summary}
          aria-label={'Clear ' + picker.label + ' filter · ' + picker.summary} onClick={() => {
            change({ [picker.id]: createDefaultDropdownValue(picker.sections) });
            input.current?.focus();
          }}>
          <GlobalFilterIcon id={picker.id} /><span>{picker.summary}</span><X size={12} aria-hidden="true" />
        </button>)}
      </div>}
      {scoped && <button type="button" className="btn btn-ghost btn-sm filter-search-back"
        onClick={() => search('', '')}><ArrowLeft size={14} aria-hidden="true" />All filters / {scoped.label}</button>}
      <div ref={list} className="filter-search-list">
        {!browse && !loading && matchCount > 0 && <span className="visually-hidden" role="status">
          {matchCount.toLocaleString()} filter {matchCount === 1 ? 'option' : 'options'}
        </span>}
        {browse && <>
          <p className="filter-search-caption">Browse filters
            {slash && <label>
              <input type="checkbox" checked={slash.enabled} onChange={event => slash.change(event.target.checked)} />
              Use / shortcut
            </label>}
          </p>
          <div className="filter-search-browse">
            {pickers.map(({ id, label, summary }) => <button key={id} type="button" aria-label={label}
              onClick={() => search('', id)}>
              <GlobalFilterIcon id={id} />
              <span>{label}<small>{summary}</small></span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>)}
          </div>
        </>}
        {matches.map(({ field, options, key, total }) => {
          const { picker, label, section } = field;
          const title = picker.label === label ? label : picker.label + ' · ' + label;
          return <div className="filter-search-group" key={key} role="group" aria-label={title}>
            <h2><GlobalFilterIcon id={picker.id} />{title}
              <span>{options.length < total ? `${options.length.toLocaleString()} of ${total.toLocaleString()} shown`
                : total === 1 ? '1 option' : total.toLocaleString() + ' options'}</span>
            </h2>
            {searchRows(field, options).map(({ option, checked, excluded, toggle }) =>
              <div key={option.value} className="filter-search-row">
                <button type="button" data-choice="" aria-pressed={checked && !excluded}
                  aria-label={excluded ? option.label + ' (excluded)' : option.accessibleLabel ?? option.label}
                  onClick={() => change({ [picker.id]: toggle() })}>
                  <span className="filter-search-mark" data-radio={section.kind === 'radio'}>
                    {checked && !excluded && <Check size={12} strokeWidth={3} aria-hidden="true" />}
                  </span>
                  {option.accessibleLabel ?? option.label}
                </button>
                {section.kind === 'checkbox' && section.gear === 'model' &&
                  <button className="sfd-link-btn" type="button"
                    aria-label={(excluded ? 'Undo exclusion of ' : 'Exclude ') + option.label}
                    onClick={() => change({ [picker.id]: toggleModelExclusion(picker.value, option.value) })}>
                    {excluded ? 'Excluded ×' : 'Exclude'}
                  </button>}
              </div>)}
            {options.length < total && <button type="button" className="btn btn-ghost btn-sm"
              onClick={event => {
                const group = event.currentTarget.parentElement!;
                setLimits(previous => ({ ...previous, [key]: options.length + 20 }));
                requestAnimationFrame(() => group.querySelectorAll<HTMLButtonElement>('[data-choice]')[options.length]?.focus());
              }}>
              Show more ({(total - options.length).toLocaleString()})
            </button>}
          </div>;
        })}
        {!!failed.length && <p role="alert">Couldn’t load {failed.join(', ')}. Reopen search to retry.</p>}
        {loading ? <p role="status">Loading filter options…</p> : !browse && !matches.length &&
          <p role="status">No matching filters. Try another name or value.</p>}
      </div>
    </div>
  );

  return (
    <FilterSelectionModal dialog={dialog} title="Search filters" className="filter-search"
      onClose={onClose} onKeyDown={navigate}>
      {body}
      <div className="filter-search-footer">
        <div className="filter-search-shortcuts" role="group" aria-label="Keyboard shortcuts">
          {showNavigationHint && <div>
            <span id={`${hintsId}-move`}>
              <kbd><span aria-hidden="true">↑↓</span><span className="visually-hidden">Up or Down Arrow</span></kbd> Navigate
            </span>
            <span className="filter-search-enter">
              <span><kbd>Enter</kbd> or <kbd>Space</kbd> {browse ? 'Open group' : 'Toggle result'}</span>
              {hasSearchMatches && <span id={`${hintsId}-search`}>
                <kbd>Enter</kbd> {selection.needsChoice ? 'Go to choices'
                  : selection.hasConflicts ? 'Check compatible results'
                  : shownCount < matchCount ? `Check ${shownCount.toLocaleString()} of ${matchCount.toLocaleString()}`
                  : 'Check all shown'}
              </span>}
            </span>
          </div>}
          <div>
            <span id={`${hintsId}-escape`}><kbd>Esc</kbd> {text ? 'Clear search' : scoped ? 'Back to groups' : 'Close'}</span>
            {!noMatches && <span id={`${hintsId}-apply`}>
              <kbd>
                <span aria-hidden="true">{applyShortcut}</span>
                <span className="visually-hidden">{applyShortcut === '⌘ Enter' ? 'Command Enter' : 'Control Enter'}</span>
              </kbd> Apply
            </span>}
          </div>
        </div>
        <div className="filter-search-footer-actions">
          {noMatches ? <span role="alert" id={`${hintsId}-zero`} className="filter-search-zero">
            <TriangleAlert size={15} aria-hidden="true" />
            <strong>0 matching</strong>
            {!!active.length && <span>Try removing a filter.</span>}
          </span> : <span role="status">{count === null ? 'Count unavailable'
            : count === undefined ? 'Counting…' : count.toLocaleString() + ' matching'}</span>}
          <button className="btn btn-ghost" type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="btn btn-primary" type="button" onClick={apply}
            aria-describedby={noMatches ? `${hintsId}-zero` : undefined}
            aria-keyshortcuts={noMatches ? undefined : 'Control+Enter Meta+Enter'}>Apply</button>
        </div>
      </div>
    </FilterSelectionModal>
  );
}
