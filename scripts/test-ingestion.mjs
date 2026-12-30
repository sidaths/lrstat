import { chartCard, chartViewLabels, chooseChartView, clickChartAction, previewChart, selectedChartView } from './browser/chart-toolbar.mjs';
import { selectPreset } from './explorer-preset.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { readParquet, Table, writeParquet } from 'parquet-wasm/node';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import * as SQLite from '@journeyapps/wa-sqlite';
import SQLiteESMFactory from '@journeyapps/wa-sqlite/dist/wa-sqlite.mjs';
import { MemoryVFS } from '@journeyapps/wa-sqlite/src/examples/MemoryVFS.js';
import { downloadSnapshot, selectFile } from './browser/catalog-actions.mjs';
import { readWorkspace } from './browser/catalog-fixture.mjs';

function xmpBlob(attributes, { body = '', level } = {}) {
  const xml = Buffer.from(`<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/"
      xmlns:fixture="urn:lrstat:fixture" ${attributes}>${body}</rdf:Description>
  </rdf:RDF>
</x:xmpmeta>`);
  const header = Buffer.alloc(4);
  header.writeUInt32BE(xml.length);
  return Buffer.concat([header, deflateSync(xml, { level })]);
}

function xmpFixtureSql() {
  const complete = xmpBlob(`exif:ExposureBiasValue="-3/4" exif:ExposureProgram="3"
    exif:MeteringMode="5" exif:FocalLengthIn35mmFilm="54" exif:GPSAltitude="125/4"
    exif:GPSAltitudeRef="1" fixture:Note="FIXTURE-XMP-PRIVATE-NOTE"`);
  const copy = xmpBlob(`exif:ExposureBiasValue="0/1" exif:ExposureProgram="1"
    exif:FocalLengthIn35mmFilm="60" exif:GPSAltitude="0/1"`);
  const corrupt = Buffer.from(complete);
  corrupt[corrupt.length - 1] ^= 1; // Alter the zlib checksum.
  const unsupported = xmpBlob('', { body: '<exif:ExposureProgram rdf:resource="urn:fixture:program"/>' });
  const video = xmpBlob('exif:GPSAltitudeRef="0"', {
    body: `<exif:GPSAltitude>355/4</exif:GPSAltitude>
    <fixture:SavedSettings><rdf:Description exif:ExposureProgram="8"
      fixture:Note="FIXTURE-XMP-PRIVATE-SETTINGS"/></fixture:SavedSettings>`,
  });
  const invalidLength = Buffer.from(complete);
  invalidLength.writeUInt32BE(1); // The declared expanded length disagrees with the stream.
  // Stored deflate blocks put the last EXIF attributes beyond the first 4 KiB
  // of compressed data. The early attributes are still fully quoted there.
  const partial = xmpBlob(`exif:ExposureBiasValue="1/2" exif:MeteringMode="2"
    fixture:Padding="${'x'.repeat(8 * 1024)}" exif:FocalLengthIn35mmFilm="75"
    exif:GPSAltitude="375/2" exif:GPSAltitudeRef="0"`, { level: 0 });
  assert.ok(partial.length > 4 * 1024);

  // Two XMP rowids share their low 32 bits, and rowid 11 belongs to image 43.
  const records = [
    [7, 11, complete],
    [201, 13, copy],
    [303, 29, corrupt],
    [11, 43, unsupported],
    [505, 51, video],
    [506, 53, invalidLength],
    [4294967303, 4294967307, partial],
    [700, 999, complete], // Additional metadata without a matching photo.
  ];
  const values = records.map(([rowid, image, blob]) => `(${rowid}, ${image}, X'${blob.toString('hex')}')`);
  return `INSERT INTO Adobe_AdditionalMetadata (id_local, image, xmp) VALUES ${values.join(', ')};`;
}

// Generate a real database without a local SQLite CLI or an opaque binary
// fixture. Chrome gets a read-only file on disk, never this writable VFS.
async function createCatalog(path, extraSql = '') {
  const wasm = new URL(import.meta.resolve('@journeyapps/wa-sqlite/dist/wa-sqlite.wasm'));
  const module = await SQLiteESMFactory({ wasmBinary: await readFile(wasm) });
  const sqlite = SQLite.Factory(module);
  const vfs = await MemoryVFS.create('ingestion-fixture', module);
  sqlite.vfs_register(vfs, true);
  const db = await sqlite.open_v2('fixture');
  try {
    await sqlite.exec(db, await readFile(new URL('./fixtures/ingestion.sql', import.meta.url), 'utf8'));
    await sqlite.exec(db, xmpFixtureSql());
    if (extraSql) await sqlite.exec(db, extraSql);
  } finally {
    await sqlite.close(db);
  }
  const { data, size } = vfs.mapNameToFile.get('/fixture');
  await writeFile(path, new Uint8Array(data, 0, size), { mode: 0o444 });
}

