import { RotateCcw, X } from 'lucide-react';
import type { FilterOptions } from '../lib/duckdbEngine';
import { createDefaultFilters } from '../lib/sqlQueryBuilder';
import type { GlobalFilters, GpsFilter, MediaFilter, PickFilter } from '../types/photo';

interface GlobalFilterBarProps {
  filters: GlobalFilters;
  options: FilterOptions;
  onChange: (next: GlobalFilters) => void;
}

export function GlobalFilterBar({ filters, options, onChange }: GlobalFilterBarProps) {
  const patch = (partial: Partial<GlobalFilters>) => onChange({ ...filters, ...partial });

  const activeChips: { label: string; clear: () => void }[] = [];
  if (filters.yearFrom !== null) {
    activeChips.push({ label: `From ${filters.yearFrom}`, clear: () => patch({ yearFrom: null }) });
  }
  if (filters.yearTo !== null) {
    activeChips.push({ label: `To ${filters.yearTo}`, clear: () => patch({ yearTo: null }) });
  }
  for (const c of filters.cameras) {
    activeChips.push({
      label: `Camera: ${c}`,
      clear: () => patch({ cameras: filters.cameras.filter((x) => x !== c) }),
    });
  }
  for (const cb of filters.cameraBrands) {
    activeChips.push({
      label: `Body Brand: ${cb}`,
      clear: () => patch({ cameraBrands: filters.cameraBrands.filter((x) => x !== cb) }),
    });
  }
  for (const l of filters.lenses) {
    activeChips.push({
      label: `Lens: ${l}`,
      clear: () => patch({ lenses: filters.lenses.filter((x) => x !== l) }),
    });
  }
  for (const lb of filters.lensBrands) {
    activeChips.push({
      label: `Lens Brand: ${lb}`,
      clear: () => patch({ lensBrands: filters.lensBrands.filter((x) => x !== lb) }),
    });
  }
  for (const co of filters.countries) {
    activeChips.push({
      label: `Country: ${co}`,
      clear: () => patch({ countries: filters.countries.filter((x) => x !== co) }),
    });
  }
  if (filters.focalLengthBucket) {
    activeChips.push({
      label: `Focal: ${filters.focalLengthBucket}`,
      clear: () => patch({ focalLengthBucket: null }),
    });
  }
  if (filters.apertureBucket) {
    activeChips.push({
      label: `Aperture: ${filters.apertureBucket}`,
      clear: () => patch({ apertureBucket: null }),
    });
  }
  if (filters.isoBucket) {
    activeChips.push({
      label: `ISO: ${filters.isoBucket}`,
      clear: () => patch({ isoBucket: null }),
    });
  }
  if (filters.shutterBucket) {
    activeChips.push({
      label: `Shutter: ${filters.shutterBucket}`,
      clear: () => patch({ shutterBucket: null }),
    });
  }
  if (filters.keyword) {
    activeChips.push({
      label: `Keyword: ${filters.keyword}`,
      clear: () => patch({ keyword: null }),
    });
  }
  if (filters.collection) {
    activeChips.push({
      label: `Collection: ${filters.collection}`,
      clear: () => patch({ collection: null }),
    });
  }
  if (filters.shootName) {
    activeChips.push({
      label: `Shoot: ${filters.shootName}`,
      clear: () => patch({ shootName: null }),
    });
  }
  if (filters.minRating > 0) {
    activeChips.push({
      label: `Rating ≥ ${filters.minRating}★`,
      clear: () => patch({ minRating: 0 }),
    });
  }
  if (filters.pick !== 'all') {
    activeChips.push({
      label: `Flag: ${filters.pick}`,
      clear: () => patch({ pick: 'all' }),
    });
  }
  if (filters.gps !== 'all') {
    activeChips.push({
      label: `GPS: ${filters.gps === 'with_gps' ? 'With GPS' : 'Without GPS'}`,
      clear: () => patch({ gps: 'all' }),
    });
  }

  return (
    <search className="filter-bar" aria-label="Catalog filters">
      <div className="filter-controls">
        <label className="filter-field">
          <span>Years</span>
          <select
            aria-label="Year from"
            value={filters.yearFrom ?? ''}
            onChange={(e) => patch({ yearFrom: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">Min</option>
            {options.years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <span>–</span>
          <select
            aria-label="Year to"
            value={filters.yearTo ?? ''}
            onChange={(e) => patch({ yearTo: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">Max</option>
            {options.years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span>Camera</span>
          <select
            aria-label="Filter by camera"
            value={filters.cameras[0] ?? ''}
            onChange={(e) => patch({ cameras: e.target.value ? [e.target.value] : [] })}
          >
            <option value="">All Cameras ({options.cameras.length})</option>
            {options.cameras.map((c) => (
              <option key={c.value} value={c.value}>
                {c.value} ({c.count.toLocaleString()})
              </option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span>Body Brand</span>
          <select
            aria-label="Filter by camera brand"
            value={filters.cameraBrands[0] ?? ''}
            onChange={(e) => patch({ cameraBrands: e.target.value ? [e.target.value] : [] })}
          >
            <option value="">All Body Brands ({options.cameraBrands.length})</option>
            {options.cameraBrands.map((b) => (
              <option key={b.value} value={b.value}>
                {b.value} ({b.count.toLocaleString()})
              </option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span>Lens</span>
          <select
            aria-label="Filter by lens"
            value={filters.lenses[0] ?? ''}
            onChange={(e) => patch({ lenses: e.target.value ? [e.target.value] : [] })}
          >
            <option value="">All Lenses ({options.lenses.length})</option>
            {options.lenses.map((l) => (
              <option key={l.value} value={l.value}>
                {l.value} ({l.count.toLocaleString()})
              </option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span>Lens Brand</span>
          <select
            aria-label="Filter by lens brand"
            value={filters.lensBrands[0] ?? ''}
            onChange={(e) => patch({ lensBrands: e.target.value ? [e.target.value] : [] })}
          >
            <option value="">All Lens Brands ({options.lensBrands.length})</option>
            {options.lensBrands.map((b) => (
              <option key={b.value} value={b.value}>
                {b.value} ({b.count.toLocaleString()})
              </option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span>Country</span>
          <select
            aria-label="Filter by country"
            value={filters.countries[0] ?? ''}
            onChange={(e) => patch({ countries: e.target.value ? [e.target.value] : [] })}
          >
            <option value="">All Countries ({options.countries.length})</option>
            {options.countries.map((c) => (
              <option key={c.value} value={c.value}>
                {c.value} ({c.count.toLocaleString()})
              </option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span>GPS</span>
          <select
            aria-label="GPS data filter"
            value={filters.gps}
            onChange={(e) => patch({ gps: e.target.value as GpsFilter })}
          >
            <option value="all">Any</option>
            <option value="with_gps">With GPS</option>
            <option value="without_gps">Without GPS</option>
          </select>
        </label>

        <label className="filter-field">
          <span>Media</span>
          <select
            aria-label="Filter by media type"
            value={filters.media}
            onChange={(e) => patch({ media: e.target.value as MediaFilter })}
          >
            <option value="photos">Photos Only</option>
            <option value="all">Photos + Videos</option>
            <option value="videos">Videos Only</option>
          </select>
        </label>

        <label className="filter-field">
          <span>Min ★</span>
          <select
            aria-label="Minimum rating"
            value={filters.minRating}
            onChange={(e) => patch({ minRating: Number(e.target.value) })}
          >
            <option value={0}>Any</option>
            <option value={1}>1+ ★</option>
            <option value={2}>2+ ★</option>
            <option value={3}>3+ ★</option>
            <option value={4}>4+ ★</option>
            <option value={5}>5 ★</option>
          </select>
        </label>

        <label className="filter-field">
          <span>Flag</span>
          <select
            aria-label="Pick flag filter"
            value={filters.pick}
            onChange={(e) => patch({ pick: e.target.value as PickFilter })}
          >
            <option value="all">Any</option>
            <option value="picked">Picked</option>
            <option value="unflagged">Unflagged</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>

        <label className="filter-toggle">
          <input
            type="checkbox"
            checked={filters.includeOfflineGps}
            onChange={(e) => patch({ includeOfflineGps: e.target.checked })}
          />
          <span>Offline GPS countries</span>
        </label>

        <label className="filter-toggle">
          <input
            type="checkbox"
            checked={filters.onlyEdited}
            onChange={(e) => patch({ onlyEdited: e.target.checked })}
          />
          <span>Edited only</span>
        </label>

        {activeChips.length > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onChange(createDefaultFilters())}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reset Filters</span>
          </button>
        )}
      </div>

      {activeChips.length > 0 && (
        <div className="filter-chips">
          {activeChips.map((chip) => (
            <span key={chip.label} className="chip">
              <span>{chip.label}</span>
              <button
                type="button"
                aria-label={`Remove ${chip.label} filter`}
                onClick={chip.clear}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}
    </search>
  );
}
