import { confirmWorkspaceReplacement } from './workspace-restore.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { readParquet, Table, writeParquet } from 'parquet-wasm/node';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const sessionKey = 'lrstat.cloud.session.v1';
const accountKey = 'lrstat.cloud.account.v1';
const workspaceKey = 'lrstat.workspace.v1';
const gisUrl = 'https://accounts.google.com/gsi/client';
const gisScript = `
  window.google = { accounts: { oauth2: {
    initTokenClient(config) {
      return { requestAccessToken(request) {
        window.oauthRequest = [config.login_hint ?? null, request];
        config.callback({ access_token: window.driveToken ?? 'A', expires_in: window.driveLifetime ?? 3600 });
      }};
    },
    revoke(token, done) {
      window.revoked = token;
      done({ successful: !window.failRevocation });
    }
  } } };
`;
const credentials = (token, expiresAt = Date.now() + 3_600_000) => ({
  providerId: 'google-drive', accessToken: token, expiresAt,
  account: { displayName: token, email: token + '@example.invalid' },
});
const workspaceFile = (name, version = '1') => ({
  name: name + '.lrstat-workspace', id: name, version,
  modifiedTime: '2026-01-02T03:04:05Z',
});
const snapshotFile = (name, version = '1') => ({
  name: name + '.lrstat', id: name, version,
  modifiedTime: '2026-01-02T03:04:05Z',
});
const defaultWorkspace = token => workspaceFile(token + ' workspace');

let browser, configured, unconfigured, parquet, replacementParquet, cache;
before(async () => {
  cache = await mkdtemp(join(tmpdir(), 'lrstat-drive-'));
  const launch = async client => {
    const server = await createServer({
      cacheDir: join(cache, client || 'unconfigured'),
      define: { 'import.meta.env.VITE_GOOGLE_CLIENT_ID': JSON.stringify(client) },
      server: { host: '127.0.0.1', port: 0, hmr: false },
    });
    await server.listen();
    return server;
  };
  configured = await launch('test-drive-client');
  unconfigured = await launch('');
  browser = await chromium.launch({ channel: 'chrome' });
  const sample = tableFromIPC(readParquet(await readFile('public/sample.lrstat')).intoIPCStream());
  const rows = count => Buffer.from(writeParquet(Table.fromIPCStream(tableToIPC(sample.slice(0, count), 'stream'))));
  parquet = rows(3);
  replacementParquet = rows(5);
});

after(async () => {
  await browser?.close();
  await Promise.all([configured?.close(), unconfigured?.close()]);
  if (cache) await rm(cache, { recursive: true, force: true });
});

async function setup(t, server = configured, options = {}) {
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  context.setDefaultTimeout(12_000);
  const requests = [];
  const errors = [];
  const mock = {
    async reply(route, url, token, method) {
      if (url.href === gisUrl) {
        return route.fulfill({ contentType: 'text/javascript', body: gisScript });
      }
      if (url.pathname.endsWith('/about')) {
        const user = { displayName: token, emailAddress: token + '@example.invalid' };
        return route.fulfill({ json: { user } });
      }
      const query = url.searchParams.get('q');
      if (query?.includes('lrstatRole')) return route.fulfill({ json: { files: [{ id: 'folder' }] } });
      if (query?.includes("'workspace'")) return route.fulfill({ json: { files: [defaultWorkspace(token)] } });
      if (method === 'GET' && url.pathname.endsWith('/files')) return route.fulfill({ json: { files: [] } });
      assert.fail(`Unexpected Drive request: ${method} ${url.pathname}`);
    },
  };
  t.after(() => context.close());
  t.after(() => assert.deepEqual(errors, []));
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === origin && url.pathname === '/mock-session') {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Drive test</title>' });
    }
    if (url.origin === origin) return route.continue();
    if (url.href !== gisUrl && url.hostname !== 'www.googleapis.com') return route.abort();
    const token = request.headers().authorization?.replace('Bearer ', '');
    requests.push({ url, method, token, body: method === 'PUT' ? null : request.postData() });
    try { await mock.reply(route, url, token, method); }
    catch (error) {
      if (!context.pages().length) return;
      errors.push(error.message);
      await route.abort().catch(() => {});
    }
  });

  async function tab(at = '/') {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + at);
    if (at === '/') await page.locator('.welcome-actions').waitFor();
    return page;
  }

  return { mock, context, tab, requests };
}

