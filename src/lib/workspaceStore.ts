import { readCardFilters } from './cardFilters';
import type {
  CleanupRules,
  Dashboard,
  DashboardNavigation,
  ExplorerChartConfig,
  ExplorerViewConfig,
  SavedChart,
  SavedSelection,
  WorkspaceConfig,
} from '../types/photo';
import { validActivityRange } from './dateFilters';
import { isActivityMetric } from './metrics';
import { validCalendarPeriod } from './activityCalendar';
import { ACTIVITY_TYPES, CALENDAR_OPENINGS } from '../types/photo';
import { validViewLabels } from './chartViews';
import { checkCleanupInput } from './cleanupValidation';
import {
  createDashboardNavigation, CUSTOM_DASHBOARD_ID, dashboardIds,
  isDashboardIcon, isDashboardName, isNamedDashboardId, reconcileDashboardNavigation,
} from './dashboards';
import { createDefaultCleanupRules, normalizeCleanupRules } from './defaultCleanupRules';
import { CHART_TYPES, READABLE_DIMENSIONS, SORT_ORDERS } from './explorerOptions';
import { validDevelopTool, validDevelopTools } from './developToolSelection';
import {
  chartIssue, normalizeExplorerView, SERIES_ORDERS, supportsGroupSize, validCalendarBreakdown, validGroupSize, validHeatmapLimit,
} from './explorerRules';
import { normalizeLensSpecOverrides } from './lensSpecOverrides';
import { compactLensProfiles } from './compactLensProfiles';
import { normalizeLensProfiles } from './lensProfiles';
import { isMedianChoice } from './medianRules';
import { parseThemePreference, WORKSPACE_STORAGE_KEY } from './theme';
import { filterKey, readSelectionFilters } from './urlState';
import { supportsExposureAverageRounding, validTableColumns } from './tableColumns';

// This schema changed independently of board preferences.
export const CLEANUP_RULES_VERSION = 4;
const LEGACY_CHART_CREATED_AT = '1970-01-01T00:00:00.000Z';
export const WORKSPACE_VERSION = 5;
export const SELECTION_NAME_LENGTH = 80;

type ReadMode = 'restore' | 'import';
export type StoredWorkspace = Partial<Omit<WorkspaceConfig, 'version' | 'dashboards' | 'dashboardNavigation'>> & {
  version?: unknown;
  savedCharts?: unknown;
  dashboards?: unknown;
  dashboardNavigation?: unknown;
};

export function parseWorkspaceJson(json: string): StoredWorkspace {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new Error('Could not read the workspace JSON.', { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected a workspace object.');
  workspaceSourceVersion(parsed);
  return parsed;
}

export function workspaceSourceVersion(parsed: StoredWorkspace): number {
  const version = parsed.version === undefined ? 0 : parsed.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw new Error('Invalid workspace version.');
  }
  if (version > WORKSPACE_VERSION) throw new Error('This workspace requires a newer version of LRStat.');
  return version;
}

export function createDefaultWorkspace(): WorkspaceConfig {
  return {
    version: WORKSPACE_VERSION,
    theme: 'system',
    cleanupRules: createDefaultCleanupRules(),
    lensProfiles: [],
    lensSpecs: [],
    dashboards: [],
    dashboardNavigation: createDashboardNavigation([]),
    savedSelections: [],
  };
}

function validStoredCalendarBreakdowns(value: unknown): boolean {
  return value === undefined || (value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([key, breakdown]) => ACTIVITY_TYPES.some(activity =>
      activity === key && validCalendarBreakdown(activity, breakdown))));
}

