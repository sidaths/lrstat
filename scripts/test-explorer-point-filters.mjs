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
    optimizeDeps: { include: ['@maplibre/geojson-vt', '@maplibre/vt-pbf'] },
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
const showTable = page => preview(page).getByRole('button', { name: 'Show underlying data table' });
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
  await preview(page).getByRole('button', { name: /^Save .+ screenshot as PNG/ })
    .and(page.locator(':enabled')).waitFor();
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
  await showTable(page).click();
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
  await showTable(page).click();
  await underlying(page).getByText('2024', { exact: true }).waitFor();
  assert.deepEqual(await rows(page).locator('td').allTextContents(), ['2024', 'Total', '1']);
  await page.goBack();
  await page.waitForURL(initial);
  await underlying(page).getByRole('button', { name: 'Filter by 2023' }).waitFor();
});

test('Lens keyboard filtering keeps a camera facet and ranked breakdown bars stay passive', async t => {
  const page = await open(t, 'cbrand=Canon&e.type=bar&e.x=lens&e.by=none&e.top=2');
  await showTable(page).click();
  const lens = underlying(page).getByRole('button', { name: 'Filter by Lens A', exact: true });
  await lens.press('Enter');
  await page.waitForURL(url => url.hash.includes('lens=Lens+A'));
  assert.equal(params(page).get('cbrand'), 'Canon');
  await underlying(page).getByText('Lens A', { exact: true }).waitFor();
  assert.deepEqual(await rows(page).locator('td').allTextContents(), ['Lens A', 'Total', '2']);
  const hideTable = preview(page).getByRole('button', { name: 'Hide underlying data table' });
  assert.ok(await hideTable.evaluate(button => document.activeElement === button));

  await page.goto(`${origin}/#/explorer?sample=1&e.type=stacked_bar&e.by=lens&e.top=2`);
  await preview(page).getByRole('heading', { name: 'Photo Count by Year (Lens)', exact: true }).waitFor();
  const grouped = page.url();
  await selectBar(page, '2024', { cursor: 'default', seriesName: 'Other' });
  assert.equal(page.url(), grouped);
  assert.equal(await preview(page).getByText(/use the data table to filter/).count(), 0);
});
