import type { ChartTableQuery } from './chartTable';
import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type {
  ActivityDateRange,
  CalendarBreakdown,
  ActivityType,
  CleanupRules,
  DimensionKey,
  EditFeatureKey,
  EmbeddedSnapshotMetadata,
  ExplorerChartConfig,
  GlobalFilters,
  GpsViewportBounds,
  LensDecision,
  MediaFilter,
  MetricKey,
} from '../types/photo';
import {
  buildAreaExactMedianQuery,
  buildCleanupViewSql,
  buildCountryInputsSql,
  buildExplorerQuery, buildExplorerTablePageQuery,
  buildFacetCondition,
  buildGpsBoundsClause,
  buildGpsPresenceSql,
  buildHeatmapQuery,
  buildExplorerHeatmapQuery,
  buildLensBrandNamesSql,
  buildLensContextSql,
  buildLensFacetOptionsSql,
  buildLensRenameSql,
  buildLensScopeJoin,
  buildPopulationClauses,
  buildWhereClause,
  createDefaultFilters,
  EDIT_FEATURE_DEFS,
  OFFLINE_GPS_SQL,
  SAVED_DEVELOP_COMPLETE_SQL,
  sqlQuote,
  tableMetricSqlColumn,
} from './sqlQueryBuilder';
import { SAVED_DEVELOP_COLUMNS } from './savedDevelopTools';
import { DEVELOP_KPIS, DEVELOP_KPI_KEYS } from './developKpis';
import type { CalendarBreakdownRow, CalendarRow } from './activityCalendar';
import { buildActivityCalendarBreakdownQuery, buildActivityCalendarQuery } from './activityCalendarQuery';
import {
  CULLING_RATES, FOCAL_35MM_SOURCE_AGGREGATES, FOCAL_35MM_SOURCE_COLUMNS, isActivityMetric,
  METRIC_DEFINITIONS, metricSql, PARAMETER_AVERAGE_PRECISION, STANDARD_EDIT_GAP_SECONDS,
  type Focal35SourceCounts,
} from './metrics';
import { isMaskTool, selectedDevelopTools, validDevelopTool } from './developToolSelection';
import { parseEmbeddedSnapshotMetadata } from './snapshotMeta';
import { validateCleanupRules } from './cleanupValidation';
import { deriveMediaCounts, type MediaFacetRow } from './mediaFacets';
import { singleFeatureStyle } from './editStyles';
import {
  buildDevelopActivityQuery, buildDevelopToolUseQuery, buildEditTimeCutoffsQuery,
  collectDevelopActivity, collectDevelopToolUse, collectEditTimeCutoffs,
  hasDevelopHistory, hasDevelopToolHistory, hasEditTimeCutoffs,
  type DevelopActivity, type DevelopActivityRow, type DevelopToolUse, type DevelopToolUseRow,
  type EditTimeCutoffs, type EditTimeCutoffsRow,
} from './developActivity';
import { EDIT_YEAR_UNAVAILABLE, hasEditTimeByYear } from './editYearQuery';
import {
  StaleRenameFilterCheck, type FilterGain, type RenameFilterCheck,
  type RenameFilterCounts, type RenameFilterPlan,
} from './cleanupFilterImpact';
import { renameFilterCheckSql, trackFilterGains } from './cleanupFilterQueries';
import type { ReviewField } from './cleanupReview';
import { buildCleanupNeeds } from './cleanupNeeds';
import { projectCountryAliases, type CountryValue } from './countryPreview';
import { perfMonitor } from './perfMonitor';
import { loadCameraSensorDb } from './cameraSensors';
import { cameraMetadataValues, resolveCameras } from './cameraMetadata';
import {
  withCameraRename,
  summarizeCameraRename,
  type CameraValue,
  type CameraRenamePreview,
} from './cameraPreview';
import { FOCAL_LENGTH_BUCKET_ORDER, SENSOR_FORMAT_ORDER } from './exifFormat';
import type { ExposureDistributionRow } from './exposureFacets';
import { indexGearBrands, type GearBrandRow } from './gearBrands';
import { indexFilterSearchTerms, indexLensSearchTerms, type LensSearchContext } from './filterSearchTerms';
import { validateLensDecisions } from './lensProfiles';
import type { LensBrandInput } from './lensBrandPreview';
import { lensMetadataKey, resolveLensSpecs } from './lensMetadata';
import type { LensSpecOverride } from './lensSpecOverrides';
import { loadLensDb } from './lensReferenceDb';
import type { LensReference } from './lensSuggestions';
import {
  LENS_APERTURE_TYPE_ORDER,
  LENS_FOCAL_CLASS_ORDER,
  LENS_SPEED_ORDER,
  LENS_TYPE_ORDER,
} from './lensSpecsParser';
import {
  canFormatBrand, groupLensReview, labelLenses, resolveLenses,
  type LensBodyGroup, type LensLabelInput,
} from './lensReview';

export interface LensReviewInput extends LensBrandInput {
  key: string;
  mid: string;
}

export interface SummaryKpis {
  totalShots: number;
  pickedCount: number;
  rated3PlusCount: number;
  camerasCount: number;
  lensesCount: number;
  cameraBrandsCount: number;
  lensBrandsCount: number;
  countriesCount: number;
  citiesCount: number;
  shootingDays: number;
  datedCount: number;
  cameraModelCount: number;
  lensLabelCount: number;
  focalLengthCount: number;
  focalLength35mmCount: number;
  apertureCount: number;
  shutterCount: number;
  isoCount: number;
  clockCount: number;
  gpsCount: number;
  exposureBiasCount: number | null;
  stillCount: number;
  timedEditCount: number | null;
  editedCount: number;
  editedPct: number;
  firstCaptureDate: string | null;
  lastCaptureDate: string | null;
}

interface SelectionEditTime extends ActivityDateRange {
  seconds: number | null;
}

export const EMPTY_SUMMARY_KPIS: SummaryKpis = {
  totalShots: 0,
  pickedCount: 0,
  rated3PlusCount: 0,
  camerasCount: 0,
  lensesCount: 0,
  cameraBrandsCount: 0,
  lensBrandsCount: 0,
  countriesCount: 0,
  citiesCount: 0,
  shootingDays: 0,
  datedCount: 0,
  cameraModelCount: 0,
  lensLabelCount: 0,
  focalLengthCount: 0,
  focalLength35mmCount: 0,
  apertureCount: 0,
  shutterCount: 0,
  isoCount: 0,
  clockCount: 0,
  gpsCount: 0,
  exposureBiasCount: null,
  stillCount: 0,
  timedEditCount: null,
  editedCount: 0,
  editedPct: 0,
  firstCaptureDate: null,
  lastCaptureDate: null,
};

export interface SourceSizeCoverage {
  knownFiles: number;
  measuredFiles: number;
  bytes: number | null;
}

export interface CatalogDiagnostics {
  altitudeCount: number | null;
  totalMegapixels: number | null;
  videoSeconds: number | null;
  editSeconds: number | null;
  toolActions: number | null;
  recordedSourceBytes: number | null;
  medianSourceBytes: number | null;
}

function sourceFileSizesSql(where = ''): string {
  return `
    SELECT MAX(file_size_bytes) AS bytes
    FROM (SELECT source_file_id, file_size_bytes FROM photos_clean ${where}) AS selected
    WHERE source_file_id > 0
    GROUP BY source_file_id
  `;
}

export interface GearKpis {
  totalShots: number;
  topCamera: { name: string; count: number } | null;
  topLens: { name: string; count: number } | null;
  camerasCount: number;
  lensesCount: number;
  cameraBrandsCount: number;
  lensBrandsCount: number;
  unknownLensBrands: number;
  inferredLensBrands: number;
  sensorFormatsCount: number;
  cameraMountsCount: number;
  focalCount: number;
  apertureCount: number;
  isoCount: number;
  medianFocalLength35mm: number | null;
  medianAperture: number | null;
  medianIso: number | null;
}

export const EMPTY_GEAR_KPIS: GearKpis = {
  totalShots: 0,
  topCamera: null,
  topLens: null,
  camerasCount: 0,
  lensesCount: 0,
  cameraBrandsCount: 0,
  lensBrandsCount: 0,
  unknownLensBrands: 0,
  inferredLensBrands: 0,
  sensorFormatsCount: 0,
  cameraMountsCount: 0,
  focalCount: 0,
  apertureCount: 0,
  isoCount: 0,
  medianFocalLength35mm: null,
  medianAperture: null,
  medianIso: null,
};

export interface BrandedFilterOption {
  value: string;
  brands: string[];
  count: number;
}

// Cleanup can give two brands a shared display name. Count brand and
// model alternatives separately so each matches its own SQL predicate.
function gearOptions(rows: { value: string; brand: string; count: number }[]) {
  const byModel = new Map<string, BrandedFilterOption>();
  const byBrand = new Map<string, number>();
  for (const row of rows) {
    const value = String(row.value);
    const brand = String(row.brand ?? 'Unknown');
    const count = Number(row.count);
    const model = byModel.get(value) ?? { value, brands: [] as string[], count: 0 };
    model.brands.push(brand);
    model.count += count;
    byModel.set(value, model);
    byBrand.set(brand, (byBrand.get(brand) ?? 0) + count);
  }
  const byCount = (a: { value: string; count: number }, b: { value: string; count: number }) =>
    b.count - a.count || a.value.localeCompare(b.value);
  return {
    models: [...byModel.values()].sort(byCount),
    brands: Array.from(byBrand, ([value, count]) => ({ value, count })).sort(byCount),
  };
}

export interface FilterOptions {
  totalCount: number;
  suspectedClockResetCount: number;
  virtualCopyCount: number;
  years: number[];
  minDate: string | null;
  maxDate: string | null;
  cameras: BrandedFilterOption[];
  cameraBrands: { value: string; count: number }[];
  sensorFormats: { value: string; count: number }[];
  cameraTypes: { value: string; count: number }[];
  cameraMounts: { value: string; count: number }[];
  lenses: BrandedFilterOption[];
  lensBrands: { value: string; count: number }[];
  lensTypes: { value: string; count: number }[];
  lensSpeedClasses: { value: string; count: number }[];
  lensApertureTypes: { value: string; count: number }[];
  focalLength35mmBuckets: { value: string; count: number }[];
  lensFocalClasses: { value: string; count: number }[];
  lensFocalCoverages: { value: string; count: number }[];
  lensTraits: { value: string; count: number }[];
  countries: { value: string; count: number }[];
  fileFormats: { value: string; count: number }[];
  shoots: { value: string; count: number }[];
  colorLabels: { value: string; count: number }[];
  gpsCounts: {
    all: number;
    withGps: number;
    withoutGps: number;
    offlineGps: number;
  };
  mediaFacetRows: readonly MediaFacetRow[];
  invalidDateCount: number;
  mediaCounts: Record<MediaFilter, number>;
  /** Eligible items by media after catalogue-wide date, clock and copy exclusions. */
  mediaTotals: Record<MediaFilter, number>;
  ratingCounts: Record<number, number>;
  pickCounts: {
    picked: number;
    unflagged: number;
    rejected: number;
  };
  editCounts: {
    all: number;
    edited: number;
    unedited: number;
    features: Record<EditFeatureKey, number>;
    styles: { hdr_edit: number; bw: number; both: number };
  };
}

export type FilterSearchValueField = 'cities' | 'keywords' | 'collections';

export function createEmptyFilterOptions(): FilterOptions {
  const features = Object.fromEntries(
    EDIT_FEATURE_DEFS.map((d) => [d.key, 0])
  ) as Record<EditFeatureKey, number>;
  return {
    totalCount: 0,
    suspectedClockResetCount: 0,
    virtualCopyCount: 0,
    invalidDateCount: 0,
    years: [],
    minDate: null,
    maxDate: null,
    cameras: [],
    cameraBrands: [],
    sensorFormats: [],
    cameraTypes: [],
    cameraMounts: [],
    lenses: [],
    lensBrands: [],
    lensTypes: [],
    lensSpeedClasses: [],
    lensApertureTypes: [],
    focalLength35mmBuckets: [],
    lensFocalClasses: [],
    lensFocalCoverages: [],
    lensTraits: [],
    countries: [],
    fileFormats: [],
    shoots: [],
    colorLabels: [],
    gpsCounts: { all: 0, withGps: 0, withoutGps: 0, offlineGps: 0 },
    mediaFacetRows: [],
    mediaCounts: { photos: 0, videos: 0, all: 0 },
    mediaTotals: { photos: 0, videos: 0, all: 0 },
    ratingCounts: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    pickCounts: { picked: 0, unflagged: 0, rejected: 0 },
    editCounts: { all: 0, edited: 0, unedited: 0, features, styles: { hdr_edit: 0, bw: 0, both: 0 } },
  };
}

export interface PopulationCounts {
  row_count: number;
  eligible_count?: number;
  denominator_count?: number;
}

function populationCounts(row: PopulationCounts): PopulationCounts {
  const counts: PopulationCounts = { row_count: Number(row.row_count) };
  if (row.eligible_count != null) counts.eligible_count = Number(row.eligible_count);
  if (row.denominator_count !== undefined) counts.denominator_count = Number(row.denominator_count);
  return counts;
}

export interface ExplorerRow extends PopulationCounts, Partial<Focal35SourceCounts> {
  x_val: string;
  series_val: string;
  series_is_remainder?: true;
  metric_val: number | null;
  tableValues?: Partial<Record<MetricKey, number | null>>;
  edit_estimate_population?: number;
  iso_p10?: number | null;
  iso_p90?: number | null;
  metric_y_val?: number | null;
  eligible_y_count?: number;
  denominator_y_count?: number;
  cropped_count?: number;
  measured_crops?: number;
  negative_delay_count?: number;
  x_median?: number | null;
  y_median?: number | null;
}

type ExplorerSqlRow = Omit<ExplorerRow, 'series_val' | 'series_is_remainder' | 'tableValues'> &
  Partial<Record<`table_metric_${MetricKey}`, number | bigint | null>> & {
    series_val: string | null;
    remainder_label?: string | null;
  };

