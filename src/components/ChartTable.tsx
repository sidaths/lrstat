import { useContext, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Filter, RotateCcw, X } from 'lucide-react';
import { DEFAULT_TABLE_QUERY, parseChartNumber, selectChartTableRows, type ChartColumn, type ChartTableQuery } from '../lib/chartTable';
import { nextSort } from '../lib/reviewTable';
import { EXPLORER_PAGE_SIZE } from '../lib/sqlQueryBuilder';
import { ChartTableHeaderTarget } from './ChartCardHeader';
import './ChartTable.css';

export interface ChartTablePage {
  index: number;
  total: number;
  matching: number;
  loading: boolean;
  query: ChartTableQuery;
  onChange: (index: number) => void;
  onQueryChange: (query: ChartTableQuery) => void;
}

interface ChartTableProps<T> {
  columns: readonly ChartColumn<T>[];
  rows: readonly T[];
  label: string;
  className?: string;
  descriptionId?: string;
  loading?: boolean;
  empty?: string;
  style?: CSSProperties;
  paginate?: boolean;
  page?: ChartTablePage;
  renderRow: (row: T) => ReactNode;
}

export function ChartTable<T>({
  columns, rows, label, className, descriptionId, loading, empty = 'No matching data', style, paginate, page, renderRow,
}: ChartTableProps<T>) {
  const [localQuery, setLocalQuery] = useState(DEFAULT_TABLE_QUERY);
  const [localPage, setLocalPage] = useState({ rows, index: 0 });
  const [editor, setEditor] = useState<{ id: string; text: string; invalid?: boolean }>();
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const headerRef = useContext(ChartTableHeaderTarget);
  const [headerTarget, setHeaderTarget] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const target = headerRef?.current ?? null;
    if (target !== headerTarget) setHeaderTarget(target);
  });
  const editorId = useId();
  const tableId = editorId + '-table';
  const query = page?.query ?? localQuery;
  const { filters, sort } = query;
  const activeColumn = columns.find(column => column.id === editor?.id);
  const example = activeColumn?.unit === 'MB' ? '>= 1.5 GB' : activeColumn?.unit === 's' ? '>= 2m'
    : activeColumn?.unit === '%' ? '>= 50%' : '>= 100';
  const numericHint = activeColumn?.unit === 'MB'
    ? `Use MB by default or include a unit, such as ${example}. Enter — for missing sizes.`
    : activeColumn?.unit === 's' ? `Use seconds or a duration, such as ${example}. Enter — for missing estimates.`
      : `Enter a number, a comparison such as ${example}, or — for missing values.`;
  const activeFilters = columns.filter(column => filters[column.id]);
  const active = activeFilters.length > 0 || !!sort;
  const pending = loading || page?.loading;
  const initialLoad = pending && rows.length === 0 && !active;
  const index = page?.index ?? (localPage.rows === rows ? localPage.index : 0);
  const result = useMemo(() => page ? rows : selectChartTableRows(rows, columns, query), [page, rows, columns, query]);
  const start = index * EXPLORER_PAGE_SIZE;
  const visible = !page && paginate ? result.slice(start, start + EXPLORER_PAGE_SIZE) : result;
  const total = page?.total ?? rows.length;
  const matching = page?.matching ?? result.length;
  const showPages = (page || paginate) && matching > EXPLORER_PAGE_SIZE;
  const count = showPages
    ? `${(start + 1).toLocaleString()}–${(start + visible.length).toLocaleString()} of ${matching.toLocaleString()}`
    : matching.toLocaleString();
  const status = activeFilters.length
    ? (showPages ? `${count} matches` : `${count} of ${total.toLocaleString()} rows`)
    : `${count} rows`;
  const resultStatus = pending ? 'Updating rows…' : status;

  function top() {
    if (wrap.current) wrap.current.scrollTop = 0;
  }

  function changeQuery(next: ChartTableQuery) {
    top();
    if (page) page.onQueryChange(next.sort || Object.keys(next.filters).length ? next : DEFAULT_TABLE_QUERY);
    else {
      setLocalQuery(next);
      setLocalPage({ rows, index: 0 });
    }
  }

  function changePage(next: number) {
    top();
    if (page) page.onChange(next);
    else setLocalPage({ rows, index: next });
  }

  function closeEditor(returnFocus = true) {
    if (returnFocus) {
      const trigger = Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>('[data-filter-column]') ?? [])
        .find(button => button.dataset.filterColumn === editor?.id);
      trigger?.focus({ preventScroll: true });
    }
    setEditor(undefined);
  }

  function applyFilter(column: ChartColumn<T>, text: string) {
    if (text && text !== '—' && column.numeric && !parseChartNumber(text, column.unit)) {
      setEditor({ id: column.id, text, invalid: true });
      input.current?.focus();
      return;
    }
    const next = { ...filters };
    if (text) next[column.id] = text;
    else delete next[column.id];
    closeEditor();
    changeQuery({ sort, filters: next });
  }

  return (
    <>
      {headerTarget && createPortal(
        <div className="chart-table-header-tools">
          {!showPages && <span role="status" className="visually-hidden chart-table-result-count"
            data-idle={!activeFilters.length || undefined} title={resultStatus}>{resultStatus}</span>}
          <button type="button" className="chart-table-reset" aria-label="Reset table" title="Reset table"
            aria-controls={tableId} data-idle={!active || undefined} disabled={!active}
            onClick={() => {
              closeEditor(false);
              changeQuery(DEFAULT_TABLE_QUERY);
              wrap.current?.focus({ preventScroll: true });
            }}>
            <span className="chart-table-reset-label">Reset table</span>
            <RotateCcw size={15} aria-hidden="true" />
          </button>
        </div>,
        headerTarget,
      )}
      {activeColumn && editor && (
        <form className="chart-table-filter-editor" id={editorId} key={activeColumn.id}
          onSubmit={event => { event.preventDefault(); applyFilter(activeColumn, editor.text.trim()); }}
          onKeyDown={event => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              closeEditor();
            }
          }}>
          <label htmlFor={editorId + '-input'}>{activeColumn.label}</label>
          <input ref={input} id={editorId + '-input'} type="search" className="input" autoFocus
            aria-label={`Filter ${activeColumn.label}`}
            aria-invalid={editor.invalid || undefined}
            aria-describedby={editor.invalid ? editorId + '-error' : undefined}
            placeholder={activeColumn.numeric ? `e.g. ${example}` : activeColumn.unit === 'date' ? 'e.g. 2025-09' : 'Contains…'}
            title={activeColumn.filterHint ?? (activeColumn.numeric ? numericHint : undefined)}
            value={editor.text}
            onChange={event => setEditor({ id: activeColumn.id, text: event.target.value })}
          />
          <button type="submit" className="btn btn-sm">Apply</button>
          {filters[activeColumn.id] && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => applyFilter(activeColumn, '')}>Clear</button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" aria-label="Close filter" onClick={() => closeEditor()}>
            <X size={14} aria-hidden="true" />
          </button>
          {editor.invalid && <p className="chart-table-filter-error" id={editorId + '-error'} role="alert">{numericHint}</p>}
        </form>
      )}
      <div ref={wrap} id={tableId} className={`table-wrap explorer-table chart-table${className ? ` ${className}` : ''}`} role="region" aria-label={label}
        aria-busy={!!pending} tabIndex={0} style={style}>
        <table className="data-table" aria-label={label} aria-describedby={descriptionId}>
          <thead><tr>
            {columns.map(column => {
              const { id, label, numeric, shortLabel = label.replace(/^Average /, 'Avg ') } = column;
              const sortLabel = label.toLowerCase().includes(shortLabel.toLowerCase()) ? label : shortLabel;
              const current = sort?.column === id ? sort.direction : undefined;
              const Icon = current === 'ascending' ? ArrowUp : current === 'descending' ? ArrowDown : ArrowUpDown;
              const expanded = editor?.id === id;
              const applied = filters[id];
              const sortId = `${editorId}-sort-${id}`;
              const align = column.align ?? (numeric ? 'end' : 'start');
              return <th key={id} scope="col" aria-label={label} className={align === 'end' ? 'num' : undefined} aria-sort={current}>
                <div className="chart-table-header">
                  <label className="chart-table-label" htmlFor={sortId}>{shortLabel}</label>
                  <div className="chart-table-header-actions">
                    <button id={sortId} type="button" disabled={initialLoad}
                      onClick={() => changeQuery({ filters, sort: nextSort(sort, id) })}
                      aria-label={`Sort by ${sortLabel}`} title={current === 'descending' ? `Restore original order (${label})`
                        : `Sort ${label} ${current === 'ascending' ? 'descending' : 'ascending'}`}>
                      <Icon size={13} aria-hidden="true" />
                    </button>
                    <button type="button" disabled={initialLoad} className={applied ? 'is-filtered' : undefined} data-filter-column={id}
                      aria-label={`Filter ${label}${applied ? `, applied ${applied}` : ''}`} aria-expanded={expanded}
                      aria-controls={expanded ? editorId : undefined}
                      title={applied ? `Filter ${label} (${applied})` : `Filter ${label}`}
                      onClick={() => expanded ? closeEditor(false) : setEditor({ id, text: applied ?? '' })}>
                      <Filter size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </th>;
            })}
          </tr></thead>
          <tbody>
            {visible.length ? visible.map(renderRow) : !pending && (
              <tr><td colSpan={columns.length} className="chart-table-empty">
                {activeFilters.length ? 'No rows match the column filters.' : empty}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {pending && !visible.length && !active && <p className="chart-table-loading" role="status">Loading…</p>}
      {showPages && (
        <div className="explorer-pager chart-table-footer" role="group" aria-label={`${label} pages`}>
          <button className="btn btn-ghost btn-sm" type="button" aria-label="Previous page"
            aria-disabled={index === 0 || !!pending} onClick={() => { if (index > 0 && !pending) changePage(index - 1); }}>
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span role="status">{resultStatus}</span>
          <button className="btn btn-ghost btn-sm" type="button" aria-label="Next page" aria-disabled={start + visible.length >= matching || !!pending}
            onClick={() => { if (start + visible.length < matching && !pending) changePage(index + 1); }}>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
