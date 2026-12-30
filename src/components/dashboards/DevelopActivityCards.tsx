import { useMemo, useState } from 'react';
import { Compass } from 'lucide-react';
import { attachActiveAxisTooltip, buildLegendOption, getThemeColors } from '../../lib/chartOptions';
import type { ChartColumn } from '../../lib/chartTable';
import { developToolUseFromActivity, topDevelopToolUse, type DevelopActivity } from '../../lib/developActivity';
import { developToolUseMessage, developToolUseSummary, formatToolUseShare, type DevelopToolColumns } from '../../lib/developToolTable';
import { duckdbEngine } from '../../lib/duckdbEngine';
import type { EChartsOption, YAXisComponentOption } from '../../lib/echartsCore';
import { DEFAULT_EXPLORER_CONFIG, DEVELOP_TOOL_TABLE_CONFIG, DEVELOP_TOOL_TABLE_TITLE } from '../../lib/explorerOptions';
import { formatEditTimeValue } from '../../lib/metricPresentation';
import { STANDARD_EDIT_GAP_SECONDS } from '../../lib/metrics';
import { formatEditDuration } from '../../lib/snapshotMeta';
import type { ExplorerChartConfig } from '../../types/photo';
import type { ChartAction } from '../ChartActions';
import { ChartTable } from '../ChartTable';
import { DevelopToolBatchToggle, DevelopToolTable } from '../DevelopToolTable';
import { EChartCard } from '../EChart';
import { PanelCard, usePanelFullscreen } from '../PanelCard';
import { ChartViewOptions } from '../ChartViewSwitch';
import type { DashboardProps } from './types';
import { useDashboardQuery } from './useDashboardQuery';
import './DevelopActivityCards.css';

type Theme = DashboardProps['theme'];
const TIME_VIEWS = ['Edit year', 'Capture year', 'Table'] as const;
type TimeView = typeof TIME_VIEWS[number];
const TOOL_TITLE = DEVELOP_TOOL_TABLE_TITLE;
const TIME_TITLE = 'Estimated Edit Time';
const PHOTOS_FOR_CAPTURE_TIME = 'Choose Photos only in Media to explore edit time by capture year.';
const YEARLY_TIME_CHART: ExplorerChartConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'year', breakdownDim: 'none', metric: 'total_edit_seconds',
};
const YEARLY_TIME_TABLE: ExplorerChartConfig = {
  ...YEARLY_TIME_CHART, chartType: 'table', metric: 'median_edit_seconds_120',
  tableColumns: ['median_edit_seconds_120', 'total_edit_seconds', 'edit_estimate_count'],
};
type CaptureYear = DevelopActivity['years'][number];
const CAPTURE_TIME_COLUMNS: ChartColumn<CaptureYear>[] = [
  { id: 'year', label: 'Capture year', numeric: true, align: 'start', value: row => row.year },
  {
    id: 'median', label: 'Median per measured photo', shortLabel: 'Median per photo', numeric: true, unit: 's',
    value: row => row.median,
  },
  { id: 'total', label: 'Total edit time', numeric: true, unit: 's', value: row => row.total },
  {
    id: 'measured', label: 'Photos with an estimate', shortLabel: 'With estimate', numeric: true, value: row => row.measured,
    filterHint: 'Compare the number of photos with a time estimate.',
  },
];

function EditTimeByYearTable({ activity }: { activity: DevelopActivity }) {
  return (
    <ChartTable className="chart-table-sticky-group" label="Edit time by capture year"
      rows={activity.years} columns={CAPTURE_TIME_COLUMNS} empty="No photos with a capture year."
      renderRow={({ year, median, total, measured, matching }) => (
        <tr key={year}>
          <th scope="row">{year}</th>
          <td className="num">{formatEditTimeValue(median)}</td>
          <td className="num">{formatEditTimeValue(total)}</td>
          <td className="num">{measured.toLocaleString()} / {matching.toLocaleString()}</td>
        </tr>
      )}
    />
  );
}

