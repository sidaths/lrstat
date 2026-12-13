# LRStat — Agent & Developer Guide

## Directory Layout
- `../Data/` — Read-only local reference assets (`ss.lrcat`, `proc_lr_db.py`) kept outside this git repository. **Do not modify or commit `Data/`.**
- `source/` (this git repository, `main` branch) — Contains `AGENTS.md`, the LRStat web application, tests, and the Firebase Hosting configuration.

## Architecture Overview
LRStat runs 100% client-side in the browser (deployed as a static app on Firebase Hosting):
1. **Client-Side Catalog Ingestion (`src/workers/`)**
   - Uses `wa-sqlite` with a custom read-only `FileSliceVfs` (`File.slice()` + `FileReaderSync` + 64 KB aligned LRU block cache) inside a Web Worker.
   - Reads only the needed metadata B-tree pages (~130–180 MB) from multi-GB `.lrcat` catalogs (tested on 11.4 GB / 184,705 rows) using 64-bit offsets without loading the file into RAM.
   - Decodes Lightroom APEX values, validates dates, computes buckets, optionally fills missing countries offline via Natural Earth polygon lookup, and streams columnar Arrow IPC back to the main thread.
2. **In-Browser Analytics & Compact Snapshots (`src/lib/duckdbEngine.ts`)**
   - `@duckdb/duckdb-wasm` ingests the Arrow IPC stream, exports a ZSTD-compressed `.parquet` snapshot (~5–15 MB) that can be cached in OPFS/IndexedDB or downloaded locally.
   - Semantic cleanup rules (camera/lens/country regexes and aliases from `proc_lr_db.py`) are applied dynamically in a DuckDB `photos_clean` view so rules can be edited live without re-ingesting `.lrcat`.
3. **Visualization & Explorer (`src/components/`)**
   - Built with React, TypeScript, and Apache ECharts (with `world-atlas` + `topojson-client` for geo maps).
   - Provides curated dashboards (Overview, Gear & Optics, Travel & Map, Culling & Tags), a Tableau-style Chart Explorer, a saveable Custom Dashboard, and a live Cleanup & Alias Manager.
   - Uses lazy-loaded MapLibre GL JS with external OpenFreeMap vector tiles (`OpenFreeMapGpsView.tsx`) for the GPS Density Points map, automatically falling back to the bundled ECharts + `world-atlas` vector map when offline or when WebGL is unavailable. Tiles are fetched directly from OpenFreeMap by the user's browser with no LRStat server interaction, keeping catalog processing 100% client-side.

## Lightroom Classic `.lrcat` Schema Invariants
- Always open `.lrcat` read-only (`FileSliceVfs` rejects `-wal`/`-shm`/`-journal` so SQLite operates in standalone read-only mode).
- Join `Adobe_imageDevelopSettings` 1:1 with `Adobe_images` using `d.id_local = i.developSettingsIDCache` (`developSettingsIDCache` holds the `Adobe_imageDevelopSettings.id_local` key, not `digest`). Also join `AgHarvestedDNGMetadata` (HDR/Pano merge flags) and `AgDevelopAdditionalMetadata` (`hasEnhance`).
- **Never select `Adobe_imageDevelopSettings.text`** or `Adobe_AdditionalMetadata.xmp` during bulk ingestion; they live in hundreds of megabytes of overflow pages.
- Use `LEFT JOIN` for `AgLibraryFile`, `AgHarvestedExifMetadata`, `AgInternedExifCameraModel`, `AgInternedExifLens`, and `AgHarvestedIptcMetadata` so videos, scans, and manual lenses are preserved.
- Decode Lightroom APEX `aperture` (`2^(Av/2)`) and `shutterSpeed` (`2^(-Tv)` seconds, supporting negative `Tv` for long exposures > 1s).

## Modern Web Guidance Standards
- Use native `<dialog closedby="any">` with `showModal()` and a pointer-bounds fallback for browsers lacking `closedBy`, plus `overscroll-behavior: contain` on `dialog:modal` and `dialog::backdrop`.
- Use semantic HTML landmarks (`<header>`, `<nav>`, `<main>`, `<search>`), `min-block-size: 100dvh`, `scrollbar-gutter: stable`, CSS Grid `minmax()`, and container queries for responsive chart cards.
- **Browser Support Policy:** Baseline Widely Available defaults with lightweight progressive enhancement fallbacks (no heavy polyfills; avoid requiring `SharedArrayBuffer` / strict COOP+COEP headers).

## Development Workflow
- Delegate bounded, non-complex implementation or data-gathering tasks to `flash` subagents (`ui-builder` / `research`) for token efficiency.

## Git Commit Rules (in `source/`)
- Commit each logical feature independently; avoid monolithic commits.
- Prefix every commit title with `feat:`, `fix:`, or `cleanup:` followed by a concise summary.
- Include a descriptive multi-line commit body explaining what changed and why.
- Keep **every line** (title and body) **at most 80 characters wide**.
- While commits are local-only (not yet pushed upstream), drop an unwanted tip commit (e.g., via `git reset`) rather than creating a separate revert commit.
- While commits are not yet pushed upstream, fold tweaks or bug fixes into the commit that introduced the feature/bug (e.g., via `git commit --amend` or `git rebase -i` / fixup) rather than adding a separate follow-up commit where possible.
