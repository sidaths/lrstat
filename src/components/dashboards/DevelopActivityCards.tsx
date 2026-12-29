import { useMemo, useState } from 'react';
import { Compass } from 'lucide-react';
import { attachActiveAxisTooltip, buildLegendOption, getThemeColors } from '../../lib/chartOptions';
import type { ChartColumn } from '../../lib/chartTable';
import { topDevelopTools, type DevelopActivity } from '../../lib/developActivity';
import { duckdbEngine } from '../../lib/duckdbEngine';
import type { EChartsOption, YAXisComponentOption } from '../../lib/echartsCore';
import { DEFAULT_EXPLORER_CONFIG } from '../../lib/explorerOptions';
import { formatEditTimeValue } from '../../lib/metricPresentation';
import { STANDARD_EDIT_GAP_SECONDS } from '../../lib/metrics';
import { formatEditDuration } from '../../lib/snapshotMeta';
import type { ExplorerChartConfig } from '../../types/photo';
import type { ChartAction } from '../ChartActions';
import { ChartTable } from '../ChartTable';
import { EChartCard } from '../EChart';
import { PanelCard, usePanelFullscreen } from '../PanelCard';
import { ChartViewOptions } from '../ChartViewSwitch';
import type { DashboardProps } from './types';
import { useDashboardQuery } from './useDashboardQuery';
import './DevelopActivityCards.css';

type Theme = DashboardProps['theme'];
type ToolSeries = ReturnType<typeof topDevelopTools>;
const TIME_VIEWS = ['By cutoff', 'By year', 'Table'] as const;
type TimeView = typeof TIME_VIEWS[number];
const TOOL_TITLE = 'Recorded Develop Tool Use by Capture Year';
const TIME_TITLE = 'Estimated Edit Time';
const YEARLY_TIME_ACTION = 'Open edit time by capture year in Chart Explorer';
const PHOTOS_FOR_YEARLY_TIME = 'Choose Photos only in Media to explore edit time by capture year.';
const YEARLY_TIME_EXPLORER: ExplorerChartConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'year', breakdownDim: 'none', metric: 'median_edit_seconds_120',
};
const CAPTURE_YEAR_COLUMN: ChartColumn<{ year: number }> = {
  id: 'year', label: 'Capture year', numeric: true, align: 'start', value: row => row.year,
};
const MEDIAN_TIME_COLUMN = {
  id: 'median', label: 'Median per measured photo', numeric: true,
  value: (row: { median: number | null }) => row.median,
  filterHint: 'Compare seconds, for example >= 60. Enter — for missing values.',
};

function photoShare(count: number | null, covered: number): string {
  if (count === null || covered === 0) return '—';
  const percent = ((count / covered) * 100).toFixed(1);
  return `${count > 0 && percent === '0.0' ? '<0.1' : percent}% (${count.toLocaleString()} / ${covered.toLocaleString()})`;
}

function ToolUseTable({ activity, tools, includeBatches, empty }: {
  activity: DevelopActivity;
  tools: ToolSeries;
  includeBatches: boolean;
  empty?: string;
}) {
  const rows = activity.years.map((year, index) => ({ ...year, index }));
  const columns: ChartColumn<(typeof rows)[number]>[] = [
    CAPTURE_YEAR_COLUMN,
    {
      id: 'covered', label: 'Photos with summaries', shortLabel: 'With summaries', numeric: true, value: row => row.covered,
      filterHint: 'Compare the number of photos with history summaries.',
    },
    ...tools.map((tool): ChartColumn<(typeof rows)[number]> => {
      const share = ({ covered, index }: (typeof rows)[number]) => {
        const count = tool.counts[index];
        return count === null || covered === 0 ? null : count / covered * 100;
      };
      return {
        id: `tool-${tool.key}`, label: tool.name, numeric: true, unit: '%', value: share,
        filterValue: row => {
          const actual = share(row);
          return actual === null || (actual > 0 && actual < 0.05) ? actual : Number(actual.toFixed(1));
        },
        filterHint: 'Compare percentages, for example >= 50%. Enter — for missing values.',
      };
    }),
  ];

  return (
    <ChartTable key={JSON.stringify([includeBatches, ...tools.map(tool => tool.key)])} label={TOOL_TITLE}
      rows={rows} columns={columns} empty={empty}
      renderRow={({ year, covered, matching, index }) => (
        <tr key={year}>
          <th scope="row">{year}</th>
          <td className="num">{covered.toLocaleString()} / {matching.toLocaleString()}</td>
          {tools.map(tool => <td className="num" key={tool.key}>{photoShare(tool.counts[index], covered)}</td>)}
        </tr>
      )}
    />
  );
}

