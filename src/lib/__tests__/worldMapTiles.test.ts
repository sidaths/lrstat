import { classifyRings, VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { expect, it } from 'vitest';
import topology from 'world-atlas/countries-10m.json';
import { buildWorldGeoJson } from '../geoLookup';
import { COUNTRY_TILE_LAYER } from '../worldMapProtocol';
import { createWorldMapTiles } from '../worldMapTiles';
import atlasCountryNames from '../atlasCountryNames.json';
import { atlasCountry, atlasNames } from '../atlasCountry';
import { auditedCountryNames } from './fixtures/auditedCountryNames';

const atlas = buildWorldGeoJson(topology as unknown as Parameters<typeof buildWorldGeoJson>[0]);
const tiles = createWorldMapTiles(atlas);

it('keeps the compact cleanup index in sync with normalized map names', () => {
  expect(atlasCountryNames).toEqual([...new Set(tiles.names)].sort());
  for (const region of atlasNames.values()) expect(tiles.names).toContain(region);
});

it('matches all 86 audited spellings to their 46 distinct atlas IDs', () => {
  expect(new Set(auditedCountryNames.map(([id]) => id)).size).toBe(46);
  expect(new Set(auditedCountryNames.flatMap(([, names]) => names)).size).toBe(86);
  for (const [id, names] of auditedCountryNames) {
    for (const name of names) {
      const key = atlasCountry(name);
      const shapes = atlas.features.filter(feature => feature.properties.name === key);
      expect(shapes.map(shape => shape.id), name).toEqual([id]);
    }
  }
});

// Decode the actual wire format using MapLibre's vector tile reader.
function features(z: number, x: number, y: number) {
  const tile = new VectorTile(new PbfReader(tiles.getTile(z, x, y)));
  const layer = tile.layers[COUNTRY_TILE_LAYER];
  return layer ? Array.from({ length: layer.length }, (_, i) => layer.feature(i)) : [];
}

it('indexes country names by generated ID even when the overview omits small islands', () => {
  expect(tiles.names).toEqual(atlas.features.map(f => f.properties.name));
  const world = features(0, 0, 0);
  expect(world.some(f => f.properties.name === 'United States')).toBe(true);
  for (const f of world) {
    expect(f.properties.name).toBe(tiles.names[f.id!]);
  }
});

it('keeps Lesotho as a hole in South Africa and a separate country', () => {
  const region = features(5, 18, 18);
  const southAfrica = region.find(f => f.properties.name === 'South Africa')!;
  expect(region.some(f => f.properties.name === 'Lesotho')).toBe(true);
  expect(southAfrica.extent).toBe(8192);
  const polygons = classifyRings(southAfrica.loadGeometry());
  expect(polygons).toHaveLength(1);
  expect(polygons[0]).toHaveLength(2);
});

it('shares one Fiji ID across both date-line tiles and their wrap buffers', () => {
  const id = tiles.names.indexOf('Fiji');
  for (const x of [0, 127]) {
    const fiji = features(7, x, 70).filter(f => f.properties.name === 'Fiji');
    expect(new Set(fiji.map(f => f.id))).toEqual(new Set([id]));
    const edge = x === 0 ? 0 : 8192;
    expect(fiji.some(f => f.bbox()[0] < edge)).toBe(true);
    expect(fiji.some(f => f.bbox()[2] > edge)).toBe(true);
  }
});

it('returns a valid empty tile in the Atlantic', () => {
  expect(features(8, 98, 109)).toEqual([]);
});
