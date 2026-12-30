import { useMemo } from 'react';
import { ChartViewSwitch } from '../ChartViewSwitch';
import { EChartCard } from '../EChart';
import { countLabel } from './kpiText';
import {
  duckdbEngine,
  EMPTY_GEAR_KPIS,
} from '../../lib/duckdbEngine';
import {
  heatmapAxisLabels,
} from '../../lib/chartOptions';
import type { ExplorerChartConfig } from '../../types/photo';
import { dashboardViews } from '../../lib/chartViews';
import { stackScales } from '../../lib/explorerRules';
import type { GearState } from '../../lib/urlState';
import {
  CAMERA_MOUNTS_CONFIG,
  compensationViews,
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
import { useDashboardQuery } from './useDashboardQuery';
import { KpiDetail, KpiValue } from './DashboardKpi';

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

interface GearDashboardProps extends DashboardProps {
  gear: GearState;
  onGearChange: (patch: Partial<GearState>) => void;
}

const loadGear = (filters: DashboardProps['filters']) => duckdbEngine.queryGearKpis(filters);

export function GearDashboard({
  gear: { cameraMode, lensMode, compensationCount },
  onGearChange,
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer, onAddToDashboard,
  viewSelections,
  onSelectView,
}: GearDashboardProps) {
  const summary = useDashboardQuery(filters, loadGear);
  const kpis = summary.data ?? EMPTY_GEAR_KPIS;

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
    () => dashboardViews(compensationViews(compensationCount), compensationActive),
    [compensationActive, compensationCount]
  );
  const compensationScale = stackScales(compensationConfig)!;
  const compensation = useDashboardChart(compensationConfig, filters, theme);
  const measured = compensation.rows.reduce((sum, row) => sum + row.row_count, 0);
  const grouping = compensationConfig.xDim === 'year' ? 'capture year'
    : compensationConfig.xDim === 'exposure_program' ? 'exposure program' : 'metering mode';
  const compensationSubtitle = compensationCount ? `Count by ${grouping}` : `Share within each ${grouping}`;

  const media = filters.media;
  const mediaLabel = media === 'all' ? 'Items' : media === 'videos' ? 'Videos' : 'Photos';
  const cameras = useDashboardChart(activeCamerasConfig, filters, theme);
  const cameraBrands = useDashboardChart(TOP_CAMERA_BRANDS_CONFIG, filters, theme);
  const lensBrands = useDashboardChart(TOP_LENS_BRANDS_CONFIG, filters, theme);
  const lensTypes = useDashboardChart(LENS_TYPES_CONFIG, filters, theme);
  const lensSpeedClasses = useDashboardChart(LENS_SPEED_CLASSES_CONFIG, filters, theme);
  const sensorFormats = useDashboardChart(SENSOR_FORMATS_CONFIG, filters, theme);
  const cameraMounts = useDashboardChart(CAMERA_MOUNTS_CONFIG, filters, theme);
  const apertures = useDashboardChart(APERTURE_CONFIG, filters, theme);
  const shutters = useDashboardChart(SHUTTER_CONFIG, filters, theme);
  const isos = useDashboardChart(ISO_CONFIG, filters, theme);
  const heatmap = useDashboardChart(HEATMAP_CONFIG, filters, theme);
  const focalLengths = useMemo(
    () => heatmapAxisLabels(HEATMAP_CONFIG.xDim, heatmap.heatCells.map(cell => cell.x_val)),
    [heatmap.heatCells],
  );
  const apertureLabels = useMemo(
    () => heatmapAxisLabels(HEATMAP_CONFIG.yDim, heatmap.heatCells.map(cell => cell.y_val)),
    [heatmap.heatCells],
  );

  const { topCamera, topLens } = kpis;
  const shareTitle = `Share of ${countLabel(kpis.totalShots, 'matching entry', 'matching entries')}`;
  const { totalShots, unknownLensBrands, inferredLensBrands } = kpis;
  const brandSubtitle = totalShots > 0
    ? `Stacked by camera brand · Brand available for ${(totalShots - unknownLensBrands).toLocaleString()} of ${totalShots.toLocaleString()} items`
      + ` · ${inferredLensBrands.toLocaleString()} inferred · ${unknownLensBrands.toLocaleString()} unknown`
    : 'Stacked by camera brand';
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
      <section className="kpi-grid" aria-label="Gear Summary KPIs" aria-busy={summary.loading}>
        <article className="kpi-card">
          <span className="kpi-label">Camera Models</span>
          <KpiValue query={summary}>{kpis.camerasCount.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{countLabel(kpis.cameraBrandsCount, 'brand')}</KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Lenses</span>
          <KpiValue query={summary}>{kpis.lensesCount.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{countLabel(kpis.lensBrandsCount, 'brand')}</KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Top Camera</span>
          <KpiValue query={summary}
            title={topCamera?.name}
            style={TRUNCATED_KPI_VALUE_STYLE}
          >
            {topCamera ? topCamera.name : '—'}
          </KpiValue>
          <KpiDetail query={summary} title={topCamera ? shareTitle : undefined}>
            {topCamera
              ? `${topCamera.count.toLocaleString()} · ${formatSharePct(topCamera.count, kpis.totalShots)}`
              : kpis.totalShots ? 'No known camera' : 'No matches'}
          </KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Top Lens</span>
          <KpiValue query={summary}
            title={topLens?.name}
            style={TRUNCATED_KPI_VALUE_STYLE}
          >
            {topLens ? topLens.name : '—'}
          </KpiValue>
          <KpiDetail query={summary} title={topLens ? shareTitle : undefined}>
            {topLens
              ? `${topLens.count.toLocaleString()} · ${formatSharePct(topLens.count, kpis.totalShots)}`
              : kpis.totalShots ? 'No known lens' : 'No matches'}
          </KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Sensor Formats</span>
          <KpiValue query={summary}>{kpis.sensorFormatsCount.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{countLabel(kpis.cameraMountsCount, 'mount')}</KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Median Focal (35mm)</span>
          <KpiValue query={summary}>
            {formatGearMedianFocal(kpis.medianFocalLength35mm)}
          </KpiValue>
          <KpiDetail query={summary}>{countLabel(kpis.focalCount, 'reading')}</KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Median Aperture</span>
          <KpiValue query={summary}>
            {formatGearMedianAperture(kpis.medianAperture)}
          </KpiValue>
          <KpiDetail query={summary}>{countLabel(kpis.apertureCount, 'reading')}</KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Median ISO</span>
          <KpiValue query={summary}>
            {kpis.medianIso !== null ? kpis.medianIso.toLocaleString() : '—'}
          </KpiValue>
          <KpiDetail query={summary}>{countLabel(kpis.isoCount, 'reading')}</KpiDetail>
        </article>
      </section>

      <div className="dashboard-grid">
        <EChartCard
          title="Top Camera Models"
          subtitle="Top 15 cameras by lens · up to 50 named lenses, Unknown and Other"
          className="col-6"
          height={360}
          option={cameras.option}
          loading={cameras.loading}
          emptyMessage={cameras.issue ?? (!cameras.loading && !cameras.rows.length ? 'No matching camera model data' : undefined)}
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
          headerRight={
            <DashboardScaleSwitch
              label="Top lenses scale" value={lensMode} count="stacked_hbar" share="stacked_hbar_100"
              onChange={mode => onGearChange({ lensMode: mode })}
            />
          }
          viewControl={
            <ChartViewSwitch
              config={activeLensesConfig} ariaLabel="Top lenses breakdown"
              onSelect={index => onSelectView?.('lenses', index)}
            />
          }
          onPointClick={(p) => onCrossFilter({ lenses: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(activeLensesConfig)}
          onAddToDashboard={onAddToDashboard?.(activeLensesConfig)}
        />

        <EChartCard
          title={`${mediaLabel} by Camera Brand`}
          subtitle="Camera brands stacked by sensor format (click bar to filter)"
          className="col-6"
          height={300}
          option={cameraBrands.option}
          loading={cameraBrands.loading}
          emptyMessage={cameraBrands.issue ?? (!cameraBrands.loading && !cameraBrands.rows.length ? 'No matching camera brand data' : undefined)}
          onPointClick={(p) => onCrossFilter({ cameraBrands: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(TOP_CAMERA_BRANDS_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(TOP_CAMERA_BRANDS_CONFIG)}
        />

        <EChartCard
          title={`${mediaLabel} by Lens Brand`}
          subtitle={brandSubtitle}
          className="col-6"
          height={300}
          option={lensBrands.option}
          loading={lensBrands.loading}
          emptyMessage={lensBrands.issue ?? (!lensBrands.loading && !lensBrands.rows.length ? 'No matching lens brand data' : undefined)}
          onPointClick={(p) => onCrossFilter({ lensBrands: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(TOP_LENS_BRANDS_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(TOP_LENS_BRANDS_CONFIG)}
        />

        <EChartCard
          title="Prime vs. Zoom"
          subtitle="Lens types by max aperture speed class · Unknown when speed is unavailable"
          className="col-6"
          height={280}
          option={lensTypes.option}
          loading={lensTypes.loading}
          emptyMessage={lensTypes.issue ?? (!lensTypes.loading && !lensTypes.rows.length ? 'No matching lens type data' : undefined)}
          onPointClick={(p) => onCrossFilter({ lensTypes: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(LENS_TYPES_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(LENS_TYPES_CONFIG)}
        />

        <EChartCard
          title="Lens Speed Class"
          subtitle="Rated wide-open aperture tiers by lens type · Unknown when type is unavailable"
          className="col-6"
          height={280}
          option={lensSpeedClasses.option}
          loading={lensSpeedClasses.loading}
          emptyMessage={lensSpeedClasses.issue ?? (!lensSpeedClasses.loading && !lensSpeedClasses.rows.length ? 'No matching lens speed class data' : undefined)}
          onPointClick={(p) => onCrossFilter({ lensSpeedClasses: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(LENS_SPEED_CLASSES_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(LENS_SPEED_CLASSES_CONFIG)}
        />

        <EChartCard
          title={`${mediaLabel} by Sensor Format`}
          subtitle="Sensor size classes stacked by camera brand (click bar to filter)"
          className="col-6"
          height={300}
          option={sensorFormats.option}
          loading={sensorFormats.loading}
          emptyMessage={sensorFormats.issue ?? (!sensorFormats.loading && !sensorFormats.rows.length ? 'No matching sensor format data' : undefined)}
          onPointClick={(p) => onCrossFilter({ sensorFormats: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(SENSOR_FORMATS_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(SENSOR_FORMATS_CONFIG)}
        />

        <EChartCard
          title={`${mediaLabel} by Lens Mount`}
          subtitle="Camera lens mounts stacked by camera brand (click bar to filter)"
          className="col-6"
          height={300}
          option={cameraMounts.option}
          loading={cameraMounts.loading}
          emptyMessage={cameraMounts.issue ?? (!cameraMounts.loading && !cameraMounts.rows.length ? 'No matching lens mount data' : undefined)}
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
        viewControl={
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
        option={apertures.option}
        loading={apertures.loading}
        emptyMessage={apertures.issue ?? (!apertures.loading && !apertures.rows.length ? 'No matching aperture data' : undefined)}
        onPointClick={(p) => onCrossFilter({ apertureBuckets: [p.name] })}
        onOpenInExplorer={() => onOpenInExplorer(APERTURE_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(APERTURE_CONFIG)}
      />

      <EChartCard
        title="Shutter Speed Distribution"
        subtitle="Click a shutter speed range to filter"
        className="col-6"
        height={310}
        option={shutters.option}
        loading={shutters.loading}
        emptyMessage={shutters.issue ?? (!shutters.loading && !shutters.rows.length ? 'No matching shutter speed data' : undefined)}
        onPointClick={(p) => onCrossFilter({ shutterBuckets: [p.name] })}
        onOpenInExplorer={() => onOpenInExplorer(SHUTTER_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(SHUTTER_CONFIG)}
      />

      <EChartCard
        title="ISO Sensitivity Distribution"
        subtitle="Click an ISO range to filter"
        className="col-6"
        height={310}
        option={isos.option}
        loading={isos.loading}
        emptyMessage={isos.issue ?? (!isos.loading && !isos.rows.length ? 'No matching ISO data' : undefined)}
        onPointClick={(p) => onCrossFilter({ isoBuckets: [p.name] })}
        onOpenInExplorer={() => onOpenInExplorer(ISO_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(ISO_CONFIG)}
      />

      <EChartCard
        title="Exposure Compensation at Capture"
        subtitle={!summary.data || compensation.loading || compensation.issue || !measured
          ? compensationSubtitle
          : `${compensationSubtitle} · ${measured.toLocaleString()} of ${countLabel(kpis.totalShots, 'entry', 'entries')} with both readings`}
        className="col-12"
        height={330}
        option={compensation.option}
        loading={compensation.loading}
        emptyMessage={compensation.issue ?? (!compensation.loading && !measured
          ? summary.data?.totalShots === 0
            ? `No ${mediaLabel.toLowerCase()} match the current filters`
            : `No matching items with both exposure compensation and ${grouping} readings`
          : undefined)}
        headerRight={
          <DashboardScaleSwitch
            label="Exposure compensation scale" value={compensationCount ? compensationScale.count : compensationScale.share}
            {...compensationScale}
            onChange={scale => onGearChange({ compensationCount: scale === compensationScale.count || undefined })}
          />
        }
        viewControl={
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
        loading={heatmap.loading}
        emptyMessage={heatmap.issue ?? (!heatmap.loading && !heatmap.heatCells.length ? 'No matching focal length / aperture pairs' : undefined)}
        onPointClick={(p) => {
          if (Array.isArray(p.value) && p.value.length >= 2) {
            const fl = focalLengths[Number(p.value[0])];
            const ap = apertureLabels[Number(p.value[1])];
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
