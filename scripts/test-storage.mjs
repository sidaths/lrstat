import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import ts from 'typescript';

// Run the store in a fresh secure context with native IndexedDB and OPFS.
// Intercept the entire origin so the application cannot also restore on boot.
test('a new page sees only committed snapshots after fallback, abort and clear', {
  timeout: 20_000,
}, async t => {
  const source = await readFile('src/lib/snapshotStore.ts', 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const origin = 'http://localhost';
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    return url.pathname === '/store.js'
      ? route.fulfill({ contentType: 'text/javascript', body: outputText })
      : route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
  });
  await context.addInitScript(() => {
    window.store = import('/store.js').then(m => m.localSnapshotStore);
    window.failFile = () => {
      FileSystemWritableFileStream.prototype.close = async () => { throw new Error('OPFS full'); };
    };
    window.abortCommit = () => {
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = transaction.apply(this, args);
        if (tx.mode === 'readwrite') queueMicrotask(() => tx.abort());
        return tx;
      };
    };
    window.save = async id => {
      const bytes = new Uint8Array(250_000).fill(id);
      await (await window.store).saveSnapshot(bytes, {
        sourceFileName: id + '.lrcat', parquetBytes: bytes.length,
        totalRows: id, photoCount: id, videoCount: 0,
      });
    };
  });
  const page = await context.newPage();
  await page.goto(origin);

  async function reopen(id, expectedFiles) {
    await page.reload();
    const result = await page.evaluate(async () => {
      const cached = await (await window.store).loadSnapshot();
      const root = await navigator.storage.getDirectory();
      let files = 0;
      for await (const _ of root.keys()) files++;
      if (!cached) return { id: null, files };

      const { metadata, bytes } = cached;
      const id = metadata.totalRows;
      if (metadata.sourceFileName !== id + '.lrcat' || bytes.length !== 250_000 ||
          !bytes.every(b => b === id)) throw new Error('Mixed snapshot');
      return { id, files };
    });
    assert.deepEqual(result, { id, files: expectedFiles });
  }

  await page.evaluate(() => window.save(1));
  await reopen(1, 1);
  await page.evaluate(() => { window.failFile(); return window.save(2); });
  await reopen(2, 0);
  await page.evaluate(() => window.save(3));
  await reopen(3, 1);
  for (const failFile of [false, true]) {
    await assert.rejects(page.evaluate(fail => {
      if (fail) window.failFile();
      window.abortCommit();
      return window.save(4);
    }, failFile), /Could not save the snapshot/);
    await reopen(3, 1);
  }
  await assert.rejects(page.evaluate(async () => {
    window.abortCommit();
    await (await window.store).clearSnapshot();
  }), /aborted/);
  await reopen(3, 1);
  await page.evaluate(async () => {
    FileSystemDirectoryHandle.prototype.removeEntry = async () => { throw new Error('Locked file'); };
    await (await window.store).clearSnapshot();
  });
  await reopen(null, 1);
  await page.evaluate(async () => (await window.store).clearSnapshot());
  await reopen(null, 0);
});
