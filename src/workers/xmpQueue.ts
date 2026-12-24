import type { NormalizedPhotoRow } from './photoSchema';
import { decodeXmpBatch, type XmpBatch, type XmpPacket, type XmpResults } from './xmpBatch';

const BATCH_SIZE = 128;

function createDecoder() {
  const worker = new Worker(new URL('./xmpWorker.ts', import.meta.url), { type: 'module' });
  let stopped = false;
  let settle: ((result: XmpResults | null) => void) | undefined;
  function stop() {
    if (stopped) return;
    stopped = true;
    worker.terminate();
    settle?.(null);
  }
  worker.onerror = event => {
    event.preventDefault();
    stop();
  };
  worker.onmessageerror = stop;
  worker.onmessage = ({ data }: MessageEvent<XmpResults | null>) => settle?.(data);
  return {
    stop,
    decode(packets: XmpBatch) {
      if (stopped) return null;
      return new Promise<XmpResults | null>(resolve => {
        const timeout = setTimeout(stop, 30_000);
        settle = result => {
          clearTimeout(timeout);
          settle = undefined;
          if (!Array.isArray(result) || result.length !== packets.length) {
            stop();
            resolve(null);
          } else {
            resolve(result);
          }
        };
        try {
          // Clone only the bounded prefixes. Keeping our copy allows a retry
          // on worker failure without reopening any SQLite rows.
          worker.postMessage(packets);
        } catch {
          stop();
        }
      });
    },
  };
}

interface PendingBatch {
  rows: NormalizedPhotoRow[];
  packets: XmpBatch;
  result: Promise<XmpResults | null> | null;
}

/** One outstanding batch per decoder, plus the one SQLite is filling.
 * Always flush in catalog order, regardless of which decoder finishes first. */
export function createXmpQueue(totalRows: number, append: (row: NormalizedPhotoRow) => void) {
  const decoders: ReturnType<typeof createDecoder>[] = [];
  let started = false;
  function start() {
    started = true;
    // Leave a core for SQLite and one for the page. Tiny catalogs finish
    // quickly enough that starting extra workers can dominate the scan.
    const count = totalRows >= 1024 ? Math.min(3, navigator.hardwareConcurrency - 2) : 0;
    for (let i = 0; i < count; i++) {
      try {
        decoders.push(createDecoder());
      } catch {
        // Nested module workers may be unavailable or blocked by site policy.
        break;
      }
    }
  }
  const pending: PendingBatch[] = [];
  let rows: NormalizedPhotoRow[] = [];
  let packets: XmpBatch = [];
  let next = 0;

  async function flushOldest() {
    const batch = pending.shift()!;
    const fields = (await batch.result) ?? await decodeXmpBatch(batch.packets);
    for (let i = 0; i < batch.rows.length; i++) {
      const row = batch.rows[i];
      if (fields[i]) Object.assign(row, fields[i]);
      append(row);
    }
  }

  async function dispatch() {
    if (decoders.length && pending.length === decoders.length) await flushOldest();
    const result = decoders.length ? decoders[next++ % decoders.length].decode(packets) : null;
    pending.push({ rows, packets, result });
    rows = [];
    packets = [];
    if (!decoders.length) await flushOldest();
  }

  return {
    push(row: NormalizedPhotoRow, packet: XmpPacket | null) {
      if (!started) {
        if (!packet) return append(row);
        start();
      }
      rows.push(row);
      packets.push(packet);
      if (rows.length === BATCH_SIZE) return dispatch();
    },
    async finish() {
      if (rows.length) await dispatch();
      while (pending.length) await flushOldest();
    },
    dispose() {
      for (const decoder of decoders) decoder.stop();
    },
  };
}
