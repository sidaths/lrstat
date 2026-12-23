import { selectPreset } from './explorer-preset.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { tableFromIPC } from 'apache-arrow';
import { readParquet } from 'parquet-wasm/node';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import * as SQLite from '@journeyapps/wa-sqlite';
import SQLiteESMFactory from '@journeyapps/wa-sqlite/dist/wa-sqlite.mjs';
import { MemoryVFS } from '@journeyapps/wa-sqlite/src/examples/MemoryVFS.js';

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

function checkSnapshot(bytes, { hasHistory = true, hasXmp = true } = {}) {
  // Decode the download independently of the DuckDB connection used for
  // import. Counts alone would miss dropped, duplicated or truncated IDs.
  const table = tableFromIPC(readParquet(bytes).intoIPCStream());
  assert.equal(table.getChild('file_size_bytes').type.toString(), 'Int64');
  assert.equal(table.getChild('source_file_id').type.toString(), 'Int64');
  for (const name of ['importHash', 'sha256', 'lastPublishTimestamp']) {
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
      { epoch_hour: 271752, tool: 'masking', actions: 1 },
    ],
    [], [], [], null, null, null,
    [
      { epoch_hour: 271752, tool: 'local_exposure', actions: 1 },
      { epoch_hour: 271752, tool: 'local_temperature', actions: 1 },
    ],
  ] : rows.map(() => null));
  const history = row => Object.fromEntries(Object.entries(row.toJSON())
    .filter(([name]) => name.startsWith('develop_history_'))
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
      { tool: 'masking', individual_count: 1, batch_count: 0 },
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
  assert.deepEqual([Array.from(photo.keywords), Array.from(manual.keywords)], [['Landscape'], ['Travel']]);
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

async function download(page, name) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name, exact: true }).click(),
  ]);
  return readFile(await file.path());
}

