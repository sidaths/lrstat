-- Minimal Lightroom schema for a real SQLite import. Keep it independent
-- of the worker projection so swapped columns or broken joins are visible.
CREATE TABLE Adobe_variablesTable (name TEXT, value TEXT);
INSERT INTO Adobe_variablesTable VALUES ('Adobe_DBVersion', 'test-schema');

CREATE TABLE Adobe_images (
  id_local INTEGER PRIMARY KEY, captureTime TEXT, fileFormat TEXT,
  rating INTEGER, pick INTEGER, masterImage INTEGER, rootFile INTEGER,
  developSettingsIDCache INTEGER, colorLabels TEXT, fileWidth INTEGER, fileHeight INTEGER
);
-- The scan and videos have no linked file or EXIF. The last photo has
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
  (4294967307, '2024-02-29T00:00',  'RAW',  4,  0, NULL, 22,   NULL);

CREATE TABLE AgLibraryRootFolder (id_local, name);
CREATE TABLE AgLibraryFolder (id_local, pathFromRoot, rootFolder);
CREATE TABLE AgLibraryFile (id_local, folder, baseName);
INSERT INTO AgLibraryRootFolder VALUES (71, 'Archive');
INSERT INTO AgLibraryFolder VALUES (72, 'Day trip', 71);
INSERT INTO AgLibraryFile VALUES (21, 72, 'IMG11-Edit'), (22, 72, 'IMG22');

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

CREATE TABLE AgInternedIptcCountry (id_local, value);
CREATE TABLE AgInternedIptcIsoCountryCode (id_local, value);
CREATE TABLE AgInternedIptcState (id_local, value);
CREATE TABLE AgInternedIptcCity (id_local, value);
CREATE TABLE AgInternedIptcLocation (id_local, value);
CREATE TABLE AgHarvestedIptcMetadata (image, countryRef, isoCountryCodeRef, stateRef, cityRef, locationRef);
INSERT INTO AgInternedIptcCountry VALUES (41, 'France');
INSERT INTO AgHarvestedIptcMetadata (image, countryRef) VALUES (11, 41);

CREATE TABLE Adobe_imageDevelopSettings (id_local, hasDevelopAdjustmentsEx);
CREATE TABLE AgHarvestedDNGMetadata (image, isHDR);
CREATE TABLE AgDevelopAdditionalMetadata (image, hasEnhance);
INSERT INTO Adobe_imageDevelopSettings VALUES (91, 1);
INSERT INTO AgHarvestedDNGMetadata VALUES (11, 1);
INSERT INTO AgDevelopAdditionalMetadata VALUES (11, '001');

CREATE TABLE AgLibraryKeyword (id_local, name);
CREATE TABLE AgLibraryKeywordImage (image, tag);
CREATE TABLE AgVideoInfo (image, duration);
INSERT INTO AgLibraryKeyword VALUES (81, 'Landscape'), (82, 'Travel');
INSERT INTO AgLibraryKeywordImage VALUES (11, 81), (4294967307, 82);
INSERT INTO AgVideoInfo VALUES (51, 12.5);
