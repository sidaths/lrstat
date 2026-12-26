import { confirmWorkspaceReplacement } from './workspace-restore.mjs';
import { selectPreset } from './explorer-preset.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { tableFromIPC, tableToIPC, vectorFromArray } from 'apache-arrow';
import { readParquet, Table, writeParquet, WriterPropertiesBuilder } from 'parquet-wasm/node';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { downloadSnapshot } from './browser/catalog-actions.mjs';
import { createEmptyDashboard, openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';
import { registerChartVisualTests } from './chart-visual-cases.mjs';
import { registerRuleEditTests } from './cleanup-rule-edit-cases.mjs';
import { registerTableTests } from './cleanup-table-cases.mjs';
import { registerLensTests } from './cleanup-lens-cases.mjs';
import { registerMappingTests } from './cleanup-mapping-cases.mjs';
import { registerValueTests } from './cleanup-value-cases.mjs';
import { registerWorkspaceRecoveryTests } from './workspace-recovery-cases.mjs';
import { registerWorkspaceTabTests } from './workspace-tab-cases.mjs';

let browser, server, origin, photos;
before(async () => {
  server = await createServer({
    // Parallel browser suites must not replace one another's optimized modules.
    cacheDir: 'node_modules/.vite-tests/catalog',
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  await server.listen();
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
  photos = tableFromIPC(readParquet(await readFile('public/sample.lrstat')).intoIPCStream());
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function openApp(t, fragment = '', options = {}) {
  const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack || error.message));
  t.after(() => assert.deepEqual(errors, []));
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
  );
  await page.goto(origin + '/' + fragment);
  if (!fragment) await page.locator('.welcome-actions').waitFor();
  return page;
}

function snapshot(name, count, columns = {}, metadata) {
  let rows = photos.slice(0, count);
  for (const [key, values] of Object.entries(columns)) {
    assert.equal(values.length, count, key);
    rows = rows.setChild(key, vectorFromArray(values, rows.getChild(key).type));
  }
  return snapshotFile(name, rows, metadata);
}

function snapshotFile(name, rows, metadata) {
  const ipc = tableToIPC(rows, 'stream');
  const properties = metadata ? new WriterPropertiesBuilder()
    .setKeyValueMetadata(new Map([['lrstat_meta', JSON.stringify(metadata)]]))
    .build() : undefined;
  const buffer = Buffer.from(writeParquet(Table.fromIPCStream(ipc), properties));
  return { name, mimeType: 'application/octet-stream', buffer };
}

async function selectFile(page, file) {
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Import catalog or snapshot…', exact: true }).click();
  await page.locator('input[accept*=".lrcat"]').setInputFiles(file);
}

async function checkCatalog(page, file, count) {
  await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
  await page.locator('.kpi-value').first().filter({ hasText: new RegExp('^' + count + '$') }).waitFor();
  const download = await downloadSnapshot(page);
  assert.deepEqual(await readFile(await download.path()), file.buffer);
}

async function brandInkTops(page, width) {
  const png = await page.screenshot({ clip: { x: 0, y: 0, width, height: 100 }, scale: 'css' });
  return page.evaluate(async png => {
    const bytes = Uint8Array.from(atob(png), char => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();

    function firstPaint(selector, matches) {
      const { top, bottom, left, width } = document.querySelector(selector).getBoundingClientRect();
      for (let y = Math.floor(top); y < Math.ceil(bottom); y++) {
        const { data } = ctx.getImageData(Math.ceil(left), y, Math.floor(width), 1);
        for (let i = 0; i < data.length; i += 4) {
          if (matches(data[i], data[i + 1], data[i + 2])) return y;
        }
      }
      return null;
    }

    const title = document.querySelector('.brand-title');
    const color = getComputedStyle(title).color.match(/\d+/g).slice(0, 3).map(Number);
    return {
      emblem: firstPaint('.brand-mark', (r, g, b) => r > 190 && g > 100 && g < 190 && b < 80),
      title: firstPaint('.brand-title', (...pixel) => color.every((v, i) => Math.abs(v - pixel[i]) < 30)),
    };
  }, png.toString('base64'));
}

test('LRStat brand aligns with its emblem and keeps catalog info visible for long names', async t => {
  const page = await openApp(t);
  const header = page.getByRole('banner');
  const brand = header.locator('.brand');
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  assert.equal(await brand.count(), 0);
  await page.getByRole('button', { name: 'Try Sample Catalog' }).click();
  const sampleName = 'LRStat-Sample-Catalog.lrcat';
  await brand.getByRole('button', { name: `Catalog info for ${sampleName}` }).waitFor();
  assert.equal(await brand.locator('.brand-title').innerText(), 'LRStat');
  assert.equal(await brand.locator('.badge-sample').innerText(), 'Sample');
  assert.equal(await brand.locator('.brand-catalog-name').innerText(), sampleName);
  assert.doesNotMatch(await brand.innerText(), /\d items/);
  await page.setViewportSize({ width: 320, height: 844 });
  const title = await brand.locator('.brand-title').boundingBox();
  const subtitle = await brand.locator('.brand-catalog-name').boundingBox();
  assert.ok(subtitle.y >= title.y + title.height && subtitle.y <= title.y + title.height + 5,
    'the catalog stays directly below LRStat at 320px');
  assert.ok(await page.getByRole('region', { name: 'Sample catalog notice' }).isVisible());

  const name = 'Lightroom archive with a long catalog name for testing the dashboard header.lrcat';
  await selectFile(page, snapshot('Archive.lrstat', 3, {}, {
    schemaVersion: 2, sourceFileName: name, ingestedAt: '2026-01-03T14:18:09.000Z',
  }));
  const info = brand.getByRole('button', { name: `Catalog info for ${name}` });
  await info.waitFor();
  assert.equal(await brand.locator('.badge-sample').count(), 0);
  assert.equal(await info.getAttribute('title'), name);
  assert.equal(await info.locator('.brand-catalog-name').innerText(), name);

  for (const width of [320, 375, 440, 900, 901, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const layout = await brand.evaluate(el => {
      const name = el.querySelector('.brand-catalog-name');
      const icon = el.querySelector('.brand-catalog-info svg');
      const iconBox = icon.getBoundingClientRect();
      return {
        fits: iconBox.left >= name.getBoundingClientRect().right &&
          iconBox.right <= el.getBoundingClientRect().right && iconBox.width === 12,
        truncated: name.scrollWidth > name.clientWidth,
      };
    });
    assert.ok(layout.fits, `catalog info fits at ${width}px`);
    if (width <= 440) assert.ok(layout.truncated, `long name truncates at ${width}px`);

    const { title, emblem } = await brandInkTops(page, width);
    assert.ok(title !== null && emblem !== null, `visible title and emblem at ${width}px`);
    assert.ok(title >= emblem && title <= emblem + 2,
      `title ink at y=${title} aligns to the emblem at y=${emblem} at ${width}px`);
  }

  await page.setViewportSize({ width: 320, height: 844 });
  await info.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  await dialog.getByText(name, { exact: true }).waitFor();
  const items = dialog.locator('.catalog-info-item').filter({ has: page.getByText('Items', { exact: true }) });
  assert.equal(await items.locator('.catalog-info-value').innerText(), '3');
});

test('Culling explains how to refresh an older snapshot without recorded file metadata', async t => {
  const page = await openApp(t);
  const added = ['source_file_id', 'file_size_bytes', 'file_extension', 'last_export_time'];
  const legacy = photos.slice(0, 100).select(photos.schema.fields.map(f => f.name).filter(name => !added.includes(name)));
  await selectFile(page, snapshotFile('legacy.lrstat', legacy));
  await page.getByRole('link', { name: 'Culling & Tags', exact: true }).click();
  await page.locator('.dashboard-grid').getByText('Reimport the .lrcat').waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Recorded Size by Extension' }).count(), 0);
});

test('More actions imports a replacement snapshot while the sample catalog is open', async t => {
  const page = await openApp(t, '#/overview?sample=1');
  const sample = page.getByRole('region', { name: 'Sample catalog notice', exact: true });
  await sample.waitFor();
  const importShortcut = page.getByRole('banner').getByRole('button', {
    name: 'Import catalog or snapshot', exact: true,
  });
  assert.equal(await importShortcut.count(), 0);

  const replacement = snapshot('Replacement.lrstat', 4);
  await selectFile(page, replacement);
  await sample.waitFor({ state: 'hidden' });
  await page.locator('.brand-catalog-name').filter({ hasText: replacement.name }).waitFor();
  await page.reload();
  await checkCatalog(page, replacement, 4);
  assert.equal(await importShortcut.count(), 0);
});

test('manual snapshot progress follows the file, engine and cache before reload', async t => {
  const page = await openApp(t);
  await page.evaluate(async () => {
    const { localSnapshotStore } = await import('/src/lib/snapshotStore.ts');
    const read = File.prototype.arrayBuffer;
    const save = localSnapshotStore.saveSnapshot.bind(localSnapshotStore);
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'steps.lrstat') await new Promise(resolve => { window.resumeRead = resolve; });
      return read.call(this);
    };
    localSnapshotStore.saveSnapshot = async (...args) => {
      await new Promise(resolve => { window.resumeSave = resolve; });
      return save(...args);
    };
  });
  // Stop the engine at its first real milestone, after the read and fingerprint.
  let resumeEngine;
  const held = new Promise(resolve => { resumeEngine = resolve; });
  await page.route(/duckdb.*\.wasm/, async route => {
    await held;
    await route.continue();
  });
  const file = snapshot('steps.lrstat', 3);
  const panel = page.locator('.import-progress-panel');
  const progress = panel.locator('progress');
  const active = panel.locator('[aria-current="step"]');
  await selectFile(page, file);
  await page.waitForFunction(() => !!window.resumeRead);
  assert.equal(await active.innerText(), 'Reading snapshot file');
  assert.equal(await progress.getAttribute('value'), null);
  await page.evaluate(() => window.resumeRead());
  await panel.getByRole('status').filter({ hasText: /Starting DuckDB/ }).waitFor();
  assert.equal(await active.innerText(), 'Preparing analytics');
  assert.equal(await progress.getAttribute('aria-label'), 'Import progress');
  assert.equal(await progress.getAttribute('value'), '45');
  resumeEngine();
  await page.waitForFunction(() => !!window.resumeSave);
  await panel.getByRole('status').filter({ hasText: /Saving the snapshot to this browser/ }).waitFor();
  assert.equal(await active.innerText(), 'Saving to this browser');
  assert.equal(await progress.getAttribute('value'), null);
  await page.evaluate(() => window.resumeSave());
  await checkCatalog(page, file, 3);
  await page.reload();
  await checkCatalog(page, file, 3);
});

test('a direct sample link starts one catalog read, even during Strict Mode replay', async t => {
  const page = await openApp(t, '#/overview?sample=1&y=2023');
  await page.locator('.kpi-value').first().filter({ hasText: /^532$/ }).waitFor();
  const reads = await page.evaluate(() => performance.getEntriesByType('resource')
    .filter(r => new URL(r.name).pathname === '/sample.lrstat').length);
  assert.equal(reads, 1);
});

test('dashboard counts follow the media filter after reload', async t => {
  const page = await openApp(t);
  const rows = Array.from({ length: 23 }, (_, i) => i);
  const file = snapshot('Mixed media.lrstat', rows.length, {
    camera_raw: rows.map(() => 'Canon EOS R5'),
    capture_time: rows.map(() => '2024-07-04T11:00:00'),
    is_virtual_copy: rows.map(() => false),
    is_video: rows.map(i => i >= 20),
    pick: rows.map(i => i % 2),
    aperture: rows.map(() => 1.746),
  });
  await selectFile(page, file);
  await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();

  for (const [media, noun, count, picked, percent] of [
    ['', 'Photos', 20, 10, '50%'],
    ['v', 'Videos', 3, 1, '33.33%'],
    ['p,v', 'Items', 23, 11, '47.83%'],
  ]) {
    const query = media ? `?media=${media}` : '';
    await page.goto(origin + '/#/culling' + query);
    await page.reload();
    await page.locator('.kpi-card').filter({ hasText: `Total ${noun}` })
      .locator('.kpi-value').filter({ hasText: new RegExp(`^${count}$`) }).waitFor();
    const card = page.locator('section.card').filter({
      has: page.getByRole('heading', { name: 'Pick Rate by Camera Model', exact: true }),
    });
    const threshold = card.getByRole('combobox', { name: 'Camera Model threshold', exact: true });
    assert.equal(await threshold.inputValue(), '50');
    await card.getByText('No matching groups with at least 50 observations', { exact: true }).waitFor();
    const plot = card.locator('.chart-host');
    assert.equal(await plot.count(), 0);
    await threshold.selectOption({ label: 'None' });
    await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('v.cam.min') === '1');
    await page.reload();
    assert.equal(await threshold.inputValue(), '1');
    await plot.scrollIntoViewIfNeeded();
    const host = await plot.elementHandle();
    const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
    const point = await page.waitForFunction(({ host, echarts }) => {
      const chart = echarts.getInstanceByDom(host);
      const bar = chart?.getModel()?.getSeriesByIndex(0)?.getData().getItemLayout(0);
      if (!bar?.width || !chart.getZr().animation.isFinished()) return false;
      const { left, top } = host.getBoundingClientRect();
      return [left + bar.x + bar.width / 2, top + bar.y + bar.height / 2];
    }, { host, echarts });
    await page.mouse.move(...await point.jsonValue());
    const tooltip = plot.locator('.chart-axis-tooltip');
    const population = `${picked} of ${count} ${noun.toLowerCase()}`;
    await tooltip.getByText('2024', { exact: true }).waitFor();
    await tooltip.getByText(`${population} picked`, { exact: true }).waitFor();
    await tooltip.getByText(`${percent} (${population})`, { exact: true }).waitFor();

    await page.goto(origin + '/#/overview' + query);
    const yearly = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Avg ISO' }) });
    await yearly.getByRole('columnheader', { name: noun, exact: true }).waitFor();
    await yearly.getByRole('cell', { name: String(count), exact: true }).waitFor();
    await yearly.getByRole('cell', { name: 'f/1.7', exact: true }).waitFor();
    await page.getByRole('heading', { name: `${media ? noun : 'Shots'} per Year by Camera Model` }).waitFor();

    await page.goto(origin + '/#/develop' + query);
    await page.getByText(`Annual count of ${noun.toLowerCase()} using each develop or AI feature`, { exact: false }).waitFor();
  }
});

test('Recorded storage charts and tables show decimal units and export raw MB', async t => {
  const page = await openApp(t, '', { locale: 'en-US', viewport: { width: 390, height: 844 } });
  const file = snapshot('Storage units.lrstat', 6, {
    capture_time: Array(6).fill('2026-04-15T11:00:00'),
    is_virtual_copy: Array(6).fill(false),
    is_video: Array(6).fill(false),
    source_file_id: [1n, 2n, 3n, 4n, 5n, 6n],
    file_extension: ['CR3', 'DNG', 'JPEG', 'NEF', 'TIFF', 'ORF'],
    file_size_bytes: [2_000_000_000_000n, 1_499_000_000n, 1_500_000_000n, 999_994_000n, 1n, null],
  });
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  await selectFile(page, file);
  await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();

  await page.goto(origin + '/#/culling');
  const storage = page.locator('section.card').filter({
    has: page.getByRole('heading', { name: 'Recorded Size by Extension', exact: true }),
  });
  await storage.locator('.card-subtitle').filter({ hasText: /^2 TB · Sizes for 5 of 6 files$/ }).waitFor();
  await button(storage, 'Open Recorded Size by Extension in Chart Explorer').click();
  const preview = page.locator('.explorer-preview');
  const chart = preview.locator('.chart-host').first();
  await chart.locator('canvas').first().waitFor();
  await chart.scrollIntoViewIfNeeded();
  const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
  try {
    await page.waitForFunction(({ host, echarts }) => {
      const plot = echarts.getInstanceByDom(host);
      const index = plot?.getOption().yAxis[0].data.indexOf('CR3') ?? -1;
      if (index < 0 || !plot.getZr().animation.isFinished()) return false;
      plot.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: index });
      return true;
    }, { host: await chart.elementHandle(), echarts });
    await chart.getByText('2 TB', { exact: true }).waitFor();
  } finally {
    await echarts.dispose();
  }

  const groups = 'e.x=file_extension&e.by=none&e.top=all';
  await page.goto(origin + '/#/explorer?e.type=table&e.m=total_file_size_mb&' + groups);
  const cell = (name, scope = preview) => scope.getByRole('cell', { name, exact: true });
  for (const size of ['2 TB', '1.5 GB', '999.99 MB', '1 B', '—']) await cell(size).first().waitFor();
  const column = preview.getByRole('columnheader', { name: 'Recorded File Size', exact: true });
  await button(column, 'Sort by Recorded File Size').click();
  await column.and(page.locator('[aria-sort="ascending"]')).waitFor();
  await preview.locator('tbody tr').first().filter({ hasText: 'TIFF' }).waitFor();
  const filter = async (value, expected) => {
    await preview.getByRole('button', { name: /^Filter Recorded File Size(?:, applied .*)?$/ }).click();
    const input = preview.getByRole('searchbox', { name: 'Filter Recorded File Size', exact: true });
    assert.equal(await input.getAttribute('placeholder'), 'e.g. >= 1.5 GB');
    await input.fill(value);
    await input.press('Enter');
    await page.waitForFunction(groups => {
      const rows = document.querySelectorAll('.explorer-preview .chart-table[aria-busy="false"] tbody tr td:first-child');
      return rows.length === groups.length && [...rows].every((cell, index) => cell.textContent === groups[index]);
    }, expected);
  };
  await filter('1.5 GB', ['DNG', 'JPEG']);
  await filter('>= 1.5 GB', ['JPEG', 'CR3']);
  await filter('1499', ['DNG']);
  const [download] = await Promise.all([
    page.waitForEvent('download'), button(preview, 'Download underlying data as CSV').click(),
  ]);
  const csv = await readFile(await download.path(), 'utf8');
  assert.match(csv, /"CR3","Total",2000000,/);
  assert.match(csv, /"TIFF","Total",0\.000001,/);
  assert.match(csv, /"ORF","Total",,/);

  await page.goto(origin + '/#/explorer?e.type=scatter&e.m=total_file_size_mb&e.ym=median_file_size_mb&e.display=table&e.min=1&' + groups);
  const cr3 = preview.getByRole('row').filter({ hasText: 'CR3' });
  await cell('2 TB', cr3).first().waitFor();
  assert.equal(await cell('2 TB', cr3).count(), 2);
  await filter('2 TB', ['CR3']);
});

