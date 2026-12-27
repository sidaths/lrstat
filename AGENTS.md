# LRStat — Agent & Developer Guide

## Sample data and local catalogs
- Run commands from the repository root. Use the [bundled sample](public/sample.lrstat) for demos and the [synthetic SQLite fixture](scripts/fixtures/ingestion.sql) for ingestion tests.
- Keep personal catalogs, snapshots and workspace exports outside Git. Treat them as read-only. Tests and examples must work without access to a developer's files.

## Architecture Overview
LRStat runs 100% client-side in the browser (deployed as a static app on Firebase Hosting):
1. **Client-Side Catalog Ingestion (`src/workers/`)**
   - Uses synchronous `@journeyapps/wa-sqlite` with a custom read-only `FileSliceVfs` (`File.slice()` + `FileReaderSync`, 32 MiB LRU with 64 KiB blocks) inside a Web Worker.
   - Uses 64-bit offsets for metadata pages and incremental XMP reads without loading a multi-GB catalog into RAM.
   - Decodes Lightroom APEX values, validates dates, computes buckets, optionally fills missing countries offline via Natural Earth 10m polygon lookup (`world-atlas/countries-10m.json`, country lookup index built only in the ingestion worker) with a 12 nautical mile (22.224 km, UNCLOS territorial sea) nearest-polygon coastal snap fallback when strict containment misses (covering coastal cliffs, lagoons, small unmapped atolls like the Maldives, and territorial-water/coastal-approach shots while keeping international waters `Unknown`), and streams columnar Arrow IPC back to the main thread.
