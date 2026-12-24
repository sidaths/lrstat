# Running Parquet without third-party requests

DuckDB reads the bundled sample, imported snapshots and the browser cache
through its Parquet extension. It also uses the extension to write a
snapshot after a Lightroom import. Previously a fresh browser tried to
download that extension from `extensions.duckdb.org`, so blocking that
host could prevent even the sample from opening.

LRStat now loads Parquet from its own static files before accepting a
DuckDB session. The engine selects one module and checks its signature.
A failed load releases the worker so you can retry. Vite copies the
versioned path under `public/assets/duckdb/` into the build unchanged.
Firebase serves it under the same cache policy as the other versioned
assets.

The browser still needs access to the site or a local server to obtain
the app and its assets. The Countries map and GPS points use local data.
Detailed street tiles in Clusters come from OpenFreeMap and require a
connection.

## First database use

The welcome charts use precomputed rows. Import the shared definitions
from `catalogFilters.ts`, `editFeatures.ts` and `sqlQuote.ts` on that path.
Importing them through `sqlQueryBuilder.ts` can bring the query builder
back into the initial download.

When opening a catalogue, LRStat requests the controls and analytics code
together. For the sample and a saved browser snapshot it also requests
the DuckDB wrapper in parallel. A Lightroom scan can still run before
loading the wrapper. Workspace validation can load the engine without
mounting the catalogue controls.

Keep the DuckDB wrapper and its worker and WASM URL imports together in
`duckdbBrowser.ts`. Rolldown groups that module and its dependencies into
one deferred chunk. Only the selected worker and WASM files are fetched.
With performance recording enabled, `duckdb:loadWrapper` measures the time
still spent waiting for the module at engine initialisation. The browser
reuses it when a replacement catalogue needs a new worker.

Keep both EH and MVP. The package's smaller COI build needs cross-origin
isolation, threads and a corresponding Parquet extension. LRStat only ships
the signed extensions for EH and MVP.

## Pinned files

`@duckdb/duckdb-wasm` 1.32.0 ships DuckDB v1.4.3. The two version numbers
are independent. Both files below are unmodified modules from the
DuckDB extension repository. Hashes cover the decoded WASM bytes.

| Worker | Official module | SHA-256 |
| --- | --- | --- |
| Exception handling | [wasm_eh](https://extensions.duckdb.org/v1.4.3/wasm_eh/parquet.duckdb_extension.wasm) | `22765c8f7dc741cda2b571a66ac7bb355295d7d69a6c37e5315b265672984f55` |
| Baseline | [wasm_mvp](https://extensions.duckdb.org/v1.4.3/wasm_mvp/parquet.duckdb_extension.wasm) | `0785c6c95d003eff4faa7b3b4b660f02c9c92f6d68d135ddf330d42e3a650600` |

The [upstream license](https://github.com/duckdb/duckdb/blob/v1.4.3/LICENSE)
is [included alongside the modules](../public/assets/duckdb/v1.4.3/LICENSE.txt).

## Updating DuckDB

1. Pin the new npm release and update the lockfile. Check the engine
   version with `SELECT version()` or inspect the versioned path requested
   by the worker.
2. If the engine version changed, fetch matching modules and the license
   from the official sources. Substitute the new engine version below.

   ```sh
   version=v1.4.3
   dir="public/assets/duckdb/$version"
   for platform in wasm_eh wasm_mvp; do
     mkdir -p "$dir/$platform"
     file="$platform/parquet.duckdb_extension.wasm"
     curl --fail --location --compressed "https://extensions.duckdb.org/$version/$file" --output "$dir/$file"
     shasum -a 256 "$dir/$file"
   done
   curl --fail --location "https://raw.githubusercontent.com/duckdb/duckdb/$version/LICENSE" --output "$dir/LICENSE.txt"
   ```

3. Update the versioned paths in `scripts/test-offline.mjs` and the
   versions and hashes above. `npm run check:assets` reads these pins
   and checks both files locally. Run `npm run test:offline` with Chrome
   installed. It builds into a temporary directory, blocks all off-origin
   requests and checks both variants, download, import, restore and retry.
   Also run the Lightroom ingestion browser test to exercise the writer.
