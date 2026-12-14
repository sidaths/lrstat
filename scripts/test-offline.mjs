import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';

let browser, server, origin, outDir;
before(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'lrstat-offline-'));
  // Check the files a static host actually receives, without Vite dev middleware.
  const config = { build: { outDir }, logLevel: 'error' };
  await build(config);
  server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
});

after(async () => {
  await browser?.close();
  await server?.close();
  if (outDir) await rm(outDir, { recursive: true });
});

async function localPage(t) {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
  t.after(() => context.close());
  const paths = new Set();
  const blocked = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      blocked.push(url.href);
      return route.abort();
    }
    paths.add(url.pathname);
    return route.continue();
  });
  const page = await context.newPage();
  const count = page.locator('.kpi-value').filter({ hasText: /^3,415$/ });
  const button = name => page.getByRole('button', { name, exact: true });
  return { page, count, button, paths, blocked };
}

for (const variant of ['eh', 'mvp']) {
  test(`cold ${variant} browser opens, downloads and restores Parquet using only local assets`, async t => {
    const { page, count, button, paths, blocked } = await localPage(t);
    if (variant === 'mvp') {
      // Simulate failed feature detection on the page. The worker still runs
      // the actual MVP module and verifies its extension signatures normally.
      await page.addInitScript(() => { WebAssembly.validate = () => false; });
    }
    const checkOverview = async () => {
      const error = page.locator('.error-banner');
      await count.or(error).first().waitFor();
      assert.deepEqual(blocked, []);
      assert.deepEqual(await error.allTextContents(), []);
      assert.ok([...paths].some(path => path.includes(`duckdb-${variant}-`) && path.endsWith('.wasm')));
      assert.ok(paths.has(`/assets/duckdb/v1.4.3/wasm_${variant}/parquet.duckdb_extension.wasm`));
    };

    await page.goto(origin);
    await button('Try Sample Catalog').click();
    await checkOverview();
    const downloading = page.waitForEvent('download');
    await button('Download .lrstat snapshot').click();
    const download = await downloading;
    const buffer = await readFile(await download.path());
    assert.deepEqual(buffer, await readFile('public/sample.lrstat'));

    await button('Exit Sample').click();
    await page.locator('.welcome-actions button').first().click();
    await page.locator('input[accept*=".lrstat"]').setInputFiles({
      name: download.suggestedFilename(), mimeType: 'application/octet-stream', buffer,
    });
    await checkOverview();
    paths.clear();
    await page.reload();
    await checkOverview();
  });
}

test('a failed Parquet request releases the worker and allows retry without reloading', async t => {
  const { page, count, button, blocked } = await localPage(t);
  await page.route(`${origin}/**/parquet.duckdb_extension.wasm`, route => route.abort(), { times: 1 });
  await page.goto(origin);
  const start = button('Try Sample Catalog');
  const worker = page.waitForEvent('worker', w => w.url().includes('duckdb-browser-'));
  await start.click();
  await page.getByRole('alert').filter({ hasText: /Parquet/ }).waitFor();
  await start.click();
  await count.first().waitFor();
  assert.ok(!page.workers().includes(await worker));
  assert.deepEqual(blocked, []);
});
