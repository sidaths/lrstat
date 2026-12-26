import { useMemo, useState } from 'react';
import { Pin } from 'lucide-react';
import {
  activeCardFilterGroups, changeFixedFilterGroup, fixedFilterGroupKey, readCardFilters, resolveCardFilters,
  type CardFilterGroup,
} from '../lib/cardFilters';
import { resolveDatePreset } from '../lib/dateFilters';
import { duckdbEngine } from '../lib/duckdbEngine';
import { useLocalDay } from '../lib/useLocalDay';
import type { GlobalFilters } from '../types/photo';
import { describeFilterGroup } from './filterDescriptions';
import './CardFilters.css';

const labels: Record<CardFilterGroup, string> = {
  dates: 'Dates',
  camera: 'Cameras',
  cameraSpecs: 'Camera specs',
  lens: 'Lenses',
  lensSpecs: 'Lens specs',
  exposure: 'Exposure',
  locations: 'Locations',
  ratings: 'Ratings & tags',
  edits: 'Edits',
  media: 'Media',
};

export function useCardFilters(global: GlobalFilters, initialKey?: string) {
  const [key, setKey] = useState(initialKey);
  const fixed = useMemo(() => readCardFilters(key), [key]);
  const effective = useEffectiveCardFilters(global, fixed);
  return { key, setKey, fixed, effective };
}

// Keep result and pagination identities when a global change affected only
// fields that the card overrides.
export function useEffectiveCardFilters(global: GlobalFilters, fixed: GlobalFilters | null) {
  const effective = useMemo(() => resolveCardFilters(global, fixed), [global, fixed]);
  const captureDay = useLocalDay(!!fixed && !!effective.datePreset);
  const key = useMemo(() => {
    if (!fixed) return undefined;
    const bounds = captureDay && effective.datePreset ? resolveDatePreset(effective.datePreset) : null;
    return JSON.stringify([effective, bounds]);
  }, [captureDay, effective, fixed]);
  const [last, setLast] = useState({ key, filters: effective });
  if (key === undefined) return effective;
  if (key !== last.key) {
    const filters = { ...effective };
    setLast({ key, filters });
    return filters;
  }
  return last.filters;
}

function unavailableLabels(fixed: GlobalFilters) {
  const { cameras, lenses } = duckdbEngine.gearBrands;
  const missingGear = (models: string[], brands: string[], index: typeof cameras) => {
    const available = new Set(brands.length ? [...index.values()].flat() : []);
    return [...models.filter(model => !index.has(model)), ...brands.filter(brand => !available.has(brand))];
  };
  return [
    ...missingGear([...fixed.cameras, ...fixed.excludedCameras], fixed.cameraBrands, cameras),
    ...missingGear([...fixed.lenses, ...fixed.excludedLenses], fixed.lensBrands, lenses),
    ...fixed.countries.filter(country => !duckdbEngine.catalogCountries.has(country)),
  ];
}

function fixedSelectionLabel(groups: CardFilterGroup[], filters: GlobalFilters) {
  return groups.map(group => `${labels[group]}: ${describeFilterGroup(group, filters)}`).join(' · ');
}

export function FixedFilterScope({ fixed }: { fixed: GlobalFilters | null }) {
  if (!fixed) return null;
  const groups = activeCardFilterGroups(fixed);
  const missing = unavailableLabels(fixed);
  return (
    <div className="fixed-filter-scope">
      <Pin size={13} aria-hidden="true" />
      <span>
        Fixed · {fixedSelectionLabel(groups, fixed)}
        {missing.length > 0 && <span role="status"> · Unavailable in this catalog: {missing.join(', ')}</span>}
      </span>
    </div>
  );
}

export function CardFilters({ global, fixed, onChange }: {
  global: GlobalFilters;
  fixed: GlobalFilters | null;
  onChange: (key: string | undefined) => void;
}) {
  const pinned = fixed ? activeCardFilterGroups(fixed) : [];
  const active = activeCardFilterGroups(global);
  const groups = (Object.keys(labels) as CardFilterGroup[]).filter(group => pinned.includes(group) || active.includes(group));
  const summary = fixed ? `Fixed · ${fixedSelectionLabel(pinned, fixed)}` : 'Follow global filters';
  return (
    <details className="card-filter-settings">
      <summary>Card filters <span>{summary}</span></summary>
      {groups.length === 0 ? (
        <p>Set a global filter to make it available here.</p>
      ) : (
        <>
          <p>Checked filters override the global selection.</p>
          <ul>
            {groups.map(group => {
              const selected = fixed && pinned.includes(group) ? fixed : null;
              const current = active.includes(group);
              const different = selected && current && fixedFilterGroupKey(group, selected) !== fixedFilterGroupKey(group, global);
              return (
                <li key={group}>
                  <label className="filter-toggle">
                    <input type="checkbox" checked={Boolean(selected)}
                      onChange={() => onChange(changeFixedFilterGroup(fixed, group, selected ? undefined : global))} />
                    <span><strong>{labels[group]}</strong> · {describeFilterGroup(group, selected ?? global)}</span>
                  </label>
                  {different && (
                    <button className="btn btn-ghost btn-sm" type="button"
                      aria-label={`Use ${describeFilterGroup(group, global)} for fixed ${labels[group]}`}
                      onClick={() => onChange(changeFixedFilterGroup(fixed, group, global))}>
                      Use {describeFilterGroup(group, global)}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </details>
  );
}
