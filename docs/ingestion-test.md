# Lightroom import check

Run `npm run test:ingestion` with Chrome installed. The test builds a
temporary, read-only SQLite catalog from [a small SQL fixture](../scripts/fixtures/ingestion.sql)
using the project's existing SQLite dependency. It blocks requests outside
the local Vite server and compares the source SHA-256 before and after.

Keep the fixture independent of the worker's SELECT list. Its eight entries
include an image and its virtual copy, a scan without EXIF, an impossible
date, three videos and a manual-lens photo. Images 11 and 4294967307 share
the same low 32 bits. Equal row counts would miss a collision. The test
decodes the downloaded Parquet with a separate reader to check each ID and
its associated metadata, including the recorded year and midnight hour for
both video clock resets. The importer uses signed 64-bit Arrow IDs and
rejects keys outside JavaScript's safe integer range because its lookup
maps use numeric keys.

The download also verifies display dimensions after a quarter turn and
its mirrored equivalent. Megapixels and crop area retain their original
measurements. File extensions are uppercase. File sizes and source file
IDs use signed 64-bit integers. The original and virtual copy share one
source file ID. A positive direct asset size takes precedence over the
validated byte count in Lightroom's import record. The latest positive
export timestamp for each image becomes ISO UTC text. Missing or invalid
values stay null. The importer reduces repeated asset and export records
before joining them to images.
The snapshot keeps the processed fields and excludes import hashes,
asset digests and publish timestamps. The projection tests cover earlier
catalogs without these optional columns or tables.

The Develop history fixture includes out-of-order rows, simultaneous tool
actions, private label suffixes, an invalid timestamp, known local sliders
and a batch spanning four photos and a video. The test verifies the
per-photo tool counts and 60-, 120- and 300-second estimates after Parquet
encoding. Repeat exports on a virtual copy span an exact UTC hour boundary.
The test checks per-hour totals and counts by tool, excluding videos,
undated actions and likely batch adjustments. Tools in the same hour
are sorted by their stable names. Batch actions and settings do not supply
timing anchors. A photo with an empty history has zero recorded steps, while a
video or a catalog missing a required history column has null fields. The
download contains the summaries and no private label or state payload.

The test also checks that the original's 90 seconds belong to its UTC edit year of 2001, while its capture year is 2024. Other scanned stills have empty edit-year lists because they have no qualifying gaps. Videos and catalogs without readable history have null lists. The history accumulator tests cover an interval crossing New Year and a photo with measured time in two years.

The saved mask check reads only the optional 14-character binary status
from the already joined settings row. Store its leftmost character in
bit zero of a nullable 16-bit integer. Preserve unmapped bits and treat
missing, malformed and oversized values as unknown. An explicit string
of zeros is valid. The SQLite fixture checks mask status without a
general flag, legacy flags without status, and independent virtual copy
settings. The browser checks the preset, overlapping mask types, a
single-type filter, cache restore and a transferred Parquet snapshot.

The saved tool check reads the current settings through the same cached
settings row join for every still and includes virtual copies. SQLite
checks the text type, bounds records to 512 KiB and rejects NULs before
the reader converts them. The table parser limits nesting to 32 and
interprets only known settings paths. Snapshot columns
`saved_develop_global_1`, `saved_develop_global_2` and `saved_develop_local`
store nullable signed 32-bit presence words. Zero marks readable settings
without a recognized active tool in that word. NULL marks unavailable
evidence. The fixture checks the original and virtual copy, a neutral
scan, a malformed record, a bounded oversized record, a missing column,
video exclusion, a nested profile and a disabled local adjustment. It
downloads only the presence words, with no settings text, label suffix
or adjustment magnitude. Explorer CSV and Edits filtering verify that
assignments survive import, cache restore and snapshot transfer.