test('Develop reports crop rate and measured frame retention by lens', async t => {
  const page = await openApp(t);
  const groups = [
    { lens: 'Acme Measured Lens', year: 2024, count: 10, crops: [0.5, 0.75] },
    { lens: 'Acme Mixed Lens', year: 2023, count: 10, crops: [0.5, null, 0.75, null] },
    { lens: 'Acme Missing Lens', year: 2023, count: 10, crops: [null, null, null] },
    { lens: 'Acme Uncropped Lens', year: 2024, count: 10, crops: [] },
    { lens: 'Acme Small Group', year: 2024, count: 9, crops: [0.5, 0.75] },
  ];
  const rows = groups.flatMap(({ lens, year, count, crops }) => Array.from({ length: count }, (_, i) => ({
    lens,
    year,
    cropped: i < crops.length,
    ratio: i < crops.length ? crops[i] : 1,
  })));
  const file = snapshot('Crop coverage.lrstat', rows.length, {
    camera_raw: rows.map(() => 'Canon EOS R5'),
    lens_raw: rows.map(row => row.lens),
    capture_time: rows.map(row => `${row.year}-07-04T11:00:00`),
    is_virtual_copy: rows.map(() => false),
    is_video: rows.map(() => false),
    is_cropped: rows.map(row => row.cropped),
    crop_ratio: rows.map(row => row.ratio),
  });
  await selectFile(page, file);
  await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
  const card = page.locator('section.card').filter({
    has: page.getByRole('heading', { name: 'Crop Aggressiveness by Lens', exact: true }),
  });
  const table = card.getByRole('table');
  const measuredColumn = table.getByRole('columnheader', { name: 'Measured Crops', exact: true });
  const subtitle = card.locator('.card-header .card-subtitle');
  const coverageCaveat = /Frame retention uses measured crops only\./;
  const tableRows = () => table.locator('tbody tr').evaluateAll(trs => trs.map(tr =>
    [...tr.cells].map(td => td.innerText)
  ));
  const plot = card.locator('.chart-host');
  const plotButton = card.getByRole('button', { name: 'Plot', exact: true });
  const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
  async function showLensTooltip(lens) {
    await plot.scrollIntoViewIfNeeded();
    await page.waitForFunction(({ el, echarts, lens }) => {
      const chart = echarts.getInstanceByDom(el);
      const dataIndex = chart?.getOption()?.series?.[0]?.data?.findIndex(point => point.name === lens) ?? -1;
      if (dataIndex < 0) return false;
      chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex });
      return true;
    }, { el: await plot.elementHandle(), echarts, lens });
    await plot.getByText(lens, { exact: true }).waitFor();
    await plot.getByText('62.5%', { exact: true }).waitFor();
    return plot.innerText();
  }

  await page.goto(origin + '/#/develop?y=2024&v.crop=table');
  await table.getByRole('button', { name: 'Acme Measured Lens', exact: true }).waitFor();
  assert.equal(await measuredColumn.count(), 0);
  assert.doesNotMatch(await subtitle.innerText(), /measured crops/i);
  assert.deepEqual(await tableRows(), [
    ['Acme Measured Lens', '10', '2', '20.0%', '62.5%'],
    ['Acme Uncropped Lens', '10', '0', '0.0%', 'Unavailable'],
  ]);
  await plotButton.click();
  assert.doesNotMatch(await showLensTooltip('Acme Measured Lens'), /crops measured/);
  assert.doesNotMatch(await subtitle.innerText(), /measured crops/i);

  await page.goto(origin + '/#/develop?v.crop=table');
  await table.getByRole('button', { name: 'Acme Mixed Lens', exact: true }).waitFor();
  await measuredColumn.waitFor();
  assert.match(await subtitle.innerText(), coverageCaveat);
  assert.deepEqual(await tableRows(), [
    ['Acme Mixed Lens', '10', '4', '40.0%', '2', '62.5%'],
    ['Acme Missing Lens', '10', '3', '30.0%', '0', 'Unavailable'],
    ['Acme Measured Lens', '10', '2', '20.0%', '2', '62.5%'],
    ['Acme Uncropped Lens', '10', '0', '0.0%', '0', 'Unavailable'],
  ]);
  await plotButton.click();
  assert.match(await showLensTooltip('Acme Mixed Lens'), /2 of 4 crops measured/);
  assert.doesNotMatch(await showLensTooltip('Acme Measured Lens'), /crops measured/);
  assert.match(await subtitle.innerText(), coverageCaveat);
  await echarts.dispose();
});

test('Variable aperture follows the lens rating and links as a trait', async t => {
  const page = await openApp(t);
  const variable = 'Custom 24-85mm f/2.8-4 Macro IS';
  const constant = 'Custom 24-70mm f/2.8';
  await selectFile(page, snapshot('Rated zooms.lrstat', 4, {
    lens_raw: [variable, variable, constant, constant],
    aperture: [8, 8, 4, 5.6],
  }));
  await page.getByRole('button', { name: 'Lens Specs: All specs' }).click();
  const dialog = page.getByRole('dialog', { name: 'Lens Specs filter' });
  const types = dialog.getByRole('group', { name: 'Aperture Type' });
  const traits = dialog.getByRole('group', { name: 'Special Traits' });
  await types.getByRole('checkbox', { name: 'Variable 2', exact: true }).waitFor();
  await traits.getByRole('checkbox', { name: 'Variable aperture 2', exact: true }).check();
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.locator('.kpi-value').first().filter({ hasText: /^2$/ }).waitFor();
  const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.equal(params.get('ltrait'), 'Variable aperture');
  assert.equal(params.has('laptype'), false);
  await page.reload();
  await page.getByRole('button', { name: 'Lens Specs: Variable aperture' }).waitFor();
});

test('Develop describes related Explorer analyses for a photo with overlapping flags', async t => {
  const page = await openApp(t, '', { viewport: { width: 390, height: 844 } });
  await selectFile(page, snapshot('Develop flags.lrstat', 1, {
    capture_time: ['2019-02-09T17:10:16'],
    has_retouch: [true],
    has_heal: [true],
    has_clone: [true],
    has_content_aware_remove: [true],
    has_generative_remove: [true],
    is_hdr_merge: [true],
    is_pano: [true],
    is_ai_denoise: [true],
    is_super_res: [true],
    is_raw_details: [true],
  }));
  await page.locator('.brand-catalog-name').filter({ hasText: 'Develop flags.lrstat' }).waitFor();
  await page.goto(origin + '/#/develop?y=2019');
  const checks = [
    {
      title: 'Retouching & Removal Tools',
      action: 'Retouch categories in Chart Explorer',
      explanation: 'A photo counts under every tool used. Chart Explorer assigns one retouch category per photo.',
      bars: ['Heal', 'Clone', 'Content-Aware Remove', 'Generative Remove'],
      dimension: 'retouch_type',
      category: 'Generative Remove',
    },
    {
      title: 'Photo Merge & AI Enhance',
      action: 'Merge types only in Chart Explorer',
      explanation: /Chart Explorer covers merges only. AI Denoise, Super Resolution and Raw Details are counted here/,
      bars: ['HDR Merge', 'Panorama', 'HDR Panorama', 'AI Denoise', 'Super Resolution', 'Raw Details'],
      dimension: 'merge_type',
      category: 'HDR Panorama',
    },
  ];
  for (const { title, action, explanation, bars, dimension, category } of checks) {
    const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    const button = card.getByRole('button', { name: action, exact: true });
    const subtitle = card.locator('.card-subtitle span').filter({ hasText: explanation });
    await subtitle.waitFor();
    assert.equal(await button.getAttribute('aria-describedby'), await subtitle.getAttribute('id'));
    const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
    await page.waitForFunction(({ echarts, title, bars }) => {
      const card = [...document.querySelectorAll('section.card')].find(
        panel => panel.querySelector('h3')?.textContent === title
      );
      const host = card?.querySelector('.chart-host');
      const option = host && echarts.getInstanceByDom(host)?.getOption();
      const labels = option?.yAxis?.[0]?.data ?? [];
      return labels.length === bars.length
        && bars.every(label => option.series[0].data[labels.indexOf(label)] === 1);
    }, { echarts, title, bars });

    await button.press('Enter');
    const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
    assert.equal(params.get('e.x'), dimension);
    assert.equal(params.get('y'), '2019');
    const checkExplorerRows = async () => {
      await page.getByRole('button', { name: 'Show underlying data table' }).click();
      const rows = page.locator('.explorer-table tbody tr');
      await rows.getByText(category, { exact: true }).waitFor();
      assert.deepEqual(await rows.locator('td').allTextContents(), [category, 'Total', '1']);
    };
    await checkExplorerRows();
    await page.reload();
    await checkExplorerRows();
    await page.goBack();
  }
});

