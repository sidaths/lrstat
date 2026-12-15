import { useEffect, useMemo, useState } from 'react';
import { formatPercentSigFigs } from '../../lib/snapshotMeta';
import { EChartCard } from '../EChart';
import { useExplorerData } from '../useExplorerData';
import { buildSeriesOption } from '../../lib/chartOptions';
import type { CULLING_RATE_LABELS } from '../../lib/explorerRules';
import {
  duckdbEngine,
  type DevelopStats,
  type ExplorerRow,
  EMPTY_SUMMARY_KPIS,
} from '../../lib/duckdbEngine';
import type { ExplorerChartConfig } from '../../types/photo';
import type { DashboardProps } from './types';

const FILE_FORMAT_CONFIG: ExplorerChartConfig = {
  chartType: 'pie',
  xDim: 'file_format',
  yDim: 'file_format',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const ORIENTATION_CONFIG: ExplorerChartConfig = {
  chartType: 'pie',
  xDim: 'orientation',
  yDim: 'orientation',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const COLOR_LABEL_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'color_label',
  yDim: 'color_label',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const TOP_KEYWORDS_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'keyword',
  yDim: 'keyword',
  breakdownDim: 'none',
  metric: 'count',
  topN: 18,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const TOP_COLLECTIONS_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'collection',
  yDim: 'collection',
  breakdownDim: 'none',
  metric: 'count',
  topN: 18,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

function filteredShare(part: number, total: number): string {
  const pct = formatPercentSigFigs(part, total, 3);
  return pct ? `${pct} of filtered items` : 'No matching items';
}

type CullingRate = keyof typeof CULLING_RATE_LABELS;

interface CullingDashboardProps extends DashboardProps {
  cameraRate: CullingRate;
  lensRate: CullingRate;
  onChangeCameraRate: (metric: CullingRate) => void;
  onChangeLensRate: (metric: CullingRate) => void;
}

type RateChartProps = Pick<DashboardProps, 'filters' | 'theme' | 'onOpenInExplorer'> & {
  dimension: 'camera' | 'lens';
  metric: CullingRate;
  onChangeMetric: (metric: CullingRate) => void;
  onSelect: (name: string) => void;
};

function CullingRateChart({
  dimension, metric, onChangeMetric, filters, theme, onOpenInExplorer, onSelect,
}: RateChartProps) {
  const config = useMemo<ExplorerChartConfig>(() => ({
    chartType: 'hbar', xDim: dimension, yDim: dimension, breakdownDim: 'none',
    metric, topN: 15, sortOrder: 'metric_desc', hideUnknown: true,
  }), [dimension, metric]);
  const { rows, issue, loading } = useExplorerData(config, filters);
  const option = useMemo(() => buildSeriesOption(config, rows, theme), [config, rows, theme]);
  const label = dimension === 'camera' ? 'Camera Model' : 'Lens';
  const picks = metric === 'pick_rate';
  return (
    <EChartCard
      className="col-6"
      title={`${picks ? 'Pick Rate' : 'Rated 3★ or Higher'} by ${label}`}
      subtitle={picks ? 'Share flagged as picked, at any rating' : 'Share rated at least 3★, with any flag'}
      height={360}
      loading={loading}
      emptyMessage={issue ?? (!loading && rows.length === 0 ? 'No matching data' : undefined)}
      option={option}
      headerRight={
        <div className="segmented" role="group" aria-label={`${label} rate`}>
          <button type="button" aria-pressed={picks} onClick={() => onChangeMetric('pick_rate')}>Picks</button>
          <button type="button" aria-pressed={!picks} onClick={() => onChangeMetric('rated_3_plus_rate')}>3★+</button>
        </div>
      }
      onPointClick={p => onSelect(p.name)}
      onOpenInExplorer={() => onOpenInExplorer(config)}
    />
  );
}

export function CullingDashboard({
  cameraRate,
  lensRate,
  onChangeCameraRate,
  onChangeLensRate,
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer,
}: CullingDashboardProps) {
  const [loading, setLoading] = useState(true);
  const [kpis, setKpis] = useState(EMPTY_SUMMARY_KPIS);
  const [devStats, setDevStats] = useState<DevelopStats | null>(null);
  const [fileFormatRows, setFileFormatRows] = useState<ExplorerRow[]>([]);
  const [orientationRows, setOrientationRows] = useState<ExplorerRow[]>([]);
  const [colorLabelRows, setColorLabelRows] = useState<ExplorerRow[]>([]);
  const [keywordRows, setKeywordRows] = useState<ExplorerRow[]>([]);
  const [collectionRows, setCollectionRows] = useState<ExplorerRow[]>([]);

  useEffect(() => {
    let active = true;
    setLoading(true);

    Promise.all([
      duckdbEngine.querySummaryKpis(filters),
      duckdbEngine.queryDevelopStats(filters),
      duckdbEngine.queryExplorer(FILE_FORMAT_CONFIG, filters),
      duckdbEngine.queryExplorer(ORIENTATION_CONFIG, filters),
      duckdbEngine.queryExplorer(COLOR_LABEL_CONFIG, filters),
      duckdbEngine.queryExplorer(TOP_KEYWORDS_CONFIG, filters),
      duckdbEngine.queryExplorer(TOP_COLLECTIONS_CONFIG, filters),
    ])
      .then(
        ([
          summaryKpis,
          developStats,
          fmtRows,
          orientRows,
          colorRows,
          kwRows,
          colRows,
        ]) => {
          if (!active) return;
          setKpis(summaryKpis);
          setDevStats(developStats);
          setFileFormatRows(fmtRows.slice(0, FILE_FORMAT_CONFIG.topN));
          setOrientationRows(orientRows.slice(0, ORIENTATION_CONFIG.topN));
          setColorLabelRows(colorRows.slice(0, COLOR_LABEL_CONFIG.topN));
          setKeywordRows(kwRows.slice(0, TOP_KEYWORDS_CONFIG.topN));
          setCollectionRows(colRows.slice(0, TOP_COLLECTIONS_CONFIG.topN));
        }
      )
      .catch((err) => {
        if (!active) return;
        console.error('CullingDashboard query failed:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [filters]);

  const fileFormatOption = useMemo(
    () => buildSeriesOption(FILE_FORMAT_CONFIG, fileFormatRows, theme),
    [fileFormatRows, theme]
  );
  const orientationOption = useMemo(
    () => buildSeriesOption(ORIENTATION_CONFIG, orientationRows, theme),
    [orientationRows, theme]
  );
  const colorLabelOption = useMemo(
    () => buildSeriesOption(COLOR_LABEL_CONFIG, colorLabelRows, theme),
    [colorLabelRows, theme]
  );
  const keywordOption = useMemo(
    () => buildSeriesOption(TOP_KEYWORDS_CONFIG, keywordRows, theme),
    [keywordRows, theme]
  );
  const collectionOption = useMemo(
    () => buildSeriesOption(TOP_COLLECTIONS_CONFIG, collectionRows, theme),
    [collectionRows, theme]
  );

  const virtualCopies = devStats?.virtualCopies ?? 0;
  const entries = devStats?.totalIncludingVirtualCopies ?? 0;
  const copyShare = formatPercentSigFigs(virtualCopies, entries);
  const withFaces = devStats?.withFaces ?? 0;
  const filteredTotal = devStats?.total ?? kpis.totalShots;

  const kpiItems = [
    {
      label: 'Total Items',
      value: kpis.totalShots.toLocaleString(),
      sub: 'matching filters',
    },
    {
      label: 'Picked',
      value: kpis.pickedCount.toLocaleString(),
      sub: filteredShare(kpis.pickedCount, kpis.totalShots),
    },
    {
      label: 'Rated 3★ or Higher',
      value: kpis.rated3PlusCount.toLocaleString(),
      sub: filteredShare(kpis.rated3PlusCount, kpis.totalShots),
    },
    {
      label: 'Virtual Copies',
      value: virtualCopies.toLocaleString(),
      sub: copyShare
        ? `${copyShare} of ${entries.toLocaleString()} matching entries`
        : 'No matching entries',
    },
    {
      label: 'Photos with Detected Faces',
      value: withFaces.toLocaleString(),
      sub: filteredShare(withFaces, filteredTotal),
    },
  ];

  return (
    <>
      <section className="kpi-grid" aria-label="Curation KPIs">
        {kpiItems.map((item) => (
          <article key={item.label} className="kpi-card">
            <span className="kpi-label">{item.label}</span>
            <span className="kpi-value">{item.value}</span>
            <span className="kpi-sub">{item.sub}</span>
          </article>
        ))}
      </section>

      <div className="dashboard-grid">
        <CullingRateChart
          dimension="camera"
          metric={cameraRate}
          onChangeMetric={onChangeCameraRate}
          filters={filters}
          theme={theme}
          onOpenInExplorer={onOpenInExplorer}
          onSelect={name => onCrossFilter({
            cameras: filters.cameras.length === 1 && filters.cameras[0] === name ? [] : [name],
          })}
        />
        <CullingRateChart
          dimension="lens"
          metric={lensRate}
          onChangeMetric={onChangeLensRate}
          filters={filters}
          theme={theme}
          onOpenInExplorer={onOpenInExplorer}
          onSelect={name => onCrossFilter({
            lenses: filters.lenses.length === 1 && filters.lenses[0] === name ? [] : [name],
          })}
        />

        <EChartCard
          className="col-4"
          title="File Formats"
          subtitle="Top 10 formats"
          height={300}
          loading={loading}
          emptyMessage={!loading && fileFormatRows.length === 0 ? 'No format data' : undefined}
          option={fileFormatOption}
          onOpenInExplorer={() => onOpenInExplorer(FILE_FORMAT_CONFIG)}
        />

        <EChartCard
          className="col-4"
          title="Orientation Mix"
          subtitle="Frame aspect orientation"
          height={300}
          loading={loading}
          emptyMessage={
            !loading && orientationRows.length === 0 ? 'No orientation data' : undefined
          }
          option={orientationOption}
          onOpenInExplorer={() => onOpenInExplorer(ORIENTATION_CONFIG)}
        />

        <EChartCard
          className="col-4"
          title="Color Labels"
          subtitle="Top 10 Lightroom labels"
          height={300}
          loading={loading}
          emptyMessage={!loading && colorLabelRows.length === 0 ? 'No color label data' : undefined}
          option={colorLabelOption}
          onOpenInExplorer={() => onOpenInExplorer(COLOR_LABEL_CONFIG)}
        />

        <EChartCard
          className="col-6"
          title="Top Keywords"
          subtitle="Top 18 keywords · click bar to filter"
          height={380}
          loading={loading}
          emptyMessage={!loading && keywordRows.length === 0 ? 'No keyword data' : undefined}
          option={keywordOption}
          onPointClick={(p) =>
            onCrossFilter({
              keyword: filters.keyword === p.name ? null : p.name,
            })
          }
          onOpenInExplorer={() => onOpenInExplorer(TOP_KEYWORDS_CONFIG)}
        />

        <EChartCard
          className="col-6"
          title="Top Collections"
          subtitle="Top 18 collections · click bar to filter"
          height={380}
          loading={loading}
          emptyMessage={!loading && collectionRows.length === 0 ? 'No collection data' : undefined}
          option={collectionOption}
          onPointClick={(p) =>
            onCrossFilter({
              collection: filters.collection === p.name ? null : p.name,
            })
          }
          onOpenInExplorer={() => onOpenInExplorer(TOP_COLLECTIONS_CONFIG)}
        />
      </div>
    </>
  );
}
