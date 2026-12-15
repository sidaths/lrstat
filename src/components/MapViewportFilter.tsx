import { Filter } from 'lucide-react';
import type { GpsViewportBounds } from '../lib/duckdbEngine';
import { boundsNearlyEqual, isSubGlobalBounds } from '../lib/gpsMapUtils';

interface MapViewportFilterProps {
  bounds?: GpsViewportBounds;
  applied: GpsViewportBounds | null;
  onChange: (bounds: GpsViewportBounds | null) => void;
}

export function MapViewportFilter({ bounds, applied, onChange }: MapViewportFilterProps) {
  const active = boundsNearlyEqual(bounds, applied, 1e-6);
  const disabled = !active && !isSubGlobalBounds(bounds);
  const action = active
    ? 'Clear map viewport location filter'
    : 'Filter catalog to items in current map view';

  return (
    <div className="segmented" role="group" aria-label="Map viewport filter">
      <button
        type="button"
        className="map-viewport-filter-btn"
        aria-pressed={active}
        disabled={disabled}
        title={disabled ? 'Zoom in to filter by map area' : action}
        aria-label={action}
        onClick={() => {
          if (active) onChange(null);
          else if (bounds && !disabled) onChange(bounds);
        }}
      >
        <Filter size={13} aria-hidden="true" />
        <span aria-hidden={active}>Filter view</span>
        <span aria-hidden={!active}>Filtered</span>
      </button>
    </div>
  );
}
