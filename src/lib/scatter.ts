import type { ExplorerChartConfig, MediaFilter, MetricKey, ResolvedTheme } from '../types/photo';
import { getThemeColors, mapTooltipStyle } from './chartOptions';
import type { ExplorerRow } from './duckdbEngine';
import { echarts, type EChartsOption } from './echartsCore';
import { countUnit, metricLabel } from './metricPresentation';
import { METRIC_DEFINITIONS } from './metrics';

export function isCropComparison(config: ExplorerChartConfig) {
  return config.metric === 'crop_rate' && config.yMetric === 'avg_frame_retained_pct';
}

export function hasScatterPoint(row: ExplorerRow): row is ExplorerRow & { metric_val: number; metric_y_val: number } {
  return Number.isFinite(row.metric_val) && Number.isFinite(row.metric_y_val);
}

// The Lightroom importer detects crops from the retained area itself.
// Only a snapshot with independently recorded flags can have a shortfall.
export function cropMeasurementDetail({ measured_crops, cropped_count }: ExplorerRow): string {
  if (measured_crops === undefined || cropped_count === undefined || measured_crops >= cropped_count) return '';
  return `${measured_crops.toLocaleString()} of ${cropped_count.toLocaleString()} crops measured`;
}

export function scatterCoverageNote(config: ExplorerChartConfig, rows: readonly ExplorerRow[]): string {
  const retention = config.metric === 'avg_frame_retained_pct' || config.yMetric === 'avg_frame_retained_pct';
  const caveat = retention && rows.some(cropMeasurementDetail) ? 'Frame retention uses measured crops only.' : '';
  if (config.scatterView === 'table') return caveat;
  const omitted = rows.length - rows.filter(hasScatterPoint).length;
  if (omitted === 0) return caveat;
  const groups = `${omitted.toLocaleString()} of ${rows.length.toLocaleString()} ${rows.length === 1 ? 'group' : 'groups'}`;
  // A group without crops has no retention average, even with complete data.
  const reason = isCropComparison(config) ? `Frame retention unavailable for ${groups}` : `${groups} missing a measurement`;
  return [caveat, `${reason}. The table includes all groups.`].filter(Boolean).join(' ');
}

export function scatterSummary(config: ExplorerChartConfig, rows: readonly ExplorerRow[], media: MediaFilter) {
  const count = rows.length.toLocaleString();
  const groups = rows.length === 1 ? 'group' : 'groups';
  const limited = config.topMode !== 'all' && rows.length === config.topN;
  const ranked = limited ? `Top ${count} ${groups}` : `${count} ${groups}`;
  const minimum = config.minGroupSize ?? 1;
  return [
    config.scatterRank === 'cropped' ? `${ranked} by cropped count` : ranked,
    minimum > 1 ? `At least ${minimum.toLocaleString()} ${countUnit(config, media)} per group` : '',
    scatterCoverageNote(config, rows),
  ].filter(Boolean).join(' · ');
}

export function formatScatterValue(metric: MetricKey, value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Unavailable';
  const { decimalPlaces, unit } = METRIC_DEFINITIONS[metric];
  const number = value.toLocaleString(undefined, {
    maximumFractionDigits: decimalPlaces ?? (unit === '%' || unit === 'MB' ? 2 : 0),
    minimumFractionDigits: metric === 'crop_rate' || metric === 'avg_frame_retained_pct' ? 1 : 0,
  });
  switch (unit) {
    case '%': case '×': return `${number}${unit}`;
    case 'f/': return `f/${number}`;
    case 'mm': case 'MP': case 'MB': case 's': return `${number} ${unit}`;
    default: return number;
  }
}

export function scatterAxisCoverage(
  config: ExplorerChartConfig, row: ExplorerRow, axis: 'x' | 'y', media: MediaFilter
): string {
  const metric = axis === 'x' ? config.metric : config.yMetric ?? 'count';
  const eligible = axis === 'x' ? row.eligible_count : row.eligible_y_count;
  const denominator = axis === 'x' ? row.denominator_count : row.denominator_y_count;
  const entries = (denominator ?? row.row_count).toLocaleString();
  const unit = countUnit({ ...config, metric }, media);
  if (metric === 'crop_rate') return `${row.cropped_count?.toLocaleString() ?? '0'} of ${entries} ${unit} cropped`;
  if (metric === 'avg_frame_retained_pct') return cropMeasurementDetail(row);
  if (metric === 'recorded_export_rate' && eligible !== undefined) {
    return `${eligible.toLocaleString()} of ${entries} ${unit} with a recorded export`;
  }
  if (eligible !== undefined) return `${eligible.toLocaleString()} of ${entries} ${unit} ${metric === 'distinct_days' ? 'dated' : 'measured'}`;
  if (denominator !== undefined) return `${denominator.toLocaleString()} ${unit} in group`;
  return '';
}

interface ScatterPoint {
  value: [number, number];
  groups: ExplorerRow[];
}

