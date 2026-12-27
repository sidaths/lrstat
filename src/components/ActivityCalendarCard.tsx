import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Camera, ChevronLeft, ChevronRight, Download, Filter, FilterX, Undo2 } from 'lucide-react';
import {
  calendarChildren, calendarOpeningPeriod, calendarPeriodBounds, calendarPeriodLabel,
  calendarBreakdownFor, calendarPeriodPath, indexCalendarBreakdown, indexCalendarDays, stepCalendarPeriod,
  type CalendarBreakdownRow, type CalendarRow,
} from '../lib/activityCalendar';
import { buildCalendarHourChart, calendarHourTotals } from '../lib/activityCalendarChart';
import {
  buildHeatmapScale, getThemeColors, legendHoverRange, type ChartThemeColors,
} from '../lib/chartOptions';
import { activityDateSummary, createDateFilters, hasDateFilter, parseIsoDate } from '../lib/dateFilters';
import { developToolLabel } from '../lib/developToolLabels';
import { duckdbEngine } from '../lib/duckdbEngine';
import { echarts } from '../lib/echartsCore';
import { dimensionLabel } from '../lib/explorerOptions';
import { activityUnit, membershipUnit } from '../lib/metricPresentation';
import { ACTIVITIES } from '../lib/metrics';
import { useLocalDay } from '../lib/useLocalDay';
import { filterKey } from '../lib/urlState';
import { ACTIVITY_TYPES } from '../types/photo';
import type { ActivityDateRange, CalendarBreakdown, ActivityType, ExplorerChartConfig, GlobalFilters, ResolvedTheme } from '../types/photo';
import { ActivitySwitch } from './ActivitySwitch';
import { downloadCalendarPng } from './calendarPng';
import { CalendarCellDetails } from './CalendarCellDetails';
import { EChartCard } from './EChart';
import { PanelCard, type usePanelFullscreen } from './PanelCard';
import './ActivityCalendarCard.css';

type CalendarConfig = Pick<ExplorerChartConfig,
  'calendarMetric' | 'calendarOpen' | 'calendarPeriod' | 'calendarBreakdowns' | 'colorScale' | 'activityRange'>;

interface Props {
  config: CalendarConfig;
  filters: GlobalFilters;
  theme: ResolvedTheme;
  title: string;
  fullscreen: ReturnType<typeof usePanelFullscreen>;
  headerRight?: ReactNode;
  scope?: ReactNode;
  height?: number;
  onChange?: (change: CalendarConfig) => void;
  onOpenInExplorer?: (change: CalendarConfig) => void;
  onAddToDashboard?: (change: CalendarConfig, title: string, trigger: HTMLButtonElement) => void;
  onCrossFilter?: (patch: Partial<GlobalFilters>, options?: { keepCalendarPeriod?: boolean }) => void;
}

interface CalendarResult {
  filters: GlobalFilters;
  metric: ActivityType;
  day?: string;
  range?: ActivityDateRange;
  rows?: CalendarRow[];
  error?: boolean;
}

const NO_ROWS: CalendarRow[] = [];
const NO_DETAILS: CalendarBreakdownRow[] = [];

function useCalendarRows(
  filters: GlobalFilters, metric: ActivityType, enabled: boolean, range?: ActivityDateRange, day?: string,
) {
  const [result, setResult] = useState<CalendarResult>();
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const key = { filters, metric, day, range };
    duckdbEngine.queryActivityCalendar(metric, filters, day, range).then(
      rows => { if (live) setResult({ ...key, rows }); },
      () => { if (live) setResult({ ...key, error: true }); },
    );
    return () => { live = false; };
  }, [filters, metric, day, range, enabled]);
  return enabled && result?.filters === filters && result.metric === metric && result.day === day && result.range === range
    ? result : undefined;
}

