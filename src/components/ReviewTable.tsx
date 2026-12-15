import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Filter, Search, X } from 'lucide-react';
import { nextSort, tableRows, type ReviewColumn, type TableSort } from '../lib/reviewTable';
import './ReviewTable.css';

interface Options { ordered?: boolean; disabled?: boolean }

export function useReviewTable<T>(
  rows: readonly T[], columns: ReviewColumn<T>[], { ordered, disabled }: Options = {},
) {
  const [sort, setSort] = useState<TableSort>();
  const [filters, setFilters] = useState<Record<string, string>>({});
  const head = useRef<HTMLTableSectionElement>(null);
  // Filters and compact headers can wrap. Leave their actual height clear
  // when keyboard focus or an edit brings a row back into view.
  const observeHeader = useCallback((header: HTMLTableSectionElement | null) => {
    head.current = header;
    const container = header?.closest<HTMLElement>('.table-wrap');
    if (!header || !container) return;
    const update = () => { container.style.scrollPaddingBlockStart = header.offsetHeight + 'px'; };
    const observer = new ResizeObserver(update);
    observer.observe(header);
    update();
    return () => {
      head.current = null;
      observer.disconnect();
      container.style.removeProperty('scroll-padding-block-start');
    };
  }, []);
  const visible = tableRows(rows, columns, filters, sort);
  const open = columns.filter(c => c.label in filters);
  const filtered = open.some(c => filters[c.label].trim());
  function top() {
    const container = head.current?.closest('.table-wrap');
    if (container) container.scrollTop = 0;
  }
  function close(label: string) {
    const next = { ...filters };
    delete next[label];
    setFilters(next);
    top();
    head.current?.querySelectorAll<HTMLButtonElement>('.column-filter')
      .forEach(button => { if (button.dataset.field === label) button.focus({ preventScroll: true }); });
  }
  const header = <thead className="review-head" ref={observeHeader}>
    <tr className="review-columns">
      {columns.map(({ label, short, num, value }) => {
        const active = sort?.column === label;
        const Icon = !active ? ArrowUpDown : sort.direction === 'ascending' ? ArrowUp : ArrowDown;
        const expanded = label in filters;
        const next = nextSort(sort, label);
        return <th key={label} scope="col" className={num ? 'num' : undefined} data-control={value ? undefined : true}
          aria-sort={active ? sort.direction : undefined}>
          {value ? <div className="column-controls">
            <button type="button" disabled={disabled} aria-label={'Sort by ' + label}
              title={next ? 'Sort ' + label + ' ' + next.direction : 'Restore original order'}
              onClick={() => { top(); setSort(next); }}>
              <span className={short ? 'column-long' : undefined}>{label}</span>
              {short && <span className="column-short">{short}</span>}
              <Icon size={13} aria-hidden="true" />
            </button>
            <button type="button" className="column-filter" disabled={disabled} data-field={label}
              aria-label={'Filter ' + label} aria-expanded={expanded}
              title={expanded ? 'Remove ' + label + ' filter' : 'Filter ' + label}
              onClick={() => {
                if (expanded) close(label);
                else { top(); setFilters({ ...filters, [label]: '' }); }
              }}>
              <Filter size={13} aria-hidden="true" />
            </button>
          </div> : label}
        </th>;
      })}
    </tr>
    {(open.length > 0 || ordered && sort) && <tr className="review-queries"><td colSpan={columns.length}>
      <div className="review-query-row">
        {open.map(({ label, num }) => <div className="review-query" key={label}>
          <span>{label}</span>
          <span className="camera-search">
            <Search size={14} aria-hidden="true" />
            <input autoFocus className="input" type="search" disabled={disabled}
              aria-label={'Filter ' + label} value={filters[label]}
              placeholder={num ? 'e.g. >=100' : 'Contains…'}
              onChange={e => { top(); setFilters({ ...filters, [label]: e.target.value }); }}
              onKeyDown={e => {
                if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                  e.stopPropagation(); e.preventDefault(); close(label);
                }
              }} />
          </span>
          <button type="button" disabled={disabled} aria-label={'Remove ' + label + ' filter'}
            onClick={() => close(label)}><X size={14} aria-hidden="true" /></button>
        </div>)}
        {ordered && (sort || filtered) && <span>Rules still run in their saved order.</span>}
      </div>
    </td></tr>}
  </thead>;
  return { visible, header, filtered, clear: () => setFilters({}) };
}

interface ReviewTableProps<T> extends Options {
  columns: ReviewColumn<T>[];
  rows: readonly T[];
  children: (row: T, index: number) => ReactNode;
  className?: string;
  ariaLabel?: string;
  empty?: string;
}

export function ReviewTable<T>({ columns, rows, children, empty, className, ariaLabel, ...options }: ReviewTableProps<T>) {
  const { visible, header, filtered } = useReviewTable(rows, columns, options);
  return <table className={'data-table ' + (className ?? '')} aria-label={ariaLabel}>
    {header}
    <tbody>{visible.length ? visible.map(children) : <tr><td colSpan={columns.length}>
      {filtered ? 'No matching rows.' : empty ?? 'No rows.'}
    </td></tr>}</tbody>
  </table>;
}