const menu = page => page.getByRole('button', { name: /More actions/ });
async function choose(page, name) {
  await menu(page).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

async function openDrive(page) {
  await choose(page, 'Save to Google Drive…');
  await page.getByRole('dialog', { name: /^(Save to|Load from) Google Drive$/ }).waitFor();
}

async function showWorkspaces(page) {
  await page.getByRole('tab', { name: /^Workspaces/ }).click();
}

async function seed(page, token, expiry) {
  await page.evaluate(([key, account, session]) => {
    if (!session) {
      localStorage.removeItem(account);
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(account, JSON.stringify({ providerId: session.providerId, account: session.account }));
    localStorage.setItem(key, JSON.stringify(session));
  }, [sessionKey, accountKey, token ? credentials(token, expiry) : null]);
}

async function seedLegacyWorkspace(page) {
  await page.evaluate(async key => {
    const { workspaceWithLegacyDashboard } = await import('/src/lib/__tests__/fixtures/legacyWorkspace');
    localStorage.setItem(key, JSON.stringify(workspaceWithLegacyDashboard()));
  }, workspaceKey);
}

async function checkAccount(page, token) {
  await page.locator('.cloud-dialog-account').filter({ hasText: token + '@example.invalid' }).waitFor();
}

function pause() {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  return { started, release };
}

async function replaceAccount(page, other) {
  await seed(other, null);
  await page.getByRole('dialog').getByRole('button', { name: 'Sign in with Google' }).waitFor();
  await seed(other, 'B');
  await checkAccount(page, 'B');
}

test('a stock build hides its optional Drive entry even with a saved connection', { timeout: 30_000 }, async t => {
  const { tab, requests } = await setup(t, unconfigured);
  const other = await tab('/mock-session');
  await seed(other, 'A');
  const page = await tab();
  await menu(page).click();
  assert.equal(await page.getByRole('menuitem', { name: /Google|Sign out/ }).count(), 0);
  assert.equal(requests.length, 0);
});

test('a configured build groups Drive sign-in beside the local file actions', {
  timeout: 30_000,
}, async t => {
  const { tab, requests } = await setup(t);
  const page = await tab();
  const focused = page.locator(':focus');
  const item = name => page.getByRole('menuitem', { name, exact: true });
  await menu(page).press('ArrowDown');
  await item('Import catalog or snapshot…').and(focused).waitFor();
  await page.keyboard.press('s');
  await item('Sign in with Google').and(focused).waitFor();
  await page.keyboard.press('ArrowUp');
  await item('Import catalog or snapshot…').and(focused).waitFor();
  await page.keyboard.press('ArrowDown');
  await item('Sign in with Google').and(focused).waitFor();
  await page.keyboard.press('Escape');
  await menu(page).and(focused).waitFor();
  assert.equal(requests.length, 0);
});

for (const colorScheme of ['light', 'dark']) {
  test(`Drive transfers stay readable and reachable in the ${colorScheme} theme`, {
    timeout: 35_000,
  }, async t => {
    const phone = colorScheme === 'dark';
    const viewport = phone ? { width: 320, height: 640 } : { width: 1280, height: 820 };
    const { tab, mock, requests } = await setup(t, configured, { viewport, colorScheme, hasTouch: phone });
    const token = 'synthetic-catalogue-owner-with-a-long-email-address';
    const name = 'Northern coast summer catalogue with original filenames and map coordinates';
    const delayed = pause();
    t.after(() => delayed.release.resolve());
    const reply = mock.reply;
    mock.reply = async (route, url, auth, method) => {
      if (url.searchParams.get('q')?.includes("'snapshot'")) {
        delayed.started.resolve();
        await delayed.release.promise;
        return route.fulfill({ json: { files: [{
          ...snapshotFile(name), size: '5263800', appProperties: { totalRows: '12840' },
        }] } });
      }
      return reply(route, url, auth, method);
    };

    await seed(await tab('/mock-session'), token);
    const page = await tab();
    await openLocalSnapshot(page);
    await menu(page).click();
    const menuPanel = page.getByRole('menu');
    await menuPanel.getByRole('group', { name: 'On this device' }).getByText('Load Workspace').waitFor();
    const driveGroup = menuPanel.getByRole('group', { name: 'Google Drive' });
    await driveGroup.getByText(token + '@example.invalid').waitFor();
    await page.keyboard.press('End');
    await menuPanel.getByRole('menuitem', { name: 'Terms of Service' }).and(page.locator(':focus')).waitFor();
    const bounds = await menuPanel.boundingBox();
    assert.ok(bounds.y + bounds.height <= viewport.height);
    const load = driveGroup.getByRole('menuitem', { name: 'Load from Google Drive…' });
    if (phone) await load.tap();
    else await load.click();

    const dialog = page.getByRole('dialog', { name: 'Load from Google Drive' });
    await dialog.waitFor();
    await delayed.started.promise;
    await dialog.getByText('Loading…', { exact: true }).waitFor();
    assert.equal(await dialog.locator('.cloud-empty').count(), 0);
    const snapshots = dialog.getByRole('tab', { name: 'Snapshots', exact: true });
    await snapshots.focus();
    await page.keyboard.press('ArrowRight');
    await dialog.getByRole('tab', { name: 'Workspaces', exact: true }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Home');
    await snapshots.and(page.locator(':focus')).waitFor();
    delayed.release.resolve();

    await dialog.getByRole('tab', { name: 'Snapshots (1)', selected: true }).waitFor();
    const row = dialog.getByRole('listitem');
    await row.getByText(name + '.lrstat', { exact: true }).waitFor();
    assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true);
    assert.equal(await row.evaluate(element => element.scrollWidth <= element.clientWidth), true);

    for (const action of ['Replace', 'Trash']) {
      let message;
      page.once('dialog', async confirmation => {
        message = confirmation.message();
        await confirmation.dismiss();
      });
      await row.getByRole('button', { name: action }).click();
      assert.ok(message.includes(name));
      assert.ok(message.includes(token + '@example.invalid'));
      assert.match(message, action === 'Replace' ? /overwrites the file/ : /restore this file/);
    }
    assert.equal(requests.some(request => request.method === 'PATCH' || request.method === 'PUT'), false);
    await page.keyboard.press('Escape');
    await menu(page).and(page.locator(':focus')).waitFor();

    await openDrive(page);
    await page.getByRole('textbox', { name: 'Snapshot filename' }).and(page.locator(':focus')).waitFor();
  });
}

for (const restriction of ['getter', 'writes']) {
  test(`Drive remains usable when browser storage denies ${restriction}`, { timeout: 30_000 }, async t => {
    const { tab, context, requests } = await setup(t);
    await context.addInitScript(restriction => {
      if (restriction === 'getter') {
        Object.defineProperty(window, 'localStorage', {
          get() { throw new DOMException('Storage denied', 'SecurityError'); },
        });
      } else {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key.startsWith('lrstat.cloud.')) throw new DOMException('Storage full', 'QuotaExceededError');
          return setItem.call(this, key, value);
        };
      }
    }, restriction);

    const page = await tab();
    assert.equal(requests.length, 0);
    await choose(page, 'Sign in with Google');
    await page.getByTitle(/^A \(Google Drive\)/).waitFor();
    await openDrive(page);
    await checkAccount(page, 'A');
    await page.getByText(/connected for this tab/).waitFor();
    await showWorkspaces(page);
    await page.getByText('A workspace', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await choose(page, 'Sign out');
    await menu(page).click();
    await page.getByRole('menuitem', { name: 'Sign in with Google' }).waitFor();
    assert.equal(await page.evaluate(() => window.revoked), undefined);
    await page.reload();
    await menu(page).click();
    await page.getByRole('menuitem', { name: 'Sign in with Google' }).waitFor();
  });
}

test('a failed Drive dialog download leaves the local app available', { timeout: 30_000 }, async t => {
  const { tab, context } = await setup(t);
  await seed(await tab('/mock-session'), 'A');
  await context.route('**/components/CloudStorageDialog.tsx*', route => route.abort());
  const page = await tab();
  await choose(page, 'Save to Google Drive…');
  await page.getByRole('alert').filter({ hasText: 'Could not load Google Drive' }).waitFor();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await openLocalSnapshot(page);
});

test('restored sessions list on demand, sign out locally, and can explicitly disconnect after reload', {
  timeout: 30_000,
}, async t => {
  const { tab, requests } = await setup(t);
  const witness = await tab('/mock-session');
  await seed(witness, 'A');
  const page = await tab();
  await page.getByTitle(/^A \(Google Drive\)/).waitFor();
  assert.equal(requests.length, 0);
  await openDrive(page);
  await showWorkspaces(page);
  await page.getByText('A workspace', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await choose(page, 'Sign out');
  assert.equal(requests.filter(r => r.url.href === gisUrl).length, 0);
  assert.deepEqual(await witness.evaluate(keys => keys.map(key => localStorage.getItem(key)), [sessionKey, accountKey]), [null, null]);
  await choose(page, 'Sign in with Google');
  await page.getByTitle(/^A \(Google Drive\)/).waitFor();
  await page.reload();
  const confirm = [];
  page.on('dialog', async dialog => { confirm.push(dialog.message()); await dialog.accept(); });
  await page.evaluate(() => { window.failRevocation = true; });
  await choose(page, 'Disconnect Google Drive');
  await page.getByRole('alert').filter({ hasText: /did not remove access/ }).waitFor();
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).accessToken, sessionKey), 'A');
  await page.evaluate(() => { window.failRevocation = false; });
  await choose(page, 'Disconnect Google Drive');
  await page.getByRole('status').filter({ hasText: /Google Drive disconnected/ }).waitFor();
  assert.equal(await page.evaluate(() => window.revoked), 'A');
  assert.equal(requests.filter(r => r.url.href === gisUrl).length, 2);
  assert.equal(confirm.length, 2);
  assert.deepEqual(await witness.evaluate(keys => keys.map(key => localStorage.getItem(key)), [sessionKey, accountKey]), [null, null]);
});