test('a pending clear blocks a second request and failure leaves the current view intact', async t => {
  const page = await openApp(t);
  const a = snapshot('A.lrstat', 3);
  await selectFile(page, a);
  await checkCatalog(page, a, 3);
  await page.getByRole('link', { name: 'Gear & Optics' }).click();
  const before = page.url();
  await page.evaluate(async () => {
    const { localSnapshotStore } = await import('/src/lib/snapshotStore.ts');
    localSnapshotStore.clearSnapshot = () => new Promise((_, reject) => {
      window.failClear = () => reject(new Error('Clear failed'));
    });
  });
  const messages = [];
  page.on('dialog', async dialog => {
    messages.push(dialog.message());
    await dialog.accept();
  });
  await page.getByRole('button', { name: /^Catalog info for / }).click();
  const clear = page.getByRole('button', { name: 'Clear Cache', exact: true });
  await clear.click();
  await page.waitForFunction(() => !!window.failClear);
  assert.equal(await clear.isDisabled(), true);
  await page.evaluate(() => window.failClear());
  await page.waitForFunction(() => !document.querySelector('.app-main').inert);
  assert.match(messages[1], /Clear failed/);
  assert.equal(page.url(), before);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('link', { name: 'Overview' }).click();
  await checkCatalog(page, a, 3);
  await page.reload();
  await checkCatalog(page, a, 3);
});

test('a failed save leaves the live database, download and subsequent boot on A', async t => {
  const page = await openApp(t);
  const a = snapshot('A.lrstat', 3);
  const b = snapshot('B.lrstat', 7);
  await selectFile(page, a);
  await checkCatalog(page, a, 3);

  await page.getByRole('link', { name: 'Gear & Optics' }).click();
  const before = page.url();
  assert.equal(new URL(before).hash, '#/gear');
  // Observe an ordinary reader during the save, then reject publication.
  await page.evaluate(async () => {
    const { localSnapshotStore } = await import('/src/lib/snapshotStore.ts');
    const { createDefaultFilters } = await import('/src/lib/sqlQueryBuilder.ts');
    const db = await import('/src/lib/duckdbEngine.ts');
    window.liveCount = () => db.duckdbEngine.queryFilterCount(createDefaultFilters());
    localSnapshotStore.saveSnapshot = async () => {
      window.duringSave = await window.liveCount();
      throw new Error('Simulated storage failure');
    };
  });
  await selectFile(page, b);
  const error = page.getByRole('alert').filter({ hasText: 'Couldn’t open B.lrstat.' });
  await error.waitFor();
  assert.match(await error.innerText(), /Your open catalog is unchanged/);
  await page.getByText('Technical details', { exact: true }).click();
  await page.getByText('Simulated storage failure', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  assert.deepEqual(await page.evaluate(async () => [window.duringSave, await window.liveCount()]), [3, 3]);
  assert.equal(page.url(), before);
  await page.getByRole('link', { name: 'Overview' }).click();
  await checkCatalog(page, a, 3);
  await page.reload();
  await checkCatalog(page, a, 3);
  await page.getByRole('link', { name: 'Gear & Optics' }).click();
  await selectFile(page, b);
  await checkCatalog(page, b, 7);
  assert.equal(new URL(page.url()).hash, '');
  // Replacing while on Gear can leave two adjacent Overview URLs.
  await page.goBack();
  await page.getByText(/history entry used a different catalog/).waitFor();
  await checkCatalog(page, b, 7);
  await page.goForward();
  await page.getByText(/history entry used a different catalog/).waitFor({ state: 'hidden' });
  await page.reload();
  await checkCatalog(page, b, 7);
});

const readWorkspace = page => page.evaluate(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1')));

// Fail one workspace write so the same action can be retried.
async function failNextWorkspaceWrite(page) {
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key !== 'lrstat.workspace.v1') return write.call(this, key, value);
      Storage.prototype.setItem = write;
      throw new DOMException('Full', 'QuotaExceededError');
    };
  });
}

async function importWorkspace(page, rules, theme) {
  await page.locator('input[accept*=".json"]').setInputFiles({
    name: 'workspace.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 4, cleanupRules: rules, theme })),
  });
}

test('a failed dashboard save keeps the Explorer draft available for retry', async t => {
  const page = await openApp(t, '#/explorer?sample=1');
  await createEmptyDashboard(page);
  const title = page.locator('#exp-save-title');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await title.fill('Camera history');
  const previous = await readWorkspace(page);
  await failNextWorkspaceWrite(page);
  await save.click();
  await page.getByRole('alert').filter({ hasText: /couldn.t save the card/i }).waitFor();
  assert.equal(await title.inputValue(), 'Camera history');
  assert.equal(await page.getByText('Saved "Camera history" to My charts').count(), 0);
  assert.deepEqual(await readWorkspace(page), previous);

  await save.click();
  await page.getByText('Saved "Camera history" to My charts').waitFor();
  assert.equal(await title.inputValue(), '');
  const charts = (await readWorkspace(page)).dashboards[0].charts;
  assert.equal(charts.length, previous.dashboards[0].charts.length + 1);
  assert.equal(charts.at(-1).title, 'Camera history');
});

test('a workspace imported on the welcome screen must pass DuckDB validation', async t => {
  const page = await openApp(t);
  const previous = await readWorkspace(page);
  const rules = structuredClone(previous.cleanupRules);
  // Valid in JavaScript but unsupported by DuckDB. No photos are loaded.
  rules.camera.regexes.push({ id: 'bad', pattern: '(?=Canon)', replacement: 'X', enabled: true });
  await importWorkspace(page, rules);
  const preview = page.getByRole('dialog', { name: 'Replace workspace?' });
  const error = preview.getByRole('alert');
  await error.waitFor();
  assert.match(await error.innerText(), /camera/i);
  assert.match(await error.innerText(), /regex|pattern|expression/i);
  assert.equal(await preview.getByRole('button', { name: 'Replace workspace', exact: true }).isDisabled(), true);
  await preview.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.reload();
  await page.locator('.welcome-actions').waitFor();
  assert.deepEqual(await readWorkspace(page), previous);
});

test('an incomplete import or a theme notification in another tab cannot reset rules', async t => {
  const page = await openApp(t);
  const other = await page.context().newPage();
  await other.goto(origin);
  await other.locator('.welcome-actions').waitFor();
  const rules = (await readWorkspace(page)).cleanupRules;
  rules.camera.regexes.push({ id: 'valid', pattern: '^Canon.*', replacement: 'Custom', enabled: true });
  await importWorkspace(page, rules, 'dark');
  await confirmWorkspaceReplacement(page);
  await other.locator('html[data-theme="dark"]').waitFor();
  await page.reload();
  await page.locator('.welcome-actions').waitFor();
  const saved = await readWorkspace(page);
  assert.deepEqual(saved.cleanupRules.camera.regexes, rules.camera.regexes);
  await importWorkspace(page, {});
  const preview = page.getByRole('dialog', { name: 'Replace workspace?' });
  const error = preview.getByRole('alert');
  await error.waitFor();
  assert.match(await error.innerText(), /camera|incomplete/i);
  await preview.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.deepEqual(await readWorkspace(page), saved);
});

test('sample actions cannot retire the worker during a pending cleanup edit', async t => {
  const page = await openApp(t);
  await page.getByRole('button', { name: 'Try Sample Catalog' }).click();
  await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
  await page.getByRole('button', { name: 'Camera rules', exact: true }).click();
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const apply = db.applyCleanupRules.bind(db);
    db.applyCleanupRules = async (...args) => {
      await new Promise(resolve => { window.continueEdit = resolve; });
      return apply(...args);
    };
  });
  await page.getByPlaceholder(/^Regex pattern/).first().fill('^Canon.*');
  await page.getByPlaceholder('Replacement (empty to strip)').first().fill('Working camera');
  await page.getByRole('button', { name: 'Add Regex', exact: true }).click();
  await page.waitForFunction(() => !!window.continueEdit);
  const actions = page.locator('.sample-banner-actions button');
  assert.deepEqual(await actions.evaluateAll(buttons =>
    buttons.map(b => b.disabled || !!b.closest('[inert]'))), [true, true]);
  await page.evaluate(() => window.continueEdit());
  await page.getByText('Working camera', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Exit Sample' }).click();
  await page.locator('.welcome-actions').waitFor();
});

for (const repair of ['current', 'saved']) {
  test(`a lens reference arriving after preview blocks a stale ${repair} filter repair`, async t => {
    const page = await openApp(t);
    const button = name => page.getByRole('button', { name, exact: true });
    const body = 'Test unknown body';
    const lenses = ['LUMIX S 24-105/F4', 'Industar-50-2 3.5/50', 'ZEISS Batis 2/25', 'LEICA DG 10-25/F1.7', 'AF 56/1.4 XF'];
    let available = false;
    await page.route('**/lensfun.json*', route => available ? route.continue() : route.abort());
    const file = snapshot('Reference retry.lrstat', lenses.length, { camera_raw: lenses.map(() => body), lens_raw: lenses });
    await page.locator('input[accept*=".lrcat"]').first().setInputFiles(file);
    const total = page.locator('.kpi-value').first();
    await total.filter({ hasText: /^5$/ }).waitFor();
    await page.evaluate(() => { location.hash = '#/overview?cam=Test+unknown+body&ltype=Unknown'; });
    await total.filter({ hasText: /^2$/ }).waitFor();

    if (repair === 'saved') {
      await button('Saved filters').click();
      const saved = page.getByRole('dialog', { name: 'Saved filters' });
      await saved.getByLabel('Name for current filters').fill('Unknown lens type');
      await saved.getByRole('button', { name: 'Save current filters', exact: true }).click();
      await saved.getByText('Saved Unknown lens type.', { exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await page.evaluate(() => { location.hash = '#/cleanup'; });
    } else {
      await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    }
    await button('Rename ' + body).click();
    await page.getByLabel('Display name', { exact: true }).fill('Test Body');
    await button('Check filter matches').click();
    await page.getByText('2 before · 0 after rename · 2 with repair', { exact: true }).waitFor();
    const option = page.getByLabel(repair === 'current'
      ? 'Update current filters' : 'Update saved filters for “Unknown lens type”', { exact: true });
    await option.check();
    const before = await readWorkspace(page);
    const originalUrl = page.url();

    available = true;
    await button('Save global rename').click();
    await page.getByRole('alert').filter({ hasText: 'The rename would now change the matching items.' }).waitFor();
    assert.deepEqual(await readWorkspace(page), before);
    assert.equal(page.url(), originalUrl);
    assert.equal(await page.evaluate(async () => {
      const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
      const { readSelectionFilters } = await import('/src/lib/urlState.ts');
      return duckdbEngine.queryFilterCount(readSelectionFilters('cam=Test+unknown+body&ltype=Unknown'));
    }), 2);
    await button('Check filter matches').click();
    await page.getByText('2 before · 0 after rename · Review these filter names individually', { exact: true }).waitFor();
    assert.equal(await option.count(), 0);
  });
}

test('a bad pattern or failed workspace write keeps the last good rules and rows', async t => {
  const page = await openApp(t);
  const a = snapshot('A.lrstat', 3);
  await selectFile(page, a);
  await checkCatalog(page, a, 3);
  await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
  await page.getByRole('button', { name: 'Camera rules', exact: true }).click();
  const pattern = page.getByPlaceholder(/^Regex pattern/).first();
  const replacement = page.getByPlaceholder('Replacement (empty to strip)').first();
  const add = page.getByRole('button', { name: 'Add Regex', exact: true });
  const error = page.getByRole('alert');
  const cameras = () => page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    return (await duckdbEngine.queryFilterOptions()).cameras.map(r => r.value);
  });
  await pattern.fill('^Canon.*');
  await replacement.fill('Working camera');
  await add.click();
  await page.getByText('Working camera', { exact: true }).first().waitFor();
  assert.ok((await cameras()).includes('Working camera'));
  const good = await readWorkspace(page);
  await pattern.fill('[');
  await add.click();
  await error.filter({ hasText: /camera/i }).waitFor({ timeout: 6000 });
  assert.equal(await pattern.inputValue(), '[');
  assert.deepEqual(await readWorkspace(page), good);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  });
  await pattern.fill('^Fujifilm.*');
  await replacement.fill('Unsaved camera');
  await add.click();
  await error.filter({ hasText: /storage/i }).waitFor({ timeout: 6000 });
  assert.ok(!(await cameras()).includes('Unsaved camera'));
  assert.deepEqual(await readWorkspace(page), good);
  await page.reload();
  await page.getByRole('button', { name: 'Camera rules', exact: true }).click();
  await page.getByPlaceholder(/^Regex pattern/).first().waitFor();
  await page.getByRole('link', { name: 'Overview' }).click();
  await checkCatalog(page, a, 3);
  assert.ok((await cameras()).includes('Working camera'));
  assert.deepEqual(await readWorkspace(page), good);
});

test('a filter change during a failed save sees only the committed cameras', async t => {
  const page = await openApp(t);
  const a = snapshot('A.lrstat', 3);
  await selectFile(page, a);
  await checkCatalog(page, a, 3);
  const result = await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const { createDefaultFilters } = await import('/src/lib/sqlQueryBuilder.ts');
    const { createDefaultCleanupRules } = await import('/src/lib/defaultCleanupRules.ts');
    const filters = createDefaultFilters();
    await db.queryFilterOptions(filters);
    const rules = createDefaultCleanupRules();
    rules.camera.regexes.push({ id: 'one', pattern: '^.+$', replacement: 'Unsaved', enabled: true });
    // Back or Forward can trigger reads even while the controls are inert.
    // Start those reads after the table rebuild and before persistence.
    const rebuild = db.materializeCleanup.bind(db);
    let pending;
    db.materializeCleanup = async (...args) => {
      const result = await rebuild(...args);
      const next = { ...filters, excludeVirtualCopies: false };
      pending = Promise.all([db.querySummaryKpis(next), db.queryFilterOptions(next)]);
      return result;
    };
    const failure = await db.applyCleanupRules(rules, [], () => {
      throw new Error('Storage full');
    }).catch(error => error.message);
    const [summary, options] = await pending;
    return { failure, models: summary.camerasCount, choices: options.cameras.length };
  });
  assert.deepEqual(result, { failure: 'Storage full', models: 3, choices: 3 });
});

