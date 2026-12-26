-- Minimal Lightroom schema for a real SQLite import. Keep it independent
-- of the worker projection so swapped columns or broken joins are visible.
CREATE TABLE Adobe_variablesTable (name TEXT, value TEXT);
INSERT INTO Adobe_variablesTable VALUES ('Adobe_DBVersion', 'test-schema');

CREATE TABLE Adobe_images (
  id_local INTEGER PRIMARY KEY, captureTime TEXT, fileFormat TEXT,
  rating INTEGER, pick INTEGER, masterImage INTEGER, rootFile INTEGER,
  developSettingsIDCache INTEGER, colorLabels TEXT, fileWidth INTEGER, fileHeight INTEGER,
  orientation TEXT
);
-- The scan and videos have no EXIF. The last photo has
-- a missing lens and the same low 32 bits as image 11.
INSERT INTO Adobe_images
  (id_local, captureTime, fileFormat, rating, pick, masterImage, rootFile, developSettingsIDCache)
VALUES
  (11, '2024-12-31T23:30:00-05:00', 'DNG',  0,  1, NULL, 21,   91),
  (13, '2024-12-31T23:30:00-05:00', 'DNG',  5, -1, 11,   21,   NULL),
  (29, '1948-02-29',                'TIFF', 3,  0, NULL, NULL, NULL),
  (43, '2023-02-29',                'JPEG', 1,  0, NULL, NULL, NULL),
  (51, '2025-01-01T12:15',          'VIDEO',0,  0, NULL, NULL, NULL),
  (53, '1970-01-01T00:00',          'VIDEO',0,  0, NULL, NULL, NULL),
  (55, '1904-01-01T00:00',          'VIDEO',0,  0, NULL, NULL, NULL),
  (4294967307, '2024-02-29T00:00',  'RAW',  4,  0, NULL, 4294967317, NULL);
UPDATE Adobe_images SET fileWidth = 6000, fileHeight = 4000, orientation = 'BC' WHERE id_local = 11;
UPDATE Adobe_images SET fileWidth = 4000, fileHeight = 6000, orientation = 'AD' WHERE id_local = 13;
UPDATE Adobe_images SET rootFile = 23 WHERE id_local = 51;
UPDATE Adobe_images SET rootFile = 9223372036854775807 WHERE id_local = 53;

CREATE TABLE AgLibraryRootFolder (id_local, name);
CREATE TABLE AgLibraryFolder (id_local, pathFromRoot, rootFolder);
CREATE TABLE AgLibraryFile (id_local INTEGER PRIMARY KEY, folder, baseName, extension, importHash);
INSERT INTO AgLibraryRootFolder VALUES (71, 'Archive');
INSERT INTO AgLibraryFolder VALUES (72, 'Day trip', 71);
INSERT INTO AgLibraryFile VALUES
  (21, 72, 'IMG11-Edit', 'dng', '700000000:fixture.dng:97531'),
  (4294967317, 72, 'IMG22', 'cr3', '700000000:fixture.cr3:9007199254740993'),
  (23, NULL, 'VID23', ' .mov ', '700000000:fixture.mov:123abc');

CREATE TABLE AgLibraryFileAssetMetadata (fileId INTEGER, fileSize, sha256);
INSERT INTO AgLibraryFileAssetMetadata VALUES
  (21, 5000000123, 'test-value'), (21, 8, NULL), (21, 10.25, NULL),
  (4294967317, -1, NULL), (4294967317, '9223372036854775808', NULL),
  (23, 0, NULL);
CREATE TABLE AgLibraryImageAttributes (image INTEGER, lastExportTimestamp, lastPublishTimestamp);
INSERT INTO AgLibraryImageAttributes VALUES
  (11, 1.125, 99), (11, 2.25, 100), (11, 999999999999, 101),
  (13, 0, 102), (51, 'bad value', 103), (55, -1, 104),
  (4294967307, 86400.75, NULL);