// Keep a retired metric string so Explorer can explain how to replace it.
// A broken card structure, on the other hand, cannot be opened for editing.
function readView(raw: unknown, mode: 'restore' | 'import'): ExplorerViewConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { calendarBreakdown: legacyBreakdown, ...config } = raw as ExplorerViewConfig & { calendarBreakdown?: unknown };
  const toolTable = config.chartType === 'develop-tool-table';
  if (config.includeLikelyBatches !== undefined && (!toolTable || config.includeLikelyBatches !== true)) {
    if (mode === 'import') return null;
    delete config.includeLikelyBatches;
  }
  if (config.tableColumns !== undefined && !validTableColumns(config, config.tableColumns)) {
    if (mode === 'import') return null;
    delete config.tableColumns;
  }
  if (config.roundExposureAverages !== undefined &&
      (config.roundExposureAverages !== true || !supportsExposureAverageRounding(config))) {
    if (mode === 'import') return null;
    delete config.roundExposureAverages;
  }
  if (config.colorScale !== undefined && config.colorScale !== 'adaptive' && config.colorScale !== 'linear' &&
      !(config.chartType === 'world_map' && config.colorScale === 'log')) {
    if (mode === 'import') return null;
    // Older cards rendered unsupported values as adaptive. Preserve the
    // card and all its views by restoring the default on this view alone.
    delete config.colorScale;
  }
  if (config.chartType === 'calendar') {
    const activity = ACTIVITY_TYPES.find(candidate => candidate === config.calendarMetric) ?? 'captures';
    if (mode === 'import' &&
        ((config.calendarMetric !== undefined && !ACTIVITY_TYPES.includes(config.calendarMetric)) ||
         (config.calendarOpen !== undefined && !CALENDAR_OPENINGS.includes(config.calendarOpen)) ||
         (config.calendarPeriod !== undefined && !validCalendarPeriod(config.calendarPeriod)) ||
         !validStoredCalendarBreakdowns(config.calendarBreakdowns) ||
         (legacyBreakdown !== undefined && legacyBreakdown !== 'auto' &&
          !validCalendarBreakdown(activity, legacyBreakdown)))) return null;
    if (validCalendarBreakdown(activity, legacyBreakdown) && config.calendarBreakdowns?.[activity] === undefined) {
      config.calendarBreakdowns = { ...config.calendarBreakdowns, [activity]: legacyBreakdown };
    }
  }
  const dated = config.chartType === 'calendar'
    ? config.calendarMetric === 'develop' || config.calendarMetric === 'exports'
    : isActivityMetric(config.metric);
  const valid = CHART_TYPES.includes(config.chartType) && READABLE_DIMENSIONS.includes(config.xDim)
    && READABLE_DIMENSIONS.includes(config.yDim)
    && (config.breakdownDim === 'none' || READABLE_DIMENSIONS.includes(config.breakdownDim))
    && typeof config.metric === 'string' && SORT_ORDERS.includes(config.sortOrder)
    && (config.activityRange === undefined || (dated && validActivityRange(config.activityRange)))
    && (config.developTool === undefined || (config.metric === 'develop_actions' && validDevelopTool(config.developTool)))
    && (config.developTools === undefined || (config.metric === 'develop_actions' && config.developTool === undefined
      && validDevelopTools(config.developTools)))
    && (config.minGroupSize === undefined || !supportsGroupSize(config)
      || validGroupSize(config.minGroupSize))
    && (config.chartType !== 'scatter' || (typeof config.yMetric === 'string'
      && (config.scatterRank === undefined || config.scatterRank === 'cropped')
      && (config.scatterView === undefined || config.scatterView === 'table' || config.scatterView === 'plot')
      && config.topMode !== 'percentile'))
    && (config.seriesOrder === undefined || SERIES_ORDERS.includes(config.seriesOrder))
    && (config.heatmapXLimit === undefined || validHeatmapLimit(config.heatmapXLimit))
    && (config.heatmapYLimit === undefined || validHeatmapLimit(config.heatmapYLimit))
    && (config.heatmapXOrder === undefined || SORT_ORDERS.includes(config.heatmapXOrder))
    && (config.heatmapYOrder === undefined || SORT_ORDERS.includes(config.heatmapYOrder))
    && (config.median === undefined || isMedianChoice(config, config.median))
    && typeof config.hideUnknown === 'boolean' && Number.isFinite(config.topN)
    && (config.excludeUnrated === undefined || config.excludeUnrated === true)
    && (config.showThreshold === undefined || config.showThreshold === true)
    && (config.showExcludeUnrated === undefined || config.showExcludeUnrated === true)
    && (config.showUnknownBreakdown === undefined || typeof config.showUnknownBreakdown === 'boolean')
    && (config.topMode === undefined || ['count', 'percentile', 'all'].includes(config.topMode))
    && (config.pieRemainder === undefined || config.pieRemainder === true)
    && (config.topPercentile === undefined || Number.isFinite(config.topPercentile))
    && (config.xTopN === undefined || Number.isFinite(config.xTopN))
    && (config.xTopMode === undefined || config.xTopMode === 'count' || config.xTopMode === 'percentile')
    && (config.xTopPercentile === undefined || Number.isFinite(config.xTopPercentile))
    && (!toolTable || mode === 'restore' || !chartIssue(config));
  // Older saved charts omitted a threshold when no floor applied.
  if (valid && supportsGroupSize(config)) config.minGroupSize ??= 1;
  if (!valid) return null;
  return toolTable ? normalizeExplorerView(config) : config;
}

