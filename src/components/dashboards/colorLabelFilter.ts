import type { DashboardProps } from './types';

export const COLOR_LABEL_FILTER_HINT = 'Click a bar to filter by color label';

export function toggleColorLabelFilter(
  name: string, selected: readonly string[], onCrossFilter: DashboardProps['onCrossFilter']
) {
  if (!name || name === 'None') return;
  const alreadyOnly = selected.length === 1 && selected[0] === name;
  onCrossFilter({ colorLabels: alreadyOnly ? [] : [name] });
}
