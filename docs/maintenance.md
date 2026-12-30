# Where to make changes in LRStat

## Opening or changing a catalog

Start with [useCatalogSession](../src/lib/useCatalogSession.ts). The
session owns the current catalog, workspace, pending operation and data
revision. A view can request a change or query the live database. Keep the
choice of when to publish a change in the session.

| Request | What must succeed first | Effect on navigation |
| --- | --- | --- |
| Open a Lightroom file or snapshot | Prepare a separate worker and save its snapshot | Preserve a bookmark on first import. Reset filters on replacement. |
| Restore the cache | Open the selected generation and apply its lens profile and the workspace's lens specifications | Restore the requested view and check the local history fingerprint. |
| Open the sample | Load the bundled bytes without writing the cache | Bind the sample view. Exiting reloads the ordinary boot path. |
| Clear a real catalog | Remove the active cache entry | Release the worker and clear the view. |
| Edit cleanup, change a lens assignment or specification, or import a workspace | Validate the settings and complete the [cleanup transaction](cleanup-safety.md) | Re-evaluate gear membership using the committed rules. |

[Source readers](../src/lib/catalogSources.ts) populate a candidate. Match the [lens profile](../src/lib/lensProfiles.ts) using the catalog ID from the reader or embedded snapshot. A Lightroom import gets its exact fingerprint after creating the Parquet bytes. An existing snapshot already has one before loading. Both support an exact match for an unlinked profile. See [snapshot storage](snapshot-storage.md) for the worker handoff and the cost of staging.

Advance the revision after success. A failed edit must leave the existing
results usable. Filters, charts and the cleanup audit use the revision to
discard old results, including results for the same file under old rules.
Navigation owns the URL and history. The session supplies the fingerprint
locally and never adds it to a shared link. Explorer checks an in-place
edit against its own saved card. The tab remembers the latest durable
receipt for up to 32 edit sessions so older history entries can recover
the correct baseline on reload. Visiting an entry also records its
reconciled baseline in browser history. Other tabs still conflict when
they change the expected card.

When adding an analytics query, use `runRows`. It waits for the current
cleanup to commit or roll back. Only queries building the transaction itself
can use `executeRows` directly. The [performance notes](performance.md)
explain which results are safe to reuse.

## Adding a metric

1. Extend `MetricKey` and the [metric definitions](../src/lib/metrics.ts).
   Specify the aggregate, its inputs, kind, unit, labels and precision.
   Add it to an editor group in `explorerOptions.ts`. These groups also
   determine which values a URL can select.
2. Choose the population in [the query](../src/lib/sqlQueryBuilder.ts).
   A share of one year's photos, a share of the whole selection and a
   pick rate have different denominators. An aggregate used to rank a
   category must use all its eligible rows, even if only some series are
   shown. Keep [the analytics definitions](analytics-semantics.md) in sync.
3. Check the chart combinations in `explorerRules.ts`, sort order, gaps and
   [median eligibility](../src/lib/medianRules.ts). Each measurement
   metric declares one source column for its horizontal reference. Check
   its unit and displayed precision on both axes. A missing reading stays blank in a numeric CSV cell
   and appears as a dash in a table. Preserve the precision of the source
   aggregate when a dashboard rounds differently.
4. Explorer and custom dashboards share [the chart query](../src/components/useExplorerData.ts).
   Include new data inputs in `useQueryConfig` and its dependencies.
   Keep display choices such as series order out of the query so that
   switching views can reuse the rows. The chart, table and CSV read
   the same displayed values, including percentages derived from counts.
5. Add an independent result to `explorerBreakdown.test.ts`. It uses three
   known Canon photos from a year containing five photos. Exercise extra
   populations, missing values or non-additive behavior separately.

## Dashboard workspace