function EditTimeTables({ activity }: { activity: DevelopActivity }) {
  const cutoffColumns: ChartColumn<DevelopActivity['timing'][number]>[] = [
    {
      id: 'cutoff', label: 'Maximum gap', shortLabel: 'Max gap', numeric: true, align: 'start', value: row => row.cutoff,
      filterHint: 'Compare the maximum gap in seconds.',
    },
    {
      id: 'total', label: 'Estimated total', numeric: true, value: row => row.total,
      filterHint: 'Compare seconds, for example >= 60. Enter — for missing values.',
    },
    MEDIAN_TIME_COLUMN,
    { id: 'measured', label: 'Photos with an estimate', shortLabel: 'With estimate', numeric: true, value: row => row.measured },
    {
      id: 'unmeasured', label: 'Photos without an estimate', shortLabel: 'Without estimate', numeric: true,
      value: row => activity.matching - row.measured,
    },
  ];
  const yearColumns: ChartColumn<DevelopActivity['years'][number]>[] = [
    CAPTURE_YEAR_COLUMN,
    MEDIAN_TIME_COLUMN,
    {
      id: 'measured', label: 'Photos with an estimate', shortLabel: 'With estimate', numeric: true, value: row => row.measured,
      filterHint: 'Compare the number of photos with a time estimate.',
    },
  ];

  return (
    <>
      <ChartTable label={TIME_TITLE} rows={activity.timing} columns={cutoffColumns}
        renderRow={({ cutoff, total, median, measured }) => (
          <tr key={cutoff}>
            <th scope="row">{cutoff} s</th>
            <td className="num">{formatEditDuration(total)}</td>
            <td className="num">{formatEditDuration(median)}</td>
            <td className="num">{measured.toLocaleString()}</td>
            <td className="num">{(activity.matching - measured).toLocaleString()}</td>
          </tr>
        )}
      />
      {activity.years.length > 0 && (
        <ChartTable label="Edit time by capture year" caption={`Edit time by capture year at ${STANDARD_EDIT_GAP_SECONDS} s`}
          rows={activity.years} columns={yearColumns}
          renderRow={({ year, median, measured, matching }) => (
            <tr key={year}>
              <th scope="row">{year}</th>
              <td className="num">{formatEditTimeValue(median)}</td>
              <td className="num">{measured.toLocaleString()} / {matching.toLocaleString()}</td>
            </tr>
          )}
        />
      )}
    </>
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
  return `${measured.toLocaleString()} of ${matching.toLocaleString()} photos with an estimate`;
}

function toolOption(activity: DevelopActivity, tools: ToolSeries, colorKeys: string[], theme: Theme): EChartsOption {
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
        details.set(JSON.stringify([String(year), tool.name]), photoShare(count, covered));
        return count === null ? null : count / covered * 100;
      }),
    })),
  };
  (option.tooltip as { formatter?: (params: unknown) => string }).formatter =
    attachActiveAxisTooltip(option, { tc, ySuffix: '%' }, false, details, true);
  return option;
}

