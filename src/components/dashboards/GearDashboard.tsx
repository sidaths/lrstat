import { useEffect, useMemo, useState } from 'react';
import { EChartCard } from '../EChart';
import { SearchableSelectDropdown } from '../SearchableSelectDropdown';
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
import type { GearState } from '../../lib/urlState';
import {
  CAMERA_MOUNTS_CONFIG,
  formatGearMedianAperture,
  formatGearMedianFocal,
  formatSharePct,
  LENS_SPEED_CLASSES_CONFIG,
  LENS_TYPES_CONFIG,
  SENSOR_FORMATS_CONFIG,
  TOP_CAMERA_BRANDS_CONFIG,
  TOP_CAMERAS_CONFIG,
  TOP_LENS_BRANDS_CONFIG,
  TOP_LENSES_CONFIG,
} from './gearStats';
import type { DashboardProps } from './types';

const TRUNCATED_KPI_VALUE_STYLE = {
  fontSize: 18,
  maxInlineSize: '100%',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

const FOCAL_LENGTH_CONFIG: ExplorerChartConfig = {
  chartType: 'bar',
  xDim: 'focal_length_35mm_bucket',
  yDim: 'aperture_bucket',
  breakdownDim: 'none',
  metric: 'count',
  topN: 20,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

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
  lenses: ExplorerRow[];
  lensBrands: ExplorerRow[];
  lensTypes: ExplorerRow[];
  lensSpeedClasses: ExplorerRow[];
  lensCoverage: Awaited<ReturnType<typeof duckdbEngine.queryLensCoverage>>;
  focalLengths: ExplorerRow[];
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
  lenses: [],
  lensBrands: [],
  lensTypes: [],
  lensSpeedClasses: [],
  lensCoverage: { total: 0, unknown: 0, inferred: 0 },
  focalLengths: [],
  apertures: [],
  shutters: [],
  isos: [],
  heatmap: [],
};

interface GearDashboardProps extends DashboardProps {
  gear: GearState;
  onGearChange: (patch: Partial<GearState>) => void;
  onReviewLens?: (label: string) => void;
}

export function GearDashboard({
  gear: { cameraMode, lensMode },
  onGearChange,
  onReviewLens,
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer,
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
      duckdbEngine.queryExplorer(TOP_LENSES_CONFIG, filters),
      duckdbEngine.queryExplorer(TOP_LENS_BRANDS_CONFIG, filters),
      duckdbEngine.queryExplorer(LENS_TYPES_CONFIG, filters),
      duckdbEngine.queryExplorer(LENS_SPEED_CLASSES_CONFIG, filters),
      duckdbEngine.queryLensCoverage(filters),
      duckdbEngine.queryExplorer(FOCAL_LENGTH_CONFIG, filters),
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
          lenses,
          lensBrands,
          lensTypes,
          lensSpeedClasses,
          lensCoverage,
          focalLengths,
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
            lenses,
            lensBrands,
            lensTypes,
            lensSpeedClasses,
            lensCoverage,
            focalLengths,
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

  const activeLensesConfig = useMemo<ExplorerChartConfig>(
    () => ({ ...TOP_LENSES_CONFIG, chartType: lensMode }),
    [lensMode]
  );

  const media = filters.media;
  const mediaLabel = media === 'all' ? 'Items' : media === 'videos' ? 'Videos' : 'Photos';
  const camerasOption = useMemo(
    () => buildSeriesOption({ ...activeCamerasConfig, media }, data.cameras, theme),
    [activeCamerasConfig, data.cameras, theme, media]
  );

  const lensesOption = useMemo(
    () => buildSeriesOption({ ...activeLensesConfig, media }, data.lenses, theme),
    [activeLensesConfig, data.lenses, theme, media]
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

  const focalOption = useMemo(
    () => buildSeriesOption({ ...FOCAL_LENGTH_CONFIG, media }, data.focalLengths, theme),
    [data.focalLengths, theme, media]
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
  const reportLabels = [...new Set(data.lenses.map(row => row.x_val))];
  const { total, unknown, inferred } = data.lensCoverage;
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
            <div className="segmented" role="group" aria-label="Top cameras scale">
              <button
                type="button"
                aria-pressed={cameraMode === 'stacked_hbar'}
                onClick={() => onGearChange({ cameraMode: 'stacked_hbar' })}
              >
                Count
              </button>
              <button
                type="button"
                aria-pressed={cameraMode === 'stacked_hbar_100'}
                onClick={() => onGearChange({ cameraMode: 'stacked_hbar_100' })}
              >
                100%
              </button>
            </div>
          }
          onPointClick={(p) => onCrossFilter({ cameras: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(activeCamerasConfig)}
        />

        <EChartCard
          title="Top Lenses"
          subtitle="Top 15 lenses by camera · up to 50 named cameras, Unknown and Other"
          className="col-6"
          height={360}
          option={lensesOption}
          loading={loading}
          emptyMessage={
            !loading && data.lenses.length === 0 ? 'No matching lens data' : undefined
          }
          headerRight={<>
            {onReviewLens && !loading && reportLabels.length > 0 &&
              <div>
                <SearchableSelectDropdown id="gear-lens-report" value="" placeholder="Review lens reports"
                  ariaLabel="Review lens reports" searchPlaceholder="Find a chart label…"
                  groups={[{ id: 'reports', label: 'Lenses in this chart',
                    options: reportLabels.map((label, index) => ({ value: String(index), label })),
                  }]}
                  onChange={index => onReviewLens(reportLabels[Number(index)])} />
              </div>}
            <div className="segmented" role="group" aria-label="Top lenses scale">
              <button
                type="button"
                aria-pressed={lensMode === 'stacked_hbar'}
                onClick={() => onGearChange({ lensMode: 'stacked_hbar' })}
              >
                Count
              </button>
              <button
                type="button"
                aria-pressed={lensMode === 'stacked_hbar_100'}
                onClick={() => onGearChange({ lensMode: 'stacked_hbar_100' })}
              >
                100%
              </button>
            </div>
          </>}
          onPointClick={(p) => onCrossFilter({ lenses: [p.name] })}
          onOpenInExplorer={() => onOpenInExplorer(activeLensesConfig)}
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
        />

      <EChartCard
        title={`${mediaLabel} by Focal Length (35mm)`}
        subtitle="35mm-equivalent focal length range (click a bar to filter)"
        className="col-6"
        height={310}
        option={focalOption}
        loading={loading}
        emptyMessage={
          !loading && data.focalLengths.length === 0
            ? 'No matching focal length data'
            : undefined
        }
        onPointClick={(p) => onCrossFilter({ focalLength35mmBucket: p.name })}
        onOpenInExplorer={() => onOpenInExplorer(FOCAL_LENGTH_CONFIG)}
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
              onCrossFilter({ focalLength35mmBucket: fl, apertureBuckets: [ap] });
            }
          }
        }}
        onOpenInExplorer={() => onOpenInExplorer(HEATMAP_CONFIG)}
      />
      </div>
    </>
  );
}
