import { GeoJSONVT } from '@maplibre/geojson-vt';
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import type { WorldGeoJson } from './geoLookup';
import { COUNTRY_TILE_LAYER, WORLD_TILE_MAX_ZOOM } from './worldMapProtocol';

// Match MapLibre's GeoJSON source so switching to tiles preserves coastlines
// and the overlap needed for seamless borders across adjacent tiles.
const extent = 8192;
const unitsPerPixel = extent / 512;

export function createWorldMapTiles(atlas: WorldGeoJson) {
  const index = new GeoJSONVT(atlas as GeoJSON.FeatureCollection, {
    extent,
    buffer: 128 * unitsPerPixel,
    tolerance: 0.375 * unitsPerPixel,
    maxZoom: WORLD_TILE_MAX_ZOOM,
    // Atlas IDs can repeat or be absent. Use feature order for every tile.
    generateId: true,
  });
  return {
    names: atlas.features.map(feature => feature.properties.name),
    getTile(z: number, x: number, y: number): ArrayBuffer {
      const tile = index.getTile(z, x, y);
      if (!tile?.features.length) return new ArrayBuffer(0);
      const bytes = fromGeojsonVt({ [COUNTRY_TILE_LAYER]: tile }, { version: 2, extent });
      // The encoder can return a view into a larger scratch buffer.
      return bytes.slice().buffer;
    },
  };
}