2. **In-Browser Analytics & Compact Snapshots (`src/lib/duckdbEngine.ts`)**
   - `@duckdb/duckdb-wasm` ingests the Arrow IPC stream, exports a ZSTD-compressed `.parquet` snapshot (~5–15 MB) that can be cached in OPFS/IndexedDB or downloaded locally.
   - When DuckDB builds `photos_clean`, it applies the active cleanup rules and camera metadata from `public/camera-sensors.json`. Start with the [default rules](src/lib/defaultCleanupRules.ts) for cameras, lenses and countries. Rebuilding this table updates names, brands, mounts, camera types, sensor formats and 35mm-equivalent focal lengths and apertures without rereading the catalog.
   - Resolve lens identities per observed camera, reported description and scoped decision. Use `photos_clean.lens` consistently for charts, filters and exports. Keep personal decisions in the workspace and preserve raw snapshot values. See [lens identification](docs/analytics-semantics.md#lens-identification).
3. **Visualization & Explorer (`src/components/`)**
   - Built with React, TypeScript, Apache ECharts and lazy-loaded MapLibre GL JS. The map worker reads normalized 1:10 million polygons via `readWorldGeoJson()` and serves local vector tiles. Share its index across WebGL maps. Only ECharts needs the full collection on the page via `loadWorldGeoJson()`. Keep the ingestion index separate so opening a map never builds it and renderer changes cannot alter country inference.
   - Provides curated dashboards (Overview, Gear & Optics, Travel & Map, Culling & Tags), a Tableau-style Chart Explorer, a saveable Custom Dashboard, and a live Cleanup & Alias Manager.
   - `WorldMapView.tsx` draws local country maps and GPS clusters. Only Clusters requests external OpenFreeMap street detail. Keep the camera alive on network changes and mode switches. Use ECharts for renderer failures. Share colour and tooltip decisions through `buildCountryMapData`. See [map checks](docs/analytics-semantics.md#map-checks-before-changing-the-renderer-or-atlas) for the date-line, legend and export cases.

## Lightroom Classic `.lrcat` Schema Invariants

See the [catalog guide](docs/lightroom-catalog.md) for the table map and worked example.

- Always open `.lrcat` read-only (`FileSliceVfs` rejects `-wal`/`-shm`/`-journal` so SQLite operates in standalone read-only mode).
- Resolve the current `Adobe_imageDevelopSettings` row for each `Adobe_images` item using `d.id_local = i.developSettingsIDCache`. Also join `AgHarvestedDNGMetadata` (HDR/Pano merge flags) and `AgDevelopAdditionalMetadata` (`hasEnhance`).
- Read current `Adobe_imageDevelopSettings.text` only through the size-checked still projection. Derive saved tool bits from it in the ingestion worker and release the text before queueing the normalized row. Join the `Adobe_AdditionalMetadata` row ID by image and use `xmpReader.ts` for bounded incremental BLOB reads. SQL `substr` can fetch the entire packet. Exercise the 64-bit row ID and prefix limit tests on SQLite upgrades.
- Use `LEFT JOIN` for `AgLibraryFile`, `AgHarvestedExifMetadata` and `AgHarvestedIptcMetadata` so videos, scans and manual lenses are preserved. Resolve camera and lens references through the separate lookup maps in `lrcatSql.ts`.
- Decode Lightroom APEX `aperture` (`2^(Av/2)`) and `shutterSpeed` (`2^(-Tv)` seconds, supporting negative `Tv` for long exposures > 1s).

## Camera Sensor Database & Extensibility
- `npm run update:camera-db` (`scripts/update-camera-db.mjs`) fetches and merges three upstream open-source databases in strict priority order into `public/camera-sensors.json` (copied to `dist/camera-sensors.json` on build or when `dist/` exists):
  1. **Lensfun** (`lensfun/lensfun`, `data/db/*.xml`, CC-BY-SA-3.0) — authoritative EXIF maker/model strings, explicit diagonal `<cropfactor>`, lens mounts, and variants.
  2. **LeaveStyleCode CameraDatabase** (`leavestylecode/CameraDatabase`, `data/camera_data.json`, MIT) — explicit crop factors plus broad body specs (sensor dimensions, sensor type, release year, resolution, weight, aliases).
  3. **AliceVision SensorDB** (`alicevision/sensordb`, `cameraSensors.db`, MPL-2.0) — large EXIF-keyed sensor width catalog covering drones, compacts, and legacy bodies.
- `camera-sensors.json` (`version: 2`) uses interned string tables (`brands`, `mounts`, `types`, `records`, `cameras`) to store crop factors, canonical brand/model display names, lens mounts, and camera types compactly while keeping `scripts/update-camera-db.mjs` extensible for additional specs (e.g., release year, weight, sensor type/dimensions).
- `npm run update:iphone-db` (`scripts/update-iphone-aliases.mjs`) fetches Apple hardware-identifier mappings from `kyle-seongwoo-jun/apple-device-identifiers` (MIT) into `src/lib/iphoneModelAliases.ts`, which is spread into `createDefaultCleanupRules().camera.aliases`.
- **Runtime Invariant:** User camera/brand regexes and aliases always take precedence over `camera_metadata` DB values. `focal_length_35mm` prefers any native DB value (`focalLengthIn35mmFilm` / `focalLength35mm` if present in `AgHarvestedExifMetadata`) and otherwise computes `ROUND(focal_length * sensor_crop_factor, 1)` dynamically inside DuckDB `photos_clean` (alongside `aperture_35mm` and `sensor_format`), keeping `.lrstat` snapshots compatible (`schemaVersion = 2`) without re-ingesting `.lrcat`.

## Chart Rendering & Median Reference Lines
- `src/lib/echartsCore.ts` registers `MarkLineComponent`, and `buildSeriesOption` pairs vertical median `markLine`s on `line` / `area` charts with a hidden secondary `'value'` `xAxis` (`min: -0.5, max: N - 0.5`) because ECharts `OrdinalScale.parse` rounds category indices.
- Keep the control, links, query and chart aligned via `medianOption` and `medianAxis` in `src/lib/medianRules.ts`. Only line and area charts offer references. See [median populations](docs/analytics-semantics.md#median-populations).
- Vertical photo medians default on for Photo Count, % of Total and Cumulative Count with ordered dimensions (`ORDERED_AREA_MEDIAN_DIMS`, treating `Unrated` as `0 ★`). Suppress them on nominal or metric-sorted axes.
- Vertical activity medians default on for chronological Year and Year-Month axes. Use the recorded hourly action or export counts in the chart query. Keep each tool distinct within a photo and hour. Exclude zero-filled periods and duplicate memberships in Other. See [median edit and export dates](docs/analytics-semantics.md#median-edit-and-export-dates).
- Horizontal medians are opt-in for measurements. Compute `y_median` in the chart query from each contributing photo's original reading, including actual or equivalent units. Both exact axes count each photo once per displayed series after grouping labels into Other.
- Exact unbucketed medians come from DuckDB (`buildAreaExactMedianQuery`) using local `capture_seconds` for `hour`, raw EXIF numeric columns (the 6 bucketed EXIF dimensions) and `DATEDIFF('day', DATE '1970-01-01', capture_date)` for `year` / `year_month` (`YYYY-MM-DD`). Cleanup validates `capture_date` once with `TRY_CAST`. Reuse it for month labels, distinct days and medians so impossible dates stay NULL.
- Single and multi-series charts use silent `__lrstat_median__:<name>` helpers. Show up to ten vertical markers or a single horizontal reference. Keep a median label visible when only one plotted series is visible, including after a legend change. With multiple series, label the one being inspected. Keep the series name in screen-reader announcements and out of the visible box. On exit retain the horizontal line for PNG export. Test hover, keyboard, touch, hidden series and resize when changing `buildActiveMedianPatch` or `EChart.tsx`.

## Modern Web Guidance Standards
- Use native `<dialog closedby="any">` with `showModal()` and a pointer-bounds fallback for browsers lacking `closedBy`, plus `overscroll-behavior: contain` on `dialog:modal` and `dialog::backdrop`.
- Use semantic HTML landmarks (`<header>`, `<nav>`, `<main>`, `<search>`), `min-block-size: 100dvh`, `scrollbar-gutter: stable`, CSS Grid `minmax()`, and container queries for responsive chart cards.
- **Browser Support Policy:** Baseline Widely Available defaults with lightweight progressive enhancement fallbacks (no heavy polyfills; avoid requiring `SharedArrayBuffer` / strict COOP+COEP headers).

## Development Workflow
- Follow the [CI guide](docs/ci.md) to reproduce PR checks. Run `npm run check:privacy -- --staged` before committing. Keep admin commands out of workflows.
- The [maintenance guide](docs/maintenance.md) maps session operations, metric definitions and the two stages of the Lightroom schema to their owning modules and regression tests.
- [Analytics definitions and verification](docs/analytics-semantics.md) records the reasoning behind population, chart, photographic metadata and map decisions.
- Before changing import or restore, check [snapshot publication](docs/snapshot-storage.md), the [SQLite fixture](docs/ingestion-test.md) and [local Parquet modules](docs/offline-parquet.md). Keep new rule and lens edits on the [shared cleanup path](docs/cleanup-safety.md) so failed saves preserve the current catalog.
- Delegate bounded, non-complex implementation or data-gathering tasks to `flash` subagents (`ui-builder` / `research`) for token efficiency.

## Git Commit Rules
- Commit each logical feature independently; avoid monolithic commits.
- Prefix every commit title with `feat:`, `fix:`, or `cleanup:` followed by a concise summary.
- Include a descriptive multi-line commit body explaining what changed and why.
- Keep **every line** (title and body) **at most 80 characters wide**.
- While commits are local-only (not yet pushed upstream), drop an unwanted tip commit (e.g., via `git reset`) rather than creating a separate revert commit.
- While commits are not yet pushed upstream, fold tweaks or bug fixes into the commit that introduced the feature/bug (e.g., via `git commit --amend` or `git rebase -i` / fixup) rather than adding a separate follow-up commit where possible.
