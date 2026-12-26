import { useEffect, useMemo, useState } from 'react';
import { ChartViewSwitch } from '../ChartViewSwitch';
import { EChartCard } from '../EChart';
import { countLabel } from './kpiText';
import {
  duckdbEngine,
  EMPTY_GEAR_KPIS,
  type ExplorerRow,
  type GearKpis,
  type HeatmapCell,
} from '../../lib/duckdbEngine';
import {
  buildHeatmapEChartOption,
  buildSeriesOption,
  heatmapAxisLabels,
} from '../../lib/chartOptions';
import type { ExplorerChartConfig } from '../../types/photo';
import { dashboardViews } from '../../lib/chartViews';
import type { GearState } from '../../lib/urlState';
import {
  CAMERA_MOUNTS_CONFIG,
  COMPENSATION_VIEWS,
  FOCAL_LENGTH_VIEWS,
  formatGearMedianAperture,
  formatGearMedianFocal,
  formatSharePct,
  LENS_SPEED_CLASSES_CONFIG,
  LENS_TYPES_CONFIG,
  SENSOR_FORMATS_CONFIG,
  TOP_CAMERA_BRANDS_CONFIG,
  TOP_CAMERAS_CONFIG,
  TOP_LENS_BRANDS_CONFIG,
  topLensViews,
} from './gearStats';
import { DashboardScaleSwitch } from './DashboardScaleSwitch';
import type { DashboardProps } from './types';
import { useDashboardChart } from './useDashboardChart';

