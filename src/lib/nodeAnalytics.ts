import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createDuckDB, NODE_RUNTIME, VoidLogger } from '@duckdb/duckdb-wasm/blocking';
import type { CameraSensorDb } from './cameraSensors';
import { readLensReferenceDb, type loadLensDb } from './lensReferenceDb';
import { createDefaultCleanupRules } from './defaultCleanupRules';
import { DuckDbEngine } from './duckdbEngine';
import { buildWhereClause } from './sqlQueryBuilder';
import type { GlobalFilters } from '../types/photo';

const require = createRequire(import.meta.url);

// Use the same local WASM bundles as the browser. Node's blocking binding needs
// a thin async adapter, but SQL, result conversion and cleanup all run as shipped.
export async function openAnalyticsCatalog(
  ipc: Uint8Array,
  getLensDb?: typeof loadLensDb,
) {
  const db = await createDuckDB({
    mvp: { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm'), mainWorker: '' },
    eh: { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'), mainWorker: '' },
  }, new VoidLogger(), NODE_RUNTIME);
  await db.instantiate();
  const conn = db.connect();
  try {
    conn.query('SET autoinstall_known_extensions = false; SET autoload_known_extensions = false');
    const sensors: CameraSensorDb = JSON.parse(readFileSync('public/camera-sensors.json', 'utf8'));
    // Match the browser loader's stable reference for a successful load.
    let references: ReturnType<typeof readLensReferenceDb> | undefined;
    const loadReferences = async () =>
      references ??= readLensReferenceDb(JSON.parse(readFileSync('public/lensfun.json', 'utf8')));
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
    }, async () => sensors, getLensDb ?? loadReferences);
    await engine.loadFromArrowIPC(ipc, createDefaultCleanupRules());
    const columns = (table: 'photos_raw' | 'photos_clean') =>
      conn.query(`SELECT * FROM ${table} LIMIT 0`).schema.fields.map(field => field.name);
    // Check claims about exact readings independently of Explorer's buckets.
    const countMatching = (filters: GlobalFilters, predicate: string) => Number(conn.query(
      `SELECT COUNT(*) FILTER (WHERE ${predicate}) AS n FROM photos_clean ${buildWhereClause(filters)}`
    ).get(0)?.n);
    // Compare draft previews with independently grouped materialized rows.
    const rawValueAudit = (field: 'country' | 'lens' | 'lensBrand') => {
      const [raw, clean] = field === 'country' ? ['country_raw', 'country']
        : field === 'lens' ? ['lens_raw', 'lens_model'] : ['lens_model', 'lens_brand'];
      const camera = field === 'country' ? '' : 'camera_raw,';
      return Array.from(conn.query(`
        SELECT ${camera} ${raw} AS raw_value, ${clean} AS cleaned_value, COUNT(*) AS photo_count
        FROM photos_clean GROUP BY ALL ORDER BY photo_count DESC
      `), row => ({
        ...(camera ? { camera_raw: row.camera_raw as string } : {}),
        raw_value: String(row.raw_value ?? 'Unknown'),
        cleaned_value: String(row.cleaned_value ?? 'Unknown'),
        photo_count: Number(row.photo_count),
      }));
    };
    return { engine, columns, countMatching, rawValueAudit, close: () => conn.close() };
  } catch (err) {
    conn.close();
    throw err;
  }
}

// The Node DuckDB bundle has no built-in Parquet reader. Decode locally so
// reading a .lrstat file never needs to download a DuckDB extension.
export async function openSnapshot(path = 'public/sample.lrstat') {
  const { readParquet } = await import('parquet-wasm/node');
  return openAnalyticsCatalog(readParquet(readFileSync(path)).intoIPCStream());
}
