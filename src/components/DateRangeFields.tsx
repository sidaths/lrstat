import { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, Keyboard } from 'lucide-react';
import { createDateFilters, formatDateFilter, formatDateRange, resolveDatePreset } from '../lib/dateFilters';
import {
  getDateDraftError, parseDateEntry, pickCalendarDay,
  type DateRangeSectionConfig, type DateRangeSectionValue,
} from '../lib/filterDropdownState';
import { DateRangeCalendar, dateRangeCalendarStart } from './DateRangeCalendar';
import './DateRangeFields.css';

type Range = DateRangeSectionValue;
type DateEditor =
  | { kind: 'calendar'; before: Range }
  | { kind: 'entry'; before: Range; draft: Range; text: string };
const EMPTY: Range = { kind: 'date-range', from: null, to: null };

export function dateRangeLabel(range: Range = EMPTY) {
  if (range.years?.length) return formatDateFilter(createDateFilters({ years: range.years }));
  if (range.pending) return `${formatDateRange(range.from, range.from)} → End date`;
  const { from, to } = dateBounds(range);
  return formatDateRange(from, to);
}

function dateBounds(range: Range) {
  if (!range.datePreset) return range;
  const { dateFrom, dateTo } = resolveDatePreset(range.datePreset);
  return { from: dateFrom, to: dateTo };
}

function entryFor(range: Range) {
  const { from, to } = dateBounds(range);
  if (from === to) return from ?? '';
  return `${from ?? ''}..${to ?? ''}`;
}

export function DateRangeFields({ section, range = EMPTY, onChange, initiallyOpen = false }: {
  initiallyOpen?: boolean;
  section: DateRangeSectionConfig;
  range?: Range;
  onChange: (range: Range) => void;
}) {
  const id = useId();
  const fields = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [editor, setEditor] = useState<DateEditor | null>(() =>
    initiallyOpen ? { kind: 'calendar', before: range } : null);
  const calendar = editor?.kind === 'calendar' ? editor : null;
  // Clear and the year presets replace the whole draft, ending text entry.
  const entry = editor?.kind === 'entry' && editor.draft === range ? editor : null;
  const previous = calendar?.before ?? entry?.before ?? range;
  const calendarId = `${id}-calendar`;
  const formatId = `${id}-format`;

  useEffect(() => {
    if (!calendar) return;
    // Wait for the click so dismissing the calendar cannot move a preset
    // or footer action out from under the pointer before it fires.
    const closeOutside = (event: MouseEvent) => {
      if (fields.current?.contains(event.target as Node)) return;
      if (range.pending) onChange(calendar.before);
      setEditor(null);
    };
    document.addEventListener('click', closeOutside, true);
    return () => document.removeEventListener('click', closeOutside, true);
  }, [calendar, range.pending, onChange]);

  function finish(next: Range) {
    if (next !== range) onChange(next);
    setEditor(null);
    button.current?.focus({ preventScroll: true });
  }

  function toggleCalendar() {
    if (calendar) {
      finish(calendar.before);
      return;
    }
    const initial = getDateDraftError(range) ? previous : range;
    if (initial !== range) onChange(initial);
    // Keep the complete choice, including any disjoint years, until the second click.
    setEditor({ kind: 'calendar', before: initial });
  }

  function startTyping() {
    if (range.pending) onChange(previous);
    setEditor({ kind: 'entry', before: previous, draft: previous, text: entryFor(previous) });
  }

  const label = entry ? '' : dateRangeLabel(range);
  const bounds = dateBounds(range);
  const calendarStart = calendar ? dateBounds(calendar.before) : bounds;
  return (
    <div ref={fields} className="date-range-fields"
      onKeyDown={e => {
        if (e.defaultPrevented || e.nativeEvent.isComposing) return;
        if ((calendar || entry) && e.key === 'Escape') {
          e.preventDefault();
          finish(previous);
        }
      }}>
      <div className="date-range-entry">
        <button type="button" ref={button} className="date-range-toggle"
          aria-label={entry ? 'Choose dates' : `Choose dates, ${label}`}
          aria-expanded={!!calendar} aria-controls={calendar ? calendarId : undefined}
          onClick={toggleCalendar}>
          <CalendarDays size={16} aria-hidden="true" />
          {!entry && <span aria-live="polite">{label}</span>}
        </button>
        {entry ? (
          <input aria-label="Date or range" type="text" autoComplete="off" spellCheck={false}
            autoFocus onFocus={e => e.currentTarget.select()}
            aria-describedby={formatId} aria-invalid={!!getDateDraftError(range)}
            placeholder="YYYY-MM-DD or YYYY-MM-DD..YYYY-MM-DD" value={entry.text}
            onChange={e => {
              const text = e.currentTarget.value;
              const draft = parseDateEntry(text);
              setEditor({ ...entry, text, draft });
              onChange(draft);
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!getDateDraftError(range)) finish(range);
              }
            }} />
        ) : (
          <button type="button" title="Type a date or range"
            aria-label="Type a date or range" onClick={startTyping}>
            <Keyboard size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      {entry && <div id={formatId} className="date-range-hint">YYYY-MM-DD or YYYY-MM-DD..YYYY-MM-DD</div>}
      {calendar && (
        <DateRangeCalendar id={calendarId}
          {...dateRangeCalendarStart(section.minDate, section.maxDate, calendarStart.from, calendarStart.to)}
          from={bounds.from} to={bounds.to} pending={!!range.pending}
          onSelect={date => {
            const next = pickCalendarDay(range, date);
            if (next.pending) onChange(next);
            else finish(next);
          }}
          onSelectMonth={(from, to) => finish({ kind: 'date-range', from, to })} />
      )}
    </div>
  );
}
