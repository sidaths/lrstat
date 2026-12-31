# Import and query performance

These measurements compare the first v0.6 changes with `stage/v0.5`.
They cover local data processing. They do not measure Firebase delivery.
Keep private catalogues and per-photo data outside the repository.

## Lightroom import

The SQLite worker used to hold all variable-width values in Arrow builders
until the last photo. It now flushes every 4,096 rows to one IPC stream.
A batch also shares the UTF-8 encoding of repeated names and bucket labels.
The map of encoded strings expires at each flush. Arrow Binary and Utf8 use
the same offsets and bytes, so the encoder can label the buffers as Utf8
without decoding them again. Nested lists still use Arrow's list builder.

Chrome imported a generated 75,009-entry SQLite catalogue three times per
variant, each in a fresh profile. The table gives medians for the import worker and
the highest sampled renderer RSS during import. Each row adds one change.

| Encoder | SQLite through Arrow | Peak renderer RSS |
| --- | ---: | ---: |
| Single batch | 2,807 ms | 1,884 MiB |
| 4,096 rows per batch | 2,455 ms | 1,618 MiB |
| Also reuse UTF-8 bytes | 1,584 ms | 1,282 MiB |

Batching landed in `9411d8b` and text reuse in `657faed`. In a separate
comparison of v0.5 and the complete change set, file selection through
Overview and the filter menus took 3,827 → 2,778 ms. Peak renderer RSS
was 1,894 → 1,261 MiB. The generated fixture has repeated names and
keywords. The saving on a real Lightroom file will depend on its contents.

With UTF-8 reuse, a separate trial of 2,048 versus 4,096 rows had similar
scan times and memory use. Keep 4,096 to halve the number of record batches.
The IPC bytes still accumulate until transfer. The peak includes the renderer,
SQLite, DuckDB and other allocations. It is a sampled process measurement.

Verify empty, exact and partial batches, UTF-8 spellings, nulls, lists and
large IDs in `photoArrow.test.ts`. Read the Parquet download independently.
Check distinct IDs and compare hashes of the complete rows in ID order.
Import time and other metadata vary between runs. A byte comparison of two
fresh exports cannot distinguish a timestamp change from lost data.

Opening an existing `.lrstat` skips this encoder entirely. Its original
bytes remain the basis for downloads and lens profiles.

## Browser results

The following medians compare `50b5679` with `fd423c9`, three fresh profiles
per build on the same Apple Silicon Mac with Chrome 158.0.8127.108. Reverse
the order of the builds on alternate trials. Use local production builds,
block external requests and use the same viewport and default filters.
Playwright routing disables the HTTP cache. Reload keeps local storage.

| Operation | 184,705 entries | 75,626 entries |
| --- | ---: | ---: |
| Open a snapshot | 1,595 → 1,468 ms | 1,125 → 1,052 ms |
| Restore on reload | 1,501 → 1,370 ms | 1,013 → 951 ms |
| Switch to Culling | 631 → 356 ms | 520 → 351 ms |

Open starts on file selection and restore starts at navigation. Stop after
both Overview and the filter menus finish querying. Culling runs immediately
after restore and includes lazy loading and queueing until its last query.
These intervals exclude final paint. With three runs, small differences
can reflect local noise. The default counts stayed at 182,803 and 74,096
photos across 238 and 173 months. The Culling cards matched on both builds.

## Snapshot cleanup and queries

