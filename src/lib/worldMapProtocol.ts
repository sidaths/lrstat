export const COUNTRY_TILE_LAYER = 'countries';
export const WORLD_TILE_MAX_ZOOM = 18;
export const WORLD_TILE_PROTOCOL = 'lrstat-atlas';
export const WORLD_TILE_URL = `${WORLD_TILE_PROTOCOL}://countries/{z}/{x}/{y}`;

export interface WorldTileRequest {
  id: number;
  z: number;
  x: number;
  y: number;
}

export type WorldTileResponse =
  | { names: string[] }
  | { id: number; data: ArrayBuffer }
  | { error: string };