function explorerRow(row: ExplorerSqlRow, config: ExplorerChartConfig): ExplorerRow {
  const result: ExplorerRow = {
    x_val: String(row.x_val ?? 'Unknown'),
    series_val: String(row.series_val ?? row.remainder_label ?? 'Total'),
    ...(row.remainder_label == null ? {} : { series_is_remainder: true }),
    metric_val: row.metric_val === null ? null : Number(row.metric_val),
    ...(row.x_median === undefined ? {} : { x_median: row.x_median === null ? null : Number(row.x_median) }),
    ...(row.negative_delay_count == null ? {} : { negative_delay_count: Number(row.negative_delay_count) }),
    ...populationCounts(row),
  };
  if (row.iso_p10 !== undefined) result.iso_p10 = row.iso_p10 === null ? null : Number(row.iso_p10);
  if (row.iso_p90 !== undefined) result.iso_p90 = row.iso_p90 === null ? null : Number(row.iso_p90);
  if (row.edit_estimate_population != null) result.edit_estimate_population = Number(row.edit_estimate_population);
  for (const column of FOCAL_35MM_SOURCE_COLUMNS) {
    if (row[column] != null) result[column] = Number(row[column]);
  }
  if (config.chartType === 'table' && config.tableColumns) {
    result.tableValues = Object.fromEntries(config.tableColumns.map(metric => {
      const value = row[tableMetricSqlColumn(metric, config.metric)];
      return [metric, value == null ? null : Number(value)];
    }));
  }
  if (row.metric_y_val !== undefined) {
    result.metric_y_val = row.metric_y_val === null ? null : Number(row.metric_y_val);
    for (const key of ['eligible_y_count', 'denominator_y_count', 'cropped_count', 'measured_crops'] as const) {
      if (row[key] != null) result[key] = Number(row[key]);
    }
  }
  return result;
}

export interface HeatmapCell extends Partial<PopulationCounts> {
  x_val: string;
  y_val: string;
  metric_val: number | null;
}

export interface HeatmapResult extends HeatmapCell {
  row_count: number;
}

export interface HeatmapGrid {
  cells: HeatmapResult[];
  xs: string[];
  ys: string[];
}

function heatmapCell(row: HeatmapResult): HeatmapResult {
  return {
    x_val: String(row.x_val ?? 'Unknown'),
    y_val: String(row.y_val ?? 'Unknown'),
    metric_val: row.metric_val === null ? null : Number(row.metric_val),
    ...populationCounts(row),
  };
}

export interface ParameterAverageRow extends Focal35SourceCounts {
  year: number;
  photos: number;
  avg_aperture: number | null;
  avg_iso: number | null;
  avg_focal_length: number | null;
  avg_focal_length_35mm: number | null;
}

// A copy can match even when its original does not. Only Culling's
// Virtual Copies card relaxes this exclusion. Keep all other filters.
function copyCountSql(filters: GlobalFilters): string {
  if (!filters.excludeVirtualCopies) return 'COUNT(*) FILTER (WHERE is_virtual_copy)';
  const matching = buildFacetCondition(filters, { excludeVirtualCopies: false });
  return `(SELECT COUNT(*) FROM photos_clean WHERE is_virtual_copy AND ${matching})`;
}

interface CullingKpis {
  totalShots: number;
  sourceFiles: number;
  sizedFiles: number;
  lastExportDate: string | null;
  pickedCount: number;
  rejectedCount: number;
  rated3PlusCount: number;
  withKeywords: number;
  inCollections: number;
  withFaces: number;
  virtualCopies: number;
  totalIncludingVirtualCopies: number;
}

export const EMPTY_CULLING_KPIS: CullingKpis = {
  totalShots: 0,
  sourceFiles: 0,
  sizedFiles: 0,
  lastExportDate: null,
  pickedCount: 0,
  rejectedCount: 0,
  rated3PlusCount: 0,
  withKeywords: 0,
  inCollections: 0,
  withFaces: 0,
  virtualCopies: 0,
  totalIncludingVirtualCopies: 0,
};

export interface SavedDevelopCoverage {
  stills: number;
  complete: number;
  partial: number;
}

export interface DevelopStats {
  total: number;
  adjusted: number;
  reset: number;
  untouched: number;
  cropped: number;
  avgCropPct: number | null;
  masks: number;
  aiMasks: number;
  bw: number;
  hdrEdit: number;
  hdrMerge: number;
  pano: number;
  hdrPano: number;
  merged: number;
  pointColor: number;
  retouchAny: number;
  heal: number;
  clone: number;
  contentAwareRemove: number;
  generativeRemove: number;
  aiDenoise: number;
  superRes: number;
  rawDetails: number;
  externalEdit: number;
  profileCorrections: number;
  caRemoval: number;
  savedDevelopCoverage: SavedDevelopCoverage | null;
}

export interface DevelopTimelineRow {
  year: number;
  aiMasks: number;
  generativeRemove: number;
  hdrEdit: number;
  hdrMerge: number;
  pano: number;
  aiDenoise: number;
  cropped: number;
}

export interface GpsPointRow {
  lat: number;
  lon: number;
  cnt: number;
  country: string;
  city: string;
  /** Counts are present only for multiple known places in one cell. */
  countryCount?: number;
  cityCount?: number;
  /** Some, but not all, photos in the cell lack a country. */
  hasUnknownCountry?: true;
}

export interface LocationStats {
  total: number;
  withGps: number;
  withoutGps: number;
  lightroomLocations: number;
  offlineGpsFilled: number;
  noLocationName: number;
  countriesCount: number;
  citiesCount: number;
  withCity: number;
  shootingDays: number;
  gpsDays: number;
}

export const EMPTY_LOCATION_STATS: LocationStats = {
  total: 0,
  withGps: 0,
  withoutGps: 0,
  lightroomLocations: 0,
  offlineGpsFilled: 0,
  noLocationName: 0,
  countriesCount: 0,
  citiesCount: 0,
  withCity: 0,
  shootingDays: 0,
  gpsDays: 0,
};

export type { GpsViewportBounds };

export interface GpsViewSummary {
  total: number;
  minDate: string | null;
  maxDate: string | null;
}

export interface GpsQueryResult {
  points: GpsPointRow[];
  totalPhotosInView: number;
  minDate: string | null;
  maxDate: string | null;
  gridStepDeg: number;
  truncated: boolean;
}

export function gridStepForZoom(zoom: number): number {
  if (zoom < 1.8) return 1.5;
  if (zoom < 4) return 0.4;
  if (zoom < 10) return 0.1;
  if (zoom < 25) return 0.02;
  if (zoom < 80) return 0.004;
  return 0.0005;
}

export type ParquetLoadStage =
  | 'init_engine'
  | 'reading_parquet'
  | 'applying_rules'
  | 'finalizing';

interface EngineSession {
  db: Pick<AsyncDuckDB, 'registerFileBuffer' | 'copyFileToBuffer' | 'dropFile'> &
    Partial<Pick<AsyncDuckDB, 'terminate'>>;
  conn: Pick<AsyncDuckDBConnection, 'query' | 'insertArrowFromIPCStream'>;
}

export class DuckDbEngine {
  constructor(
    private session: EngineSession | null = null,
    private readonly getSensorDb = loadCameraSensorDb,
    private readonly getLensDb = loadLensDb
  ) {}

  private initPromise: Promise<void> | null = null;
  private hasData = false;
  private rawColumns = new Set<string>();
  private brandIndex = indexGearBrands([]);
  get gearBrands() { return this.brandIndex; }
  private searchTerms = indexFilterSearchTerms();
  get filterSearchTerms() { return this.searchTerms; }
  private countryNames: ReadonlySet<string> = new Set();
  get catalogCountries() { return this.countryNames; }
  private needs = buildCleanupNeeds();
  private lensLookup?: Awaited<ReturnType<DuckDbEngine['buildLensLookup']>>;
  get cleanupNeeds() { return this.needs; }
  get lensReference() { return this.lensLookup?.lensDb ?? null; }
  private lastEmbeddedMetadata: EmbeddedSnapshotMetadata | null = null;
  private virtualFileSeq = 0;
  private activeQueries = 0;
  private readonly lastFacets = new Map<string, { sql: string; rows: Promise<unknown[]> }>();
  private cleanupSettled: Promise<void> | null = null;
  private readonly pendingChartRows = new Map<string, Promise<unknown[]>>();

  private nextVirtualParquetName(prefix: string): string {
    this.virtualFileSeq += 1;
    return `${prefix}_${this.virtualFileSeq}.parquet`;
  }

