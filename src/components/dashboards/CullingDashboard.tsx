import { useEffect, useMemo, useState } from 'react';
import { formatPercentSigFigs } from '../../lib/snapshotMeta';
import { EChartCard } from '../EChart';
import { buildSeriesOption } from '../../lib/chartOptions';
import {
  duckdbEngine,
  type DevelopStats,
  type ExplorerRow,
  type SummaryKpis,
} from '../../lib/duckdbEngine';
import type { ExplorerChartConfig } from '../../types/photo';
import type { DashboardProps } from './types';

const EMPTY_KPIS: SummaryKpis = {
  totalShots: 0,
  keeperCount: 0,
  keeperRate: 0,
  camerasCount: 0,
  lensesCount: 0,
  countriesCount: 0,
  shootingDays: 0,
  medianIso: null,
  editedPct: 0,
  minYear: null,
  maxYear: null,
};

const KEEPER_CAMERA_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'camera',
  yDim: 'camera',
  breakdownDim: 'none',
  metric: 'keeper_rate',
  topN: 15,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const KEEPER_LENS_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'lens',
  yDim: 'lens',
  breakdownDim: 'none',
  metric: 'keeper_rate',
  topN: 15,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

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

function formatPct(part: number, total: number): string {
  if (total <= 0) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

export function CullingDashboard({
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer,
}: DashboardProps) {
  const [loading, setLoading] = useState(true);
  const [kpis, setKpis] = useState<SummaryKpis>(EMPTY_KPIS);
  const [devStats, setDevStats] = useState<DevelopStats | null>(null);
  const [keeperCameraRows, setKeeperCameraRows] = useState<ExplorerRow[]>([]);
  const [keeperLensRows, setKeeperLensRows] = useState<ExplorerRow[]>([]);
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
      duckdbEngine.queryExplorer(KEEPER_CAMERA_CONFIG, filters),
      duckdbEngine.queryExplorer(KEEPER_LENS_CONFIG, filters),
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
          camRows,
          lensRows,
          fmtRows,
          orientRows,
          colorRows,
          kwRows,
          colRows,
        ]) => {
          if (!active) return;
          setKpis(summaryKpis);
          setDevStats(developStats);
          setKeeperCameraRows(camRows.slice(0, KEEPER_CAMERA_CONFIG.topN));
          setKeeperLensRows(lensRows.slice(0, KEEPER_LENS_CONFIG.topN));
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

  const keeperCameraOption = useMemo(
    () => buildSeriesOption(KEEPER_CAMERA_CONFIG, keeperCameraRows, theme),
    [keeperCameraRows, theme]
  );
  const keeperLensOption = useMemo(
    () => buildSeriesOption(KEEPER_LENS_CONFIG, keeperLensRows, theme),
    [keeperLensRows, theme]
  );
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
      label: 'Keepers',
      value: kpis.keeperCount.toLocaleString(),
      sub: `${kpis.keeperRate}% keeper rate`,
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
      sub: `${formatPct(withFaces, filteredTotal)} of filtered`,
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
        <EChartCard
          className="col-6"
          title="Keeper Rate (%) by Camera Model"
          subtitle="Picked or ≥ 3★ · click bar to filter"
          height={360}
          loading={loading}
          emptyMessage={!loading && keeperCameraRows.length === 0 ? 'No camera model data' : undefined}
          option={keeperCameraOption}
          onPointClick={(p) =>
            onCrossFilter({
              cameras:
                filters.cameras.length === 1 && filters.cameras[0] === p.name ? [] : [p.name],
            })
          }
          onOpenInExplorer={() => onOpenInExplorer(KEEPER_CAMERA_CONFIG)}
        />

        <EChartCard
          className="col-6"
          title="Keeper Rate (%) by Lens"
          subtitle="Picked or ≥ 3★ · click bar to filter"
          height={360}
          loading={loading}
          emptyMessage={!loading && keeperLensRows.length === 0 ? 'No lens data' : undefined}
          option={keeperLensOption}
          onPointClick={(p) =>
            onCrossFilter({
              lenses:
                filters.lenses.length === 1 && filters.lenses[0] === p.name ? [] : [p.name],
            })
          }
          onOpenInExplorer={() => onOpenInExplorer(KEEPER_LENS_CONFIG)}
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