CREATE TABLE AgInternedExifCameraModel (id_local, value);
CREATE TABLE AgInternedExifCameraSN (id_local, value);
CREATE TABLE AgInternedExifLens (id_local, value);
INSERT INTO AgInternedExifCameraModel VALUES (31, 'Fixture Camera');
INSERT INTO AgInternedExifCameraSN VALUES (32, 'Test Body');
INSERT INTO AgInternedExifLens VALUES (33, 'Fixture Lens');
CREATE TABLE AgHarvestedExifMetadata (
  image, cameraModelRef, cameraSNRef, lensRef, focalLength, aperture, shutterSpeed,
  isoSpeedRating, flashFired, hasGPS, gpsLatitude, gpsLongitude, focalLengthIn35mmFilm
);
INSERT INTO AgHarvestedExifMetadata VALUES
  (11,         31, 32, 33,   35, 4, -1, 100, 0, 1, 48.86, 2.35, 52.5),
  (4294967307, 31, 32, NULL, 50, 2,  8, 400, 1, 1, 51.50, -0.1, NULL);

-- The synthetic XMP packets are generated in test-ingestion.mjs. The
-- image foreign key and the BLOB rowid are deliberately different.
CREATE TABLE Adobe_AdditionalMetadata (id_local INTEGER PRIMARY KEY, image INTEGER UNIQUE, xmp BLOB);

CREATE TABLE AgInternedIptcCountry (id_local, value);
CREATE TABLE AgInternedIptcIsoCountryCode (id_local, value);
CREATE TABLE AgInternedIptcState (id_local, value);
CREATE TABLE AgInternedIptcCity (id_local, value);
CREATE TABLE AgInternedIptcLocation (id_local, value);
CREATE TABLE AgHarvestedIptcMetadata (image, countryRef, isoCountryCodeRef, stateRef, cityRef, locationRef);
INSERT INTO AgInternedIptcCountry VALUES (41, 'France');
INSERT INTO AgHarvestedIptcMetadata (image, countryRef) VALUES (11, 41);

CREATE TABLE Adobe_imageDevelopSettings (
  id_local INTEGER PRIMARY KEY, hasDevelopAdjustmentsEx, hasMasks, hasAIMasks, maskTypeStatus
);
CREATE TABLE AgHarvestedDNGMetadata (image, isHDR);
CREATE TABLE AgDevelopAdditionalMetadata (image, hasEnhance);
-- Original and virtual copy have separate settings. Also cover the broad
-- flag without a type, a type without the flag, and unsupported status text.
INSERT INTO Adobe_imageDevelopSettings VALUES
  (91, 1, 0, 0, '11000000000000'),
  (92, NULL, 1, 0, '10000000000001'),
  (93, NULL, 1, 0, NULL),
  (94, NULL, 1, 0, '10000000000002'),
  (95, NULL, 0, 0, '00000000000000'),
  (96, NULL, 0, 0, '10000000000000' || char(0) || '0000000000000'),
  (97, NULL, 1, 1, '00000000000010');
UPDATE Adobe_images SET developSettingsIDCache = 92 WHERE id_local = 13;
UPDATE Adobe_images SET developSettingsIDCache = 93 WHERE id_local = 29;
UPDATE Adobe_images SET developSettingsIDCache = 94 WHERE id_local = 43;
UPDATE Adobe_images SET developSettingsIDCache = 95 WHERE id_local = 51;
UPDATE Adobe_images SET developSettingsIDCache = 96 WHERE id_local = 53;
UPDATE Adobe_images SET developSettingsIDCache = 97 WHERE id_local = 4294967307;
ALTER TABLE Adobe_imageDevelopSettings ADD COLUMN text;
UPDATE Adobe_imageDevelopSettings SET text = 's = { ProcessVersion = "15.4", Exposure2012 = 0.25,
  Texture = 15, HueAdjustmentBlue = -40, Look = { Name = "FIXTURE-SAVED-SETTINGS-PRIVATE",
    Parameters = { Dehaze = 66, LocalTexture = 24 } },
  MaskGroupBasedCorrections = { { CorrectionActive = true, CorrectionAmount = 0.5,
    CorrectionMasks = { { MaskValue = 1, MaskBlendMode = 0 } }, LocalTexture = 22 },
    { CorrectionActive = false, CorrectionMasks = { { MaskValue = 1 } }, LocalDehaze = 55 } } }'
  WHERE id_local = 91;
UPDATE Adobe_imageDevelopSettings SET text = 's = { ProcessVersion = "15.4", Dehaze = -12,
  MaskGroupBasedCorrections = { { CorrectionMasks = { { MaskValue = 1 } }, LocalSaturation = 31 } } }'
  WHERE id_local = 92;