  private decodeKvText(v: unknown): string {
    if (typeof v === 'string') return v;
    if (v instanceof Uint8Array) return new TextDecoder().decode(v);
    if (ArrayBuffer.isView(v)) {
      return new TextDecoder().decode(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    }
    return v == null ? '' : String(v);
  }

  private buildParquetCopyOptions(meta?: EmbeddedSnapshotMetadata | null): string {
    if (!meta) {
      return 'FORMAT PARQUET, COMPRESSION ZSTD';
    }
    return `FORMAT PARQUET, COMPRESSION ZSTD, KV_METADATA { lrstat_meta: ${sqlQuote(JSON.stringify(meta))} }`;
  }

  async init(): Promise<void> {
    if (this.session) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = perfMonitor.measureAsync('duckdb', 'duckdb:init', async () => {
      const duckdb = await perfMonitor.measureAsync('duckdb', 'duckdb:loadWrapper', () =>
        import('./duckdbBrowser').catch(cause => {
          throw new Error('Could not load the local database code. Please try again.', { cause });
        })
      );
      const bundle = await perfMonitor.measureAsync('duckdb', 'duckdb:selectBundle', () =>
        duckdb.selectLocalBundle()
      );
      const workerUrl = bundle.mainWorker!;
      const worker = new Worker(workerUrl);
      const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
      const db = new duckdb.AsyncDuckDB(logger, worker);
      try {
        await perfMonitor.measureAsync('duckdb', 'duckdb:instantiate', () =>
          db.instantiate(bundle.mainModule, bundle.pthreadWorker)
        );
        const conn = await perfMonitor.measureAsync('duckdb', 'duckdb:connect', () =>
          db.connect()
        );
        // DuckDB appends its engine version and selected WASM platform.
        const base = new URL(import.meta.env.BASE_URL, location.href);
        const repository = new URL('assets/duckdb', base);
        await perfMonitor.measureAsync('duckdb', 'duckdb:loadParquet', async () => {
          try {
            await conn.query(`SET custom_extension_repository = ${sqlQuote(repository.href)}; LOAD parquet`);
          } catch (cause) {
            throw new Error('Could not load the local Parquet module. Please try again.', { cause });
          }
        });
        this.session = { db, conn };
      } catch (error) {
        await db.terminate();
        throw error;
      }
    }).finally(() => {
      this.initPromise = null;
    });

    return this.initPromise;
  }

  private async ensureConn(): Promise<EngineSession> {
    await this.init();
    if (!this.session) {
      throw new Error('DuckDB failed to initialize');
    }
    return this.session;
  }

  private async runRows<T = Record<string, unknown>>(sql: string, label = 'sql'): Promise<T[]> {
    // Views share the transaction's connection. A history change can
    // request fresh rows even while editing controls are disabled.
    while (this.cleanupSettled) await this.cleanupSettled;
    return this.executeRows<T>(sql, label);
  }

  // Two cards can render the same data in different ways. Share only
  // outstanding SQL, and let each caller build its own result objects.
  private async chartRows<T>(sql: string, label: string): Promise<T[]> {
    while (this.cleanupSettled) await this.cleanupSettled;
    if (!this.hasData) return [];
    const pending = this.pendingChartRows.get(sql);
    if (pending) return pending as Promise<T[]>;
    const rows = this.executeRows<T>(sql, label);
    this.pendingChartRows.set(sql, rows);
    try {
      return await rows;
    } finally {
      // A retired revision's request can settle after a newer one starts.
      if (this.pendingChartRows.get(sql) === rows) this.pendingChartRows.delete(sql);
    }
  }

  // Wait for cleanup before calling this unless the read belongs to it.
  private async executeRows<T>(
    sql: string,
    label: string
  ): Promise<T[]> {
    const { conn } = this.session ?? await this.ensureConn();
    const perfOn = perfMonitor.isEnabled();
    let endSpan: ((extraMeta?: Record<string, unknown>) => unknown) | null = null;
    if (perfOn) {
      this.activeQueries += 1;
      endSpan = perfMonitor.start('query', label, { inFlight: this.activeQueries });
    }
    const rows: T[] = [];
    try {
      const res = await conn.query(sql);
      for (let i = 0; i < res.numRows; i++) {
        const row = res.get(i);
        if (!row) continue;
        const plain: Record<string, unknown> = {};
        for (const field of res.schema.fields) {
          const v = row[field.name];
          plain[field.name] = typeof v === 'bigint' ? Number(v) : v;
        }
        rows.push(plain as T);
      }
      return rows;
    } finally {
      if (perfOn) {
        this.activeQueries -= 1;
        endSpan?.({ rows: rows.length });
      }
    }
  }

  /**
   * Readers keep the current session until the candidate is fully prepared
   * and saved. A separate worker also isolates failures in the WASM runtime.
   */
  async replaceCatalog<T>(prepare: (candidate: DuckDbEngine) => Promise<T>): Promise<T> {
    const candidate = new DuckDbEngine(null, this.getSensorDb, this.getLensDb);
    try {
      const result = await prepare(candidate);
      this.clear();
      this.session = candidate.session;
      this.hasData = candidate.hasData;
      this.rawColumns = candidate.rawColumns;
      this.brandIndex = candidate.brandIndex;
      this.searchTerms = candidate.searchTerms;
      this.countryNames = candidate.countryNames;
      this.needs = candidate.needs;
      this.lensLookup = candidate.lensLookup;
      this.lastEmbeddedMetadata = candidate.lastEmbeddedMetadata;
      return result;
    } catch (error) {
      candidate.clear();
      throw error;
    }
  }

  /** Loads the ingestion worker's Arrow stream and materializes the cleaned catalog. */
  async loadFromArrowIPC(
    ipcBytes: Uint8Array,
    rules: CleanupRules,
    embeddedMeta?: EmbeddedSnapshotMetadata,
    overrides?: readonly LensSpecOverride[],
    decisions: readonly LensDecision[] = []
  ): Promise<void> {
    const { conn } = await this.ensureConn();
    this.lensLookup = undefined;
    await conn.query('DROP TABLE IF EXISTS photos_raw');
    await conn.insertArrowFromIPCStream(ipcBytes, {
      name: 'photos_raw',
      create: true,
    });
    this.hasData = true;
    this.lastEmbeddedMetadata = embeddedMeta ?? null;
    await this.applyCleanupRules(rules, decisions, undefined, overrides);
  }

  /** Loads an existing `.parquet` snapshot directly into `photos_raw`. */
  async loadFromParquet(
    parquetBytes: Uint8Array,
    rules: CleanupRules,
    onProgress?: (stage: ParquetLoadStage, percent: number, message: string) => void,
    decisionsFor: (metadata: EmbeddedSnapshotMetadata | null) => readonly LensDecision[] = () => [],
    overrides?: readonly LensSpecOverride[]
  ): Promise<{
    totalRows: number;
    photoCount: number;
    videoCount: number;
    withGpsCount: number;
    withoutGpsCount: number;
    lightroomLocationCount?: number;
    offlineGpsFilled?: number;
    embeddedMetadata: EmbeddedSnapshotMetadata | null;
  }> {
    return perfMonitor.measureAsync('duckdb', 'duckdb:loadFromParquet', async () => {
      onProgress?.('init_engine', 45, 'Starting DuckDB-WASM analytics engine...');
      const { db, conn } = await this.ensureConn();
      const tempFile = this.nextVirtualParquetName('lrstat_read');
      await perfMonitor.measureAsync('duckdb', 'parquet:registerBuffer', () =>
        db.registerFileBuffer(tempFile, parquetBytes.slice())
      );

      let embeddedMetadata: EmbeddedSnapshotMetadata | null = null;
      try {
        onProgress?.('reading_parquet', 65, 'Decompressing snapshot into memory...');
        await perfMonitor.measureAsync('duckdb', 'parquet:createPhotosRaw', () =>
          conn.query(
            `CREATE OR REPLACE TABLE photos_raw AS SELECT * FROM read_parquet('${tempFile}')`
          )
        );
        this.lensLookup = undefined;
        try {
          const kvRows = await perfMonitor.measureAsync('duckdb', 'parquet:kvMetadata', () =>
            this.runRows<{ key: unknown; value: unknown }>(
              `SELECT key, value FROM parquet_kv_metadata('${tempFile}')`,
              'parquet:kvMetadata'
            )
          );
          const match = kvRows.find((r) => this.decodeKvText(r.key) === 'lrstat_meta');
          if (match) {
            embeddedMetadata = parseEmbeddedSnapshotMetadata(this.decodeKvText(match.value));
          }
        } catch {
          // Older snapshots or files without readable KV metadata fall back to null.
        }
      } finally {
        await db.dropFile(tempFile).catch(() => {});
      }

      this.hasData = true;
      this.lastEmbeddedMetadata = embeddedMetadata;
      onProgress?.('applying_rules', 82, 'Applying cleanup rules & camera sensor database...');
      await perfMonitor.measureAsync('duckdb', 'parquet:applyCleanupRules', () =>
        this.applyCleanupRules(rules, decisionsFor(embeddedMetadata), undefined, overrides)
      );

      onProgress?.('finalizing', 94, 'Preparing catalog summary...');
      const counts = await perfMonitor.measureAsync('duckdb', 'parquet:countRaw', () =>
        this.runRows<{
          total_rows: number;
          photo_count: number;
          video_count: number;
          with_gps_count: number;
          without_gps_count: number;
          lightroom_location_count: number;
          offline_gps_filled: number;
          location_source_count: number;
        }>(
          `
        SELECT
          COUNT(*) AS total_rows,
          SUM(CASE WHEN is_video = FALSE THEN 1 ELSE 0 END) AS photo_count,
          SUM(CASE WHEN is_video = TRUE THEN 1 ELSE 0 END) AS video_count,
          COUNT(*) FILTER (WHERE ${buildGpsPresenceSql()}) AS with_gps_count,
          COUNT(*) FILTER (WHERE NOT ${buildGpsPresenceSql()}) AS without_gps_count,
          SUM(CASE WHEN location_source = 'lightroom' THEN 1 ELSE 0 END) AS lightroom_location_count,
          COUNT(*) FILTER (WHERE ${OFFLINE_GPS_SQL}) AS offline_gps_filled,
          COUNT(*) FILTER (WHERE location_source IN ('lightroom', 'none') OR ${OFFLINE_GPS_SQL})
            AS location_source_count
        FROM ${this.rawColumns.has('location_source')
          ? 'photos_raw'
          : '(SELECT *, NULL::VARCHAR AS location_source FROM photos_raw)'}
      `,
          'parquet:countRaw'
        )
      );

      const c = counts[0] ?? {
        total_rows: 0,
        photo_count: 0,
        video_count: 0,
        with_gps_count: 0,
        without_gps_count: 0,
        lightroom_location_count: 0,
        offline_gps_filled: 0,
        location_source_count: 0,
      };
      const hasLocationBreakdown = Number(c.location_source_count) === Number(c.total_rows);
      onProgress?.('finalizing', 100, 'Ready');
      return {
        totalRows: Number(c.total_rows ?? 0),
        photoCount: Number(c.photo_count ?? 0),
        videoCount: Number(c.video_count ?? 0),
        withGpsCount: Number(c.with_gps_count ?? 0),
        withoutGpsCount: Number(c.without_gps_count ?? 0),
        lightroomLocationCount: hasLocationBreakdown
          ? Number(c.lightroom_location_count ?? 0)
          : embeddedMetadata?.lightroomLocationCount,
        offlineGpsFilled: hasLocationBreakdown
          ? Number(c.offline_gps_filled ?? 0)
          : embeddedMetadata?.offlineGpsFilled,
        embeddedMetadata,
      };
    });
  }

  /** Detach the entire session so a failed DROP cannot leave a partial catalog. */
  clear(): void {
    const retired = this.session;
    this.pendingChartRows.clear();
    this.lastFacets.clear();
    this.session = null;
    this.hasData = false;
    this.rawColumns = new Set();
    this.brandIndex = indexGearBrands([]);
    this.searchTerms = indexFilterSearchTerms();
    this.countryNames = new Set();
    this.needs = buildCleanupNeeds();
    this.lensLookup = undefined;
    this.lastEmbeddedMetadata = null;
    void retired?.db.terminate?.().catch(error => console.warn('Worker cleanup failed', error));
  }

  /** Keep every derived table at its previous revision if validation or saving fails. */
  async trackCleanupEdit(field: ReviewField, filters: GlobalFilters, apply: () => Promise<void>) {
    return trackFilterGains(field, filters, sql => this.runRows<FilterGain>(sql, 'cleanup:filterGains'), apply);
  }

  async validateWorkspaceRules(rules: CleanupRules, decisions: readonly LensDecision[]): Promise<void> {
    validateLensDecisions(decisions);
    const { conn } = await this.ensureConn();
    await validateCleanupRules(rules, sql => conn.query(sql));
  }

  async applyCleanupRules(
    rules: CleanupRules, decisions: readonly LensDecision[] = [], persist?: () => void,
    overrides: readonly LensSpecOverride[] = [], filterCheck?: RenameFilterCheck,
  ): Promise<void> {
    return this.queueCleanup(async () => {
      await this.validateWorkspaceRules(rules, decisions);
      const { conn } = await this.ensureConn();
      if (!this.hasData) {
        persist?.();
        return;
      }
      this.lastFacets.clear();
      await this.commitCleanup(conn, rules, decisions, overrides, persist, filterCheck);
    });
  }

  async checkRenameFilterMatches(
    rules: CleanupRules, decisions: readonly LensDecision[], overrides: readonly LensSpecOverride[], plan: RenameFilterPlan,
  ): Promise<RenameFilterCounts[]> {
    if (!plan.scopes.length) return [];
    return this.queueCleanup(async () => {
      if (!this.hasData) throw new Error('Open a catalog to check filter matches.');
      await this.validateWorkspaceRules(rules, decisions);
      const { conn } = await this.ensureConn();
      const { before, after } = renameFilterCheckSql({
        mapping: plan.mapping,
        scopes: plan.scopes.map(({ filters, repair }) => ({
          before: filters, repaired: repair && { ...filters, ...repair.after },
        })),
      });
      await conn.query('BEGIN TRANSACTION');
      try {
        await conn.query(before);
        await this.materializeCleanup(rules, decisions, overrides);
        const [matches] = await this.executeRows<Record<string, number | null>>(after, 'cleanup:filterMatches');
        return plan.scopes.map((_, i) => ({
          before: Number(matches[`before${i}`]), after: Number(matches[`after${i}`]),
          repaired: matches[`repaired${i}`] == null ? undefined : Number(matches[`repaired${i}`]),
        }));
      } finally {
        await conn.query('ROLLBACK');
      }
    });
  }

  private async queueCleanup<T>(action: () => Promise<T>): Promise<T> {
    this.pendingChartRows.clear();
    const update = (this.cleanupSettled ?? Promise.resolve()).then(action);
    // Readers can proceed after either commit or rollback. Only the caller
    // requesting the change needs to handle a rejected edit.
    const settled = update.then(() => {}, () => {});
    this.cleanupSettled = settled;
    try {
      return await update;
    } finally {
      if (this.cleanupSettled === settled) this.cleanupSettled = null;
    }
  }

  private async commitCleanup(
    conn: EngineSession['conn'], rules: CleanupRules, decisions: readonly LensDecision[],
    overrides: readonly LensSpecOverride[], persist?: () => void, filterCheck?: RenameFilterCheck,
  ): Promise<void> {
    const check = filterCheck?.scopes.length ? renameFilterCheckSql(filterCheck) : undefined;
    await conn.query('BEGIN TRANSACTION');
    try {
      if (check) await conn.query(check.before);
      const { cameras, lenses, rawColumns } = await this.materializeCleanup(rules, decisions, overrides);
      if (check) {
        // Reference files may have become available since the user checked
        // the preview. Verify the final tables before saving any settings.
        const [matches] = await this.executeRows<Record<string, number | null>>(check.after, 'cleanup:verifyFilterMatches');
        if (filterCheck!.scopes.some((_, i) => matches[`repaired${i}`] == null)) throw new StaleRenameFilterCheck();
        await conn.query('DROP TABLE rename_filter_before');
      }
      const { identities, lensSpecsByKey } = lenses;
      // Reuse the distinct lookups for the whole snapshot, including
      // undated items and copies excluded from facets.
      const brands = indexGearBrands([
        ...cameras.map(({ name, brand }): GearBrandRow => ({ kind: 'cameras', model: name, brand })),
        ...identities.map(({ chartName, brand }): GearBrandRow => ({ kind: 'lenses', model: chartName, brand })),
      ]);
      const countries = await this.executeRows<Omit<CountryValue, 'count'>>(`
        SELECT COALESCE(country_raw, '') AS raw, rx_val AS key, country AS name FROM ctry_map
      `, 'country:labels');
      const searchTerms = indexFilterSearchTerms(cameras, countries, lenses.searchTerms);
      const needs = buildCleanupNeeds(cameras, identities.map(row => ({
        ...row, maker: row.beforeFormatting,
        specs: lensSpecsByKey.get(lensMetadataKey(row.cameraRaw, row.lensRaw, row.decisionId)),
      })), countries);
      persist?.();
      await conn.query('COMMIT');
      this.brandIndex = brands;
      this.searchTerms = searchTerms;
      this.countryNames = new Set(countries.map(country => country.name));
      this.needs = needs;
      this.lensLookup = lenses;
      this.rawColumns = rawColumns;
    } catch (error) {
      await conn.query('ROLLBACK').catch(() => {});
      throw error;
    }
  }

  private async materializeCleanup(
    rules: CleanupRules, decisions: readonly LensDecision[], overrides: readonly LensSpecOverride[]
  ) {
    return perfMonitor.measureAsync('duckdb', 'duckdb:applyCleanupRules', async () => {
      const { conn } = await this.ensureConn();

      const populateAliasTable = async (
        tableName: string,
        aliases: CleanupRules['camera']['aliases']
      ) => {
        await conn.query(
          `CREATE OR REPLACE TABLE ${tableName} (from_val VARCHAR, to_val VARCHAR)`
        );
        const seen = new Set<string>();
        const active: CleanupRules['camera']['aliases'] = [];
        for (const a of aliases) {
          if (!a.enabled || !a.from || !a.to || seen.has(a.from)) continue;
          seen.add(a.from);
          active.push(a);
        }
        if (active.length === 0) return;
        const values = active
          .map((a) => `(${sqlQuote(a.from)}, ${sqlQuote(a.to)})`)
          .join(', ');
        await conn.query(`INSERT INTO ${tableName} VALUES ${values}`);
      };

      await populateAliasTable('alias_lens', rules.lens.aliases);
      await populateAliasTable('alias_country', rules.country.aliases);
      await populateAliasTable('alias_lens_brand', rules.lensBrand?.aliases ?? []);

      const [schemaRows, cameras, lensDb] = await Promise.all([
        this.executeRows<{ column_name: string }>(
          'DESCRIBE photos_raw',
          'describe:photos_raw'
        ).catch(() => [] as { column_name: string }[]),
        // The resolver runs inside this transaction. Only previews wait for it.
        resolveCameras(rules, this.getSensorDb(), this.executeRows.bind(this)),
        this.getLensDb(),
      ]);

      const rawColumns = new Set(schemaRows.map(row => row.column_name));
      const hasNativeFocal35 = rawColumns.has('focal_length_35mm_raw');

      await conn.query(
        `CREATE OR REPLACE TABLE camera_metadata (
          camera_raw VARCHAR, alias_key VARCHAR, item_count BIGINT,
          database_name VARCHAR, mid_camera VARCHAR, name_source VARCHAR,
          camera VARCHAR, camera_brand VARCHAR,
          camera_mount VARCHAR, camera_type VARCHAR, crop_factor DOUBLE, crop_factor_source VARCHAR,
          brand_alias_id VARCHAR, brand_pattern VARCHAR, brand_pattern_id VARCHAR, database_brand VARCHAR,
          crop_key VARCHAR, crop_alias_id VARCHAR, crop_pattern DOUBLE, crop_pattern_id VARCHAR, database_crop DOUBLE
        )`
      );

      const metaRows = cameraMetadataValues(cameras);
      if (metaRows) {
        await conn.query(`INSERT INTO camera_metadata VALUES ${metaRows}`);
      }

      // A rename can supply a missing mount, so compare resolved mounts.
      // Take a value snapshot of ordered rules and scopes, even if edited in place.
      const cameraMountsByRaw = new Map(cameras.map(c => [c.raw, c.mount]));
      const signature = JSON.stringify([
        rules.lens, rules.lensBrand, decisions, overrides,
        [...cameraMountsByRaw].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
      ]);
      const lenses = this.lensLookup?.signature === signature && this.lensLookup.lensDb === lensDb
        ? this.lensLookup
        : await this.buildLensLookup(conn, rules, decisions, overrides, cameraMountsByRaw, lensDb, signature);

      await conn.query(buildCleanupViewSql(rules, { hasNativeFocal35, rawColumns, decisions }));
      return { cameras, lenses, rawColumns };
    });
  }

  private async buildLensLookup(
    conn: EngineSession['conn'], rules: CleanupRules, decisions: readonly LensDecision[],
    overrides: readonly LensSpecOverride[], cameraMountsByRaw: ReadonlyMap<string, string>,
    lensDb: readonly LensReference[] | null, signature: string,
  ) {
    const contexts = await this.executeRows<LensSearchContext & { min_f: number | null; max_f: number | null }>(
      buildLensContextSql(rules, decisions), 'lens:contexts',
    );
    const identities = await this.resolveLensLabels(
      resolveLenses(contexts, rules, decisions), rules, this.executeRows.bind(this),
    );
    const observedFocalsByKey = new Map(contexts.flatMap(r => r.min_f !== null && r.max_f !== null ? [
      [lensMetadataKey(r.cameraRaw, r.lensRaw, r.decisionId), { min: r.min_f, max: r.max_f }] as const,
    ] : []));
    const lensSpecsByKey = resolveLensSpecs(identities, lensDb ?? [], {
      cameraMountsByRaw,
      observedFocalsByKey, overrides,
    });
    const sqlNumber = (n: number | null | undefined) =>
      n !== null && n !== undefined && Number.isFinite(n) ? String(n) : 'NULL';
    const sqlStringList = (list: readonly string[] | undefined) =>
      list && list.length > 0 ? `[${list.map(sqlQuote).join(', ')}]` : '[]::VARCHAR[]';
    await conn.query(`CREATE OR REPLACE TEMP TABLE lens_map (
      lens_map_id INTEGER, camera_raw VARCHAR, lens_raw VARCHAR, decision_id VARCHAR, lens VARCHAR,
      model VARCHAR, lens_brand VARCHAR, maker VARCHAR, model_source VARCHAR, brand_source VARCHAR, reason VARCHAR,
      lens_type VARCHAR, lens_focal_min DOUBLE, lens_focal_max DOUBLE,
      lens_focal_class VARCHAR, lens_focal_classes VARCHAR[],
      lens_max_aperture_wide DOUBLE, lens_max_aperture_tele DOUBLE,
      lens_speed_class VARCHAR, lens_aperture_type VARCHAR,
      lens_traits VARCHAR[], lens_spec_source VARCHAR
    )`);
    if (identities.length) {
      const values = identities.map((row, index) => {
        const specs = lensSpecsByKey.get(lensMetadataKey(row.cameraRaw, row.lensRaw, row.decisionId));
        const baseValues = [
          row.cameraRaw, row.lensRaw, row.decisionId, row.chartName, row.model,
          row.brand, row.beforeFormatting, row.modelSource, row.brandSource, row.reason,
        ].map(s => s === null ? 'NULL' : sqlQuote(s));
        const specValues = [
          sqlQuote(specs?.lensType ?? 'Unknown'),
          sqlNumber(specs?.focalMin),
          sqlNumber(specs?.focalMax),
          sqlQuote(specs?.focalClass ?? 'Unknown'),
          sqlStringList(specs?.focalClasses),
          sqlNumber(specs?.maxApWide),
          sqlNumber(specs?.maxApTele),
          sqlQuote(specs?.speedClass ?? 'Unknown'),
          sqlQuote(specs?.apertureType ?? 'Unknown'),
          sqlStringList(specs?.traits),
          sqlQuote(specs?.specSource ?? 'unmatched'),
        ];
        return [index, ...baseValues, ...specValues].join(', ');
      });
      await conn.query(`INSERT INTO lens_map VALUES (${values.join('), (')})`);
    }
    const searchTerms = indexLensSearchTerms(contexts, identities);
    return { signature, lensDb, identities, lensSpecsByKey, searchTerms };
  }

  async exportCurrentParquet(embeddedMeta?: EmbeddedSnapshotMetadata | null): Promise<Uint8Array> {
    if (!this.hasData) throw new Error('No catalog snapshot loaded');
    const { db, conn } = await this.ensureConn();
    const copyOpts = this.buildParquetCopyOptions(embeddedMeta ?? this.lastEmbeddedMetadata);
    const tempFile = this.nextVirtualParquetName('lrstat_export');
    try {
      await conn.query(`COPY photos_raw TO '${tempFile}' (${copyOpts})`);
      return await db.copyFileToBuffer(tempFile);
    } finally {
      await db.dropFile(tempFile).catch(() => {});
    }
  }

  async querySourceSizeCoverage(filters?: GlobalFilters): Promise<SourceSizeCoverage | null> {
    if (!this.hasData || !this.rawColumns.has('source_file_id') || !this.rawColumns.has('file_size_bytes')) {
      return null;
    }
    const [row] = await this.runRows<{ known_files: number; measured_files: number; bytes: number | null }>(`
      WITH files AS (${sourceFileSizesSql(filters ? buildWhereClause(filters) : '')})
      -- Use a display value after summing the exact integer sizes.
      SELECT COUNT(*) AS known_files, COUNT(bytes) AS measured_files, SUM(bytes)::DOUBLE AS bytes
      FROM files
    `, 'sourceSizeCoverage');
    return {
      knownFiles: Number(row.known_files),
      measuredFiles: Number(row.measured_files),
      bytes: row.bytes === null ? null : Number(row.bytes),
    };
  }

  async queryCatalogDiagnostics(): Promise<CatalogDiagnostics | null> {
    if (!this.hasData) return null;
    // Count all entries as in Items, including virtual copies and undated photos.
    // Use the original dimensions before rounding the catalog total to MP.
    const columns = this.rawColumns;
    const megapixels = columns.has('width') && columns.has('height')
      ? 'CASE WHEN width > 0 AND height > 0 THEN width::DOUBLE * height / 1000000 ELSE megapixels END'
      : 'megapixels';
    const history = (column: string) => columns.has('develop_history_steps') && columns.has(column)
      ? `CASE WHEN NOT is_video AND develop_history_steps IS NOT NULL THEN ${column} END` : 'NULL::DOUBLE';
    const [items] = await this.runRows<Omit<CatalogDiagnostics, 'recordedSourceBytes' | 'medianSourceBytes'>>(`
      WITH entries AS (
        SELECT ${columns.has('xmp_gps_altitude')
          ? `(${buildGpsPresenceSql()}) AND isfinite(xmp_gps_altitude)` : 'NULL'} AS has_altitude,
          CASE WHEN NOT is_video THEN ${megapixels} END AS mp,
          ${columns.has('video_duration') ? 'CASE WHEN is_video THEN video_duration END' : 'NULL::DOUBLE'} AS duration,
          ${history(`develop_history_seconds_${STANDARD_EDIT_GAP_SECONDS}`)} AS edit_time,
          ${history('develop_history_tool_steps')} AS actions
        FROM photos_raw
      )
      SELECT ${columns.has('xmp_gps_altitude') ? 'COUNT(*) FILTER (WHERE has_altitude)' : 'NULL'} AS "altitudeCount",
        SUM(mp) FILTER (WHERE isfinite(mp) AND mp > 0) AS "totalMegapixels",
        SUM(duration) FILTER (WHERE isfinite(duration) AND duration > 0) AS "videoSeconds",
        SUM(edit_time) FILTER (WHERE isfinite(edit_time) AND edit_time >= 0) AS "editSeconds",
        (SUM(actions) FILTER (WHERE actions >= 0))::BIGINT AS "toolActions"
      FROM entries
    `, 'catalogItems');
    const hasFileSizes = this.rawColumns.has('source_file_id') && this.rawColumns.has('file_size_bytes');
    const [sizes] = hasFileSizes ? await this.runRows<{
      total_bytes: number | null; median_bytes: number | null;
    }>(`
      SELECT SUM(bytes)::DOUBLE AS total_bytes, MEDIAN(bytes::DOUBLE) AS median_bytes
      FROM (${sourceFileSizesSql()}) AS files
    `, 'catalogRecordedSize') : [];
    return {
      ...items,
      recordedSourceBytes: sizes?.total_bytes == null ? null : Number(sizes.total_bytes),
      medianSourceBytes: sizes?.median_bytes == null ? null : Number(sizes.median_bytes),
    };
  }

  async querySummaryKpis(filters: GlobalFilters): Promise<SummaryKpis> {
    if (!this.hasData) return { ...EMPTY_SUMMARY_KPIS };
    const whereSql = buildWhereClause(filters);
    const rows = await this.runRows<{
      total_shots: number;
      picked_count: number;
      rated_3_plus_count: number;
      cameras_count: number;
      lenses_count: number;
      camera_brands_count: number;
      lens_brands_count: number;
      countries_count: number;
      cities_count: number;
      shooting_days: number;
      dated_count: number;
      camera_model_count: number;
      lens_label_count: number;
      focal_length_count: number;
      focal_length_35mm_count: number;
      aperture_count: number;
      shutter_count: number;
      iso_count: number;
      clock_count: number;
      gps_count: number;
      exposure_bias_count: number | null;
      still_count: number;
      timed_edit_count: number | null;
      edited_count: number;
      edited_pct: number;
      first_capture_date: string | null;
      last_capture_date: string | null;
    }>(`
      SELECT
        COUNT(*) AS total_shots,
        ${CULLING_RATES.pick_rate.countSql} AS picked_count,
        ${CULLING_RATES.rated_3_plus_rate.countSql} AS rated_3_plus_count,
        COUNT(DISTINCT NULLIF(camera, 'Unknown')) AS cameras_count,
        COUNT(DISTINCT NULLIF(lens, 'Unknown')) AS lenses_count,
        COUNT(DISTINCT NULLIF(camera_brand, 'Unknown')) AS camera_brands_count,
        COUNT(DISTINCT NULLIF(lens_brand, 'Unknown')) AS lens_brands_count,
        COUNT(DISTINCT NULLIF(country, 'Unknown')) AS countries_count,
        COUNT(DISTINCT NULLIF(city, '')) AS cities_count,
        ${metricSql('distinct_days')} AS shooting_days,
        COUNT(capture_date) AS dated_count,
        COUNT(NULLIF(camera, 'Unknown')) AS camera_model_count,
        COUNT(NULLIF(lens_model, 'Unknown')) AS lens_label_count,
        COUNT(focal_length) FILTER (WHERE focal_length > 0 AND isfinite(focal_length)) AS focal_length_count,
        COUNT(focal_length_35mm) FILTER (WHERE focal_length_35mm > 0 AND isfinite(focal_length_35mm)) AS focal_length_35mm_count,
        COUNT(aperture) FILTER (WHERE aperture > 0 AND isfinite(aperture)) AS aperture_count,
        COUNT(shutter_seconds) FILTER (WHERE shutter_seconds > 0 AND isfinite(shutter_seconds)) AS shutter_count,
        COUNT(iso) AS iso_count,
        COUNT(capture_seconds) AS clock_count,
        COUNT(*) FILTER (WHERE has_gps) AS gps_count,
        ${this.rawColumns.has('xmp_exposure_bias_ev') ? 'COUNT(exposure_bias_ev)' : 'NULL'} AS exposure_bias_count,
        COUNT(*) FILTER (WHERE NOT is_video) AS still_count,
        ${this.rawColumns.has('develop_history_steps') && this.rawColumns.has('develop_history_seconds_120')
          ? 'COUNT(develop_history_seconds_120) FILTER (WHERE NOT is_video)' : 'NULL'} AS timed_edit_count,
        COUNT(*) FILTER (WHERE is_edited) AS edited_count,
        ROUND(100.0 * edited_count / NULLIF(total_shots, 0), 1) AS edited_pct,
        MIN(capture_date)::VARCHAR AS first_capture_date,
        MAX(capture_date)::VARCHAR AS last_capture_date
      FROM photos_clean
      ${whereSql}
    `,
      'summaryKpis'
    );

    const r = rows[0];
    return {
      totalShots: Number(r?.total_shots ?? 0),
      pickedCount: Number(r?.picked_count ?? 0),
      rated3PlusCount: Number(r?.rated_3_plus_count ?? 0),
      camerasCount: Number(r?.cameras_count ?? 0),
      lensesCount: Number(r?.lenses_count ?? 0),
      cameraBrandsCount: Number(r?.camera_brands_count ?? 0),
      lensBrandsCount: Number(r?.lens_brands_count ?? 0),
      countriesCount: Number(r?.countries_count ?? 0),
      citiesCount: Number(r?.cities_count ?? 0),
      shootingDays: Number(r?.shooting_days ?? 0),
      datedCount: Number(r?.dated_count ?? 0),
      cameraModelCount: Number(r?.camera_model_count ?? 0),
      lensLabelCount: Number(r?.lens_label_count ?? 0),
      focalLengthCount: Number(r?.focal_length_count ?? 0),
      focalLength35mmCount: Number(r?.focal_length_35mm_count ?? 0),
      apertureCount: Number(r?.aperture_count ?? 0),
      shutterCount: Number(r?.shutter_count ?? 0),
      isoCount: Number(r?.iso_count ?? 0),
      clockCount: Number(r?.clock_count ?? 0),
      gpsCount: Number(r?.gps_count ?? 0),
      exposureBiasCount: r?.exposure_bias_count == null ? null : Number(r.exposure_bias_count),
      stillCount: Number(r?.still_count ?? 0),
      timedEditCount: r?.timed_edit_count == null ? null : Number(r.timed_edit_count),
      editedCount: Number(r?.edited_count ?? 0),
      editedPct: Number(r?.edited_pct ?? 0),
      firstCaptureDate: r?.first_capture_date ?? null,
      lastCaptureDate: r?.last_capture_date ?? null,
    };
  }

  async querySelectionEditTime(filters: GlobalFilters): Promise<SelectionEditTime | null> {
    if (!this.hasData || filters.media === 'videos') return null;
    const timing = `develop_history_seconds_${STANDARD_EDIT_GAP_SECONDS}`;
    const hasHours = this.rawColumns.has('activity_hours');
    if (!hasHours && !this.rawColumns.has(timing)) return null;
    // Keep each photo's elapsed estimate on one row. The raw photo may have
    // many active hours, including export-only hours outside the edit span.
    const hours = `list_transform(list_filter(raw.activity_hours, h -> h.develop_actions > 0), h -> h.epoch_hour)`;
    const date = (bound: 'MIN' | 'MAX') => hasHours
      ? `make_timestamp(${bound}(list_${bound.toLowerCase()}(hours))::BIGINT * 3600000000)::DATE::VARCHAR`
      : 'NULL';
    const [result] = await this.runRows<SelectionEditTime>(`
      WITH photos AS (
        SELECT id, ${timing} AS seconds
        FROM photos_clean ${buildWhereClause({ ...filters, media: 'photos' })}
      ), selected AS (
        SELECT photos.seconds, ${hasHours ? hours : 'NULL'} AS hours
        FROM photos ${hasHours ? 'JOIN photos_raw raw USING (id)' : ''}
      )
      SELECT SUM(seconds) FILTER (WHERE isfinite(seconds) AND seconds >= 0) AS seconds,
        ${date('MIN')} AS "from", ${date('MAX')} AS "to"
      FROM selected
    `, 'selectionEditTime');
    return result;
  }

  async queryEditTimeCutoffs(filters: GlobalFilters): Promise<EditTimeCutoffs | null> {
    while (this.cleanupSettled) await this.cleanupSettled;
    if (!this.hasData || filters.media === 'videos' || !hasEditTimeCutoffs(this.rawColumns)) return null;
    const [summary] = await this.chartRows<EditTimeCutoffsRow>(buildEditTimeCutoffsQuery(filters), 'editTimeCutoffs');
    return collectEditTimeCutoffs(summary);
  }

  async queryGearKpis(filters: GlobalFilters): Promise<GearKpis> {
    if (!this.hasData) return { ...EMPTY_GEAR_KPIS };
    const whereSql = buildWhereClause(filters);
    const rows = await this.runRows<{
      total_shots: number;
      top_camera: string | null;
      top_camera_count: number | null;
      top_lens: string | null;
      top_lens_count: number | null;
      cameras_count: number;
      lenses_count: number;
      camera_brands_count: number;
      lens_brands_count: number;
      unknown_lens_brands: number;
      inferred_lens_brands: number;
      sensor_formats_count: number;
      camera_mounts_count: number;
      focal_count: number;
      aperture_count: number;
      iso_count: number;
      median_focal_length_35mm: number | null;
      median_aperture: number | null;
      median_iso: number | null;
    }>(`
      WITH filtered AS (
        SELECT camera, lens, camera_brand, lens_brand, lens_brand_source, sensor_format, camera_mount,
          CASE WHEN focal_length_35mm > 0 THEN focal_length_35mm END AS focal,
          CASE WHEN aperture > 0 THEN aperture END AS aperture, iso
        FROM photos_clean
        ${whereSql}
      ),
      top_camera AS (
        SELECT camera AS name, COUNT(*) AS count
        FROM filtered
        WHERE camera != 'Unknown'
        GROUP BY camera
        ORDER BY count DESC, camera ASC
        LIMIT 1
      ),
      top_lens AS (
        SELECT lens AS name, COUNT(*) AS count
        FROM filtered
        WHERE lens != 'Unknown'
        GROUP BY lens
        ORDER BY count DESC, lens ASC
        LIMIT 1
      )
      SELECT
        COUNT(*) AS total_shots,
        (SELECT name FROM top_camera) AS top_camera,
        (SELECT count FROM top_camera) AS top_camera_count,
        (SELECT name FROM top_lens) AS top_lens,
        (SELECT count FROM top_lens) AS top_lens_count,
        COUNT(DISTINCT NULLIF(camera, 'Unknown')) AS cameras_count,
        COUNT(DISTINCT NULLIF(lens, 'Unknown')) AS lenses_count,
        COUNT(DISTINCT NULLIF(camera_brand, 'Unknown')) AS camera_brands_count,
        COUNT(DISTINCT NULLIF(lens_brand, 'Unknown')) AS lens_brands_count,
        COUNT(*) FILTER (WHERE lens_brand = 'Unknown') AS unknown_lens_brands,
        COUNT(*) FILTER (WHERE lens_brand_source = 'inferred') AS inferred_lens_brands,
        COUNT(DISTINCT NULLIF(sensor_format, 'Unknown')) AS sensor_formats_count,
        COUNT(DISTINCT NULLIF(camera_mount, 'Unknown')) AS camera_mounts_count,
        COUNT(focal) AS focal_count,
        COUNT(aperture) AS aperture_count,
        COUNT(iso) AS iso_count,
        MEDIAN(focal) AS median_focal_length_35mm,
        MEDIAN(aperture) AS median_aperture,
        ${METRIC_DEFINITIONS.median_iso.aggregateSql} AS median_iso
      FROM filtered
    `,
      'gearKpis'
    );

    const r = rows[0];
    const finiteOrNull = (v: unknown): number | null =>
      v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null;
    const medianIso = finiteOrNull(r?.median_iso);
    return {
      totalShots: Number(r?.total_shots ?? 0),
      topCamera: r?.top_camera ? { name: r.top_camera, count: Number(r.top_camera_count) } : null,
      topLens: r?.top_lens ? { name: r.top_lens, count: Number(r.top_lens_count) } : null,
      camerasCount: Number(r?.cameras_count ?? 0),
      lensesCount: Number(r?.lenses_count ?? 0),
      cameraBrandsCount: Number(r?.camera_brands_count ?? 0),
      lensBrandsCount: Number(r?.lens_brands_count ?? 0),
      unknownLensBrands: Number(r?.unknown_lens_brands ?? 0),
      inferredLensBrands: Number(r?.inferred_lens_brands ?? 0),
      sensorFormatsCount: Number(r?.sensor_formats_count ?? 0),
      cameraMountsCount: Number(r?.camera_mounts_count ?? 0),
      focalCount: Number(r?.focal_count ?? 0),
      apertureCount: Number(r?.aperture_count ?? 0),
      isoCount: Number(r?.iso_count ?? 0),
      medianFocalLength35mm: finiteOrNull(r?.median_focal_length_35mm),
      medianAperture: finiteOrNull(r?.median_aperture),
      medianIso: medianIso !== null ? Math.round(medianIso) : null,
    };
  }

  async queryFilterCount(filters: GlobalFilters): Promise<number> {
    if (!this.hasData) return 0;
    const whereSql = buildWhereClause(filters);
    const rows = await this.runRows<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM photos_clean ${whereSql}`,
      'filterCount'
    );
    return Number(rows[0]?.cnt ?? 0);
  }

  // Each menu omits its own selection. Compare the full SQL so new filter
  // predicates automatically participate and retain just one result per menu.
  private facetRows<T>(sql: string, label: string): Promise<T[]> {
    const previous = this.lastFacets.get(label);
    if (previous?.sql === sql) return previous.rows as Promise<T[]>;
    const rows = this.runRows<T>(sql, label);
    this.lastFacets.set(label, { sql, rows });
    rows.catch(() => {
      if (this.lastFacets.get(label)?.rows === rows) this.lastFacets.delete(label);
    });
    return rows;
  }

  // Only the open Exposure picker needs the joint distribution. Omit all
  // three fields so editing or applying ranges can reuse the same rows.
  async queryExposureDistribution(filters: GlobalFilters): Promise<readonly ExposureDistributionRow[]> {
    if (!this.hasData) return [];
    const baseScope = buildPopulationClauses(filters).join(' AND ') || 'TRUE';
    const exposureCond = buildFacetCondition(filters, {
      isoBuckets: [], isoBucketsMatchNone: false,
      apertureBuckets: [], apertureBucketsMatchNone: false,
      shutterBuckets: [], shutterBucketsMatchNone: false,
    });
    return this.facetRows<ExposureDistributionRow>(
      `SELECT iso_bucket AS isoBucket, aperture_bucket AS apertureBucket,
              shutter_bucket AS shutterBucket, COUNT(*) FILTER (WHERE ${exposureCond}) AS count
       FROM photos_clean WHERE ${baseScope}
       GROUP BY iso_bucket, aperture_bucket, shutter_bucket`,
      'filterOpts:exposure'
    );
  }

  // Search only needs distinct names. Like the counted pickers, keep eligible
  // choices even when the current filters leave them with zero matches.
  async queryFilterSearchValues(filters: GlobalFilters, field: FilterSearchValueField): Promise<{ value: string }[]> {
    if (!this.hasData) return [];
    const population = buildPopulationClauses(filters).join(' AND ') || 'TRUE';
    const valueSql = {
      cities: 'city',
      keywords: 'UNNEST(keywords)',
      collections: 'UNNEST(collections)',
    }[field];
    return this.facetRows<{ value: string }>(
      `SELECT DISTINCT value
       FROM (SELECT ${valueSql} AS value FROM photos_clean WHERE ${population})
       WHERE value <> '' ORDER BY value`,
      `filterSearch:${field}`,
    );
  }

  // Leave the two list expansions off the global refresh path.
  async queryTagOptions(filters: GlobalFilters) {
    if (!this.hasData) return { keywords: [], collections: [] };
    const baseScope = buildPopulationClauses(filters).join(' AND ') || 'TRUE';
    // Expand each membership list independently. Equal display names in
    // different Lightroom hierarchies still match an item only once.
    const membershipOptions = (column: 'keywords' | 'collections', omit: Partial<GlobalFilters>) => {
      const condition = buildFacetCondition(filters, omit);
      return this.facetRows<{ value: string; count: number }>(
        `SELECT value, COUNT(*) FILTER (WHERE matches) AS count
         FROM (
           SELECT UNNEST(list_distinct(${column})) AS value, ${condition} AS matches
           FROM photos_clean WHERE ${baseScope} AND len(${column}) > 0
         ) WHERE value != '' GROUP BY value ORDER BY count DESC, value ASC`,
        'filterOpts:' + column
      );
    };
    const [keywords, collections] = await Promise.all([
      membershipOptions('keywords', { keywords: [] }),
      membershipOptions('collections', { collection: null }),
    ]);
    return { keywords, collections };
  }

  async queryCityOptions(filters: GlobalFilters): Promise<{ value: string; count: number }[]> {
    if (!this.hasData) return [];
    const baseScope = buildPopulationClauses(filters).join(' AND ') || 'TRUE';
    const condition = buildFacetCondition(filters, { cities: [], citiesMatchNone: false });
    const rows = await this.facetRows<{ value: string; count: number }>(
      `SELECT city AS value, COUNT(*) FILTER (WHERE ${condition}) AS count
       FROM photos_clean WHERE ${baseScope} AND city <> ''
       GROUP BY city ORDER BY count DESC, value ASC`,
      'filterOpts:cities',
    );
    return rows.map(({ value, count }) => ({ value, count: Number(count) }));
  }

  async queryFilterOptions(
    filters: GlobalFilters = createDefaultFilters()
  ): Promise<FilterOptions> {
    if (!this.hasData) {
      return createEmptyFilterOptions();
    }

    return perfMonitor.measureAsync('query', 'queryFilterOptions:total', async () => {
      const baseScope = buildPopulationClauses(filters).join(' AND ') || 'TRUE';
      const cameraCond = buildFacetCondition(filters, {
        cameras: [],
        excludedCameras: [],
        cameraBrands: [],
        camerasMatchNone: false,
      });
      const sensorFormatCond = buildFacetCondition(filters, {
        sensorFormats: [],
        sensorFormatsMatchNone: false,
      });
      const cameraTypeCond = buildFacetCondition(filters, {
        cameraTypes: [],
        cameraTypesMatchNone: false,
      });
      const cameraMountCond = buildFacetCondition(filters, {
        cameraMounts: [],
        cameraMountsMatchNone: false,
      });
      const lensCond = buildFacetCondition(filters, {
        lenses: [],
        excludedLenses: [],
        lensBrands: [],
        lensesMatchNone: false,
      });
      const countryCond = buildFacetCondition(filters, {
        countries: [],
        countriesMatchNone: false,
      });
      const gpsCond = buildFacetCondition(filters, { gps: 'all' });
      const offlineCond = buildFacetCondition(filters, { includeOfflineGps: true });
      const ratingCond = buildFacetCondition(filters, {
        minRating: 0,
        ratings: [],
        ratingsMatchNone: false,
      });
      const pickCond = buildFacetCondition(filters, {
        pick: 'all',
        picks: [],
        picksMatchNone: false,
      });
      const colorLabelCond = buildFacetCondition(filters, {
        colorLabels: [],
        colorLabelsMatchNone: false,
      });
      const legacyStyle = singleFeatureStyle(filters);
      const editCond = buildFacetCondition(filters, {
        editStatus: 'all',
        editFeatures: [],
        editFeaturesMatchNone: false,
        onlyHdr: filters.onlyHdr || legacyStyle === 'hdr_edit',
        onlyBw: filters.onlyBw || legacyStyle === 'bw',
      });
      const styleCond = buildFacetCondition(filters, {
        onlyHdr: false,
        onlyBw: false,
        editFeatures: legacyStyle ? [] : filters.editFeatures,
      });
      // Keep every row the Media draft can bring back.
      const mediaCond = buildFacetCondition(filters, {
        media: 'all',
        excludeInvalidDates: false,
        excludeVirtualCopies: false,
        fileFormats: [],
        fileFormatsMatchNone: false,
        shootNames: [],
      });

      const featureSelectSql = EDIT_FEATURE_DEFS.filter(d => !d.sourceColumn || this.rawColumns.has(d.sourceColumn)).map(
        (d) => `SUM(CASE WHEN (${editCond}) AND ${d.column} THEN 1 ELSE 0 END) AS feat_${d.key}`
      ).join(',\n        ');

      const [
        yearRows,
        cameraRows,
        sensorFormatRows,
        cameraTypeRows,
        cameraMountRows,
        lensRows,
        lensSpecRows,
        countryRows,
        mediaFacetRows,
        labelRows,
        summaryRows,
      ] = await Promise.all([
        this.facetRows<{ year: number }>(
          `SELECT DISTINCT year FROM photos_clean WHERE ${baseScope} AND year IS NOT NULL ORDER BY year ASC`,
          'filterOpts:years'
        ),
        this.facetRows<{ value: string; brand: string; count: number }>(
          `SELECT camera AS value, camera_brand AS brand, SUM(CASE WHEN ${cameraCond} THEN 1 ELSE 0 END) AS count FROM photos_clean WHERE ${baseScope} GROUP BY 1, 2 ORDER BY 1, 2`,
          'filterOpts:cameras'
        ),
        this.facetRows<{ value: string; count: number }>(
          `SELECT sensor_format AS value, SUM(CASE WHEN ${sensorFormatCond} THEN 1 ELSE 0 END) AS count FROM photos_clean WHERE ${baseScope} GROUP BY 1 ORDER BY count DESC, value ASC`,
          'filterOpts:sensorFormats'
        ),
        this.facetRows<{ value: string; count: number }>(
          `SELECT camera_type AS value, SUM(CASE WHEN ${cameraTypeCond} THEN 1 ELSE 0 END) AS count FROM photos_clean WHERE ${baseScope} GROUP BY 1 ORDER BY count DESC, value ASC`,
          'filterOpts:cameraTypes'
        ),
        this.facetRows<{ value: string; count: number }>(
          `SELECT camera_mount AS value, SUM(CASE WHEN ${cameraMountCond} THEN 1 ELSE 0 END) AS count FROM photos_clean WHERE ${baseScope} GROUP BY 1 ORDER BY count DESC, value ASC`,
          'filterOpts:cameraMounts'
        ),
        this.facetRows<{ value: string; brand: string; count: number }>(
          `SELECT lens AS value, lens_brand AS brand, SUM(CASE WHEN ${lensCond} THEN 1 ELSE 0 END) AS count FROM photos_clean WHERE ${baseScope} GROUP BY 1, 2 ORDER BY 1, 2`,
          'filterOpts:lenses'
        ),
        this.facetRows<{ facet: string; value: string; count: number }>(
          buildLensFacetOptionsSql(filters, baseScope),
          'filterOpts:lensSpecs'
        ),
        this.facetRows<{ value: string; count: number }>(
          `SELECT country AS value, SUM(CASE WHEN ${countryCond} THEN 1 ELSE 0 END) AS count FROM photos_clean WHERE ${baseScope} GROUP BY 1 ORDER BY count DESC, value ASC`,
          'filterOpts:countries'
        ),
        this.facetRows<MediaFacetRow>(
          `SELECT file_format AS format, shoot_name AS shootName, is_video AS isVideo,
                  is_virtual_copy AS isVirtualCopy, date_valid AS dateValid,
                  suspected_clock_reset AS clockReset,
                  COUNT(*) FILTER (WHERE ${mediaCond}) AS count
           FROM photos_clean
           GROUP BY file_format, shoot_name, is_video, is_virtual_copy, date_valid, suspected_clock_reset`,
          'filterOpts:fileFormats'
        ),
        this.facetRows<{ value: string; count: number }>(
          `SELECT color_label AS value, SUM(CASE WHEN ${colorLabelCond} THEN 1 ELSE 0 END) AS count FROM photos_clean WHERE ${baseScope} AND color_label != 'None' GROUP BY 1 ORDER BY count DESC, value ASC`,
          'filterOpts:colorLabels'
        ),
        this.facetRows<Record<string, number>>(
          `
        SELECT
          COUNT(*) AS total_count,
          COUNT(*) FILTER (WHERE is_video = TRUE) AS eligible_video_count,
          MIN(capture_date)::VARCHAR AS min_date,
          MAX(capture_date)::VARCHAR AS max_date,
          SUM(CASE WHEN (${gpsCond}) AND has_gps THEN 1 ELSE 0 END) AS with_gps,
          SUM(CASE WHEN (${gpsCond}) AND NOT has_gps THEN 1 ELSE 0 END) AS without_gps,
          COUNT(*) FILTER (WHERE (${offlineCond}) AND ${OFFLINE_GPS_SQL}) AS offline_gps,
          SUM(CASE WHEN (${ratingCond}) AND rating = 0 THEN 1 ELSE 0 END) AS r0,
          SUM(CASE WHEN (${ratingCond}) AND rating = 1 THEN 1 ELSE 0 END) AS r1,
          SUM(CASE WHEN (${ratingCond}) AND rating = 2 THEN 1 ELSE 0 END) AS r2,
          SUM(CASE WHEN (${ratingCond}) AND rating = 3 THEN 1 ELSE 0 END) AS r3,
          SUM(CASE WHEN (${ratingCond}) AND rating = 4 THEN 1 ELSE 0 END) AS r4,
          SUM(CASE WHEN (${ratingCond}) AND rating = 5 THEN 1 ELSE 0 END) AS r5,
          SUM(CASE WHEN (${pickCond}) AND pick = 1 THEN 1 ELSE 0 END) AS pick_picked,
          SUM(CASE WHEN (${pickCond}) AND pick = 0 THEN 1 ELSE 0 END) AS pick_unflagged,
          SUM(CASE WHEN (${pickCond}) AND pick = -1 THEN 1 ELSE 0 END) AS pick_rejected,
          SUM(CASE WHEN (${editCond}) AND is_edited THEN 1 ELSE 0 END) AS edited_count,
          SUM(CASE WHEN (${editCond}) AND NOT is_edited THEN 1 ELSE 0 END) AS unedited_count,
          COUNT(*) FILTER (WHERE (${styleCond}) AND is_hdr) AS style_hdr,
          COUNT(*) FILTER (WHERE (${styleCond}) AND is_bw) AS style_bw,
          COUNT(*) FILTER (WHERE (${styleCond}) AND is_hdr AND is_bw) AS style_both,
          ${featureSelectSql}
        FROM photos_clean
        WHERE ${baseScope}
      `,
          'filterOpts:summary'
        ),
      ]);

      const { models: cameras, brands: cameraBrands } = gearOptions(cameraRows);
      const { models: lenses, brands: lensBrands } = gearOptions(lensRows);
      const media = deriveMediaCounts(mediaFacetRows, filters);

      const s = summaryRows[0] ?? {};
      const features = Object.fromEntries(
        EDIT_FEATURE_DEFS.map((d) => [d.key, Number(s[`feat_${d.key}`] ?? 0)])
      ) as Record<EditFeatureKey, number>;

      const withGps = Number(s.with_gps ?? 0);
      const withoutGps = Number(s.without_gps ?? 0);
      const totalCount = Number(s.total_count ?? 0);
      const eligibleVideoCount = Number(s.eligible_video_count ?? 0);
      const editedCount = Number(s.edited_count ?? 0);
      const uneditedCount = Number(s.unedited_count ?? 0);

      const sortByCanonicalOrder = (
        rows: { value: string; count: number }[],
        order: readonly string[]
      ) => {
        const orderMap = new Map<string, number>(order.map((label, idx) => [label, idx]));
        return rows
          .map((r) => ({ value: String(r.value), count: Number(r.count) }))
          .sort(
            (a, b) =>
              (orderMap.get(a.value) ?? 999) - (orderMap.get(b.value) ?? 999) ||
              b.count - a.count ||
              a.value.localeCompare(b.value)
          );
      };
      const sensorFormats = sortByCanonicalOrder(sensorFormatRows, SENSOR_FORMAT_ORDER);
      const lensOptions = (facet: string) => lensSpecRows
        .filter(row => row.facet === facet).map(({ value, count }) => ({ value, count }));

      return {
        totalCount,
        years: yearRows.map((r) => Number(r.year)),
        minDate: (s.min_date as unknown as string | null) ?? null,
        maxDate: (s.max_date as unknown as string | null) ?? null,
        cameras,
        cameraBrands,
        sensorFormats,
        cameraTypes: cameraTypeRows.map((r) => ({
          value: String(r.value),
          count: Number(r.count),
        })),
        cameraMounts: cameraMountRows.map((r) => ({
          value: String(r.value),
          count: Number(r.count),
        })),
        lenses,
        lensBrands,
        lensTypes: sortByCanonicalOrder(lensOptions('lensTypes'), LENS_TYPE_ORDER),
        lensSpeedClasses: sortByCanonicalOrder(lensOptions('lensSpeedClasses'), LENS_SPEED_ORDER),
        lensApertureTypes: sortByCanonicalOrder(lensOptions('lensApertureTypes'), LENS_APERTURE_TYPE_ORDER),
        focalLength35mmBuckets: sortByCanonicalOrder(lensOptions('focalLength35mmBuckets'), FOCAL_LENGTH_BUCKET_ORDER),
        lensFocalClasses: sortByCanonicalOrder(lensOptions('lensFocalClasses'), LENS_FOCAL_CLASS_ORDER),
        lensFocalCoverages: sortByCanonicalOrder(lensOptions('lensFocalCoverages'), LENS_FOCAL_CLASS_ORDER),
        lensTraits: lensOptions('lensTraits'),
        countries: countryRows.map((r) => ({ value: String(r.value), count: Number(r.count) })),
        colorLabels: labelRows.map((r) => ({ value: String(r.value), count: Number(r.count) })),
        gpsCounts: {
          all: withGps + withoutGps,
          withGps,
          withoutGps,
          offlineGps: Number(s.offline_gps ?? 0),
        },
        mediaFacetRows,
        ...media,
        mediaTotals: {
          photos: totalCount - eligibleVideoCount,
          videos: eligibleVideoCount,
          all: totalCount,
        },
        ratingCounts: {
          0: Number(s.r0 ?? 0),
          1: Number(s.r1 ?? 0),
          2: Number(s.r2 ?? 0),
          3: Number(s.r3 ?? 0),
          4: Number(s.r4 ?? 0),
          5: Number(s.r5 ?? 0),
        },
        pickCounts: {
          picked: Number(s.pick_picked ?? 0),
          unflagged: Number(s.pick_unflagged ?? 0),
          rejected: Number(s.pick_rejected ?? 0),
        },
        editCounts: {
          all: editedCount + uneditedCount,
          edited: editedCount,
          unedited: uneditedCount,
          features,
          styles: { hdr_edit: Number(s.style_hdr ?? 0), bw: Number(s.style_bw ?? 0), both: Number(s.style_both ?? 0) },
        },
      };
    });
  }

  // Read the catalog's actual tools once, on demand. A saved choice must
  // remain selectable even if a global filter removes every matching photo.
  async queryDevelopTools(): Promise<string[]> {
    if (!this.hasData || !this.hasDatedDevelopTools()) return [];
    const rows = await this.facetRows<{ tool: string }>(`
      SELECT DISTINCT entry.tool AS tool
      FROM (SELECT UNNEST(develop_tool_hours) AS entry FROM photos_raw)
      WHERE entry.actions > 0 ORDER BY tool
    `, 'explorer:developTools');
    const tools = rows.map(row => row.tool).filter(validDevelopTool);
    // Masking is a picker shortcut. Each underlying action has just one key.
    const firstMask = tools.findIndex(isMaskTool);
    if (firstMask >= 0 && !tools.includes('masking')) tools.splice(firstMask, 0, 'masking');
    return tools;
  }

  private checkActivitySource(config: Pick<ExplorerChartConfig, 'metric' | 'xDim' | 'breakdownDim' | 'developTool' | 'developTools'>) {
    const { metric, xDim, breakdownDim } = config;
    if (!isActivityMetric(metric)) return;
    const tools = xDim === 'develop_tool' || breakdownDim === 'develop_tool' || selectedDevelopTools(config).length > 0;
    if (tools ? !this.hasDatedDevelopTools() : !this.rawColumns.has('activity_hours')) {
      throw new Error(`Reimport the Lightroom catalog to include ${tools ? 'dated Develop tools' : 'recorded activity'}.`);
    }
  }

  private checkEditYearSource({ xDim }: ExplorerChartConfig) {
    if (xDim === 'edit_year' && !hasEditTimeByYear(this.rawColumns)) throw new Error(EDIT_YEAR_UNAVAILABLE);
  }

  async queryExplorerPage(config: ExplorerChartConfig, filters: GlobalFilters, pageIndex: number, query?: ChartTableQuery) {
    if (!this.hasData) return { rows: [], totalRows: 0 };
    this.checkActivitySource(config);
    const sql = buildExplorerTablePageQuery(config, filters, pageIndex, query, this.rawColumns.has('activity_hours'));
    this.checkEditYearSource(config);
    const rows = await this.chartRows<ExplorerSqlRow & { total_rows: number }>(sql, 'explorer:tablePage');
    return { rows: rows.map(row => explorerRow(row, config)), totalRows: Number(rows[0]?.total_rows ?? 0) };
  }

  async queryExplorer(
    config: ExplorerChartConfig,
    filters: GlobalFilters
  ): Promise<ExplorerRow[]> {
    if (!this.hasData) return [];
    this.checkActivitySource(config);
    const sql = buildExplorerQuery(config, filters, undefined, this.rawColumns.has('activity_hours'));
    this.checkEditYearSource(config);
    const label = config.chartType === 'scatter' ? `explorer:scatter:${config.xDim}:${config.metric}×${config.yMetric ?? 'count'}`
      : `explorer:${config.xDim}${config.breakdownDim !== 'none' ? `×${config.breakdownDim}` : ''}:${config.metric}`;
    const medianSql = buildAreaExactMedianQuery(config, filters);

    let rows: ExplorerSqlRow[];
    let scalarMedian: number | undefined;
    let medianBySeries: Map<string | null, number> | null = null;

    if (medianSql) {
      const [explorerRows, medianRows] = await Promise.all([
        this.chartRows<ExplorerSqlRow>(sql, label),
        this.chartRows<{ series_val?: string | null; x_median: number | null }>(
          medianSql,
          `explorer:median:${config.xDim}`
        ),
      ]);
      rows = explorerRows;
      if (medianRows[0]?.series_val !== undefined) {
        medianBySeries = new Map();
        for (const mr of medianRows) {
          const raw = mr.x_median;
          if (raw !== null && raw !== undefined && Number.isFinite(Number(raw))) {
            medianBySeries.set(mr.series_val ?? null, Number(raw));
          }
        }
      } else {
        const raw = medianRows[0]?.x_median;
        if (raw !== null && raw !== undefined && Number.isFinite(Number(raw))) {
          scalarMedian = Number(raw);
        }
      }
    } else {
      rows = await this.chartRows<ExplorerSqlRow>(sql, label);
    }

    return rows.map((r) => {
      const rowMedian = medianBySeries ? medianBySeries.get(r.series_val) : scalarMedian;
      return {
        ...explorerRow(r, config),
        // Null means the series has no measured values. Omission means the
        // query did not request an exact median.
        ...(medianSql ? { x_median: rowMedian ?? null } : {}),
        ...(r.y_median !== undefined ? { y_median: r.y_median === null ? null : Number(r.y_median) } : {}),
      };
    });
  }

  activityCapabilities(): Record<ActivityType, boolean> {
    const hasHistory = this.rawColumns.has('activity_hours');
    return { captures: true, develop: hasHistory, exports: hasHistory };
  }

  hasDatedDevelopTools(): boolean {
    return this.rawColumns.has('develop_tool_hours');
  }

  async queryActivityCalendar(metric: ActivityType, filters: GlobalFilters, day?: string, range?: ActivityDateRange): Promise<CalendarRow[]> {
    if (!this.hasData) return [];
    const rows = await this.runRows<CalendarRow>(
      buildActivityCalendarQuery(metric, filters, day, range), `calendar:${metric}:${day ? 'hours' : 'dates'}`,
    );
    return rows.map(row => ({
      date: row.date, hour: row.hour === null ? null : Number(row.hour),
      count: Number(row.count), catalog_count: Number(row.catalog_count),
    }));
  }

  async queryActivityCalendarBreakdown(
    metric: ActivityType, filters: GlobalFilters, period: string, breakdown: Exclude<CalendarBreakdown, 'none'>,
    range?: ActivityDateRange,
  ): Promise<CalendarBreakdownRow[]> {
    if (!this.hasData || !this.activityCapabilities()[metric]) return [];
    if (breakdown === 'develop_tool' && (metric !== 'develop' || !this.hasDatedDevelopTools())) return [];
    const rows = await this.runRows<CalendarBreakdownRow>(
      buildActivityCalendarBreakdownQuery(metric, filters, period, breakdown, range), `calendar:${metric}:breakdown:${breakdown}`,
    );
    return rows.map(row => ({ ...row, count: Number(row.count) }));
  }

  async queryHeatmap(
    xDim: DimensionKey,
    yDim: DimensionKey,
    metric: MetricKey,
    filters: GlobalFilters,
    hideUnknown = true,
    developTool?: string | string[],
    range?: ActivityDateRange,
  ): Promise<HeatmapResult[]> {
    if (!this.hasData) return [];
    const tools = Array.isArray(developTool) ? { developTools: developTool } : { developTool };
    this.checkActivitySource({ metric, xDim, breakdownDim: yDim, ...tools });
    const sql = buildHeatmapQuery(xDim, yDim, metric, filters, hideUnknown, developTool, range);
    const rows = await this.chartRows<HeatmapResult>(sql, `heatmap:${xDim}×${yDim}:${metric}`);
    return rows.map(heatmapCell);
  }

  async queryExplorerHeatmap(config: ExplorerChartConfig, filters: GlobalFilters): Promise<HeatmapGrid> {
    const grid: HeatmapGrid = { cells: [], xs: [], ys: [] };
    if (!this.hasData) return grid;
    const { xDim, yDim, metric } = config;
    this.checkActivitySource({ ...config, breakdownDim: yDim });
    const rows = await this.chartRows<HeatmapResult & { kind: number; y_position: number | bigint }>(
      buildExplorerHeatmapQuery(config, filters), `heatmap:${xDim}×${yDim}:${metric}`,
    );
    // A grid ordered only by its dimensions has no standalone axis rows.
    // In that case every selected label occurs in at least one cell.
    if (rows[0]?.kind === 2) {
      grid.cells = rows.map(heatmapCell);
      grid.xs = [...new Set(grid.cells.map(cell => cell.x_val))];
      for (const row of rows) grid.ys[Number(row.y_position) - 1] = row.y_val;
      return grid;
    }
    for (const row of rows) {
      if (row.kind === 0) grid.xs.push(row.x_val);
      else if (row.kind === 1) grid.ys.push(row.y_val);
      else grid.cells.push(heatmapCell(row));
    }
    return grid;
  }

  async queryParameterAverages(filters: GlobalFilters): Promise<ParameterAverageRow[]> {
    if (!this.hasData) return [];
    const whereSql = buildWhereClause(filters);
    const cond = whereSql ? `${whereSql} AND date_valid AND year IS NOT NULL` : 'WHERE date_valid AND year IS NOT NULL';
    const rows = await this.runRows<ParameterAverageRow>(`
      SELECT
        year,
        COUNT(*) AS photos,
        ${metricSql('avg_aperture', PARAMETER_AVERAGE_PRECISION.avg_aperture)} AS avg_aperture,
        ${metricSql('avg_iso', PARAMETER_AVERAGE_PRECISION.avg_iso)} AS avg_iso,
        ${metricSql('avg_focal_length')} AS avg_focal_length,
        ${metricSql('avg_focal_length_35mm')} AS avg_focal_length_35mm,
        ${FOCAL_35MM_SOURCE_AGGREGATES}
      FROM photos_clean
      ${cond}
      GROUP BY year
      ORDER BY year ASC
    `,
      'parameterAverages'
    );
    return rows.map((r) => ({
      year: Number(r.year),
      photos: Number(r.photos),
      avg_aperture: r.avg_aperture !== null ? Number(r.avg_aperture) : null,
      avg_iso: r.avg_iso !== null ? Number(r.avg_iso) : null,
      avg_focal_length: r.avg_focal_length !== null ? Number(r.avg_focal_length) : null,
      focal35Native: Number(r.focal35Native),
      focal35Database: Number(r.focal35Database),
      focal35Override: Number(r.focal35Override),
      avg_focal_length_35mm:
        r.avg_focal_length_35mm !== null ? Number(r.avg_focal_length_35mm) : null,
    }));
  }

  async queryGpsViewSummary(filters: GlobalFilters, bounds?: GpsViewportBounds): Promise<GpsViewSummary> {
    if (!this.hasData) return { total: 0, minDate: null, maxDate: null };
    const condition = this.buildGpsMapWhere(filters, bounds);
    const rows = await this.runRows<{ total: number; min_date: string | null; max_date: string | null }>(
      `SELECT COUNT(*) AS total, MIN(capture_date)::VARCHAR AS min_date, MAX(capture_date)::VARCHAR AS max_date FROM photos_clean ${condition}`,
      'gps:count'
    );
    const row = rows[0];
    return {
      total: Number(row?.total ?? 0),
      minDate: row?.min_date ?? null,
      maxDate: row?.max_date ?? null,
    };
  }

  private buildGpsMapWhere(filters: GlobalFilters, bounds?: GpsViewportBounds): string {
    const where = buildWhereClause(filters);
    const gps = bounds ? buildGpsBoundsClause(bounds) : 'has_gps';
    return where ? `${where} AND ${gps}` : `WHERE ${gps}`;
  }

  async queryGpsPoints(
    filters: GlobalFilters,
    options?: {
      bounds?: GpsViewportBounds;
      countBounds?: GpsViewportBounds;
      gridStepDeg?: number;
      limit?: number;
    }
  ): Promise<GpsQueryResult> {
    const gridStepDeg = Math.max(0.00005, options?.gridStepDeg ?? 1.5);
    if (!this.hasData) {
      return { points: [], totalPhotosInView: 0, minDate: null, maxDate: null, gridStepDeg, truncated: false };
    }
    const cond = this.buildGpsMapWhere(filters, options?.bounds);
    const limit = Math.max(100, Math.min(8000, options?.limit ?? 3500));

    // A marker can filter by country only if every photo has that country.
    // Group repeated place names before counting them. Carry
    // coordinate sums so every photo still weighs equally in the centroid.
    type Cell = GpsPointRow & { countries: number; cities: number; missing_country: boolean };
    const [rows, summary] = await Promise.all([
      this.runRows<Cell>(`
        WITH locations AS (
          SELECT
            CAST(FLOOR(lat / ${gridStepDeg}) AS BIGINT) AS lat_cell,
            CAST(FLOOR(lon / ${gridStepDeg}) AS BIGINT) AS lon_cell,
            SUM(lat) AS lat_sum, SUM(lon) AS lon_sum, COUNT(*) AS photos,
            CASE WHEN LOWER(country) NOT IN ('', 'unknown') THEN country END AS known_country,
            NULLIF(city, '') AS known_city
          FROM photos_clean
          ${cond}
          GROUP BY lat_cell, lon_cell, country, city
        )
        SELECT
          SUM(lat_sum) / SUM(photos) AS lat,
          SUM(lon_sum) / SUM(photos) AS lon,
          SUM(photos)::BIGINT AS cnt,
          COUNT(DISTINCT known_country) AS countries,
          -- Namesakes across a border are distinct cities.
          COUNT(DISTINCT (known_country, known_city)) FILTER (WHERE known_city IS NOT NULL) AS cities,
          COUNT(known_country) < COUNT(*) AS missing_country,
          COALESCE(MIN(known_country), 'Unknown') AS country,
          CASE WHEN COUNT(known_city) = COUNT(*) THEN MIN(known_city) ELSE '' END AS city
        FROM locations
        GROUP BY lat_cell, lon_cell
        ORDER BY cnt DESC
        LIMIT ${limit}
      `,
        'gps:points'
      ),
      this.queryGpsViewSummary(filters, options?.countBounds ?? options?.bounds),
    ]);

    return {
      points: rows.map((r): GpsPointRow => {
        const hasUnknownCountry = r.missing_country && r.countries > 0;
        const mixed = r.countries > 1 || hasUnknownCountry;
        return {
          lat: Number(r.lat),
          lon: Number(r.lon),
          cnt: Number(r.cnt),
          country: mixed ? 'Unknown' : r.country,
          city: mixed || r.cities > 1 ? '' : r.city,
          ...(r.countries > 1 && { countryCount: r.countries }),
          ...(r.cities > 1 && { cityCount: r.cities }),
          ...(hasUnknownCountry && { hasUnknownCountry: true }),
        };
      }),
      totalPhotosInView: summary.total,
      minDate: summary.minDate,
      maxDate: summary.maxDate,
      gridStepDeg,
      truncated: rows.length >= limit,
    };
  }

  async queryLocationStats(filters: GlobalFilters): Promise<LocationStats> {
    if (!this.hasData) return { ...EMPTY_LOCATION_STATS };
    const whereSql = buildWhereClause(filters);
    const rows = await this.runRows<{
      total: number;
      with_gps: number;
      without_gps: number;
      lightroom_locations: number;
      offline_gps_filled: number;
      no_location_name: number;
      countries_count: number;
      cities_count: number;
      with_city: number;
      shooting_days: number;
      gps_days: number;
    }>(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN has_gps THEN 1 ELSE 0 END) AS with_gps,
        SUM(CASE WHEN NOT has_gps THEN 1 ELSE 0 END) AS without_gps,
        SUM(CASE WHEN location_source = 'lightroom' THEN 1 ELSE 0 END) AS lightroom_locations,
        COUNT(*) FILTER (WHERE ${OFFLINE_GPS_SQL}) AS offline_gps_filled,
        SUM(CASE WHEN location_source = 'none' THEN 1 ELSE 0 END) AS no_location_name,
        COUNT(DISTINCT NULLIF(country, 'Unknown')) AS countries_count,
        COUNT(DISTINCT NULLIF(city, '')) AS cities_count,
        COUNT(*) FILTER (WHERE city != '') AS with_city,
        COUNT(DISTINCT capture_date) AS shooting_days,
        COUNT(DISTINCT capture_date) FILTER (WHERE has_gps) AS gps_days
      FROM photos_clean
      ${whereSql}
    `,
      'locationStats'
    );
    const r = rows[0];
    return {
      total: Number(r?.total ?? 0),
      withGps: Number(r?.with_gps ?? 0),
      withoutGps: Number(r?.without_gps ?? 0),
      lightroomLocations: Number(r?.lightroom_locations ?? 0),
      offlineGpsFilled: Number(r?.offline_gps_filled ?? 0),
      noLocationName: Number(r?.no_location_name ?? 0),
      countriesCount: Number(r?.countries_count ?? 0),
      citiesCount: Number(r?.cities_count ?? 0),
      withCity: Number(r?.with_city ?? 0),
      shootingDays: Number(r?.shooting_days ?? 0),
      gpsDays: Number(r?.gps_days ?? 0),
    };
  }

