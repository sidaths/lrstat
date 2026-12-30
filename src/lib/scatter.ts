import type { ExplorerChartConfig, MediaFilter, MetricKey, ResolvedTheme } from '../types/photo';
import { editTimeAxis, getThemeColors, mapTooltipStyle } from './chartOptions';
import type { ExplorerRow } from './duckdbEngine';
import { echarts, type EChartsOption } from './echartsCore';
import { formatStorageMb, formatStorageTick } from './fileSize';
import { countUnit, formatEditTimeValue, metricLabel, populationDetail } from './metricPresentation';
import { isEditTimeMetric, METRIC_DEFINITIONS } from './metrics';

export function isCropComparison(config: ExplorerChartConfig) {
  return config.metric === 'crop_rate' && config.yMetric === 'avg_frame_retained_pct';
}

function isLensCropComparison(config: ExplorerChartConfig) {
  return config.xDim === 'lens' && isCropComparison(config);
}

export function scatterBubbleNote(config: ExplorerChartConfig, media: MediaFilter): string {
  if (config.scatterView === 'table' || !isLensCropComparison(config)) return '';
  return `Size = matching ${countUnit(config, media)} · Unique extremes ↑ highest crop rate, ↓ lowest frame retention`;
}

export function hasScatterPoint(row: ExplorerRow): row is ExplorerRow & { metric_val: number; metric_y_val: number } {
  return Number.isFinite(row.metric_val) && Number.isFinite(row.metric_y_val);
}

// The Lightroom importer detects crops from the retained area itself.
// Only a snapshot with independently recorded flags can have a shortfall.
export function cropMeasurementDetail(row: ExplorerRow): string {
  const gap = cropMeasurementGap(row);
  return gap ? `${gap.measured.toLocaleString()} of ${gap.cropped.toLocaleString()} crops measured` : '';
}

function cropMeasurementGap({ measured_crops, cropped_count }: ExplorerRow) {
  if (measured_crops === undefined || cropped_count === undefined || measured_crops >= cropped_count) return;
  return { measured: measured_crops, cropped: cropped_count };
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
  const flagsOnly = config.metric === 'pick_share_of_flags' || config.yMetric === 'pick_share_of_flags';
  return [
    config.scatterRank === 'cropped' ? `${ranked} by cropped count` : ranked,
    minimum > 1 ? `At least ${minimum.toLocaleString()} ${flagsOnly ? 'flagged ' : ''}${countUnit(config, media)} per group` : '',
    scatterCoverageNote(config, rows),
    rows.some(hasScatterPoint) ? scatterBubbleNote(config, media) : '',
  ].filter(Boolean).join(' · ');
}

