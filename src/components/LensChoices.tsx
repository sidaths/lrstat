import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, Search } from 'lucide-react';
import type { LensReviewRow } from '../lib/lensReview';
import { formatLensSpecSummary } from '../lib/lensSpecsParser';
import { lensOptions, searchLenses, type CatalogLens, type LensReference, type PotentialLens } from '../lib/lensSuggestions';
import type { LensDecision } from '../types/photo';
import { LensAutocomplete } from './LensAutocomplete';
import './LensChoices.css';

export { lensShortcut } from '../lib/lensSuggestions';

export function useLensChoices(rows: readonly LensReviewRow[], decisions: readonly LensDecision[]) {
  const [reference, setReference] = useState<LensReference[] | null>();
  useEffect(() => {
    // This small, local index is optional. No workspace data enters the request.
    const controller = new AbortController();
    fetch(import.meta.env.BASE_URL + 'lensfun.json', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted) setReference(Array.isArray(data?.lenses) ? data.lenses : null);
      })
      .catch(() => { if (!controller.signal.aborted) setReference(null); });
    return () => controller.abort();
  }, []);
  return useMemo(() => ({
    ...lensOptions(rows, reference ?? [], decisions), unavailable: reference === null,
  }), [rows, reference, decisions]);
}

interface Props {
  row?: LensReviewRow;
  body?: string;
  choices: ReturnType<typeof useLensChoices>;
  brandOnly: boolean;
  model: string;
  brand: string;
  onModel: (value: string) => void;
  onBrand: (value: string) => void;
  disabled?: boolean;
}

type Choice = { model?: string; brand?: string };
type Source = 'same' | 'possible' | 'used' | 'all';
type Result = PotentialLens | CatalogLens;
const basis = { focal: 'Focal range only', optics: 'Focal range and aperture', label: 'Matching label' };
const month = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function Release({ value }: { value?: string }) {
  if (!value || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(value)) return null;
  return <> · <time dateTime={value} title="Marketed month from Canon Camera Museum">
    Released {month.format(new Date(value + '-01'))}
  </time></>;
}

function ChoiceButton({ choice, state, children, tabIndex }: {
  choice: Choice; state: Props; children: ReactNode; tabIndex?: number;
}) {
  const { brandOnly, model, brand, onModel, onBrand, disabled } = state;
  const selected = (brandOnly || model === choice.model) && brand === (choice.brand ?? '');
  return <button type="button" tabIndex={tabIndex} aria-pressed={selected} disabled={disabled} onClick={() => {
    if (!brandOnly && choice.model) onModel(choice.model);
    onBrand(choice.brand ?? '');
  }}>
    <span>{choice.model ?? choice.brand}<small>{children}</small></span>
    {selected && <Check size={15} aria-hidden="true" />}
  </button>;
}

function ReferenceChoices({ state, all, lenses }: { state: Props; all: boolean; lenses: Result[] }) {
  const [query, setQuery] = useState('');
  const [mount, setMount] = useState('');
  const [brand, setBrand] = useState('');
  const mounts = [...new Set(lenses.flatMap(l => l.mounts))].sort();
  const brands = [...new Set(lenses.filter(l => !mount || l.mounts.includes(mount)).map(l => l.brand))].sort();
  const matches = searchLenses(lenses, query, brand, mount);
  const subject = all ? 'all lenses' : 'possible matches';
  return <>
    {(all || lenses.length > 1) && <div className="lens-reference-filter">
      <label className="camera-search">
        <Search size={14} aria-hidden="true" />
        <input className="input" type="search" autoFocus={all} value={query} disabled={state.disabled}
          aria-label={'Search ' + subject} placeholder="Search by model, brand or mount…"
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') e.preventDefault();
            if (e.key === 'Escape' && query) {
              e.preventDefault(); e.stopPropagation(); setQuery('');
            }
          }} />
      </label>
      {mounts.length > 1 && <select className="select" value={mount} disabled={state.disabled}
        aria-label={'Filter ' + subject + ' by mount'}
        onChange={e => { setMount(e.target.value); setBrand(''); }}>
        <option value="">All mounts</option>
        {mounts.map(m => <option key={m}>{m}</option>)}
      </select>}
      {brands.length > 1 && <select className="select" value={brand} disabled={state.disabled}
        aria-label={'Filter ' + subject + ' by brand'} onChange={e => setBrand(e.target.value)}>
        <option value="">All brands</option>
        {brands.map(b => <option key={b}>{b}</option>)}
      </select>}
    </div>}
    {all && <small role="status">
      Lensfun · {matches.length.toLocaleString()} {matches.length === 1 ? 'result' : 'results'}
      {state.row?.mount && !['Unknown', 'Fixed Lens'].includes(state.row.mount) &&
        <> · {state.row.mount} camera. Other mounts may need an adapter.</>}
    </small>}
    <ReferenceResults key={JSON.stringify([query, mount, brand])} matches={matches} state={state} />
  </>;
}