function checkSnapshot(bytes, { hasHistory = true, hasXmp = true, hasMaskTypes = true, hasSavedTools = true } = {}) {
  // Decode the download independently of the DuckDB connection used for
  // import. Counts alone would miss dropped, duplicated or truncated IDs.
  const table = tableFromIPC(readParquet(bytes).intoIPCStream());
  assert.equal(table.getChild('file_size_bytes').type.toString(), 'Int64');
  assert.equal(table.getChild('source_file_id').type.toString(), 'Int64');
  assert.equal(table.getChild('mask_type_bits').type.toString(), 'Int16');
  for (const name of ['importHash', 'sha256', 'lastPublishTimestamp', 'maskTypeStatus', 'text', 'developSettingsText']) {
    assert.equal(table.getChild(name), null);
  }
  const rows = Array.from(table);
  rows.sort((a, b) => Number(a.id) - Number(b.id));
  assert.deepEqual(rows.map(r => [Number(r.id), r.year, r.hour, r.is_virtual_copy, r.is_video]), [
    [11, 2024, 23, false, false],
    [13, 2024, 23, true, false],
    [29, 1948, null, false, false],
    [43, null, null, false, false],
    [51, 2025, 12, false, true],
    [53, 1970, 0, false, true],
    [55, 1904, 0, false, true],
    [4294967307, 2024, 0, false, false],
  ]);
  assert.deepEqual(rows.map(row => row.mask_type_bits), hasMaskTypes
    ? [3, 8193, null, null, 0, null, null, 4096]
    : rows.map(() => null));
  const savedTools = ['saved_develop_global_1', 'saved_develop_global_2', 'saved_develop_local'];
  for (const name of savedTools) assert.equal(table.getChild(name).type.toString(), 'Int32');
  const unread = [null, null, null];
  assert.deepEqual(rows.map(row => savedTools.map(name => row[name])), hasSavedTools ? [
    [513, 32, 128], [2048, 0, 4096], [0, 0, 0], unread, unread, unread, unread, unread,
  ] : rows.map(() => unread));
  assert.equal(JSON.stringify(rows, (_, value) => typeof value === 'bigint' ? String(value) : value)
    .includes('FIXTURE-SAVED-SETTINGS-PRIVATE'), false);
  assert.deepEqual(rows.map(row => [row.has_masks, row.has_ai_masks]), [
    [false, false], [true, false], [true, false], [true, false],
    [false, false], [false, false], [false, false], [true, true],
  ]);
  const xmpColumns = [
    'xmp_status', 'xmp_exposure_bias_ev', 'xmp_exposure_program', 'xmp_metering_mode',
    'xmp_focal_length_35mm', 'xmp_gps_altitude', 'xmp_gps_altitude_ref',
  ];
  assert.deepEqual(table.schema.fields.map(field => field.name).filter(name => /xmp/i.test(name)).sort(),
    [...xmpColumns].sort());
  const absent = xmpColumns.map(() => null);
  assert.deepEqual(rows.map(row => xmpColumns.map(name => row[name])), hasXmp ? [
    ['complete', -0.75, 3, 5, 54, 31.25, 1],
    ['complete', 0, 1, null, 60, 0, null],
    ['invalid', null, null, null, null, null, null],
    ['unsupported', null, null, null, null, null, null],
    ['complete', null, null, null, null, 88.75, 0],
    ['invalid', null, null, null, null, null, null],
    absent,
    ['partial', 0.5, null, 2, null, null, null],
  ] : rows.map(() => absent));
  const [photo, copy, scan, , video, reset1970, reset1904, manual] = rows;
  const activity = row => row.activity_hours === null
    ? null : Array.from(row.activity_hours, entry => entry.toJSON());
  assert.deepEqual(rows.map(activity), hasHistory ? [
    [{ epoch_hour: 271752, develop_actions: 5, export_events: 0 }],
    [
      { epoch_hour: 271752, develop_actions: 0, export_events: 2 },
      { epoch_hour: 271753, develop_actions: 0, export_events: 1 },
    ],
    [], [], null, null, null,
    [{ epoch_hour: 271752, develop_actions: 2, export_events: 0 }],
  ] : rows.map(() => null));
  const tools = row => row.develop_tool_hours === null
    ? null : Array.from(row.develop_tool_hours, entry => entry.toJSON());
  assert.deepEqual(rows.map(tools), hasHistory ? [
    [
      { epoch_hour: 271752, tool: 'crop', actions: 1 },
      { epoch_hour: 271752, tool: 'exposure', actions: 2 },
      { epoch_hour: 271752, tool: 'local_exposure', actions: 1 },
      { epoch_hour: 271752, tool: 'mask_subject', actions: 1 },
    ],
    [], [], [], null, null, null,
    [
      { epoch_hour: 271752, tool: 'local_exposure', actions: 1 },
      { epoch_hour: 271752, tool: 'local_temperature', actions: 1 },
    ],
  ] : rows.map(() => null));
  const perEditYear = row => row.develop_history_edit_years === null
    ? null : Array.from(row.develop_history_edit_years, entry => entry.toJSON());
  assert.deepEqual(rows.map(perEditYear), hasHistory ? [
    [{ edit_year: 2001, seconds: 90 }], [], [], [], null, null, null, [],
  ] : rows.map(() => null));
  const history = row => Object.fromEntries(Object.entries(row.toJSON())
    .filter(([name]) => name.startsWith('develop_history_') && name !== 'develop_history_edit_years')
    .map(([name, value]) => [
      name,
      name === 'develop_history_tool_counts' && value !== null
        ? Array.from(value, entry => entry.toJSON())
        : value,
    ]));
  if (!hasHistory) {
    assert.equal(Object.keys(history(photo)).length, 12);
    assert.ok(rows.every(row => Object.values(history(row)).every(value => value === null)));
  }
  if (hasHistory) assert.deepEqual(history(photo), {
    develop_history_steps: 11,
    develop_history_unknown_steps: 1,
    develop_history_undated_steps: 1,
    develop_history_tool_steps: 6,
    develop_history_batch_steps: 2,
    develop_history_settings_steps: 1,
    develop_history_sessions: 3,
    develop_history_intervals: 2,
    develop_history_seconds_60: 10,
    develop_history_seconds_120: 90,
    develop_history_seconds_300: 300,
    develop_history_tool_counts: [
      { tool: 'crop', individual_count: 1, batch_count: 0 },
      { tool: 'exposure', individual_count: 2, batch_count: 0 },
      { tool: 'local_exposure', individual_count: 1, batch_count: 0 },
      { tool: 'mask_subject', individual_count: 1, batch_count: 0 },
      { tool: 'sharpening', individual_count: 0, batch_count: 1 },
      { tool: 'tint', individual_count: 1, batch_count: 0 },
    ],
  });
  if (hasHistory) {
    assert.equal(copy.develop_history_batch_steps, 1);
    assert.equal(copy.develop_history_settings_steps, 1);
    assert.deepEqual(history(scan).develop_history_tool_counts, [
      { tool: 'sharpening', individual_count: 0, batch_count: 1 },
    ]);
    assert.equal(rows[3].develop_history_steps, 0);
    assert.deepEqual(history(rows[3]).develop_history_tool_counts, []);
    assert.ok(Object.values(history(video)).every(value => value === null));
    assert.equal(manual.develop_history_sessions, 1);
    assert.equal(manual.develop_history_seconds_300, null);
    assert.deepEqual(history(manual).develop_history_tool_counts, [
      { tool: 'local_exposure', individual_count: 1, batch_count: 0 },
      { tool: 'local_temperature', individual_count: 1, batch_count: 0 },
      { tool: 'sharpening', individual_count: 0, batch_count: 1 },
    ]);
  }
  const serialized = JSON.stringify(rows, (_, value) => typeof value === 'bigint' ? String(value) : value);
  assert.doesNotMatch(serialized, /Fixture Confidential Preset|Fixture Private Note|FIXTURE-HISTORY-STATE-SECRET/);
  assert.doesNotMatch(serialized, /FIXTURE-XMP-PRIVATE-|<rdf:Description/);
  assert.deepEqual([photo.camera_raw, photo.camera_sn, photo.lens_raw],
    ['Fixture Camera', 'Test Body', 'Fixture Lens']);
  assert.deepEqual([photo.aperture, photo.shutter_seconds, photo.focal_length_35mm_raw], [4, 2, 52.5]);
  assert.equal(copy.focal_length_35mm_raw, null);
  assert.deepEqual([photo.is_edited, photo.is_hdr_merge, photo.is_ai_denoise], [true, true, true]);
  assert.deepEqual([photo.country_raw, photo.location_source], ['France', 'lightroom']);
  assert.deepEqual([manual.country_raw, manual.location_source], ['United Kingdom', 'gps_polygon']);
  assert.deepEqual([photo.pick, photo.rating, copy.pick, copy.rating], [1, 0, -1, 5]);
  assert.deepEqual([scan.iso, scan.camera_raw, manual.lens_raw], [null, 'Unknown', 'Unknown']);
  assert.deepEqual([photo, manual, copy].map(row => Array.from(row.keywords)),
    [['Travel', 'Landscape', 'Travel'], ['Travel'], []]);
  assert.deepEqual([photo, manual, copy].map(row => Array.from(row.collections)),
    [['Prints', 'Portfolio', 'Prints'], ['Portfolio'], []]);
  assert.equal(video.video_duration, 12.5);
  assert.equal(reset1970.capture_time, '1970-01-01T00:00');
  assert.equal(reset1904.capture_time, '1904-01-01T00:00');
  assert.deepEqual(rows.map(r => [r.file_extension, r.file_size_bytes, r.source_file_id, r.last_export_time]), [
    ['DNG', 5000000123n, 21n, '2001-01-01T00:00:02.250Z'],
    ['DNG', 5000000123n, 21n, null],
    [null, null, null, null],
    [null, null, null, null],
    ['MOV', null, 23n, null],
    [null, null, 9223372036854775807n, null],
    [null, null, null, null],
    ['CR3', 9007199254740993n, 4294967317n, '2001-01-02T00:00:00.750Z'],
  ]);
  assert.deepEqual([photo.orientation, photo.width, photo.height, photo.aspect_ratio, photo.megapixels],
    ['Portrait', 4000, 6000, 0.667, 24]);
  assert.deepEqual([copy.orientation, copy.width, copy.height, copy.aspect_ratio, copy.megapixels],
    ['Landscape', 6000, 4000, 1.5, 24]);
}

