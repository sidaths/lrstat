import type { DimensionKey, MediaFilter } from '../types/photo';
import type { DevelopToolUse, topDevelopToolUse } from './developActivity';
import { DEVELOP_TOOL_TABLE_LABEL, dimensionLabel } from './explorerOptions';

export type DevelopToolColumns = ReturnType<typeof topDevelopToolUse>;

export function toolUseDimensionLabel(dimension: DimensionKey) {
  return dimension === 'year' ? 'Capture Year' : dimensionLabel(dimension, 'count');
}

export function developToolUseTitle(dimension: DimensionKey) {
  return `${DEVELOP_TOOL_TABLE_LABEL} by ${toolUseDimensionLabel(dimension)}`;
}

export function toolUseShare(count: number | null, covered: number) {
  return count === null || covered === 0 ? null : count / covered * 100;
}

export function formatToolUseShare(count: number | null, covered: number): string {
  const share = toolUseShare(count, covered);
  if (share === null || count === null) return '—';
  const percent = share.toFixed(1);
  return `${count > 0 && percent === '0.0' ? '<0.1' : percent}% (${count.toLocaleString()} / ${covered.toLocaleString()})`;
}

export function developToolUseSummary(
  data: DevelopToolUse, tools: DevelopToolColumns, dimension: DimensionKey, hideUnknown: boolean,
) {
  const scope = tools.length ? `Top ${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}` : 'Tool use';
  const group = dimension === 'year' ? 'capture year' : 'group';
  return `${scope} as a share of photos with history summaries in each ${group}. ` +
    `${data.covered.toLocaleString()} of ${data.matching.toLocaleString()} photos have summaries.` +
    (dimension === 'year' && hideUnknown && data.undated ? ` ${data.undated.toLocaleString()} lack a capture year.` : '');
}

export function developToolUseMessage(
  data: DevelopToolUse | null, tools: DevelopToolColumns, dimension: DimensionKey, hideUnknown: boolean, media: MediaFilter,
) {
  if (media === 'videos') return 'Recorded Develop tool use covers still photos. Include photos in Media to see this table.';
  if (!data) return 'Reimport the Lightroom catalog to add recorded Develop tool use to this snapshot.';
  if (!data.matching) return 'No still photos match the current filters.';
  if (dimension === 'year' && hideUnknown && !data.groups.some(group => group.covered)) {
    return 'No photos with a capture year and a history summary.';
  }
  if (!data.groups.length) return 'No groups match the current filters.';
  if (!data.groups.some(group => group.covered)) return 'No history summaries are available for the displayed groups.';
  if (!tools.length) return 'No recognized tool use for this selection.';
}
