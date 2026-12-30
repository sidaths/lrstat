import { chartMinimum, chartViewLabels, chooseChartView, clickChartAction, getChartAction, getChartPng, previewChart, setChartMinimum, waitForChartPng } from './browser/chart-toolbar.mjs';
import { confirmWorkspaceReplacement } from './workspace-restore.mjs';
import { selectPreset } from './explorer-preset.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { checkCatalog, selectFile } from './browser/catalog-actions.mjs';
import { createEmptyDashboard, openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';
import { failNextWorkspaceWrite, readWorkspace, registerCatalogFixture, registerCatalogSnapshots, snapshotFile } from './browser/catalog-fixture.mjs';
import { registerWorkspaceRecoveryTests } from './workspace-recovery-cases.mjs';
import { registerWorkspaceTabTests } from './workspace-tab-cases.mjs';

const { app, openApp } = registerCatalogFixture(import.meta.url);
const snapshots = registerCatalogSnapshots();
const { snapshot } = snapshots;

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
  const { photos } = snapshots;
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
    await page.goto(app.origin + '/#/culling' + query);
    await page.reload();
    await page.locator('.kpi-card').filter({ hasText: `Total ${noun}` })
      .locator('.kpi-value').filter({ hasText: new RegExp(`^${count}$`) }).waitFor();
    const card = page.locator('section.card').filter({
      has: page.getByRole('heading', { name: 'Pick Rate by Camera Model', exact: true }),
    });
    const threshold = chartMinimum(card);
    await threshold.waitFor();
    assert.equal(await threshold.getAttribute('aria-label'), 'Camera Model threshold, 50+');
    await card.getByText('No matching groups with at least 50 observations', { exact: true }).waitFor();
    const plot = card.locator('.chart-host');
    assert.equal(await plot.count(), 0);
    await setChartMinimum(card, 'None');
    await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('v.cam.min') === '1');
    await page.reload();
    await threshold.waitFor();
    assert.equal(await threshold.getAttribute('aria-label'), 'Camera Model threshold, None');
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
    await tooltip.getByText(`${picked} of ${count} picked`, { exact: true }).waitFor();
    await tooltip.getByText(`${percent} (${population})`, { exact: true }).waitFor();

    await page.goto(app.origin + '/#/overview' + query);
    const yearly = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Avg ISO' }) });
    await yearly.getByRole('columnheader', { name: noun, exact: true }).waitFor();
    await yearly.getByRole('cell', { name: String(count), exact: true }).waitFor();
    await yearly.getByRole('cell', { name: 'f/1.7', exact: true }).waitFor();
    await page.getByRole('heading', { name: `${media ? noun : 'Shots'} per Year by Camera Model` }).waitFor();

    await page.goto(app.origin + '/#/develop' + query);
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

  await page.goto(app.origin + '/#/culling');
  const storage = page.locator('section.card').filter({
    has: page.getByRole('heading', { name: 'Recorded Size by Extension', exact: true }),
  });
  await storage.locator('.card-subtitle').filter({ hasText: /^2 TB · Sizes for 5 of 6 files$/ }).waitFor();
  await clickChartAction(storage, 'Open Recorded Size by Extension in Chart Explorer');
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
  await page.goto(app.origin + '/#/explorer?e.type=table&e.m=total_file_size_mb&' + groups);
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
  await preview.getByRole('button', { name: 'Filter Recorded File Size, applied 1499', exact: true }).click();
  const editor = preview.getByRole('searchbox', { name: 'Filter Recorded File Size', exact: true });
  await editor.fill('MB');
  await editor.press('Enter');
  await preview.getByRole('alert').filter({ hasText: 'Use MB by default' }).waitFor();
  assert.equal(await editor.getAttribute('aria-invalid'), 'true');
  assert.equal(await preview.locator('tbody tr').count(), 1);
  await editor.press('Escape');
  const [download] = await Promise.all([
    page.waitForEvent('download'), button(preview, 'Download underlying data as CSV').click(),
  ]);
  const csv = await readFile(await download.path(), 'utf8');
  assert.match(csv, /"CR3","Total",2000000,/);
  assert.match(csv, /"TIFF","Total",0\.000001,/);
  assert.match(csv, /"ORF","Total",,/);

  await page.goto(app.origin + '/#/explorer?e.type=scatter&e.m=total_file_size_mb&e.ym=median_file_size_mb&e.display=table&e.min=1&' + groups);
  const cr3 = preview.getByRole('row').filter({ hasText: 'CR3' });
  await cell('2 TB', cr3).first().waitFor();
  assert.equal(await cell('2 TB', cr3).count(), 2);
  await filter('2 TB', ['CR3']);
});