Workspace v5 keeps ordered `dashboards` and separate `dashboardNavigation`
in the same local settings record. Board and card IDs survive renames and
moves. Copies get new IDs. New workspaces have no custom dashboards.
The fixed **Dashboards** action opens the manager and has no workspace or
route ID. The [workspace store](../src/lib/workspaceStore.ts) migrates
nonempty legacy chart lists to `custom`. A missing or empty legacy list
creates no board. The first durable save writes the new format.
Cleanup rule compatibility starts at version 4. The workspace version is
independent of the Parquet snapshot schema.

For partial imports, omitted sections keep their current values. An older
chart list only changes the original Custom Board. If that board was
deleted, a nonempty import recreates it under a unique name. An empty
list clears an existing legacy board's charts. An import is rejected
if a legacy card already belongs to another board.

[Workspace publication](../src/lib/workspacePublication.ts) rereads the
latest saved record under the lock. Board actions apply to current IDs,
guard captured edit targets, and save card transfers in one write. Other
tabs pick up changes to dashboards and navigation. Local and Drive exports
read the latest locked workspace. Recovery keeps the original bytes until
an explicit save and exports the staged edits while the temporary catalog
is open. Run the workspace cases in `scripts/test-catalog.mjs` and
`scripts/test-drive.mjs` with Chrome to exercise those paths.

## Dashboard views and maps

Define related dashboard analyses together and pack them with
[`dashboardViews`](../src/lib/chartViews.ts). Match their order to the
stable keys in [urlState](../src/lib/urlState.ts). Test both the original
default and a selected alternate in [Chrome](../scripts/test-dashboard-views.mjs).
The dashboard, editor and saved card should agree on the population.

Keep camera changes inside [the shared map card](../src/components/WorldPhotoCoverageCard.tsx).
Explorer and Board use [the same preview logic](../src/components/useExplorerPreview.ts).
GPS clusters query a padded grid and an exact viewport count. They skip
the ordinary country query. Exercise both renderers with `npm run test:viewport`
after changing the map, fullscreen layout or area filters.

For scatter plots the grouping dimension stays in `xDim`. The numeric
axes are `metric` and `yMetric`. Keep the selected plot or table out of
the SQL inputs so the two displays share identical rows. Check
[both axes and missing readings](../src/lib/__tests__/scatter.test.ts)
when changing ranking, population counts or CSV columns.

## Adding a Lightroom field

Use the [catalog table map](lightroom-catalog.md#table-map) to identify
the source key and check how many rows can match each item.

The database returns a positional row. The snapshot contains normalized
fields, some computed from several columns and others from lookup tables.
Keep the two representations explicit.

1. Define the source expression in [lrcatProjection.ts](../src/workers/lrcatProjection.ts).
   Detect optional columns in the worker and retain a NULL slot when
   unavailable. Use the named offset in `normalizeCatalogRow`. Extend the
   [independent SQLite fixture](ingestion-test.md) and projection test for
   both present and absent metadata.
2. If the value belongs in a snapshot, add its logical type and position
   in [photoSchema.ts](../src/workers/photoSchema.ts). The worker and
   sample generator share the [Arrow encoder](../src/workers/photoArrow.ts).
   Update normalization, generated data and any cleanup or query logic.
   Keep photo IDs exact through the conversion to signed 64-bit Arrow.
3. `photoArrow.test.ts` checks complete rows and compares the physical
   types and order with the bundled sample, including the signed 64-bit
   image and source file IDs. Keep the reference independent of the code
   that produces it.
4. Run `npm run generate:sample` only when updating the two checked-in
   sample assets is intentional. It writes ZSTD Parquet locally using
   `parquet-wasm`. The browser still uses DuckDB. Regeneration changes
   snapshot bytes and can change the fingerprint even for equivalent rows.
5. The export reads `photos_raw`. If a field is needed by a chart, filter
   or audit, also check the explicit projection in `buildCleanupViewSql`.
   Keep fields used only for snapshot export out of `photos_clean`.

## Checking a change

Run `npm run check:exports`, `npm test` and `npm run build`. The export
check uses TypeScript references across source, tests and scripts. Local
uses and re-exports count. Check inline HTML and computed names manually
before deleting anything. For changes affecting multiple layers follow
the [browser and benchmark commands](../README.md) as well.