const TRUNCATED_KPI_VALUE_STYLE = {
  fontSize: 18,
  maxInlineSize: '100%',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

const APERTURE_CONFIG: ExplorerChartConfig = {
  chartType: 'bar',
  xDim: 'aperture_bucket',
  yDim: 'focal_length_35mm_bucket',
  breakdownDim: 'none',
  metric: 'count',
  topN: 20,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

const SHUTTER_CONFIG: ExplorerChartConfig = {
  chartType: 'bar',
  xDim: 'shutter_bucket',
  yDim: 'iso_bucket',
  breakdownDim: 'none',
  metric: 'count',
  topN: 20,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

const ISO_CONFIG: ExplorerChartConfig = {
  chartType: 'bar',
  xDim: 'iso_bucket',
  yDim: 'shutter_bucket',
  breakdownDim: 'none',
  metric: 'count',
  topN: 20,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

const HEATMAP_CONFIG: ExplorerChartConfig = {
  chartType: 'heatmap',
  xDim: 'focal_length_35mm_bucket',
  yDim: 'aperture_bucket',
  breakdownDim: 'none',
  metric: 'count',
  topN: 15,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

interface GearData {
  kpis: GearKpis;
  cameras: ExplorerRow[];
  cameraBrands: ExplorerRow[];
  sensorFormats: ExplorerRow[];
  cameraMounts: ExplorerRow[];
  lensBrands: ExplorerRow[];
  lensTypes: ExplorerRow[];
  lensSpeedClasses: ExplorerRow[];
  lensCoverage: Awaited<ReturnType<typeof duckdbEngine.queryLensCoverage>>;
  apertures: ExplorerRow[];
  shutters: ExplorerRow[];
  isos: ExplorerRow[];
  heatmap: HeatmapCell[];
}

const EMPTY_DATA: GearData = {
  kpis: EMPTY_GEAR_KPIS,
  cameras: [],
  cameraBrands: [],
  sensorFormats: [],
  cameraMounts: [],
  lensBrands: [],
  lensTypes: [],
  lensSpeedClasses: [],
  lensCoverage: { total: 0, unknown: 0, inferred: 0 },
  apertures: [],
  shutters: [],
  isos: [],
  heatmap: [],
};

interface GearDashboardProps extends DashboardProps {
  gear: GearState;
  onGearChange: (patch: Partial<GearState>) => void;
}

export function GearDashboard({
  gear: { cameraMode, lensMode },
  onGearChange,
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer, onAddToDashboard,
  viewSelections,
  onSelectView,
}: GearDashboardProps) {
  const [data, setData] = useState<GearData>(EMPTY_DATA);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    Promise.all([
      duckdbEngine.queryGearKpis(filters),
      duckdbEngine.queryExplorer(TOP_CAMERAS_CONFIG, filters),
      duckdbEngine.queryExplorer(TOP_CAMERA_BRANDS_CONFIG, filters),
      duckdbEngine.queryExplorer(SENSOR_FORMATS_CONFIG, filters),
      duckdbEngine.queryExplorer(CAMERA_MOUNTS_CONFIG, filters),
      duckdbEngine.queryExplorer(TOP_LENS_BRANDS_CONFIG, filters),
      duckdbEngine.queryExplorer(LENS_TYPES_CONFIG, filters),
      duckdbEngine.queryExplorer(LENS_SPEED_CLASSES_CONFIG, filters),
      duckdbEngine.queryLensCoverage(filters),
      duckdbEngine.queryExplorer(APERTURE_CONFIG, filters),
      duckdbEngine.queryExplorer(SHUTTER_CONFIG, filters),
      duckdbEngine.queryExplorer(ISO_CONFIG, filters),
      duckdbEngine.queryHeatmap(
        'focal_length_35mm_bucket',
        'aperture_bucket',
        'count',
        filters
      ),
    ])
      .then(
        ([
          kpis,
          cameras,
          cameraBrands,
          sensorFormats,
          cameraMounts,
          lensBrands,
          lensTypes,
          lensSpeedClasses,
          lensCoverage,
          apertures,
          shutters,
          isos,
          heatmap,
        ]) => {
          if (cancelled) return;
          setData({
            kpis,
            cameras,
            cameraBrands,
            sensorFormats,
            cameraMounts,
            lensBrands,
            lensTypes,
            lensSpeedClasses,
            lensCoverage,
            apertures,
            shutters,
            isos,
            heatmap,
          });
          setLoading(false);
        }
      )
      .catch(() => {
        if (!cancelled) {
          setData(EMPTY_DATA);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [filters]);

  const activeCamerasConfig = useMemo<ExplorerChartConfig>(
    () => ({ ...TOP_CAMERAS_CONFIG, chartType: cameraMode }),
    [cameraMode]
  );

  const lensesActive = viewSelections?.lenses ?? 0;
  const activeLensesConfig = useMemo(
    () => dashboardViews(topLensViews(lensMode), lensesActive),
    [lensMode, lensesActive]
  );
  const lensesChart = useDashboardChart(activeLensesConfig, filters, theme);

  const focalActive = viewSelections?.focal ?? 0;
  const focalConfig = useMemo(() => dashboardViews(FOCAL_LENGTH_VIEWS, focalActive), [focalActive]);
  const focalChart = useDashboardChart(focalConfig, filters, theme);

  const compensationActive = viewSelections?.compensation ?? 0;
  const compensationConfig = useMemo(
    () => dashboardViews(COMPENSATION_VIEWS, compensationActive), [compensationActive]
  );
  const compensation = useDashboardChart(compensationConfig, filters, theme);
  const measured = compensation.rows.reduce((sum, row) => sum + row.row_count, 0);
  const grouping = compensationConfig.xDim === 'year' ? 'capture year'
    : compensationConfig.xDim === 'exposure_program' ? 'exposure program' : 'metering mode';

  const media = filters.media;
  const mediaLabel = media === 'all' ? 'Items' : media === 'videos' ? 'Videos' : 'Photos';
  const camerasOption = useMemo(
    () => buildSeriesOption({ ...activeCamerasConfig, media }, data.cameras, theme),
    [activeCamerasConfig, data.cameras, theme, media]
  );

  const cameraBrandsOption = useMemo(
    () => buildSeriesOption({ ...TOP_CAMERA_BRANDS_CONFIG, media }, data.cameraBrands, theme),
    [data.cameraBrands, theme, media]
  );

  const lensBrandsOption = useMemo(
    () => buildSeriesOption({ ...TOP_LENS_BRANDS_CONFIG, media }, data.lensBrands, theme),
    [data.lensBrands, theme, media]
  );

  const lensTypesOption = useMemo(
    () => buildSeriesOption({ ...LENS_TYPES_CONFIG, media }, data.lensTypes, theme),
    [data.lensTypes, theme, media]
  );

  const lensSpeedClassesOption = useMemo(
    () => buildSeriesOption({ ...LENS_SPEED_CLASSES_CONFIG, media }, data.lensSpeedClasses, theme),
    [data.lensSpeedClasses, theme, media]
  );

  const sensorFormatsOption = useMemo(
    () => buildSeriesOption({ ...SENSOR_FORMATS_CONFIG, media }, data.sensorFormats, theme),
    [data.sensorFormats, theme, media]
  );

  const cameraMountsOption = useMemo(
    () => buildSeriesOption({ ...CAMERA_MOUNTS_CONFIG, media }, data.cameraMounts, theme),
    [data.cameraMounts, theme, media]
  );

  const apertureOption = useMemo(
    () => buildSeriesOption({ ...APERTURE_CONFIG, media }, data.apertures, theme),
    [data.apertures, theme, media]
  );

  const shutterOption = useMemo(
    () => buildSeriesOption({ ...SHUTTER_CONFIG, media }, data.shutters, theme),
    [data.shutters, theme, media]
  );

  const isoOption = useMemo(
    () => buildSeriesOption({ ...ISO_CONFIG, media }, data.isos, theme),
    [data.isos, theme, media]
  );

  const heatmap = useMemo(() => {
    const focalLengths = heatmapAxisLabels(HEATMAP_CONFIG.xDim, data.heatmap.map(cell => cell.x_val));
    const apertures = heatmapAxisLabels(HEATMAP_CONFIG.yDim, data.heatmap.map(cell => cell.y_val));
    return {
      option: buildHeatmapEChartOption(data.heatmap, theme, focalLengths, apertures),
      focalLengths,
      apertures,
    };
  }, [data.heatmap, theme]);

  const { kpis } = data;
  const { topCamera, topLens } = kpis;
  const shareTitle = `Share of ${countLabel(kpis.totalShots, 'matching entry', 'matching entries')}`;
  const { total, unknown, inferred } = data.lensCoverage;
  const lensesSubtitle = activeLensesConfig.breakdownDim === 'focal_length_bucket'
    ? 'Top 15 lenses by actual focal range · Unknown when focal length is missing'
    : activeLensesConfig.breakdownDim === 'year'
      ? 'Top 15 lenses by capture year · Unknown when date is missing'
      : 'Top 15 lenses by camera · up to 50 named cameras, Unknown and Other';
  const focalTitle = focalConfig.metric === 'pick_rate' ? 'Pick Rate' : mediaLabel;
  const focalSubtitle = focalConfig.metric === 'pick_rate' ? 'Share flagged as picked · click a point to filter'
    : focalConfig.breakdownDim === 'lens_type' ? 'Prime, Zoom and Unknown · click a bar to filter'
      : '35mm-equivalent focal length range (click a bar to filter)';
  return (
    <>
      <section className="kpi-grid" aria-label="Gear Summary KPIs">
        <article className="kpi-card">
          <span className="kpi-label">Camera Models</span>
          <span className="kpi-value">{kpis.camerasCount.toLocaleString()}</span>
          <span className="kpi-sub">{countLabel(kpis.cameraBrandsCount, 'brand')}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Lenses</span>
          <span className="kpi-value">{kpis.lensesCount.toLocaleString()}</span>
          <span className="kpi-sub">{countLabel(kpis.lensBrandsCount, 'brand')}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Top Camera</span>
          <span
            className="kpi-value"
            title={topCamera?.name}
            style={TRUNCATED_KPI_VALUE_STYLE}
          >
            {topCamera ? topCamera.name : '—'}
          </span>
          <span className="kpi-sub" title={topCamera ? shareTitle : undefined}>
            {topCamera
              ? `${topCamera.count.toLocaleString()} · ${formatSharePct(topCamera.count, kpis.totalShots)}`
              : kpis.totalShots ? 'No known camera' : 'No matches'}
          </span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Top Lens</span>
          <span
            className="kpi-value"
            title={topLens?.name}
            style={TRUNCATED_KPI_VALUE_STYLE}
          >
            {topLens ? topLens.name : '—'}
          </span>
          <span className="kpi-sub" title={topLens ? shareTitle : undefined}>
            {topLens
              ? `${topLens.count.toLocaleString()} · ${formatSharePct(topLens.count, kpis.totalShots)}`
              : kpis.totalShots ? 'No known lens' : 'No matches'}
          </span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Sensor Formats</span>
          <span className="kpi-value">{kpis.sensorFormatsCount.toLocaleString()}</span>
          <span className="kpi-sub">{countLabel(kpis.cameraMountsCount, 'mount')}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Median Focal (35mm)</span>
          <span className="kpi-value">
            {formatGearMedianFocal(kpis.medianFocalLength35mm)}
          </span>
          <span className="kpi-sub">{countLabel(kpis.focalCount, 'reading')}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Median Aperture</span>
          <span className="kpi-value">
            {formatGearMedianAperture(kpis.medianAperture)}
          </span>
          <span className="kpi-sub">{countLabel(kpis.apertureCount, 'reading')}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Median ISO</span>
          <span className="kpi-value">
            {kpis.medianIso !== null ? kpis.medianIso.toLocaleString() : '—'}
          </span>
          <span className="kpi-sub">{countLabel(kpis.isoCount, 'reading')}</span>
        </article>
      </section>

      <div className="dashboard-grid">
        <EChartCard
          title="Top Camera Models"
          subtitle="Top 15 cameras by lens · up to 50 named lenses, Unknown and Other"
          className="col-6"
          height={360}
          option={camerasOption}
          loading={loading}
          emptyMessage={
            !loading && data.cameras.length === 0 ? 'No matching camera model data' : undefined
          }
          headerRight={
            <DashboardScaleSwitch
              label="Top cameras scale" value={cameraMode} count="stacked_hbar" share="stacked_hbar_100"
              onChange={mode => onGearChange({ cameraMode: mode })}
            />
          }
          onPointClick={(p) => onCrossFilter({ cameras: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(activeCamerasConfig)}
          onAddToDashboard={onAddToDashboard?.(activeCamerasConfig)}
        />

        <EChartCard
          title="Top Lenses"
          subtitle={lensesSubtitle}
          className="col-6"
          height={360}
          option={lensesChart.option}
          loading={lensesChart.loading}
          emptyMessage={lensesChart.issue ??
            (!lensesChart.loading && lensesChart.rows.length === 0 ? 'No matching lens data' : undefined)}
          headerRight={<>
            <DashboardScaleSwitch
              label="Top lenses scale" value={lensMode} count="stacked_hbar" share="stacked_hbar_100"
              onChange={mode => onGearChange({ lensMode: mode })}
            />
            <ChartViewSwitch
              config={activeLensesConfig} ariaLabel="Top lenses breakdown"
              onSelect={index => onSelectView?.('lenses', index)}
            />
          </>}
          onPointClick={(p) => onCrossFilter({ lenses: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(activeLensesConfig)}
          onAddToDashboard={onAddToDashboard?.(activeLensesConfig)}
        />

        <EChartCard
          title={`${mediaLabel} by Camera Brand`}
          subtitle="Camera brands stacked by sensor format (click bar to filter)"
          className="col-6"
          height={300}
          option={cameraBrandsOption}
          loading={loading}
          emptyMessage={
            !loading && data.cameraBrands.length === 0 ? 'No matching camera brand data' : undefined
          }
          onPointClick={(p) => onCrossFilter({ cameraBrands: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(TOP_CAMERA_BRANDS_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(TOP_CAMERA_BRANDS_CONFIG)}
        />

        <EChartCard
          title={`${mediaLabel} by Lens Brand`}
          subtitle={`Stacked by camera brand · Brand available for ${(total - unknown).toLocaleString()} of ${total.toLocaleString()} items`
            + ` · ${inferred.toLocaleString()} inferred · ${unknown.toLocaleString()} unknown`}
          className="col-6"
          height={300}
          option={lensBrandsOption}
          loading={loading}
          emptyMessage={
            !loading && data.lensBrands.length === 0 ? 'No matching lens brand data' : undefined
          }
          onPointClick={(p) => onCrossFilter({ lensBrands: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(TOP_LENS_BRANDS_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(TOP_LENS_BRANDS_CONFIG)}
        />

        <EChartCard
          title="Prime vs. Zoom"
          subtitle="Lens types by max aperture speed class · Unknown when speed is unavailable"
          className="col-6"
          height={280}
          option={lensTypesOption}
          loading={loading}
          emptyMessage={
            !loading && data.lensTypes.length === 0 ? 'No matching lens type data' : undefined
          }
          onPointClick={(p) => onCrossFilter({ lensTypes: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(LENS_TYPES_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(LENS_TYPES_CONFIG)}
        />

        <EChartCard
          title="Lens Speed Class"
          subtitle="Rated wide-open aperture tiers by lens type · Unknown when type is unavailable"
          className="col-6"
          height={280}
          option={lensSpeedClassesOption}
          loading={loading}
          emptyMessage={
            !loading && data.lensSpeedClasses.length === 0
              ? 'No matching lens speed class data'
              : undefined
          }
          onPointClick={(p) => onCrossFilter({ lensSpeedClasses: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(LENS_SPEED_CLASSES_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(LENS_SPEED_CLASSES_CONFIG)}
        />

        <EChartCard
          title={`${mediaLabel} by Sensor Format`}
          subtitle="Sensor size classes stacked by camera brand (click bar to filter)"
          className="col-6"
          height={300}
          option={sensorFormatsOption}
          loading={loading}
          emptyMessage={
            !loading && data.sensorFormats.length === 0
              ? 'No matching sensor format data'
              : undefined
          }
          onPointClick={(p) => onCrossFilter({ sensorFormats: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(SENSOR_FORMATS_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(SENSOR_FORMATS_CONFIG)}
        />

        <EChartCard
          title={`${mediaLabel} by Lens Mount`}
          subtitle="Camera lens mounts stacked by camera brand (click bar to filter)"
          className="col-6"
          height={300}
          option={cameraMountsOption}
          loading={loading}
          emptyMessage={
            !loading && data.cameraMounts.length === 0 ? 'No matching lens mount data' : undefined
          }
          onPointClick={(p) => onCrossFilter({ cameraMounts: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(CAMERA_MOUNTS_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(CAMERA_MOUNTS_CONFIG)}
        />

      <EChartCard
        title={`${focalTitle} by Focal Length (35mm)`}
        subtitle={focalSubtitle}
        className="col-6"
        height={310}
        option={focalChart.option}
        loading={focalChart.loading}
        emptyMessage={
          focalChart.issue ?? (!focalChart.loading && focalChart.rows.length === 0
            ? 'No matching focal length data'
            : undefined)
        }
        headerRight={
          <ChartViewSwitch config={focalConfig} ariaLabel="Focal length view" onSelect={index => onSelectView?.('focal', index)} />
        }
        onPointClick={(p) => onCrossFilter({ focalLength35mmBuckets: [p.name] })}
        onOpenInExplorer={() => onOpenInExplorer(focalConfig)}
        onAddToDashboard={onAddToDashboard?.(focalConfig)}
      />

      <EChartCard
        title="Aperture Distribution"
        subtitle="Click an aperture range to filter"
        className="col-6"
        height={310}
        option={apertureOption}
        loading={loading}
        emptyMessage={
          !loading && data.apertures.length === 0
            ? 'No matching aperture data'
            : undefined
        }
        onPointClick={(p) => onCrossFilter({ apertureBuckets: [p.name] })}
        onOpenInExplorer={() => onOpenInExplorer(APERTURE_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(APERTURE_CONFIG)}
      />

      <EChartCard
        title="Shutter Speed Distribution"
        subtitle="Click a shutter speed range to filter"
        className="col-6"
        height={310}
        option={shutterOption}
        loading={loading}
        emptyMessage={
          !loading && data.shutters.length === 0
            ? 'No matching shutter speed data'
            : undefined
        }
        onPointClick={(p) => onCrossFilter({ shutterBuckets: [p.name] })}
        onOpenInExplorer={() => onOpenInExplorer(SHUTTER_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(SHUTTER_CONFIG)}
      />

      <EChartCard
        title="ISO Sensitivity Distribution"
        subtitle="Click an ISO range to filter"
        className="col-6"
        height={310}
        option={isoOption}
        loading={loading}
        emptyMessage={
          !loading && data.isos.length === 0 ? 'No matching ISO data' : undefined
        }
        onPointClick={(p) => onCrossFilter({ isoBuckets: [p.name] })}
        onOpenInExplorer={() => onOpenInExplorer(ISO_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(ISO_CONFIG)}
      />

      <EChartCard
        title="Exposure Compensation at Capture"
        subtitle={loading || compensation.loading || compensation.issue || !measured
          ? `Share within each ${grouping}`
          : `Share within each ${grouping} · ${measured.toLocaleString()} of ${countLabel(kpis.totalShots, 'entry', 'entries')} with both readings`}
        className="col-12"
        height={330}
        option={compensation.option}
        loading={loading || compensation.loading}
        emptyMessage={compensation.issue ?? (!compensation.loading && !measured
          ? `No matching compensation and ${grouping} data. Reimport the .lrcat file to refresh an older snapshot.`
          : undefined)}
        headerRight={
          <ChartViewSwitch config={compensationConfig} ariaLabel="Exposure compensation view"
            onSelect={index => onSelectView?.('compensation', index)} />
        }
        onOpenInExplorer={() => onOpenInExplorer(compensationConfig)}
        onAddToDashboard={onAddToDashboard?.(compensationConfig)}
      />

      <EChartCard
        title="Focal Length (35mm) × Aperture Heatmap"
        subtitle="35mm-equivalent focal length and aperture combinations"
        className="col-12"
        height={380}
        option={heatmap.option}
        loading={loading}
        emptyMessage={
          !loading && data.heatmap.length === 0
            ? 'No matching focal length / aperture pairs'
            : undefined
        }
        onPointClick={(p) => {
          if (Array.isArray(p.value) && p.value.length >= 2) {
            const fl = heatmap.focalLengths[Number(p.value[0])];
            const ap = heatmap.apertures[Number(p.value[1])];
            if (fl && ap) {
              onCrossFilter({ focalLength35mmBuckets: [fl], apertureBuckets: [ap] });
            }
          }
        }}
        onOpenInExplorer={() => onOpenInExplorer(HEATMAP_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(HEATMAP_CONFIG)}
      />
      </div>
    </>
  );
}
