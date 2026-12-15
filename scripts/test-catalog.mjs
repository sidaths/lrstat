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

async function openApp(t, fragment = '') {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
  );
  await page.goto(origin + '/' + fragment);
  if (!fragment) await page.locator('.welcome-actions').waitFor();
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

test('a direct sample link starts one catalog read, even during Strict Mode replay', async t => {
  const page = await openApp(t, '#/overview?sample=1&y=2023');
  await page.locator('.kpi-value').first().filter({ hasText: /^532$/ }).waitFor();
  const reads = await page.evaluate(() => performance.getEntriesByType('resource')
    .filter(r => new URL(r.name).pathname === '/sample.lrstat').length);
  assert.equal(reads, 1);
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
  await page.locator('.brand-sub-btn').click();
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
  await page.getByText('Simulated storage failure', { exact: false }).waitFor();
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
async function importWorkspace(page, rules, theme) {
  await page.locator('input[accept*=".json"]').setInputFiles({
    name: 'workspace.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 4, cleanupRules: rules, theme })),
  });
}

test('a workspace imported on the welcome screen must pass DuckDB validation', async t => {
  const page = await openApp(t);
  const previous = await readWorkspace(page);
  const rules = structuredClone(previous.cleanupRules);
  // Valid in JavaScript but unsupported by DuckDB. No photos are loaded.
  rules.camera.regexes.push({ id: 'bad', pattern: '(?=Canon)', replacement: 'X', enabled: true });
  const dialog = page.waitForEvent('dialog', { timeout: 8000 });
  await importWorkspace(page, rules);
  const error = await dialog;
  assert.match(error.message(), /camera/i);
  assert.match(error.message(), /regex|pattern|expression/i);
  await error.accept();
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
  await other.locator('html[data-theme="dark"]').waitFor();
  await page.reload();
  await page.locator('.welcome-actions').waitFor();
  const saved = await readWorkspace(page);
  assert.deepEqual(saved.cleanupRules.camera.regexes, rules.camera.regexes);
  const dialog = page.waitForEvent('dialog', { timeout: 8000 });
  await importWorkspace(page, {});
  const error = await dialog;
  assert.match(error.message(), /camera|incomplete/i);
  await error.accept();
  assert.deepEqual(await readWorkspace(page), saved);
});

test('sample actions cannot retire the worker during a pending cleanup edit', async t => {
  const page = await openApp(t);
  await page.getByRole('button', { name: 'Try Sample Catalog' }).click();
  await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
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

test('a bad pattern or failed workspace write keeps the last good rules and rows', async t => {
  const page = await openApp(t);
  const a = snapshot('A.lrstat', 3);
  await selectFile(page, a);
  await checkCatalog(page, a, 3);
  await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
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
  const models = page.locator('.kpi-card').filter({ hasText: 'Camera Models' }).locator('.kpi-value');
  await models.filter({ hasText: /^1$/ }).waitFor();
  await page.evaluate(() => window.releaseOld());
  await page.locator('[data-filter-id="camera"] .sfd-trigger').click();
  const choices = page.getByRole('dialog');
  await choices.getByText('One model', { exact: true }).waitFor();
  assert.equal(await models.innerText(), '1');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Chart Explorer', exact: true }).click();
  await page.getByRole('button', { name: 'Camera Models / Year (100%)' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download underlying data as CSV' }).click();
  const csv = await readFile(await (await download).path(), 'utf8');
  const lines = csv.trim().split(/\r?\n/).slice(1);
  assert.ok(lines.length && lines.every(line => line.includes('"One model"')));
  assert.equal(lines.reduce((n, line) => n + Number(line.split(',').at(-1)), 0), 3);
});