UPDATE Adobe_imageDevelopSettings SET text = 's = { Texture = 0, Dehaze = 0 }' WHERE id_local = 93;
UPDATE Adobe_imageDevelopSettings SET text = 's = { Texture = 500' WHERE id_local = 94;
UPDATE Adobe_imageDevelopSettings SET text = 's = { Texture = 30 }' WHERE id_local = 95;
UPDATE Adobe_imageDevelopSettings SET text = 's = { Texture = 1 }' || char(0) || 'truncated' WHERE id_local = 96;
UPDATE Adobe_imageDevelopSettings SET text = 's = { Texture = 1, Data = "' || printf('%0530000d', 0) || '" }'
  WHERE id_local = 97;
INSERT INTO AgHarvestedDNGMetadata VALUES (11, 1);
INSERT INTO AgDevelopAdditionalMetadata VALUES (11, '001');

CREATE TABLE AgLibraryKeyword (id_local, name);
CREATE TABLE AgLibraryKeywordImage (image, tag);
CREATE TABLE AgLibraryCollection (id_local, name);
CREATE TABLE AgLibraryCollectionImage (image, collection);
CREATE TABLE AgVideoInfo (image, duration);
INSERT INTO AgLibraryKeyword VALUES (81, 'Landscape'), (82, 'Travel'), (83, NULL), (84, '');
INSERT INTO AgLibraryKeywordImage VALUES (11, 82), (4294967307, 82), (11, 83),
  (11, 81), (11, 82), (11, 999), (11, 84);
INSERT INTO AgLibraryCollection VALUES (161, 'Portfolio'), (162, 'Prints'), (163, NULL), (164, '');
INSERT INTO AgLibraryCollectionImage VALUES (11, 162), (4294967307, 161), (11, 163),
  (11, 161), (11, 162), (11, 999), (11, 164);
-- Fixed-width hexadecimal time and timescale. Both strings look decimal.
INSERT INTO AgVideoInfo VALUES (51, '0000000000000019/0000000000000002');

-- Deliberately insert out of time order. Unrelated activity interrupts
-- the same-photo sequence even when it comes from a video. The last photo
-- and photo 11 have distinct histories despite their matching low bits.
CREATE TABLE Adobe_libraryImageDevelopHistoryStep (
  id_local INTEGER PRIMARY KEY, image INTEGER, dateCreated, name TEXT, text BLOB
);
CREATE INDEX fixture_history_by_image_date ON Adobe_libraryImageDevelopHistoryStep(image, dateCreated);
INSERT INTO Adobe_libraryImageDevelopHistoryStep VALUES
  (1, 11, 100, 'Import', NULL),
  (2, 11, 490, 'Add Subject', NULL),
  (3, 11, 200, 'Exposure', NULL),
  (4, 11, 'bad date', 'Tint', NULL),
  (5, 11, 505, 'Preset: Fixture Confidential Preset', NULL),
  (6, 11, 120, 'Crop Rectangle', NULL),
  (7, 11, 110, 'Exposure', 'FIXTURE-HISTORY-STATE-SECRET'),
  (8, 11, 280, 'Mask 1: Exposure', NULL),
  (9, 11, 590, 'Fixture Private Note: Crop', NULL),
  (10, 11, 600, 'Paste Settings', NULL),
  (11, 11, 610, 'Sharpening Amount', NULL),
  (12, 51, 150, 'Export', NULL),
  (13, 13, 599, 'Paste Settings', NULL),
  (14, 29, 600, 'Paste Settings', NULL),
  (15, 4294967307, 600, 'Paste Settings', NULL),
  (16, 51, 601, 'Paste Settings', NULL),
  (17, 13, 610, 'Sharpening Amount', NULL),
  (18, 29, 610, 'Sharpening Amount', NULL),
  (19, 4294967307, 610, 'Sharpening Amount', NULL),
  (20, 51, 610, 'Sharpening Amount', NULL),
  (21, 4294967307, 900, 'Update Exposure Adjustment', NULL),
  (22, 4294967307, 900, 'Update Color Temperature Adjustment', NULL),
  (23, 999, 115, 'Exposure', NULL),
  (24, 13, 3500, 'Export: Fixture Confidential Preset', NULL),
  (25, 13, 3599.5, 'Export', NULL),
  (26, 13, 3600, 'Export', NULL);