function durationAxis(maxSeconds: number, theme: Theme) {
  const tc = getThemeColors(theme);
  const secondsPerUnit = maxSeconds >= 3600 ? 3600 : maxSeconds >= 60 ? 60 : 1;
  const axis: YAXisComponentOption = {
    type: 'value', min: 0, splitNumber: 4,
    axisLabel: {
      color: tc.text,
      formatter: value => value === 0 ? '0s'
        : formatEditDuration(value * secondsPerUnit).replace(/\.0s$/, 's').replace(/ 0[ms]$/, ''),
    },
    splitLine: { lineStyle: { color: tc.splitLine } },
  };
  return { axis, secondsPerUnit };
}

function measuredShare(measured: number, matching: number): string {
  return `${measured.toLocaleString()} of ${matching.toLocaleString()} ${matching === 1 ? 'photo' : 'photos'} with an estimate`;
}

function toolOption(activity: DevelopActivity, tools: DevelopToolColumns, colorKeys: string[], theme: Theme): EChartsOption {
  const tc = getThemeColors(theme);
  const details = new Map<string, string>();
  const coveredByYear = new Map(activity.years.map(year => [year.year, year.covered]));
  const maxShare = activity.tools.reduce((max, usage) => {
    const covered = coveredByYear.get(usage.year) ?? 0;
    return covered ? Math.max(max, usage.includingBatches / covered * 100) : max;
  }, 10);
  const option: EChartsOption = {
    color: tc.palette,
    grid: { left: 45, right: 14, top: 15, bottom: 30 },
    legend: buildLegendOption(tools.map(tool => tool.name), tc),
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: tc.tooltipBg,
      borderColor: tc.tooltipBorder,
      textStyle: { color: tc.text },
    },
    xAxis: {
      type: 'category',
      data: activity.years.map(({ year }) => String(year)),
      axisLabel: { color: tc.text, hideOverlap: true },
      axisLine: { lineStyle: { color: tc.axisLine } },
    },
    yAxis: {
      type: 'value', min: 0, max: Math.min(100, Math.ceil(maxShare / 10) * 10),
      axisLabel: { color: tc.text, formatter: '{value}%' },
      splitLine: { lineStyle: { color: tc.splitLine } },
    },
    series: tools.map(tool => ({
      type: 'line', name: tool.name, symbolSize: 6, triggerEvent: true,
      itemStyle: { color: tc.palette[colorKeys.indexOf(tool.key)] },
      emphasis: { focus: 'series', lineStyle: { width: 'bolder' } },
      data: activity.years.map(({ year, covered }, index) => {
        const count = tool.counts[index];
        details.set(JSON.stringify([String(year), tool.name]), formatToolUseShare(count, covered));
        return count === null ? null : count / covered * 100;
      }),
    })),
  };
  (option.tooltip as { formatter?: (params: unknown) => string }).formatter =
    attachActiveAxisTooltip(option, { tc, ySuffix: '%' }, false, details, true);
  return option;
}

type TimeYear = Pick<CaptureYear, 'year' | 'total' | 'median' | 'measured'> & { matching?: number };

function yearlyTimeOption(years: readonly TimeYear[], editYear: boolean, theme: Theme): EChartsOption {
  const tc = getThemeColors(theme);
  const { axis, secondsPerUnit } = durationAxis(Math.max(0, ...years.map(({ total }) => total ?? 0)), theme);
  return {
    color: [tc.palette[0]],
    grid: { left: 62, right: 14, top: 15, bottom: 30 },
    tooltip: {
      trigger: 'axis', confine: true,
      backgroundColor: tc.tooltipBg, borderColor: tc.tooltipBorder, textStyle: { color: tc.text },
      formatter: params => {
        const point = Array.isArray(params) ? params[0] : params;
        const year = years[point?.dataIndex];
        if (!year) return '';
        const coverage = year.matching === undefined
          ? `${year.measured.toLocaleString()} ${year.measured === 1 ? 'photo' : 'photos'} with an estimate`
          : measuredShare(year.measured, year.matching);
        return `<b>${year.year} ${editYear ? 'edit year (UTC)' : 'capture year'}</b><br>` +
          `${formatEditTimeValue(year.total)} total<br>${formatEditTimeValue(year.median)} median per measured photo<br>${coverage}`;
      },
    },
    xAxis: {
      type: 'category', data: years.map(({ year }) => String(year)),
      axisLabel: { color: tc.text, hideOverlap: true },
      axisLine: { lineStyle: { color: tc.axisLine } },
    },
    yAxis: axis,
    series: [{
      type: 'bar', name: 'Total edit time', barMaxWidth: 32, barMinHeight: 1,
      itemStyle: { borderRadius: [3, 3, 0, 0] },
      data: years.map(({ total }) => total === null ? null : total / secondsPerUnit),
    }],
  };
}

