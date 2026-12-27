import { basename } from 'node:path';
import { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

export function registerBrowserFixture(entry, define) {
  let server, browser, origin;
  before(async () => {
    server = await createServer({
      // Parallel browser suites must not replace one another's optimized modules.
      cacheDir: 'node_modules/.vite-tests/' + basename(fileURLToPath(entry), '.mjs'),
      define,
      server: { host: '127.0.0.1', port: 0, hmr: false },
    });
    await server.listen();
    origin = new URL(server.resolvedUrls.local[0]).origin;
    browser = await chromium.launch({ channel: 'chrome' });
  });
  after(async () => {
    try {
      await browser?.close();
    } finally {
      await server?.close();
    }
  });

  return {
    get origin() { return origin; },
    newContext: options => browser.newContext(options),
  };
}