// Match against every lens before limiting the rendered list. Keep a button
// for keyboard users, who might never generate a scroll event.
function ReferenceResults({ matches, state }: { matches: Result[]; state: Props }) {
  const [limit, setLimit] = useState(24);
  const [focused, setFocused] = useState(0);
  if (!matches.length) return <small role="status">No matches. Try another name or clear the filters.</small>;
  // One tab stop keeps the manual fields reachable even after loading
  // hundreds of results. Arrow keys move through the current buttons.
  return <div className="lens-choice-results" role="toolbar" aria-label="Lens results"
    aria-orientation="vertical" onFocus={e => {
      const index = Array.from(e.currentTarget.children).indexOf(e.target);
      if (index >= 0) setFocused(index);
    }}
    onKeyDown={e => {
      const buttons = e.currentTarget.querySelectorAll('button');
      const target = e.key === 'ArrowDown' ? focused + 1 : e.key === 'ArrowUp' ? focused - 1
        : e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : undefined;
      if (target === undefined) return;
      e.preventDefault();
      buttons[target]?.focus();
    }}
    onScroll={e => {
      const el = e.currentTarget;
      if (limit < matches.length && el.scrollHeight - el.clientHeight - el.scrollTop < 60) setLimit(limit + 24);
    }}>
    {matches.slice(0, limit).map((lens, index) => {
      const suggestion = 'basis' in lens ? lens : undefined;
      const seen = suggestion?.seen;
      const specSummary = formatLensSpecSummary(lens);
      return <ChoiceButton key={JSON.stringify([lens.model, lens.brand])}
        tabIndex={index === focused ? 0 : -1} state={state} choice={lens}>
        {lens.brand} · {seen ? 'Seen on ' + seen.cameraRaw : 'Lensfun'} · {lens.mounts.join(', ')}
        <Release value={lens.marketed} />
        {specSummary && <small>{specSummary}</small>}
        {suggestion && <small>
          {basis[suggestion.basis]}{suggestion.cameraMountOnly && ' · Camera mount only'}
          {suggestion.otherMount && ' · Other mount, check adapter'}
          {suggestion.slower && <small>Check aperture · This group includes shots at f/{state.row?.widest}.</small>}
        </small>}
      </ChoiceButton>;
    })}
    {limit < matches.length && <button type="button" tabIndex={focused === limit ? 0 : -1}
      disabled={state.disabled} onClick={() => setLimit(limit + 24)}>
      Show more · {limit} of {matches.length.toLocaleString()}
    </button>}
  </div>;
}

export function LensChoices(state: Props) {
  const { row, body, brandOnly, choices, model, brand, onModel, onBrand, disabled } = state;
  const same = (row?.editEvidence ?? row?.suggestions)?.filter(s => !body || s.body === body) ?? [];
  const possible = row ? choices.potential.get(row) ?? [] : [];
  const used = row ? (choices.used.get(row.lensRaw) ?? []).filter(d => !brandOnly || d.brand) : [];
  const preferred = same.length ? 'same' : possible.length ? 'possible' : used.length ? 'used' : null;
  const [opened, setOpened] = useState<Source | null>();
  const active = opened === undefined || (opened === 'same' && !same.length) || (opened === 'used' && !used.length)
    ? preferred : opened;
  const known = choices.brandsByModel.get(model.trim());
  function source(key: Source, label: string, count: number) {
    return count > 0 && <button type="button" disabled={disabled} aria-expanded={key === active}
      onClick={() => setOpened(active === key ? null : key)}>
      {label}{key !== 'all' && ' (' + count.toLocaleString() + ')'}
    </button>;
  }

  return <div className="lens-choice-picker">
    <div className="lens-choice-sources" role="group" aria-label="Lens suggestions">
      {source('same', 'Same body', same.length)}
      {source('possible', 'Possible matches', possible.length)}
      {source('used', 'Used by you', used.length)}
      {source('all', 'All lenses', choices.catalog.length)}
    </div>
    {active === 'same' && <div className="lens-choice-results">
      {same.map(s => <ChoiceButton key={JSON.stringify([s.model, s.brand, s.body])} state={state} choice={s}>
        {s.brand} · {s.body} · {s.count.toLocaleString()} {s.count === 1 ? 'item' : 'items'}
        {s.firstDate && ' · ' + s.firstDate}{s.lastDate && s.lastDate !== s.firstDate && ' – ' + s.lastDate}
        <Release value={choices.marketedFor(s)} />
      </ChoiceButton>)}
    </div>}
    {active === 'used' && <div className="lens-choice-results">
      {used.map(d => <ChoiceButton key={JSON.stringify([d.cameraRaw, d.model, d.brand])} state={state} choice={d}>
        {d.model && d.brand && d.brand + ' · '}{d.cameraRaw}{!d.model && ' · Brand only'}
      </ChoiceButton>)}
    </div>}
    {(active === 'possible' || active === 'all') && <ReferenceChoices key={active} state={state}
      lenses={active === 'all' ? choices.catalog : possible} all={active === 'all'} />}
    {choices.unavailable && <small role="status">Lensfun unavailable. You can still enter a model or brand.</small>}
    {!brandOnly && <label>Lens model
      <LensAutocomplete value={model} label="Lens model" required disabled={disabled}
        options={choices.models} placeholder="Search or enter a model"
        onChange={value => { onModel(value); if (known && brand === known) onBrand(''); }}
        onSelect={value => {
          const maker = choices.brandsByModel.get(value);
          if (maker && (!brand || brand === known)) onBrand(maker);
        }} />
    </label>}
    <label>Lens brand{!brandOnly && ' (optional)'}
      <LensAutocomplete value={brand} label="Lens brand" required={brandOnly} disabled={disabled}
        options={choices.brands} placeholder="Search or enter a brand" onChange={onBrand} />
    </label>
  </div>;
}
