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