test('a workspace change refreshes Overview, filter choices and CSV despite late results', async t => {
  const page = await openApp(t);
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const pending = new Promise(resolve => { window.releaseOld = resolve; });
    window.held = new Set();
    for (const name of ['querySummaryKpis', 'queryFilterOptions']) {
      const query = db[name].bind(db);
      db[name] = async (...args) => {
        const result = await query(...args);
        const count = result.camerasCount ?? result.cameras.length;
        if (count === 3) {
          window.held.add(name);
          await pending;
        }
        return result;
      };
    }
  });
  await selectFile(page, snapshot('A.lrstat', 3));
  await page.waitForFunction(() => window.held.size === 2);
  const rules = (await readWorkspace(page)).cleanupRules;
  rules.camera.regexes.push({ id: 'one', pattern: '^.+$', replacement: 'One model', enabled: true });
  await importWorkspace(page, rules);
  await confirmWorkspaceReplacement(page);
  const models = page.locator('.kpi-card').filter({ hasText: 'Camera Models' }).locator('.kpi-value');
  await models.filter({ hasText: /^1$/ }).waitFor();
  await page.evaluate(() => window.releaseOld());
  await page.locator('[data-filter-id="camera"] .sfd-trigger').click();
  const choices = page.getByRole('dialog');
  await choices.getByText('One model', { exact: true }).waitFor();
  assert.equal(await models.innerText(), '1');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Chart Explorer', exact: true }).click();
  await selectPreset(page, 'Camera Models / Year (100%)');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download underlying data as CSV' }).click();
  const csv = await readFile(await (await download).path(), 'utf8');
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const count = header.split(',').indexOf('row_count');
  assert.ok(lines.length && lines.every(line => line.includes('"One model"')));
  assert.equal(lines.reduce((n, line) => n + Number(line.split(',')[count]), 0), 3);
});

// Rules and rows can render before the workspace write finishes. Check
// the command itself, including visibility, before asserting its effects.
const waitForEnabled = button => button.and(button.page().locator('button:enabled')).waitFor();

