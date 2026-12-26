import { useMemo } from 'react';
import { dashboardViews } from '../../lib/chartViews';
import { formatPercentSigFigs } from '../../lib/snapshotMeta';
import { filteredShare } from './kpiText';
import { EChartCard } from '../EChart';
import { ChartViewSwitch } from '../ChartViewSwitch';
import { CullingRateSwitch } from '../CullingRateSwitch';
import { ThresholdSelect } from '../ThresholdSelect';
import { DEFAULT_GROUP_SIZE } from '../../lib/explorerRules';
import { useExplorerData } from '../useExplorerData';
import { buildSeriesOption } from '../../lib/chartOptions';
import { MEDIA_NOUNS } from '../../lib/metricPresentation';
import { CULLING_RATES, type CullingRate } from '../../lib/metrics';
import { formatStorageMb } from '../../lib/fileSize';
import {
  duckdbEngine,
  EMPTY_CULLING_KPIS,
} from '../../lib/duckdbEngine';
import type { ExplorerChartConfig } from '../../types/photo';
import { COLOR_LABEL_FILTER_HINT, toggleColorLabelFilter } from './colorLabelFilter';
import { tagViews } from './dashboardChartViews';
import { RatingsDistributionCard, useRatingsDistribution, type RatingsDistributionSettings } from './RatingsDistributionCard';
import type { DashboardProps } from './types';
import { DASHBOARD_CHART_ERROR, useDashboardChart } from './useDashboardChart';
import { useDashboardQuery } from './useDashboardQuery';
import { KpiDetail, KpiValue } from './DashboardKpi';

const FILE_FORMAT_CONFIG: ExplorerChartConfig = {
  chartType: 'pie',
  xDim: 'file_format',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  // Include videos in snapshots that predate the extension column.
  hideUnknown: false,
};

const STORAGE_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar', xDim: 'file_extension', yDim: 'month', breakdownDim: 'none',
  metric: 'total_file_size_mb', topMode: 'all', topN: 10, sortOrder: 'metric_desc', hideUnknown: false,
};

const EXPORT_CONFIG: ExplorerChartConfig = {
  chartType: 'bar', xDim: 'last_export_month', yDim: 'month', breakdownDim: 'none',
  metric: 'count', topN: 10, sortOrder: 'dim_asc', hideUnknown: true,
};