function timeOption(activity: DevelopActivity, theme: Theme): EChartsOption {
  const tc = getThemeColors(theme);
  const { axis, secondsPerUnit } = durationAxis(Math.max(...activity.timing.map(({ total }) => total ?? 0)), theme);
  return {
    grid: { left: 62, right: 16, top: 25, bottom: 30 },
    tooltip: {
      trigger: 'item', confine: true,
      backgroundColor: tc.tooltipBg, borderColor: tc.tooltipBorder, textStyle: { color: tc.text },
      formatter: params => {
        const point = Array.isArray(params) ? params[0] : params;
        const timing = activity.timing[point.dataIndex];
        return `<b>${timing.cutoff} s maximum gap</b><br>` +
          `${formatEditDuration(timing.total)} total · ${formatEditDuration(timing.median)} median<br>` +
          measuredShare(timing.measured, activity.matching);
      },
    },
    xAxis: {
      type: 'category', data: activity.timing.map(({ cutoff }) => `${cutoff} s`),
      axisLabel: { color: tc.text }, axisLine: { lineStyle: { color: tc.axisLine } },
    },
    yAxis: axis,
    series: [{
      type: 'bar', name: 'Estimated total', barMaxWidth: 74,
      label: { show: true, position: 'top', color: tc.text, formatter: ({ dataIndex }) => formatEditDuration(activity.timing[dataIndex].total) },
      data: activity.timing.map(({ cutoff, total }) => ({
        value: total === null ? null : total / secondsPerUnit,
        itemStyle: { color: cutoff === STANDARD_EDIT_GAP_SECONDS ? tc.palette[0] : tc.muted, borderRadius: [4, 4, 0, 0] },
      })),
    }],
  };
}

function yearlyTimeOption(activity: DevelopActivity, theme: Theme): EChartsOption {
  const tc = getThemeColors(theme);
  const { axis, secondsPerUnit } = durationAxis(Math.max(0, ...activity.years.map(({ median }) => median ?? 0)), theme);
  return {
    color: [tc.palette[0]],
    grid: { left: 47, right: 14, top: 15, bottom: 30 },
    tooltip: {
      trigger: 'axis', confine: true,
      backgroundColor: tc.tooltipBg, borderColor: tc.tooltipBorder, textStyle: { color: tc.text },
      formatter: params => {
        const point = Array.isArray(params) ? params[0] : params;
        const year = activity.years[point?.dataIndex];
        if (!year) return '';
        return `<b>${year.year} capture year</b><br>${formatEditDuration(year.median)} median per measured photo<br>` +
          measuredShare(year.measured, year.matching);
      },
    },
    xAxis: {
      type: 'category', data: activity.years.map(({ year }) => String(year)),
      axisLabel: { color: tc.text, hideOverlap: true },
      axisLine: { lineStyle: { color: tc.axisLine } },
    },
    yAxis: axis,
    series: [{
      type: 'bar', name: 'Median per measured photo', barMaxWidth: 32,
      itemStyle: { borderRadius: [3, 3, 0, 0] },
      data: activity.years.map(({ median }) => median === null ? null : median / secondsPerUnit),
    }],
  };
}

interface ActivityCardProps {
  activity: DevelopActivity;
  theme: Theme;
}

function ToolUseCard({ activity, theme, table, setTable, includeBatches, setIncludeBatches }: ActivityCardProps & {
  table: boolean;
  setTable: (value: boolean) => void;
  includeBatches: boolean;
  setIncludeBatches: (value: boolean) => void;
}) {
  const fullscreen = usePanelFullscreen();
  const ranked = useMemo(() => {
    const outside = topDevelopTools(activity, false, 6);
    const including = topDevelopTools(activity, true, 6);
    const colorKeys = Array.from(new Set([...outside, ...including].map(tool => tool.key))).sort();
    return { outside, including, colorKeys };
  }, [activity]);
  const tools = includeBatches ? ranked.including : ranked.outside;
  const option = useMemo(() => toolOption(activity, tools, ranked.colorKeys, theme), [activity, tools, ranked, theme]);
  const scope = tools.length > 0 ? `Top ${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}` : 'Tool use';
  const subtitle = `${scope} as a share of photos with history summaries in each capture year. ` +
    `${activity.covered.toLocaleString()} of ${activity.matching.toLocaleString()} photos have summaries.` +
    (activity.undated ? ` ${activity.undated.toLocaleString()} lack a capture year.` : '');
  const card = {
    className: `${table ? 'col-12' : 'col-6'} develop-activity-card`, title: TOOL_TITLE, fullscreen, subtitle,
    viewControl: <ChartViewOptions ariaLabel="Tool use view" views={{ labels: ['Chart', 'Table'], active: table ? 1 : 0 }}
      onSelect={index => setTable(index === 1)} />,
    headerRight: (
      <label className="develop-activity-checkbox">
        <input type="checkbox" checked={includeBatches} onChange={event => setIncludeBatches(event.target.checked)} />
        Include likely batches
      </label>
    ),
  };
  const emptyMessage = !activity.years.some(year => year.covered) ? 'No photos with a capture year and a history summary.'
    : tools.length === 0 ? 'No recognized tool use for this selection.' : undefined;

  return (
    <PanelCard {...card}>
      {table ? (
        <ToolUseTable activity={activity} tools={tools} includeBatches={includeBatches} empty={emptyMessage} />
      ) : (
        <EChartCard bare title={TOOL_TITLE} fullscreen={fullscreen} option={option} emptyMessage={emptyMessage} height={300} />
      )}
      {table && activity.years.length > 0 && emptyMessage && <p className="card-subtitle">{emptyMessage}</p>}
    </PanelCard>
  );
}

