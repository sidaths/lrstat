import type { ExplorerChartConfig, ExplorerViewConfig } from '../types/photo';
import { chartIssue, configureExplorer } from './explorerRules';

export const MAX_CHART_VIEWS = 4;
export const DEFAULT_VIEW_LABELS = Array.from({ length: MAX_CHART_VIEWS }, (_, index) => `View ${index + 1}`);
export const VIEW_LABEL_LENGTH = 24;

export function validViewLabels(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_CHART_VIEWS) return false;
  const seen = new Set<string>();
  for (const label of value) {
    if (typeof label !== 'string' || label !== label.trim() || !label || label.length > VIEW_LABEL_LENGTH ||
        /[\p{Cc}\p{Cs}]/u.test(label) || seen.has(label.toLowerCase())) return false;
    seen.add(label.toLowerCase());
  }
  return true;
}

// Rebuild the short ordered list only when changing tabs. The active
// configuration always lives at the top level, never in two places.
function unpack({ viewSwitch, ...current }: ExplorerChartConfig) {
  const active = viewSwitch?.active ?? 0;
  const labels = viewSwitch?.labels ?? [DEFAULT_VIEW_LABELS[0]];
  const views = viewSwitch?.alternates.slice() ?? [];
  views.splice(active, 0, current);
  return { active, labels, views };
}

function pack(views: ExplorerViewConfig[], labels: string[], active: number): ExplorerChartConfig {
  if (labels.length === 1 && labels[0] === DEFAULT_VIEW_LABELS[0]) return views[0];
  return {
    ...views[active],
    viewSwitch: { active, labels, alternates: views.filter((_, index) => index !== active) },
  };
}

// Build the complete editable panel, including views that have never been
// opened. Only the active view should be queried by the dashboard.
export function dashboardViews(
  definitions: readonly { label: string; config: ExplorerViewConfig }[], active = 0
): ExplorerChartConfig {
  const labels = definitions.map(({ label }) => label);
  if (!validViewLabels(labels)) throw new Error('Invalid dashboard view labels.');
  const views = definitions.map(({ config }) => {
    const view = configureExplorer(config);
    const issue = chartIssue(view);
    if (issue || view.viewSwitch) throw new Error(issue ?? 'Dashboard views cannot be nested.');
    return view;
  });
  return pack(views, labels, Number.isInteger(active) && active >= 0 && active < views.length ? active : 0);
}

export function addChartView(config: ExplorerChartConfig): ExplorerChartConfig {
  const { active, labels, views } = unpack(config);
  if (views.length >= MAX_CHART_VIEWS) return config;
  // The usual next name may already have been used for a custom tab.
  const used = new Set(labels.map(label => label.toLowerCase()));
  const name = [DEFAULT_VIEW_LABELS[views.length], ...DEFAULT_VIEW_LABELS]
    .find(label => !used.has(label.toLowerCase()));
  if (!name) return config;
  return pack([...views, { ...views[active] }], [...labels, name], views.length);
}

export function selectChartView(config: ExplorerChartConfig, index: number): ExplorerChartConfig {
  const views = config.viewSwitch;
  if (!views || index === views.active || !Number.isInteger(index) || index < 0 || index >= views.labels.length) {
    return config;
  }
  return pack(unpack(config).views, views.labels, index);
}

export function refitExplorerCalendars(config: ExplorerChartConfig, keepActivePeriod = false): ExplorerChartConfig {
  function refit<T extends ExplorerViewConfig>(view: T): T {
    return view.chartType === 'calendar' && view.calendarPeriod ? { ...view, calendarPeriod: undefined } : view;
  }
  const active = keepActivePeriod ? config : refit(config);
  const views = config.viewSwitch;
  if (!views) return active;
  const alternates = views.alternates.map(refit);
  return alternates.some((view, index) => view !== views.alternates[index])
    ? { ...active, viewSwitch: { ...views, alternates } } : active;
}

export function renameChartView(config: ExplorerChartConfig, name: string): ExplorerChartConfig {
  const { active, labels, views } = unpack(config);
  const names = labels.map((label, index) => index === active ? name : label);
  return validViewLabels(names) && name !== labels[active] ? pack(views, names, active) : config;
}

export function removeChartView(config: ExplorerChartConfig): ExplorerChartConfig {
  const { active, labels, views } = unpack(config);
  if (views.length === 1) return config;
  views.splice(active, 1);
  return pack(views, labels.filter((_, index) => index !== active), Math.max(0, active - 1));
}
