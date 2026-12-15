import { readWorldGeoJson } from '../lib/geoLookup';
import { createWorldMapTiles } from '../lib/worldMapTiles';
import type { WorldTileRequest, WorldTileResponse } from '../lib/worldMapProtocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;

async function start() {
  const tiles = createWorldMapTiles(await readWorldGeoJson());
  scope.onmessage = ({ data: { id, z, x, y } }: MessageEvent<WorldTileRequest>) => {
    const data = tiles.getTile(z, x, y);
    scope.postMessage({ id, data } satisfies WorldTileResponse, [data]);
  };
  scope.postMessage({ names: tiles.names } satisfies WorldTileResponse);
}

void start().catch(error => {
  scope.postMessage({ error: String(error) } satisfies WorldTileResponse);
});
