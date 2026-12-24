import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAnalyticsCatalog } from '../../lib/__tests__/fixtures/analyticsCatalog';
import { emptyXmp, type NormalizedPhotoRow } from '../photoSchema';
import { decodeXmpBatch, type XmpBatch, type XmpPacket, type XmpResults } from '../xmpBatch';
import { createXmpQueue } from '../xmpQueue';

const BATCH_SIZE = 128;
const [photo] = createAnalyticsCatalog();
const unreadable: XmpPacket = { bytes: new Uint8Array(), complete: true };

function capturePacket(focalLength: number): XmpPacket {
  const xml = Buffer.from('<r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<r:Description xmlns:e="http://ns.adobe.com/exif/1.0/" ' +
    `e:FocalLengthIn35mmFilm="${focalLength}"/></r:RDF>`);
  const compressed = deflateSync(xml);
  const bytes = new Uint8Array(4 + compressed.length);
  new DataView(bytes.buffer).setUint32(0, xml.length);
  bytes.set(compressed, 4);
  return { bytes, complete: true };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(blockWorkers = false) {
  const constructed = vi.fn();
  const workers: TestWorker[] = [];
  class TestWorker {
    requests: XmpBatch[] = [];
    onmessage?: (event: { data: XmpResults | null }) => void;
    terminate = vi.fn();
    constructor() {
      constructed();
      if (blockWorkers) throw new Error('Worker creation blocked');
      workers.push(this);
    }
    postMessage(request: XmpBatch) { this.requests.push(structuredClone(request)); }
    reply(data: XmpResults | null) { this.onmessage?.({ data }); }
  }
  vi.stubGlobal('Worker', TestWorker);
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  const appended: NormalizedPhotoRow[] = [];
  const queue = createXmpQueue(2_000, row => appended.push(row));
  async function pushRows(startId: number, packets: XmpBatch, count = BATCH_SIZE) {
    for (let i = 0; i < count; i++) {
      const pending = queue.push({ ...photo, ...emptyXmp, id: startId + i, focal_length_35mm_raw: 35 }, packets[i] ?? null);
      if (pending) await pending;
    }
  }
  return { appended, constructed, workers, queue, pushRows };
}

it('emits rows in scan order when the second decoder replies first', async () => {
  const { appended, workers, queue, pushRows } = setup();
  const highId = 2 ** 32 + 1;
  await pushRows(1, [capturePacket(50)]);
  await pushRows(highId, [capturePacket(85)]);

  const finished = queue.finish();
  const [first, second] = workers;
  second.reply(await decodeXmpBatch(second.requests[0]));
  expect(appended).toEqual([]);
  first.reply(await decodeXmpBatch(first.requests[0]));
  await finished;

  expect(appended.map(row => row.id)).toEqual([
    ...Array.from({ length: BATCH_SIZE }, (_, i) => 1 + i),
    ...Array.from({ length: BATCH_SIZE }, (_, i) => highId + i),
  ]);
  expect(appended[0]).toMatchObject({ xmp_status: 'complete', xmp_focal_length_35mm: 50, focal_length_35mm_raw: 35 });
  expect(appended[BATCH_SIZE]).toMatchObject({ xmp_status: 'complete', xmp_focal_length_35mm: 85, focal_length_35mm_raw: 35 });
  queue.dispose();
});

it('decodes locally if worker construction is blocked, preserving unreadable and missing statuses', async () => {
  const { appended, constructed, queue, pushRows } = setup(true);
  await pushRows(1, [capturePacket(50), unreadable, null], 3);
  await queue.finish();

  expect(constructed).toHaveBeenCalled();
  expect(appended.map(({ id, xmp_status, xmp_focal_length_35mm }) => [id, xmp_status, xmp_focal_length_35mm]))
    .toEqual([[1, 'complete', 50], [2, 'invalid', null], [3, null, null]]);
  queue.dispose();
});

it('emits rows without packets without starting decoder workers', async () => {
  const { appended, constructed, queue, pushRows } = setup();
  await pushRows(1, [], 3);
  await queue.finish();
  expect(constructed).not.toHaveBeenCalled();
  expect(appended.map(row => row.xmp_status)).toEqual([null, null, null]);
  queue.dispose();
});

it.each([
  { kind: 'null', reply: null },
  { kind: 'wrong length', reply: [] },
])('stops the decoder and retries its retained packets after a $kind reply', async ({ reply }) => {
  const { appended, workers, queue, pushRows } = setup();
  await pushRows(1, [capturePacket(85)]);
  const [worker] = workers;
  worker.reply(reply);
  await queue.finish();

  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(appended).toHaveLength(BATCH_SIZE);
  expect(appended[0]).toMatchObject({ id: 1, xmp_status: 'complete', xmp_focal_length_35mm: 85 });
  queue.dispose();
});

it('retries a stalled batch locally and releases all workers and timers on disposal', async () => {
  const { appended, workers, queue, pushRows } = setup();
  await pushRows(1, [capturePacket(50)]);
  const finished = queue.finish();
  expect(appended).toEqual([]);

  await vi.runOnlyPendingTimersAsync();
  await finished;
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  expect(appended).toHaveLength(BATCH_SIZE);
  expect(appended[0]).toMatchObject({ id: 1, xmp_status: 'complete', xmp_focal_length_35mm: 50 });

  queue.dispose();
  queue.dispose();
  for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