  labelLenses<T extends LensLabelInput>(rows: T[], rules: CleanupRules) {
    return this.resolveLensLabels(rows, rules, this.runRows.bind(this));
  }

  // Editors wait for pending changes. The transaction itself must use
  // executeRows for the same formatting query or it would wait for itself.
  private async resolveLensLabels<T extends LensLabelInput>(
    rows: T[], rules: CleanupRules, query: <R>(sql: string, label: string) => Promise<R[]>,
  ) {
    const formatted = new Map<string, string>();
    if (rules.lensBrand.postRegexes?.some(rx => rx.enabled)) {
      const brands = [...new Set(rows.filter(canFormatBrand).map(row => row.brand))];
      if (brands.length) {
        const values = await query<{ brand: string; formatted: string }>(
          buildLensBrandNamesSql(rules, brands), 'lens:brandNames',
        );
        for (const row of values) formatted.set(row.brand, row.formatted);
      }
    }
    return labelLenses(rows, formatted);
  }

  async queryLensBrandInputs(rules: CleanupRules): Promise<LensReviewInput[]> {
    if (!this.hasData) return [];
    return this.runRows<LensReviewInput>(buildLensContextSql(rules, [], true), 'lens:brandInputs');
  }

  async previewLensName(rules: CleanupRules, mid: string) {
    const [draft] = await this.runRows<Pick<LensBrandInput, 'model' | 'patternIndex'>>(
      buildLensRenameSql(rules, mid), 'lens:rename',
    );
    return draft;
  }