async function openSampleCameras(t, overviewLink) {
  // Only the filtered navigation case needs to render Overview first.
  const page = await openApp(t, overviewLink ?? '#/cleanup?sample=1');
  if (overviewLink) await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
  const cameras = page.getByRole('region', { name: 'Cameras', exact: true })
    .or(page.getByRole('dialog', { name: /^Cameras(?: \(|$)/ }));
  const rename = cameras.getByRole('button', { name: 'Rename ILCE-7RM3', exact: true });
  await rename.waitFor({ timeout: 8000 });
  const search = cameras.getByRole('searchbox', { name: 'Search cameras', exact: true });
  const name = cameras.getByLabel('Display name', { exact: true });
  const save = cameras.getByRole('button', { name: 'Save global rename', exact: true });
  const merge = cameras.getByRole('checkbox', { name: 'Merge these names', exact: true });
  const undo = cameras.getByRole('button', { name: 'Undo', exact: true });
  const redo = cameras.getByRole('button', { name: 'Redo', exact: true });
  const rules = cameras.getByRole('button', { name: 'Camera rules', exact: true });
  const back = cameras.getByRole('button', { name: 'Camera list', exact: true });
  return { page, cameras, rename, search, name, save, merge, undo, redo, rules, back };
}

async function addPattern(scope, pattern, replacement) {
  await scope.getByPlaceholder(/^Regex pattern/).first().fill(pattern);
  await scope.getByPlaceholder('Replacement (empty to strip)').first().fill(replacement);
  await scope.getByRole('button', { name: 'Add Regex', exact: true }).click();
}

test('the Cleanup heading, subtitle and category buttons centre on the panel at every width', async t => {
  const { page } = await openSampleCameras(t);
  const panel = page.locator('.cleanup-categories');
  for (const width of [320, 390, 674, 806, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const result = await panel.evaluate(card => {
      const box = card.getBoundingClientRect();
      const centre = box.left + box.width / 2;
      const title = card.querySelector('.card-title').getBoundingClientRect();
      const reset = card.querySelector('.card-actions').getBoundingClientRect();
      const offsets = ['.card-title', '.card-subtitle', '.segmented'].map(selector => {
        const element = card.querySelector(selector);
        const rect = element.getBoundingClientRect();
        return Math.abs(rect.left + rect.width / 2 - centre);
      });
      return {
        offsets, aligned: getComputedStyle(card.querySelector('.card-title')).textAlign,
        overlap: title.right > reset.left && title.bottom > reset.top,
        fits: card.scrollWidth <= card.clientWidth && [...card.querySelectorAll('button')]
          .every(el => el.scrollWidth <= el.clientWidth + 1),
      };
    });
    assert.equal(result.aligned, 'center');
    assert.ok(result.offsets.every(n => n < 1) && !result.overlap && result.fits, JSON.stringify({ width, result }));
  }
});

const cleanupHelpers = { test, openSampleCameras, readWorkspace, failNextWorkspaceWrite, waitForEnabled };
registerChartVisualTests(openApp);
registerLensTests({ ...cleanupHelpers, openApp, selectFile, snapshot });
registerTableTests({ ...cleanupHelpers, openApp, selectFile, snapshot });
registerMappingTests(cleanupHelpers);
registerValueTests(cleanupHelpers);
registerRuleEditTests(cleanupHelpers);
registerWorkspaceRecoveryTests({ ...cleanupHelpers, openApp, selectFile, snapshot, checkCatalog });
registerWorkspaceTabTests({ test, openApp, readWorkspace });

test('Cleanup category activation keeps keyboard focus and tab order', async t => {
  const { page } = await openSampleCameras(t);
  const categories = page.getByRole('group', { name: 'Rule category' });
  const lensBrands = categories.getByRole('button', { name: 'Lens Brands', exact: true });
  await categories.getByRole('button', { name: 'Camera Brands', exact: true }).focus();
  await page.keyboard.press('Tab');
  assert.equal(await lensBrands.evaluate(button => button === document.activeElement), true);
  await page.keyboard.press('Enter');
  await page.getByRole('region', { name: 'Lens Brands', exact: true }).waitFor();
  assert.equal(await lensBrands.evaluate(button => button === document.activeElement), true);
  await page.keyboard.press('Tab');
  assert.equal(await categories.locator(':focus').innerText(), 'Crop Factors');
});

test('camera rename previews hidden merge targets and keeps the draft after a failed save', async t => {
  const { page, cameras, rename, search, name, save, merge } = await openSampleCameras(t);
  const rows = cameras.getByRole('row').filter({ has: page.getByRole('button', { name: /^Rename / }) });
  assert.equal(await rows.count(), 7);
  // Searching the list must not hide a collision from the preview.
  await search.fill('ILCE-7RM3');
  assert.equal(await rows.count(), 1);
  await rename.click();
  const before = await readWorkspace(page);
  await name.fill('Fujifilm X100F');
  await cameras.getByText(/643 items would change/).waitFor();
  await cameras.getByText(/618 items already use/).waitFor();
  assert.equal(await save.isDisabled(), true);
  await merge.check();
  await waitForEnabled(save);
  await name.fill('My Sony');
  await merge.waitFor({ state: 'hidden' });
  assert.deepEqual(await readWorkspace(page), before);

  await failNextWorkspaceWrite(page);
  await save.click();
  await cameras.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
  assert.equal(await name.inputValue(), 'My Sony');
  assert.deepEqual(await readWorkspace(page), before);
  const renamed = rows.filter({ hasText: 'My Sony' });
  assert.equal(await renamed.count(), 0);
  await save.click();
  await renamed.waitFor();
  await page.reload();
  await renamed.waitFor();
  assert.match(await renamed.innerText(), /Global rename/);
  assert.doesNotMatch(await renamed.innerText(), /Last edit/);
});

test('camera search and Undo survive a trip to rules and a failed Undo can be retried', async t => {
  const { page, cameras, rename, search, name, save, undo, redo, rules, back } = await openSampleCameras(t);
  const before = await readWorkspace(page);
  await search.fill('ILCE-7RM3');
  await rename.click();
  await name.fill('My Sony');
  await save.click();
  const row = cameras.getByRole('row').filter({ hasText: 'ILCE-7RM3' });
  await row.filter({ hasText: 'My Sony' }).waitFor();
  const saved = await readWorkspace(page);
  await rules.click();
  await back.click();
  assert.equal(await search.inputValue(), 'ILCE-7RM3');

  await failNextWorkspaceWrite(page);
  await undo.click();
  await cameras.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
  assert.match(await row.innerText(), /My Sony/);
  assert.deepEqual(await readWorkspace(page), saved);
  await undo.click();
  await row.getByText('Sony α7R III', { exact: true }).waitFor();
  await waitForEnabled(redo);
  assert.ok(await undo.isVisible());
  assert.equal(await undo.isDisabled(), true);
  assert.deepEqual(await readWorkspace(page), before);
});

test('camera Redo survives Overview and a failed retry, then restores Last edit and Undo', async t => {
  const { page, cameras, rename, name, save, undo, redo, rules, back } = await openSampleCameras(t);
  const row = cameras.getByRole('row').filter({ hasText: 'ILCE-7RM3' });
  assert.ok(await redo.isVisible());
  assert.ok(await redo.isDisabled());
  await rename.click();
  await name.fill('My Sony');
  await save.click();
  await row.getByText('My Sony', { exact: true }).waitFor();
  const saved = (await readWorkspace(page)).cleanupRules;
  await waitForEnabled(undo);
  assert.ok(await redo.isDisabled());
  await undo.click();
  await row.getByText('Sony α7R III', { exact: true }).waitFor();
  const undone = (await readWorkspace(page)).cleanupRules;
  await waitForEnabled(redo);
  assert.doesNotMatch(await row.innerText(), /Global rename/);

  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await page.locator('.kpi-value').first().waitFor();
  await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
  await rules.click();
  await waitForEnabled(redo);
  await failNextWorkspaceWrite(page);
  await redo.click();
  await cameras.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
  assert.deepEqual((await readWorkspace(page)).cleanupRules, undone);
  await waitForEnabled(redo);
  assert.ok(await undo.isDisabled());
  await redo.click();
  await back.click();
  await row.getByText('My Sony', { exact: true }).waitFor();
  assert.match(await row.innerText(), /Last edit.*Sony α7R III\s*→\s*My Sony/s);
  assert.match(await row.innerText(), /Global rename/);
  assert.deepEqual((await readWorkspace(page)).cleanupRules, saved);
  await waitForEnabled(undo);
  assert.ok(await redo.isDisabled());
});

test('camera name steps distinguish changes from an overridden database suggestion', async t => {
  const { cameras, rename, name, save } = await openSampleCameras(t);
  const why = cameras.getByRole('button', { name: 'Why this name for ILCE-7RM3?' });
  const steps = cameras.getByRole('list', { name: 'How ILCE-7RM3 is displayed' }).getByRole('listitem');
  const labels = async () => (await steps.allInnerTexts()).map(text => text.match(/Changed|Overridden/g) ?? []);
  const phone = cameras.getByRole('row').filter({ hasText: 'iPhone11,2' });
  assert.doesNotMatch(await phone.innerText(), /Global rename/);
  await why.click();
  assert.deepEqual(await labels(), [[], [], ['Changed'], ['Changed']]);
  await why.click();
  await rename.click();
  await name.fill('My Sony');
  await save.click();
  await cameras.getByRole('row').getByText('My Sony', { exact: true }).waitFor();
  await why.click();
  assert.deepEqual(await labels(), [[], ['Changed'], ['Overridden'], []]);
  assert.match(await steps.nth(1).innerText(), /My Sony/);
  assert.match(await steps.nth(2).innerText(), /Sony Alpha 7R III/);
  await cameras.getByText(/Global rename.*all catalogs/).waitFor();
  await steps.nth(2).getByRole('button').click();
  const match = cameras.getByRole('row').filter({ hasText: 'ILCE-7RM3' });
  assert.match(await match.innerText(), /Sony Alpha 7R III.*Global rename.*My Sony/s);
});

test('camera name details follow actual database and formatting steps into the rules editor', async t => {
  const { cameras, back } = await openSampleCameras(t);
  const why = cameras.getByRole('button', { name: 'Why this name for ILCE-7RM3?' });
  await why.click({ timeout: 4000 });
  const steps = cameras.getByRole('list', { name: 'How ILCE-7RM3 is displayed' });
  const entries = steps.getByRole('listitem');
  assert.equal(await entries.count(), 4);
  assert.match(await entries.nth(2).innerText(), /Sony Alpha 7R III/);
  assert.match(await entries.nth(3).innerText(), /Sony α7R III/);
  await entries.nth(3).getByRole('button').click();
  await cameras.getByRole('button', { name: 'Add Post-Regex' }).waitFor();
  await back.click();
  assert.equal(await why.getAttribute('aria-expanded'), 'true');

  // A long alias list should open on the actual matching rule.
  await cameras.getByRole('button', { name: 'Why this name for iPhone11,2?' }).click();
  const phone = cameras.getByRole('list', { name: 'How iPhone11,2 is displayed' });
  await phone.getByRole('button', { name: /Exact aliases/ }).press('Enter');
  const selected = cameras.getByRole('button', { name: /Exact aliases/, pressed: true });
  assert.ok(await selected.evaluate(el => document.activeElement === el));
  const alias = cameras.getByRole('checkbox', { name: 'Toggle alias iPhone11,2', exact: true });
  assert.ok(await alias.evaluate(el => {
    const row = el.getBoundingClientRect();
    const table = el.closest('table');
    return row.top > table.tHead.getBoundingClientRect().bottom &&
      row.bottom <= table.parentElement.getBoundingClientRect().bottom;
  }));
});

test('camera rules mark affected rows and Undo after visiting Overview preserves the earlier pattern', async t => {
  const { page, cameras, rename, search, name, save, undo, redo, rules, back } = await openSampleCameras(t);
  assert.ok(await undo.isVisible());
  assert.ok(await undo.isDisabled());
  await search.fill('Canon');
  await rules.click();
  assert.ok(await undo.isVisible());
  assert.ok(await undo.isDisabled());
  await addPattern(cameras, '^ILCE-', 'Camera ');
  await cameras.getByRole('status').filter({ hasText: /643 items/ }).waitFor();
  await waitForEnabled(undo);
  const afterPattern = (await readWorkspace(page)).cleanupRules;
  const view = cameras.getByRole('button', { name: 'View 1 changed camera', exact: true });
  const [viewHeight, undoHeight, redoHeight] = await Promise.all([view, undo, redo].map(action =>
    action.evaluate(el => el.getBoundingClientRect().height)));
  assert.ok(viewHeight > 0);
  assert.equal(undoHeight, viewHeight, 'Undo and View should match in height');
  assert.equal(redoHeight, viewHeight, 'Redo and View should match in height');
  await view.click();
  assert.equal(await search.inputValue(), '');
  assert.equal(await cameras.getByRole('button', { name: /^Rename / }).count(), 1);
  const row = cameras.getByRole('row').filter({ hasText: 'ILCE-7RM3' });
  await row.filter({ hasText: 'Last edit' }).waitFor();
  assert.match(await row.innerText(), /Sony α7R III\s*→\s*Camera 7RM3/);

  await cameras.getByRole('button', { name: 'Show all' }).click();
  assert.equal(await cameras.getByRole('button', { name: /^Rename / }).count(), 7);
  await view.click();
  await rename.click();
  await name.fill('My Sony');
  await save.click();
  await row.getByText('My Sony', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await page.locator('.kpi-value').first().waitFor();
  await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
  await rules.click();
  await undo.click();
  await back.click();
  await row.getByText('Camera 7RM3', { exact: true }).waitFor();
  assert.deepEqual((await readWorkspace(page)).cleanupRules, afterPattern);
  await waitForEnabled(redo);
  assert.ok(await undo.isDisabled());

  // Resetting the remaining pattern must also retire the undone exact rename.
  await rules.click();
  await page.getByRole('button', { name: 'Reset all cleanup rules', exact: true }).click();
  await page.locator('dialog:modal').getByRole('button', { name: 'Reset all rules', exact: true }).click();
  await back.click();
  await row.getByText('Sony α7R III', { exact: true }).waitFor();
  assert.ok(await redo.isDisabled());
});

test('Undo covers unmatched camera rules, survives a failed save and expires on a country edit', async t => {
  const { page, cameras, undo, redo, rules, rename } = await openSampleCameras(t);
  const before = (await readWorkspace(page)).cleanupRules;
  await rules.click();
  await addPattern(cameras, '^AbsentModel$', 'New model');
  const pattern = cameras.getByRole('checkbox', { name: 'Toggle regex ^AbsentModel$', exact: true });
  await pattern.waitFor();
  await waitForEnabled(undo);
  await failNextWorkspaceWrite(page);
  await addPattern(cameras, '^ILCE-', 'Unsaved ');
  await cameras.getByRole('alert').filter({ hasText: /storage/i }).waitFor();

  // Hold the acknowledgement after the real save. Removing the rule
  // alone does not mean another edit is safe yet.
  await page.evaluate(() => {
    const lock = window.withWorkspaceLock;
    window.withWorkspaceLock = async action => {
      window.withWorkspaceLock = lock;
      const result = await lock(action);
      await new Promise(resolve => { window.acknowledgeUndo = resolve; });
      return result;
    };
  });
  await undo.click();
  await page.waitForFunction(() => typeof window.acknowledgeUndo === 'function');
  try {
    await pattern.waitFor({ state: 'hidden' });
    assert.deepEqual((await readWorkspace(page)).cleanupRules, before);
    assert.ok(await redo.isDisabled());
  } finally {
    await page.evaluate(() => window.acknowledgeUndo());
  }
  await waitForEnabled(redo);

  // Another committed edit must retire the older action.
  await addPattern(cameras, '^AbsentModel$', 'Different model');
  await pattern.waitFor();
  await waitForEnabled(undo);
  assert.ok(await redo.isDisabled());
  const categories = page.getByRole('group', { name: 'Rule category' });
  await categories.getByRole('button', { name: 'Countries' }).click();
  const countries = page.getByRole('region', { name: 'Countries', exact: true });
  await countries.getByRole('button', { name: 'Country rules', exact: true }).click();
  await addPattern(countries, '^England$', 'United Kingdom');
  await countries.getByRole('checkbox', { name: 'Toggle regex ^England$', exact: true }).waitFor();
  // A busy workspace disables Undo everywhere. Prove the country now owns it.
  await waitForEnabled(countries.getByRole('button', { name: 'Undo', exact: true }));
  await categories.getByRole('button', { name: 'Camera Models' }).click();
  await rename.waitFor();
  assert.ok(await undo.isDisabled());
});

test('global reset requires confirmation and only a confirmed reset retires camera Undo', async t => {
  const { page, cameras, rename, name, save, undo, rules, back } = await openSampleCameras(t);
  const defaults = (await readWorkspace(page)).cleanupRules;
  await rename.click();
  await name.fill('My Sony');
  await save.click();
  const row = cameras.getByRole('row').filter({ hasText: 'ILCE-7RM3' });
  await row.getByText('My Sony', { exact: true }).waitFor();
  const edited = (await readWorkspace(page)).cleanupRules;
  await rules.click();
  const reset = page.getByRole('button', { name: 'Reset all cleanup rules', exact: true });
  const dialog = page.locator('dialog:modal');
  await reset.click();
  await dialog.getByRole('heading', { name: 'Reset all cleanup rules?', exact: true }).waitFor();
  const warning = await dialog.innerText();
  assert.match(warning, /all catalogs/i);
  assert.match(warning, /lens decisions/i);
  assert.match(warning, /lens specifications/i);
  assert.match(warning, /Camera Models/);
  assert.equal(await dialog.getByRole('button', { name: 'Cancel' }).evaluate(b => document.activeElement === b), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual((await readWorkspace(page)).cleanupRules, edited);
  await waitForEnabled(undo);

  const confirm = dialog.getByRole('button', { name: 'Reset all rules', exact: true });
  await failNextWorkspaceWrite(page);
  await reset.click();
  await confirm.click();
  await page.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
  assert.deepEqual((await readWorkspace(page)).cleanupRules, edited);
  await waitForEnabled(undo);

  await reset.click();
  await confirm.click();
  await dialog.waitFor({ state: 'hidden' });
  await back.click();
  await row.getByText('Sony α7R III', { exact: true }).waitFor();
  assert.deepEqual((await readWorkspace(page)).cleanupRules, defaults);
  assert.ok(await undo.isDisabled());
});

test('fullscreen camera editor keeps merge approval reachable and handles Escape before the panel', async t => {
  const { page, cameras, rename, search, name, merge } = await openSampleCameras(t);
  await page.setViewportSize({ width: 390, height: 390 });
  await cameras.getByRole('button', { name: /^View Cameras .* full screen$/ }).click();
  const exit = cameras.getByRole('button', { name: /^Exit full screen for Cameras/ });
  await search.fill('ILCE-7RM3');
  await rename.click();
  await name.fill('Fujifilm X100F');
  await merge.waitFor();
  await page.keyboard.press('Tab');
  // A sticky Save bar can cover a focused checkbox that Playwright considers visible.
  assert.ok(await merge.evaluate(box => {
    const { left, right, top, bottom } = box.getBoundingClientRect();
    return document.activeElement === box && [top + 1, bottom - 1].every(y =>
      document.elementFromPoint((left + right) / 2, y) === box);
  }));
  await page.keyboard.press('Escape');
  await rename.and(page.locator(':focus')).waitFor();
  assert.equal(await name.count(), 0);
  assert.equal(await search.inputValue(), 'ILCE-7RM3');
  // With one matching row, Rename is last and Tab should wrap to search.
  await page.keyboard.press('Tab');
  assert.ok(await search.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(), '');
  assert.ok(await exit.isVisible());
  await rename.click();
  await name.press('Shift+Tab');
  await exit.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Escape');
  await rename.and(page.locator(':focus')).waitFor();
  assert.ok(await exit.isVisible());
});

test('fullscreen chart keeps the background inert and restores focus after a nested dialog', async t => {
  const page = await openApp(t, '#/overview?sample=1');
  const title = 'Shots per Year by Camera Model';
  const expand = page.getByRole('button', { name: `View ${title} full screen`, exact: true });
  await expand.click();
  const full = page.getByRole('dialog', { name: title, exact: true });
  const exit = full.getByRole('button', { name: `Exit full screen for ${title}`, exact: true });
  await exit.and(page.locator(':focus')).waitFor();
  assert.equal(await full.getAttribute('aria-modal'), 'true');
  const nav = page.locator('nav[aria-label="Primary views"]');
  assert.equal(await nav.evaluate(el => Boolean(el.closest('[inert]'))), true);

  const add = full.getByRole('button', { name: `Add ${title} to dashboard`, exact: true });
  await add.click();
  const nativeDialog = page.locator('dialog:modal');
  await nativeDialog.waitFor();
  await page.keyboard.press('Escape');
  await nativeDialog.waitFor({ state: 'hidden' });
  await add.and(page.locator(':focus')).waitFor();
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Escape');
  await expand.and(page.locator(':focus')).waitFor();
  assert.equal(await nav.evaluate(el => Boolean(el.closest('[inert]'))), false);
});

test('a late camera preview cannot bypass the current merge warning', async t => {
  const { page, rename, name, merge, save } = await openSampleCameras(t);
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const preview = db.previewCameraRename.bind(db);
    db.previewCameraRename = async (...args) => {
      const result = await preview(...args);
      if (args[3] === 'Earlier') await new Promise(done => { window.finishPreview = done; });
      return result;
    };
  });
  await rename.click();
  await name.fill('Earlier');
  await page.waitForFunction(() => !!window.finishPreview);
  await name.fill('Fujifilm X100F');
  await merge.waitFor();
  await page.evaluate(() => window.finishPreview());
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await save.isDisabled(), true);
  await merge.check();
  await name.fill('Earlier still');
  assert.equal(await save.isDisabled(), true);
  await name.fill('Fujifilm X100F');
  await merge.waitFor();
  assert.equal(await merge.isChecked(), false);
  assert.equal(await save.isDisabled(), true);
});

test('fullscreen Explorer keeps the data and keyboard inside one panel', async t => {
  const page = await openApp(t, '#/explorer?sample=1');
  const chart = page.locator('section.card').filter({ has: page.locator('.chart-host') });
  await chart.locator('canvas').first().waitFor();
  await chart.getByTitle('Full screen', { exact: true }).click();
  const panel = page.locator('.card.is-fullscreen');
  await panel.getByTitle('Show data table').click();
  await panel.locator('tbody tr').first().waitFor({ timeout: 4000 });
  assert.equal(await page.locator('.is-fullscreen').count(), 1);
  for (let step = 0; step < 8; step++) {
    await page.keyboard.press(step < 5 ? 'Tab' : 'Shift+Tab');
    assert.ok(await panel.evaluate(el => el.contains(document.activeElement)));
  }
  await panel.getByTitle('Hide data table').click();
  await panel.locator('canvas').first().waitFor();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  assert.notEqual(await page.evaluate(() => document.body.style.overflow), 'hidden');
  assert.ok(await chart.getByTitle('Full screen', { exact: true }).evaluate(el => el === document.activeElement));
});

test('fullscreen card titles and toolbars stay separate at phone widths', async t => {
  const page = await openApp(t, '#/travel?sample=1');
  await page.setViewportSize({ width: 390, height: 844 });
  async function checkHeader(name) {
    await page.getByRole('button', { name: 'View ' + name + ' full screen', exact: true }).click();
    const panel = page.locator('.card.is-fullscreen');
    const fits = await panel.evaluate(el => {
      const title = el.querySelector('.card-title');
      const toolbar = el.querySelector('.card-toolbar');
      return title.scrollWidth <= title.clientWidth + 1 &&
        toolbar.getBoundingClientRect().top >= title.getBoundingClientRect().bottom &&
        el.scrollWidth <= el.clientWidth + 1;
    });
    assert.ok(fits, name);
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' });
  }
  await checkHeader('GPS & Location Breakdown');
  await page.getByRole('link', { name: 'Chart Explorer' }).click();
  await page.locator('#exp-save-title').fill('A deliberately long custom chart title');
  await saveFirstChart(page, 'A deliberately long custom chart title');
  await openDashboard(page, 'My charts');
  await checkHeader('A deliberately long custom chart title');
});

test('Explorer keeps the inspected horizontal median across chart layouts', async t => {
  const route = '#/explorer?sample=1&e.type=line&e.x=year_month&e.by=camera&e.m=avg_focal_length_35mm&e.median=y';
  const page = await openApp(t, route);
  await page.setViewportSize({ width: 1360, height: 900 });
  const plot = page.locator('.chart-host');
  const full = page.getByTitle('Full screen', { exact: true });
  const defaultSeries = 'Canon EOS 5D Mark IV';
  const inspectedSeries = 'Fujifilm X100F';
  const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
  const expectLine = (name, reading, labelShown, minWidth = 0, maxWidth = Infinity) =>
    page.waitForFunction(({ echarts, name, reading, labelShown, minWidth, maxWidth }) => {
      const plot = document.querySelector('.chart-host');
      const chart = plot && echarts.getInstanceByDom(plot);
      if (!chart || chart.getWidth() < minWidth || chart.getWidth() > maxWidth) return false;
      const visibleLines = chart.getOption()?.series?.filter(({ markLine }) =>
        markLine?.data[0]?.lineStyle.opacity === 1) ?? [];
      if (visibleLines.length !== 1) return false;
      const [series] = visibleLines;
      const marker = series.markLine.data[0];
      return series.name === name && marker.yAxis === reading && marker.label.show === labelShown;
    }, { echarts, name, reading, labelShown, minWidth, maxWidth });
  const inspect = async () => {
    await plot.press('ArrowDown');
    await plot.press('ArrowDown');
    await expectLine(inspectedSeries, 35.1, true);
    await full.focus();
    await expectLine(inspectedSeries, 35.1, false);
  };

  await expectLine(defaultSeries, 50, false);
  await inspect();
  await full.click();
  await expectLine(inspectedSeries, 35.1, false, 1200);
  await page.keyboard.press('Escape');
  await expectLine(inspectedSeries, 35.1, false, 0, 1000);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectLine(inspectedSeries, 35.1, false, 0, 390);
  await page.getByRole('button', { name: 'Next legend page' }).click();
  await expectLine(inspectedSeries, 35.1, false);
  await page.getByRole('button', { name: 'Previous legend page' }).click();

  const toggleSeries = name => plot.evaluate(async (el, seriesName) => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    echarts.getInstanceByDom(el).dispatchAction({ type: 'legendToggleSelect', name: seriesName });
  }, name);
  await toggleSeries(inspectedSeries);
  await expectLine(defaultSeries, 50, false);
  await toggleSeries(inspectedSeries);
  await expectLine(defaultSeries, 50, false);

  await inspect();
  await page.evaluate(fragment => { location.hash = fragment; }, route.replace('avg_focal_length_35mm', 'avg_iso'));
  await expectLine(defaultSeries, 400, false);
});

