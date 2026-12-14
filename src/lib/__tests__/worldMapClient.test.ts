import { afterEach, expect, it, vi } from 'vitest';
import { WORLD_TILE_PROTOCOL, type WorldTileRequest, type WorldTileResponse } from '../worldMapProtocol';

afterEach(() => vi.unstubAllGlobals());

async function setup() {
  // Each test starts with no shared atlas, like a new page load.
  vi.resetModules();
  const workers: TestWorker[] = [];
  class TestWorker {
    requests: WorldTileRequest[] = [];
    onmessage!: (event: { data: WorldTileResponse }) => void;
    onerror!: (event: { message: string }) => void;
    terminate = vi.fn();
    constructor() { workers.push(this); }
    postMessage(request: WorldTileRequest) { this.requests.push(request); }
    reply(data: WorldTileResponse) { this.onmessage({ data }); }
  }
  vi.stubGlobal('Worker', TestWorker);
  const { loadCountryNames, loadCountryTile } = await import('../worldMapClient');
  const tile = (x: number, controller = new AbortController()) =>
    loadCountryTile({ url: `${WORLD_TILE_PROTOCOL}://countries/2/${x}/3` }, controller);
  return { workers, loadCountryNames, tile };
}

it('shares one atlas across maps and matches out-of-order tile replies by ID', async () => {
  const { workers, loadCountryNames, tile } = await setup();
  const first = tile(0);
  const second = tile(1);
  const names = loadCountryNames();
  expect(workers).toHaveLength(1);
  const [worker] = workers;
  expect(worker.requests).toHaveLength(0);
  worker.reply({ names: ['Fiji'] });
  await expect(names).resolves.toEqual(['Fiji']);
  const [a, b] = worker.requests;
  expect(a).toMatchObject({ z: 2, x: 0, y: 3 });
  expect(b).toMatchObject({ z: 2, x: 1, y: 3 });
  const left = new ArrayBuffer(1);
  const right = new ArrayBuffer(2);
  worker.reply({ id: b.id, data: right });
  worker.reply({ id: a.id, data: left });
  expect((await first).data).toBe(left);
  expect((await second).data).toBe(right);
});

it('skips tiles cancelled during startup and ignores late replies after cancellation', async () => {
  const { workers, tile } = await setup();
  const early = new AbortController();
  const late = new AbortController();
  const skipped = tile(0, early);
  const cancelled = tile(1, late);
  const visible = tile(2);
  early.abort();
  const [worker] = workers;
  worker.reply({ names: ['Fiji'] });
  await expect(skipped).rejects.toBe(early.signal.reason);
  expect(worker.requests.map(r => r.x)).toEqual([1, 2]);
  late.abort();
  await expect(cancelled).rejects.toBe(late.signal.reason);
  worker.reply({ id: worker.requests[0].id, data: new ArrayBuffer(0) });
  const data = new ArrayBuffer(1);
  worker.reply({ id: worker.requests[1].id, data });
  expect((await visible).data).toBe(data);
});

it('discards a failed atlas and retries initialization on the next map', async () => {
  const { workers, loadCountryNames, tile } = await setup();
  const names = loadCountryNames();
  const pending = tile(0);
  workers[0].reply({ error: 'Missing atlas' });
  await expect(names).rejects.toThrow('Missing atlas');
  await expect(pending).rejects.toThrow('Missing atlas');
  expect(workers[0].terminate).toHaveBeenCalledOnce();

  const retry = loadCountryNames();
  workers[1].reply({ names: ['Fiji'] });
  await expect(retry).resolves.toEqual(['Fiji']);
});

it('rejects all outstanding tiles if an initialized worker fails', async () => {
  const { workers, loadCountryNames, tile } = await setup();
  const first = tile(0);
  const second = tile(1);
  workers[0].reply({ names: ['Fiji'] });
  await loadCountryNames();
  expect(workers[0].requests).toHaveLength(2);
  workers[0].onerror({ message: 'Tile failed' });
  await expect(first).rejects.toThrow('Tile failed');
  await expect(second).rejects.toThrow('Tile failed');
  expect(workers[0].terminate).toHaveBeenCalledOnce();
});