function EditTimeCard({ activity, theme, view, setView, photosOnly, onOpenInExplorer }: ActivityCardProps & Pick<DashboardProps, 'onOpenInExplorer'> & {
  view: TimeView;
  setView: (value: TimeView) => void;
  photosOnly: boolean;
}) {
  const fullscreen = usePanelFullscreen();
  const yearly = view === 'By year';
  const option = useMemo(() => yearly ? yearlyTimeOption(activity, theme) : timeOption(activity, theme), [activity, theme, yearly]);
  const standard = activity.timing.find(timing => timing.cutoff === STANDARD_EDIT_GAP_SECONDS)!;
  const canExploreYearly = view === 'Table' && activity.years.length > 0;
  const subtitle = (
    <>
      <strong>{standard.median === null ? 'Median unavailable' : `${formatEditDuration(standard.median)} median per measured photo`}</strong>
      {` at the ${STANDARD_EDIT_GAP_SECONDS} s cutoff. ${measuredShare(standard.measured, activity.matching)}.`}
      {yearly ? ' Grouped by capture year.' : ' Gaps between tool actions can include idle time.'}
      {canExploreYearly && !photosOnly && ` ${PHOTOS_FOR_YEARLY_TIME}`}
    </>
  );
  const card = {
    className: `${view === 'Table' ? 'col-12' : 'col-6'} develop-activity-card`, title: TIME_TITLE, fullscreen, subtitle,
    viewControl: <ChartViewOptions ariaLabel="Edit time view" views={{ labels: TIME_VIEWS, active: TIME_VIEWS.indexOf(view) }}
      onSelect={index => setView(TIME_VIEWS[index])} />,
  };
  const emptyMessage = yearly
    ? (activity.years.some(year => year.measured) ? undefined : 'No edit time estimates for dated photos.')
    : (activity.timing.some(cutoff => cutoff.measured) ? undefined : 'No recorded gaps between eligible tool actions.');
  const actions: ChartAction[] = canExploreYearly ? [{
    id: 'explorer', icon: Compass, label: YEARLY_TIME_ACTION, disabled: !photosOnly,
    tooltip: photosOnly ? YEARLY_TIME_ACTION : PHOTOS_FOR_YEARLY_TIME,
    run: () => onOpenInExplorer(YEARLY_TIME_EXPLORER),
  }] : [];

  return (
    <PanelCard {...card} actions={actions}>
      {view === 'Table' ? (
        <EditTimeTables activity={activity} />
      ) : (
        <EChartCard bare title={TIME_TITLE} fullscreen={fullscreen} option={option} height={300} emptyMessage={emptyMessage} />
      )}
    </PanelCard>
  );
}

const loadDevelopActivity = (filters: DashboardProps['filters']) => duckdbEngine.queryDevelopActivity(filters);

export function DevelopActivityCards({ filters, theme, onOpenInExplorer }: Pick<DashboardProps, 'filters' | 'theme' | 'onOpenInExplorer'>) {
  const [toolTable, setToolTable] = useState(false);
  const [timeView, setTimeView] = useState<TimeView>('By cutoff');
  const [includeBatches, setIncludeBatches] = useState(false);
  const { data: activity, loading, failed } = useDashboardQuery(filters, loadDevelopActivity, filters.media !== 'videos');
  if (filters.media !== 'videos' && activity?.covered) {
    return (
      <>
        <ToolUseCard activity={activity} theme={theme} table={toolTable} setTable={setToolTable}
          includeBatches={includeBatches} setIncludeBatches={setIncludeBatches} />
        <EditTimeCard activity={activity} theme={theme} view={timeView} setView={setTimeView}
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
