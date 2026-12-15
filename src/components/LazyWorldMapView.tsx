import { lazy, useEffect, type ComponentProps, type ComponentType } from 'react';
import type WorldMapView from './WorldMapView';

type MapProps = ComponentProps<typeof WorldMapView>;

function UnavailableMap({ onFallback }: MapProps) {
  useEffect(() => onFallback('webgl'), [onFallback]);
  return null;
}

// A missing renderer chunk disables WebGL altogether. Retrying just the
// OpenFreeMap style would leave an offline session stuck on a blank map.
export const LazyWorldMapView = lazy<ComponentType<MapProps>>(() =>
  import('./WorldMapView').catch(() => ({ default: UnavailableMap }))
);