Use `npm run bench:analytics -- /path/to/catalog.lrstat` on each revision.
The [benchmark guide](analytics-semantics.md#local-performance-baseline)
explains the populations and the warm-up. For an older checkout, time the
same calls in its analytics harness. The old Culling page requested both
`querySummaryKpis` and `queryDevelopStats` together.

- **Calendar queries** use the validated local `capture_date` once it exists.
  Counting shooting days, formatting months and placing medians no longer
  reconstruct the date from several numeric columns.
- **Cleanup** keeps the complete export in `photos_raw`. The explicit
  `photos_clean` projection omits snapshot-only fields and computes eight
  chart labels only when requested. On a 184,705-entry snapshot the DuckDB
  in-memory table allocation fell from 383 to 331 MiB. The same comparison
  on 75,626 entries went from 176 to 153 MiB. This measures DuckDB table
  storage separately from browser process memory.
- **Keyword and collection charts** expand each list in a separate SELECT.
  A correlated join costs extra work for every membership. Expanding both
  lists in one SELECT would pair values by position and lose valid pairs.
  Reusing one dimension on both axes needs a single expansion.
- **Culling** reads just the counts used by its cards. Keep the virtual
  copy numerator and denominator shared with Develop. Pick flags and star
  ratings remain independent.

The following measurements use the same two inputs as the browser checks.
These are medians of five warm calls in Node 26.12.0 with DuckDB-WASM.
The first column names the main change behind each improvement. Times
compare the whole stack with v0.5. Several operations share work.

| Change and measurement | 184,705 entries | 75,626 entries |
| --- | ---: | ---: |
| `381c51a` Overview cards | 41.32 → 14.65 ms | 17.78 → 6.87 ms |
| `381c51a` Monthly by camera | 72.02 → 28.26 ms | 31.40 → 13.14 ms |
| `69e8297` Reapply cleanup | 416.61 → 337.55 ms | 196.83 → 165.39 ms |
| `e08662b` Keyword and collection charts combined | 203.16 → 7.26 ms | 128.60 → 7.41 ms |
| `b674e96` Culling cards | 50.88 → 2.74 ms | 22.38 → 1.37 ms |
| `20d5692` Alternate one camera brand and all brands | 79.53 → 73.59 ms | 39.02 → 34.38 ms |

For example, on the larger input the Culling cards already took 24.02 ms
after the date and cleanup changes. The dedicated summary removed most of
that remaining cost. The larger saving came from the two tag charts.
In isolation they went from 206.31 to 8.71 ms either side of `e08662b`.
The median of five runs can vary by a few milliseconds between builds.

## When filter results are reusable

The engine holds one result per menu query. Match the full SQL including
the population and active predicates. The analytics fixture runs 11 facet
queries on the first selection. Adding a camera brand reuses the camera
and year reads and runs nine queries. Repeating that selection runs none.
Including virtual copies runs ten: the Media facet keeps the same rows so
its draft can recalculate copy counts locally. Rejected queries must be
retried. A late rejection must never evict a newer result.

City options use the same SQL cache and load when Locations opens. Reopening Locations or changing only the city selection can reuse that query.

On each data revision the UI can start a refresh immediately. When several
changes arrive during a refresh on the same revision, only the last pending
selection starts another batch. Do not delay an ordinary click with a timer.

Clear cached entries when retiring the catalogue or starting a cleanup
transaction. Browser history can trigger reads while the controls are
disabled. The worker connection sees its own uncommitted tables. Wait for
commit or rollback before running dashboard or filter queries on it, and
let only the transaction's own queries bypass that wait. See
[cleanup safety](cleanup-safety.md), `test:catalog` and `test:navigation`.

## Concurrent chart reads

Cards requesting exactly the same chart SQL share the pending data or median read within the current catalog revision. Each caller builds its own rows and chart options. A settled request leaves the pending map, including after a failure. Starting cleanup or retiring the catalog clears the map, and reads requested during cleanup wait for its outcome.

The bundled sample's monthly line chart by camera runs both a data and an exact median query. Requesting six copies together reduced actual DuckDB reads from 12 to 2. In a local probe, use the Node analytics adapter to open `public/sample.lrstat` and take the `monthly` configuration and default filters from `src/benchmarks/analytics.ts`. Run six `engine.queryExplorer(monthly, filters)` calls together with `Promise.all`. Five warm runs on Node 26.12.0 took 34.9 ms and 6.1 ms respectively at the median, with one untimed warm-up. To count actual reads, enable and reset the performance monitor and repeat the batch separately from the timings.

## Clean table projection

The photo table materializes lens categories used by charts and filters. Lens model provenance and optical measurements are available through keyed lens review data. Camera crop-factor provenance remains in the camera metadata and in the equivalent focal length source.

To compare the projection, open `public/sample.lrstat` with the Node analytics adapter. Use the 3,600 catalog rows as shipped and repeat them 25 times with distinct IDs for the 90,000-row case. Apply the same rules in alternating original and narrow runs, removing only the eight duplicated output fields from the narrow materialization. The hash of all remaining columns agreed in both cases.

| Catalog rows | Cleanup time, original → narrow | DuckDB memory, original → narrow |
| --- | ---: | ---: |
| 3,600 | 28.7 → 26.9 ms | 57.1 → 54.9 MiB |
| 90,000 | 236.5 → 224.9 ms | 237.8 → 224.4 MiB |

These Node 26.12.0 medians use one warm-up and seven measured runs per projection. Cleanup time includes the whole rules application. Memory is the sum of `duckdb_memory().memory_usage_bytes` after the transaction.

## Built-in dashboard refreshes

Each card waits for the result for its current selection. Travel reads all
ranked countries once for the choropleth, Top Country and the first 18
bars. Clusters still needs the ranking and reads its own viewport. The
shooting-days ranking and paged table have separate queries. Gear counts
lens brand coverage in its existing summary. Develop checks the committed
snapshot schema before opening the recorded history query. These changes
each remove one read on the eligible dashboard refresh.

Overview's source size coverage loads as its card approaches the viewport.
Once requested, the read runs to completion and scrolling the card out
of view does not start another query for the same selection.

## Workspace preference updates

When stored dashboards change, the preference refresh indexes the previous boards and the cards in each changed board by ID. A card keeps its configuration object through a rename or move so chart reads continue using the same inputs.

To isolate preference synchronisation, make independent copies of synthetic workspaces from the legacy dashboard fixture, rename one card in the first board, and call `syncPreferences` on the same pair. Time the method in batches, alternate the implementation order, discard two batches and take the median of nine. The Node 26.12.0 medians below exclude workspace parsing, persistence and rendering.

| Workspace | One card renamed, original → indexed |
| --- | ---: |
| 4 boards with 12 cards each | 0.038 → 0.038 ms |
| 20 boards with 40 cards each | 0.52 → 0.53 ms |
| 3 boards with 500 cards each | 1.39 → 1.23 ms |
| 1 board with 2,000 cards | 6.85 → 2.37 ms |

## Welcome page

The carousel shows fifteen [questions about the bundled sample](analytics-semantics.md#welcome-charts). At rest, only the current chart and its neighbours stay mounted. Selecting a distant question mounts the charts along the shorter route for the scroll. The same small local atlas loads when either map is active, adjacent or on that route. A later approach can retry a failed request.

The cluster preview uses 37 precomputed points. Interactive regrouping on zoom stays in Travel. Cycling through the previews needs no DuckDB, sample download or street tiles. The Overview and Develop previews use generated annual counts. On narrow screens, page through their legends inside the fixed chart height so the seven series stay accessible without moving the carousel controls. Run `npm run test:offline` to verify that boundary in a production build.

At world scale, both maps can share the 1:110 million atlas
(39 kB gzipped). The local 1:50 million and 1:10 million files would cost
236 kB and 979 kB respectively with the same gzip settings. Travel loads
the 1:10 million atlas for the detail needed at closer zoom levels.

The scroll-linked scale and fade draw attention to the centre card. The
separate track animation controls drift and the time left before advancing.
At 2× Chrome could keep the HTML heading soft even after the card reached
scale 1. ECharts already draws the plot and its labels on a canvas sized
for the display density. Leave the chart alone. On high-density displays
only the active header gets a compositor hint while scaling is enabled.

To check for a regression, pause with the track at a whole pixel and compare
the title and caption to the same text with scale forced to 1. The offline
test compares the strength of neighbouring pixel differences within the
same Chrome session. The original heading measured 46% of that reference
locally. The fixed heading matched it. Checking the computed CSS scale
alone missed the blur.

### Measurements of the earlier twelve slides

The second round compares production builds of `39e6a41` and `1d427bd`.
A fresh visit with no stored catalogue previously created twelve chart
instances. Two of them needed full world geometry even before a map was
visible. Autoplay then initialised MapLibre and its workers.

| Local Chrome measurement | Before | After |
| --- | ---: | ---: |
| Entry requests including the favicon | 10 | 7 |
| Entry assets before compression | 5.15 MB | 1.29 MB |
| Settled canvases | 12 | 3 |
| Retained page JS heap at entry | 110 MiB | 7 MiB |
| Navigation to first chart and enabled action | 194 ms | 120 ms |
| Navigation through opening the import dialog | 227 ms | 158 ms |
| Requests after all twelve slides and return | 16 | 8 |
| Cumulative assets at that point | 6.88 MB | 1.40 MB |
| Retained page JS heap at that point | 90 MiB | 10 MiB |

**What changed**

- `d748aeb` keeps the centred slide and both neighbours. Preserving the
  twelve snap targets keeps scrolling and keyboard navigation intact.
  The outgoing edge can stay mounted during an animation. A distant jump
  lands directly on the target. Zoom and legend selections on a preview
  reset once it leaves the window. `d8639e2` cancels obsolete animation
  offsets on resize. At this stage alone autoplay still fetched 6.88 MB.
  A synthetic horizontal wheel jump of 2,250 px could briefly outrun the
  mounted charts for one frame. Keyboard, marker and touch navigation
  settled on the correct slides.
- `8016a0e` builds chart options on mount and uses one 108 kB local atlas
  for the two welcome maps. They use the same projection as the detailed
  ECharts maps under a separate name, `showcase-world`. Both previews can
  zoom and show tooltips. If preloading fails, moving to the next map
  retries for both. Keep the sample country coverage test when regenerating
  the data. A visitor who opens Travel after autoplay will have downloaded
  both sets of shapes.
- `2197c7b` removes the unused piecewise colour scale. That saves 7,948
  bytes of JavaScript, or 2,283 bytes when gzipped. Maps and treemaps
  still appear during autoplay. Splitting the import without changing
  Vite's vendor grouping kept the same chart code and added a request.
- `fcd7591` defers about 192 kB of JavaScript across two initial requests.
  The [wrapper](offline-parquet.md#first-database-use) loads when the first
  operation needs DuckDB, including automatic restore. The browser still
  chooses one WASM engine and its matching Parquet extension.

**Where the work moved**

Opening the sample immediately took 690 → 693 ms from click to Overview's
boot marker. The deferred module took 8 ms locally. Treat the small total
difference as noise. The first non-empty vector tile reached Travel
542 → 756 ms after clicking the tab. The earlier build had already fetched
the detailed atlas. This measures delivery from the worker, before final
paint. The exported WebGL maps were byte-identical. An experimental preload
overlapped the atlas fetch with renderer setup but the worker still made
its own request. Keep a single owner for the download. Recheck on a real
phone and network before adding preloads.

**How to compare**

Use fresh Chrome profiles, normal motion, a 1440 × 960 viewport and local
production builds with immutable caching for hashed assets. The timings
above use five alternating runs for the dialog and three for sample and
Travel. Wait two animation frames after the active canvas and enabled
button appear, click Import, then wait two frames after the dialog opens.
This measures one scripted interaction. Vite and local Chrome timings do
not predict a specific Firebase transfer time.

For a separate autoplay pass, count completed local responses using the
uncompressed file sizes. Inspect at two seconds and again on returning to
the first slide. Measure JS heap after forced collection. It excludes
worker heaps, native allocations and GPU buffers. Check reduced motion,
rapid key presses, resize, map recovery and fallback PNG export with
`npm run test:offline`. Run `npm run test:viewport` for Travel in both
renderers.

### Autoplay and pause feedback

The welcome track drifts left over four seconds, then accelerates into a
340 ms slide change. Limit the drift to 2.5% of the track width or 32 px,
whichever is smaller. One browser animation drives the movement and the
countdown. Pausing it preserves both the visible position and time left.
Transfer the offset into the scroll position and cancel the transform in
the same frame to avoid moving twice when the faster scroll takes over.

The Paused badge appears during a temporary hold or an explicit pause. Its reserved space keeps the chart in place when the badge appears. Temporary holds from selecting a question or inspecting a preview expire after three minutes without interaction. Rotation still waits while the native question picker is open or the preview is offscreen. **Pause auto-advance** holds until **Resume auto-advance**. Reduced motion disables automatic movement and animated transitions between manually selected slides.

## Keyword and collection import

The worker reads each SQLite membership directly into its photo’s list, preserving SQLite order and repeated memberships. Unnamed links stay out of the lists. Arrow queues the original strings. At flush, a list column with at most 512 distinct labels in the current 4,096-photo batch reuses each label’s encoded bytes. A column above that threshold uses Arrow’s native UTF-8 builder for that batch.

| Synthetic Chrome import | Original lookup and Arrow | Streaming lookup with native Arrow | Streaming lookup with bounded reuse |
| --- | ---: | ---: | ---: |
| 100 repeated memberships per list, lookup heap | 94.3 MiB | 24.4 MiB | 25.0 MiB |
| 100 repeated memberships per list, whole worker heap | 140.1 MiB | 225.8 MiB | 115.4 MiB |
| 100 repeated memberships per list, elapsed | 2,081 ms | 2,046 ms | 924 ms |
| 2 repeated memberships per list, whole worker heap | — | 33.7 MiB | 28.6 MiB |
| 2 repeated memberships per list, elapsed | — | 219 ms | 199 ms |
| 10 unique memberships per list, lookup heap | 30.3 MiB | 28.9 MiB | 30.7 MiB |
| 10 unique memberships per list, whole worker heap | 53.7 MiB | 59.6 MiB | 60.1 MiB |
| 10 unique memberships per list, elapsed | 483 ms | 533 ms | 469 ms |

Extend `scripts/fixtures/ingestion.sql` with 8,000 independent stills. Give each still both a keyword and a collection list. For the repeated workloads, use the same 100 or two synthetic IDs and labels per list in every still. For the unique workload, assign ten distinct IDs and labels per list to each still. Reuse each resulting 8,008-row file across implementations. Chrome 159 opened each file six times per implementation with a fresh dedicated worker and offline GPS disabled. Sample the worker’s CDP `Runtime.getHeapUsage` every 10 ms and take the peak `usedSize` over the lookup or whole import. Time from the opening progress event to the completed IPC message. The table reports medians of five runs after discarding the first. WASM allocations, external buffers and browser process memory fall outside this V8 heap measurement.

All implementations produced identical Arrow IPC bytes within each workload. Streaming the SQLite links lowered lookup heap in the dense repeated workload. Bounded Arrow reuse lowered the full-worker peak and removed repeated encoding work during the scan. For unique labels, the earlier eager byte-array cache peaked at 69.8 MiB. The bounded implementation sampled close to the streaming-only run, and its 59.1–60.9 MiB range fell within the original’s 53.2–65.4 MiB range. These are sampled peaks and vary with garbage collection timing.

An isolated Node 26.12.0 probe encoded one 4,096-row batch and excluded the prebuilt rows from the heap delta. With ten unique labels in each list per row, the original, eager and bounded paths peaked at 49.2, 65.2 and 48.7 MiB respectively. With fifty unique labels they peaked at 101.0, 177.9 and 119.5 MiB. These are medians of five runs after a warm-up, sampled after appending and around Arrow’s child flush. The probe collected garbage before encoding. Its larger unique case still showed a higher sampled peak than the original, with a much smaller rise than the eager cache.

## Country inference during Lightroom import

Only `.lrcat` imports with offline lookup enabled need to infer missing
countries. Opening a snapshot skips this path. `1d427bd` divides large
rings into runs of 64 edges and records the latitude range on first use.
Include the preceding vertex so the edge at a join is never lost. Skip
a run only if every vertex lies above the query latitude or every vertex
lies at or below it. All candidate edges retain their order and original
crossing test. Coastal distances still use the complete geometry.

| Lookup replay | 184,705 entries | 75,626 entries |
| --- | ---: | ---: |
| Likely missing labels | 1,053 rows | 497 rows |
| Lookup time for those rows | 11.29 → 6.88 ms | 7.13 → 4.86 ms |
| All GPS rows with labels withheld | 165,432 rows | 30,817 rows |
| Lookup time in that stress case | 1,252 → 474 ms | 184 → 67 ms |

These are seven-run Node medians with a fresh lookup cache per pass.
Replay valid coordinates in snapshot order. Count a non-Lightroom source
or an unknown raw country as a likely missing label. Older snapshots
cannot reconstruct the original labels exactly. Exclude atlas setup,
snapshot decoding and verification from the timer. Hash both country and
source in row order. Both populations agreed before and after, as did
45,272 public-atlas probes across block joins, a grid and the date line.

GPS cluster queries run separately. Removing apparently redundant bounds
from SQL took the larger catalogue's world view from 14.68 to 11.59 ms
but slowed a full-height date-line strip from 3.75 to 5.79 ms and a
dense view from 21.66 to 24.17 ms. Keep the existing SQL. These are
medians of 21 warm calls including the exact count, without rendering.