  async queryLensReview() {
    if (!this.hasData) return [];
    // Only the small lookup needs both maker spellings. Join after grouping
    // so a formatting rule never changes the evidence for a suggestion.
    const rows = await this.runRows<LensBodyGroup>(`
      WITH usage AS (
        SELECT COALESCE(camera_raw, '') AS camera_raw, COALESCE(lens_raw, '') AS lens_raw,
          lens_decision_id, camera_mount AS mount, COALESCE(camera_sn, '') AS body, COUNT(*) AS count,
          MIN(aperture) FILTER (WHERE aperture > 0 AND isfinite(aperture)) AS widest,
          MIN(capture_date)::VARCHAR AS "firstDate", MAX(capture_date)::VARCHAR AS "lastDate"
        FROM photos_clean GROUP BY ALL
      )
      SELECT u.camera_raw AS "cameraRaw", u.lens_raw AS "lensRaw", u.mount, u.body,
        u.count, u.widest, u."firstDate", u."lastDate", lm.model, lm.lens_brand AS brand, lm.maker,
        lm.model_source AS "modelSource", lm.brand_source AS "brandSource",
        lm.reason, lm.decision_id AS "decisionId"
      FROM usage u JOIN lens_map lm ON lm.camera_raw = u.camera_raw AND lm.lens_raw = u.lens_raw
        AND lm.decision_id IS NOT DISTINCT FROM u.lens_decision_id
      ORDER BY u.body`, 'lens:review');
    // The badge, editor and charts all use the same committed resolution.
    return groupLensReview(rows).map(row => ({
      ...row, specs: this.lensLookup?.lensSpecsByKey.get(lensMetadataKey(row.cameraRaw, row.lensRaw, row.decisionId)),
    }));
  }

