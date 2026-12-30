import type { ChartKind } from '../types/photo';

export interface SelectOptionItem<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  keywords?: string[];
  disabled?: boolean;
}

export interface SelectOptionGroup<T extends string = string> {
  id: string;
  label: string;
  options: SelectOptionItem<T>[];
}

export type PresetChartTone =
  | 'stacked100'
  | 'stacked'
  | 'bar'
  | 'heatmap'
  | 'trend'
  | 'part';

/**
 * Matches a selectable option against a trimmed, case-insensitive query string
 * using its label, value, description, keywords, and parent group label.
 */
export function matchesSelectOption<T extends string>(
  item: SelectOptionItem<T>,
  groupLabel: string,
  query: string
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (item.label.toLowerCase().includes(q)) return true;
  if (item.value.toLowerCase().includes(q)) return true;
  if (item.description && item.description.toLowerCase().includes(q)) return true;
  if (groupLabel.toLowerCase().includes(q)) return true;
  return Boolean(item.keywords?.some((k) => k.toLowerCase().includes(q)));
}

/**
 * Filters grouped options by a search query, pruning empty groups and
 * returning a flat ordered list of enabled matching options for keyboard nav.
 */
export function filterSelectGroups<T extends string>(
  groups: readonly SelectOptionGroup<T>[],
  query: string
): { groups: SelectOptionGroup<T>[]; flatOptions: SelectOptionItem<T>[] } {
  const filteredGroups: SelectOptionGroup<T>[] = [];
  const flatOptions: SelectOptionItem<T>[] = [];

  for (const group of groups) {
    const matched = group.options.filter((opt) =>
      matchesSelectOption(opt, group.label, query)
    );
    if (matched.length === 0) continue;
    filteredGroups.push({
      id: group.id,
      label: group.label,
      options: matched,
    });
    for (const opt of matched) {
      if (!opt.disabled) {
        flatOptions.push(opt);
      }
    }
  }

  return { groups: filteredGroups, flatOptions };
}

/**
 * Moves a keyboard highlight index through `count` enabled items with wrap-around.
 * Returns `-1` when no enabled items exist.
 */
export function moveHighlightIndex(
  currentIndex: number,
  delta: number,
  count: number
): number {
  if (count <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= count) {
    return delta >= 0 ? 0 : count - 1;
  }
  return (((currentIndex + delta) % count) + count) % count;
}

/**
 * Resolves the option value to commit when the user presses Enter:
 * uses the actively highlighted option if valid, otherwise falls back to
 * the first enabled visible option.
 */
export function resolveSelectEnterValue<T extends string>(
  flatOptions: readonly SelectOptionItem<T>[],
  highlightedIndex: number
): T | null {
  if (flatOptions.length === 0) return null;
  if (highlightedIndex >= 0 && highlightedIndex < flatOptions.length) {
    const item = flatOptions[highlightedIndex];
    if (item && !item.disabled) {
      return item.value;
    }
  }
  const firstEnabled = flatOptions.find((opt) => !opt.disabled);
  return firstEnabled ? firstEnabled.value : null;
}

/**
 * Maps an Explorer chart type to a visual preset chip color tone.
 */
export function getPresetChartTone(chartType: ChartKind): PresetChartTone {
  switch (chartType) {
    case 'stacked_bar_100':
    case 'stacked_hbar_100':
      return 'stacked100';
    case 'stacked_bar':
    case 'stacked_hbar':
      return 'stacked';
    case 'bar':
    case 'hbar':
      return 'bar';
    case 'calendar':
    case 'heatmap':
      return 'heatmap';
    case 'line':
    case 'scatter':
    case 'area':
      return 'trend';
    case 'pie':
    case 'treemap':
    case 'world_map':
    case 'gps_clusters':
    case 'develop-tool-table':
    case 'table':
      return 'part';
  }
}