function readChartConfig(chart: SavedChart, mode: 'restore' | 'import'): ExplorerChartConfig | null {
  const config: ExplorerChartConfig | null = readView(chart?.config, mode);
  if (typeof chart?.id !== 'string' || !chart.id.trim() || typeof chart.title !== 'string'
      || !config) return null;

  const stored: unknown = config.viewSwitch;
  if (stored === undefined) return config;
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
  const { active, labels, alternates, alternate } = stored as Record<string, unknown>;
  if (!validViewLabels(labels) || typeof active !== 'number' || !Number.isInteger(active)
      || active < 0 || active >= labels.length || (alternates !== undefined && alternate !== undefined)) {
    return null;
  }

  // Earlier saves stored the one other view as a single config.
  const others = alternates === undefined ? [alternate] : alternates;
  if (!Array.isArray(others) || others.length !== labels.length - 1) return null;
  const views: ExplorerViewConfig[] = [];
  for (const other of others) {
    const view = readView(other, mode);
    if (!view || Object.hasOwn(view, 'viewSwitch')) return null;
    views.push(normalizeExplorerView(view));
  }

  return {
    ...config,
    viewSwitch: { active, labels, alternates: views },
  };
}

function readSavedCharts(raw: unknown, version: number, mode: ReadMode, ids = new Set<string>()): SavedChart[] {
  if (!Array.isArray(raw)) {
    if (mode === 'restore') return [];
    throw new Error('Expected a list of saved charts.');
  }
  const charts: SavedChart[] = [];
  for (const [index, entry] of raw.entries()) {
    const config = readChartConfig(entry, mode);
    const fixed = readCardFilters(entry?.fixedFilterKey);
    const validFilters = entry?.fixedFilterKey === undefined || (fixed && filterKey(fixed));
    const validLayout = version < WORKSPACE_VERSION || mode === 'restore' ||
      (typeof entry?.createdAt === 'string' && ['third', 'half', 'two_thirds', 'full'].includes(entry.width) &&
        (entry.height === undefined || ['half', 'full'].includes(entry.height)) &&
        (entry.row === undefined || (Number.isInteger(entry.row) && entry.row >= 0)));
    if (!config || !validLayout || !validFilters || ids.has(entry.id)) {
      // Reject a whole import, but recover the other cards in an existing workspace.
      if (mode === 'restore') continue;
      throw new Error(`Invalid or duplicate saved chart at position ${index + 1}.`);
    }
    ids.add(entry.id);
    const { width, height, row, fixedFilterKey: _fixed, ...card } = entry as SavedChart;
    card.config = config;
    if (version < 3 && card.id === 'preset-focal-buckets'
        && card.config.xDim === 'focal_length_bucket' && card.title === 'Focal Length Distribution') {
      card.title = 'Focal Length (35mm) Distribution';
      card.config = { ...card.config, xDim: 'focal_length_35mm_bucket' };
    }
    charts.push({
      ...card,
      ...(fixed && { fixedFilterKey: filterKey(fixed) }),
      createdAt: typeof card.createdAt === 'string' ? card.createdAt : LEGACY_CHART_CREATED_AT,
      config: normalizeExplorerView(card.config),
      width: width === 'third' || width === 'two_thirds' || width === 'full' ? width : 'half',
      height: height === 'full' ? 'full' : 'half',
      ...(typeof row === 'number' && Number.isInteger(row) && row >= 0 ? { row } : {}),
    });
  }
  return charts;
}