test('retry after an identity script failure and reconnect with the documented login hint', { timeout: 30_000 }, async t => {
  const { tab, mock, requests } = await setup(t);
  const reply = mock.reply;
  let fail = true;
  mock.reply = (route, url, token, method) => {
    if (url.href === gisUrl && fail) {
      fail = false;
      return route.abort('internetdisconnected');
    }
    return reply(route, url, token, method);
  };
  const witness = await tab('/mock-session');
  await seed(witness, 'A', Date.now() - 1);
  const page = await tab();
  await choose(page, 'Reconnect Google Drive');
  await page.getByRole('alert').filter({ hasText: /Could not load Google Sign-In/ }).waitFor();
  await choose(page, 'Reconnect Google Drive');
  await page.getByTitle(/^A \(Google Drive\)/).waitFor();
  await menu(page).click();
  await page.getByRole('menuitem', { name: 'Disconnect Google Drive' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.oauthRequest),
    ['A@example.invalid', { login_hint: 'A@example.invalid', prompt: '' }]);
  assert.equal(requests.filter(r => r.url.href === gisUrl).length, 2);
});

test('a stale workspace response from another tab cannot replace persisted settings', { timeout: 30_000 }, async t => {
  const { tab, mock, context } = await setup(t);
  // Deliberately ignore the abort in this case so the stale reply still reaches
  // the original operation after the account switch.
  await context.addInitScript(() => {
    const request = window.fetch;
    window.fetch = async (url, options) => {
      if (String(url).includes('alt=media')) {
        const result = await request(url, { ...options, signal: undefined });
        window.mediaReturned = true;
        return result;
      }
      return request(url, options);
    };
  });
  const delayed = pause();
  t.after(() => delayed.release.resolve());
  const reply = mock.reply;
  mock.reply = async (route, url, token, method) => {
    if (url.pathname.endsWith('A%20workspace')) {
      if (url.searchParams.has('alt')) {
        delayed.started.resolve();
        await delayed.release.promise;
        return route.fulfill({ json: { theme: 'dark', savedCharts: [] } });
      }
      return route.fulfill({ json: defaultWorkspace('A') });
    }
    return reply(route, url, token, method);
  };
  const other = await tab('/mock-session');
  await seed(other, 'A');
  await seedLegacyWorkspace(other);
  const page = await tab();
  await page.waitForFunction(key => !!localStorage.getItem(key), workspaceKey);
  const storage = () => page.evaluate(key => localStorage.getItem(key), workspaceKey);
  const before = await storage();
  assert.ok(JSON.parse(before).dashboards[0].charts.length);
  await openDrive(page);
  await showWorkspaces(page);
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  await delayed.started.promise;
  await replaceAccount(page, other);
  await showWorkspaces(page);
  await page.getByText('B workspace', { exact: true }).waitFor();
  delayed.release.resolve();
  await page.waitForFunction(() => window.mediaReturned);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  assert.equal(await storage(), before);
  await page.reload();
  assert.equal(await storage(), before);
});