function scatterPoints(rows: readonly ExplorerRow[]): ScatterPoint[] {
  const points = new Map<string, ScatterPoint>();
  for (const row of rows) {
    if (!hasScatterPoint(row)) continue;
    const { metric_val: x, metric_y_val: y } = row;
    const key = `${x},${y}`;
    const point = points.get(key);
    if (point) point.groups.push(row);
    else points.set(key, { value: [x, y], groups: [row] });
  }
  return [...points.values()];
}

export function buildScatterOption(
  config: ExplorerChartConfig, rows: readonly ExplorerRow[], theme: ResolvedTheme, media: MediaFilter = 'photos'
): EChartsOption {
  const yMetric = config.yMetric ?? 'count';
  const points = scatterPoints(rows);
  const tc = getThemeColors(theme);
  const percentageLabel = (label: string) => label.replace(/ \(%\)$/, '');
  const xLabel = percentageLabel(metricLabel(config, media, true));
  const yLabel = percentageLabel(metricLabel({ ...config, metric: yMetric }, media, true));
  const axis = (metric: MetricKey, name: string, nameGap: number) => {
    const { unit, decimalPlaces } = METRIC_DEFINITIONS[metric];
    const compactTick = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
    const exactTick = new Intl.NumberFormat(undefined, { maximumFractionDigits: decimalPlaces ?? 2 });
    return {
      type: 'value' as const, scale: true, splitNumber: 5, name,
      nameLocation: 'middle' as const, nameGap,
      ...(unit === 'entries' || unit === 'days' ? { minInterval: 1 } : {}),
      nameTextStyle: { color: tc.text, fontSize: 12 },
      axisLine: { show: true, onZero: false, lineStyle: { color: tc.axisLine } },
      axisTick: { show: true, lineStyle: { color: tc.axisLine } },
      splitLine: { show: true, lineStyle: { color: tc.splitLine } },
      axisLabel: {
        color: tc.muted, hideOverlap: true,
        formatter(value: number) {
          const text = Math.abs(value) >= 100_000 ? compactTick.format(value) : exactTick.format(value);
          switch (unit) {
            case '%': case '×': return `${text}${unit}`;
            case 'f/': return `f/${text}`;
            case 'mm': case 'MP': return `${text} ${unit}`;
            default: return text;
          }
        },
      },
    };
  };
  const unit = countUnit(config, media);
  const escape = echarts.format.encodeHTML;
  const detail = (text: string) => text && `<div style="opacity:.8;font-size:12px">${escape(text)}</div>`;
  return {
    animation: false,
    grid: { left: 80, right: 25, top: 22, bottom: 56 },
    xAxis: axis(config.metric, xLabel, 31),
    yAxis: axis(yMetric, yLabel, 62),
    tooltip: {
      ...mapTooltipStyle(tc), confine: true,
      extraCssText: `${tc.tooltipShadow}max-width:min(320px, 75vw);white-space:normal;`,
      formatter(params) {
        const point = points[Array.isArray(params) ? params[0]?.dataIndex : params.dataIndex];
        if (!point) return '';
        const [x, y] = point.value;
        const xValue = `<div>${escape(xLabel)} · <b>${escape(formatScatterValue(config.metric, x))}</b></div>`;
        const yValue = `<div>${escape(yLabel)} · <b>${escape(formatScatterValue(yMetric, y))}</b></div>`;
        const shown = point.groups.slice(0, 5);
        const details = shown.map(group => {
          const name = `<div><b>${escape(group.x_val)}</b></div>`;
          const xCount = scatterAxisCoverage(config, group, 'x', media);
          const yCount = scatterAxisCoverage(config, group, 'y', media);
          const shared = xCount === yCount;
          const summary = shared ? detail(xCount || `${group.row_count.toLocaleString()} ${unit} in group`) : '';
          if (point.groups.length === 1) {
            const values = shared ? xValue + yValue : xValue + detail(xCount) + yValue + detail(yCount);
            return name + summary + `<div style="margin-top:5px">${values}</div>`;
          }
          // Coincident points share coordinates, but each group has its own coverage.
          if (shared) return name + summary;
          return name + detail(xCount && `${xLabel} · ${xCount}`) + detail(yCount && `${yLabel} · ${yCount}`);
        });
        if (point.groups.length === 1) return details[0];
        const more = point.groups.length > shown.length ? ` · Showing ${shown.length}` : '';
        return `<b>${point.groups.length.toLocaleString()} overlapping groups</b>${xValue}${yValue}` +
          details.map(detail => `<div style="margin-top:5px">${detail}</div>`).join('') +
          `<div style="margin-top:5px">See the table for all groups${more}.</div>`;
      },
    },
    series: [{
      type: 'scatter',
      clip: false,
      itemStyle: { color: tc.palette[1], opacity: 0.84, borderColor: tc.surface, borderWidth: 1 },
      emphasis: { scale: 1.18 },
      data: points.map(({ value, groups }) => ({
        value,
        name: groups.length === 1 ? groups[0].x_val : '',
        symbolSize: groups.length === 1 ? 12 : (groups.length < 100 ? 23 : 31),
        ...(groups.length > 1 ? { label: {
          show: true, formatter: groups.length < 1000 ? String(groups.length) : '999+',
          color: tc.surface, fontWeight: 700, fontSize: 10,
        } } : {}),
      })),
    }],
  };
}