function legacyDashboard(charts: SavedChart[]): Dashboard {
  return { id: CUSTOM_DASHBOARD_ID, name: 'Custom Board', icon: 'layout-grid', charts };
}

function importLegacyCharts(charts: SavedChart[], current: Dashboard[]): Dashboard[] {
  const hasLegacyBoard = current.some(board => board.id === CUSTOM_DASHBOARD_ID);
  if (!charts.length && !hasLegacyBoard) return current;
  const otherBoards = current.filter(board => board.id !== CUSTOM_DASHBOARD_ID);
  const occupiedIds = new Set(otherBoards.flatMap(board => board.charts.map(card => card.id)));
  if (charts.some(card => occupiedIds.has(card.id))) {
    throw new Error('A chart in this workspace file already belongs to a different dashboard.');
  }
  if (hasLegacyBoard) {
    return current.map(board => board.id === CUSTOM_DASHBOARD_ID ? { ...board, charts } : board);
  }
  const board = legacyDashboard(charts);
  const names = new Set(otherBoards.map(item => item.name.toLowerCase()));
  for (let suffix = 2; names.has(board.name.toLowerCase()); suffix++) board.name = `Custom Board (${suffix})`;
  return [...current, board];
}

function readDashboards(raw: unknown, mode: ReadMode): Dashboard[] {
  if (!Array.isArray(raw)) {
    if (mode === 'restore') return [];
    throw new Error('Expected a list of dashboards.');
  }
  const boards: Dashboard[] = [];
  const boardIds = new Set<string>();
  const names = new Set<string>();
  const chartIds = new Set<string>();
  for (const [index, entry] of raw.entries()) {
    if ((!isNamedDashboardId(entry?.id) && entry?.id !== CUSTOM_DASHBOARD_ID) || boardIds.has(entry.id) ||
        !isDashboardName(entry.name) || !isDashboardIcon(entry.icon) || !Array.isArray(entry.charts)) {
      if (mode === 'restore') continue;
      throw new Error(`Invalid or duplicate dashboard at position ${index + 1}.`);
    }
    const name = entry.name.toLowerCase();
    if (mode === 'import' && names.has(name)) throw new Error(`Duplicate dashboard name at position ${index + 1}.`);
    names.add(name);
    boardIds.add(entry.id);
    boards.push({ ...entry, charts: readSavedCharts(entry.charts, WORKSPACE_VERSION, mode, chartIds) });
  }
  return boards;
}

export function restoreDashboard(dashboard: Dashboard): Dashboard {
  return readDashboards([dashboard], 'restore')[0];
}

export function restoreSavedChart(card: SavedChart): SavedChart {
  return readSavedCharts([card], WORKSPACE_VERSION, 'restore')[0];
}

function readDashboardNavigation(raw: unknown, dashboards: Dashboard[], mode: ReadMode): DashboardNavigation {
  const ids = dashboardIds(dashboards);
  const navigation = raw as Partial<DashboardNavigation> | undefined;
  const validList = (list: unknown): list is string[] => Array.isArray(list) &&
    list.every(id => typeof id === 'string' && ids.includes(id)) && new Set(list).size === list.length;
  if (navigation && validList(navigation.order) && validList(navigation.hidden) &&
      typeof navigation.home === 'string' && ids.includes(navigation.home) && !navigation.hidden.includes(navigation.home)) {
    return reconcileDashboardNavigation({ order: navigation.order, hidden: navigation.hidden, home: navigation.home }, dashboards);
  }
  if (mode === 'import') throw new Error('Invalid dashboard navigation. Home must be visible and all page IDs must exist.');
  return createDashboardNavigation(dashboards);
}