for (const lateStatus of [200, 401]) {
  test(`a late ${lateStatus} file list leaves the other tab’s new account intact`, { timeout: 30_000 }, async t => {
    const { tab, mock, context } = await setup(t);
    await context.addInitScript(() => {
      const request = window.fetch;
      window.fetch = async (url, options) => {
        if (options?.headers?.get?.('Authorization') === 'Bearer A' && String(url).includes('lrstatKind')) {
          const result = await request(url, { ...options, signal: undefined });
          window.listReturned = (window.listReturned ?? 0) + 1;
          return result;
        }
        return request(url, options);
      };
    });
    const delayed = pause();
    t.after(() => delayed.release.resolve());
    const reply = mock.reply;
    mock.reply = async (route, url, token, method) => {
      if (token === 'A' && url.searchParams.get('q')?.includes("'workspace'")) {
        delayed.started.resolve();
        await delayed.release.promise;
        return route.fulfill({ status: lateStatus, json: { files: [defaultWorkspace('A')] } });
      }
      return reply(route, url, token, method);
    };
    const other = await tab('/mock-session');
    await seed(other, 'A');
    const page = await tab();
    await openDrive(page);
    await delayed.started.promise;
    await replaceAccount(page, other);
    await showWorkspaces(page);
    await page.getByText('B workspace', { exact: true }).waitFor();
    delayed.release.resolve();
    await page.waitForFunction(() => window.listReturned === 2);
    assert.equal(await page.getByText('A workspace', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Load', exact: true }).isEnabled(), true);
    assert.equal(await other.evaluate(key => JSON.parse(localStorage.getItem(key)).accessToken, sessionKey), 'B');
  });
}

test('pagination follows an empty page and a newer refresh wins over an older list', { timeout: 30_000 }, async t => {
  const { tab, mock, requests } = await setup(t);
  const delayed = pause();
  t.after(() => delayed.release.resolve());
  const reply = mock.reply;
  let first = true;
  mock.reply = async (route, url, token, method) => {
    if (url.searchParams.get('uploadType') === 'multipart' && method === 'POST') {
      return route.fulfill({ json: workspaceFile('Saved workspace') });
    }
    if (url.searchParams.get('q')?.includes("'workspace'")) {
      assert.match(url.searchParams.get('fields'), /nextPageToken/);
      const page = url.searchParams.get('pageToken');
      if (page === 'last') return route.fulfill({ json: { files: [workspaceFile('Older workspace')] } });
      if (page === 'empty') return route.fulfill({ json: { files: [], nextPageToken: 'last' } });
      if (first) {
        first = false;
        delayed.started.resolve();
        await delayed.release.promise;
        return route.fulfill({ json: { files: [workspaceFile('Stale list workspace')] } });
      }
      return route.fulfill({ json: { files: [workspaceFile('Saved workspace')], nextPageToken: 'empty' } });
    }
    return reply(route, url, token, method);
  };
  const other = await tab('/mock-session');
  await seed(other, 'A');
  const page = await tab();
  await page.evaluate(async () => {
    const { GoogleDriveProvider } = await import('/src/lib/cloudStorage/googleDriveProvider.ts');
    const listWorkspaces = GoogleDriveProvider.prototype.listWorkspaces;
    GoogleDriveProvider.prototype.listWorkspaces = function (connection, signal) {
      GoogleDriveProvider.prototype.listWorkspaces = listWorkspaces;
      // Deliver the first list to the hook despite refresh cancellation.
      // Keep the provider's account and deadline checks in place.
      const result = listWorkspaces.call(this, connection);
      window.staleWorkspaceList = { result, signal };
      return result;
    };
  });
  await openDrive(page);
  await showWorkspaces(page);
  await delayed.started.promise;
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click();
  await page.getByText('Older workspace', { exact: true }).waitFor();
  delayed.release.resolve();
  const staleList = await page.evaluate(async () => {
    const { result, signal } = window.staleWorkspaceList;
    const items = await result;
    // Allow the hook's continuation and any resulting render before checking the list.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { aborted: signal.aborted, names: items.map(item => item.workspaceName) };
  });
  assert.deepEqual(staleList, { aborted: true, names: ['Stale list workspace'] });
  assert.equal(await page.getByText('Stale list workspace', { exact: true }).count(), 0);
  assert.equal(await page.getByText('Saved workspace', { exact: true }).count(), 1);
  const tokens = requests.filter(r => r.url.searchParams.has('pageToken'))
    .map(r => r.url.searchParams.get('pageToken'));
  assert.deepEqual(tokens, ['empty', 'last']);
});

test('save and Trash stay successful when lists fail; Retry list performs no writes', { timeout: 30_000 }, async t => {
  const { tab, mock, requests } = await setup(t);
  const reply = mock.reply;
  let file = workspaceFile('A workspace');
  let failList = false;
  mock.reply = (route, url, token, method) => {
    if (url.searchParams.get('uploadType') === 'multipart' && method === 'POST') {
      file = workspaceFile('Saved workspace');
      failList = true;
      return route.fulfill({ json: file });
    }
    if (url.searchParams.get('q')?.includes('lrstatKind')) {
      if (failList) return route.fulfill({ status: 503, json: { error: { message: 'Listing failed' } } });
      if (url.searchParams.get('q').includes("'workspace'")) {
        return route.fulfill({ json: { files: file ? [file] : [] } });
      }
    }
    if (url.pathname.endsWith('Saved%20workspace')) {
      if (method === 'GET') return route.fulfill({ json: file });
      if (method === 'PATCH') {
        file = null;
        failList = true;
        return route.fulfill({ json: { id: 'Saved workspace', trashed: true } });
      }
    }
    return reply(route, url, token, method);
  };
  const other = await tab('/mock-session');
  await seed(other, 'A');
  const page = await tab();
  page.on('dialog', dialog => dialog.accept());
  await openDrive(page);
  await showWorkspaces(page);
  await page.getByText('A workspace', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click();
  await page.getByText(/Saved workspace .* in Google Drive/).waitFor();
  const retry = page.getByRole('button', { name: 'Retry list' });
  await retry.waitFor();
  assert.equal(await page.getByText(/Listing failed/).count(), 1);
  failList = false;
  await retry.click();
  await page.getByText('Saved workspace', { exact: true }).waitFor();
  await page.locator('.cloud-item').filter({ hasText: 'Saved workspace' }).getByRole('button', { name: 'Trash', exact: true }).click();
  await page.getByText(/Moved .* to Google Drive Trash/).waitFor();
  await retry.waitFor();
  failList = false;
  await retry.click();
  await page.getByText('No workspaces saved in Google Drive yet.').waitFor();
  assert.equal(requests.filter(request => request.url.pathname.includes('/upload/') && request.method === 'POST').length, 1);
  assert.equal(requests.filter(request => request.method === 'PATCH').length, 1);
});

test('Replace and Trash detect changes and content replacement preserves a Drive rename', { timeout: 30_000 }, async t => {
  const { tab, mock, requests } = await setup(t);
  const reply = mock.reply;
  const original = workspaceFile('Original');
  const renamed = { ...original, name: 'Renamed outside LRStat.lrstat-workspace', version: '2' };
  let current = original;
  mock.reply = (route, url, token, method) => {
    if (url.searchParams.get('q')?.includes("'workspace'")) {
      return route.fulfill({ json: { files: [current] } });
    }
    if (url.pathname.endsWith('/Original') && method === 'GET') return route.fulfill({ json: current });
    if (url.pathname.endsWith('/Original') && url.searchParams.get('uploadType') === 'multipart') {
      return route.fulfill({ json: current });
    }
    return reply(route, url, token, method);
  };
  const other = await tab('/mock-session');
  await seed(other, 'A');
  const page = await tab();
  page.on('dialog', dialog => dialog.accept());
  await openDrive(page);
  await showWorkspaces(page);
  await page.getByText('Original', { exact: true }).waitFor();
  current = renamed;
  const replace = page.getByRole('button', { name: 'Replace', exact: true });
  await replace.click();
  await page.getByRole('alert').getByText(/file changed in Google Drive/).waitFor();
  await page.locator('.cloud-item').filter({ hasText: 'Original' }).getByRole('button', { name: 'Trash', exact: true }).click();
  await page.getByRole('alert').getByText(/file changed in Google Drive/).waitFor();
  assert.equal(requests.filter(request => request.method === 'PATCH').length, 0);
  await page.getByRole('button', { name: 'Refresh files from Google Drive' }).click();
  await page.getByText('Renamed outside LRStat', { exact: true }).waitFor();
  await replace.click();
  await page.getByText(/Updated workspace "Renamed outside LRStat"/).waitFor();
  const [patch] = requests.filter(request => request.method === 'PATCH');
  assert.ok(patch);
  const [boundary] = patch.body.split('\r\n', 1);
  const [, rawMetadata, rawWorkspace] = patch.body.split(boundary);
  const metadata = JSON.parse(rawMetadata.split('\r\n\r\n')[1]);
  const workspace = JSON.parse(rawWorkspace.split('\r\n\r\n')[1]);
  assert.equal(Object.hasOwn(metadata, 'name'), false);
  assert.equal(Object.hasOwn(metadata.appProperties, 'workspaceName'), false);
  assert.equal(workspace.version, 5);
  assert.equal(metadata.appProperties.dashboardCount, '0');
  assert.equal(metadata.appProperties.savedChartsCount, '0');
  assert.deepEqual(workspace.dashboards, []);
});

async function openLocalSnapshot(page) {
  await page.locator('.welcome-actions button').first().click();
  await page.locator('input[accept*=".lrcat"]').setInputFiles({
    name: 'Local baseline.lrstat', mimeType: 'application/octet-stream', buffer: parquet,
  });
  await page.locator('.brand-catalog-name').filter({ hasText: 'Local baseline.lrstat' }).waitFor();
}

function offerSnapshot(mock) {
  const reply = mock.reply;
  const file = snapshotFile('Cloud replacement');
  mock.reply = (route, url, token, method) => {
    if (token === 'A' && url.searchParams.get('q')?.includes("'snapshot'")) {
      return route.fulfill({ json: { files: [file] } });
    }
    if (url.pathname.endsWith('Cloud%20replacement')) {
      return url.searchParams.has('alt')
        ? route.fulfill({ body: replacementParquet, contentType: 'application/octet-stream' })
        : route.fulfill({ json: file });
    }
    return reply(route, url, token, method);
  };
}

test('snapshot recovery belongs to the Drive connection that requested it', { timeout: 35_000 }, async t => {
  const { tab, mock } = await setup(t);
  offerSnapshot(mock);
  const other = await tab('/mock-session');
  await seed(other, 'A');
  const page = await tab();
  const saved = await page.evaluate(async key => {
    const { createDefaultWorkspace } = await import('/src/lib/workspaceStore');
    const settings = createDefaultWorkspace();
    settings.cleanupRules.camera.regexes.push({
      id: 'lookahead', pattern: '(?=Canon)', replacement: 'X', enabled: true,
    });
    const value = JSON.stringify(settings);
    localStorage.setItem(key, value);
    return value;
  }, workspaceKey);
  await page.reload();
  const retry = page.getByRole('button', { name: 'Open temporarily' });
  async function tryOpen() {
    await openDrive(page);
    await page.getByRole('button', { name: 'Load', exact: true }).click();
    await retry.waitFor({ timeout: 6000 });
  }
  await tryOpen();
  await seed(other, 'B');
  await retry.waitFor({ state: 'detached' });
  await seed(other, 'A');
  await tryOpen();
  await retry.click();
  await page.getByRole('button', { name: 'Save recovered workspace' }).waitFor();
  await page.getByRole('button', { name: 'Catalog info for Cloud replacement.lrstat', exact: true }).click();
  const info = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  const items = info.locator('.catalog-info-item').filter({ has: page.getByText('Items', { exact: true }) });
  assert.equal(await items.locator('.catalog-info-value').innerText(), '5');
  const scanDate = info.locator('.catalog-info-item').filter({ hasText: 'Catalog Scan Date' });
  await scanDate.getByText('Google Drive', { exact: true }).waitFor();
  await scanDate.getByText('Unavailable', { exact: true }).waitFor();
  await info.getByRole('button', { name: 'Close dialog' }).click();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), workspaceKey), saved);
});

