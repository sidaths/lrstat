import { useEffect, useMemo, useState } from 'react';
import { formatPercentSigFigs } from '../../lib/snapshotMeta';
import { filteredShare } from './kpiText';
import { EChartCard } from '../EChart';
import { useExplorerData } from '../useExplorerData';
import { buildSeriesOption } from '../../lib/chartOptions';
import { MEDIA_NOUNS } from '../../lib/metricPresentation';
import { CULLING_RATES, type CullingRate } from '../../lib/metrics';
import {
  duckdbEngine,
  type ExplorerRow,
  EMPTY_CULLING_KPIS,
} from '../../lib/duckdbEngine';
import type { ExplorerChartConfig } from '../../types/photo';
import { COLOR_LABEL_FILTER_HINT, toggleColorLabelFilter } from './colorLabelFilter';
import type { DashboardProps } from './types';

const FILE_FORMAT_CONFIG: ExplorerChartConfig = {
  chartType: 'pie',
  xDim: 'file_format',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  hideUnknown: true,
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

const TOP_KEYWORDS_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'keyword',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 18,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const TOP_COLLECTIONS_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'collection',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 18,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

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
    chartType: 'hbar', xDim: dimension, yDim: 'month', breakdownDim: 'none',
    metric, topN: 15, sortOrder: 'metric_desc', hideUnknown: true,
  }), [dimension, metric]);
  const { rows, issue, loading } = useExplorerData(config, filters);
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
  const [kpis, setKpis] = useState(EMPTY_CULLING_KPIS);
  const [fileFormatRows, setFileFormatRows] = useState<ExplorerRow[]>([]);
  const [orientationRows, setOrientationRows] = useState<ExplorerRow[]>([]);
  const [colorLabelRows, setColorLabelRows] = useState<ExplorerRow[]>([]);
  const [keywordRows, setKeywordRows] = useState<ExplorerRow[]>([]);
  const [collectionRows, setCollectionRows] = useState<ExplorerRow[]>([]);

  useEffect(() => {
    let active = true;
    setLoading(true);

    Promise.all([
      duckdbEngine.queryCullingKpis(filters),
      duckdbEngine.queryExplorer(FILE_FORMAT_CONFIG, filters),
      duckdbEngine.queryExplorer(ORIENTATION_CONFIG, filters),
      duckdbEngine.queryExplorer(COLOR_LABEL_CONFIG, filters),
      duckdbEngine.queryExplorer(TOP_KEYWORDS_CONFIG, filters),
      duckdbEngine.queryExplorer(TOP_COLLECTIONS_CONFIG, filters),
    ])
      .then(
        ([
          cullingKpis,
          fmtRows,
          orientRows,
          colorRows,
          kwRows,
          colRows,
        ]) => {
          if (!active) return;
          setKpis(cullingKpis);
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
    () => buildSeriesOption({ ...FILE_FORMAT_CONFIG, media: filters.media }, fileFormatRows, theme),
    [fileFormatRows, theme, filters.media]
  );
  const orientationOption = useMemo(
    () => buildSeriesOption({ ...ORIENTATION_CONFIG, media: filters.media }, orientationRows, theme),
    [orientationRows, theme, filters.media]
  );
  const colorLabelOption = useMemo(
    () => buildSeriesOption({ ...COLOR_LABEL_CONFIG, media: filters.media }, colorLabelRows, theme),
    [colorLabelRows, theme, filters.media]
  );
  const keywordOption = useMemo(
    () => buildSeriesOption({ ...TOP_KEYWORDS_CONFIG, media: filters.media }, keywordRows, theme),
    [keywordRows, theme, filters.media]
  );
  const collectionOption = useMemo(
    () => buildSeriesOption({ ...TOP_COLLECTIONS_CONFIG, media: filters.media }, collectionRows, theme),
    [collectionRows, theme, filters.media]
  );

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
      <section className="kpi-grid" aria-label="Curation KPIs">
        {kpiItems.map((item) => (
          <article key={item.label} className="kpi-card">
            <span className="kpi-label">{item.label}</span>
            <span className="kpi-value">{item.value}</span>
            <span className="kpi-sub" title={item.detail}>{item.sub}</span>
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
          subtitle={COLOR_LABEL_FILTER_HINT}
          height={300}
          loading={loading}
          emptyMessage={!loading && colorLabelRows.length === 0 ? 'No color label data' : undefined}
          option={colorLabelOption}
          onPointClick={({ name }) => toggleColorLabelFilter(name, filters.colorLabels, onCrossFilter)}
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
