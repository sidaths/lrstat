import { clickChartAction, waitForChartPng } from './browser/chart-toolbar.mjs';
import { openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { tableFromIPC, tableToIPC, vectorFromArray } from 'apache-arrow';
import { readParquet, Table, writeParquet } from 'parquet-wasm/node';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let server, browser, origin, fixture;
before(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-tests/explorer-point-filters',
    server: { host: '127.0.0.1', port: 5197, hmr: false },
  });
  await server.listen();
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
  const sample = tableFromIPC(readParquet(await readFile('public/sample.lrstat')).intoIPCStream());
  let rows = sample.slice(0, 9);
  const columns = {
    camera_raw: ['Other', 'Other', 'Other', 'Canon EOS R5', 'Canon EOS R5', 'Canon EOS R5', '', 'NIKON D850', 'Canon EOS R5'],
    lens_raw: ['Lens A', 'Lens A', 'Lens B', 'Lens A', 'Lens B', 'Lens C', '', 'Lens C', 'Lens A'],
    capture_time: [
      '2024-01-10', '2024-08-03', '2024-09-01', '2023-10-01', '2024-10-01',
      '2024-10-01', '', '2025-01-01', '2024-04-01',
    ].map(date => date ? `${date}T12:00:00` : ''),
    rating: [0, 3, 3, 3, 3, 3, 3, 3, 2],
    is_video: Array(9).fill(false),
  };
  for (const [key, values] of Object.entries(columns)) {
    rows = rows.setChild(key, vectorFromArray(values, rows.getChild(key).type));
  }
  fixture = Buffer.from(writeParquet(Table.fromIPCStream(tableToIPC(rows, 'stream'))));
});

after(async () => {
  await browser?.close();
  await server?.close();
});

const params = page => new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
const chart = page => page.locator('.explorer-preview .chart-host');
const preview = page => page.locator('.explorer-preview');
const underlying = page => preview(page).getByRole('region', { name: 'Underlying data' });
const showTable = page => clickChartAction(preview(page), 'Show underlying data table');
const rows = page => underlying(page).locator('tbody tr');

async function open(t, query, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 }, reducedMotion: 'reduce', serviceWorkers: 'block', locale: 'en-US',
    ...options,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(15000);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/sample.lrstat') return route.fulfill({ body: fixture });
    return route.continue();
  });
  await page.goto(`${origin}/#/explorer?sample=1&${query}`);
  return page;
}

async function selectBar(page, category, { cursor, seriesName } = {}) {
  await waitForChartPng(preview(page));
  const plot = chart(page);
  await plot.scrollIntoViewIfNeeded();
  const host = await plot.elementHandle();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  try {
    const hit = await page.waitForFunction(({ core: { echarts }, host, category, seriesName }) => {
      const chart = echarts.getInstanceByDom(host);
      const option = chart?.getOption();
      if (!option?.series?.length || !chart.getZr().animation.isFinished()) return false;
      const horizontal = option.yAxis[0].type === 'category';
      const labels = (horizontal ? option.yAxis : option.xAxis)[0].data;
      const i = labels.indexOf(category);
      const seriesIndex = seriesName ? option.series.findIndex(series => series.name === seriesName) : 0;
      const bar = chart.getModel().getSeriesByIndex(seriesIndex)?.getData().getItemGraphicEl(i);
      if (!bar) return false;
      const { x, y, width, height } = bar.shape;
      const rect = host.getBoundingClientRect();
      return { x: rect.left + x + width / 2, y: rect.top + y + height / 2 };
    }, { core, host, category, seriesName });
    const { x, y } = await hit.jsonValue();
    await hit.dispose();
    if (cursor) {
      await page.mouse.move(x, y);
      assert.equal(await plot.locator('canvas').first().evaluate(el => getComputedStyle(el).cursor), cursor);
      await page.mouse.click(x, y);
    } else {
      await page.touchscreen.tap(x, y);
    }
  } finally {
    await host.dispose();
    await core.dispose();
  }
}

test('Camera bars narrow literal Other and keep the active chart and its history', async t => {
  const page = await open(t, 'invdate=1&r=3&e.type=hbar&e.x=camera&e.by=none&e.unk=1&e.top=all'
    + '&e.view=1&e.label1=Models&e.label2=Years&e.alt.type=bar&e.alt.by=none');
  await preview(page).getByText(/use the data table to filter/).waitFor();
  const initial = page.url();
  const length = await page.evaluate(() => history.length);
  await selectBar(page, 'Unknown', { cursor: 'default' });
  assert.equal(page.url(), initial);
  assert.equal(await page.evaluate(() => history.length), length);
  await selectBar(page, 'Other', { cursor: 'pointer' });
  await page.waitForURL(url => url.hash.includes('cam=Other'));
  assert.equal(params(page).get('r'), '3');
  assert.equal(params(page).get('invdate'), '1');
  assert.equal(params(page).get('e.label1'), 'Models');
  await showTable(page);
  await underlying(page).getByText('Other', { exact: true }).waitFor();
  assert.deepEqual(await rows(page).locator('td').allTextContents(), ['Other', 'Total', '2']);
  assert.equal(await underlying(page).getByRole('button', { name: 'Filter by Other' }).count(), 0);
  const filtered = page.url();
  await page.goBack();
  await page.waitForURL(initial);
  await underlying(page).getByRole('button', { name: 'Filter by Other' }).waitFor();
  await page.goForward();
  await page.waitForURL(filtered);
  await page.reload();
  assert.equal(page.url(), filtered);
});