const ORIENTATION_CONFIG: ExplorerChartConfig = {
  chartType: 'pie',
  xDim: 'orientation',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const COLOR_LABEL_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'color_label',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

interface CullingDashboardProps extends DashboardProps, RatingsDistributionSettings {
  cameraRate: CullingRate;
  lensRate: CullingRate;
  cameraRateMinimum?: number;
  lensRateMinimum?: number;
  onChangeCameraRate: (metric: CullingRate) => void;
  onChangeLensRate: (metric: CullingRate) => void;
  onChangeCameraRateMinimum: (minimum: number) => void;
  onChangeLensRateMinimum: (minimum: number) => void;
}

type RateChartProps = Pick<DashboardProps, 'filters' | 'theme' | 'onOpenInExplorer' | 'onAddToDashboard'> & {
  dimension: 'camera' | 'lens';
  metric: CullingRate;
  minimum?: number;
  onChangeMetric: (metric: CullingRate) => void;
  onChangeMinimum: (minimum: number) => void;
  onSelect: (name: string) => void;
};

function CullingRateChart({
  dimension, metric, minimum = DEFAULT_GROUP_SIZE, onChangeMetric, onChangeMinimum, filters, theme, onOpenInExplorer, onAddToDashboard, onSelect,
}: RateChartProps) {
  const config = useMemo<ExplorerChartConfig>(() => ({
    chartType: 'hbar', xDim: dimension, yDim: 'month', breakdownDim: 'none',
    metric, minGroupSize: minimum, topN: 15, sortOrder: 'metric_desc', hideUnknown: true,
  }), [dimension, metric, minimum]);
  const { rows, issue, loading } = useExplorerData(config, filters, true, DASHBOARD_CHART_ERROR);
  const option = useMemo(
    () => buildSeriesOption({ ...config, media: filters.media }, rows, theme),
    [config, rows, theme, filters.media]
  );
  const label = dimension === 'camera' ? 'Camera Model' : 'Lens';
  const picks = metric === 'pick_rate';
  return (
    <EChartCard
      className="col-6"
      title={`${CULLING_RATES[metric].title} by ${label}`}
      subtitle={picks ? 'Share flagged as picked, at any rating' : 'Share rated at least 3★, with any flag'}
      height={360}
      loading={loading}
      emptyMessage={issue ?? (!loading && rows.length === 0
        ? minimum > 1 ? `No matching groups with at least ${minimum.toLocaleString()} observations` : 'No matching data'
        : undefined)}
      option={option}
      headerRight={
        <>
          <CullingRateSwitch
            className="explorer-mode" label={`${label} rate`} metric={metric} onChange={onChangeMetric}
          />
          <ThresholdSelect label={`${label} threshold`} minimum={minimum} onChange={onChangeMinimum} />
        </>
      }
      onPointClick={p => onSelect(p.name)}
      onOpenInExplorer={() => onOpenInExplorer(config)}
      onAddToDashboard={onAddToDashboard?.(config)}
    />
  );
}

function CullingTagChart({
  dimension, filters, theme, onCrossFilter, onOpenInExplorer, onAddToDashboard, viewSelections, onSelectView,
}: DashboardProps & { dimension: 'keyword' | 'collection' }) {
  const viewKey = dimension === 'keyword' ? 'tags' : 'collections';
  const active = viewSelections?.[viewKey] ?? 0;
  const config = useMemo(() => dashboardViews(tagViews(dimension), active), [dimension, active]);
  const { rows, issue, loading, option } = useDashboardChart(config, filters, theme);
  const title = dimension === 'keyword' ? 'Top Keywords' : 'Top Collections';
  const breakdown = config.breakdownDim === 'pick_label' ? 'pick flag' : 'capture year';
  return (
    <EChartCard
      className="col-6"
      title={title}
      subtitle={`Top 18 ${dimension}s by ${breakdown} · select a bar or label to filter`}
      height={380}
      loading={loading}
      emptyMessage={issue ?? (!loading && rows.length === 0 ? `No ${dimension} data` : undefined)}
      option={option}
      headerRight={
        <ChartViewSwitch config={config} ariaLabel={`${title} breakdown`} onSelect={index => onSelectView?.(viewKey, index)} />
      }
      barFilter={{
        canSelect: name => Boolean(name),
        select: name => onCrossFilter(dimension === 'keyword'
          ? { keywords: filters.keywords.length === 1 && filters.keywords[0] === name ? [] : [name] }
          : { collection: filters.collection === name ? null : name }),
      }}
      onOpenInExplorer={() => onOpenInExplorer(config)}
      onAddToDashboard={onAddToDashboard?.(config)}
    />
  );
}

function CullingFileCharts({
  filters, theme, onOpenInExplorer, onAddToDashboard, kpis, summaryLoading,
}: Pick<DashboardProps, 'filters' | 'theme' | 'onOpenInExplorer' | 'onAddToDashboard'> & {
  kpis: typeof EMPTY_CULLING_KPIS;
  summaryLoading: boolean;
}) {
  const storage = useDashboardChart(STORAGE_CONFIG, filters, theme);
  const exports = useDashboardChart(EXPORT_CONFIG, filters, theme);
  const { totalShots, sizedFiles, sourceFiles, lastExportDate } = kpis;
  if (!summaryLoading && !storage.loading && !exports.loading && !storage.issue && !exports.issue &&
      totalShots > 0 && !sourceFiles && !lastExportDate) {
    return (
      <aside className="card col-12">
        This selection has no recorded file sizes or export dates.
        Reimport the .lrcat file to refresh an older snapshot.
      </aside>
    );
  }
  // One extension per source makes these groups disjoint. Include files
  // with an unknown extension in the total as well.
  const megabytes = storage.rows.reduce((sum, row) => sum + (row.metric_val ?? 0), 0);
  const exported = exports.rows.reduce((sum, row) => sum + row.row_count, 0);
  const sizeCoverage = `Sizes for ${sizedFiles.toLocaleString()} of ${sourceFiles.toLocaleString()} ${sourceFiles === 1 ? 'file' : 'files'}`;
  const media = MEDIA_NOUNS[filters.media].toLowerCase();
  const exportCoverage = `${exported.toLocaleString()} of ${totalShots.toLocaleString()} ${totalShots === 1 ? media.slice(0, -1) : media}`;
  return (
    <>
      <EChartCard
        className="col-6"
        title="Recorded Size by Extension"
        subtitle={storage.loading || storage.issue || !sizedFiles ? 'Source files counted once' : `${formatStorageMb(megabytes)} · ${sizeCoverage}`}
        height={320}
        loading={storage.loading}
        emptyMessage={storage.issue ?? (!storage.loading && !storage.rows.some(row => row.metric_val !== null) ? 'No recorded file sizes' : undefined)}
        option={storage.option}
        onOpenInExplorer={() => onOpenInExplorer(STORAGE_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(STORAGE_CONFIG)}
      />
      <EChartCard
        className="col-6"
        title="Last Export by Month"
        subtitle={exports.loading || exports.issue || !lastExportDate ? 'Latest recorded export per item · UTC' :
          `${exportCoverage} · Latest ${lastExportDate} UTC`}
        height={320}
        loading={exports.loading}
        emptyMessage={exports.issue ?? (!exports.loading && !exported ? 'No recorded export dates' : undefined)}
        option={exports.option}
        onOpenInExplorer={() => onOpenInExplorer(EXPORT_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(EXPORT_CONFIG)}
      />
    </>
  );
}

const loadCulling = (filters: DashboardProps['filters']) => duckdbEngine.queryCullingKpis(filters);

export function CullingDashboard({
  cameraRate,
  lensRate,
  cameraRateMinimum,
  lensRateMinimum,
  onChangeCameraRate,
  onChangeLensRate,
  onChangeCameraRateMinimum,
  onChangeLensRateMinimum,
  excludeUnrated,
  onChangeExcludeUnrated,
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer, onAddToDashboard,
  viewSelections,
  onSelectView,
}: CullingDashboardProps) {
  const summary = useDashboardQuery(filters, loadCulling);
  const kpis = summary.data ?? EMPTY_CULLING_KPIS;
  const ratings = useRatingsDistribution({ filters, theme }, excludeUnrated);
  const fileFormats = useDashboardChart(FILE_FORMAT_CONFIG, filters, theme);
  const orientations = useDashboardChart(ORIENTATION_CONFIG, filters, theme);
  const colorLabels = useDashboardChart(COLOR_LABEL_CONFIG, filters, theme);
  const { virtualCopies, totalIncludingVirtualCopies: entries, withFaces } = kpis;
  const copyShare = formatPercentSigFigs(virtualCopies, entries);
  const faceShare = formatPercentSigFigs(withFaces, kpis.totalShots, 3);

  const kpiItems = [
    {
      label: `Total ${MEDIA_NOUNS[filters.media]}`,
      value: kpis.totalShots.toLocaleString(),
      sub: filters.excludeVirtualCopies ? 'Originals only' : 'Including copies',
    },
    {
      label: 'Picked',
      value: kpis.pickedCount.toLocaleString(),
      sub: filteredShare(kpis.pickedCount, kpis.totalShots),
    },
    {
      label: 'Rejected',
      value: kpis.rejectedCount.toLocaleString(),
      sub: filteredShare(kpis.rejectedCount, kpis.totalShots),
    },
    {
      label: CULLING_RATES.rated_3_plus_rate.title,
      value: kpis.rated3PlusCount.toLocaleString(),
      sub: filteredShare(kpis.rated3PlusCount, kpis.totalShots),
    },
    {
      label: 'Virtual Copies',
      value: virtualCopies.toLocaleString(),
      sub: copyShare ? `${copyShare} of ${entries.toLocaleString()}` : 'No matches',
      detail: 'Share of all matching entries including virtual copies',
    },
    {
      label: 'With Keywords',
      value: kpis.withKeywords.toLocaleString(),
      sub: filteredShare(kpis.withKeywords, kpis.totalShots),
    },
    {
      label: 'In Collections',
      value: kpis.inCollections.toLocaleString(),
      sub: filteredShare(kpis.inCollections, kpis.totalShots),
    },
    {
      label: `${MEDIA_NOUNS[filters.media]} with Faces`,
      value: withFaces.toLocaleString(),
      sub: faceShare ? `Detected in ${faceShare}` : 'No matches',
      detail: faceShare ? `${faceShare} of ${kpis.totalShots.toLocaleString()}` : undefined,
    },
  ];

  return (
    <>
      <section className="kpi-grid" aria-label="Curation KPIs" aria-busy={summary.loading}>
        {kpiItems.map((item) => (
          <article key={item.label} className="kpi-card">
            <span className="kpi-label">{item.label}</span>
            <KpiValue query={summary}>{item.value}</KpiValue>
            <KpiDetail query={summary} title={item.detail}>{item.sub}</KpiDetail>
          </article>
        ))}
      </section>

      <div className="dashboard-grid">
        <CullingRateChart
          dimension="camera"
          metric={cameraRate}
          onChangeMetric={onChangeCameraRate}
          minimum={cameraRateMinimum}
          onChangeMinimum={onChangeCameraRateMinimum}
          filters={filters}
          theme={theme}
          onOpenInExplorer={onOpenInExplorer} onAddToDashboard={onAddToDashboard}
          onSelect={name => onCrossFilter({
            cameras: filters.cameras.length === 1 && filters.cameras[0] === name ? [] : [name],
          })}
        />
        <CullingRateChart
          dimension="lens"
          metric={lensRate}
          onChangeMetric={onChangeLensRate}
          minimum={lensRateMinimum}
          onChangeMinimum={onChangeLensRateMinimum}
          filters={filters}
          theme={theme}
          onOpenInExplorer={onOpenInExplorer} onAddToDashboard={onAddToDashboard}
          onSelect={name => onCrossFilter({
            lenses: filters.lenses.length === 1 && filters.lenses[0] === name ? [] : [name],
          })}
        />

        <RatingsDistributionCard
          className="col-6"
          filters={filters} ratings={ratings} onCrossFilter={onCrossFilter}
          onOpenInExplorer={onOpenInExplorer} onAddToDashboard={onAddToDashboard}
          onChangeExcludeUnrated={onChangeExcludeUnrated}
        />

        <EChartCard
          className="col-6"
          title="Color Labels"
          subtitle={COLOR_LABEL_FILTER_HINT}
          height={300}
          loading={colorLabels.loading}
          emptyMessage={colorLabels.issue ?? (!colorLabels.loading && colorLabels.rows.length === 0 ? 'No color label data' : undefined)}
          option={colorLabels.option}
          onPointClick={({ name }) => toggleColorLabelFilter(name, filters.colorLabels, onCrossFilter)}
          onOpenInExplorer={() => onOpenInExplorer(COLOR_LABEL_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(COLOR_LABEL_CONFIG)}
        />

        <EChartCard
          className="col-6"
          title="File Formats"
          subtitle="Top 10 formats"
          height={300}
          loading={fileFormats.loading}
          emptyMessage={fileFormats.issue ?? (!fileFormats.loading && fileFormats.rows.length === 0 ? 'No format data' : undefined)}
          option={fileFormats.option}
          onOpenInExplorer={() => onOpenInExplorer(FILE_FORMAT_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(FILE_FORMAT_CONFIG)}
        />

        <EChartCard
          className="col-6"
          title="Orientation Mix"
          subtitle="Frame aspect orientation"
          height={300}
          loading={orientations.loading}
          emptyMessage={
            orientations.issue ?? (!orientations.loading && orientations.rows.length === 0 ? 'No orientation data' : undefined)
          }
          option={orientations.option}
          onOpenInExplorer={() => onOpenInExplorer(ORIENTATION_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(ORIENTATION_CONFIG)}
        />

        <CullingTagChart
          dimension="keyword" filters={filters} theme={theme} onCrossFilter={onCrossFilter}
          onOpenInExplorer={onOpenInExplorer} onAddToDashboard={onAddToDashboard} viewSelections={viewSelections} onSelectView={onSelectView}
        />

        <CullingTagChart
          dimension="collection" filters={filters} theme={theme} onCrossFilter={onCrossFilter}
          onOpenInExplorer={onOpenInExplorer} onAddToDashboard={onAddToDashboard} viewSelections={viewSelections} onSelectView={onSelectView}
        />
        <CullingFileCharts
          filters={filters} theme={theme} onOpenInExplorer={onOpenInExplorer} onAddToDashboard={onAddToDashboard} kpis={kpis} summaryLoading={summary.loading}
        />
      </div>
    </>
  );
}
