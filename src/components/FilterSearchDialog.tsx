import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Check, ChevronRight, Search, X } from 'lucide-react';
import type { GlobalFilters } from '../types/photo';
import type { FilterOptions } from '../lib/duckdbEngine';
import {
  createDefaultDropdownValue, isDropdownValueActive, toggleModelExclusion, type FilterDropdownValue,
} from '../lib/filterDropdownState';
import { FilterSelectionModal } from './FilterSelectionModal';
import { GlobalFilterIcon } from './GlobalFilterIcon';
import type { FilterPicker } from './filterPicker';
import { createFieldIndexer, findOptions, searchRows } from './filterSearchFields';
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
  slash?: { enabled: boolean; change: (enabled: boolean) => void };
}

export function FilterSearchDialog({ filters, options, countsStatus, pickers, onApply, onClose, slash }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  // The modal opens in the child dialog's effect. Focus only once it is visible.
  useEffect(() => { dialog.current?.querySelector('input')?.focus({ preventScroll: true }); }, []);
  const [drafts, setDrafts] = useState<Record<string, FilterDropdownValue>>({});
  const pending = useMemo(() => pickers.reduce((next, picker) =>
    drafts[picker.id] ? picker.apply(drafts[picker.id], next) : next, filters), [drafts, filters, pickers]);
  const { choices, loading, failed } = useFilterSearch(filters, pending, options, countsStatus, drafts);
  const count = useMatchingCount(filters, pending,
    countsStatus === 'ready' ? options.mediaCounts[filters.media] : undefined);

  function apply() {
    dialog.current?.close();
    if (pending !== filters) onApply(pending);
  }

  return (
    <FilterSelectionModal dialog={dialog} title="Search filters" className="filter-search" onClose={onClose}>
      <SearchChoices pickers={choices} loading={loading} failed={failed} apply={apply} slash={slash}
        change={(id, value) => setDrafts(current => ({ ...current, [id]: value }))} />
      <div className="filter-search-footer">
        <span role="status">{count === null || (pending === filters && countsStatus === 'failed')
          ? 'Count unavailable' : count === undefined ? 'Counting…' : count.toLocaleString() + ' matching'}</span>
        <button className="btn btn-ghost" type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="btn btn-primary" type="button" onClick={apply}
          aria-keyshortcuts="Control+Enter Meta+Enter">Apply</button>
      </div>
    </FilterSelectionModal>
  );
}

interface ChoicesProps {
  slash: Props['slash'];
  pickers: FilterPicker[];
  loading: boolean;
  failed: string[];
  change: (id: string, value: FilterDropdownValue) => void;
  apply: () => void;
}

// Keep text input local. Only changing a selection should update the draft
// or schedule a matching count.
function SearchChoices({ pickers, loading, failed, change, apply, slash }: ChoicesProps) {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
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
  const matches = fields.flatMap(field => {
    const key = field.picker.id + '/' + field.section.id;
    const result = findOptions(field, query, limits[key] ?? (scoped ? 12 : 6));
    return result.total ? [{ ...result, field, key }] : [];
  }).sort((a, b) => a.rank - b.rank);
  const matchCount = matches.reduce((n, group) => n + group.total, 0);

  function search(value: string, group = scope) {
    setText(value);
    setScope(group);
    setLimits({});
    if (list.current) list.current.scrollTop = 0;
    input.current?.focus({ preventScroll: true });
  }

  function navigate(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.altKey || event.defaultPrevented) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      apply();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      input.current?.closest('dialog')?.close();
      return;
    }
    if (event.key === 'Enter' && event.target === input.current && query) {
      event.preventDefault();
      const first = list.current?.querySelector<HTMLButtonElement>('[data-choice]');
      // A shared brand, year or place may name several different filters.
      if (matches.length === 1 && matches[0].total === 1 && !loading) {
        first?.click();
        input.current?.select();
      } else first?.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = Array.from(list.current!.querySelectorAll('button'));
    const i = buttons.indexOf(event.target as HTMLButtonElement);
    if (i < 0 && event.target !== input.current) return;
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? i + 1 : i === -1 ? buttons.length - 1 : i - 1;
    (buttons[next] ?? input.current)?.focus();
  }

  return (
    <div className="filter-search-body" onKeyDown={navigate}>
      <div className="filter-search-input">
        <Search size={17} aria-hidden="true" />
        <input type="search" ref={input} aria-label={scoped ? 'Search ' + scoped.label : 'Search all filters'}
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
            change(picker.id, createDefaultDropdownValue(picker.sections));
            input.current?.focus();
          }}>
          <GlobalFilterIcon id={picker.id} /><span>{picker.summary}</span><X size={12} aria-hidden="true" />
        </button>)}
      </div>}
      {scoped && <button type="button" className="btn btn-ghost btn-sm filter-search-back"
        onClick={() => search(text, '')}><ArrowLeft size={14} aria-hidden="true" />All filters / {scoped.label}</button>}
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
              <span>{total.toLocaleString()} {total === 1 ? 'option' : 'options'}</span>
            </h2>
            {searchRows(field, options).map(({ option, checked, excluded, toggle }) =>
              <div key={option.value} className="filter-search-row">
                <button type="button" data-choice="" aria-pressed={checked && !excluded}
                  aria-label={excluded ? option.label + ' (excluded)' : option.accessibleLabel ?? option.label}
                  onClick={() => change(picker.id, toggle())}>
                  <span className="filter-search-mark" data-radio={section.kind === 'radio'}>
                    {checked && !excluded && <Check size={12} strokeWidth={3} aria-hidden="true" />}
                  </span>
                  {option.accessibleLabel ?? option.label}
                </button>
                {section.kind === 'checkbox' && section.gear === 'model' &&
                  <button className="sfd-link-btn" type="button"
                    aria-label={(excluded ? 'Undo exclusion of ' : 'Exclude ') + option.label}
                    onClick={() => change(picker.id, toggleModelExclusion(picker.value, option.value))}>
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
}