async function downloadExplorerCsv(page) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    clickChartAction(previewChart(page), 'Download underlying data as CSV'),
  ]);
  return readFile(await file.path());
}

async function snapshotBytes(page) {
  const file = await downloadSnapshot(page);
  return readFile(await file.path());
}

async function checkCatalogDecisions(dir, importFile) {
  const provider = '079B617D-AB79-4FD3-9BED-47C2A9FC017F';
  const identify = id => `INSERT INTO Adobe_variablesTable VALUES ('Adobe_storeProviderID', '${id}');`;
  const original = join(dir, 'Archive.lrcat');
  const updated = join(dir, 'Renamed.lrcat');
  const other = join(dir, 'other', 'Archive.lrcat');
  await mkdir(join(dir, 'other'));
  await createCatalog(original, identify(provider));
  await createCatalog(other, identify('2A7E0F56-1A7D-4042-9C51-4CBF94874583'));
  await createCatalog(updated, identify(provider.toLowerCase()) + `
    INSERT INTO Adobe_images (id_local, captureTime, fileFormat)
      VALUES (101, '2025-01-01', 'RAW'), (102, '2025-01-02', 'RAW');
    INSERT INTO AgInternedExifCameraSN VALUES (34, 'Other Body');
    INSERT INTO AgHarvestedExifMetadata (image, cameraModelRef, cameraSNRef, lensRef)
      VALUES (101, 31, 32, 33), (102, 31, 34, 33);
  `);

  const page = await importFile(original);
  const panel = page.getByRole('region', { name: 'Lenses', exact: true });
  const profiles = async () => (await readWorkspace(page)).lensProfiles;
  async function openLenses(file) {
    if (file) {
      await selectFile(page, file);
      await page.getByRole('dialog', { name: 'Import Lightroom Catalog or Snapshot' }).waitFor({ state: 'hidden' });
    }
    await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    await page.getByRole('group', { name: 'Rule category' }).getByRole('button', { name: 'Lenses', exact: true }).click();
  }
  async function saveModel(model) {
    await panel.getByLabel('Lens model', { exact: true }).fill(model);
    await panel.getByRole('button', { name: 'Save decision', exact: true }).click();
    await panel.getByRole('button', { name: 'Undo', exact: true, disabled: false }).waitFor();
  }
  async function checkDecision(model, count) {
    await panel.getByRole('button', { name: 'Decisions (1)' }).click();
    const row = panel.getByRole('row').filter({ hasText: model });
    await row.getByRole('cell', { name: String(count), exact: true }).waitFor();
    assert.match(await row.innerText(), /Test Body · All dates/);
  }

  await openLenses();
  await panel.getByRole('button', { name: 'Review Fixture Lens · Fixture Camera' }).click();
  await saveModel('Studio prime');
  await checkDecision('Studio prime', 1);
  const saved = await profiles();
  assert.equal(saved.length, 1);
  assert.match(saved[0].catalogId, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(await readWorkspace(page)).toUpperCase().includes(provider));

  // Same name and rows, but an unrelated catalog. A rename of the original
  // must still match, including new photos only on the saved camera body.
  await openLenses(other);
  await panel.getByRole('button', { name: 'Decisions (0)' }).waitFor();
  await openLenses(updated);
  await checkDecision('Studio prime', 2);
  const bytes = await snapshotBytes(page);
  assert.ok(!bytes.toString('latin1').toUpperCase().includes(provider));
  assert.ok(!bytes.includes('Studio prime'));
  assert.notEqual(createHash('sha256').update(bytes).digest('hex'), saved[0].snapshotId);
  await page.reload();
  await checkDecision('Studio prime', 2);
  await openLenses({ name: 'Transferred.lrstat', mimeType: 'application/octet-stream', buffer: bytes });
  await checkDecision('Studio prime', 2);
  assert.deepEqual(await profiles(), saved, 'opening another scan must not write a copy');
  await panel.getByRole('button', { name: /^Edit Fixture Lens/ }).click();
  await saveModel('Updated prime');
  await openLenses(original);
  await checkDecision('Updated prime', 1);
  const edited = await profiles();
  assert.equal(edited.length, 1);
  assert.equal(edited[0].catalogId, saved[0].catalogId);
  assert.equal(edited[0].decisions[0].id, saved[0].decisions[0].id);
  await page.close();
}