// Restore can display valid boards and cards from a damaged workspace. A
// dashboard save or upgrade may never discard the parts it could not load.
export function assertDashboardsReadable(parsed: StoredWorkspace, current: WorkspaceConfig): void {
  const unreadable = () => new Error('This workspace contains unreadable dashboards or cards. Back up the original before replacing it.');
  if (workspaceSourceVersion(parsed) < WORKSPACE_VERSION) {
    const restoredCharts = current.dashboards.find(board => board.id === CUSTOM_DASHBOARD_ID)?.charts.length ?? 0;
    if (parsed.dashboards !== undefined || parsed.dashboardNavigation !== undefined ||
        (parsed.savedCharts !== undefined && (!Array.isArray(parsed.savedCharts) ||
          parsed.savedCharts.length !== restoredCharts))) throw unreadable();
    return;
  }
  if (parsed.savedCharts !== undefined || !Array.isArray(parsed.dashboards) ||
      parsed.dashboards.length !== current.dashboards.length || parsed.dashboards.some((board, index) =>
        board.charts.length !== current.dashboards[index].charts.length)) throw unreadable();
  readDashboardNavigation(parsed.dashboardNavigation, current.dashboards, 'import');
}

export function readSavedSelections(raw: unknown, mode: 'restore' | 'import'): SavedSelection[] {
  if (!Array.isArray(raw)) {
    if (raw === undefined || mode === 'restore') return [];
    throw new Error('Expected a list of saved selections.');
  }
  const selections: SavedSelection[] = [];
  const ids = new Set<string>();
  for (const [index, entry] of raw.entries()) {
    const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
    const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
    const filters = typeof entry?.filterKey === 'string' ? readSelectionFilters(entry.filterKey) : null;
    if (!id || ids.has(id) || !name || name.length > SELECTION_NAME_LENGTH || !filters) {
      if (mode === 'restore') continue;
      throw new Error(`Invalid or duplicate saved selection at position ${index + 1}.`);
    }
    ids.add(id);
    selections.push({ id, name, filterKey: filterKey(filters) });
  }
  return selections;
}

export function restoreWorkspace(parsed: StoredWorkspace): WorkspaceConfig {
  const sourceVersion = workspaceSourceVersion(parsed);
  let dashboards: Dashboard[];
  if (sourceVersion < WORKSPACE_VERSION) {
    // Keep the old route for saved charts. Older workspaces with no charts
    // have no custom board to migrate.
    const charts = readSavedCharts(parsed.savedCharts, sourceVersion, 'restore');
    dashboards = charts.length ? [legacyDashboard(charts)] : [];
  } else {
    dashboards = readDashboards(parsed.dashboards, 'restore');
  }
  return {
    version: WORKSPACE_VERSION,
    theme: parseThemePreference(parsed.theme, 'system'),
    lensProfiles: compactLensProfiles(normalizeLensProfiles(parsed.lensProfiles, 'restore')),
    lensSpecs: normalizeLensSpecOverrides(parsed.lensSpecs, 'restore'),
    cleanupRules:
      sourceVersion < CLEANUP_RULES_VERSION
        ? createDefaultCleanupRules()
        : normalizeCleanupRules(parsed.cleanupRules),
    dashboards,
    dashboardNavigation: readDashboardNavigation(parsed.dashboardNavigation, dashboards, 'restore'),
    savedSelections: readSavedSelections(parsed.savedSelections, 'restore'),
  };
}

export function loadWorkspace(): WorkspaceConfig {
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    return raw ? restoreWorkspace(parseWorkspaceJson(raw)) : createDefaultWorkspace();
  } catch {
    return createDefaultWorkspace();
  }
}