test('Tapping a Year bar intersects precise day bounds and Back restores dates', async t => {
  const page = await open(t, 'd=2023-10-01..2024-08-03&r=3&e.type=bar&e.by=none', {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  await preview(page).getByText(/use the data table to filter/).waitFor();
  const initial = page.url();
  await selectBar(page, '2024');
  await page.waitForURL(url => url.hash.includes('d=2024-01-01..2024-08-03'));
  assert.equal(params(page).get('r'), '3');
  await showTable(page);
  await underlying(page).getByText('2024', { exact: true }).waitFor();
  assert.deepEqual(await rows(page).locator('td').allTextContents(), ['2024', 'Total', '1']);
  await page.goBack();
  await page.waitForURL(initial);
  await underlying(page).getByRole('button', { name: 'Filter by 2023' }).waitFor();
});

test('Capture Date ranks matching days and opens an exact day from its bar', async t => {
  const page = await open(t, 'd=2023-10-01..2024-10-01&r=3&e.type=bar&e.by=none');
  await page.getByRole('button', { name: 'Primary Dimension', exact: true }).click();
  await page.getByRole('option').filter({ has: page.getByText('Capture Date', { exact: true }) }).click();
  await page.waitForURL(url => url.hash.includes('e.x=capture_date') && url.hash.includes('e.sort=metric_desc'));
  const limit = page.getByRole('slider', { name: 'Top categories', exact: true });
  assert.equal(await limit.inputValue(), '10');
  await limit.press('Home');
  await limit.press('ArrowRight');
  await page.waitForURL(url => url.hash.includes('e.top=2'));
  const ranked = page.url();

  await showTable(page);
  await underlying(page).getByRole('button', { name: 'Filter by 2024-10-01' }).waitFor();
  assert.deepEqual(await rows(page).locator('td').allTextContents(), ['2024-10-01', 'Total', '2', '2023-10-01', 'Total', '1']);
  await clickChartAction(preview(page), 'Hide underlying data table');
  await selectBar(page, '2024-10-01', { cursor: 'pointer' });
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('d') === '2024-10-01');
  assert.equal(params(page).get('r'), '3');
  assert.equal(params(page).get('e.x'), 'capture_date');
  await page.goBack();
  await page.waitForURL(ranked);
  await page.reload();
  await page.waitForURL(ranked);
  await showTable(page);
  await underlying(page).getByRole('button', { name: 'Filter by 2023-10-01' }).waitFor();
});

test('Capture Date summarizes ranked and chronological bars in Explorer and saved cards', async t => {
  const page = await open(t, 'e.type=hbar&e.x=capture_date&e.by=none&e.sort=metric_desc&e.top=2');
  const subtitle = preview(page).locator('.card-subtitle');
  const ranked = /^Top 2 shooting days · Select a bar/;
  await subtitle.filter({ hasText: ranked }).waitFor();
  const sort = page.getByRole('button', { name: 'Sort Order', exact: true });
  for (const order of ['Oldest first', 'Newest first']) {
    await sort.click();
    await page.getByRole('option', { name: order, exact: true }).click();
    await subtitle.filter({ hasText: /^2 shooting days · Select a bar/ }).waitFor();
    assert.equal(await subtitle.filter({ hasText: 'Top' }).count(), 0);
  }
  await sort.click();
  await page.getByRole('option', { name: 'Most frequent first', exact: true }).click();
  await subtitle.filter({ hasText: ranked }).waitFor();

  const title = 'Busiest days';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('.custom-board-slot').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await card.getByText('Photo Count · Top 2 shooting days', { exact: true }).waitFor();
});

test('Lens keyboard filtering keeps a camera facet and ranked breakdown bars stay passive', async t => {
  const page = await open(t, 'cbrand=Canon&e.type=bar&e.x=lens&e.by=none&e.top=2');
  await showTable(page);
  const lens = underlying(page).getByRole('button', { name: 'Filter by Lens A', exact: true });
  await lens.press('Enter');
  await page.waitForURL(url => url.hash.includes('lens=Lens+A'));
  assert.equal(params(page).get('cbrand'), 'Canon');
  await underlying(page).getByText('Lens A', { exact: true }).waitFor();
  assert.deepEqual(await rows(page).locator('td').allTextContents(), ['Lens A', 'Total', '2']);
  const returnControl = preview(page).getByRole('button', { name: /^(Hide underlying data table|Chart actions)$/ });
  await returnControl.and(page.locator(':focus')).waitFor();

  await page.goto(`${origin}/#/explorer?sample=1&e.type=stacked_bar&e.by=lens&e.top=2`);
  await preview(page).getByRole('heading', { name: 'Photo Count by Year (Lens)', exact: true }).waitFor();
  const grouped = page.url();
  await selectBar(page, '2024', { cursor: 'default', seriesName: 'Other' });
  assert.equal(page.url(), grouped);
  assert.equal(await preview(page).getByText(/use the data table to filter/).count(), 0);
});