export function formatScatterValue(metric: MetricKey, value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Unavailable';
  const { decimalPlaces, unit } = METRIC_DEFINITIONS[metric];
  if (unit === 's') return formatEditTimeValue(value);
  if (unit === 'MB') return formatStorageMb(value);
  const number = value.toLocaleString(undefined, {
    maximumFractionDigits: decimalPlaces ?? (unit === '%' ? 2 : 0),
    minimumFractionDigits: metric === 'crop_rate' || metric === 'avg_frame_retained_pct' ? 1 : 0,
  });
  switch (unit) {
    case '%': case '×': return `${number}${unit}`;
    case 'f/': return `f/${number}`;
    case 'mm': case 'MP': return `${number} ${unit}`;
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
  if (isEditTimeMetric(metric) || METRIC_DEFINITIONS[metric].kind === 'per_day' ||
      metric === 'flag_coverage' || metric === 'pick_share_of_flags') {
    return populationDetail({ ...config, metric }, {
      row_count: row.row_count, eligible_count: eligible, denominator_count: denominator,
    }, media);
  }
  if (eligible !== undefined) return `${eligible.toLocaleString()} of ${entries} ${unit} ${metric === 'distinct_days' ? 'dated' : 'measured'}`;
  if (denominator !== undefined) return `${denominator.toLocaleString()} ${unit} in group`;
  return '';
}

export function scatterAxisCoverageCount(config: ExplorerChartConfig, row: ExplorerRow, axis: 'x' | 'y'): number | null {
  const metric = axis === 'x' ? config.metric : config.yMetric ?? 'count';
  if (metric === 'crop_rate') return row.cropped_count ?? 0;
  if (metric === 'avg_frame_retained_pct') return cropMeasurementGap(row)?.measured ?? null;
  return axis === 'x' ? row.eligible_count ?? row.denominator_count ?? null
    : row.eligible_y_count ?? row.denominator_y_count ?? null;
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

function uniqueExtreme(points: ScatterPoint[], axis: 0 | 1, direction: 1 | -1) {
  let best = -Infinity;
  let winner: ScatterPoint | undefined;
  for (const point of points) {
    const value = direction * point.value[axis];
    if (value > best) {
      best = value;
      winner = point.groups.length === 1 ? point : undefined;
    } else if (value === best) {
      winner = undefined;
    }
  }
  return winner;
}

function lensCropBubbles(points: ScatterPoint[]) {
  // All groups are disjoint lenses. Exact coincidences retain one hit target
  // and the bubble represents all matching entries at that position.
  const counts = points.map(point => point.groups.reduce((sum, group) => sum + group.row_count, 0));
  const maximum = counts.reduce((largest, count) => Math.max(largest, count), 1);
  const highestRate = points.length > 1 ? uniqueExtreme(points, 0, 1) : undefined;
  const lowestRetention = points.length > 1 ? uniqueExtreme(points, 1, -1) : undefined;
  return points.map((point, index) => {
    const high = point === highestRate;
    const low = point === lowestRetention;
    const marker = (high ? '↑' : '') + (low ? '↓' : '');
    return {
      count: counts[index],
      low,
      // Diameter grows with the square root of count, with a readable floor.
      size: Math.max(13, 42 * Math.sqrt(counts[index] / maximum)),
      label: marker ? `${marker} ${point.groups[0].x_val}` : '',
      extreme: [
        high ? 'Highest crop rate' : '',
        low ? 'Lowest frame retention' : '',
      ].filter(Boolean).join(' · '),
    };
  });
}

function scatterExtent(points: ScatterPoint[], coordinate: 0 | 1) {
  let min = Infinity;
  let max = -Infinity;
  for (const { value } of points) {
    min = Math.min(min, value[coordinate]);
    max = Math.max(max, value[coordinate]);
  }
  return { min, max };
}

function percentageAxisDomain({ min, max }: { min: number; max: number }, precision: number) {
  // Keep out-of-range readings visible in existing snapshots.
  if (min > max || min < 0 || max > 100) return {};
  if (min === max) {
    const start = Math.max(0, Math.min(90, Math.floor(min) - 5));
    return { min: start, max: start + 10, interval: 2.5 };
  }

  // Use the renderer's normal tick spacing but bound the rounded extent.
  const interval = Math.max(10 ** -precision, echarts.number.nice((max - min) / 5, true));
  const lower = echarts.number.round(Math.floor(min / interval) * interval, precision);
  const upper = echarts.number.round(Math.ceil(max / interval) * interval, precision);
  return { min: Math.min(min, Math.max(0, lower)), max: Math.max(max, Math.min(100, upper)), interval };
}

export function buildScatterOption(
  config: ExplorerChartConfig, rows: readonly ExplorerRow[], theme: ResolvedTheme, media: MediaFilter = 'photos'
): EChartsOption {
  const yMetric = config.yMetric ?? 'count';
  const points = scatterPoints(rows);
  const bubbles = isLensCropComparison(config) ? lensCropBubbles(points) : undefined;
  const tc = getThemeColors(theme);
  const percentageLabel = (label: string) => label.replace(/ \(%\)$/, '');
  const xLabel = percentageLabel(metricLabel(config, media, true));
  const yLabel = percentageLabel(metricLabel({ ...config, metric: yMetric }, media, true));
  const axis = (metric: MetricKey, name: string, nameGap: number, coordinate: 0 | 1) => {
    const { unit, decimalPlaces } = METRIC_DEFINITIONS[metric];
    const extent = scatterExtent(points, coordinate);
    const durationAxis = unit === 's' && extent.max >= extent.min ? editTimeAxis(extent.max, extent.min) : undefined;
    const compactTick = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
    const exactTick = new Intl.NumberFormat(undefined, { maximumFractionDigits: decimalPlaces ?? 2 });
    return {
      type: 'value' as const, scale: true, splitNumber: 5, name,
      nameLocation: 'middle' as const, nameGap,
      ...(unit === '%' ? percentageAxisDomain(extent, decimalPlaces ?? 2) : {}),
      ...(durationAxis && { min: durationAxis.min, max: durationAxis.max, interval: durationAxis.interval }),
      ...(unit === 'entries' || unit === 'days' ? { minInterval: 1 } : {}),
      nameTextStyle: { color: tc.text, fontSize: 12 },
      axisLine: { show: true, onZero: false, lineStyle: { color: tc.axisLine } },
      axisTick: { show: true, lineStyle: { color: tc.axisLine } },
      splitLine: { show: true, lineStyle: { color: tc.splitLine } },
      axisLabel: {
        color: tc.muted, hideOverlap: true,
        ...(unit === '%' ? { showMinLabel: true, showMaxLabel: true } : {}),
        formatter(value: number) {
          if (durationAxis) return durationAxis.formatter(value);
          if (unit === 'MB') return formatStorageTick(value, (extent.max - extent.min) / 10);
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
  const xAxis = axis(config.metric, xLabel, 31, 0);
  const grid = {
    left: 80, right: bubbles ? 30 : 25, top: bubbles ? 52 : 22, bottom: 56,
    // Keep the grid origin fixed for the pixel calculations in the crop label layout.
    ...(bubbles ? { outerBoundsMode: 'none' as const } : {}),
  };
  const unit = countUnit(config, media);
  const escape = echarts.format.encodeHTML;
  const detail = (text: string) => text && `<div style="opacity:.8;font-size:12px">${escape(text)}</div>`;
  return {
    animation: false,
    grid,
    xAxis,
    yAxis: axis(yMetric, yLabel, 62, 1),
    tooltip: {
      ...mapTooltipStyle(tc), confine: true,
      ...(bubbles ? { enterable: true } : {}),
      extraCssText: `${tc.tooltipShadow}max-width:min(320px, 75vw);white-space:normal;` +
        (bubbles ? 'overflow-wrap:anywhere;max-height:min(300px,65vh);overflow:auto;' : ''),
      formatter(params) {
        const index = Array.isArray(params) ? params[0]?.dataIndex : params.dataIndex;
        const point = points[index];
        const bubble = bubbles?.[index];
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
            return name + detail(bubble?.extreme ?? '') + summary + `<div style="margin-top:5px">${values}</div>`;
          }
          // Coincident points share coordinates, but each group has its own coverage.
          if (shared) return name + summary;
          return name + detail(xCount && `${xLabel} · ${xCount}`) + detail(yCount && `${yLabel} · ${yCount}`);
        });
        if (point.groups.length === 1) return details[0];
        const more = point.groups.length > shown.length ? ` · Showing ${shown.length}` : '';
        const combined = bubble ? detail(`${bubble.count.toLocaleString()} matching ${unit} across these groups`) : '';
        return `<b>${point.groups.length.toLocaleString()} overlapping groups</b>${combined}${xValue}${yValue}` +
          details.map(detail => `<div style="margin-top:5px">${detail}</div>`).join('') +
          `<div style="margin-top:5px">See the table for all groups${more}.</div>`;
      },
    },
    series: [{
      type: 'scatter',
      clip: false,
      itemStyle: { color: tc.palette[1], opacity: 0.84, borderColor: tc.surface, borderWidth: 1 },
      emphasis: { scale: 1.18 },
      ...(bubbles ? {
        labelLayout: ({ dataIndex = -1, rect, labelRect }) => {
          const bubble = bubbles[dataIndex];
          if (!bubble?.label) return {};
          const center = rect.x + rect.width / 2;
          if (bubble.low && xAxis.min !== undefined && xAxis.max !== undefined) {
            // Use the space beside the lowest bubble instead of the busier area above it.
            // Recover the available space at the right from the current axis scale.
            const rate = points[dataIndex].value[0];
            const fraction = (rate - xAxis.min) / (xAxis.max - xAxis.min);
            const offset = rect.width / 2 + 6;
            const fromLeft = center - grid.left;
            const leftRoom = fromLeft - offset - 4;
            const rightRoom = fraction > 0
              ? fromLeft * (1 - fraction) / fraction + grid.right - offset - 4
              : 94;
            const right = rightRoom > leftRoom;
            return {
              x: center + (right ? offset : -offset), y: rect.y + rect.height,
              align: right ? 'left' : 'right', verticalAlign: 'bottom',
              width: Math.min(labelRect.width, 144, Math.max(0, right ? rightRoom : leftRoom)),
              hideOverlap: true,
            };
          }
          // Keep the highest-rate label above its bubble and clear of the left axis.
          const nearLeft = center < 130;
          const x = nearLeft ? center : center + 24;
          return {
            x, y: rect.y - 5, align: nearLeft ? 'left' : 'right', verticalAlign: 'bottom',
            width: Math.min(labelRect.width, nearLeft ? 94 : Math.min(144, x - grid.left - 8)),
            hideOverlap: true,
          };
        },
      } : {}),
      data: points.map(({ value, groups }, index) => {
        const bubble = bubbles?.[index];
        const name = groups.length === 1 ? groups[0].x_val : '';
        const size = bubble?.size ?? (groups.length === 1 ? 12 : groups.length < 100 ? 23 : 31);
        return {
          value, name, symbolSize: size,
          ...(groups.length > 1 ? { label: {
            show: true, formatter: groups.length < 1000 ? String(groups.length) : '999+',
            color: tc.surface, fontWeight: 700,
            fontSize: bubble ? Math.min(10, size / (groups.length < 10 ? 1 : groups.length < 100 ? 1.2 : 2.4)) : 10,
          } } : bubble?.label ? { label: {
            show: true, formatter: () => bubble.label, position: 'top', silent: true,
            color: tc.text, textBorderColor: tc.surface, textBorderWidth: 2,
            fontSize: 11, fontWeight: 600, overflow: 'truncate',
          } } : {}),
        };
      }),
    }],
  };
}