test('Explorer renders activity date medians and saves the date reference on a custom dashboard', async t => {
  const route = '#/explorer?sample=1&e.type=area&e.x=year_month&e.by=none&e.m=export_events';
  const page = await openApp(t, route, { viewport: { width: 1360, height: 900 } });
  const checkbox = page.getByRole('checkbox', { name: 'Median Export Date (UTC) · vertical line' });
  const expectReference = async (selector, show) => {
    const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
    await page.waitForFunction(({ echarts, selector, show }) => {
      const plot = document.querySelector(selector);
      const chart = plot && echarts.getInstanceByDom(plot);
      const series = chart?.getOption()?.series;
      if (!series?.some(item => item.data?.length)) return false;
      const reference = series.find(item => item.id?.startsWith('__lrstat_median__:'));
      if (!show) return !reference;
      const marker = reference?.markLine?.data[0];
      return marker?.label.show && /^Median: \d{4}-\d{2}-\d{2} UTC$/.test(marker.label.formatter)
        && Number.isFinite(marker.xAxis);
    }, { echarts, selector, show });
    await echarts.dispose();
  };

  const preview = '.explorer-preview .chart-host';
  await expectReference(preview, true);
  assert.equal(await checkbox.isChecked(), true);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download underlying data as CSV' }).click();
  const csv = await readFile(await (await download).path(), 'utf8');
  assert.match(csv, /^.*median_date_utc\r?\n/);
  assert.match(csv, /,\d{4}-\d{2}-\d{2}\r?$/m);

  await checkbox.uncheck();
  await expectReference(preview, false);
  assert.match(new URL(page.url()).hash, /e\.median=off/);
  await page.reload();
  await expectReference(preview, false);
  assert.equal(await checkbox.isChecked(), false);
  await checkbox.check();
  await expectReference(preview, true);

  await page.locator('#exp-save-title').fill('Export history with median');
  await saveFirstChart(page, 'Export history with median');
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', {
    name: 'Export history with median', exact: true,
  }) });
  await card.evaluate(el => { el.dataset.medianTest = 'activity'; });
  await expectReference('[data-median-test="activity"] .chart-host', true);
});

test('clicking a Color Labels bar applies and clears the filter on both dashboards', async t => {
  const page = await openApp(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 1360, height: 900 });
  const card = page.locator('section.card').filter({
    has: page.getByRole('heading', { name: 'Color Labels', exact: true }),
  });
  const plot = card.locator('.chart-host');
  const count = page.locator('.kpi-value').first();
  const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
  const clickGreen = async onlyGreen => {
    await plot.scrollIntoViewIfNeeded();
    const host = await plot.elementHandle();
    const position = await page.waitForFunction(({ echarts, host, onlyGreen }) => {
      const chart = echarts.getInstanceByDom(host);
      const option = chart?.getOption();
      const labels = option?.yAxis?.[0]?.data?.map(item => item.value ?? item) ?? [];
      const index = labels.indexOf('Green');
      if (index < 0 || (labels.length === 1) !== onlyGreen || !chart.getZr().animation.isFinished()) {
        return false;
      }
      const item = option.series[0].data[index];
      const [left, y] = chart.convertToPixel({ seriesIndex: 0 }, [0, index]);
      const [right] = chart.convertToPixel({ seriesIndex: 0 }, [item.value ?? item, index]);
      const bounds = host.getBoundingClientRect();
      return { x: bounds.left + (left + right) / 2, y: bounds.top + y };
    }, { echarts, host, onlyGreen });
    const { x, y } = await position.jsonValue();
    await position.dispose();
    await host.dispose();
    await page.mouse.click(x, y);
  };

  for (const dashboard of ['Overview', 'Culling & Tags']) {
    await page.getByRole('link', { name: dashboard, exact: true }).click();
    await card.getByText('Click a bar to filter by color label', { exact: true }).waitFor();
    const unfiltered = new URL(page.url()).hash;
    await count.filter({ hasText: /^3,415$/ }).waitFor();
    await clickGreen(false);
    await count.filter({ hasText: /^300$/ }).waitFor();
    assert.equal(new URL(page.url()).hash, unfiltered + '&color=Green');
    await clickGreen(true);
    await count.filter({ hasText: /^3,415$/ }).waitFor();
    assert.equal(new URL(page.url()).hash, unfiltered);
  }
});

test('Tab reaches a scrollable table before wrapping in fullscreen', async t => {
  const page = await openApp(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 390, height: 844 });
  const title = 'Parameter Averages by Year';
  await page.getByRole('button', { name: 'View ' + title + ' full screen' }).click();
  const table = page.getByRole('region', { name: title });
  const focused = page.locator(':focus');
  await table.locator('tbody tr').first().waitFor();
  await page.keyboard.press('Tab');
  await table.and(focused).waitFor();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.activeElement.scrollLeft > 0);
  const columns = [
    'Year', 'Photos', 'Avg Aperture', 'Avg ISO',
    'Avg Focal Length (35mm)', '35mm sources (EXIF / Database / Override)',
  ];
  for (const column of columns) {
    const header = table.getByRole('columnheader', { name: column, exact: true });
    for (const name of [`Sort by ${column}`, `Filter ${column}`]) {
      await page.keyboard.press('Tab');
      await header.getByRole('button', { name, exact: true }).and(focused).waitFor();
    }
  }
  await page.keyboard.press('Tab');
  await page.getByTitle('Exit full screen (Esc)').and(focused).waitFor();
});

test('chart screenshots wait for the whole line to render', async t => {
  const page = await openApp(t, '#/explorer?sample=1&e.type=line&e.x=year_month&e.by=camera');
  const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
  const png = page.getByTitle('Save chart screenshot (PNG)');
  // A canvas exists while ECharts is still revealing the series from left to right.
  const ready = await page.waitForFunction(echarts => {
    const host = document.querySelector('.chart-host');
    const chart = host && echarts.getInstanceByDom(host);
    if (!chart?.getOption()?.xAxis?.[0]?.data?.length) return false;
    const button = document.querySelector('button[aria-label$="screenshot as PNG"]');
    if (!button || button.disabled) return false;
    return { complete: chart.getZr().animation.isFinished() };
  }, echarts);
  assert.deepEqual(await ready.jsonValue(), { complete: true });
  const [file] = await Promise.all([page.waitForEvent('download'), png.click()]);
  assert.match(file.suggestedFilename(), /\.png$/);
});

test('oversized PNG legends report a limit and export after narrowing the breakdown', async t => {
  const route = '#/explorer?e.type=stacked_bar&e.x=year&e.by=city&e.top=';
  const page = await openApp(t, `${route}50`, { viewport: { width: 390, height: 844 } });
  const cities = Array.from({ length: 50 }, (_, i) => `${'The farthest destination on the map '.repeat(18)}${i + 1}`);
  await selectFile(page, snapshot('Large breakdown.lrstat', cities.length, {
    city: cities,
    capture_time: cities.map(() => '2024-01-01T12:00:00'),
    is_video: cities.map(() => false),
    is_virtual_copy: cities.map(() => false),
  }));
  const png = page.getByTitle('Save chart screenshot (PNG)');
  const pager = page.getByRole('button', { name: 'Next legend page' });
  await pager.waitFor();
  await png.click();
  await page.getByText(/This chart is too large to save as PNG/).waitFor({ timeout: 5000 });
  await page.evaluate(hash => { location.hash = hash; }, `${route}5`);
  await page.getByText(/This chart is too large to save as PNG/).waitFor({ state: 'hidden' });
  const [file] = await Promise.all([page.waitForEvent('download'), png.click()]);
  assert.equal((await readFile(await file.path())).subarray(1, 4).toString(), 'PNG');
});

test('Develop tool colours and percentage scale persist when batches reorder tools', async t => {
  const page = await openApp(t, '#/develop');
  const count = 10;
  const rows = Array.from({ length: count }, (_, i) => {
    const tools = [];
    if (i < 4) tools.push({ tool: 'exposure', individual_count: 1, batch_count: 0 });
    if (i < 3) tools.push({ tool: 'contrast', individual_count: 1, batch_count: 0 });
    if (i < 8) tools.push({ tool: 'temperature', individual_count: i < 2 ? 1 : 0, batch_count: 1 });
    return tools;
  });
  await selectFile(page, snapshot('Develop batches.lrstat', count, {
    capture_time: rows.map(() => '2024-01-01T12:00:00'),
    is_video: rows.map(() => false),
    is_virtual_copy: rows.map(() => false),
    develop_history_steps: rows.map(tools => tools.length),
    develop_history_tool_counts: rows,
  }));

  const tool = page.locator('.card').filter({
    has: page.getByRole('heading', { name: 'Recorded Develop Tool Use by Capture Year', exact: true }),
  });
  await tool.getByText(/^Top 3 tools as a share/).waitFor();
  const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
  const read = async top => {
    const handle = await page.waitForFunction(({ echarts, top }) => {
      const host = document.querySelector('.develop-activity-card .chart-host');
      const chart = host && echarts.getInstanceByDom(host);
      const option = chart?.getOption();
      if (option?.series?.[0]?.name !== top) return false;
      return { max: option.yAxis[0].max, colours: Object.fromEntries(option.series.map((series, seriesIndex) =>
        [series.name, chart.getVisual({ seriesIndex }, 'color')])) };
    }, { echarts, top });
    try { return await handle.jsonValue(); } finally { await handle.dispose(); }
  };
  const outside = await read('Exposure');
  await tool.getByRole('checkbox', { name: 'Include likely batches' }).check();
  assert.deepEqual(await read('Temperature'), outside);
  assert.equal(outside.max, 80);
  assert.equal(new Set(Object.values(outside.colours)).size, 3);
  await echarts.dispose();
});

test('city, shoot and collection bars and labels toggle their filters', async t => {
  const page = await openApp(t, '#/travel', { viewport: { width: 390, height: 844 } });
  const longShoot = 'Winter shoot at the northern ridge & the village, first afternoon';
  const longCollection = 'Prints for the summer exhibition + festival, selected photographs';
  const count = 22;
  await selectFile(page, snapshot('Shoots and collections.lrstat', count, {
    capture_time: Array.from({ length: count }, (_, i) => `${2014 + i % 11}-01-01T12:00:00`),
    city: Array.from({ length: count }, (_, i) => i < 11 ? 'Sample city' : 'Another city'),
    shoot_name: Array.from({ length: count }, (_, i) => i < 11 ? 'Sample shoot' : longShoot),
    collections: Array.from({ length: count }, (_, i) => [i < 11 ? 'Sample collection' : longCollection]),
    is_video: Array(count).fill(false),
    is_virtual_copy: Array(count).fill(false),
  }));

  async function toggle(title, label, key, { compressed = false } = {}) {
    const panel = page.locator('.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    const host = panel.locator('.chart-host');
    const png = panel.getByTitle('Save chart screenshot (PNG)');
    await png.and(page.locator(':enabled')).waitFor();
    const chartLabel = await host.evaluate(async (host, label) => {
      const { echarts } = await import('/src/lib/echartsCore.ts');
      const chart = echarts.getInstanceByDom(host);
      const [axis] = chart.getOption().yAxis;
      const display = axis.axisLabel.formatter?.(label) ?? label;
      const item = chart.getZr().storage.getDisplayList(true).find(item => item.style.text === display);
      if (!item) throw new Error(`Could not find the painted category label ${display}`);
      const rect = item.getBoundingRect().clone();
      rect.applyTransform(item.getComputedTransform());
      return {
        x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, display,
        inside: rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= host.clientWidth
          && rect.y + rect.height <= host.clientHeight,
      };
    }, label);
    assert.equal(chartLabel.inside, true);
    if (compressed) {
      assert.notEqual(chartLabel.display, label);
      assert.match(chartLabel.display, /…/);
    } else assert.equal(chartLabel.display, label);
    await host.scrollIntoViewIfNeeded();
    await host.click({ position: { x: chartLabel.x, y: chartLabel.y } });
    await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get(key) === label);
    await png.and(page.locator(':enabled')).waitFor();

    const bar = await host.evaluate(async (host, label) => {
      const { echarts } = await import('/src/lib/echartsCore.ts');
      const chart = echarts.getInstanceByDom(host);
      const options = chart.getOption();
      const index = options.yAxis[0].data.indexOf(label);
      const amount = options.series[0].data[index];
      const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, [amount / 2, label]);
      return { x, y, enterable: options.tooltip[0].enterable };
    }, label);
    assert.equal(bar.enterable, key === 'col');
    const { x, y } = await host.boundingBox();
    await page.mouse.move(x + bar.x, y + bar.y);
    assert.equal(await host.locator('canvas').evaluate(el => getComputedStyle(el.parentElement).cursor), 'pointer');
    if (bar.enterable) {
      const tooltip = panel.locator('.chart-axis-tooltip');
      const seriesList = tooltip.getByRole('region', { name: 'Series values' });
      await seriesList.waitFor();
      const box = await tooltip.boundingBox();
      assert.ok(y + bar.y < box.y || y + bar.y >= box.y + box.height, 'tooltip covers the hovered bar');
      await seriesList.hover();
      await page.mouse.wheel(0, 80);
      await page.waitForFunction(el => el.scrollTop > 0, await seriesList.elementHandle());
    }
    await host.click({ position: { x: bar.x, y: bar.y } });
    await page.waitForURL(url => !new URLSearchParams(url.hash.split('?')[1]).has(key));
  }

  await toggle('Top Shoots / Trips', 'Sample shoot', 'shoot');
  await toggle('Top Cities', 'Sample city', 'city');
  await toggle('Top Shoots / Trips', longShoot, 'shoot', { compressed: true });
  await page.evaluate(() => { location.hash = '#/culling'; });
  await toggle('Top Collections', 'Sample collection', 'col');
  await toggle('Top Collections', longCollection, 'col', { compressed: true });
});

