# Replacing the cached catalog

The browser can store an import in its private file system (OPFS) or in
IndexedDB. Previously, reopening preferred whatever OPFS files existed.
A failed second write could pair the next catalog's Parquet bytes with the
previous catalog's metadata. Even a complete IndexedDB fallback could be
hidden by the previous OPFS files.

## One record identifies the active snapshot

1. Stage the unmodified Parquet bytes under a new UUID in OPFS. Close the
   file and check its length. Keep the previous file available throughout.
   If staging fails, prepare an inline copy for IndexedDB instead.
2. Write the metadata and either the UUID or the inline bytes together
   in the IndexedDB `snapshots` store under `active`. Read the previous
   entry in the same transaction. Wait for transaction completion before
   reporting success or removing the superseded file.
3. If publication aborts, discard the staged file and keep the previous
   entry. On reload, consult only `active`. If the selected payload is
   unavailable, return a cache miss. This prevents a stale copy from
   resurfacing when storage access changes.

This requires IndexedDB even when the bytes live in OPFS. An unavailable
IndexedDB write rejects the import. Staging may temporarily require room
for both catalogs. The cache layout is internal. Users of the previous
two-file layout must reopen their source catalog or saved `.lrstat` once.

The exact snapshot fingerprint identifies a history entry and can recover a legacy lens profile. A separate optional [catalog identifier](ingestion-test.md) in the Parquet metadata connects cleanup decisions across scans. Use only the identifier embedded in the payload when restoring the cache.

Older snapshots with lifetime Develop durations can still group those durations by capture year. Reimport the Lightroom catalog to record the optional `develop_history_edit_years` column for the Edit year view.

Clear removes the active record before deleting files. Failed file removal
can leave unused bytes, with no route to load them. When Web Locks are
available, clear also collects abandoned LRStat generations while holding
the same lock as saves. Without that lock, another tab could be preparing
one of the files, so clear skips the sweep.

## The open tab

Loading into the live DuckDB tables before the cache commit could leave
new rows behind an old filename, download and lens profile. Import into a
separate worker, including cleanup, the snapshot fingerprint and matching
lens decisions. Keep the previous worker available to readers until the
cache commit succeeds. On failure discard the candidate. On success switch
the session and catalog details together and release the old worker.

Replacement temporarily requires memory for two catalogs. Initial loads
use only one worker. Opening the sample never saves it to the cache.
A successful import changes what opens on reload. Other open tabs keep
their own worker and show the new cache source when notified. Dashboards,
saved filters and cleanup rules use the browser workspace, including
while viewing the sample. Restore derives counts from the actual rows. A failed or unsupported
restore must never clear a newer import made by a different tab.

## Drive ownership

A [Drive download](cloud-storage.md) belongs to the connection that
requested it. Check that connection again after preparing the candidate
and before publishing the active record. If another tab changes accounts,
abort an outstanding publication transaction and discard any unpublished
staged file. A snapshot that has already been committed is a local catalog
and remains available after sign-out.

A file waiting for **Open temporarily** is still pending. Drop the file
when its connection changes. Opening it for the same account uses the
usual cleanup recovery path and preserves the original workspace until
the user chooses to save.

## Verification

Run `npm test -- src/lib/__tests__/snapshotStore.test.ts` for fault injection
and progress reporting. Run `node --test scripts/test-storage.mjs` with
Chrome installed for real OPFS and IndexedDB transactions, including a
page reload after each failure. These checks use synthetic bytes.
Run `npm run test:catalog` to compare live queries, downloads and the
reopened catalog before and after a deliberately failed replacement.