test('an account change during snapshot staging leaves the active catalog intact on reload', {
  timeout: 35_000,
}, async t => {
  const { tab, mock } = await setup(t);
  offerSnapshot(mock);
  const other = await tab('/mock-session');
  await seed(other, 'A');
  const page = await tab();
  await openLocalSnapshot(page);
  await page.evaluate(() => {
    const close = FileSystemWritableFileStream.prototype.close;
    FileSystemWritableFileStream.prototype.close = async function () {
      await close.call(this);
      await new Promise(resolve => { window.resumeStage = resolve; });
    };
  });
  await openDrive(page);
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  await page.waitForFunction(() => window.resumeStage);
  const saving = page.getByRole('dialog').getByRole('progressbar', { name: /Saving the snapshot to this browser/ });
  await saving.waitFor();
  // Only the active dialog owns this import. The local picker stays idle.
  assert.equal(await page.locator('dialog progress').count(), 1);
  assert.equal(await saving.getAttribute('value'), null);
  await replaceAccount(page, other);
  assert.equal(await page.locator('.cloud-transfer').count(), 0);
  await page.evaluate(() => window.resumeStage());
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.locator('.brand-catalog-name').filter({ hasText: 'Local baseline.lrstat' }).waitFor();
  await page.reload();
  await page.locator('.brand-catalog-name').filter({ hasText: 'Local baseline.lrstat' }).waitFor();
});