test('Explorer separates literal Other from the remainder in the chart, table and CSV', async t => {
  const route = 'e.x=year&e.by=keyword&e.m=pct&e.top=2';
  const chartRoute = `#/explorer?e.type=stacked_bar_100&${route}`;
  const page = await openApp(t, `${chartRoute}&y=2024`, {
    viewport: { width: 1320, height: 900 }, reducedMotion: 'reduce',
  });
  const tags = ['Other', 'Other', 'Other', 'A', 'A', 'B', 'C', 'D', 'E'];
  await selectFile(page, snapshot('Keywords.lrstat', tags.length, {
    keywords: tags.map(tag => [tag]),
    capture_time: tags.map((_, i) => `${i < 6 ? 2024 : 2023}-01-01T12:00:00`),
    is_video: tags.map(() => false),
    is_virtual_copy: tags.map(() => false),
  }));

  const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
  const result = await page.waitForFunction(charts => {
    const plot = document.querySelector('.explorer-layout .chart-host');
    const chart = plot && charts.getInstanceByDom(plot);
    const option = chart?.getOption();
    if (!option?.series?.[0]?.data?.length || !chart.getZr().animation.isFinished()) return false;
    const drawn = chart.getZr().storage.getDisplayList().filter(item => item.type === 'tspan');
    return {
      series: option.series.map(({ name, data }) => [name, ...data]),
      legend: option.legend.flatMap(row => row.data),
      labels: drawn.map(item => item.style.text),
    };
  }, echarts);
  const { series, legend, labels } = await result.jsonValue();
  assert.deepEqual(series, [['Other', 50], ['A', 33.33], ['Remaining keywords', 16.67]]);
  assert.deepEqual(legend, ['Other', 'A', 'Remaining keywords']);
  for (const label of legend) assert.ok(labels.includes(label), `Missing legend label ${label}`);

  const [chartFile] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download underlying data as CSV' }).click(),
  ]);
  const csv = await readFile(await chartFile.path(), 'utf8');
  assert.deepEqual(csv.trim().split('\n').slice(1), [
    '"2024","Other",50,3,keyword assignments,,6,within_year',
    '"2024","A",33.33,2,keyword assignments,,6,within_year',
    '"2024","Remaining keywords",16.67,1,keyword assignments,,6,within_year',
  ]);

  const tableCells = ['2024', 'Other', '50', '3 of 6',
    '2024', 'A', '33.33', '2 of 6', '2024', 'Remaining keywords', '16.67', '1 of 6'];
  await page.getByRole('button', { name: 'Show underlying data table' }).click();
  const cells = page.locator('tbody td');
  await cells.first().waitFor();
  assert.deepEqual(await cells.allTextContents(), tableCells);
  // Standalone tables get their page from DuckDB, unlike the chart table.
  await page.goto(new URL(`#/explorer?e.type=table&${route}&y=2024`, page.url()).href);
  await page.locator('.explorer-layout .chart-host').waitFor({ state: 'detached' });
  await cells.first().waitFor();
  assert.deepEqual(await cells.allTextContents(), tableCells);
  const [tableFile] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download underlying data as CSV' }).click(),
  ]);
  assert.equal(await readFile(await tableFile.path(), 'utf8'), csv);

  const visitYear = year => page.goto(new URL(`${chartRoute}&y=${year}`, page.url()).href);
  const legendFor = year => page.waitForFunction(({ echarts, year }) => {
    const plot = document.querySelector('.explorer-layout .chart-host');
    const option = plot && echarts.getInstanceByDom(plot)?.getOption();
    if (option?.xAxis?.[0]?.data?.[0] !== String(year)) return false;
    return Object.assign({}, ...option.legend.map(row => row.selected));
  }, { echarts, year });
  await visitYear(2023);
  await legendFor(2023);
  await page.locator('.explorer-layout .chart-host').evaluate((plot, echarts) => {
    echarts.getInstanceByDom(plot).dispatchAction({ type: 'legendToggleSelect', name: 'Other' });
  }, echarts);
  assert.equal((await (await legendFor(2023)).jsonValue()).Other, false);
  await visitYear(2024);
  const selection = await (await legendFor(2024)).jsonValue();
  assert.notEqual(selection.Other, false);
  assert.equal(selection['Remaining keywords'], false);
});

test('oversized Explorer plots keep the full table and CSV, including unmeasured cells', async t => {
  const cities = Array.from({ length: 121 }, (_, i) => `City ${String(i + 1).padStart(3, '0')}`);
  const page = await openApp(t, '#/explorer?e.type=pie&e.x=city&e.top=all');
  await selectFile(page, snapshot('Many cities.lrstat', cities.length, {
    city: cities,
    iso: cities.map((_, i) => i === 0 ? null : 100),
    capture_time: cities.map(() => '2024-01-01T12:00:00'),
    is_video: cities.map(() => false),
    is_virtual_copy: cities.map(() => false),
  }));
  const downloadCsv = async () => {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.explorer-preview > .card').filter({ has: page.getByTitle('Save chart screenshot (PNG)') })
        .getByRole('button', { name: 'Download underlying data as CSV' }).click(),
    ]);
    return (await readFile(await file.path(), 'utf8')).trim().split(/\r?\n/).slice(1);
  };
  const png = page.getByTitle('Save chart screenshot (PNG)');
  await page.getByRole('status').getByText(/This doughnut has 121 slices/).waitFor();
  assert.equal(await png.isDisabled(), true);
  await page.getByRole('button', { name: 'Show underlying data table' }).click();
  await page.getByRole('cell', { name: 'City 121', exact: true }).waitFor();
  assert.equal((await downloadCsv()).length, 121);
  await page.getByRole('button', { name: 'Show Top 10 + Other', exact: true }).click();
  await page.locator('button[title="Save chart screenshot (PNG)"]:enabled').waitFor();
  const reducedPie = await downloadCsv();
  assert.equal(reducedPie.length, 11);
  assert.ok(reducedPie.some(line => line.startsWith('"Other","Total",111,111,')));
  await page.goBack();
  await page.getByRole('status').getByText(/This doughnut has 121 slices/).waitFor();
  await page.evaluate(() => { location.hash = '#/explorer?e.type=pie&e.x=city&e.top=40&e.other=1'; });
  await page.getByRole('status').getByText(/This doughnut has 41 slices/).waitFor();
  assert.equal(await png.isDisabled(), true);
  await page.getByRole('button', { name: 'Show Top 10 + Other', exact: true }).click();
  await page.locator('button[title="Save chart screenshot (PNG)"]:enabled').waitFor();

  await page.evaluate(() => { location.hash = '#/explorer?e.type=heatmap&e.x=city&e.y=year&e.m=avg_iso'; });
  await page.getByRole('status').getByText(/This heatmap has 121 columns × 1 row\./).waitFor();
  assert.equal(await png.isDisabled(), true);
  const show = page.getByRole('button', { name: 'Show underlying data table' });
  if (await show.isVisible()) await show.click();
  await page.getByRole('cell', { name: 'City 121', exact: true }).waitFor();
  const csv = await downloadCsv();
  assert.equal(csv.length, 121);
  assert.match(csv.find(line => line.startsWith('"City 001"')), /^"City 001","2024",,/);
  assert.match(csv.find(line => line.startsWith('"City 121"')), /^"City 121","2024",100,/);
  await page.getByRole('button', { name: 'Show up to 24 columns', exact: true }).click();
  await page.locator('button[title="Save chart screenshot (PNG)"]:enabled').waitFor();
  assert.equal((await downloadCsv()).length, 24);
});

test('Locations combines short lists and narrows a shared city name by country', async t => {
  const page = await openApp(t, '#/overview');
  await selectFile(page, snapshot('Shared city.lrstat', 3, {
    country_raw: ['Canada', 'United States', 'Canada'],
    iso_country_code: ['CA', 'US', 'CA'],
    city: ['Springfield', 'Springfield', 'Ottawa'],
    is_video: [false, false, false],
    is_virtual_copy: [false, false, false],
  }));
  const total = page.locator('.kpi-value').first();
  await total.filter({ hasText: /^3$/ }).waitFor();
  const trigger = page.locator('[data-filter-id="location"] .sfd-trigger');
  const locations = page.getByRole('dialog', { name: 'Locations filter' });
  const countries = locations.getByRole('group', { name: 'Countries', exact: true });
  const cities = locations.getByRole('group', { name: 'Cities', exact: true });
  await trigger.click();
  const canada = countries.getByRole('checkbox', { name: /^Canada\b/ });
  await canada.waitFor();
  const countryDisclosure = countries.getByRole('button', { name: 'Countries', exact: true });
  const cityDisclosure = cities.getByRole('button', { name: 'Cities', exact: true });
  assert.equal(await countryDisclosure.getAttribute('aria-expanded'), 'true');
  assert.equal(await cityDisclosure.getAttribute('aria-expanded'), 'true');
  await countryDisclosure.press('Enter');
  await canada.waitFor({ state: 'hidden' });
  assert.equal(await cityDisclosure.getAttribute('aria-expanded'), 'true');
  await cities.getByRole('checkbox', { name: 'Springfield 2', exact: true }).check();
  await locations.getByText('2 matching', { exact: true }).waitFor();
  const apply = locations.getByRole('button', { name: 'Apply', exact: true });
  await apply.click();
  await total.filter({ hasText: /^2$/ }).waitFor();
  await trigger.click();
  assert.equal(await cities.getByRole('checkbox', { name: 'Springfield 2', exact: true }).isChecked(), true);
  await canada.check();
  await locations.getByText('1 matching', { exact: true }).waitFor();
  await apply.click();
  await total.filter({ hasText: /^1$/ }).waitFor();
  const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.equal(params.get('city'), 'Springfield');
  assert.equal(params.get('country'), 'Canada');
});

