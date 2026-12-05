import { useEffect, useMemo, useState } from 'react';
import { EChartCard } from '../EChart';
import { buildSeriesOption } from '../../lib/chartOptions';
import { duckdbEngine, type ExplorerRow } from '../../lib/duckdbEngine';
import type { ExplorerChartConfig } from '../../types/photo';
import type { DashboardProps } from './types';

interface DevelopStats {
  total: number;
  edited: number;
  bw: number;
  hdr: number;
  masks: number;
  aiMasks: number;
  withFaces: number;
}

const EMPTY_STATS: DevelopStats = {
  total: 0,
  edited: 0,
  bw: 0,
  hdr: 0,
  masks: 0,
  aiMasks: 0,
  withFaces: 0,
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

const EDIT_STATUS_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'edit_status',
  yDim: 'edit_status',
  breakdownDim: 'none',
  metric: 'count',
  topN: 15,
  sortOrder: 'metric_desc',
  hideUnknown: false,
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
  const [stats, setStats] = useState<DevelopStats>(EMPTY_STATS);
  const [keeperCameraRows, setKeeperCameraRows] = useState<ExplorerRow[]>([]);
  const [keeperLensRows, setKeeperLensRows] = useState<ExplorerRow[]>([]);
  const [fileFormatRows, setFileFormatRows] = useState<ExplorerRow[]>([]);
  const [orientationRows, setOrientationRows] = useState<ExplorerRow[]>([]);
  const [editStatusRows, setEditStatusRows] = useState<ExplorerRow[]>([]);
  const [keywordRows, setKeywordRows] = useState<ExplorerRow[]>([]);
  const [collectionRows, setCollectionRows] = useState<ExplorerRow[]>([]);

  useEffect(() => {
    let active = true;
    setLoading(true);

    Promise.all([
      duckdbEngine.queryDevelopStats(filters),
      duckdbEngine.queryExplorer(KEEPER_CAMERA_CONFIG, filters),
      duckdbEngine.queryExplorer(KEEPER_LENS_CONFIG, filters),
      duckdbEngine.queryExplorer(FILE_FORMAT_CONFIG, filters),
      duckdbEngine.queryExplorer(ORIENTATION_CONFIG, filters),
      duckdbEngine.queryExplorer(EDIT_STATUS_CONFIG, filters),
      duckdbEngine.queryExplorer(TOP_KEYWORDS_CONFIG, filters),
      duckdbEngine.queryExplorer(TOP_COLLECTIONS_CONFIG, filters),
    ])
      .then(
        ([
          developStats,
          camRows,
          lensRows,
          fmtRows,
          orientRows,
          editRows,
          kwRows,
          colRows,
        ]) => {
          if (!active) return;
          setStats(developStats);
          setKeeperCameraRows(camRows.slice(0, KEEPER_CAMERA_CONFIG.topN));
          setKeeperLensRows(lensRows.slice(0, KEEPER_LENS_CONFIG.topN));
          setFileFormatRows(fmtRows.slice(0, FILE_FORMAT_CONFIG.topN));
          setOrientationRows(orientRows.slice(0, ORIENTATION_CONFIG.topN));
          setEditStatusRows(editRows.slice(0, EDIT_STATUS_CONFIG.topN));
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
  const editStatusOption = useMemo(
    () => buildSeriesOption(EDIT_STATUS_CONFIG, editStatusRows, theme),
    [editStatusRows, theme]
  );
  const keywordOption = useMemo(
    () => buildSeriesOption(TOP_KEYWORDS_CONFIG, keywordRows, theme),
    [keywordRows, theme]
  );
  const collectionOption = useMemo(
    () => buildSeriesOption(TOP_COLLECTIONS_CONFIG, collectionRows, theme),
    [collectionRows, theme]
  );

  const kpiItems = [
    {
      label: 'Edited',
      value: stats.edited.toLocaleString(),
      sub: `${formatPct(stats.edited, stats.total)} of ${stats.total.toLocaleString()}`,
    },
    {
      label: 'Black & White',
      value: stats.bw.toLocaleString(),
      sub: `${formatPct(stats.bw, stats.total)} of catalog`,
    },
    {
      label: 'HDR Edit Mode',
      value: stats.hdr.toLocaleString(),
      sub: `${formatPct(stats.hdr, stats.total)} of catalog`,
    },
    {
      label: 'Masked',
      value: stats.masks.toLocaleString(),
      sub: `${formatPct(stats.masks, stats.total)} of catalog`,
    },
    {
      label: 'AI Masks',
      value: stats.aiMasks.toLocaleString(),
      sub: `${formatPct(stats.aiMasks, stats.total)} of catalog`,
    },
    {
      label: 'Photos with Detected Faces',
      value: stats.withFaces.toLocaleString(),
      sub: `${formatPct(stats.withFaces, stats.total)} of catalog`,
    },
  ];

  return (
    <div className="dashboard-grid">
      <div className="col-12">
        <div className="kpi-grid">
          {kpiItems.map((item) => (
            <div key={item.label} className="kpi-card">
              <span className="kpi-label">{item.label}</span>
              <span className="kpi-value">{item.value}</span>
              <span className="kpi-sub">{item.sub}</span>
            </div>
          ))}
        </div>
      </div>

      <EChartCard
        className="col-6"
        title="Keeper Rate (%) by Camera"
        subtitle="Picked or ≥ 3★ · click bar to filter"
        height={360}
        loading={loading}
        emptyMessage={!loading && keeperCameraRows.length === 0 ? 'No camera data' : undefined}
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
        emptyMessage={!loading && orientationRows.length === 0 ? 'No orientation data' : undefined}
        option={orientationOption}
        onOpenInExplorer={() => onOpenInExplorer(ORIENTATION_CONFIG)}
      />

      <EChartCard
        className="col-4"
        title="Edit Status Breakdown"
        subtitle="Develop pipeline stages"
        height={300}
        loading={loading}
        emptyMessage={!loading && editStatusRows.length === 0 ? 'No edit status data' : undefined}
        option={editStatusOption}
        onOpenInExplorer={() => onOpenInExplorer(EDIT_STATUS_CONFIG)}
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
  );
}
