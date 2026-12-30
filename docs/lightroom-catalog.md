# Lightroom Classic catalog reference

A Lightroom Classic catalog records where photos and videos are stored, how they're organized and what edits have been made to them. Lightroom stores these records in a SQLite database with the extension `.lrcat`. The original media files live separately.

One file can appear in the library as several catalog items. For example, creating a virtual copy lets you keep both a color and a black-and-white version of a photo. The two items share the same source file, but each has its own Develop settings, edit history and collection memberships.

## Contents

- [Inspect a catalog](#inspect-a-catalog)
- [Table map](#table-map)
- [Items and files](#items-and-files)
- [Camera and location metadata](#camera-and-location-metadata)
- [Develop settings, history and snapshots](#develop-settings-history-and-snapshots)
- [Payloads and clocks](#payloads-and-clocks)
- [Keywords, collections and stacks](#keywords-collections-and-stacks)
- [Other table families](#other-table-families)
- [How LRStat reads the catalog](#how-lrstat-reads-the-catalog)
  - [Follow an original and its virtual copy](#follow-an-original-and-its-virtual-copy)
  - [Selecting and normalizing rows](#selecting-and-normalizing-rows)
  - [Current Develop settings](#current-develop-settings)
  - [History, editing time and exports](#history-editing-time-and-exports)
  - [XMP packets](#xmp-packets)
  - [Where to change the implementation](#where-to-change-the-implementation)

## Inspect a catalog

Alongside the catalog, `.lrcat-data` can hold data needed for AI edits. `Previews.lrdata` and `Smart Previews.lrdata` contain previews. A catalog query can identify a saved adjustment even when the files needed to render it are unavailable. See Adobe's [catalog FAQ](https://helpx.adobe.com/lightroom-classic/desktop/technical-support/workflow-issues/catalog-issues/catalog-faq-lightroom.html) and [catalog file guide](https://helpx.adobe.com/lightroom-classic/desktop/manage-catalogs-and-files/create-catalogs.html).

Work on a consistent copy and open it read-only, for example with `sqlite3 -readonly catalog.lrcat`. Close Lightroom before copying or use a SQLite-aware backup. A live database can depend on a [journal or write-ahead log](https://www.sqlite.org/tempfiles.html). Copying the main file alone can miss committed changes. Treat paths, location data, serial numbers, captions and faces as private.

**Scope.** This reference describes two related catalogs with `Adobe_DBVersion` 1504001. The larger one had 135 application tables, the subset 134. Only the larger one included `AgLibraryBackups`. Neither declared foreign keys. The relationships below come from schema definitions, indexes, triggers and matching records. Verify them on other versions.

```sql
SELECT type, name, tbl_name FROM sqlite_schema
WHERE name NOT GLOB 'sqlite_*' ORDER BY type, name;

-- If Adobe_variablesTable exists, read Lightroom's own version markers.
SELECT name, value FROM Adobe_variablesTable
WHERE name IN ('Adobe_DBVersion', 'Adobe_CrsVersion', 'CullingSchemaVersion');

PRAGMA table_info('Adobe_images');
PRAGMA index_list('Adobe_imageDevelopSettings');
```

Both databases reported SQLite `user_version` 0. Check for each required table and column, then inspect actual values with `typeof()`. Many columns lack a declared type. Even `developSettingsIDCache` held integer-valued SQLite `REAL` values. Preserve exact IDs and validate values before converting them.

## Table map

Each row in `Adobe_images` represents one catalog item. Follow `rootFile` to locate its source file, `developSettingsIDCache` to read its current edit, or `id_local` to find metadata, history and memberships.

Arrows point from a reference to its target. An `image` column usually points to `Adobe_images.id_local`. The child row's own `id_local` identifies that child within its table and catalog. Some links use text `id_global` values instead. Never assume matching local IDs establish identity across catalogs.

```text
Adobe_images i
  i.masterImage             → Adobe_images.id_local            original of a copy
  i.rootFile                → AgLibraryFile.id_local ← AgLibraryFileAssetMetadata.fileId
  i.developSettingsIDCache  → Adobe_imageDevelopSettings.id_local
  i.id_local                ← AgHarvestedExifMetadata.image    camera and exposure
                            ← AgHarvestedIptcMetadata.image    location and author
                            ← Adobe_AdditionalMetadata.image   XMP packet
                            ← AgLibraryImageAttributes.image   latest export and publish
                            ← Adobe_libraryImageDevelopHistoryStep.image
                            ← Adobe_libraryImageDevelopSnapshot.image
                            ← AgLibraryKeywordImage.image      keyword assignments
                            ← AgLibraryCollectionImage.image   collection memberships
                            ← AgLibraryImportImage.image       import batches
                            ← AgLibraryFace.image              face regions
```

**Check how many rows match.** An index on `image` need not be unique. Use left joins for optional metadata. Fetch repeating records separately, aggregate them by item first, or use `EXISTS` for a filter. Joining two keywords and three history steps directly gives six rows for one photo. A final `DISTINCT` cannot repair inflated sums.

This check compares two ways to find current settings. In both catalogs the cached key produced one row per item. Joining by `d.image` alone also returned extra settings records.

```sql
SELECT 'items' AS source, COUNT(*) AS rows_seen FROM Adobe_images
UNION ALL
SELECT 'cached settings', COUNT(*) FROM Adobe_images i
LEFT JOIN Adobe_imageDevelopSettings d ON d.id_local = i.developSettingsIDCache
UNION ALL
SELECT 'all settings', COUNT(*) FROM Adobe_images i
LEFT JOIN Adobe_imageDevelopSettings d ON d.image = i.id_local;
```

A left join preserves items even when nothing matches. This second check finds dangling pointers and settings belonging to another item. It returned no rows in either catalog.

```sql
SELECT i.id_local, i.developSettingsIDCache, d.image
FROM Adobe_images i
LEFT JOIN Adobe_imageDevelopSettings d ON d.id_local = i.developSettingsIDCache
WHERE i.developSettingsIDCache IS NOT NULL
  AND (d.id_local IS NULL OR d.image IS NOT i.id_local);
```

## Items and files

Use `i.id_local` for catalog entries, `i.masterImage IS NULL` to select originals, and `COUNT(DISTINCT i.rootFile)` to count referenced files. A non-null `masterImage` identifies a virtual copy, including copies of videos. Each item has its own `rating`, `pick`, `colorLabels` and edits. Unrated items can have a null rating. Picks are −1 for rejected, 0 for unflagged and 1 for picked. Labels can contain custom text.

```sql
SELECT i.id_local AS item_id, i.masterImage, i.rootFile AS file_id,
       i.fileFormat, i.captureTime, r.absolutePath, p.pathFromRoot,
       f.idx_filename, f.extension
FROM Adobe_images i
LEFT JOIN AgLibraryFile f ON f.id_local = i.rootFile
LEFT JOIN AgLibraryFolder p ON p.id_local = f.folder
LEFT JOIN AgLibraryRootFolder r ON r.id_local = p.rootFolder
ORDER BY i.id_local LIMIT 20;
```

Build the path from **`absolutePath` + `pathFromRoot` + `idx_filename`** using the source platform's path conventions. Here the directory paths included trailing separators, the root folder used an empty relative path and `AgLibraryFolder.parentId` was unpopulated. `AgLibraryRootFolder.relativePathFromCatalog` can provide another location clue. The catalog cannot establish whether a file is still there.

- `idx_filename` matched `baseName` plus a dot and `extension`. `originalFilename` can differ after a rename. `Adobe_images.fileFormat` may say `RAW` or `VIDEO` while the file extension identifies the container.
- `Adobe_images.fileWidth` and `fileHeight` are the dimensions before applying `orientation`. For display, swap axes for `BC`, `DA`, `AD` and `CB`. Check the current Develop row's `croppedWidth` and `croppedHeight` for the crop.
- `AgLibraryFileAssetMetadata.fileId` and `AgLibraryFileDigest.fileId` refer to the file. Coverage varies. `AgParsedImportHash.id_global` links to `AgLibraryFile.id_global` and exposes import-time `fileName`, `fileTime` and `fileSize`. File size can change after import.
- `AgVideoInfo.image` links duration, frame rate, audio and trim metadata to an item. Duration can be positive seconds, null or two hexadecimal integers separated by `/`. For example, `0000000000000019/0000000000000002` is 25 ÷ 2 = 12.5 seconds.

## Camera and location metadata

A harvested table holds selected metadata for an item. An interned table stores reusable values. Follow a `…Ref` to the dictionary's `id_local` and read `value`. Keep the original item even when the reference is missing.

| Source keyed by `image` | Fields and relationships |
| --- | --- |
| `AgHarvestedExifMetadata` | `cameraModelRef` → `AgInternedExifCameraModel`, `cameraSNRef` → `AgInternedExifCameraSN`, `lensRef` → `AgInternedExifLens`. Direct fields include `focalLength`, `isoSpeedRating`, `flashFired`, `gpsLatitude` and `gpsLongitude`. |
| `AgHarvestedIptcMetadata` | `countryRef`, `isoCountryCodeRef`, `stateRef`, `cityRef` and `locationRef` use `AgInternedIptcCountry`, `AgInternedIptcIsoCountryCode`, `AgInternedIptcState`, `AgInternedIptcCity` and `AgInternedIptcLocation`. `creatorRef` and `jobIdentifierRef` use `AgInternedIptcCreator` and `AgInternedIptcJobIdentifier`. |
| `AgLibraryIPTC` | Caption, copyright and accessibility text. These can be absent even when harvested location data exists. |
| `AgHarvestedDNGMetadata` and `AgDevelopAdditionalMetadata` | DNG and merge indicators such as `isHDR` and `isPano`, plus separate enhancement and depth flags such as `hasEnhance` and `hasDepthMap`. |
| `Adobe_AdditionalMetadata` | `xmp` can supply exposure bias, metering, exposure program, 35 mm equivalent focal length and GPS altitude. Read the [payload format](#payloads-and-clocks) before decoding. |

```sql
SELECT i.id_local, camera.value AS camera, lens.value AS lens,
       e.aperture, e.shutterSpeed, e.focalLength, e.isoSpeedRating
FROM Adobe_images i
LEFT JOIN AgHarvestedExifMetadata e ON e.image = i.id_local
LEFT JOIN AgInternedExifCameraModel camera ON camera.id_local = e.cameraModelRef
LEFT JOIN AgInternedExifLens lens ON lens.id_local = e.lensRef
ORDER BY i.id_local LIMIT 20;
```

The query returns raw APEX values. Convert to f-number with `2^(aperture / 2)` and seconds with `2^(-shutterSpeed)`. A negative shutter value can mean a long exposure. Validate latitude and longitude as a pair because `hasGPS` can disagree with them. Altitude requires both a magnitude and a reference for its sign.

## Develop settings, history and snapshots

The current edit, a previous state, an action and a saved snapshot have different keys. For the current edit, start at the item and follow `developSettingsIDCache`. Selecting the most recent history row can disagree with the current state, for example after undoing a step.

| Question | Where to look |
| --- | --- |
| What is active now? | `Adobe_imageDevelopSettings d` where `d.id_local = i.developSettingsIDCache`. Check `d.image = i.id_local`. Read scalar flags and `processVersion` before parsing `d.text`. |
| Which state is used for Before? | `d.beforeSettingsIDCache → Adobe_imageDevelopBeforeSettings.id_local`. Check the reverse `developSettings` link before using `beforeText`. Some records disagree. |
| What happened over time? | `Adobe_libraryImageDevelopHistoryStep.image = i.id_local`. Order by `dateCreated, id_local`. Inspect `name`, `valueString` and `relValueString` separately from the state in `text`. When present, `d.historySettingsID` can match a step's `id_global`. |
| Which versions were saved? | `Adobe_libraryImageDevelopSnapshot.image = i.id_local` gives the item's snapshots. Match `d.snapshotID` to the snapshot's `snapshotID` within that item. Its `id_global` is a separate identifier. The observed table has no creation date. |
| Are there other settings? | `Adobe_imageProofSettings.image` holds proofing options. `Adobe_libraryImageDevelop3DLUTColorTable` stores lookup tables. `i.propertiesCache` points to `Adobe_imageProperties.id_local` for extra serialized properties. |

## Payloads and clocks

**Check the storage type first.** Current, Before and snapshot settings used SQLite text in both catalogs, often beginning `s = {`. Parse this Lua-like notation as data. Never execute a catalog string. Some rows have empty payloads. A tool key can be present with a neutral value, in a disabled group or under an older process version.

Sampled `Adobe_AdditionalMetadata.xmp` and history-step `text` BLOBs had a four-byte unsigned big-endian expanded byte count followed by a zlib stream. XMP expands to XML. History can expand to a full settings table or an empty value, even for one labeled action. Cap decompression independently of the prefix. For a full decode, verify the stream ended and the expanded length matches. Avoid `SELECT *` for scalar metadata. Some packets are many megabytes.

| Clock | Interpretation |
| --- | --- |
| `Adobe_images.captureTime` | Camera date and time as text. An offset can be absent. Keep the recorded calendar day for capture analysis. `originalCaptureTime` may differ. |
| History `dateCreated`, `AgLibraryImageAttributes.lastExportTimestamp` | Numeric seconds since 2001-01-01 UTC, sometimes fractional. For a valid value `t` use `strftime('%Y-%m-%dT%H:%M:%fZ', t + 978307200, 'unixepoch')`. An export value of zero can mean missing. |
| `AgLibraryImport.importDate` | ISO date and time with an offset in both catalogs. Parse that offset before comparing instants. An import batch, a history step and a file modification can have different dates. |

`AgLibraryImageAttributes.image` links the latest recorded export and publish timestamps to an item. Count repeated exports from matching history steps when available. Labels can be localized and history can be cleared. Neither the latest timestamp nor a list of photo exports establishes the number of export jobs.

## Keywords, collections and stacks

| Relationship | How to follow it |
| --- | --- |
| Keywords | `AgLibraryKeywordImage.image` links the item to `tag → AgLibraryKeyword.id_local`. Follow `parent` for ancestors. `AgLibraryKeywordSynonym.keyword` identifies the owning keyword. Keep direct assignments separate from inferred ancestors. |
| People and faces | `AgLibraryFace.image` identifies the item. `AgLibraryKeywordFace.face` points to a face and `tag` to a keyword. Check `keywordType = 'person'` and inspect `userPick` and `userReject`. A region, a suggested identity and a confirmed name are different observations. Some links have missing endpoints. |
| Collections | `AgLibraryCollectionImage(image, collection)` gives explicit membership. `collection` references `AgLibraryCollection.id_local`. Use the collection's `parent` for its place in the tree. `positionInCollection` is an ordering key. Keep any membership-level `pick` distinct from `Adobe_images.pick`. |
| Import batches | `AgLibraryImportImage.image` and `AgLibraryImportImage."import"` link an item to `AgLibraryImport.id_local`. Count the links. Some items have none and some batches have no surviving members. |
| Stacks | In `AgLibraryFolderStackImage` and `AgLibraryCollectionStackImage`, `image` identifies the item and `stack` points to `AgLibraryFolderStack.id_local` or `AgLibraryCollectionStack.id_local`. Keep the collection context. The item at `position = 1` matches `stackParent` in the corresponding `…StackData` table. Duplicate stacks use `AgLibraryDuplicateStack` and `AgLibraryDuplicateStackImage`. |

**Collection kinds matter.** The observed `AgLibraryCollection.creationId` values include `com.adobe.ag.library.collection` for a regular collection, `com.adobe.ag.library.group` for a set and `com.adobe.ag.library.smart_collection` for a smart collection. Other module-specific rows exist. Inspect `systemOnly` before presenting a list to a user.

```sql
SELECT c.id_local, c.parent, c.name, c.creationId, c.systemOnly,
       COUNT(DISTINCT i.id_local) AS linked_items
FROM AgLibraryCollection c
LEFT JOIN AgLibraryCollectionImage m ON m.collection = c.id_local
LEFT JOIN Adobe_images i ON i.id_local = m.image
GROUP BY c.id_local, c.parent, c.name, c.creationId, c.systemOnly
ORDER BY c.id_local;
```

A smart collection can have **zero explicit links** and still match photos. Get its rule from `AgLibraryCollectionContent` using `collection = c.id_local` and `owningModule = 'ag.library.smart_collection'`. Other rows hold filters or sort preferences. The rule in `content` may depend on the evaluation date. A parser that cannot evaluate it should report membership as unknown.

Use IDs when traversing keyword and collection trees. Names repeat, cached counts can be stale and stored `genealogy` strings can disagree with parent links. Guard against cycles. To find a collection cover, follow `AgLibraryCollectionCoverImage.collectionImage` to `AgLibraryCollectionImage.id_local`, then read that membership row's `image`.

## Other table families

These are useful starting points for specialized readers. Some families were empty in both catalogs, notably published collections. Their names and columns establish where to look, while actual behavior needs validation against populated examples.

| Area | Tables and interpretation |
| --- | --- |
| Storage and processing | `AgDNGProxyInfo.fileUUID` can match `AgLibraryFile.id_global`. `AgFolderContent`, folder favorites and labels describe folders. `AgVideoInfo`, `AgProvenanceInfo` and `AgSourceColorProfileConstants` hold media-specific details. |
| Face analysis and assisted culling | `AgLibraryFaceCluster`, `AgLibraryFaceData`, `Adobe_faceProperties` and `Adobe_libraryImageFaceProcessHistory` support face processing. `AgLibraryImageCullingScore`, `AgLibraryImageCullingFaceDetails`, `AgLibraryImageBestFrameScore`, `AgLibraryImageUndesiredScores` and `AgLibraryImageEmbeddings` have partial coverage. An absent score is unknown. |
| Search and indexing | `AgMetadataSearchIndex`, `AgLibraryImageSearchData`, keyword popularity and co-occurrence tables are derived data. Use the underlying metadata and membership rows for direct assignments. |
| Plug-ins | `AgPhotoProperty` and `AgSearchablePhotoProperty` use `photo` for the item and `propertySpec → AgPhotoPropertySpec.id_local` for the plug-in and key. Check `dataType` before decoding `internalValue`. The corresponding `…ArrayElement` tables add `arrayIndex`. |
| Publishing and output | `AgLibraryPublishedCollection` has its own content, image and label tables. Inspect `AgRemotePhoto`, `AgPhotoComment` and `AgOutputImageAsset` for destinations and output records. |
| Cloud sync and migration | `AgLibraryImageOzAssetIds` and `AgLibraryCollectionOzAlbumIds` map local IDs to cloud IDs. Retain `ozCatalogId` because one image can have multiple mappings. `AgOz…`, `AgPendingOz…`, `AgDeletedOz…`, change counters and `Migrated…` tables track sync and migration state. |
| Catalog administration | `Adobe_variablesTable`, `Adobe_variables`, `AgMRULists`, `AgLibraryBackups`, `AgLastCatalogExport`, update queues and worklists contain configuration or operational state. SQLite's `sqlite_stat…` tables contain query planner statistics. |

## How LRStat reads the catalog

The [ingestion worker](../src/workers/lrcatWorker.ts) opens the local file read-only, records `Adobe_DBVersion` when available and checks which tables and columns exist. It combines lookup maps, a history scan and a [main query](../src/workers/lrcatProjection.ts) to produce one snapshot row per `Adobe_images` item, including virtual copies and videos.

### Follow an original and its virtual copy

In the [synthetic catalog](../scripts/fixtures/ingestion.sql), items 11 and 13 share file 21. The original uses settings 91 and the copy uses settings 92. Three exports belong to the copy. Run this query against the fixture to see why the keys matter.

```sql
SELECT i.id_local AS item, i.masterImage AS original, i.rootFile AS file,
       d.id_local AS settings, f.extension
FROM Adobe_images AS i
LEFT JOIN AgLibraryFile AS f ON f.id_local = i.rootFile
LEFT JOIN Adobe_imageDevelopSettings AS d ON d.id_local = i.developSettingsIDCache
WHERE i.id_local IN (11, 13)
ORDER BY i.id_local;
```

| Item | Original | File | Settings | Extension |
| ---: | ---: | ---: | ---: | --- |
| 11 | NULL | 21 | 91 | dng |
| 13 | 11 | 21 | 92 | dng |

With both items selected, count two entries and one source file. Keep the copy's rating, settings and activity separate. Its exports at 3500, 3599.5 and 3600 seconds after the Lightroom epoch occupy two UTC hours with counts of two and one. Counting the hourly rows would undercount exports. Joining all three raw events to the main query would overcount items. The copy has no valid last-export attribute in this fixture, even though it has history.

### Selecting and normalizing rows

The main query uses left joins so missing metadata rows preserve the item. The EXIF and IPTC tables, camera and location dictionaries and folder lookups are required. For optional fields, unavailable expressions occupy a NULL slot to keep column offsets stable. The direct EXIF, IPTC, DNG and additional Develop joins assume at most one match per item. The importer handles repeated asset, export and XMP rows separately.

The [lookup queries and row normalizer](../src/workers/lrcatSql.ts) resolve references and apply these rules.

- **Identity and selection.** Item IDs must be safe JavaScript integers. Source file IDs and sizes preserve the full positive signed 64-bit range. `source_file_id` comes from `rootFile` even if the file row is absent. The snapshot keeps the virtual copy flag and the rating, pick and color label at scan time.
- **Files.** Uppercase valid extensions and derive the shoot name from the root folder name and `pathFromRoot`. Prefer the largest valid positive integer `AgLibraryFileAssetMetadata.fileSize` per file. Fall back to the validated final byte count in `AgLibraryFile.importHash` (`time:filename:bytes`). Split at the first and last colons because filenames can contain colons. Leave unknown sizes null.
- **Media.** Keep the recorded capture day and apply [orientation](#items-and-files) without changing pixel count. `fileFormat = 'VIDEO'` identifies a video even when `AgVideoInfo` is missing. Accept positive seconds or a 16-digit hexadecimal time divided by a 16-digit hexadecimal timescale. Invalid and absent durations remain null.
- **Camera and location.** [EXIF decoding](../src/lib/exifFormat.ts) converts APEX values. The worker checks for `focalLengthIn35mmFilm` or `focalLength35mm`. Optional offline GPS lookup can fill a missing country. `location_source` distinguishes recorded and inferred locations.
- **Membership and faces.** Keep flat lists of resolvable keyword and collection names, including repeated names. Skip hierarchy reconstruction and smart collection evaluation. Count face records per item without collecting identities. Missing membership tables yield empty lists and missing face data yields zero.

### Current Develop settings

LRStat reads the current settings through the [cached key](#develop-settings-history-and-snapshots). A digest can repeat across edits. The snapshot keeps evidence of which tools are active, without storing slider values or the settings text.

| Evidence | What survives import |
| --- | --- |
| Flags and scalar fields in `Adobe_imageDevelopSettings` | Adjustment state, process version, white balance, retouch and other feature flags. Crop dimensions yield `crop_ratio` and `is_cropped`. `hasDevelopAdjustmentsEx` supplies LRStat's Adjusted (1), Reset (0) and Untouched (other or missing) classification. |
| `maskTypeStatus` | A 14-character binary string becomes `mask_type_bits`, leftmost character first. The [inferred type map](../src/lib/savedMaskTypes.ts) leaves positions 5, 12 and 14 unnamed, counting from one. General mask flags survive separately. |
| Current settings in `text` | For stills, the SQL projection admits nonempty text up to 512 KiB without embedded NULs. The [settings reader](../src/workers/developSettings.ts) identifies active global and local controls. The [bit layout](../src/lib/savedDevelopTools.ts) defines the three nullable fields `saved_develop_global_1`, `saved_develop_global_2` and `saved_develop_local`. |

Two optional tables joined by `image` supply additional evidence. `AgHarvestedDNGMetadata.isHDR` and `isPano` indicate merges. `AgDevelopAdditionalMetadata.hasEnhance` contributes Raw Details, Super Resolution and Denoise evidence. The current settings' `aiEditStatus` can also indicate Denoise.

A readable zero means none of the mapped controls in that field were detected. Null means unavailable. A preset can set a tool. A later reset can remove it. Detecting Sky and Local Clarity on the same item cannot tell us whether Clarity was applied to the sky. See the [saved tool limitations](analytics-semantics.md#saved-develop-tools).

### History, editing time and exports

The [history query](../src/workers/lrcatProjection.ts) reads `Adobe_libraryImageDevelopHistoryStep` separately in timestamp order, breaking ties with `id_local`. It matches `image` to the catalog item, reads a bounded `name` for classification and skips the history state payload. The classifier recognizes a fixed set of labels. Localized or unrecognized entries can leave gaps in both tool and export counts. Both `dateCreated` and the separate last-export attribute use seconds since 2001-01-01 UTC. Neither identifies the user's working timezone.

The [history accumulator](../src/workers/developHistory.ts) sees the catalog-wide sequence so it can detect likely batches and interruptions. Only stills receive summaries. It retains lifetime tool counts, estimated time at three inactivity cutoffs and dated summaries.

- `activity_hours` holds counts of dated individual tool actions and recorded photo exports for each occupied UTC hour, including repeats.
- `develop_tool_hours` splits Develop actions by recognized tool. For each photo and hour, the tool counts sum to `activity_hours.develop_actions`. Exports appear only in `activity_hours.export_events`. An undated action can contribute to a lifetime count without appearing in either list.
- `develop_history_edit_years` holds the estimated seconds per photo and UTC edit year at the 120-second cutoff. It assigns the full duration of each eligible gap to the year of its later action. Its durations account for the same gaps as `develop_history_seconds_120`.

Empty lists mean the scan found no qualifying events. Null lists mean unavailable history or an ineligible item. Estimated time is null when no gap qualifies. The [timing rules](analytics-semantics.md#recorded-develop-activity) explain how gaps of 60, 120 and 300 seconds affect estimates.

For **Last Export**, the importer separately takes the latest valid positive `AgLibraryImageAttributes.lastExportTimestamp` for each `image`. This can supply one date per item even if history was cleared. **Exports** counts individual recorded history events. One export job can cover many photos.

### XMP packets

`Adobe_AdditionalMetadata.image` must identify a single packet for the item. The main query takes only the SQLite `_rowid_` of a matching packet. This path also covers virtual copies and videos. The [incremental reader](../src/workers/xmpReader.ts) requires an ordinary rowid table with an unshadowed `_rowid_` and reads up to 4 KiB of the stored packet. The [decoder](../src/workers/xmpDecoder.ts) bounds expanded XML at 256 KiB. Selecting the entire XMP column in the main query would defeat that read budget.

The snapshot retains exposure compensation, exposure program, metering mode, 35 mm equivalent focal length, altitude magnitude and altitude reference, plus `xmp_status`. A missing reference leaves the altitude sign unknown. A partial packet can still supply a complete reading. A missing reading might be beyond the prefix. See [XMP field semantics](analytics-semantics.md#capture-settings-from-xmp).

### Where to change the implementation

| Question | Start here |
| --- | --- |
| How do we read a local catalog without modifying it? | [FileSliceVfs](../src/workers/lrcatVfs.ts) and [worker orchestration](../src/workers/lrcatWorker.ts) |
| Which columns can we read and what is their order? | `getCatalogColumns` in the worker and [projection and column offsets](../src/workers/lrcatProjection.ts) |
| How do rows turn into snapshot fields? | [Row normalization](../src/workers/lrcatSql.ts), [normalized schema](../src/workers/photoSchema.ts) and [Arrow encoding](../src/workers/photoArrow.ts) |
| What can charts use? | [DuckDB](../src/lib/duckdbEngine.ts) exports `photos_raw` to Parquet. The [cleanup projection](../src/lib/sqlQueryBuilder.ts) builds `photos_clean`. [Activity queries](../src/lib/activityEventQuery.ts) expand the hourly lists and preserve event counts. |
| How do I add a field safely? | [Field checklist](maintenance.md#adding-a-lightroom-field), [fixture and browser checks](ingestion-test.md) and [Explorer counting rules](analytics-semantics.md#explorer-event-types) |

When checking another Lightroom version, inspect the columns, compare the main query's row count and distinct item IDs with `Adobe_images`, and look for repeated join keys. Add a small synthetic case for any new shape. Keep private catalogs, settings text and packet contents out of the repository.