test('Ratings & Tags keeps checked keywords across pages and restores disclosure after search', async t => {
  const page = await openApp(t, '#/overview');
  const tags = Array.from({ length: 21 }, (_, i) => String(i + 1).padStart(2, '0'));
  await selectFile(page, snapshot('Tag groups.lrstat', tags.length, {
    keywords: tags.map(tag => [`Keyword ${tag}`]),
    collections: tags.map((tag, i) => [`Collection ${i === 20 ? '20' : tag}`]),
    is_video: tags.map(() => false),
    is_virtual_copy: tags.map(() => false),
  }));
  const total = page.locator('.kpi-value').first();
  await total.filter({ hasText: /^21$/ }).waitFor();
  await page.locator('[data-filter-id="rating"] .sfd-trigger').click();
  const dialog = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  const keywords = dialog.getByRole('group', { name: 'Keywords', exact: true });
  const collections = dialog.getByRole('radiogroup', { name: 'Collections', exact: true });
  const keywordDisclosure = dialog.getByRole('button', { name: 'Keywords', exact: true });
  const collectionDisclosure = dialog.getByRole('button', { name: 'Collections', exact: true });
  const firstKeyword = keywords.getByRole('checkbox', { name: /^Keyword 01\b/ });
  const finalKeyword = keywords.getByRole('checkbox', { name: /^Keyword 21\b/ });
  const more = keywords.getByRole('button', { name: 'Show more keywords', exact: true });
  const search = dialog.getByRole('textbox', { name: 'Search ratings & tags options' });
  await keywordDisclosure.waitFor();
  assert.equal(await keywordDisclosure.getAttribute('aria-expanded'), 'false');
  assert.equal(await keywords.getByRole('checkbox').count(), 0);
  // The All collections shortcut does not count towards the 20-choice threshold.
  assert.equal(await collectionDisclosure.getAttribute('aria-expanded'), 'true');
  const allCollections = collections.getByRole('radio', { name: 'All collections', exact: true });
  assert.ok(await allCollections.isChecked());
  assert.equal(await collections.getByRole('radio').count(), 20);
  await collections.getByRole('button', { name: 'Show more collections', exact: true }).press('Enter');
  assert.equal(await collections.getByRole('radio').count(), 21);

  await keywordDisclosure.press('Enter');
  await more.waitFor();
  assert.equal(await keywords.getByRole('checkbox').count(), 20);
  await finalKeyword.waitFor({ state: 'hidden' });
  await firstKeyword.check();
  await more.press('Enter');
  await finalKeyword.waitFor();
  assert.equal(await keywords.getByRole('checkbox').count(), 21);
  assert.ok(await firstKeyword.isChecked());
  await keywordDisclosure.press('Space');
  await finalKeyword.waitFor({ state: 'hidden' });

  await search.fill('Keyword 21');
  await keywordDisclosure.waitFor({ state: 'hidden' });
  await finalKeyword.check();
  await search.press('Escape');
  assert.equal(await keywordDisclosure.getAttribute('aria-expanded'), 'false');
  await finalKeyword.waitFor({ state: 'hidden' });
  await keywordDisclosure.getByText('2 selected', { exact: true }).waitFor();
  await dialog.getByText('2 matching', { exact: true }).waitFor();

  await collections.getByRole('radio', { name: 'Collection 20', exact: true }).check();
  await dialog.getByText('1 matching', { exact: true }).waitFor();
  assert.equal(await allCollections.isChecked(), false);
  await allCollections.check();
  await dialog.getByText('2 matching', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await total.filter({ hasText: /^2$/ }).waitFor();
  const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.deepEqual(params.getAll('kw'), ['Keyword 01', 'Keyword 21']);
  assert.equal(params.has('col'), false);
});

test('city tables page on screen and export the full selection from any page', async t => {
  const cities = Array.from({ length: 201 }, (_, i) => 'City ' + String(i + 1).padStart(3, '0'));
  const page = await openApp(t, '#/explorer?e.type=table&e.x=city&e.by=none');
  await selectFile(page, snapshot('Cities.lrstat', cities.length, {
    city: cities,
    is_video: cities.map(() => false),
    is_virtual_copy: cities.map(() => false),
  }));

  const next = page.getByRole('button', { name: /next page/i });
  const previous = page.getByRole('button', { name: /previous page/i });
  const names = page.locator('tbody tr td:first-child');
  await names.first().waitFor();
  assert.deepEqual(await names.allTextContents(), cities.slice(0, 200));
  assert.ok(await page.getByText(/1–200 of 201/).isVisible());
  assert.ok(await previous.isDisabled());
  await next.press('Enter');
  await names.first().filter({ hasText: 'City 201' }).waitFor();
  assert.deepEqual(await names.allTextContents(), ['City 201']);
  assert.ok(await next.isDisabled());

  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download underlying data as CSV' }).click(),
  ]);
  const lines = (await readFile(await file.path(), 'utf8')).trim().split(/\r?\n/).slice(1);
  assert.deepEqual(lines.map(line => line.split(',')[0]), cities.map(city => '"' + city + '"'));

  // A different result starts at the first page, even when page two still exists.
  await page.locator('#exp-sort').click();
  await page.getByRole('option', { name: 'Alphabetic Z–A' }).click();
  await names.nth(1).filter({ hasText: 'City 200' }).waitFor();
  assert.deepEqual(await names.allTextContents(), cities.slice(1).reverse());

  await page.locator('#exp-save-title').fill('Cities');
  await saveFirstChart(page, 'Cities');
  await openDashboard(page, 'My charts');
  await next.click();
  await names.first().filter({ hasText: 'City 001' }).waitFor();
  assert.deepEqual(await names.allTextContents(), ['City 001']);
  await previous.click();
  await names.first().filter({ hasText: 'City 201' }).waitFor();
  assert.deepEqual(await names.allTextContents(), cities.slice(1).reverse());
});

test('grouped horizontal plots keep their row controls when series change order', async t => {
  const cities = Array.from({ length: 64 }, (_, i) =>
    `An unusually long city name North ${String(i + 1).padStart(2, '0')} with a shared long suffix`);
  const route = '#/explorer?e.type=stacked_hbar&e.x=city&e.by=keyword';
  const page = await openApp(t, route);
  await selectFile(page, snapshot('Many city labels.lrstat', cities.length, {
    city: cities,
    keywords: cities.map((_, i) => [['Alpha', 'Beta', 'Gamma'][i % 3]]),
    capture_time: cities.map(() => '2024-01-01T12:00:00'),
    is_video: cities.map(() => false),
    is_virtual_copy: cities.map(() => false),
  }));
  const host = page.getByRole('group', { name: /Use arrow keys to scroll the bars/ });
  const state = () => host.evaluate(async el => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    const chart = echarts.getInstanceByDom(el);
    const { yAxis: [axis], dataZoom: [zoom], series } = chart.getOption();
    return {
      start: zoom.startValue, end: zoom.endValue, labels: axis.data.map(axis.axisLabel.formatter),
      order: series.map(item => item.name),
      colors: Object.fromEntries(series.map((item, seriesIndex) => [item.name, chart.getVisual({ seriesIndex }, 'color')])),
    };
  });
  const png = page.locator('button[title="Save chart screenshot (PNG)"]:enabled');
  await png.waitFor();
  const first = await state();
  assert.deepEqual([first.start, first.end], [40, 63]);
  assert.equal(new Set(first.labels).size, 64);
  assert.deepEqual(first.order, ['Alpha', 'Beta', 'Gamma']);
  await page.evaluate(hash => { location.hash = hash; }, route + '&e.series=dim_desc');
  await page.locator('#exp-series-order').getByText('Alphabetic Z–A', { exact: true }).waitFor();
  await png.waitFor();
  const sorted = await state();
  assert.deepEqual(sorted.order, ['Gamma', 'Beta', 'Alpha']);
  assert.deepEqual(sorted.colors, first.colors);
  const rows = page.getByRole('navigation', { name: 'Chart rows', exact: true });
  const next = rows.getByRole('button', { name: 'Next bars', exact: true });
  const previous = rows.getByRole('button', { name: 'Previous bars', exact: true });
  const showRows = label => rows.getByRole('status').getByText(label, { exact: true }).waitFor({ timeout: 5000 });
  await next.click();
  await showRows('25–48 of 64');
  for (let i = 0; i < 2; i++) {
    await next.click();
    await showRows('41–64 of 64');
    assert.equal(await next.isDisabled(), true);
    await previous.click();
    await showRows('25–48 of 64');
  }
  await host.press('PageDown');
  await showRows('41–64 of 64');
  await host.press('PageUp');
  await showRows('25–48 of 64');
  await host.press('End');
  const last = await state();
  assert.deepEqual([last.start, last.end], [0, 23]);
  await page.getByRole('button', { name: /View .* full screen/ }).click();
  await png.waitFor();
  assert.equal((await state()).start, 0);
  await host.press('Home');
  assert.equal((await state()).start, first.start);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download underlying data as CSV', exact: true }).click(),
  ]);
  const csv = await readFile(await file.path(), 'utf8');
  assert.equal(csv.trim().split('\n').length, 65);
  assert.ok(cities.every(label => csv.includes(label)));
});

test('Overview plots the 20 most-used camera models from an imported snapshot', async t => {
  const names = Array.from({ length: 24 }, (_, index) => `Fixture camera ${index + 1}`);
  const cameras = names.flatMap((name, index) => Array(names.length - index).fill(name));
  const page = await openApp(t, '#/overview', { reducedMotion: 'reduce' });
  await selectFile(page, snapshot('Camera model ranking.lrstat', cameras.length, {
    camera_raw: cameras,
    capture_time: cameras.map(() => '2017-02-14T12:00:00'),
    is_video: cameras.map(() => false),
    is_virtual_copy: cameras.map(() => false),
  }));
  const title = 'Shots per Year by Camera Model';
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await card.getByRole('button', { name: `Save ${title} screenshot as PNG` }).and(page.locator(':enabled')).waitFor();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const plotted = await card.locator('.chart-host').evaluate((plot, { echarts }) =>
    echarts.getInstanceByDom(plot).getOption().series.map(({ name }) => name), core);
  assert.deepEqual(plotted.filter(name => name !== 'Other').sort(), names.slice(0, 20).sort());
});

test('phone row controls browse 1,256 bars and still filter the full category label', async t => {
  const names = Array.from({ length: 1256 }, (_, i) =>
    `An unusually long camera model ${String(i + 1).padStart(4, '0')} with a shared suffix`);
  const route = '#/explorer?e.type=hbar&e.x=camera&e.top=all';
  const page = await openApp(t, route, {
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'en-US',
    reducedMotion: 'reduce',
  });
  await selectFile(page, snapshot('Many camera groups.lrstat', names.length, {
    camera_raw: names,
    capture_time: names.map(() => '2024-01-01T12:00:00'),
    is_video: names.map(() => false),
    is_virtual_copy: names.map(() => false),
  }));
  const pager = page.getByRole('navigation', { name: 'Chart rows', exact: true });
  const host = page.getByRole('group', { name: /Use arrow keys to scroll the bars/ });
  const png = page.locator('button[title="Save chart screenshot (PNG)"]:enabled');
  const showRows = label => pager.getByRole('status').getByText(label, { exact: true }).waitFor();
  await png.waitFor();
  await showRows('1–24 of 1,256');
  const next = pager.getByRole('button', { name: 'Next bars' });
  const box = await next.boundingBox();
  assert.ok(box.width >= 44 && box.height >= 44);
  await next.tap();
  await showRows('25–48 of 1,256');
  await host.press('End');
  await showRows('1,233–1,256 of 1,256');
  const [screenshot] = await Promise.all([page.waitForEvent('download'), png.tap()]);
  assert.equal((await readFile(await screenshot.path())).subarray(1, 4).toString(), 'PNG');
  await page.evaluate(hash => { location.hash = hash; }, route + '&e.sort=dim_desc');
  await png.waitFor();
  await showRows('1–24 of 1,256');
  await next.tap();
  await showRows('25–48 of 1,256');
  await host.scrollIntoViewIfNeeded();
  const el = await host.elementHandle();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const located = await page.waitForFunction(({ el, core: { echarts } }) => {
    const chart = echarts.getInstanceByDom(el);
    if (!chart?.getZr().animation.isFinished()) return false;
    const { yAxis: [axis], dataZoom: [zoom] } = chart.getOption();
    const index = zoom.endValue - 2;
    const shape = chart.getModel().getSeriesByIndex(0).getData().getItemGraphicEl(index)?.shape;
    if (!shape) return false;
    const rect = el.getBoundingClientRect();
    return { x: rect.left + shape.x + shape.width / 2, y: rect.top + shape.y + shape.height / 2, label: axis.data[index] };
  }, { el, core });
  const point = await located.jsonValue();
  assert.equal(point.label, names[names.length - 27]);
  await page.touchscreen.tap(point.x, point.y);
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('cam') === point.label, { timeout: 5000 });
  await pager.waitFor({ state: 'hidden' });
});

test('Cleanup warns only for the selection that gained entries when the edit was saved', async t => {
  const { page, cameras, rename, name, save, merge } =
    await openSampleCameras(t, '#/overview?sample=1&cam=Fujifilm+X100F');
  await rename.click();
  await name.fill('Fujifilm X100F');
  await merge.check();
  await save.click();
  await cameras.getByRole('button', { name: 'Undo', exact: true, disabled: false }).waitFor();
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  const warning = page.getByRole('status').filter({ hasText: 'Cleanup added' });
  await warning.waitFor();
  assert.match(await warning.innerText(), /603 items to the camera filter — Fujifilm X100F/);
  await page.locator('.kpi-value').first().filter({ hasText: '1,185' }).waitFor();
  await page.getByRole('button', { name: 'Reset all filters' }).click();
  await warning.waitFor({ state: 'detached' });
  await page.goBack();
  await warning.getByRole('button', { name: 'Dismiss' }).click();
  await warning.waitFor({ state: 'detached' });
});

test('Copy view link identifies the open catalog even when another tab has replaced the cache', async t => {
  const page = await openApp(t, '#/gear');
  const toast = page.locator('.info-toast');
  const moreActions = page.getByRole('button', { name: 'More actions', exact: true });
  const copyViewLink = page.getByRole('menuitem', { name: 'Copy view link', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Copy view link', exact: true });
  const explanation = file => dialog.getByText(`This view uses ${file.name}.`);
  await page.locator('.welcome-actions').waitFor();
  assert.equal(await toast.count(), 0);
  await moreActions.click();
  assert.equal(await copyViewLink.count(), 0);
  await page.keyboard.press('Escape');

  const a = snapshot('Local A.lrstat', 3);
  const b = snapshot(`LocalB-${'Archive'.repeat(25)}.lrstat`, 7);
  await selectFile(page, a);
  const catalogName = (tab, file) => tab.locator('.brand-catalog-name').filter({ hasText: file.name });
  await catalogName(page, a).waitFor();

  const other = await page.context().newPage();
  await other.goto(origin);
  await catalogName(other, a).waitFor();
  await selectFile(other, b);
  const cacheNotice = page.getByText(`This tab is using ${a.name}. The next reload will open ${b.name}.`, { exact: true });
  await cacheNotice.waitFor();
  await moreActions.click();
  await copyViewLink.click();
  await explanation(a).waitFor();
  assert.match(await explanation(a).innerText(), /The link shares settings only\. Recipients use their own catalog\./);
  assert.equal(await toast.count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await cacheNotice.isVisible());

  await page.setViewportSize({ width: 320, height: 800 });
  await page.reload();
  await catalogName(page, b).waitFor();
  assert.equal(await toast.count(), 0);
  assert.equal(await cacheNotice.count(), 0);
  assert.equal(new URL(page.url()).hash, '#/gear');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async value => { window.copied = value; } },
    });
  });
  await moreActions.click();
  await copyViewLink.click();
  await explanation(b).waitFor();
  assert.ok((await dialog.ariaSnapshot()).includes(b.name));
  assert.ok(await explanation(b).evaluate(el => el.scrollWidth <= el.clientWidth),
    'the full catalog name and explanation fit at 320px');
  assert.equal(await toast.count(), 0);
  await dialog.getByRole('button', { name: 'Copy link', exact: true }).click();
  await dialog.getByText('Link copied', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copied), `${origin}/#/gear`);
  assert.equal(await toast.count(), 0);
});