test('a malformed, aborted or timed-out snapshot PUT always frees the dialog', {
  timeout: 40_000,
}, async t => {
  const { tab, mock, requests } = await setup(t);
  const reply = mock.reply;
  let fault = 'malformed';
  mock.reply = (route, url, token, method) => {
    if (url.searchParams.get('uploadType') === 'resumable') {
      return route.fulfill({ headers: {
        location: 'https://www.googleapis.com/mock-upload?case=' + fault,
        'Access-Control-Expose-Headers': 'Location',
      } });
    }
    if (url.pathname === '/mock-upload' && method === 'PUT') {
      if (url.searchParams.get('case') === 'malformed') {
        return route.fulfill({ body: 'Invalid JSON', contentType: 'application/json' });
      }
      if (url.searchParams.get('case') === 'success') return route.fulfill({ json: snapshotFile('New snapshot') });
      return route.abort();
    }
    return reply(route, url, token, method);
  };
  const other = await tab('/mock-session');
  await seed(other, 'A');
  const page = await tab();
  await openLocalSnapshot(page);
  await page.evaluate(() => {
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
      if (window.uploadFault === 'timeout') {
        // Keep the real event handlers and simulate the timeout signal without
        // waiting for the production 120-second transport deadline.
        assertUploadTimeout(this.timeout);
        queueMicrotask(() => this.dispatchEvent(new ProgressEvent('timeout')));
      } else if (window.uploadFault === 'abort') {
        send.call(this, body);
        this.abort();
      } else send.call(this, body);
    };
    function assertUploadTimeout(timeout) {
      if (timeout !== 120_000) throw new Error('Snapshot transport needs a finite timeout');
    }
  });
  const puts = name => requests.filter(request =>
    request.url.pathname === '/mock-upload' && request.method === 'PUT' &&
    request.url.searchParams.get('case') === name,
  ).length;
  for (fault of ['malformed', 'abort', 'timeout']) {
    await page.evaluate(value => { window.uploadFault = value; }, fault);
    await openDrive(page);
    await page.getByRole('button', { name: 'Save snapshot', exact: true }).click();
    await page.getByRole('alert').getByText(/Check the Drive file list before retrying/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Close dialog' }).isEnabled(), true);
    assert.equal(await page.locator('.cloud-transfer').count(), 0);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: /^(Save to|Load from) Google Drive$/ }).waitFor({ state: 'hidden' });
    if (fault === 'malformed') assert.equal(puts(fault), 1);
    if (fault === 'timeout') assert.equal(puts(fault), 0);
  }
  fault = 'success';
  await page.evaluate(() => { window.uploadFault = 'success'; });
  await openDrive(page);
  await page.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await page.getByText('Saved "New snapshot.lrstat" in Google Drive.', { exact: true }).waitFor();
  assert.equal(await page.locator('.cloud-transfer').count(), 0);
  assert.equal(puts('success'), 1);
});

test('a workspace download already preparing cleanup cannot publish after an account switch', {
  timeout: 35_000,
}, async t => {
  const { tab, mock } = await setup(t);
  const reply = mock.reply;
  mock.reply = (route, url, token, method) => {
    if (url.pathname.endsWith('A%20workspace')) {
      return url.searchParams.has('alt')
        ? route.fulfill({ json: { theme: 'dark', savedCharts: [] } })
        : route.fulfill({ json: defaultWorkspace('A') });
    }
    return reply(route, url, token, method);
  };
  const other = await tab('/mock-session');
  await seed(other, 'A');
  await seedLegacyWorkspace(other);
  const page = await tab();
  await openLocalSnapshot(page);
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const apply = duckdbEngine.applyCleanupRules.bind(duckdbEngine);
    duckdbEngine.applyCleanupRules = async (...args) => {
      await new Promise(resolve => { window.resumeCleanup = resolve; });
      return apply(...args);
    };
  });
  const storage = () => other.evaluate(key => localStorage.getItem(key), workspaceKey);
  const before = await storage();
  assert.ok(JSON.parse(before).dashboards[0].charts.length);
  await openDrive(page);
  await showWorkspaces(page);
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Replace workspace?' });
  await preview.getByRole('button', { name: 'Replace workspace', exact: true }).click();
  await page.waitForFunction(() => window.resumeCleanup);
  await replaceAccount(page, other);
  await page.evaluate(() => window.resumeCleanup());
  await page.getByRole('button', { name: 'Close dialog' }).click();
  assert.equal(await storage(), before);
});

test('a failed refresh cancels its sibling before Retry list can succeed', { timeout: 30_000 }, async t => {
  const { tab, mock, context } = await setup(t);
  await context.addInitScript(() => {
    const fetch = window.fetch;
    window.fetch = async (url, options) => {
      if (!window.firstDriveListSignal && new URL(url, location.href).searchParams.get('q')?.includes("'snapshot'")) {
        window.firstDriveListSignal = options.signal;
        // Deliver the delayed 401 despite cancellation to exercise the guard.
        const response = await fetch(url, { ...options, signal: undefined });
        window.lateDriveListReturned = true;
        return response;
      }
      return fetch(url, options);
    };
  });

  const delayed = pause();
  t.after(() => delayed.release.resolve());
  const reply = mock.reply;
  let snapshots = 0;
  let workspaces = 0;
  mock.reply = async (route, url, token, method) => {
    const query = url.searchParams.get('q');
    if (query?.includes("'snapshot'") && ++snapshots === 1) {
      delayed.started.resolve();
      await delayed.release.promise;
      return route.fulfill({ status: 401, json: { error: { message: 'Late credentials error' } } });
    }
    if (query?.includes("'workspace'") && ++workspaces === 1) {
      await delayed.started.promise;
      return route.fulfill({ status: 503, json: { error: { message: 'Drive list unavailable' } } });
    }
    return reply(route, url, token, method);
  };
  const other = await tab('/mock-session');
  await seed(other, 'A');
  const page = await tab();
  await openDrive(page);
  await showWorkspaces(page);
  await page.getByRole('button', { name: 'Retry list' }).click();
  await page.getByText('A workspace', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.firstDriveListSignal.aborted), true);
  delayed.release.resolve();
  await page.waitForFunction(() => window.lateDriveListReturned);
  await checkAccount(page, 'A');
  assert.equal(await other.evaluate(key => JSON.parse(localStorage.getItem(key)).accessToken, sessionKey), 'A');
  assert.equal(await page.getByRole('button', { name: 'Load', exact: true }).isEnabled(), true);
});