interface ActivityCardProps {
  activity: DevelopActivity;
  theme: Theme;
}

function ToolUseCard({ activity, theme, table, setTable, includeBatches, setIncludeBatches, onOpenInExplorer }:
  ActivityCardProps & Pick<DashboardProps, 'onOpenInExplorer'> & {
  table: boolean;
  setTable: (value: boolean) => void;
  includeBatches: boolean;
  setIncludeBatches: (value: boolean) => void;
}) {
  const fullscreen = usePanelFullscreen();
  const data = useMemo(() => developToolUseFromActivity(activity), [activity]);
  const ranked = useMemo(() => {
    const outside = topDevelopToolUse(data, false);
    const including = topDevelopToolUse(data, true);
    const colorKeys = Array.from(new Set([...outside, ...including].map(tool => tool.key))).sort();
    return { outside, including, colorKeys };
  }, [data]);
  const tools = includeBatches ? ranked.including : ranked.outside;
  const option = useMemo(() => toolOption(activity, tools, ranked.colorKeys, theme), [activity, tools, ranked, theme]);
  const subtitle = developToolUseSummary(data, tools, 'year', true);
  const card = {
    className: 'col-6 develop-activity-card', title: TOOL_TITLE, fullscreen, subtitle,
    viewControl: <ChartViewOptions ariaLabel="Tool use view" views={{ labels: ['Chart', 'Table'], active: table ? 1 : 0 }}
      onSelect={index => setTable(index === 1)} />,
    headerRight: <DevelopToolBatchToggle checked={includeBatches} onChange={setIncludeBatches} />,
    onOpenInExplorer: table ? () => onOpenInExplorer({
      ...DEVELOP_TOOL_TABLE_CONFIG, ...(includeBatches && { includeLikelyBatches: true }),
    }) : undefined,
  };
  const emptyMessage = developToolUseMessage(data, tools, 'year', true, 'photos');

  return (
    <PanelCard {...card}>
      {table ? (
        <DevelopToolTable data={data} tools={tools} dimension="year" label={TOOL_TITLE}
          includeBatches={includeBatches} empty={emptyMessage} />
      ) : (
        <EChartCard bare title={TOOL_TITLE} fullscreen={fullscreen} option={option} emptyMessage={emptyMessage} height={300} />
      )}
    </PanelCard>
  );
}