async function checkCatalog(page, {
  source = 'Lightroom import', scanAt, hasHistory = true, hasXmp = true, hasMaskTypes = true, hasSavedTools = true,
} = {}) {
  await page.getByText('29 Feb 1948 – 31 Dec 2024', { exact: true }).waitFor();
  const tileFor = label => page.locator('.kpi-card').filter({ has: page.getByText(label, { exact: true }) });
  const kpi = label => tileFor(label).locator('.kpi-value').innerText();
  assert.equal(await kpi('Total Shots'), '3');
  assert.equal(await kpi('Picked'), '1');
  await tileFor('Edit time').getByText(hasHistory ? '1 Jan 2001' : 'No edit history', { exact: true }).waitFor();
  assert.equal(await kpi('Edit time'), hasHistory ? '1m 30s' : '—');
  const coverage = page.getByRole('region', { name: 'Data completeness' });
  const tile = (panel, name) => panel.locator('.catalog-info-item')
    .filter({ has: page.getByText(name, { exact: true }) });
  const valueFor = (panel, name) => tile(panel, name).locator('.catalog-info-value');
  const detailFor = (panel, name) => tile(panel, name).locator('.catalog-info-sub');
  await coverage.scrollIntoViewIfNeeded();
  await coverage.getByText('3 selected photos · Tiny.lrcat', { exact: true }).waitFor();
  for (const [name, share, detail] of [
    ['Capture day and time', '66.7%', '2 timed · 3 dated'],
    ['Camera model', '66.7%', '2 known · 1 missing'],
    ['Lens', '33.3%', '1 known · 2 missing'],
    ['Focal length', '66.7%', '2 known · 1 missing'],
    ['35 mm equivalent', '33.3%', '1 known · 2 missing'],
    ['Aperture', '66.7%', '2 known · 1 missing'],
    ['Shutter speed', '66.7%', '2 known · 1 missing'],
    ['GPS coordinates', '66.7%', '2 known · 1 missing'],
    ['Exposure compensation', hasXmp ? '66.7%' : '0%', hasXmp ? '2 known · 1 missing' : '0 known · 3 missing'],
    ['Estimated edit time', hasHistory ? '33.3%' : '0%', `${hasHistory ? '1 photo' : '0 photos'} · ≤2 min gaps`],
    ['Recorded source size', '100%', '2 of 2 files · 9.01 PB'],
  ]) {
    await valueFor(coverage, name).getByText(share, { exact: true }).waitFor();
    await detailFor(coverage, name).getByText(detail, { exact: true }).waitFor();
  }
  if (source === 'Lightroom import' && hasHistory && hasXmp && scanAt === undefined) {
    const gps = tile(coverage, 'GPS coordinates');
    const link = gps.getByRole('link', { name: 'GPS coordinates' });
    await link.hover();
    assert.equal(await link.evaluate(el => getComputedStyle(el).textDecorationLine), 'none');
    // The value and subtext lie inside the tile's click target.
    const bounds = await gps.boundingBox();
    await gps.click({ position: { x: 20, y: bounds.height - 10 } });
    await page.waitForURL('**/#/travel');
    await page.getByRole('link', { name: 'Overview', exact: true }).click();
  }
  await coverage.getByRole('button', { name: 'Catalog Info' }).click();
  const info = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  await info.getByText('Tiny.lrcat', { exact: true }).waitFor();
  await info.getByText('Database version test-schema', { exact: true }).waitFor();
  await info.getByText('5 photos · 3 videos', { exact: true }).waitFor();
  const scanDate = valueFor(info, 'Catalog Scan Date').locator('time');
  await scanDate.waitFor();
  const recordedScanAt = await scanDate.getAttribute('datetime');
  assert.ok(Number.isFinite(Date.parse(recordedScanAt)));
  if (scanAt !== undefined) assert.equal(recordedScanAt, scanAt);
  await detailFor(info, 'Catalog Scan Date').getByText(source, { exact: true }).waitFor();
  await detailFor(info, 'Scan Time').getByText(/^[\d,]+ items\/s$/).waitFor();
  await valueFor(info, 'Included Locations').getByText('2', { exact: true }).waitFor();
  await info.getByText('50.0% filled by LRStat · 6 unnamed', { exact: true }).waitFor();
  await info.getByText(hasXmp ? '25.0% of items · 50.0% with altitude' : '25.0% of items · 0% with altitude',
    { exact: true }).waitFor();
  // Two distinct measured files, including the fixture's 64-bit byte count.
  await valueFor(info, 'Recorded Source Size').getByText('9.01 PB', { exact: true }).waitFor();
  await info.getByText('Median 4.50 PB per file', { exact: true }).waitFor();
  await info.getByText(/^[\d,.]+ MB\/s scan rate$/).waitFor();
  await valueFor(info, 'Item Stats').getByText('48 megapixels', { exact: true }).waitFor();
  await detailFor(info, 'Item Stats').getByText('12.5s of video', { exact: true }).waitFor();
  await valueFor(info, 'Editing Time').getByText(hasHistory ? '1m 30s' : 'Unavailable', { exact: true }).waitFor();
  if (hasHistory) {
    await detailFor(info, 'Editing Time').getByText('8 actions in Develop', { exact: true }).waitFor();
    assert.match(await valueFor(info, 'Editing Time').getAttribute('title'), /2-minute maximum gap/);
  }
  assert.deepEqual(await info.locator('.catalog-info-label').allTextContents(), [
    'Catalog File', 'Catalog Scan Date', 'Catalog Size', 'Snapshot Size', 'Items', 'Recorded Source Size',
    'Scan Time', 'File-reader Bytes', 'With GPS', 'Included Locations', 'Item Stats', 'Editing Time',
  ]);
  assert.equal(await info.locator('details').count(), 0);

  if (source === 'Lightroom import' && hasHistory && hasXmp) {
    const desktop = page.viewportSize();
    for (const viewport of [desktop, { width: 590, height: 720 }, { width: 320, height: 640 }]) {
      await page.setViewportSize(viewport);
      assert.ok(await info.evaluate(el => el.scrollWidth <= el.clientWidth + 1),
        `Catalog Info fits ${viewport.width}px`);
      const wrapped = await info.locator('.catalog-info-sub').evaluateAll(subtitles => subtitles.flatMap(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set(Array.from(range.getClientRects(), rect => rect.top)).size > 1 ? [el.textContent] : [];
      }));
      assert.deepEqual(wrapped, [], `Catalog Info subtexts at ${viewport.width}px`);
    }
    await info.getByRole('button', { name: 'Close', exact: true }).scrollIntoViewIfNeeded();
    assert.ok(await info.getByRole('button', { name: 'Close', exact: true }).isVisible());
    await page.setViewportSize(desktop);
  }
  await info.getByRole('button', { name: 'Close', exact: true }).click();
  const bytes = await snapshotBytes(page);
  const csvRows = async () => {
    const csv = await downloadExplorerCsv(page);
    return csv.toString().trim().split(/\r?\n/);
  };
  const header = 'x_value,series,metric_value,row_count,count_unit,eligible_count,denominator_count,denominator_scope';

  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const media = summary => bar.getByRole('button', { name: `Media: ${summary}`, exact: true });
  const reset = bar.getByRole('button', { name: 'Reset all filters' });
  const summary = bar.locator('.filter-summary-count');
  const menu = page.getByRole('dialog', { name: 'Media filter' });
  const clockName = /^Include videos with possible clock resets/;
  const clock = menu.getByRole('checkbox', { name: clockName });
  const copiesName = /^Include virtual copies/;
  const copies = menu.getByRole('checkbox', { name: copiesName });
  const apply = menu.getByRole('button', { name: 'Apply', exact: true });
  const videos = page.locator('.kpi-card').filter({ hasText: 'Total Videos' });
  await media('Photos only').click();
  await copies.waitFor();
  assert.equal(await copies.isChecked(), false);
  assert.equal(await clock.count(), 0);
  await menu.getByRole('radio', { name: /^Videos only/ }).check();
  await menu.getByRole('checkbox', { name: /^Include videos with possible clock resets.* 2$/ }).waitFor();
  await menu.getByRole('checkbox', { name: 'Include virtual copies 0', exact: true }).waitFor();
  assert.equal(await clock.isChecked(), false);
  await menu.getByText('1 matching', { exact: true }).waitFor();
  await apply.click();
  await videos.getByText('1', { exact: true }).waitFor();
  await videos.getByText('1 Jan 2025', { exact: true }).waitFor();
  await valueFor(coverage, 'Estimated edit time').getByText('Photos only', { exact: true }).waitFor();
  await coverage.getByText('1 selected video · Tiny.lrcat', { exact: true }).waitFor();
  await valueFor(coverage, 'GPS coordinates').getByText('0%', { exact: true }).waitFor();
  await valueFor(coverage, 'Camera model').getByText('0%', { exact: true }).waitFor();
  await valueFor(coverage, 'Shutter speed').getByText('0%', { exact: true }).waitFor();
  await coverage.getByRole('button', { name: 'Catalog Info' }).click();
  await valueFor(info, 'Included Locations').getByText('2', { exact: true }).waitFor();
  await info.getByRole('button', { name: 'Close', exact: true }).click();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await summary.filter({ hasText: '1 of 1 video (100%)' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/overview?media=v');

  await media('Videos only').click();
  await clock.check();
  await menu.getByText('3 matching', { exact: true }).waitFor();
  assert.equal(await summary.textContent(), '1 of 1 video (100%)');
  assert.equal(await videos.locator('.kpi-sub').textContent(), '1 Jan 2025');
  assert.equal(new URL(page.url()).hash, '#/overview?media=v');
  await apply.click();
  await videos.getByText('3', { exact: true }).waitFor();
  await videos.getByText('1 Jan 1904 – 1 Jan 2025', { exact: true }).waitFor();
  await summary.filter({ hasText: '3 of 3 videos (100%)' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/overview?media=v&resets=1');
  assert.equal(await bar.getByRole('checkbox', { name: clockName }).count(), 0);
  assert.equal(await bar.getByRole('checkbox', { name: copiesName }).count(), 0);

  await clickChartAction(chartCard(page, 'Videos per Year by Camera Model'), 'Open Videos per Year by Camera Model in Chart Explorer');
  assert.deepEqual(await csvRows(), [
    header,
    '"1904","Unknown",1,1,videos,,,',
    '"1970","Unknown",1,1,videos,,,',
    '"2025","Unknown",1,1,videos,,,',
  ]);
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await videos.getByText('1 Jan 1904 – 1 Jan 2025', { exact: true }).waitFor();

  await media('Videos only · Clock resets').click();
  await menu.getByRole('radio', { name: /^Photos \+ Videos/ }).check();
  await menu.getByRole('checkbox', { name: 'Include virtual copies 1', exact: true }).waitFor();
  await menu.getByText('6 matching', { exact: true }).waitFor();
  await copies.check();
  await menu.getByText('7 matching', { exact: true }).waitFor();
  await apply.click();
  await page.locator('.kpi-card').filter({ hasText: 'Total Items' }).getByText('7', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Catalog info for Tiny.lrcat', exact: true }).click();
  assert.equal(await valueFor(info, 'Items').innerText(), '8');
  await info.getByRole('button', { name: 'Close dialog' }).click();
  await summary.filter({ hasText: '7 of 7 items (100%)' }).waitFor();
  if (hasHistory) {
    await detailFor(coverage, 'Estimated edit time').getByText(/ of 4 photos · ≤2 min gaps$/).waitFor();
  }
  assert.equal(new URL(page.url()).hash, '#/overview?media=all&resets=1');
  await reset.click();

  // Include the scan, which has no camera. The copy, videos and invalid
  // capture stay outside the default population.
  await page.getByRole('link', { name: 'Chart Explorer', exact: true }).click();
  if (hasMaskTypes) {
    await selectPreset(page, 'Saved Mask Types');
    await page.getByText(/Each item counts once per saved type/).waitFor();
    assert.deepEqual(await csvRows(), [
      header,
      ...['Objects', 'Sky', 'Subject', 'Unknown'].map(label => `"${label}","Total",1,1,mask type assignments,,,`),
    ]);
    await bar.getByRole('button', { name: 'Edits: All edits', exact: true }).click();
    const edits = page.getByRole('dialog', { name: 'Edits filter' });
    const aiMasks = edits.getByRole('group', { name: 'AI Masks', exact: true });
    const disclosure = aiMasks.getByRole('button', { name: 'AI Masks', exact: true, expanded: false });
    const sky = aiMasks.getByRole('checkbox', { name: 'Sky Mask 1', exact: true });
    await disclosure.waitFor();
    assert.equal(await sky.count(), 0);
    await disclosure.click();
    await sky.check();
    await edits.getByText('1 matching', { exact: true }).waitFor();
    await edits.getByRole('button', { name: 'Apply', exact: true }).click();
    await bar.getByRole('button', { name: 'Edits: Sky Mask', exact: true }).waitFor();
    assert.deepEqual(await csvRows(), [
      header,
      ...['Sky', 'Subject'].map(label => `"${label}","Total",1,1,mask type assignments,,,`),
    ]);
    await reset.click();
  }
  if (hasSavedTools) {
    const knownLabels = ['Global Blue Hue', 'Global Exposure', 'Global Texture', 'Local Texture'];
    await selectPreset(page, 'Saved Develop Tools');
    await page.getByRole('tab', { name: 'All Tools', exact: true }).click();
    assert.deepEqual(await csvRows(), [
      header,
      ...[...knownLabels, 'Unknown'].map(label => `"${label}","Total",1,1,saved tool assignments,,,`),
    ]);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await bar.getByRole('button', { name: 'Edits: All edits', exact: true }).click();
    const edits = page.getByRole('dialog', { name: 'Edits filter' });
    const basic = edits.getByRole('group', { name: 'Basic (Global)', exact: true });
    await basic.getByRole('button', { name: 'Basic (Global)', exact: true, expanded: true }).waitFor();
    await basic.getByRole('checkbox', { name: 'Global Exposure 1', exact: true }).check();
    await edits.getByRole('button', { name: 'Apply', exact: true }).click();
    await bar.getByRole('button', { name: 'Edits: Global Exposure', exact: true }).waitFor();
    assert.deepEqual(await csvRows(), [
      header,
      ...knownLabels.map(label => `"${label}","Total",1,1,saved tool assignments,,,`),
    ]);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await reset.click();
  }
  await selectPreset(page, 'Camera Models / Year (100%)');
  await page.getByRole('checkbox', { name: 'Hide Unknown / Empty' }).uncheck();
  // Each year contains one model. CSV follows the visible stack scale
  // and retains the actual population even when both shares are 100%.
  assert.deepEqual(await csvRows(), [
    header,
    '"1948","Unknown",100,1,photos,,1,within_year',
    '"2024","Fixture Camera",100,2,photos,,2,within_year',
  ]);
  const scale = page.getByRole('group', { name: 'Stack scale' });
  await scale.getByRole('button', { name: 'Count', exact: true }).click();
  assert.deepEqual(await csvRows(), [
    header,
    '"1948","Unknown",1,1,photos,,,',
    '"2024","Fixture Camera",2,2,photos,,,',
  ]);
  await scale.getByRole('button', { name: '100%', exact: true }).click();
  return { bytes, scanAt: recordedScanAt };
}

test('a read-only Lightroom catalog survives import, cache restore and snapshot transfer', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lrstat-ingestion-'));
  let browser, server;
  t.after(async () => {
    await browser?.close();
    await server?.close();
    await rm(dir, { recursive: true, force: true });
  });
  const catalog = join(dir, 'Tiny.lrcat');
  await createCatalog(catalog);
  const hash = async () => createHash('sha256').update(await readFile(catalog)).digest('hex');
  const before = await hash();
  server = await createServer({
    cacheDir: join(dir, 'vite-cache'),
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
  const errors = [];
  async function importFile(path, recover = false) {
    const page = await browser.newPage({ serviceWorkers: 'block', locale: 'en-GB' });
    page.on('pageerror', error => errors.push(error.message));
    await page.context().route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      errors.push(`Unexpected external request to ${url.href}`);
      return route.abort();
    });
    const scans = [];
    page.on('worker', worker => {
      if (worker.url().includes('lrcatWorker')) scans.push(worker.url());
    });
    if (path === catalog && !recover) {
      await page.addInitScript(() => { delete HTMLDialogElement.prototype.closedBy; });
    }
    await page.goto(origin);
    if (recover) {
      await page.locator('.welcome-actions').waitFor();
      await page.waitForFunction(() => !!localStorage.getItem('lrstat.workspace.v1'));
      await page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem('lrstat.workspace.v1'));
        saved.cleanupRules.camera.regexes.push({
          id: 'bad', pattern: '(?=Fixture)', replacement: 'X', enabled: true,
        });
        localStorage.setItem('lrstat.workspace.v1', JSON.stringify(saved));
      });
      await page.reload();
    }
    await page.getByRole('button', { name: 'Import .lrcat or Open .lrstat' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import Lightroom Catalog or Snapshot' });
    if (path === catalog && !recover) {
      await page.evaluate(() => {
        const post = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (...args) {
          if (args[0]?.type !== 'ingest') return post.apply(this, args);
          window.resumeScan = () => post.apply(this, args);
          window.reportScan = progress => this.dispatchEvent(new MessageEvent('message', {
            data: { type: 'progress', progress },
          }));
        };
      });
    }
    await dialog.locator('input[type=file]').setInputFiles(path);
    if (path === catalog && !recover) {
      await Promise.all([
        dialog.getByRole('heading', { name: 'Importing Lightroom Catalog' }).waitFor(),
        page.waitForFunction(() => typeof window.resumeScan === 'function'),
      ]);
      assert.equal(await dialog.locator('[aria-current="step"]').innerText(), 'Opening Lightroom catalog');
      await dialog.evaluate(el => {
        const { left, top } = el.getBoundingClientRect();
        for (const type of ['pointerdown', 'pointerup']) {
          el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: left - 1, clientY: top }));
        }
      });
      assert.equal(await dialog.isVisible(), true, 'an active import ignores backdrop dismissal');
      const desktop = page.viewportSize();
      await page.setViewportSize({ width: 375, height: 720 });
      const sampleProgress = {
        stage: 'querying_photos',
        percent: 25,
        message: 'Reading photo and video metadata, including XMP…',
        rowsProcessed: 25000,
        totalRows: 100000,
        scanElapsedMs: 10000,
        editEstimate: { seconds: 3810, photos: 142 },
        scanStats: { photoCount: 23800, videoCount: 1200, withGpsCount: 9975 },
      };
      await page.evaluate(progress => window.reportScan(progress), sampleProgress);
      const meter = dialog.getByRole('progressbar', { name: 'Catalog scan progress' });
      await dialog.getByText('About 30 sec left to scan', { exact: true }).waitFor();
      assert.equal(await meter.getAttribute('value'), '25');
      assert.equal(await dialog.locator('.import-edit-estimate').innerText(), 'Estimated editing so far · 1h 4m across 142 photos');
      assert.equal(await dialog.locator('[aria-current="step"]').innerText(), 'Scanning photos and videos');
      assert.ok(await dialog.getByText('25,000 of 100,000 items scanned').isVisible());
      assert.deepEqual(await dialog.locator('.import-scan-stats dd').allTextContents(), ['23,800', '1,200', '9,975']);
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'import fits a 375px viewport');
      await page.evaluate(progress => window.reportScan(progress), {
        ...sampleProgress,
        stage: 'building_parquet',
        percent: null,
        message: 'Compressing the .lrstat snapshot…',
        totalRows: 25000,
      });
      await dialog.getByText('Compressing the .lrstat snapshot…', { exact: true }).waitFor();
      assert.equal(await dialog.getByRole('progressbar', { name: 'Import progress' }).getAttribute('value'), null);
      assert.equal(await dialog.getByText('About 30 sec left to scan', { exact: true }).count(), 0);
      await page.setViewportSize(desktop);
      await page.evaluate(() => window.resumeScan());
    }
    if (recover) {
      const retry = page.getByRole('button', { name: 'Open temporarily' });
      await retry.waitFor();
      assert.equal(scans.length, 0, 'detect unusable saved patterns before reading Lightroom');
      await retry.click();
      await page.getByRole('button', { name: 'Save recovered workspace' }).waitFor();
      assert.equal(scans.length, 1, 'scan the selected catalog once');
    }
    const error = dialog.locator('.error-banner');
    await page.locator('.brand-catalog-name').or(error).waitFor();
    if (await error.isVisible()) assert.fail(await error.innerText());
    return page;
  }

  const page = await importFile(catalog);
  const { bytes, scanAt } = await checkCatalog(page);
  checkSnapshot(bytes);
  await page.reload();
  await page.getByRole('checkbox', { name: 'Hide Unknown / Empty' }).waitFor();
  assert.equal(await page.getByRole('checkbox', { name: 'Hide Unknown / Empty' }).isChecked(), false);
  await page.getByRole('link', { name: 'Overview' }).click();
  assert.deepEqual((await checkCatalog(page, { source: 'Loaded from browser cache', scanAt })).bytes, bytes);
  await page.close();

  // A fresh browser context cannot reuse Chrome's cached snapshot.
  const snapshot = join(dir, 'Transferred.lrstat');
  await writeFile(snapshot, bytes);
  const fresh = await importFile(snapshot);
  assert.deepEqual((await checkCatalog(fresh, { source: 'Snapshot file', scanAt })).bytes, bytes);
  await fresh.getByRole('link', { name: 'Overview', exact: true }).click();
  const coverage = chartCard(fresh, 'Data completeness');
  await chooseChartView(coverage, 'Edit Time');
  const cuts = coverage.getByRole('table', { name: 'Estimated Edit Time', exact: true });
  await cuts.waitFor();
  assert.deepEqual(await cuts.locator('tbody tr').nth(1).locator('td').allTextContents(), ['1m 30s', '1m 30s', '1', '2']);
  const sortCutoff = cuts.getByRole('button', { name: 'Sort by Max gap' });
  await sortCutoff.press('Enter');
  await sortCutoff.press('Enter');
  assert.deepEqual(await cuts.getByRole('rowheader').allTextContents(), ['300 s', '120 s', '60 s']);
  await cuts.getByRole('button', { name: 'Filter Estimated total', exact: true }).press('Enter');
  const totalFilter = fresh.getByRole('searchbox', { name: 'Filter Estimated total' });
  await totalFilter.fill('>= 90');
  await totalFilter.press('Enter');
  await cuts.getByRole('rowheader', { name: '120 s', exact: true }).waitFor();
  await cuts.getByRole('rowheader', { name: '60 s', exact: true }).waitFor({ state: 'hidden' });
  await fresh.getByRole('link', { name: 'Gear & Optics' }).click();
  const modes = fresh.getByRole('group', { name: 'Exposure compensation view' });
  await fresh.getByText('Share within each capture year · 2 of 3 entries with both readings').waitFor();
  await modes.getByRole('button', { name: 'Program' }).click();
  await fresh.getByText('Share within each exposure program · 1 of 3 entries with both readings').waitFor();
  await modes.getByRole('button', { name: 'Metering' }).click();
  await fresh.getByText('Share within each metering mode · 2 of 3 entries with both readings').waitFor();
  await clickChartAction(chartCard(fresh, 'Exposure Compensation at Capture'), 'Open Exposure Compensation at Capture in Chart Explorer');
  const exposureViewport = fresh.viewportSize();
  await fresh.setViewportSize({ ...exposureViewport, width: 390 });
  await previewChart(fresh).getByRole('button', { name: 'Chart actions', exact: true }).waitFor();
  const csv = await downloadExplorerCsv(fresh);
  assert.match(csv.toString(), /"Center-weighted average","Positive EV",100,1,photos/);
  assert.match(csv.toString(), /"Pattern","Negative EV",100,1,photos/);
  await fresh.setViewportSize(exposureViewport);
  await fresh.goBack();
  await modes.locator('button[aria-pressed="true"]').filter({ hasText: 'Metering' }).waitFor();
  await fresh.getByRole('link', { name: 'Develop & AI' }).click();
  await fresh.getByRole('heading', { name: 'Saved Develop Tools', exact: true }).waitFor();
  await fresh.getByText('2 of 3 still photos fully read', { exact: false }).waitFor();
  const tools = chartCard(fresh, 'Recorded Develop Tool Use by Capture Year');
  const times = chartCard(fresh, 'Estimated Edit Time');
  assert.deepEqual(await chartViewLabels(tools), ['Chart', 'Table']);
  assert.deepEqual(await chartViewLabels(times), ['Edit year', 'Capture year', 'Table']);
  await selectedChartView(times, 'Edit year').waitFor();
  const readAnnualPlot = async year => {
    const host = await times.locator('.chart-host').elementHandle();
    try {
      const result = await fresh.waitForFunction(async ({ host, year }) => {
        const { echarts } = await import('/src/lib/echartsCore.ts');
        const option = echarts.getInstanceByDom(host)?.getOption();
        const years = option?.xAxis[0].data;
        const dataIndex = years?.indexOf(year) ?? -1;
        if (dataIndex < 0) return false;
        return {
          years, series: option.series[0].name, totalMinutes: option.series[0].data[dataIndex],
          tooltip: option.tooltip[0].formatter({ dataIndex }),
        };
      }, { host, year });
      try { return await result.jsonValue(); } finally { await result.dispose(); }
    } finally {
      await host.dispose();
    }
  };
  assert.deepEqual(await readAnnualPlot('2001'), {
    years: ['2001'], series: 'Total edit time', totalMinutes: 1.5,
    tooltip: '<b>2001 edit year (UTC)</b><br>1m 30s total<br>1m 30s median per measured photo<br>1 photo with an estimate',
  });
  await chooseChartView(tools, 'Table');
  const toolTable = fresh.getByRole('table', { name: 'Recorded Develop Tool Use by Capture Year' });
  await toolTable.getByRole('button', { name: 'Sort by Exposure', exact: true }).waitFor();
  assert.equal(await toolTable.getByText('Sharpening').count(), 0);
  const exposureFilter = toolTable.getByRole('button', { name: /^Filter Exposure/ });
  await exposureFilter.press('Enter');
  const exposureInput = fresh.getByRole('searchbox', { name: 'Filter Exposure' });
  await exposureInput.and(fresh.locator(':focus')).waitFor();
  await exposureInput.fill('> 100%');
  await exposureInput.press('Enter');
  await toolTable.getByText('No rows match the column filters.').waitFor();
  await exposureFilter.and(fresh.locator(':focus')).waitFor();
  await fresh.getByRole('checkbox', { name: 'Include likely batches' }).check();
  await toolTable.getByRole('button', { name: 'Sort by Sharpening', exact: true }).waitFor();
  assert.equal(await exposureFilter.getAttribute('aria-label'), 'Filter Exposure');
  assert.ok(await toolTable.getByRole('rowheader').count());
  await chooseChartView(times, 'Capture year');
  await times.getByText('Total by capture year.').waitFor();
  assert.deepEqual(await readAnnualPlot('2024'), {
    years: ['1948', '2024'], series: 'Total edit time', totalMinutes: 1.5,
    tooltip: '<b>2024 capture year</b><br>1m 30s total<br>1m 30s median per measured photo<br>1 of 2 photos with an estimate',
  });
  await chooseChartView(times, 'Table');
  const years = fresh.getByRole('table', { name: 'Edit time by capture year', exact: true });
  await years.waitFor();
  assert.deepEqual(await years.locator('tbody tr').first().locator('td').allTextContents(), ['—', '—', '0 / 1']);
  assert.deepEqual(await years.locator('tbody tr').last().locator('td').allTextContents(), ['1m 30s', '1m 30s', '1 / 2']);
  await years.getByRole('button', { name: 'Filter Photos with an estimate', exact: true }).press('Enter');
  const measuredFilter = fresh.getByRole('searchbox', { name: 'Filter Photos with an estimate' });
  await measuredFilter.fill('1');
  await measuredFilter.press('Enter');
  assert.deepEqual(await years.locator('tbody td').allTextContents(), ['1m 30s', '1m 30s', '1 / 2']);
  assert.equal(await years.locator('caption').count(), 0);
  const editAction = 'Open edit time by edit year in Chart Explorer';
  const captureAction = 'Open edit time by capture year in Chart Explorer';
  for (const [view, action, dimension, year] of [
    ['Edit year', editAction, 'Edit Year (UTC)', '2001'], ['Capture year', captureAction, 'Capture Year', '2024'],
  ]) {
    await chooseChartView(times, view);
    await clickChartAction(times, action);
    const explorer = chartCard(fresh, `Total Edit Time by ${dimension}`);
    await clickChartAction(explorer, 'Show underlying data table');
    const data = fresh.getByRole('table', { name: 'Underlying data', exact: true });
    const measured = data.locator('tbody tr').filter({ has: fresh.getByText(year, { exact: true }) });
    await measured.getByText('1m 30s', { exact: true }).waitFor({ timeout: 10000 });
    await fresh.goBack();
  }
  await fresh.goto(new URL('#/develop?d=1948-01-01..1948-12-31', fresh.url()).href);
  await chooseChartView(times, 'Edit year');
  await times.getByText('No recorded gaps between eligible tool actions.', { exact: true }).waitFor();
  assert.equal(await times.getByRole('button', { name: editAction, exact: true }).count(), 0);
  await chooseChartView(times, 'Capture year');
  await times.getByText('No edit time estimates for dated photos.', { exact: true }).waitFor();
  assert.equal(await times.getByRole('button', { name: captureAction, exact: true }).count(), 0);
  await fresh.close();
  const modernRows = tableFromIPC(readParquet(bytes).intoIPCStream());
  const beforeEditYear = modernRows.select(modernRows.schema.fields.map(field => field.name).filter(name =>
    name !== 'develop_history_edit_years'));
  const beforeEditYearPath = join(dir, 'Before-Edit-Year.lrstat');
  await writeFile(beforeEditYearPath, writeParquet(Table.fromIPCStream(tableToIPC(beforeEditYear, 'stream'))));
  const beforeEditYearPage = await importFile(beforeEditYearPath);
  await beforeEditYearPage.getByRole('link', { name: 'Develop & AI' }).click();
  const legacyTimes = chartCard(beforeEditYearPage, 'Estimated Edit Time');
  await selectedChartView(legacyTimes, 'Capture year').waitFor();
  await legacyTimes.locator('.chart-host canvas').first().waitFor();
  assert.ok(await legacyTimes.getByRole('button', { name: captureAction, exact: true }).isEnabled());
  await chooseChartView(legacyTimes, 'Edit year');
  await legacyTimes.getByRole('status').getByText('Reimport the Lightroom catalog to add estimates by edit year.').waitFor();
  assert.equal(await legacyTimes.locator('.chart-host').count(), 0);
  assert.equal(await legacyTimes.getByRole('button', { name: editAction, exact: true }).count(), 0);
  await chooseChartView(legacyTimes, 'Table');
  await legacyTimes.getByRole('table', { name: 'Edit time by capture year' }).getByRole('rowheader', { name: '2024' }).waitFor();
  await beforeEditYearPage.close();
  const oldRows = modernRows.select(modernRows.schema.fields.map(field => field.name).filter(name =>
    !name.startsWith('xmp_') && !name.startsWith('develop_history_') && !name.startsWith('saved_develop_') &&
    !['location_source', 'source_file_id', 'file_size_bytes', 'activity_hours', 'last_export_time',
      'develop_tool_hours', 'width', 'height', 'video_duration', 'mask_type_bits'].includes(name)
  ));
  const oldPath = join(dir, 'Older.lrstat');
  await writeFile(oldPath, writeParquet(Table.fromIPCStream(tableToIPC(oldRows, 'stream'))));
  const older = await importFile(oldPath);
  const olderEditTime = older.locator('.kpi-card').filter({ has: older.getByText('Edit time', { exact: true }) });
  await olderEditTime.getByText('No edit history', { exact: true }).waitFor();
  assert.equal(await olderEditTime.locator('.kpi-value').innerText(), '—');
  const olderCoverage = older.getByRole('region', { name: 'Data completeness' });
  await olderCoverage.scrollIntoViewIfNeeded();
  const noCoverage = olderCoverage.locator('.catalog-info-value').getByText('Unavailable', { exact: true });
  await noCoverage.nth(2).waitFor();
  assert.equal(await noCoverage.count(), 3, 'legacy exposure, timing and source sizes are unavailable');
  await olderCoverage.locator('.catalog-info-item').filter({ has: older.getByRole('link', {
    name: '35 mm equivalent', exact: true,
  }) }).getByText('33.3%', { exact: true }).waitFor();
  await chooseChartView(olderCoverage, 'Edit Time');
  await olderCoverage.getByText('Reimport the Lightroom catalog to add edit time estimates to this snapshot.', { exact: true }).waitFor();
  assert.equal(await olderCoverage.getByRole('table', { name: 'Estimated Edit Time', exact: true }).count(), 0);
  await olderCoverage.getByRole('button', { name: 'Catalog Info' }).click();
  const olderInfo = older.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  await olderInfo.getByText('Location sources unavailable', { exact: true }).waitFor();
  await olderInfo.getByText('Altitude unavailable', { exact: false }).waitFor();
  const olderScanDate = olderInfo.locator('.catalog-info-item').filter({ hasText: 'Catalog Scan Date' });
  await olderScanDate.getByText('Unavailable', { exact: true }).waitFor();
  await olderScanDate.getByText('Snapshot file', { exact: true }).waitFor();
  await olderInfo.locator('.catalog-info-item').filter({ hasText: 'Recorded Source Size' })
    .getByText('Unavailable', { exact: true }).waitFor();
  const olderStats = olderInfo.locator('.catalog-info-item').filter({ hasText: 'Item Stats' });
  await olderStats.getByText('48 megapixels', { exact: true }).waitFor();
  await olderStats.getByText('Video duration unavailable', { exact: true }).waitFor();
  await olderInfo.locator('.catalog-info-item').filter({ hasText: 'Editing Time' })
    .getByText('Unavailable', { exact: true }).waitFor();
  assert.equal(await olderInfo.getByText(/MB\/s scan rate/).count(), 0);
  await olderInfo.getByRole('button', { name: 'Close dialog' }).click();
  await older.getByRole('link', { name: 'Chart Explorer' }).click();
  await older.getByRole('searchbox', { name: 'Search presets' }).fill('calendar');
  await older.getByRole('button', { name: 'Activity Calendar', exact: true }).click();
  const calendar = older.getByRole('region', { name: 'Activity Calendar' });
  await calendar.locator('.activity-calendar-periods button strong').first().waitFor();
  const activities = calendar.getByRole('group', { name: 'Activity', exact: true });
  assert.deepEqual(await activities.locator('button:enabled').allTextContents(), ['Captures']);
  assert.deepEqual(await activities.locator('button:disabled').allTextContents(),
    ['Edits', 'Exports']);
  await calendar.getByText(/Reimport the Lightroom catalog to include unavailable activity measures/).waitFor();
  await older.close();

  const recovered = await importFile(catalog, true);
  checkSnapshot((await checkCatalog(recovered)).bytes);
  await recovered.close();

  const legacyDir = join(dir, 'legacy');
  await mkdir(legacyDir);
  const legacyCatalog = join(legacyDir, 'Tiny.lrcat');
  await createCatalog(legacyCatalog, `
    ALTER TABLE Adobe_libraryImageDevelopHistoryStep DROP COLUMN name;
    ALTER TABLE Adobe_imageDevelopSettings DROP COLUMN maskTypeStatus;
    ALTER TABLE Adobe_imageDevelopSettings DROP COLUMN text;
    DROP TABLE Adobe_AdditionalMetadata;
  `);
  const legacy = await importFile(legacyCatalog);
  const missingLegacyFields = { hasHistory: false, hasXmp: false, hasMaskTypes: false, hasSavedTools: false };
  checkSnapshot((await checkCatalog(legacy, missingLegacyFields)).bytes, missingLegacyFields);
  await legacy.close();

  const noXmpColumnCatalog = join(dir, 'NoXmpColumn.lrcat');
  await createCatalog(noXmpColumnCatalog, 'ALTER TABLE Adobe_AdditionalMetadata DROP COLUMN xmp');
  const noXmpColumn = await importFile(noXmpColumnCatalog);
  checkSnapshot(await snapshotBytes(noXmpColumn), { hasXmp: false });
  await noXmpColumn.close();
  for (const [stem, sourceSql, available] of [
    ['NoExportColumn', 'ALTER TABLE AgLibraryImageAttributes DROP COLUMN lastExportTimestamp', false],
    ['NoExportReadings', 'UPDATE AgLibraryImageAttributes SET lastExportTimestamp = NULL', true],
  ]) {
    const source = join(dir, stem + '.lrcat');
    const downloaded = join(dir, stem + '.lrstat');
    await createCatalog(source, sourceSql);
    const checkExportRate = async page => {
      const rows = await page.evaluate(async () => {
        const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
        const { createDefaultFilters } = await import('/src/lib/sqlQueryBuilder.ts');
        return duckdbEngine.queryExplorer({
          chartType: 'bar', xDim: 'file_format', yDim: 'month', breakdownDim: 'none',
          metric: 'recorded_export_rate', topN: 10, sortOrder: 'dim_asc', hideUnknown: false,
        }, createDefaultFilters());
      });
      assert.equal(rows.reduce((n, row) => n + row.row_count, 0), 3);
      for (const row of rows) {
        assert.equal(row.metric_val, available ? 0 : null);
        assert.equal(row.eligible_count ?? null, available ? 0 : null);
      }
    };
    const sourcePage = await importFile(source);
    await checkExportRate(sourcePage);
    const bytes = await snapshotBytes(sourcePage);
    const readings = tableFromIPC(readParquet(bytes).intoIPCStream()).getChild('last_export_time');
    assert.equal(readings !== null, available);
    if (readings) assert.ok([...readings].every(value => value === null));
    await writeFile(downloaded, bytes);
    await sourcePage.close();

    const restored = await importFile(downloaded);
    await checkExportRate(restored);
    await restored.close();
  }
  // Exercise more than a full decoder queue plus a partial final batch.
  // Adjacent packets use different BLOB keys, and some have no XMP row.
  const manyCatalog = join(dir, 'Many.lrcat');
  await createCatalog(manyCatalog, `
    WITH RECURSIVE ids(id) AS (VALUES(1000) UNION ALL SELECT id+1 FROM ids WHERE id < 2030)
    INSERT INTO Adobe_images (id_local, captureTime, fileFormat)
      SELECT id, '2024-02-29T12:00', 'RAW' FROM ids;
    INSERT INTO Adobe_AdditionalMetadata (image, xmp)
      SELECT i.id_local, x.xmp FROM Adobe_images i
      JOIN Adobe_AdditionalMetadata x ON x.image = CASE i.id_local % 3 WHEN 0 THEN 11 WHEN 1 THEN 13 END
      WHERE i.id_local BETWEEN 1000 AND 2030;
  `);
  const many = await importFile(manyCatalog);
  const manyBytes = await snapshotBytes(many);
  const manyRows = tableFromIPC(readParquet(manyBytes).intoIPCStream());
  const ids = new Set();
  for (const row of manyRows) {
    const id = Number(row.id);
    if (id < 1000 || id > 2030) continue;
    ids.add(id);
    assert.equal(row.xmp_exposure_bias_ev, [-0.75, 0, null][id % 3], `Exposure bias for image ${id}`);
  }
  assert.equal(manyRows.numRows, 1039);
  assert.equal(ids.size, 1031);
  await many.close();
  await checkCatalogDecisions(dir, importFile);
  assert.equal(await hash(), before);
  assert.deepEqual(errors, []);
});
