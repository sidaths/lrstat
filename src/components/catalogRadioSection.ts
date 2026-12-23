import type { RadioSectionConfig, SectionValue } from '../lib/filterDropdownState';

export function catalogRadioSection(
  id: string,
  label: string,
  options: readonly { value: string; count?: number }[],
  countsReady: boolean,
): RadioSectionConfig {
  return {
    id, kind: 'radio', label, defaultValue: '', optionPageSize: 20, showOnlyAction: false,
    options: [
      { value: '', label: `All ${label.toLowerCase()}` },
      ...options.map(({ value, count }) => ({
        value, label: value, count: countsReady ? count : undefined,
      })),
    ],
  };
}

export function resolveCatalogRadio(value: SectionValue | undefined): string | null {
  return value?.kind === 'radio' ? value.value || null : null;
}