  async previewLensDecisions(choices: readonly LensDecision[]): Promise<number[]> {
    const counts = choices.map(() => 0);
    if (!this.hasData || !choices.length) return counts;
    const rows = await this.runRows<{ idx: number; n: number }>(`
      SELECT scope.idx, COUNT(*) AS n FROM photos_clean p
      ${buildLensScopeJoin(choices, 'p.capture_date')}
      GROUP BY scope.idx`, 'lens:preview');
    for (const row of rows) counts[row.idx] = row.n;
    return counts;
  }

  async queryCountryValues(rules: CleanupRules): Promise<CountryValue[]> {
    if (!this.hasData) return [];
    const values = await this.runRows<Omit<CountryValue, 'name'>>(buildCountryInputsSql(rules), 'country:values');
    return projectCountryAliases(rules, values);
  }

  async queryCameraValues(): Promise<CameraValue[]> {
    if (!this.hasData) return [];
    return this.runRows<CameraValue>(`
      SELECT camera_raw AS raw, alias_key AS key, item_count AS count,
        database_name AS "databaseName", mid_camera AS mid, name_source AS "nameSource", camera AS name,
        camera_brand AS brand, camera_mount AS mount, camera_type AS type,
        crop_factor AS crop, crop_factor_source AS source,
        brand_alias_id AS "brandAliasId", brand_pattern AS "brandPattern",
        brand_pattern_id AS "brandPatternId", database_brand AS "databaseBrand",
        crop_key AS "cropKey", crop_alias_id AS "cropAliasId", crop_pattern AS "cropPattern",
        crop_pattern_id AS "cropPatternId", database_crop AS "databaseCrop"
      FROM camera_metadata ORDER BY item_count DESC, camera_raw
    `, 'camera:values');
  }

