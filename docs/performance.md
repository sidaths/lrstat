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
the population and active predicates. A camera selection leaves two of ten
queries unchanged because the camera menu omits its own selection and the
year list depends only on the base population. Changing the copy exclusion
invalidates all ten. Rejected queries must be retried. A late rejection must
never evict a newer result.

On each data revision the UI can start a refresh immediately. When several
changes arrive during a refresh on the same revision, only the last pending
selection starts another batch. Do not delay an ordinary click with a timer.

Clear cached entries when retiring the catalogue or starting a cleanup
transaction. Browser history can trigger reads while the controls are
disabled. The worker connection sees its own uncommitted tables. Wait for
commit or rollback before running dashboard or filter queries on it, and
let only the transaction's own queries bypass that wait. See
[cleanup safety](cleanup-safety.md), `test:catalog` and `test:navigation`.