test('Explorer tables accept localized grouped hours and validate malformed durations', async t => {
  const route = '#/explorer?e.type=table&e.x=city&e.m=total_edit_seconds&e.top=all';
  const page = await openApp(t, route, { locale: 'de-DE' });
  await selectFile(page, snapshot('Long editing sessions.lrstat', 3, {
    capture_time: Array(3).fill('2025-01-01T12:00:00'),
    is_video: Array(3).fill(false),
    is_virtual_copy: Array(3).fill(false),
    city: ['Long', 'Medium', 'Short'],
    develop_history_steps: [2, 2, 2],
    develop_history_seconds_120: [1234 * 3600 + 65.5, 1201 * 60, 25],
  }));
  const preview = page.locator('.explorer-preview');
  const long = '1.234h 1m 5,5s';
  const cell = (value) => preview.getByRole('cell', { name: value, exact: true });
  await cell(long).waitFor();
  const input = preview.getByRole('searchbox', { name: 'Filter Total Edit Time', exact: true });
  const openFilter = () => preview.getByRole('button', { name: /^Filter Total Edit Time(?:, applied .*)?$/ }).click();
  const apply = async (value, expected) => {
    await input.fill(value);
    await input.press('Enter');
    await page.waitForFunction(expected => {
      const rows = document.querySelectorAll('.explorer-preview .chart-table[aria-busy="false"] tbody tr td:first-child');
      return JSON.stringify([...rows].map(cell => cell.textContent)) === JSON.stringify(expected);
    }, expected);
  };
  await openFilter();
  await apply('> 1,200m', ['Long', 'Medium']);
  await openFilter();
  await apply(long, ['Long']);
  await openFilter();
  for (const malformed of ['1.23h', '1.2,3s']) {
    await input.fill(malformed);
    await input.press('Enter');
    await preview.getByRole('alert').filter({ hasText: 'Use seconds or a duration' }).waitFor();
    assert.equal(await preview.locator('tbody tr').count(), 1);
  }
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

  await page.goto(app.origin + '/#/develop?y=2024&v.crop=table');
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

  await page.goto(app.origin + '/#/develop?v.crop=table');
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
  await page.goto(app.origin + '/#/develop?y=2019');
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
    const subtitle = card.locator('.card-subtitle span').filter({ hasText: explanation });
    await subtitle.waitFor();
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

    const command = await getChartAction(card, action);
    assert.equal(await command.getAttribute('aria-describedby'), await subtitle.getAttribute('id'));
    await command.press('Enter');
    const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
    assert.equal(params.get('e.x'), dimension);
    assert.equal(params.get('y'), '2019');
    const checkExplorerRows = async () => {
      await clickChartAction(previewChart(page), 'Show underlying data table');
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
  await other.goto(app.origin);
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
  await clickChartAction(previewChart(page), 'Download underlying data as CSV');
  const csv = await readFile(await (await download).path(), 'utf8');
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const count = header.split(',').indexOf('row_count');
  assert.ok(lines.length && lines.every(line => line.includes('"One model"')));
  assert.equal(lines.reduce((n, line) => n + Number(line.split(',')[count]), 0), 3);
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


test('fullscreen Explorer keeps the data and keyboard inside one panel', async t => {
  const page = await openApp(t, '#/explorer?sample=1');
  const chart = page.locator('section.card').filter({ has: page.locator('.chart-host') });
  await chart.locator('canvas').first().waitFor();
  await chart.getByTitle('Full screen', { exact: true }).click();
  const panel = page.locator('.card.is-fullscreen');
  await clickChartAction(panel, 'Show underlying data table');
  await panel.locator('tbody tr').first().waitFor({ timeout: 4000 });
  assert.equal(await page.locator('.is-fullscreen').count(), 1);
  for (let step = 0; step < 8; step++) {
    await page.keyboard.press(step < 5 ? 'Tab' : 'Shift+Tab');
    assert.ok(await panel.evaluate(el => el.contains(document.activeElement)));
  }
  await clickChartAction(panel, 'Hide underlying data table');
  await panel.locator('canvas').first().waitFor();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  assert.notEqual(await page.evaluate(() => document.body.style.overflow), 'hidden');
  assert.ok(await chart.getByTitle('Full screen', { exact: true }).evaluate(el => el === document.activeElement));
});

test('leaving fullscreen keeps the header inert during a pending catalog clear', async t => {
  const page = await openApp(t);
  const file = snapshot('Pending clear.lrstat', 3);
  await selectFile(page, file);
  await checkCatalog(page, file, 3);
  await page.evaluate(async () => {
    const { localSnapshotStore } = await import('/src/lib/snapshotStore.ts');
    localSnapshotStore.clearSnapshot = () => new Promise((_, reject) => {
      window.failClear = () => reject(new Error('Clear failed'));
    });
  });
  page.on('dialog', dialog => dialog.accept());
  const more = page.locator('header button[aria-label="More actions"]');
  const canFocusMore = () => more.evaluate(el => {
    el.focus({ preventScroll: true });
    return el === document.activeElement;
  });
  await page.getByRole('button', { name: 'View Data completeness full screen' }).click();
  assert.equal(await canFocusMore(), false);
  const fullscreen = page.getByRole('dialog', { name: 'Data completeness' });
  await fullscreen.getByRole('button', { name: 'Catalog Info', exact: true }).click();
  const info = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  await info.getByRole('button', { name: 'Clear Cache' }).click();
  await page.waitForFunction(() => !!window.failClear);
  await page.keyboard.press('Escape');
  await info.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await page.locator('.is-fullscreen').waitFor({ state: 'hidden' });
  assert.equal(await canFocusMore(), false);

  await page.evaluate(() => window.failClear());
  await page.locator('header:not([inert])').waitFor();
  assert.equal(await canFocusMore(), true);
  await checkCatalog(page, file, 3);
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
      const bounds = title.getBoundingClientRect();
      const controls = toolbar?.getClientRects().length ? toolbar.getBoundingClientRect() : null;
      return title.scrollWidth <= title.clientWidth + 1 &&
        (!controls || controls.top >= bounds.bottom - 1 || controls.left >= bounds.right - 1) &&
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
  await clickChartAction(previewChart(page), 'Download underlying data as CSV');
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
  await page.getByRole('button', { name: 'Open ' + title + ' in Chart Explorer', exact: true }).and(focused).waitFor();
  await page.keyboard.press('Tab');
  await page.getByTitle('Exit full screen (Esc)').and(focused).waitFor();
});

test('chart screenshots wait for the whole line to render', async t => {
  const page = await openApp(t, '#/explorer?sample=1&e.type=line&e.x=year_month&e.by=camera');
  const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
  const png = await getChartPng(previewChart(page));
  const pngControl = await png.elementHandle();
  // A canvas exists while ECharts is still revealing the series from left to right.
  const ready = await page.waitForFunction(({ echarts, button }) => {
    const host = document.querySelector('.chart-host');
    const chart = host && echarts.getInstanceByDom(host);
    if (!chart?.getOption()?.xAxis?.[0]?.data?.length) return false;
    if (button.disabled) return false;
    return { complete: chart.getZr().animation.isFinished() };
  }, { echarts, button: pngControl });
  assert.deepEqual(await ready.jsonValue(), { complete: true });
  await pngControl.dispose();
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
  const savePng = async () => (await getChartPng(previewChart(page))).click();
  const pager = page.getByRole('button', { name: 'Next legend page' });
  await pager.waitFor();
  await savePng();
  await page.getByText(/This chart is too large to save as PNG/).waitFor({ timeout: 5000 });
  await page.evaluate(hash => { location.hash = hash; }, `${route}5`);
  await page.getByText(/This chart is too large to save as PNG/).waitFor({ state: 'hidden' });
  const [file] = await Promise.all([page.waitForEvent('download'), savePng()]);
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

  const region = tool.getByRole('region', { name: 'Recorded Develop Tool Use by Capture Year', exact: true });
  assert.deepEqual(await chartViewLabels(tool), ['Chart', 'Table']);
  const chartWidth = await tool.evaluate(el => el.clientWidth);
  await chooseChartView(tool, 'Table');
  await region.getByRole('rowheader', { name: '2024' }).waitFor();
  assert.equal(await tool.evaluate(el => el.clientWidth), chartWidth);
  assert.ok(await tool.evaluate(el => el.clientWidth < el.parentElement.clientWidth * 0.5));
  await page.setViewportSize({ width: 390, height: 844 });
  const first = region.getByRole('rowheader', { name: '2024' });
  const before = (await first.boundingBox()).x;
  await region.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(el => el.scrollLeft > 0, await region.elementHandle());
  assert.ok(Math.abs((await first.boundingBox()).x - before) < 2);
  await page.keyboard.press('Tab');
  await region.getByRole('button', { name: 'Sort by Capture year', exact: true }).and(page.locator(':focus')).waitFor();
});

test('country, city, shoot and collection bars and labels toggle their filters', async t => {
  const page = await openApp(t, '#/travel', { viewport: { width: 390, height: 844 } });
  const longShoot = 'Winter shoot at the northern ridge & the village, first afternoon';
  const longCollection = 'Prints for the summer exhibition + festival, selected photographs';
  const count = 22;
  const countries = ['Canada', 'France', 'Italy', 'Spain', 'Germany', 'Japan', 'India', 'Kenya', 'Finland',
    'Norway', 'Sweden', 'Chile', 'Peru', 'Brazil', 'Australia', 'Belgium', 'Thailand', 'Vietnam'];
  await selectFile(page, snapshot('Shoots and collections.lrstat', count, {
    capture_time: Array.from({ length: count }, (_, i) => `${2014 + i % 11}-01-01T12:00:00`),
    city: Array.from({ length: count }, (_, i) => i < 11 ? 'Sample city' : 'Another city'),
    country_raw: Array.from({ length: count }, (_, i) => countries[i % countries.length]),
    shoot_name: Array.from({ length: count }, (_, i) => i < 11 ? 'Sample shoot' : longShoot),
    collections: Array.from({ length: count }, (_, i) => [i < 11 ? 'Sample collection' : longCollection]),
    is_video: Array(count).fill(false),
    is_virtual_copy: Array(count).fill(false),
  }));

  async function toggle(title, label, key, { compressed = false } = {}) {
    const panel = page.locator('.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    const host = panel.locator('.chart-host');
    await waitForChartPng(panel);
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
    await waitForChartPng(panel);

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
      assert.ok(x + bar.x < box.x || x + bar.x >= box.x + box.width ||
        y + bar.y < box.y || y + bar.y >= box.y + box.height, 'tooltip covers the hovered point');
      await seriesList.hover();
      await page.mouse.wheel(0, 80);
      await page.waitForFunction(el => el.scrollTop > 0, await seriesList.elementHandle());
      const barReceivesPointer = await host.evaluate((plot, { x, y }) => {
        const { left, top } = plot.getBoundingClientRect();
        const hit = document.elementFromPoint(left + x, top + y);
        return plot.contains(hit) && !hit?.closest('.chart-axis-tooltip');
      }, bar);
      assert.ok(barReceivesPointer, `The bar for ${label} must remain clickable after scrolling its tooltip`);
    }
    await host.click({ position: { x: bar.x, y: bar.y } });
    await page.waitForURL(url => !new URLSearchParams(url.hash.split('?')[1]).has(key));
  }

  const countryHost = page.locator('.card').filter({
    has: page.getByRole('heading', { name: 'Top Countries', exact: true }),
  }).locator('.chart-host');
  await countryHost.locator('canvas').first().waitFor();
  await page.waitForFunction(async ({ host, countries }) => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    const display = echarts.getInstanceByDom(host)?.getZr().storage.getDisplayList(true)
      .filter(item => !item.ignore && !item.invisible).map(item => item.style?.text);
    return countries.every(country => display?.includes(country));
  }, { host: await countryHost.elementHandle(), countries });
  await toggle('Top Countries', 'Canada', 'country');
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
    clickChartAction(previewChart(page), 'Download underlying data as CSV'),
  ]);
  const csv = await readFile(await chartFile.path(), 'utf8');
  assert.deepEqual(csv.trim().split('\n').slice(1), [
    '"2024","Other",50,3,keyword assignments,,6,within_year',
    '"2024","A",33.33,2,keyword assignments,,6,within_year',
    '"2024","Remaining keywords",16.67,1,keyword assignments,,6,within_year',
  ]);

  const tableCells = ['2024', 'Other', '50', '3 of 6',
    '2024', 'A', '33.33', '2 of 6', '2024', 'Remaining keywords', '16.67', '1 of 6'];
  await clickChartAction(previewChart(page), 'Show underlying data table');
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
    clickChartAction(previewChart(page), 'Download underlying data as CSV'),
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
      clickChartAction(previewChart(page), 'Download underlying data as CSV'),
    ]);
    return (await readFile(await file.path(), 'utf8')).trim().split(/\r?\n/).slice(1);
  };
  const screenshotDisabled = async () => (await getChartPng(previewChart(page))).isDisabled();
  await page.getByRole('status').getByText(/This doughnut has 121 slices/).waitFor();
  assert.equal(await screenshotDisabled(), true);
  await clickChartAction(previewChart(page), 'Show underlying data table');
  await page.getByRole('cell', { name: 'City 121', exact: true }).waitFor();
  assert.equal((await downloadCsv()).length, 121);
  await page.getByRole('button', { name: 'Show Top 10 + Other', exact: true }).click();
  await waitForChartPng(previewChart(page));
  const reducedPie = await downloadCsv();
  assert.equal(reducedPie.length, 11);
  assert.ok(reducedPie.some(line => line.startsWith('"Other","Total",111,111,')));
  await page.goBack();
  await page.getByRole('status').getByText(/This doughnut has 121 slices/).waitFor();
  await page.evaluate(() => { location.hash = '#/explorer?e.type=pie&e.x=city&e.top=40&e.other=1'; });
  await page.getByRole('status').getByText(/This doughnut has 41 slices/).waitFor();
  assert.equal(await screenshotDisabled(), true);
  await page.getByRole('button', { name: 'Show Top 10 + Other', exact: true }).click();
  await waitForChartPng(previewChart(page));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { location.hash = '#/explorer?e.type=heatmap&e.x=city&e.y=year&e.m=avg_iso'; });
  const message = page.getByRole('status').getByText(/This heatmap has 121 columns × 1 row\./);
  await message.waitFor();
  assert.equal(await message.evaluate(el => {
    const area = el.closest('.card').getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const lines = [...range.getClientRects()];
    return lines.length > 1 && lines.every(line => line.left >= area.left && line.right <= area.right);
  }), true);
  assert.equal(await screenshotDisabled(), true);
  if (!await page.getByRole('cell', { name: 'City 121', exact: true }).isVisible()) {
    await clickChartAction(previewChart(page), 'Show underlying data table');
  }
  await page.getByRole('cell', { name: 'City 121', exact: true }).waitFor();
  const csv = await downloadCsv();
  assert.equal(csv.length, 121);
  assert.match(csv.find(line => line.startsWith('"City 001"')), /^"City 001","2024",,/);
  assert.match(csv.find(line => line.startsWith('"City 121"')), /^"City 121","2024",100,/);
  await page.getByRole('button', { name: 'Show up to 24 columns', exact: true }).click();
  await waitForChartPng(previewChart(page));
  assert.equal((await downloadCsv()).length, 24);
});