  async previewCameraRename(
    rules: CleanupRules, values: readonly CameraValue[], key: string, name: string
  ): Promise<CameraRenamePreview> {
    const draft = withCameraRename(rules, key, name);
    if (!this.hasData || !values.length) throw new Error('No camera values to preview.');
    // Re-evaluate all recorded spellings, including those that would join a
    // second group. Never replace tables or publish the draft during preview.
    const projected = await resolveCameras(draft, this.getSensorDb(), this.runRows.bind(this), values);
    return summarizeCameraRename(draft, values, key, projected);
  }

  async queryCullingKpis(filters: GlobalFilters): Promise<CullingKpis> {
    if (!this.hasData) return { ...EMPTY_CULLING_KPIS };
    const [row] = await this.runRows<Record<string, number | string | null>>(`
      SELECT
        COUNT(*) AS total,
        COUNT(DISTINCT source_file_id) AS source_files,
        COUNT(DISTINCT source_file_id) FILTER (WHERE file_size_bytes IS NOT NULL) AS sized_files,
        MAX(last_export_date)::VARCHAR AS last_export_date,
        ${CULLING_RATES.pick_rate.countSql} AS picked_count,
        ${METRIC_DEFINITIONS.reject_count.aggregateSql} AS rejected_count,
        ${CULLING_RATES.rated_3_plus_rate.countSql} AS rated_3_plus_count,
        COUNT(*) FILTER (WHERE array_length(keywords) > 0) AS with_keywords,
        COUNT(*) FILTER (WHERE array_length(collections) > 0) AS in_collections,
        COUNT(*) FILTER (WHERE face_count > 0) AS with_faces,
        ${copyCountSql(filters)} AS virtual_copies
      FROM photos_clean
      ${buildWhereClause(filters)}
    `, 'cullingKpis');
    const totalShots = Number(row.total);
    const virtualCopies = Number(row.virtual_copies);
    return {
      totalShots,
      sourceFiles: Number(row.source_files),
      sizedFiles: Number(row.sized_files),
      lastExportDate: row.last_export_date == null ? null : String(row.last_export_date),
      pickedCount: Number(row.picked_count),
      rejectedCount: Number(row.rejected_count),
      rated3PlusCount: Number(row.rated_3_plus_count),
      withKeywords: Number(row.with_keywords),
      inCollections: Number(row.in_collections),
      withFaces: Number(row.with_faces),
      virtualCopies,
      totalIncludingVirtualCopies: filters.excludeVirtualCopies ? totalShots + virtualCopies : totalShots,
    };
  }