function EditTimeCard({ activity, theme, view, setView, photosOnly, onOpenInExplorer }: ActivityCardProps & Pick<DashboardProps, 'onOpenInExplorer'> & {
  view: TimeView;
  setView: (value: TimeView) => void;
  photosOnly: boolean;
}) {
  const fullscreen = usePanelFullscreen();
  const editYear = view === 'Edit year';
  const table = view === 'Table';
  const years = editYear ? activity.editYears : activity.years;
  const option = useMemo(() => yearlyTimeOption(years ?? [], editYear, theme), [years, editYear, theme]);
  const hasEstimates = years?.some(year => year.measured > 0) ?? false;
  const canExplore = table ? activity.years.length > 0 : hasEstimates;
  const explorerDisabled = !editYear && !photosOnly;
  const { median, measured } = activity.timing;
  const overallMedian = median === null ? 'Median unavailable.' : `${formatEditTimeValue(median)} median per measured photo.`;
  const heading = editYear ? 'Total by edit year (UTC).' : table ? overallMedian : 'Total by capture year.';
  const scope = editYear ? 'Date filters apply to capture dates.' : `${measuredShare(measured, activity.matching)}.`;
  const subtitle = (
    <>
      <strong>{heading}</strong>
      {` ${scope} Gaps up to ${STANDARD_EDIT_GAP_SECONDS} s can include idle time.`}
      {canExplore && explorerDisabled && ` ${PHOTOS_FOR_CAPTURE_TIME}`}
    </>
  );
  const card = {
    className: 'col-6 develop-activity-card', title: TIME_TITLE, fullscreen, subtitle,
    viewControl: <ChartViewOptions ariaLabel="Edit time view" views={{ labels: TIME_VIEWS, active: TIME_VIEWS.indexOf(view) }}
      onSelect={index => setView(TIME_VIEWS[index])} />,
  };
  const emptyMessage = years === null ? 'Reimport the Lightroom catalog to add estimates by edit year.'
    : hasEstimates ? undefined
      : editYear ? 'No recorded gaps between eligible tool actions.' : 'No edit time estimates for dated photos.';
  const actionLabel = `Open edit time by ${editYear ? 'edit' : 'capture'} year in Chart Explorer`;
  const actions: ChartAction[] = canExplore ? [{
    id: 'explorer', icon: Compass, label: actionLabel, disabled: explorerDisabled,
    tooltip: explorerDisabled ? PHOTOS_FOR_CAPTURE_TIME : undefined,
    run: () => onOpenInExplorer(table ? YEARLY_TIME_TABLE : {
      ...YEARLY_TIME_CHART, xDim: editYear ? 'edit_year' : 'year',
    }),
  }] : [];

  return (
    <PanelCard {...card} actions={actions}>
      {table ? (
        <EditTimeByYearTable activity={activity} />
      ) : (
        <EChartCard bare title={TIME_TITLE} fullscreen={fullscreen} option={option} height={300} emptyMessage={emptyMessage} />
      )}
    </PanelCard>
  );
}

const loadDevelopActivity = (filters: DashboardProps['filters']) => duckdbEngine.queryDevelopActivity(filters);

export function DevelopActivityCards({ filters, theme, onOpenInExplorer }: Pick<DashboardProps, 'filters' | 'theme' | 'onOpenInExplorer'>) {
  const [toolTable, setToolTable] = useState(false);
  const [timeView, setTimeView] = useState<TimeView>();
  const [includeBatches, setIncludeBatches] = useState(false);
  const { data: activity, loading, failed } = useDashboardQuery(filters, loadDevelopActivity, filters.media !== 'videos');
  if (filters.media !== 'videos' && activity?.covered) {
    return (
      <>
        <ToolUseCard activity={activity} theme={theme} table={toolTable} setTable={setToolTable}
          includeBatches={includeBatches} setIncludeBatches={setIncludeBatches} onOpenInExplorer={onOpenInExplorer} />
        <EditTimeCard activity={activity} theme={theme} view={timeView ?? (activity.editYears === null ? 'Capture year' : 'Edit year')}
          setView={setTimeView}
          photosOnly={filters.media === 'photos'} onOpenInExplorer={onOpenInExplorer} />
      </>
    );
  }

  const message = filters.media === 'videos' ? 'Recorded Develop activity covers still photos.'
    : loading ? 'Loading Develop history…'
    : failed ? 'Could not load Develop history.'
    : activity?.matching === 0 ? 'No still photos match the current filters.'
    : activity ? 'No history summaries are available for the matching photos.'
    : 'Reimport the Lightroom catalog to add Develop tool activity and edit time estimates to this snapshot.';
  return (
    <section className="card col-12" aria-label="Recorded Develop Activity">
      <h3 className="card-title">Recorded Develop Activity</h3>
      <p className="card-subtitle" role="status">{message}</p>
    </section>
  );
}