test('narrow Gear histograms and hour charts keep the plotted axes readable', async t => {
  const page = await openApp(t, '#/gear', { viewport: { width: 1000, height: 900 }, reducedMotion: 'reduce' });
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const bucket = (labels) => hours.map(i => labels[i % labels.length]);
  const epochHour = Date.UTC(2024, 0, 1) / 3_600_000;
  await selectFile(page, snapshot('Wide exposure range.lrstat', 24, {
    capture_time: hours.map(i => `2024-01-01T${String(i).padStart(2, '0')}:15:00`),
    activity_hours: hours.map(i => [{ epoch_hour: epochHour + i, develop_actions: 0, export_events: i + 1 }]),
    is_video: hours.map(() => false),
    is_virtual_copy: hours.map(() => false),
    aperture_bucket: bucket(['<=f/1.4', 'f/1.8–2.0', 'f/2.2–2.8', 'f/3.2–4.0', 'f/4.5–5.6',
      'f/6.3–8.0', 'f/9–11', 'f/13–16', 'f/18+']),
    iso_bucket: bucket(['<=100', '125–200', '250–400', '500–800', '1000–1600', '2000–3200', '4000–6400', '8000+']),
    shutter_seconds: bucket([1 / 8000, 1 / 1000, 1 / 250, 1 / 60, 1 / 10, 0.5, 2, 15]),
  }));
  const paintedTicks = async panel => {
    await waitForChartPng(panel);
    return panel.locator('.chart-host').evaluate(async host => {
      const { echarts } = await import('/src/lib/echartsCore.ts');
      const chart = echarts.getInstanceByDom(host);
      const [axis] = chart.getOption().xAxis;
      const ticks = chart.getZr().storage.getDisplayList(true).flatMap(item => {
        if (item.ignore || item.invisible || !axis.data.includes(item.style?.text)) return [];
        const rect = item.getBoundingRect().clone();
        rect.applyTransform(item.getComputedTransform());
        return [{ label: item.style.text, x: rect.x, right: rect.x + rect.width }];
      }).sort((a, b) => a.x - b.x);
      return { count: axis.data.length, ticks };
    });
  };
  for (const title of ['Aperture Distribution', 'Shutter Speed Distribution', 'ISO Sensitivity Distribution']) {
    const panel = page.locator('.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    const { count, ticks } = await paintedTicks(panel);
    assert.ok(count >= 8);
    assert.equal(new Set(ticks.map(tick => tick.label)).size, count, title);
  }
  await page.setViewportSize({ width: 425, height: 844 });
  for (const metric of ['count', 'export_events']) {
    await page.evaluate(metric => { location.hash = `#/explorer?e.type=line&e.x=hour&e.m=${metric}&e.sort=dim_asc`; }, metric);
    const preview = page.locator('.explorer-preview');
    await preview.getByRole('heading', { name: metric === 'count' ? /Hour of Day/ : /Export Hour/ }).waitFor();
    const { count, ticks } = await paintedTicks(preview);
    assert.equal(count, 24);
    assert.ok(ticks.length >= 5);
    assert.ok(ticks.every((tick, index) => index === 0 || ticks[index - 1].right <= tick.x),
      `overlapping hour ticks in ${metric}: ${JSON.stringify(ticks)}`);
  }
});

test('ISO band and median have gaps at missing readings and missing years', async t => {
  const page = await openApp(t, '#/explorer?e.type=line&e.by=none&e.m=iso_percentile_range');
  const years = [2019, 2019, 2020, 2021, 2022, 2022, 2024, 2024];
  await selectFile(page, snapshot('Sparse ISO.lrstat', years.length, {
    capture_time: years.map(year => `${year}-04-15T11:00:00`),
    iso: [100, 800, 400, null, 200, 1000, 400, 800],
    is_virtual_copy: years.map(() => false),
    is_video: years.map(() => false),
  }));
  const card = previewChart(page);
  await waitForChartPng(card);
  const result = await card.locator('.chart-host').evaluate(async host => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    const chart = echarts.getInstanceByDom(host);
    const option = chart.getOption();
    const fill = chart.getModel().getSeriesByIndex(2);
    const median = chart.getModel().getSeriesByIndex(0);
    const path = (series, type) => {
      let path;
      chart.getViewOfSeriesModel(series).group.traverse(item => {
        if (item.type === type) path = item;
      });
      return path;
    };
    const band = path(fill, 'ec-polygon');
    const line = path(median, 'ec-polyline');
    // The renderer leaves dummy lower-edge coordinates at gaps but starts a
    // new polygon on every valid segment of the upper edge.
    const starts = [];
    band.buildPath({ moveTo: x => starts.push(x), lineTo() {}, closePath() {} }, band.shape);
    const readings = points => option.xAxis[0].data.map((_, i) => Number.isFinite(points[i * 2 + 1]));
    const singleReadingY = chart.convertToPixel({ seriesIndex: 0 }, [1, 400])[1];
    return {
      years: option.xAxis[0].data,
      median: readings(line.shape.points),
      upper: readings(band.shape.points),
      separateSegments: starts.length === 3 && starts.every((x, i) => Math.abs(x - band.shape.points[[0, 6, 10][i]]) < 1),
      singleReading: [band.shape.stackedOnPoints[3], band.shape.points[3]].every(y => Math.abs(y - singleReadingY) < 1),
    };
  });
  assert.deepEqual(result.years, ['2019', '2020', '2021', '2022', '2023', '2024']);
  assert.deepEqual(result.median, [true, true, false, true, false, true]);
  assert.deepEqual(result.upper, result.median);
  assert.ok(result.separateSegments, 'the filled path must not span either gap');
  assert.ok(result.singleReading, 'one reading should collapse the range at its measured ISO');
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
    clickChartAction(previewChart(page), 'Download underlying data as CSV'),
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
  await waitForChartPng(previewChart(page));
  const first = await state();
  assert.deepEqual([first.start, first.end], [40, 63]);
  assert.equal(new Set(first.labels).size, 64);
  assert.deepEqual(first.order, ['Alpha', 'Beta', 'Gamma']);
  await page.evaluate(hash => { location.hash = hash; }, route + '&e.series=dim_desc');
  await page.locator('#exp-series-order').getByText('Alphabetic Z–A', { exact: true }).waitFor();
  await waitForChartPng(previewChart(page));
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
  await waitForChartPng(previewChart(page));
  assert.equal((await state()).start, 0);
  await host.press('Home');
  assert.equal((await state()).start, first.start);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    clickChartAction(previewChart(page), 'Download underlying data as CSV'),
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
  await waitForChartPng(card);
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
  const showRows = label => pager.getByRole('status').getByText(label, { exact: true }).waitFor();
  await waitForChartPng(previewChart(page));
  await showRows('1–24 of 1,256');
  const next = pager.getByRole('button', { name: 'Next bars' });
  const box = await next.boundingBox();
  assert.ok(box.width >= 44 && box.height >= 44);
  await next.tap();
  await showRows('25–48 of 1,256');
  await host.press('End');
  await showRows('1,233–1,256 of 1,256');
  const [screenshot] = await Promise.all([page.waitForEvent('download'), (await getChartPng(previewChart(page))).tap()]);
  assert.equal((await readFile(await screenshot.path())).subarray(1, 4).toString(), 'PNG');
  await page.evaluate(hash => { location.hash = hash; }, route + '&e.sort=dim_desc');
  await waitForChartPng(previewChart(page));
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
  await other.goto(app.origin);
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
  assert.equal(await page.evaluate(() => window.copied), `${app.origin}/#/gear`);
  assert.equal(await toast.count(), 0);
});

registerWorkspaceRecoveryTests({ test, openApp, selectFile, snapshot, checkCatalog, readWorkspace, failNextWorkspaceWrite });
registerWorkspaceTabTests({ test, openApp, readWorkspace });