test('a lost workspace save or Trash acknowledgement can be checked without a second mutation', {
  timeout: 30_000,
}, async t => {
  const { tab, mock, requests } = await setup(t);
  const reply = mock.reply;
  let file;
  mock.reply = (route, url, token, method) => {
    if (url.searchParams.get('uploadType') === 'multipart' && method === 'POST') {
      file = workspaceFile('Saved despite missing acknowledgement');
      return route.abort('connectionreset');
    }
    if (url.searchParams.get('q')?.includes("'workspace'")) {
      return route.fulfill({ json: { files: file ? [file] : [] } });
    }
    if (url.pathname.endsWith('Saved%20despite%20missing%20acknowledgement')) {
      if (method === 'GET') return route.fulfill({ json: file });
      if (method === 'PATCH') {
        file = null;
        return route.fulfill({ status: 503, json: { error: { message: 'Acknowledgement unavailable' } } });
      }
    }
    return reply(route, url, token, method);
  };
  const other = await tab('/mock-session');
  await seed(other, 'A');
  const page = await tab();
  page.on('dialog', dialog => dialog.accept());
  await openDrive(page);
  await showWorkspaces(page);
  await page.getByText('No workspaces saved in Google Drive yet.').waitFor();

  await page.getByRole('button', { name: 'Save workspace', exact: true }).click();
  await page.getByRole('alert').getByText(/did not confirm the save/).waitFor();
  const check = page.getByRole('button', { name: 'Check Drive file list' });
  await check.click();
  await page.getByText('Saved despite missing acknowledgement', { exact: true }).waitFor();

  await page.locator('.cloud-item').filter({ hasText: 'Saved despite missing acknowledgement' }).getByRole('button', { name: 'Trash', exact: true }).click();
  await page.getByRole('alert').getByText(/did not confirm the move to Trash/).waitFor();
  await check.click();
  await page.getByText('No workspaces saved in Google Drive yet.').waitFor();
  assert.equal(requests.filter(request => request.url.pathname.includes('/upload/') && request.method === 'POST').length, 1);
  assert.equal(requests.filter(request => request.method === 'PATCH').length, 1);
});

test('Drive fetch deadlines release a stalled list, download and save', { timeout: 30_000 }, async t => {
  const { tab, mock, context } = await setup(t);
  await context.addInitScript(() => {
    const timeout = AbortSignal.timeout;
    const fetch = window.fetch;
    window.driveDeadlines = [];
    AbortSignal.timeout = duration => {
      if (!window.controlDriveDeadlines) return timeout(duration);
      const timer = new AbortController();
      window.driveDeadlines.push({
        duration,
        expire: () => timer.abort(new DOMException('Test request deadline', 'TimeoutError')),
      });
      return timer.signal;
    };
    window.fetch = async (url, options) => {
      const response = await fetch(url, options);
      if (String(url).includes('alt=media')) {
        return new Response(new ReadableStream({
          start(controller) {
            options.signal.addEventListener('abort', () => controller.error(options.signal.reason), { once: true });
            window.driveBodyStarted = true;
          },
        }), { status: response.status });
      }
      return response;
    };
  });
  const delayed = pause();
  const save = pause();
  t.after(() => {
    delayed.release.resolve();
    save.release.resolve();
  });
  const reply = mock.reply;
  let first = true;
  mock.reply = async (route, url, token, method) => {
    if (url.searchParams.get('q')?.includes("'workspace'") && first) {
      first = false;
      delayed.started.resolve();
      await delayed.release.promise;
      return route.fulfill({ json: { files: [defaultWorkspace('A')] } }).catch(() => {});
    }
    if (url.searchParams.get('uploadType') === 'multipart' && method === 'POST') {
      save.started.resolve();
      await save.release.promise;
      return route.fulfill({ json: workspaceFile('Late saved workspace') }).catch(() => {});
    }
    if (url.pathname.endsWith('A%20workspace')) {
      return route.fulfill({ json: defaultWorkspace('A') });
    }
    return reply(route, url, token, method);
  };
  const other = await tab('/mock-session');
  await seed(other, 'A');
  const page = await tab();
  await page.evaluate(() => { window.controlDriveDeadlines = true; });
  await openDrive(page);
  await showWorkspaces(page);
  await delayed.started.promise;
  const expire = () => page.evaluate(() => {
    const deadlines = window.driveDeadlines.splice(0);
    deadlines.forEach(deadline => deadline.expire());
    return deadlines.map(deadline => deadline.duration);
  });
  assert.deepEqual(await expire(), [30_000, 30_000]);
  await page.getByText(/did not respond in time/).waitFor();
  delayed.release.resolve();
  await page.getByRole('button', { name: 'Retry list' }).click();
  const load = page.getByRole('button', { name: 'Load', exact: true });
  await load.waitFor();
  await page.evaluate(() => { window.driveDeadlines.length = 0; });
  await load.click();
  await page.waitForFunction(() => window.driveBodyStarted);
  assert.deepEqual(await expire(), [30_000]);
  await page.getByRole('alert').getByText(/did not respond in time/).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Close dialog' }).isEnabled(), true);
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click();
  await save.started.promise;
  assert.deepEqual(await expire(), [30_000]);
  await page.getByRole('alert').getByText(/did not confirm the save/).waitFor();
  save.release.resolve();
  assert.equal(await page.getByRole('button', { name: 'Close dialog' }).isEnabled(), true);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: /^(Save to|Load from) Google Drive$/ }).waitFor({ state: 'hidden' });
});

