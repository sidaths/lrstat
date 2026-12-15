import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Use the documented upstream URLs and digests as the single set of pins.
// No network access or checksum updates during verification.
const guide = readFileSync('docs/offline-parquet.md', 'utf8');
const npmVersion = JSON.parse(readFileSync('package.json')).dependencies['@duckdb/duckdb-wasm'];
const pinned = guide.match(/`@duckdb\/duckdb-wasm` (\S+) ships DuckDB (v\d+\.\d+\.\d+)/);
assert.equal(pinned?.[1], npmVersion, 'Review the Parquet modules for this DuckDB upgrade');
const engine = pinned[2];
for (const variant of ['wasm_eh', 'wasm_mvp']) {
  const file = `${engine}/${variant}/parquet.duckdb_extension.wasm`;
  const rows = guide.split('\n').filter(line => line.includes(`https://extensions.duckdb.org/${file})`));
  assert.equal(rows.length, 1, `Expected one upstream pin for ${file}`);
  const expected = rows[0].match(/`([a-f0-9]{64})`/)?.[1];
  const bytes = readFileSync(`public/assets/duckdb/${file}`);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, `Verify ${file} against upstream`);
  console.log(`Verified ${file}`);
}
