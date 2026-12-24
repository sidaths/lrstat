import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { endOfUtcMonth, parseIsoDate } from '../lib/dateFilters';
import './DateRangeCalendar.css';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const YEAR_ROW_HEIGHT = 36;
const YEAR_ROW_BUFFER = 4;
// This many rows covers the chooser at both desktop and touch sizes, with room to scroll ahead.
const YEAR_WINDOW_ROWS = 14;
const EARLIEST_DATE = new Date('0001-01-01');
const LATEST_DATE = new Date('9999-12-31');

function moveDay(day: Date, offset: number) {
  const next = new Date(day);
  next.setUTCDate(day.getUTCDate() + offset);
  return next;
}

// Page navigation retains the day of month where the destination has it.
function moveMonth(day: Date, offset: number) {
  const next = new Date(day);
  next.setUTCMonth(day.getUTCMonth() + offset, 1);
  next.setUTCDate(Math.min(day.getUTCDate(), endOfUtcMonth(next).getUTCDate()));
  return next;
}

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function weekdayIndex(date: Date) {
  return (date.getUTCDay() + 6) % 7;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function MonthChooser({ year, month, min, max, onYear, onMonth }: {
  year: number;
  month: number;
  min: Date;
  max: Date;
  onYear: (year: number) => void;
  onMonth: (month: number) => void;
}) {
  const minYear = min.getUTCFullYear();
  const maxYear = max.getUTCFullYear();
  const [focusedYear, setFocusedYear] = useState(year);
  const [firstVisibleYear, setFirstVisibleYear] = useState(Math.max(minYear, year - 3));
  const scrollRef = useRef<HTMLDivElement>(null);
  const yearRef = useRef<HTMLButtonElement>(null);
  const focusYear = useRef(true);
  const firstRenderedYear = Math.max(minYear, firstVisibleYear - YEAR_ROW_BUFFER);
  const lastRenderedYear = Math.min(maxYear, firstVisibleYear + YEAR_WINDOW_ROWS);
  const renderedYears = Array.from({ length: lastRenderedYear - firstRenderedYear + 1 },
    (_, index) => firstRenderedYear + index);
  // Keep the roving tab stop mounted when scrolling moves it out of view.
  if (focusedYear < firstRenderedYear) renderedYears.unshift(focusedYear);
  if (focusedYear > lastRenderedYear) renderedYears.push(focusedYear);

  useLayoutEffect(() => {
    const list = scrollRef.current;
    if (!focusYear.current || !list) return;
    focusYear.current = false;
    list.scrollTop = (focusedYear - minYear) * YEAR_ROW_HEIGHT - (list.clientHeight - YEAR_ROW_HEIGHT) / 2;
    setFirstVisibleYear(minYear + Math.floor(list.scrollTop / YEAR_ROW_HEIGHT));
    yearRef.current?.focus({ preventScroll: true });
  }, [focusedYear, minYear]);

  function handleYearKey(event: KeyboardEvent<HTMLDivElement>) {
    const pageSize = Math.max(1, Math.floor(event.currentTarget.clientHeight / YEAR_ROW_HEIGHT));
    let candidate: number;
    switch (event.key) {
      case 'ArrowUp': candidate = focusedYear - 1; break;
      case 'ArrowDown': candidate = focusedYear + 1; break;
      case 'PageUp': candidate = focusedYear - pageSize; break;
      case 'PageDown': candidate = focusedYear + pageSize; break;
      case 'Home': candidate = minYear; break;
      case 'End': candidate = maxYear; break;
      default: return;
    }
    event.preventDefault();
    const next = clamp(candidate, minYear, maxYear);
    if (next !== focusedYear) {
      focusYear.current = true;
      setFocusedYear(next);
    }
  }

  const firstMonth = year === minYear ? min.getUTCMonth() : 0;
  const lastMonth = year === maxYear ? max.getUTCMonth() : 11;

  return (
    <div className="date-range-calendar-chooser">
      <div ref={scrollRef} className="date-range-calendar-years" role="group" aria-label="Jump to a year"
        onKeyDown={handleYearKey}
        onScroll={e => setFirstVisibleYear(clamp(minYear + Math.floor(e.currentTarget.scrollTop / YEAR_ROW_HEIGHT),
          minYear, maxYear))}>
        <div className="date-range-calendar-year-list" style={{ blockSize: (maxYear - minYear + 1) * YEAR_ROW_HEIGHT }}>
          {renderedYears.map(option => (
            <button key={option} type="button" ref={option === focusedYear ? yearRef : undefined}
              style={{ insetBlockStart: (option - minYear) * YEAR_ROW_HEIGHT, blockSize: YEAR_ROW_HEIGHT }}
              tabIndex={option === focusedYear ? 0 : -1} aria-pressed={option === year}
              onClick={e => {
                onYear(option);
                setFocusedYear(option);
                e.currentTarget.focus({ preventScroll: true });
              }}>
              {option}
            </button>
          ))}
        </div>
      </div>
      <div className="date-range-calendar-months" role="group" aria-label={`Months in ${year}`}>
        {MONTHS.map((name, index) => (
          <button key={name} type="button" aria-label={name} aria-pressed={index === month}
            disabled={index < firstMonth || index > lastMonth} onClick={() => onMonth(index)}>
            {name.slice(0, 3)}
          </button>
        ))}
      </div>
    </div>
  );
}

interface DateRangeCalendarProps {
  id: string;
  initialDay: Date;
  min: Date;
  max: Date;
  from: string | null;
  to: string | null;
  pending: boolean;
  onSelect: (date: string) => void;
  onSelectMonth: (from: string, to: string) => void;
}

export function DateRangeCalendar({
  id, initialDay, min, max, from, to, pending, onSelect, onSelectMonth,
}: DateRangeCalendarProps) {
  const [day, setDay] = useState(initialDay);
  const [choosingMonth, setChoosingMonth] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLButtonElement>(null);
  const focusDay = useRef(true);
  const year = day.getUTCFullYear();
  const month = day.getUTCMonth();
  const monthLabel = `${MONTHS[month]} ${year}`;
  const dayOfMonth = day.getUTCDate();
  const first = moveDay(day, 1 - dayOfMonth);
  const last = endOfUtcMonth(day);
  const daysInMonth = last.getUTCDate();
  const offset = weekdayIndex(first);
  const rangeEnd = pending ? hovered ?? isoDate(day) : to;
  const rangeFirst = from && rangeEnd && (from < rangeEnd ? from : rangeEnd);
  const rangeLast = from && rangeEnd && (from > rangeEnd ? from : rangeEnd);
  const today = new Date();

  useLayoutEffect(() => {
    panelRef.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  useLayoutEffect(() => {
    if (!choosingMonth && focusDay.current) {
      focusDay.current = false;
      activeRef.current?.focus();
    }
  }, [choosingMonth, day]);

  function show(candidate: Date, focus = false) {
    const next = candidate < min ? min : candidate > max ? max : candidate;
    setHovered(null);
    if (choosingMonth || next.getTime() !== day.getTime()) {
      focusDay.current = focus;
      setDay(next);
    } else if (focus) {
      activeRef.current?.focus();
    }
  }

  function handleGridKey(event: KeyboardEvent) {
    let next: Date;
    switch (event.key) {
      case 'ArrowLeft': next = moveDay(day, -1); break;
      case 'ArrowRight': next = moveDay(day, 1); break;
      case 'ArrowUp': next = moveDay(day, -7); break;
      case 'ArrowDown': next = moveDay(day, 7); break;
      case 'Home': next = moveDay(day, -weekdayIndex(day)); break;
      case 'End': next = moveDay(day, 6 - weekdayIndex(day)); break;
      case 'PageUp': next = moveMonth(day, event.shiftKey ? -12 : -1); break;
      case 'PageDown': next = moveMonth(day, event.shiftKey ? 12 : 1); break;
      default: return;
    }
    event.preventDefault();
    show(next, true);
  }

  return (
    <div ref={panelRef} id={id} className="date-range-calendar" role="group" aria-label="Date calendar"
      onKeyDown={e => {
        if (choosingMonth && e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          setChoosingMonth(false);
          headingRef.current?.focus();
        }
      }}>
      <div className="date-range-calendar-nav">
        <button type="button" aria-label="Previous month" aria-disabled={first <= min}
          onClick={() => {
            if (first <= min) return;
            setChoosingMonth(false);
            show(moveMonth(day, -1));
          }}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <button type="button" ref={headingRef} className="date-range-calendar-month-heading"
          aria-expanded={choosingMonth} aria-controls={`${id}-view`} onClick={() => {
            setHovered(null);
            setChoosingMonth(previous => !previous);
          }}>
          {monthLabel}<ChevronDown size={13} aria-hidden="true" />
        </button>
        <button type="button" aria-label="Next month" aria-disabled={last >= max}
          onClick={() => {
            if (last >= max) return;
            setChoosingMonth(false);
            show(moveMonth(day, 1));
          }}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      <div id={`${id}-view`} className="date-range-calendar-body">
        <div className="date-range-calendar-days" data-choosing-month={choosingMonth || undefined}>
          <table className="date-range-calendar-grid" role="grid" aria-multiselectable="true" onKeyDown={handleGridKey}>
            <caption className="visually-hidden" aria-live="polite">{monthLabel}</caption>
            <thead>
              <tr>{WEEKDAYS.map(name => <th key={name} scope="col" aria-label={name}>{name.slice(0, 2)}</th>)}</tr>
            </thead>
            <tbody>
              {Array.from({ length: 6 }, (_, week) => (
                <tr key={week}>
                  {WEEKDAYS.map((name, weekday) => {
                    const number = week * 7 + weekday - offset + 1;
                    if (number < 1 || number > daysInMonth) return <td key={name} />;
                    const date = moveDay(first, number - 1);
                    const iso = isoDate(date);
                    const isActive = number === dayOfMonth;
                    const isSelected = iso === from || iso === to;
                    const inRange = rangeFirst && rangeLast && rangeFirst <= iso && iso <= rangeLast;
                    const isToday = year === today.getFullYear() && month === today.getMonth() && number === today.getDate();
                    const disabled = date < min || date > max;
                    return (
                      <td key={name} aria-selected={isSelected} data-in-range={inRange || undefined}>
                        <button type="button" ref={isActive ? activeRef : undefined} disabled={disabled}
                          tabIndex={isActive ? 0 : -1} aria-label={DAY_FORMAT.format(date)}
                          aria-current={isToday ? 'date' : undefined}
                          onPointerEnter={e => {
                            if (pending && e.pointerType === 'mouse') setHovered(disabled ? null : iso);
                          }}
                          onPointerLeave={() => { if (hovered === iso) setHovered(null); }}
                          onClick={() => {
                            show(date, true);
                            onSelect(iso);
                          }}>
                          {number}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="date-range-calendar-footer">
            <span>For one day, select it twice.</span>
            <button type="button" className="btn btn-sm" onClick={() => onSelectMonth(isoDate(first), isoDate(last))}>
              Whole month
            </button>
          </div>
        </div>
        {choosingMonth && (
          <MonthChooser year={year} month={month} min={min} max={max}
            onYear={next => show(moveMonth(day, (next - year) * 12))}
            onMonth={next => {
              setChoosingMonth(false);
              show(moveMonth(day, next - month), true);
            }} />
        )}
      </div>
    </div>
  );
}

export function dateRangeCalendarStart(
  minDate: string | null | undefined,
  maxDate: string | null | undefined,
  from: string | null,
  to: string | null,
) {
  // Retain editable dates restored from older links outside the catalog's span.
  const catalogMin = parseIsoDate(minDate);
  const catalogMax = parseIsoDate(maxDate);
  const start = parseIsoDate(from);
  const end = parseIsoDate(to);
  const dates = [catalogMin ?? EARLIEST_DATE, catalogMax ?? LATEST_DATE, start, end]
    .filter(date => date !== null)
    .sort((a, b) => a.getTime() - b.getTime());
  const today = new Date();
  const todayUTC = new Date(0);
  todayUTC.setUTCFullYear(today.getFullYear(), today.getMonth(), today.getDate());
  return {
    min: dates[0],
    max: dates[dates.length - 1],
    initialDay: start ?? end ?? catalogMax ?? catalogMin ?? todayUTC,
  };
}