  async queryDevelopStats(filters: GlobalFilters): Promise<DevelopStats> {
    if (!this.hasData) {
      return {
        total: 0,
        adjusted: 0,
        reset: 0,
        untouched: 0,
        cropped: 0,
        avgCropPct: null,
        masks: 0,
        aiMasks: 0,
        bw: 0,
        hdrEdit: 0,
        hdrMerge: 0,
        pano: 0,
        hdrPano: 0,
        merged: 0,
        pointColor: 0,
        retouchAny: 0,
        heal: 0,
        clone: 0,
        contentAwareRemove: 0,
        generativeRemove: 0,
        aiDenoise: 0,
        superRes: 0,
        rawDetails: 0,
        externalEdit: 0,
        profileCorrections: 0,
        caRemoval: 0,
        savedDevelopCoverage: null,
      };
    }
    const whereSql = buildWhereClause(filters);
    const hasSavedDevelop = SAVED_DEVELOP_COLUMNS.some(column => this.rawColumns.has(column));
    const anySavedDevelop = SAVED_DEVELOP_COLUMNS.map(column => `${column} IS NOT NULL`).join(' OR ');
    const savedDevelopCoverage = hasSavedDevelop ? `,
        COUNT(*) FILTER (WHERE NOT is_video) AS saved_develop_stills,
        COUNT(*) FILTER (WHERE ${SAVED_DEVELOP_COMPLETE_SQL}) AS saved_develop_complete,
        COUNT(*) FILTER (WHERE (${anySavedDevelop}) AND NOT (${SAVED_DEVELOP_COMPLETE_SQL})) AS saved_develop_partial` : '';
    const kpiCounts = DEVELOP_KPI_KEYS.map(key => `COUNT(*) FILTER (WHERE ${DEVELOP_KPIS[key].predicate}) AS ${key}`);
    const rows = await this.runRows<Record<string, number | null>>(`
      SELECT
        COUNT(*) AS total,
        ${kpiCounts.join(',\n        ')},
        SUM(CASE WHEN edit_state = 'Reset' THEN 1 ELSE 0 END) AS reset_cnt,
        SUM(CASE WHEN edit_state = 'Untouched' THEN 1 ELSE 0 END) AS untouched,
        ROUND(AVG(CASE WHEN is_cropped AND crop_ratio IS NOT NULL THEN (1.0 - crop_ratio) * 100.0 END), 1) AS avg_crop_pct,
        SUM(CASE WHEN is_bw THEN 1 ELSE 0 END) AS bw,
        SUM(CASE WHEN is_hdr_merge THEN 1 ELSE 0 END) AS hdr_merge,
        SUM(CASE WHEN is_pano THEN 1 ELSE 0 END) AS pano,
        SUM(CASE WHEN is_hdr_merge AND is_pano THEN 1 ELSE 0 END) AS hdr_pano,
        SUM(CASE WHEN has_point_color THEN 1 ELSE 0 END) AS point_color,
        SUM(CASE WHEN has_retouch THEN 1 ELSE 0 END) AS retouch_any,
        SUM(CASE WHEN has_heal THEN 1 ELSE 0 END) AS heal,
        SUM(CASE WHEN has_clone THEN 1 ELSE 0 END) AS clone,
        SUM(CASE WHEN has_content_aware_remove THEN 1 ELSE 0 END) AS content_aware_remove,
        SUM(CASE WHEN is_super_res THEN 1 ELSE 0 END) AS super_res,
        SUM(CASE WHEN is_raw_details THEN 1 ELSE 0 END) AS raw_details,
        SUM(CASE WHEN has_profile_corrections THEN 1 ELSE 0 END) AS profile_corrections,
        SUM(CASE WHEN has_ca_removal THEN 1 ELSE 0 END) AS ca_removal${savedDevelopCoverage}
      FROM photos_clean
      ${whereSql}
    `,
      'developStats'
    );
    const r = rows[0] ?? {};
    const num = (k: string) => Number(r[k] ?? 0);
    return {
      total: num('total'),
      adjusted: num('adjusted'),
      reset: num('reset_cnt'),
      untouched: num('untouched'),
      cropped: num('cropped'),
      avgCropPct: r.avg_crop_pct !== null && r.avg_crop_pct !== undefined ? Number(r.avg_crop_pct) : null,
      masks: num('masks'),
      aiMasks: num('ai_masks'),
      bw: num('bw'),
      hdrEdit: num('hdr_edit'),
      hdrMerge: num('hdr_merge'),
      pano: num('pano'),
      hdrPano: num('hdr_pano'),
      merged: num('merged'),
      pointColor: num('point_color'),
      retouchAny: num('retouch_any'),
      heal: num('heal'),
      clone: num('clone'),
      contentAwareRemove: num('content_aware_remove'),
      generativeRemove: num('generative_remove'),
      aiDenoise: num('ai_denoise'),
      superRes: num('super_res'),
      rawDetails: num('raw_details'),
      externalEdit: num('external_edit'),
      profileCorrections: num('profile_corrections'),
      caRemoval: num('ca_removal'),
      savedDevelopCoverage: hasSavedDevelop ? {
        stills: num('saved_develop_stills'),
        complete: num('saved_develop_complete'),
        partial: num('saved_develop_partial'),
      } : null,
    };
  }

  async queryDevelopTimeline(filters: GlobalFilters): Promise<DevelopTimelineRow[]> {
    if (!this.hasData) return [];
    const whereSql = buildWhereClause(filters);
    const cond = whereSql
      ? `${whereSql} AND date_valid AND year IS NOT NULL`
      : 'WHERE date_valid AND year IS NOT NULL';
    const rows = await this.runRows<Record<string, number>>(`
      SELECT
        year,
        SUM(CASE WHEN has_ai_masks THEN 1 ELSE 0 END) AS ai_masks,
        SUM(CASE WHEN has_generative_remove THEN 1 ELSE 0 END) AS generative_remove,
        SUM(CASE WHEN is_hdr THEN 1 ELSE 0 END) AS hdr_edit,
        SUM(CASE WHEN is_hdr_merge THEN 1 ELSE 0 END) AS hdr_merge,
        SUM(CASE WHEN is_pano THEN 1 ELSE 0 END) AS pano,
        SUM(CASE WHEN is_ai_denoise THEN 1 ELSE 0 END) AS ai_denoise,
        SUM(CASE WHEN is_cropped THEN 1 ELSE 0 END) AS cropped
      FROM photos_clean
      ${cond}
      GROUP BY year
      ORDER BY year ASC
    `,
      'developTimeline'
    );
    return rows.map((r) => ({
      year: Number(r.year),
      aiMasks: Number(r.ai_masks ?? 0),
      generativeRemove: Number(r.generative_remove ?? 0),
      hdrEdit: Number(r.hdr_edit ?? 0),
      hdrMerge: Number(r.hdr_merge ?? 0),
      pano: Number(r.pano ?? 0),
      aiDenoise: Number(r.ai_denoise ?? 0),
      cropped: Number(r.cropped ?? 0),
    }));
  }

  async queryDevelopActivity(filters: GlobalFilters): Promise<DevelopActivity | null> {
    while (this.cleanupSettled) await this.cleanupSettled;
    if (!this.hasData || !hasDevelopHistory(this.rawColumns)) return null;
    const includeEditYears = hasEditTimeByYear(this.rawColumns);
    return collectDevelopActivity(await this.runRows<DevelopActivityRow>(
      buildDevelopActivityQuery(filters, includeEditYears), 'developHistory:activity',
    ), includeEditYears);
  }

  async queryDevelopToolUse(
    filters: GlobalFilters, dimension: DimensionKey, hideUnknown: boolean,
  ): Promise<DevelopToolUse | null> {
    while (this.cleanupSettled) await this.cleanupSettled;
    if (!this.hasData || !hasDevelopToolHistory(this.rawColumns)) return null;
    return collectDevelopToolUse(await this.chartRows<DevelopToolUseRow>(
      buildDevelopToolUseQuery(filters, dimension, hideUnknown), 'developHistory:toolUse',
    ));
  }

}

export const duckdbEngine = new DuckDbEngine();
