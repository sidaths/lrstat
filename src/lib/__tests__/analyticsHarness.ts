import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createDuckDB, NODE_RUNTIME, VoidLogger } from '@duckdb/duckdb-wasm/blocking';
import type { CameraSensorDb } from '../cameraSensors';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { DuckDbEngine } from '../duckdbEngine';

const require = createRequire(import.meta.url);

// Use the same local WASM bundles as the browser. Node's blocking binding needs
// a thin async adapter, but SQL, result conversion and cleanup all run as shipped.
export async function openAnalyticsCatalog(ipc: Uint8Array) {
  const db = await createDuckDB({
    mvp: { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm'), mainWorker: '' },
    eh: { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'), mainWorker: '' },
  }, new VoidLogger(), NODE_RUNTIME);
  await db.instantiate();
  const conn = db.connect();
  try {
    conn.query('SET autoinstall_known_extensions = false; SET autoload_known_extensions = false');
    const sensors: CameraSensorDb = JSON.parse(readFileSync('public/camera-sensors.json', 'utf8'));
    const engine = new DuckDbEngine({
      db: {
        registerFileBuffer: async (name, bytes) => db.registerFileBuffer(name, bytes),
        copyFileToBuffer: async (name) => db.copyFileToBuffer(name),
        dropFile: async (name) => { db.dropFile(name); return null; },
      },
      conn: {
        query: async (sql) => conn.query(sql),
        insertArrowFromIPCStream: async (bytes, options) => conn.insertArrowFromIPCStream(bytes, options),
      },
    }, async () => sensors);
    await engine.loadFromArrowIPC(ipc, createDefaultCleanupRules());
    return { engine, close: () => conn.close() };
  } catch (err) {
    conn.close();
    throw err;
  }
}