async function checkCatalog(page) {
  await page.getByText('1948–2024', { exact: true }).waitFor();
  const kpi = label => page.locator('.kpi-card').filter({ hasText: label }).locator('.kpi-value').innerText();
  assert.equal(await kpi('Total Shots'), '3');
  assert.equal(await kpi('Picked'), '1');
  assert.equal(await kpi('Median ISO'), '250');
  await page.getByRole('button', { name: '8 items' }).click();
  const info = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  await info.getByText('Tiny.lrcat', { exact: true }).waitFor();
  await info.getByText('test-schema', { exact: true }).waitFor();
  await info.getByText('5 photos · 3 videos').waitFor();
  await info.getByRole('button', { name: 'Close', exact: true }).click();
  const bytes = await download(page, 'Download .lrstat snapshot');
  const csvRows = async () => {
    const csv = await download(page, 'Download underlying data as CSV');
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
  await videos.getByText('2025', { exact: true }).waitFor();
  await summary.filter({ hasText: '1 of 1 video (100%)' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/overview?media=v');

  await media('Videos only').click();
  await clock.check();
  await menu.getByText('3 matching', { exact: true }).waitFor();
  assert.equal(await summary.textContent(), '1 of 1 video (100%)');
  assert.equal(await videos.locator('.kpi-sub').textContent(), '2025');
  assert.equal(new URL(page.url()).hash, '#/overview?media=v');
  await apply.click();
  await videos.getByText('3', { exact: true }).waitFor();
  await videos.getByText('1904–2025', { exact: true }).waitFor();
  await summary.filter({ hasText: '3 of 3 videos (100%)' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/overview?media=v&resets=1');
  assert.equal(await bar.getByRole('checkbox', { name: clockName }).count(), 0);
  assert.equal(await bar.getByRole('checkbox', { name: copiesName }).count(), 0);

  await page.getByRole('button', { name: 'Open Videos per Year by Camera Model in Chart Explorer' }).click();
  assert.deepEqual(await csvRows(), [
    header,
    '"1904","Unknown",1,1,videos,,,',
    '"1970","Unknown",1,1,videos,,,',
    '"2025","Unknown",1,1,videos,,,',
  ]);
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await videos.getByText('1904–2025', { exact: true }).waitFor();

  await media('Videos only · Clock resets').click();
  await menu.getByRole('radio', { name: /^Photos \+ Videos/ }).check();
  await menu.getByRole('checkbox', { name: 'Include virtual copies 1', exact: true }).waitFor();
  await menu.getByText('6 matching', { exact: true }).waitFor();
  await copies.check();
  await menu.getByText('7 matching', { exact: true }).waitFor();
  await apply.click();
  await page.locator('.kpi-card').filter({ hasText: 'Total Items' }).getByText('7', { exact: true }).waitFor();
  await page.getByRole('button', { name: '8 items' }).waitFor();
  await summary.filter({ hasText: '7 of 7 items (100%)' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/overview?media=all&resets=1');
  await reset.click();

  // Include the scan, which has no camera. The copy, videos and invalid
  // capture stay outside the default population.
  await page.getByRole('link', { name: 'Chart Explorer', exact: true }).click();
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
  return bytes;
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
    optimizeDeps: { include: ['@maplibre/geojson-vt', '@maplibre/vt-pbf'] },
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
    await page.locator('.brand-title').or(error).waitFor();
    if (await error.isVisible()) assert.fail(await error.innerText());
    return page;
  }

  const page = await importFile(catalog);
  const bytes = await checkCatalog(page);
  checkSnapshot(bytes);
  await page.reload();
  await page.getByRole('checkbox', { name: 'Hide Unknown / Empty' }).waitFor();
  assert.equal(await page.getByRole('checkbox', { name: 'Hide Unknown / Empty' }).isChecked(), false);
  await page.getByRole('link', { name: 'Overview' }).click();
  assert.deepEqual(await checkCatalog(page), bytes);
  await page.close();

  // A fresh browser context cannot reuse Chrome's cached snapshot.
  const snapshot = join(dir, 'Transferred.lrstat');
  await writeFile(snapshot, bytes);
  const fresh = await importFile(snapshot);
  assert.deepEqual(await checkCatalog(fresh), bytes);
  await fresh.getByRole('link', { name: 'Gear & Optics' }).click();
  const modes = fresh.getByRole('group', { name: 'Exposure compensation view' });
  await fresh.getByText('Share within each capture year · 2 of 3 entries with both readings').waitFor();
  await modes.getByRole('button', { name: 'Program' }).click();
  await fresh.getByText('Share within each exposure program · 1 of 3 entries with both readings').waitFor();
  await modes.getByRole('button', { name: 'Metering' }).click();
  await fresh.getByText('Share within each metering mode · 2 of 3 entries with both readings').waitFor();
  await fresh.getByRole('button', { name: 'Open Exposure Compensation at Capture in Chart Explorer' }).click();
  const csv = await download(fresh, 'Download underlying data as CSV');
  assert.match(csv.toString(), /"Center-weighted average","Positive EV",100,1,photos/);
  assert.match(csv.toString(), /"Pattern","Negative EV",100,1,photos/);
  await fresh.goBack();
  await modes.locator('button[aria-pressed="true"]').filter({ hasText: 'Metering' }).waitFor();
  await fresh.getByRole('link', { name: 'Develop & AI' }).click();
  const tools = fresh.getByRole('group', { name: 'Tool use view' });
  const times = fresh.getByRole('group', { name: 'Edit time view' });
  await tools.getByRole('button', { name: 'Table' }).click();
  const toolTable = fresh.getByRole('table', { name: 'Recorded Develop Tool Use by Capture Year' });
  await toolTable.getByRole('columnheader', { name: 'Exposure', exact: true }).waitFor();
  assert.equal(await toolTable.getByText('Sharpening').count(), 0);
  await fresh.getByRole('checkbox', { name: 'Include likely batches' }).check();
  await toolTable.getByRole('columnheader', { name: 'Sharpening' }).waitFor();
  await times.getByRole('button', { name: 'By year' }).click();
  await fresh.getByText(/at the 120 s cutoff.*Grouped by capture year/).waitFor();
  await times.getByRole('button', { name: 'Table' }).click();
  const cuts = fresh.getByRole('table', { name: 'Estimated Edit Time', exact: true });
  assert.deepEqual(await cuts.locator('tbody tr').nth(1).locator('td').allTextContents(), ['1m 30s', '1m 30s', '1', '2']);
  const years = fresh.getByRole('table', { name: 'Edit time by capture year', exact: true });
  assert.deepEqual(await years.locator('tbody tr').first().locator('td').allTextContents(), ['—', '0 / 1']);
  assert.deepEqual(await years.locator('tbody tr').last().locator('td').allTextContents(), ['1m 30s', '1 / 2']);
  await fresh.close();
  const recovered = await importFile(catalog, true);
  checkSnapshot(await checkCatalog(recovered));
  await recovered.close();

  const legacyDir = join(dir, 'legacy');
  await mkdir(legacyDir);
  const legacyCatalog = join(legacyDir, 'Tiny.lrcat');
  await createCatalog(legacyCatalog, `
    ALTER TABLE Adobe_libraryImageDevelopHistoryStep DROP COLUMN name;
    DROP TABLE Adobe_AdditionalMetadata;
  `);
  const legacy = await importFile(legacyCatalog);
  checkSnapshot(await checkCatalog(legacy), { hasHistory: false, hasXmp: false });
  await legacy.close();

  const noXmpColumnCatalog = join(dir, 'NoXmpColumn.lrcat');
  await createCatalog(noXmpColumnCatalog, 'ALTER TABLE Adobe_AdditionalMetadata DROP COLUMN xmp');
  const noXmpColumn = await importFile(noXmpColumnCatalog);
  checkSnapshot(await download(noXmpColumn, 'Download .lrstat snapshot'), { hasXmp: false });
  await noXmpColumn.close();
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
  const manyBytes = await download(many, 'Download .lrstat snapshot');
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
  assert.equal(await hash(), before);
  assert.deepEqual(errors, []);
});
