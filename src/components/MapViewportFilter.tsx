import { Filter, FilterX, LocateFixed, X } from 'lucide-react';
import type { GpsViewportBounds } from '../lib/duckdbEngine';
import { boundsNearlyEqual, isSubGlobalBounds } from '../lib/gpsMapUtils';

interface MapViewportFilterProps {
  bounds?: GpsViewportBounds;
  applied: GpsViewportBounds | null;
  onChange?: (bounds: GpsViewportBounds | null) => void;
  onReturn: () => void;
}

const clearLabel = 'Clear map viewport location filter';
const returnLabel = 'Return to selected area';
const updateLabel = 'Update area';

export function MapViewportFilter({ bounds, applied, onChange, onReturn }: MapViewportFilterProps) {
  // A pan, resize or reset moves the camera but leaves the catalog filtered.
  const matches = boundsNearlyEqual(bounds, applied, 1e-6);
  const moved = applied !== null && !matches;
  const disabled = !matches && !isSubGlobalBounds(bounds);
  if (!onChange && !moved) return null;
  const action = matches ? clearLabel : moved
    ? 'Update map area filter to current view'
    : 'Filter catalog to items in current map view';

  return (
    <div className="map-viewport-filter" role="group" aria-label="Map viewport filter">
      <div className="map-viewport-filter-actions">
        {onChange && <button
          type="button"
          className="btn btn-ghost btn-sm map-viewport-filter-btn"
          aria-pressed={matches}
          disabled={disabled}
          title={disabled ? 'Zoom in to filter by map area' : action}
          aria-label={action}
          onClick={() => {
            if (matches) onChange(null);
            else if (bounds && !disabled) onChange(bounds);
          }}>
          {matches && <FilterX size={14} aria-hidden="true" />}
          {!applied && <Filter size={14} aria-hidden="true" />}
          {matches ? 'Clear filter' : moved ? updateLabel : 'Filter view'}
        </button>}
        {moved && (
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label={returnLabel}
              title={returnLabel}
              onClick={onReturn}
            >
              <LocateFixed size={14} aria-hidden="true" />
            </button>
            {onChange && <button
              type="button"
              className="btn btn-ghost btn-sm map-viewport-filter-clear"
              aria-label={clearLabel}
              title={clearLabel}
              onClick={() => onChange(null)}
            >
              <X size={14} aria-hidden="true" />
            </button>}
          </>
        )}
      </div>
      {onChange && <span className="map-viewport-filter-size" aria-hidden="true">{updateLabel}</span>}
    </div>
  );
}