The fixture generates XMP with a four-byte expanded length followed by
zlib-compressed XML. Independent metadata rowids include a pair with
identical low 32 bits. The test checks that packets attach by image ID,
including distinct values for the original, virtual copy and a video.
A packet larger than 4 KiB preserves early exposure and metering
readings with partial status. Focal length and altitude after the
read boundary stay null. The fixture also covers a bad checksum, an
incorrect expanded length, an EXIF element, an unsupported RDF resource, an
absent packet and catalogs without the table or column. The downloaded
Parquet contains only the XMP status and the six nullable numeric
readings. Private attributes, nested settings and raw XML stay out of
the snapshot. XMP focal length leaves the harvested 35 mm field intact.

The same checks run on the initial import, after a browser cache reload
and after opening the renamed snapshot in a fresh browser context.

- The header should show eight entries, with five photos and three videos
  in Catalog Info.
- Overview should show three dated original photos and a median ISO of 250.
  The scan contributes a day in 1948 and has no ISO or clock.
- In Media, Videos only should show one video in 2025. Checking possible
  clock resets updates the draft count to three. Applying `resets=1`
  includes both midnight videos, expands the date span to 1904–2025,
  and puts the reset videos in their respective years in the chart CSV.
  Switching to Photos + Videos brings the total to six, then including
  virtual copies brings it to seven of the catalog's eight entries. The
  photo with the impossible date stays excluded.
- The Explorer CSV should include the scan under Unknown and two photos
  under Fixture Camera in 2024 when unknown cameras are visible.
- Snapshot bytes should remain identical. A changed download would also
  change the fingerprint used for personal lens decisions.

## Catalog identity

When Lightroom provides a single valid provider UUID in `Adobe_variablesTable`, the reader hashes its lowercase text with a fixed LRStat prefix. Only that digest leaves the worker. It is optional metadata in the version 2 snapshot. The digest makes related snapshots linkable. It does not prove who produced a file. Missing or ambiguous identifiers, invalid values and unavailable Web Crypto leave it unset. A copied catalog can retain its provider ID.

The browser fixture saves a body-specific decision and scans a renamed catalog with a second body and additional photos. Check that the matching body picks up the choice, another catalog with the original filename stays separate, and neither a cache reload nor a snapshot transfer adds a profile. Editing the decision on the renamed catalog also affects the first scan.

## Progress and parallel reads

The held import in the Chrome test checks progress, an estimated scan
duration and live counts on a narrow screen. The estimate uses elapsed
scan time and completed rows. It starts after two seconds and disappears
after five seconds without an update. The percentage and estimate apply
to the metadata scan. Preparing lookups, compressing and saving the
snapshot report their own stages. Counts reuse the existing scan loop.
For stills with a measured interval, the scan also sums the 120-second
edit estimates. This includes virtual copies before dashboard filters
apply. It needs two running totals and no further database reads.

A second synthetic catalog has 1,039 rows with distinct and missing XMP
packets. It exercises the decoder queue across batch boundaries and
checks the downloaded readings against each photo ID. The queue tests
force delayed, blocked and failed workers as well as out-of-order replies.

SQLite and its 32 MiB file cache stay in one worker. After two neighboring
64 KiB blocks are in cache, a sequential miss can fetch up to eight
blocks in one call, stopping before a cached block or at EOF. Cache
blocks retain independent buffers. Larger reads trade a little extra
file traffic for fewer synchronous calls. The 4 KiB per-packet limit
applies to bytes passed to the XMP decoder.

For catalogs with at least 1,024 rows, the first packet starts up to
three same-origin module workers, leaving two reported logical cores
for ingestion and the page. Each worker decodes one packet at a time.
The parent retains each batch of up to 128 prefixes for local retry.
At most three batches are in flight while SQLite fills the next one.
The workers receive no open database, catalog file or full photo rows.
An unavailable or failed worker falls back to local decoding. Appending
in SQLite order preserves the Arrow stream across worker counts.
The worker scripts ship with the app. No shared memory, cross-origin
isolation or changes to Firebase headers are needed.
