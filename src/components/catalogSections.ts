import type { CheckboxSectionConfig, RadioSectionConfig, SectionValue } from '../lib/filterDropdownState';

type CatalogChoice = { value: string; count?: number };

function catalogItems(options: readonly CatalogChoice[], countsReady: boolean) {
  return options.map(({ value, count }) => ({ value, label: value, count: countsReady ? count : undefined }));
}

export function catalogCheckboxSection(
  id: string,
  label: string,
  options: readonly CatalogChoice[],
  countsReady: boolean,
): CheckboxSectionConfig {
  return {
    id, kind: 'checkbox', label, optionPageSize: 20, singleSectionSearch: true,
    unrestricted: { label: `All ${label.toLowerCase()}` },
    options: catalogItems(options, countsReady),
  };
}

export function catalogRadioSection(
  id: string,
  label: string,
  options: readonly CatalogChoice[],
  countsReady: boolean,
): RadioSectionConfig {
  return {
    id, kind: 'radio', label, defaultValue: '', optionPageSize: 20, showOnlyAction: false,
    options: [
      { value: '', label: `All ${label.toLowerCase()}` },
      ...catalogItems(options, countsReady),
    ],
  };
}

export function resolveCatalogRadio(value: SectionValue | undefined): string | null {
  return value?.kind === 'radio' ? value.value || null : null;
}

export function catalogSelectionSummary(values: readonly string[], label: string, compact: boolean) {
  if (values.length === 0) return '';
  if (values.length === 1) return `${label}: ${values[0]}`;
  const ordered = [...values].sort();
  return compact
    ? `${values.length} ${label.toLowerCase()}s: ${ordered[0]}`
    : `${label}s: ${ordered.join(', ')}`;
}