// Imports must be validated before normalization. A missing section
// keeps current settings, whereas a malformed one rejects the whole edit.
export function parseWorkspaceImport(input: string | StoredWorkspace, current: WorkspaceConfig): WorkspaceConfig {
  const parsed = typeof input === 'string' ? parseWorkspaceJson(input) : input;
  const version = workspaceSourceVersion(parsed);
  if (parsed.cleanupRules !== undefined) {
    if (version < CLEANUP_RULES_VERSION) throw new Error('Unsupported cleanup rules version.');
    checkCleanupInput(parsed.cleanupRules);
  }
  const hasLegacyCharts = parsed.savedCharts !== undefined;
  const hasBoardData = parsed.dashboards !== undefined || parsed.dashboardNavigation !== undefined;
  if ((hasLegacyCharts && (hasBoardData || version >= WORKSPACE_VERSION)) ||
      (hasBoardData && parsed.version !== undefined && version < WORKSPACE_VERSION)) {
    throw new Error('Dashboard data does not match its workspace version.');
  }
  const dashboards = hasLegacyCharts
    ? importLegacyCharts(
      readSavedCharts(parsed.savedCharts, parsed.version === undefined ? WORKSPACE_VERSION - 1 : version, 'import'),
      current.dashboards,
    )
    : parsed.dashboards === undefined ? current.dashboards : readDashboards(parsed.dashboards, 'import');
  const dashboardNavigation = parsed.dashboardNavigation !== undefined
    ? readDashboardNavigation(parsed.dashboardNavigation, dashboards, 'import')
    : dashboards === current.dashboards ? current.dashboardNavigation
      : reconcileDashboardNavigation(current.dashboardNavigation, dashboards);
  return {
    ...current,
    version: WORKSPACE_VERSION,
    lensProfiles: parsed.lensProfiles === undefined
      ? current.lensProfiles : compactLensProfiles(normalizeLensProfiles(parsed.lensProfiles)),
    lensSpecs: parsed.lensSpecs === undefined
      ? current.lensSpecs : normalizeLensSpecOverrides(parsed.lensSpecs),
    theme: parseThemePreference(parsed.theme, current.theme),
    cleanupRules: parsed.cleanupRules ? normalizeCleanupRules(parsed.cleanupRules) : current.cleanupRules,
    dashboards,
    dashboardNavigation,
    savedSelections: parsed.savedSelections === undefined
      ? current.savedSelections : readSavedSelections(parsed.savedSelections, 'import'),
  };
}

export function workspaceForSave(config: WorkspaceConfig): WorkspaceConfig {
  if (!config.lensProfiles) return config;
  const lensProfiles = compactLensProfiles(config.lensProfiles);
  return lensProfiles === config.lensProfiles ? config : { ...config, lensProfiles };
}

export function saveWorkspace(config: WorkspaceConfig): boolean {
  try {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspaceForSave(config)));
    return true;
  } catch {
    return false;
  }
}

// Recovery applies only to the rules already saved by this version. Keep
// the exact JSON, including any fields that normalisation does not use.
export function recoverySource(rules: CleanupRules) {
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const saved = parseWorkspaceJson(raw);
    if (workspaceSourceVersion(saved) < CLEANUP_RULES_VERSION) return null;
    const workspace = restoreWorkspace(saved);
    // Another tab might have changed charts or lens decisions before the
    // validation error. Use the same revision for the download and retry.
    if (JSON.stringify(workspace.cleanupRules) === JSON.stringify(rules)) {
      return { original: raw, workspace };
    }
  } catch {
    // A missing or inaccessible original cannot be safely replaced.
  }
  return null;
}

export function exportWorkspaceJson(config: WorkspaceConfig | string, filename?: string): void {
  const original = typeof config === 'string';
  const blob = new Blob([original ? config : JSON.stringify(workspaceForSave(config), null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? (original ? 'lrstat-original.lrstat-workspace' : 'lrstat.lrstat-workspace');
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