test('open dialogs distinguish an expired session from a successful empty list', { timeout: 35_000 }, async t => {
  const { tab, context, requests } = await setup(t);
  const now = Date.now();
  await context.clock.install({ time: now });
  const witness = await tab('/mock-session');
  await seed(witness, 'A', now + 120_000);
  const tabs = [await tab(), await tab()];
  for (const page of tabs) {
    await openDrive(page);
    await page.getByText(/snapshots saved in Google Drive yet/).waitFor();
    await showWorkspaces(page);
    await page.getByText('A workspace', { exact: true }).waitFor();
  }
  const before = requests.length;
  await context.clock.fastForward(120_500);
  for (const page of tabs) {
    const dialog = page.getByRole('dialog', { name: /^(Save to|Load from) Google Drive$/ });
    await dialog.getByRole('button', { name: 'Reconnect' }).waitFor();
    await checkAccount(page, 'A');
    await dialog.getByRole('tab', { name: 'Workspaces', exact: true, selected: true }).waitFor();
    assert.equal(await dialog.locator('.cloud-empty, .cloud-item').count(), 0);
    assert.equal(await dialog.getByRole('button', { name: 'Save workspace' }).count(), 0);
  }
  assert.equal(requests.length, before);
  await tabs[0].getByRole('dialog').getByRole('button', { name: 'Reconnect' }).click();
  for (const page of tabs) await page.getByText('A workspace', { exact: true }).waitFor();
  assert.deepEqual(await tabs[0].evaluate(() => window.oauthRequest),
    ['A@example.invalid', { login_hint: 'A@example.invalid', prompt: '' }]);
  await seed(witness, null);
  for (const page of tabs) {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Sign in with Google' }).waitFor();
    await dialog.getByRole('tab', { name: 'Snapshots', exact: true, selected: true }).waitFor();
    assert.equal(await dialog.locator('.cloud-empty, .cloud-item, .cloud-dialog-account').count(), 0);
  }
});

test('Drive loads v4 and round-trips v5 dashboards, page choices and chart counts', { timeout: 35_000 }, async t => {
  const { tab, mock } = await setup(t);
  const witness = await tab('/mock-session');
  await seed(witness, 'A');
  const page = await tab();
  const local = () => witness.evaluate(key => JSON.parse(localStorage.getItem(key)), workspaceKey);
  await page.waitForFunction(key => !!localStorage.getItem(key), workspaceKey);
  const defaults = await local();
  assert.deepEqual(defaults.dashboards, []);
  const legacy = workspaceFile('Previous version');
  const future = { ...workspaceFile('Future format'), appProperties: { workspaceVersion: '6' } };
  const empty = { ...workspaceFile('Empty workspace'), appProperties: {
    workspaceVersion: '5', dashboardCount: '0', savedChartsCount: '0',
  } };
  const legacyConfig = {
    version: 4, theme: 'dark', cleanupRules: defaults.cleanupRules,
    savedCharts: [], savedSelections: [{ id: 'years', name: 'Travel year', filterKey: 'y=2023' }],
  };
  let uploaded;
  let modern;
  const reply = mock.reply;
  mock.reply = async (route, url, token, method) => {
    if (url.searchParams.get('q')?.includes("'workspace'")) {
      return route.fulfill({ json: { files: [legacy, future, empty, ...(modern ? [modern] : [])] } });
    }
    if (url.pathname.endsWith('/Previous%20version')) {
      return route.fulfill({ json: url.searchParams.has('alt') ? legacyConfig : legacy });
    }
    if (url.pathname.endsWith('/Empty%20workspace')) {
      return route.fulfill({ json: url.searchParams.has('alt') ? defaults : empty });
    }
    if (url.searchParams.get('uploadType') === 'multipart' && method === 'POST') {
      const boundary = route.request().headers()['content-type'].split('boundary=')[1];
      const [, metadata, body] = route.request().postData().split('--' + boundary);
      const { appProperties } = JSON.parse(metadata.split('\r\n\r\n')[1]);
      uploaded = JSON.parse(body.split('\r\n\r\n')[1]);
      modern = { ...workspaceFile('Dashboard backup'), appProperties };
      return route.fulfill({ json: modern });
    }
    if (url.pathname.endsWith('/Dashboard%20backup')) {
      return route.fulfill({ json: url.searchParams.has('alt') ? uploaded : modern });
    }
    return reply(route, url, token, method);
  };

  async function load(name) {
    const row = page.getByRole('listitem').filter({ hasText: name });
    await row.getByRole('button', { name: 'Load', exact: true }).click();
    await confirmWorkspaceReplacement(page);
    await page.getByText('Loaded workspace "' + name + '" into this browser.', { exact: true }).waitFor();
  }

  await openDrive(page);
  await showWorkspaces(page);
  await load('Previous version');
  const converted = await local();
  assert.equal(converted.version, 5);
  assert.equal(converted.theme, 'dark');
  assert.deepEqual(converted.dashboards, []);
  assert.deepEqual(converted.savedSelections, legacyConfig.savedSelections);
  const charts = await page.evaluate(async () => {
    const { workspaceWithLegacyDashboard } = await import('/src/lib/__tests__/fixtures/legacyWorkspace');
    return workspaceWithLegacyDashboard().dashboards[0].charts;
  });
  const board = { id: 'board-travel-photos', name: 'Travel Photos', icon: 'camera', charts };
  const latest = {
    ...converted, dashboards: [board],
    dashboardNavigation: { order: [board.id, ...converted.dashboardNavigation.order], home: board.id, hidden: ['gear'] },
  };
  await witness.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [workspaceKey, latest]);
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click();
  await page.getByText('Saved workspace "Dashboard backup" in Google Drive.', { exact: true }).waitFor();
  assert.deepEqual(uploaded, latest);
  const row = page.getByRole('listitem').filter({ hasText: 'Dashboard backup' });
  await row.getByText('1 dashboard', { exact: true }).waitFor();
  await row.getByText('2 charts', { exact: true }).waitFor();
  const futureRow = page.getByRole('listitem').filter({ hasText: 'Future format' });
  assert.equal(await futureRow.getByRole('button', { name: 'Replace', exact: true }).count(), 0);

  const emptyRow = page.getByRole('listitem').filter({ hasText: 'Empty workspace' });
  await emptyRow.getByText('0 dashboards', { exact: true }).waitFor();
  await emptyRow.getByText('0 charts', { exact: true }).waitFor();
  await load('Empty workspace');
  assert.deepEqual(await local(), defaults);
  await load('Dashboard backup');
  assert.deepEqual(await local(), latest);
});
