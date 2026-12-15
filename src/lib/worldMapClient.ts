import {
  WORLD_TILE_MAX_ZOOM, WORLD_TILE_PROTOCOL, type WorldTileRequest, type WorldTileResponse,
} from './worldMapProtocol';

const tilePattern = new RegExp(`^${WORLD_TILE_PROTOCOL}://countries/([0-9]+)/([0-9]+)/([0-9]+)$`);

// One immutable index serves Travel, Explorer and saved maps across style
// changes. Only the ordered names and individual vector tiles reach the page.
let atlas: ReturnType<typeof startAtlas> | undefined;

function startAtlas() {
  const worker = new Worker(new URL('../workers/worldMapWorker.ts', import.meta.url), { type: 'module' });
  const pending = new Map<number, {
    resolve: (data: ArrayBuffer) => void;
    reject: (error: Error) => void;
  }>();
  let nextId = 0;
  const names = new Promise<string[]>((resolve, reject) => {
    const fail = (error: Error) => {
      worker.onerror = worker.onmessageerror = worker.onmessage = null;
      worker.terminate();
      atlas = undefined;
      reject(error);
      for (const request of pending.values()) request.reject(error);
      pending.clear();
    };
    worker.onerror = event => fail(new Error(event.message));
    worker.onmessageerror = () => fail(new Error('Invalid atlas worker message'));
    worker.onmessage = ({ data }: MessageEvent<WorldTileResponse>) => {
      if ('error' in data) return fail(new Error(data.error));
      if ('names' in data) return resolve(data.names);
      pending.get(data.id)?.resolve(data.data);
      pending.delete(data.id);
    };
  });

  const tile = async (z: number, x: number, y: number, signal: AbortSignal) => {
    await names;
    signal.throwIfAborted();
    const id = nextId++;
    const abort = () => pending.get(id)?.reject(signal.reason);
    try {
      return await new Promise<ArrayBuffer>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        signal.addEventListener('abort', abort);
        worker.postMessage({ id, z, x, y } satisfies WorldTileRequest);
      });
    } finally {
      signal.removeEventListener('abort', abort);
      pending.delete(id);
    }
  };
  return { names, tile };
}

export function loadCountryNames(): Promise<string[]> {
  return (atlas ??= startAtlas()).names;
}

export async function loadCountryTile({ url }: { url: string }, { signal }: AbortController) {
  const match = tilePattern.exec(url);
  if (!match) throw new Error('Invalid atlas tile URL');
  const [z, x, y] = match.slice(1).map(Number);
  if (z > WORLD_TILE_MAX_ZOOM || x >= 2 ** z || y >= 2 ** z) throw new Error('Invalid atlas tile');
  return { data: await (atlas ??= startAtlas()).tile(z, x, y, signal) };
}