function useCalendarBreakdown(
  filters: GlobalFilters, metric: ActivityType, period: string, breakdown: CalendarBreakdown, enabled: boolean,
  range?: ActivityDateRange,
) {
  const [result, setResult] = useState<{
    filters: GlobalFilters; metric: ActivityType; period: string; breakdown: CalendarBreakdown;
    range?: ActivityDateRange; rows?: CalendarBreakdownRow[];
  }>();
  useEffect(() => {
    if (!enabled || breakdown === 'none') return;
    let live = true;
    const key = { filters, metric, period, breakdown, range };
    duckdbEngine.queryActivityCalendarBreakdown(metric, filters, period, breakdown, range).then(
      rows => { if (live) setResult({ ...key, rows }); },
      () => { if (live) setResult(key); },
    );
    return () => { live = false; };
  }, [filters, metric, period, breakdown, range, enabled]);
  return enabled && result?.filters === filters && result.metric === metric &&
    result.period === period && result.breakdown === breakdown && result.range === range ? result : undefined;
}

// The light and dark ramps both cross the point where black text has
// better contrast than white. Compare the actual interpolated sRGB fill.
function cellTextColor(fill: string) {
  const [r, g, b] = echarts.color.parse(fill).map(value => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff';
}

function downloadCalendarCsv(metric: ActivityType, period: string, points: [string, number][], range?: ActivityDateRange) {
  const isDay = period.length === 10;
  const granularity = period === 'all' ? 'decade' : period.endsWith('s') ? 'year'
    : isDay ? 'hour' : period.length === 7 ? 'day' : 'month';
  const clock = metric === 'captures' ? 'camera-local' : 'UTC';
  const fields = range ? ',activity_from_utc,activity_to_utc' : '';
  const dates = range ? `,${range.from ?? ''},${range.to ?? ''}` : '';
  const rows = points.map(([label, count]) => {
    const timestamp = isDay && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(label)
      ? `${label.replace(' ', 'T')}:00${clock === 'UTC' ? 'Z' : ''}` : label;
    return `${timestamp},${ACTIVITIES[metric].label},${count},${granularity},${clock}${dates}`;
  });
  const blob = new Blob([['Period,Measure,Count,Granularity,Clock' + fields, ...rows].join('\r\n') + '\r\n'],
    { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `lrstat-calendar-${metric}-${period}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

type CaptureDates = ReturnType<typeof createDateFilters>;

function captureDates(filters: GlobalFilters): CaptureDates {
  const { datePreset, yearFrom, yearTo, years, dateFrom, dateTo } = filters;
  return createDateFilters({ datePreset, yearFrom, yearTo, years, dateFrom, dateTo });
}

export function ActivityCalendarCard({
  config, filters, theme, title, fullscreen, headerRight, scope, height = 440,
  onChange, onOpenInExplorer, onAddToDashboard, onCrossFilter,
}: Props) {
  const controlled = Boolean(onChange);
  const selectionKey = useMemo(() => controlled ? undefined : filterKey(filters), [controlled, filters]);
  const [local, setLocal] = useState(() => ({ source: config, values: config, selectionKey }));
  let selection = local.source === config ? local.values : config;
  // Dashboard periods are local to the current effective selection. Keep the
  // opening setting from the card and leave its saved configuration intact.
  if (local.selectionKey !== selectionKey) {
    selection = { ...selection, calendarPeriod: undefined };
    setLocal({ source: config, values: selection, selectionKey });
  }
  const metric = selection.calendarMetric ?? 'captures';
  const capabilities = duckdbEngine.activityCapabilities();
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const captureButton = useRef<HTMLButtonElement>(null);
  const [captureUndo, setCaptureUndo] = useState<{ previous: CaptureDates; applied: CaptureDates }>();

  const available = capabilities[metric];
  const range = metric === 'captures' ? undefined : selection.activityRange;
  const daily = useCalendarRows(filters, metric, available, range);
  const calendar = useMemo(() => indexCalendarDays(daily?.rows ?? NO_ROWS), [daily?.rows]);
  const latest = calendar.latestSelected?.slice(0, 7);
  const { calendarOpen, calendarPeriod } = selection;
  const today = useLocalDay(!calendarPeriod && Boolean(calendarOpen && calendarOpen !== 'all' && daily?.rows &&
    !calendar.latestSelected));
  const period = calendarPeriod ?? calendarOpeningPeriod(calendarOpen, calendar.firstSelected, calendar.latestSelected, today);
  const isMonth = period.length === 7;
  const isDay = period.length === 10;
  const { breakdown, missingTools } = calendarBreakdownFor(
    metric, selection.calendarBreakdowns?.[metric], duckdbEngine.hasDatedDevelopTools(),
  );
  const breakdownResult = useCalendarBreakdown(filters, metric, period, breakdown, Boolean(daily?.rows), range);
  const breakdownIndex = useMemo(() => indexCalendarBreakdown(breakdownResult?.rows ?? NO_DETAILS), [breakdownResult?.rows]);
  const breakdownLabel = breakdown === 'none' ? '' : dimensionLabel(breakdown, ACTIVITIES[metric].metric);
  const breakdownNote = membershipUnit({ chartType: 'calendar', breakdownDim: breakdown })
    ? `Each ${activityUnit(metric, filters.media, 1)} can count in more than one group.`
    : breakdown === 'nonzero_compensation_thirds' ? 'The breakdown excludes readings rounded to 0 EV.' : undefined;
  const detailLabel = breakdown === 'develop_tool' ? developToolLabel : (label: string) => label;
  const tooltipId = useId();
  const [inspected, setInspected] = useState<{
    cell: string; period: string; anchor: HTMLButtonElement; point?: { x: number; y: number };
  }>();
  const preview = inspected?.period === period ? inspected : undefined;
  const [legend, setLegend] = useState<LegendHover>();
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const cancelHide = () => clearTimeout(hideTimer.current);
  function hidePreview(anchor: HTMLButtonElement) {
    cancelHide();
    hideTimer.current = setTimeout(() => {
      if (!anchor.matches(':focus-visible')) setInspected(current => current?.anchor === anchor ? undefined : current);
    }, 140);
  }
  // A link, filter or fullscreen change can replace or move the grid
  // without sending pointerleave to the old cells or legend.
  useEffect(() => {
    setInspected(undefined);
    setLegend(undefined);
    return () => clearTimeout(hideTimer.current);
  }, [period, metric, filters, range, fullscreen.isFullscreen]);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [period, metric]);
  useEffect(() => {
    if (!preview) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || document.querySelector('dialog:modal')) return;
      event.preventDefault();
      setInspected(undefined);
    };
    window.addEventListener('keydown', dismiss, true);
    return () => window.removeEventListener('keydown', dismiss, true);
  }, [preview]);
  const hours = useCalendarRows(filters, metric, available && isDay, range, isDay ? period : undefined);
  const counts = calendar.totals.get(period);
  const unavailable = !available;
  const limited = ACTIVITY_TYPES.some(key => !capabilities[key]);
  const loading = available && !daily;
  const issue = daily?.error;

  const firstVisible = calendarPeriod ? calendar.first : calendar.firstSelected;
  const lastVisible = calendarPeriod ? calendar.last : calendar.latestSelected;
  const children = useMemo(() => calendarChildren(period, firstVisible, lastVisible), [period, firstVisible, lastVisible]);
  const decadesRows = Math.max(1, Math.ceil(children.length / 4));
  const decadesColumns = Math.ceil(children.length / decadesRows);
  const countFor = useCallback((date: string) => calendar.totals.get(date)?.count ?? 0, [calendar.totals]);
  const intervalHasData = useCallback((key: string) => {
    const bounds = calendarPeriodBounds(key);
    return !!bounds && !!calendar.first && !!calendar.last && bounds[0] <= calendar.last && bounds[1] >= calendar.first;
  }, [calendar.first, calendar.last]);
  const [previous, next] = ([-1, 1] as const).map(direction => {
    const stepped = stepCalendarPeriod(period, direction);
    // Let capture months browse outside the catalog range.
    return stepped && ((isMonth && metric === 'captures') || intervalHasData(stepped)) ? stepped : null;
  });
  const periodLabel = calendarPeriodLabel(period);
  const countLabel = (count: number) => count.toLocaleString() + ' ' + activityUnit(metric, filters.media, count);
  const activityScope = metric === 'captures' ? undefined
    : activityDateSummary(`${ACTIVITIES[metric].axis} (UTC)`, range ?? { from: null, to: null }, filters);
  const tc = useMemo(() => getThemeColors(theme), [theme]);
  const heatmap = useMemo(
    () => buildHeatmapScale(children.map(countFor), selection.colorScale),
    [children, countFor, selection.colorScale],
  );
  const { maxVal: peak, scale } = heatmap;
  const inspectedCount = preview && intervalHasData(preview.cell) ? countFor(preview.cell) : undefined;
  const { totals: hourTotals, activeHours: knownHours, unknown: missingClock } = useMemo(
    () => calendarHourTotals(hours?.rows ?? NO_ROWS), [hours?.rows],
  );
  const hasHourlyActivity = knownHours > 0 || missingClock > 0;
  const loadingHourBreakdown = isDay && hasHourlyActivity && breakdown !== 'none' && !breakdownResult;
  const noHourGroups = hasHourlyActivity && breakdown !== 'develop_tool' && breakdownResult?.rows?.length === 0;
  const showHours = hasHourlyActivity && !loadingHourBreakdown && !noHourGroups;
  const hourlyChart = useMemo(() => showHours
    ? buildCalendarHourChart(hourTotals, metric, breakdown, breakdownResult?.rows && breakdownIndex, theme)
    : undefined, [showHours, hourTotals, metric, breakdown, breakdownResult?.rows, breakdownIndex, theme]);
  const points: [string, number][] = isDay ? hourTotals.map(([hour, count]) => [`${period} ${hour}`, count])
    : children.filter(intervalHasData).map(key => [key, countFor(key)]);
  const loadingHours = isDay && !hours;
  const canDownload = points.length > 0 && !loading && !loadingHours && !unavailable && !issue && !hours?.error;

  function update(change: CalendarConfig) {
    if (onChange) onChange(change);
    else setLocal({ source: config, values: { ...selection, ...change }, selectionKey });
  }

  function navigate(calendarPeriod: string, focus = false) {
    setInspected(undefined);
    update({ calendarPeriod });
    if (focus) requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }

  const captureBounds = metric === 'captures' ? calendarPeriodBounds(period) : null;
  const captureFilterApplied = captureBounds !== null && !filters.datePreset && filters.years.length === 0 &&
    filters.yearFrom === null && filters.yearTo === null
    && filters.dateFrom === captureBounds[0] && filters.dateTo === captureBounds[1];
  const captureFilterDisabled = !captureBounds || (!captureFilterApplied && !intervalHasData(period));
  const CaptureFilterIcon = captureFilterApplied ? FilterX : Filter;
  const captureAction = captureFilterApplied ? `Clear ${periodLabel} capture filter`
    : captureBounds ? `Filter to ${periodLabel}` : 'Open a period to filter captures';
  const undoAvailable = captureUndo && JSON.stringify(captureUndo.applied) === JSON.stringify(captureDates(filters));

  function filterCapturePeriod() {
    if (!onCrossFilter || !captureBounds || captureFilterDisabled) return;
    const [dateFrom, dateTo] = captureBounds;
    const applied = createDateFilters(captureFilterApplied ? {} : { dateFrom, dateTo });
    // Keep only the immediate replacement and restore only the date fields.
    setCaptureUndo(hasDateFilter(filters) ? { previous: captureDates(filters), applied } : undefined);
    // Keep the period on apply so its funnel remains available to clear it.
    const keepCalendarPeriod = !captureFilterApplied;
    if (keepCalendarPeriod && !controlled) {
      setLocal({ source: config, values: selection, selectionKey: filterKey({ ...filters, ...applied }) });
    }
    onCrossFilter(applied, { keepCalendarPeriod });
  }

  const monthOffset = isMonth && children.length
    ? (parseIsoDate(children[0])!.getUTCDay() + 6) % 7 : 0;

  const statusFor = (date: string, count: number | undefined) => count === undefined ? 'Outside recorded range'
    : count > 0 ? countLabel(count)
    : calendar.totals.get(date)?.catalogCount ? 'Outside current selection' : 'No recorded activity';

  const renderCell = (date: string) => {
    const n = countFor(date);
    const value = scale(n);
    const outside = !intervalHasData(date);
    const highlighted = !outside && (legend
      ? value >= legend.range[0] && value <= legend.range[1]
      : preview?.cell === date);
    const fill = echarts.color.lerp(value, tc.heatmapRange);
    const emphasisFill = echarts.color.liftColor(fill);
    const text = cellTextColor(fill);
    const emphasisText = cellTextColor(emphasisFill);
    const label = isMonth ? String(Number(date.slice(-2))) : calendarPeriodLabel(date, 'compact');
    const inspect = (anchor: HTMLButtonElement, point?: { x: number; y: number }) => {
      cancelHide();
      setLegend(undefined);
      setInspected({ anchor, cell: date, period, point });
    };
    return (
      <button
        type="button"
        className="activity-calendar-cell"
        key={date}
        data-highlighted={highlighted}
        data-emphasis-contrast-change={text !== emphasisText || undefined}
        data-filtered={!n && Boolean(calendar.totals.get(date)?.catalogCount)}
        disabled={outside}
        aria-label={`${calendarPeriodLabel(date)}, ${statusFor(date, outside ? undefined : n)}`}
        aria-describedby={preview?.cell === date ? tooltipId : undefined}
        onPointerMove={event => {
          // A cell can move beneath a stationary pointer when fullscreen
          // opens. Wait for actual movement before displaying its preview.
          if (event.pointerType === 'touch') return;
          if (preview?.anchor === event.currentTarget && preview.point) {
            cancelHide();
            return;
          }
          inspect(event.currentTarget, { x: event.clientX, y: event.clientY });
        }}
        onPointerLeave={event => hidePreview(event.currentTarget)}
        onFocus={event => {
          if (event.currentTarget.matches(':focus-visible')) inspect(event.currentTarget);
        }}
        onBlur={event => {
          const anchor = event.currentTarget;
          setInspected(current => current?.anchor === anchor && !anchor.matches(':hover') ? undefined : current);
        }}
        onClick={event => navigate(date, event.detail === 0)}
        style={{
          '--calendar-base-fill': outside ? 'transparent' : fill,
          '--calendar-base-text': outside ? 'var(--text-muted)' : text,
          '--calendar-emphasis-fill': emphasisFill,
          '--calendar-emphasis-text': emphasisText,
        } as CSSProperties}
      >
        <span>{label}</span>
        {n > 0 && <strong>{n.toLocaleString()}</strong>}
      </button>
    );
  };

  const heatmapKey = !isDay && peak > 0 && (
    <CalendarLegend colors={tc} heatmap={heatmap} count={inspectedCount} label={countLabel(peak)}
      inline={isMonth} legend={legend} onHover={next => {
        setInspected(undefined);
        setLegend(next);
      }} />
  );

  return (
    <PanelCard
      fullscreen={fullscreen} title={title} scope={scope}
      className="activity-calendar-card col-12"
      ariaLabel={title}
      headerRight={
        <>
          <ActivitySwitch value={metric} available={capabilities}
            onChange={key => update({
              calendarMetric: key,
              activityRange: key === 'captures' ? undefined : range,
            })} />
          {headerRight && <div className="activity-calendar-panel-tools">{headerRight}</div>}
        </>
      }
      onOpenInExplorer={onOpenInExplorer && (() => onOpenInExplorer(selection))}
      onAddToDashboard={onAddToDashboard && ((name, trigger) => onAddToDashboard(selection, name, trigger))}
      cornerActions={
        <>
          <button type="button" className="btn btn-ghost btn-sm"
            aria-label="Download calendar totals as CSV" title="Download current calendar totals as CSV"
            disabled={!canDownload}
            onClick={() => downloadCalendarCsv(metric, period, points, range)}>
            <Download size={14} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-ghost btn-sm"
            aria-label={`Save ${title} screenshot as PNG`} title="Save chart screenshot (PNG)"
            disabled={!canDownload || loadingHourBreakdown}
            onClick={() => body.current && downloadCalendarPng(body.current, {
              title, colors: tc.heatmapRange,
              subtitle: `${periodLabel} · ${ACTIVITIES[metric].label}`,
              filename: `lrstat-calendar-${metric}-${period}.png`,
              hourlyOption: hourlyChart?.option,
            })}>
            <Camera size={14} aria-hidden="true" />
          </button>
        </>
      }
    >
      <div ref={body}
        className={`activity-calendar-body${isMonth ? ' activity-calendar-month-view' : ''}`}
        data-calendar-day={isDay || undefined}
        style={{ '--calendar-height': `${height}px`, '--calendar-shadow': tc.heatmapEmphasisShadow } as CSSProperties}>
        <div className="activity-calendar-nav">
          <div className="activity-calendar-location">
            <nav className="activity-calendar-path" aria-label="Calendar periods">
              {calendarPeriodPath(period).map(key => {
                const label = key === period && isDay ? Number(key.slice(-2)).toLocaleString() : calendarPeriodLabel(key, 'short');
                const text = key.length === 7 ? <>
                  <span className="activity-calendar-month-name">{label}</span>
                  <span className="activity-calendar-month-abbr">{calendarPeriodLabel(key, 'compact')}</span>
                </> : label;
                return key === period
                  ? <h4 key={key} ref={heading} tabIndex={-1} aria-current="true" aria-label={periodLabel}>{text}</h4>
                  : <button key={key} className="btn btn-ghost btn-sm" type="button" aria-label={label}
                      onClick={event => navigate(key, event.detail === 0)}>
                      {text} <span aria-hidden="true">›</span>
                    </button>;
              })}
            </nav>
            {metric === 'captures' && onCrossFilter && (
              <>
                <button ref={captureButton} type="button" className="btn btn-ghost btn-sm activity-calendar-filter"
                  aria-label={captureAction} title={captureAction}
                  aria-pressed={captureFilterApplied} aria-disabled={captureFilterDisabled} onClick={filterCapturePeriod}>
                  <CaptureFilterIcon size={16} aria-hidden="true" />
                </button>
                {undoAvailable && <button type="button" className="btn btn-ghost btn-sm"
                  aria-label="Undo capture date change" title="Undo capture date change" onClick={() => {
                    onCrossFilter(captureUndo.previous);
                    setCaptureUndo(undefined);
                    captureButton.current?.focus({ preventScroll: true });
                  }}>
                  <Undo2 size={16} aria-hidden="true" />
                </button>}
              </>
            )}
          </div>
          <div className="activity-calendar-actions">
            <button type="button" className="btn btn-ghost btn-sm" disabled={!previous}
              aria-label="Previous calendar period" onClick={() => previous && navigate(previous)}>
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!next}
              aria-label="Next calendar period" onClick={() => next && navigate(next)}>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!latest || latest === period}
              onClick={() => latest && navigate(latest)}>Latest</button>
          </div>
        </div>
        {limited && !unavailable && <p className="card-subtitle">Reimport the Lightroom catalog to include unavailable activity measures.</p>}
        {issue ? <p className="error-banner" role="alert">Unable to load calendar data.</p>
          : loading ? <p className="activity-calendar-status" role="status">Loading activity…</p>
          : unavailable ? <p className="activity-calendar-status" role="status">
            {ACTIVITIES[metric].label} data is unavailable in this snapshot. Reimport the Lightroom catalog to include it.
          </p>
          : <>
              <div className="activity-calendar-summary">
                <span aria-live="polite" data-calendar-export-text>
                  <strong>{countLabel(counts?.count ?? 0)}</strong>
                  {isDay ? hours?.rows && ` · ${knownHours} active ${knownHours === 1 ? 'hour' : 'hours'}`
                    : ` · ${(counts?.activeDays ?? 0).toLocaleString()} active ${counts?.activeDays === 1 ? 'day' : 'days'}`}
                </span>
                <span className="card-subtitle" data-calendar-export-text>
                  {ACTIVITIES[metric].summary}
                  {activityScope && <span className="activity-calendar-summary-scope"> · {activityScope}</span>}
                </span>
              </div>
              {metric === 'exports' && filters.media === 'videos' && !counts?.count && (
                <p className="card-subtitle" data-calendar-export-text>
                  The Export Calendar counts recorded still-photo exports. Choose Photos to see them.
                </p>
              )}
              {missingTools && (
                <p className="card-subtitle" data-calendar-export-text>This snapshot does not include tools by hour. Showing Country.</p>
              )}
              {breakdownNote && (!breakdownResult || breakdownResult.rows) && (
                <p className="card-subtitle" data-calendar-export-text>{breakdownNote}</p>
              )}
              {isDay ? (
                hours?.error ? <p className="error-banner" role="alert">Unable to load hourly activity.</p>
                  : loadingHours || loadingHourBreakdown ? <p className="activity-calendar-status" role="status">Loading hourly activity…</p>
                  : noHourGroups ? <p className="activity-calendar-status" data-calendar-export-text>No matching groups for {breakdownLabel} on this day.</p>
                  : hourlyChart ? (
                    <div className="activity-calendar-plot activity-calendar-hours">
                      <EChartCard title={periodLabel} option={hourlyChart.option} height={0} bare />
                      <div className="visually-hidden">
                        <table aria-label="Activity by hour">
                          <thead><tr><th scope="col">Hour</th><th scope="col">Count</th></tr></thead>
                          <tbody>{hourTotals.map(([hour, count]) => (
                            <tr key={hour}><th scope="row">{hour}</th><td>{count.toLocaleString()}</td></tr>
                          ))}</tbody>
                        </table>
                        {hourlyChart.details.length > 0 && (
                          <table aria-label={`${breakdownLabel} by hour`}>
                            <thead><tr><th scope="col">Hour</th><th scope="col">{breakdownLabel}</th><th scope="col">Count</th></tr></thead>
                            <tbody>{hourlyChart.details.map(row => (
                              <tr key={JSON.stringify([row.cell, row.label])}>
                                <td>{row.cell}</td><td>{row.label}</td><td>{row.count.toLocaleString()}</td>
                              </tr>
                            ))}</tbody>
                          </table>
                        )}
                      </div>
                    </div>
                  ) : <p className="activity-calendar-status" data-calendar-export-text>No recorded activity in this selection on this day.</p>
              ) : isMonth ? (
                <div className="activity-calendar-plot">
                  <div className="activity-calendar-weekdays" aria-hidden="true">
                    {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <span key={day} data-calendar-export-text>{day}</span>)}
                  </div>
                  <div className="activity-calendar-days">
                    {Array.from({ length: monthOffset }, (_, index) => <span key={index} aria-hidden="true" />)}
                    {children.map(renderCell)}
                    {heatmapKey}
                  </div>
                </div>
              ) : children.length ? (
                <div className={`activity-calendar-plot activity-calendar-periods${period === 'all'
                  ? ' activity-calendar-decades' : period.endsWith('s') ? ' activity-calendar-years' : ''}`}
                  style={period === 'all' ? { '--wide-decades-columns': decadesColumns } as CSSProperties : undefined}>
                  {children.map(renderCell)}
                </div>
              ) : <p className="activity-calendar-status">No recorded activity matches these filters.</p>}
              {preview && (
                <CalendarCellDetails anchor={preview.anchor} initialPoint={preview.point} theme={theme} id={tooltipId}
                  title={calendarPeriodLabel(preview.cell)} status={statusFor(preview.cell, inspectedCount)}
                  breakdownLabel={inspectedCount ? breakdownLabel : ''}
                  rows={(breakdownIndex.get(preview.cell) ?? NO_DETAILS).map(row => ({
                    label: detailLabel(row.label), count: row.count,
                  }))}
                  emptyMessage={!breakdownResult ? 'Loading breakdown…'
                    : breakdownResult.rows ? 'No breakdown recorded' : 'Unable to load breakdown'}
                  onEnter={cancelHide} onLeave={() => hidePreview(preview.anchor)} />
              )}
              {isDay && hasHourlyActivity && breakdownResult && !breakdownResult.rows && (
                <p className="card-subtitle" data-calendar-export-text>Unable to load the breakdown. Showing hourly totals.</p>
              )}
              {isDay && missingClock > 0 && <p className="card-subtitle" data-calendar-export-text>{countLabel(missingClock)} with an unknown hour</p>}
              {!isMonth && heatmapKey}
              {isMonth && activityScope && (
                <p className="card-subtitle activity-calendar-scope-note" data-calendar-export-text>{activityScope}</p>
              )}
              {calendar.missing > 0 && (
                <p className="card-subtitle" data-calendar-export-text>
                  {calendar.missing.toLocaleString()} items {metric === 'captures'
                    ? 'without a capture date' : 'without hourly history'} in this selection
                </p>
              )}
            </>}
      </div>
    </PanelCard>
  );
}

type LegendHover = { position: number; range: [number, number] };

function CalendarLegend({ colors: tc, heatmap, count, label, inline, legend, onHover }: {
  colors: ChartThemeColors;
  heatmap: ReturnType<typeof buildHeatmapScale>;
  count?: number;
  label: string;
  inline: boolean;
  legend?: LegendHover;
  onHover: (hover?: LegendHover) => void;
}) {
  const { scale, unscale, maxVal: peak } = heatmap;
  const indicator = legend?.position ?? (count === undefined ? undefined : scale(count));
  function formatValue() {
    if (!legend) return count?.toLocaleString();
    const [low, high] = legend.range;
    const value = unscale(low === 0 ? high : high === 1 ? low : legend.position);
    const prefix = low === 0 ? '< ' : high === 1 ? '> ' : '≈ ';
    return prefix + value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  const indicatorLabel = indicator === undefined ? undefined : formatValue();

  return (
    <div className="activity-calendar-key" role="group" style={{ color: tc.text }}
      aria-label={`Colour scale from zero to ${label}`}>
      {inline && indicatorLabel !== undefined && (
        <span className="activity-calendar-key-value" aria-hidden="true">{indicatorLabel}</span>
      )}
      <span data-calendar-export-text>0</span>
      <div className="activity-calendar-ramp" aria-hidden="true"
        style={{ background: `linear-gradient(to right, ${tc.heatmapRange.join(',')})` }}
        onPointerMove={event => {
          if (event.pointerType === 'touch') return;
          const { left, width } = event.currentTarget.getBoundingClientRect();
          const offset = event.clientX - left;
          const range = legendHoverRange(offset, width);
          if (range) onHover({ position: Math.max(0, Math.min(1, offset / width)), range });
        }}
        onPointerLeave={() => onHover(undefined)}
        onPointerCancel={() => onHover(undefined)}>
        {indicator !== undefined && (
          <span className="activity-calendar-indicator" style={{
            left: `${indicator * 100}%`, backgroundColor: echarts.color.lerp(indicator, tc.heatmapRange),
          }}>
            {!inline && <span>{indicatorLabel}</span>}
          </span>
        )}
      </div>
      <span data-calendar-export-text>{peak.toLocaleString()}</span>
    </div>
  );
}
