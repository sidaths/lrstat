import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { readParquet, Table, writeParquet } from 'parquet-wasm/node';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let browser, server, origin, photos;
before(async () => {
  server = await createServer({
    server: { host: '127.0.0.1', port: 0, hmr: false },
    optimizeDeps: { include: ['@maplibre/geojson-vt', '@maplibre/vt-pbf'] },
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

async function openApp(t) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
  );
  await page.goto(origin);
  await page.locator('.welcome-actions').waitFor();
  return page;
}

function snapshot(name, count) {
  const ipc = tableToIPC(photos.slice(0, count), 'stream');
  const buffer = Buffer.from(writeParquet(Table.fromIPCStream(ipc)));
  return { name, mimeType: 'application/octet-stream', buffer };
}

async function selectFile(page, file) {
  await page.locator('.welcome-actions button').first().or(
    page.getByRole('button', { name: 'Import catalog or snapshot' })
  ).click();
  await page.locator('input[accept*=".lrstat"]').setInputFiles(file);
}

async function checkCatalog(page, file, count) {
  await page.locator('.brand-title').filter({ hasText: file.name }).waitFor();
  await page.locator('.kpi-value').first().filter({ hasText: new RegExp('^' + count + '$') }).waitFor();
  assert.equal(await page.locator('.brand-sub span').first().innerText(), count + ' items');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download .lrstat snapshot' }).click();
  assert.deepEqual(await readFile(await (await download).path()), file.buffer);
}

test('a failed save leaves the live database, download and subsequent boot on A', async t => {
  const page = await openApp(t);
  const a = snapshot('A.lrstat', 3);
  const b = snapshot('B.lrstat', 7);
  await selectFile(page, a);
  await checkCatalog(page, a, 3);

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
  await page.getByText('Simulated storage failure', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  assert.deepEqual(await page.evaluate(async () => [window.duringSave, await window.liveCount()]), [3, 3]);
  await checkCatalog(page, a, 3);
  await page.reload();
  await checkCatalog(page, a, 3);
  await selectFile(page, b);
  await checkCatalog(page, b, 7);
  await page.reload();
  await checkCatalog(page, b, 7);
});
