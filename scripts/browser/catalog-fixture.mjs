import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before } from 'node:test';
import { tableFromIPC, tableToIPC, vectorFromArray } from 'apache-arrow';
import { readParquet, Table, writeParquet, WriterPropertiesBuilder } from 'parquet-wasm/node';
import { registerBrowserFixture } from './fixture.mjs';

export function registerCatalogFixture(entry) {
  const app = registerBrowserFixture(entry);

  async function openApp(t, fragment = '', options = {}) {
    const context = await app.newContext({ ...options, serviceWorkers: 'block' });
    t.after(() => context.close());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack || error.message));
    t.after(() => assert.deepEqual(errors, []));
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === app.origin ? route.continue() : route.abort()
    );
    await page.goto(app.origin + '/' + fragment);
    if (!fragment) await page.locator('.welcome-actions').waitFor();
    return page;
  }

  return { app, openApp };
}

export function registerCatalogSnapshots() {
  let photos;
  before(async () => {
    photos = tableFromIPC(readParquet(await readFile('public/sample.lrstat')).intoIPCStream());
  });

  function snapshot(name, count, columns = {}, metadata) {
    let rows = photos.slice(0, count);
    for (const [key, values] of Object.entries(columns)) {
      assert.equal(values.length, count, key);
      rows = rows.setChild(key, vectorFromArray(values, rows.getChild(key).type));
    }
    return snapshotFile(name, rows, metadata);
  }

  return {
    get photos() { return photos; },
    snapshot,
  };
}

export function snapshotFile(name, rows, metadata) {
  const ipc = tableToIPC(rows, 'stream');
  const properties = metadata ? new WriterPropertiesBuilder()
    .setKeyValueMetadata(new Map([['lrstat_meta', JSON.stringify(metadata)]]))
    .build() : undefined;
  const buffer = Buffer.from(writeParquet(Table.fromIPCStream(ipc), properties));
  return { name, mimeType: 'application/octet-stream', buffer };
}

export const readWorkspace = page => page.evaluate(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1')));

// Fail one workspace write so the same action can be retried.
export async function failNextWorkspaceWrite(page) {
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key !== 'lrstat.workspace.v1') return write.call(this, key, value);
      Storage.prototype.setItem = write;
      throw new DOMException('Full', 'QuotaExceededError');
    };
  });
}
