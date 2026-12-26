import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let server, browser, origin;
before(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-tests/dashboard-cards',
    define: { 'import.meta.env.VITE_GOOGLE_CLIENT_ID': '""' },
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  await server.listen();
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const dashboard = (page, id) => page.evaluate(boardId =>
  JSON.parse(localStorage.getItem('lrstat.workspace.v1')).dashboards.find(board => board.id === boardId), id);
const savedDashboards = page => page.evaluate(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1'))?.dashboards ?? []);
const dashboardManager = page => page.getByRole('dialog', { name: 'Dashboard Manager' });
const createAndSave = page => button(dashboardManager(page), 'Create dashboard and save chart');

async function start(t, route, { emptyBoard = false, ...options } = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  await context.route('**/*', request => new URL(request.request().url()).origin === origin
    ? request.continue() : request.abort());
  t.after(() => context.close());
  const page = await context.newPage();
  if (emptyBoard) await page.addInitScript(() => {
    if (!localStorage.getItem('lrstat.workspace.v1')) {
      localStorage.setItem('lrstat.workspace.v1', JSON.stringify({
        version: 5, dashboards: [{ id: 'custom', name: 'Custom Board', icon: 'layout-grid', charts: [] }],
        dashboardNavigation: { order: ['overview', 'gear', 'travel', 'culling', 'develop', 'custom'], hidden: [], home: 'overview' },
      }));
    }
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(origin + '/#/' + route);
  return page;
}

async function makeBoard(save, name) {
  await save.getByLabel('Dashboard', { exact: true }).selectOption({ label: 'Create dashboard…' });
  await save.getByLabel('Dashboard name', { exact: true }).fill(name);
}

async function openBoard(page, id) {
  await page.goto(origin + '/#/' + id + '?sample=1');
  await page.locator('.custom-board').waitFor();
}

test('Explorer creates a destination and updates or copies a saved card', async t => {
  const page = await start(t, 'explorer?sample=1&e.view=2&e.type=line&e.alt.type=bar&e.label1=Counts&e.label2=Trend');
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  const saveButton = button(save, 'Save');
  const title = save.getByLabel('Card title', { exact: true });
  const manager = dashboardManager(page);
  const name = manager.getByLabel('Dashboard name', { exact: true });
  const longTitle = 'CameraMix'.repeat(28);
  await page.setViewportSize({ width: 390, height: 790 });
  await title.fill(longTitle);
  const draftHash = new URL(page.url()).hash;
  assert.equal(await save.getByLabel('Dashboard', { exact: true }).count(), 0);
  assert.deepEqual(await savedDashboards(page), []);

  await saveButton.click();
  await name.and(page.locator(':focus')).waitFor();
  assert.equal(await createAndSave(page).isDisabled(), true);
  const [nameBox, createBox] = await Promise.all([name.boundingBox(), createAndSave(page).boundingBox()]);
  assert.ok(Math.abs(nameBox.y + nameBox.height - createBox.y - createBox.height) <= 1);
  assert.ok(await manager.evaluate(el => el.scrollWidth <= el.clientWidth));
  await name.fill('Cancelled dashboard');
  await button(manager, 'Cancel').click();
  await manager.waitFor({ state: 'hidden' });
  await saveButton.and(page.locator(':focus')).waitFor();
  assert.deepEqual(await savedDashboards(page), []);
  assert.equal(await title.inputValue(), longTitle);
  assert.equal(new URL(page.url()).hash, draftHash);

  await page.setViewportSize({ width: 1280, height: 790 });
  await title.fill('Camera mix');
  await saveButton.click();
  await name.fill('Shooting rhythm');
  await button(manager, 'Dashboard icon: Chart').click();
  await button(manager, 'Mountain').click();
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lrstat.workspace.v1') {
        Storage.prototype.setItem = setItem;
        throw new Error('Workspace write failed.');
      }
      return setItem.call(this, key, value);
    };
  });
  await createAndSave(page).click();
  await manager.getByRole('alert').filter({ hasText: 'Check available browser storage.' }).waitFor();
  assert.deepEqual(await savedDashboards(page), []);
  assert.equal(await name.inputValue(), 'Shooting rhythm');
  await button(manager, 'Dashboard icon: Mountain').waitFor();

  await createAndSave(page).click();
  await manager.waitFor({ state: 'hidden' });
  await save.getByText('Saved "Camera mix" to Shooting rhythm', { exact: true }).waitFor();
  const id = await save.getByLabel('Dashboard', { exact: true }).inputValue();
  assert.match(id, /^board-/);
  const boards = await savedDashboards(page);
  assert.equal(boards.length, 1);
  assert.equal(boards[0].icon, 'mountain');
  assert.equal(boards[0].charts.length, 1);
  const chartConfig = boards[0].charts[0].config;
  assert.equal(chartConfig.chartType, 'line');
  assert.deepEqual(chartConfig.viewSwitch.labels, ['Counts', 'Trend']);
  assert.equal(chartConfig.viewSwitch.active, 1);
  assert.equal(chartConfig.viewSwitch.alternates[0].chartType, 'bar');
  await page.reload();
  assert.equal(await save.getByLabel('Dashboard', { exact: true }).inputValue(), id);
  await openBoard(page, id);
  await button(page, 'Edit layout').click();
  await button(page, 'Switch Camera mix width').click();
  await button(page, 'Switch Camera mix to full height').click();
  await page.getByText('Height changed', { exact: true }).waitFor();
  const original = (await dashboard(page, id)).charts[0];
  assert.equal(original.width, 'two_thirds');
  assert.equal(original.height, 'full');
  await button(page, 'Open Camera mix in Chart Explorer').click();
  await save.getByLabel('Card title', { exact: true }).fill('Camera mix 2025');
  await button(save, 'Update card').click();
  await save.getByText('Updated "Camera mix 2025" on Shooting rhythm', { exact: true }).waitFor();
  assert.deepEqual((await dashboard(page, id)).charts, [{ ...original, title: 'Camera mix 2025' }]);
  await button(save, 'Saved card width').click();
  await page.getByRole('option', { name: 'Full Width', exact: true }).click();
  await button(save, 'Update card').click();
  await save.getByText('Updated "Camera mix 2025" on Shooting rhythm', { exact: true }).waitFor();
  assert.deepEqual((await dashboard(page, id)).charts, [{ ...original, title: 'Camera mix 2025', width: 'full' }]);
  await save.getByLabel('Save as new to dashboard', { exact: true }).selectOption({ label: 'Create dashboard…' });
  await save.getByLabel('Dashboard name', { exact: true }).fill('shooting rhythm');
  await save.getByText('A dashboard with this name already exists.', { exact: true }).waitFor();
  await save.getByLabel('Dashboard name', { exact: true }).fill('Archive');
  await button(save, 'Save as new').click();
  await save.getByText('Saved "Camera mix 2025" to Archive', { exact: true }).waitFor();
  assert.equal((await savedDashboards(page)).find(board => board.name === 'Archive').charts[0].title, 'Camera mix 2025');
  assert.equal((await dashboard(page, id)).charts.length, 1);
});

test('Built-in add and layout actions fit a phone and preserve the source card on copy', async t => {
  const page = await start(t, 'overview?sample=1', { viewport: { width: 320, height: 760 }, hasTouch: true });
  await button(page.getByRole('group', { name: 'Yearly breakdown' }), 'Brands').click();
  await button(page.getByRole('group', { name: 'Chart scale' }), '100%').click();
  const shortcut = page.getByRole('button', { name: /Add .+ per Year by Camera Brand to dashboard/ });
  await shortcut.waitFor();
  const original = (await shortcut.getAttribute('aria-label')).slice(4, -' to dashboard'.length);
  const add = page.getByRole('dialog', { name: 'Add to dashboard' });
  await shortcut.focus();
  await shortcut.press('Enter');
  await add.waitFor();
  await page.keyboard.press('Escape');
  await add.waitFor({ state: 'hidden' });
  await shortcut.and(page.locator(':focus')).waitFor();
  // A WebKit mouse click can invoke a button without moving focus to it.
  await shortcut.evaluate(el => {
    document.activeElement.blur();
    el.click();
  });
  await add.waitFor();
  await page.keyboard.press('Escape');
  await add.waitFor({ state: 'hidden' });
  await shortcut.and(page.locator(':focus')).waitFor();
  await shortcut.click();
  const title = add.getByLabel('Card title', { exact: true });
  const create = button(add, 'Create dashboard…');
  const manager = dashboardManager(page);
  const name = manager.getByLabel('Dashboard name', { exact: true });
  await title.fill('Built-in chart');
  await create.click();
  await name.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Escape');
  await manager.waitFor({ state: 'hidden' });
  await create.and(page.locator(':focus')).waitFor();
  assert.equal(await title.inputValue(), 'Built-in chart');
  assert.deepEqual(await savedDashboards(page), []);

  await create.click();
  await name.fill('Custom charts for an especially long trip with friends and family');
  await button(manager, 'Dashboard icon: Chart').click();
  await button(manager, 'Globe').click();
  await createAndSave(page).click();
  await add.waitFor({ state: 'hidden' });
  assert.equal(new URL(page.url()).hash.split('?')[0], '#/overview');
  const [firstBoard] = await savedDashboards(page);
  assert.equal(firstBoard.icon, 'globe');
  const { id } = firstBoard;

  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Dashboard Manager', exact: true }).click();
  await button(manager, 'New dashboard').click();
  await name.fill('Travel archive');
  await button(manager, 'Create dashboard').click();
  await heading(page, 'Travel archive').waitFor();
  const archive = (await savedDashboards(page)).find(board => board.name === 'Travel archive');
  await openBoard(page, id);
  await heading(page, 'Built-in chart').waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Save Built-in chart screenshot as PNG').click(),
  ]);
  assert.deepEqual((await readFile(await download.path())).subarray(0, 8),
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(await page.getByRole('group', { name: 'Layout for Built-in chart' }).count(), 0);
  await button(page, 'Edit layout').click();
  const layout = page.getByRole('group', { name: 'Layout for Built-in chart' });
  const fits = await page.locator('.custom-board').evaluate(board => board.scrollWidth <= board.clientWidth + 1);
  assert.equal(fits, true, `Layout tools fit 320px for ${original}`);

  await button(layout, 'Rename').click();
  const rename = page.getByRole('dialog', { name: 'Rename card' });
  await rename.getByLabel('Card title').fill('Travel season');
  await button(rename, 'Rename card').click();
  await heading(page, 'Travel season').waitFor();
  const tools = page.getByRole('group', { name: 'Layout for Travel season' });
  await button(tools, 'Move or copy').click();
  await button(page.getByRole('dialog', { name: 'Move or copy card' }), 'Copy card').click();
  await page.getByText('Card copied', { exact: true }).waitFor();
  const source = (await dashboard(page, id)).charts[0];
  assert.equal(source.config.chartType, 'stacked_bar_100');
  assert.equal(source.config.breakdownDim, 'camera_brand');
  assert.deepEqual(source.config.viewSwitch.labels, ['Models', 'Brands', 'Sensor']);
  assert.equal(source.config.viewSwitch.active, 1);
  const copy = (await dashboard(page, archive.id)).charts.at(-1);
  assert.notEqual(copy.id, source.id);
  assert.deepEqual(copy.config, source.config);

  await button(tools, 'Delete Travel season').click();
  await heading(page, 'Travel season').waitFor({ state: 'hidden' });
  const undo = button(page, 'Undo removal');
  await undo.and(page.locator(':focus')).waitFor();
  await undo.press('Enter');
  await heading(page, 'Travel season').waitFor();
  assert.deepEqual((await dashboard(page, id)).charts, [source]);
});

test('Custom Board supports keyboard and touch reordering', async t => {
  const page = await start(t, 'explorer?sample=1', {
    viewport: { width: 390, height: 1024 }, hasTouch: true, emptyBoard: true,
  });
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  for (const title of ['First travel chart', 'Second travel chart']) {
    await save.getByLabel('Card title', { exact: true }).fill(title);
    await button(save, 'Save').click();
    await save.getByText(`Saved "${title}" to Custom Board`, { exact: true }).waitFor();
  }
  await openBoard(page, 'custom');
  await button(page, 'Edit layout').click();
  await button(page, 'Move Second travel chart left').press('Enter');
  const cards = page.locator('[data-board-card] .card-title');
  await cards.first().filter({ hasText: 'Second travel chart' }).waitFor();
  const grip = page.getByRole('button', { name: /^Drag First travel chart/ });
  const secondTitle = heading(page, 'Second travel chart');
  await secondTitle.evaluate(el => {
    el.scrollIntoView({ block: 'start', behavior: 'instant' });
    window.scrollBy(0, -220);
  });
  const source = await grip.boundingBox();
  const target = await secondTitle.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const pointer = type => ({ type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  let x = source.x + source.width / 2;
  let y = source.y + source.height / 2;
  assert.ok(target.y > 64 && y < 960, 'both cards fit in the drag viewport');
  await cdp.send('Input.dispatchTouchEvent', pointer('touchStart'));
  x = target.x + target.width / 2;
  y = target.y + target.height / 2;
  await cdp.send('Input.dispatchTouchEvent', pointer('touchMove'));
  await cdp.send('Input.dispatchTouchEvent', pointer('touchEnd'));
  await cards.first().filter({ hasText: 'First travel chart' }).waitFor();
  assert.deepEqual((await dashboard(page, 'custom')).charts.slice(-2).map(card => card.title),
    ['First travel chart', 'Second travel chart']);
});

test('Explorer retains a draft when another tab deletes its destination', async t => {
  const page = await start(t, 'explorer?sample=1&e.view=1&e.alt.type=line', { emptyBoard: true });
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  const cardTitle = save.getByLabel('Card title', { exact: true });
  await cardTitle.fill('Existing card');
  await makeBoard(save, 'Temporary board');
  await button(save, 'Save').click();
  await save.getByText('Saved "Existing card" to Temporary board', { exact: true }).waitFor();
  await cardTitle.fill('Keep this unsaved card');
  const draftHash = new URL(page.url()).hash;

  const other = await page.context().newPage();
  await other.goto(origin + '/#/overview?sample=1');
  await button(other, 'More actions').click();
  await other.getByRole('menuitem', { name: 'Dashboard Manager', exact: true }).click();
  const manager = other.getByRole('dialog', { name: 'Dashboard Manager' });
  await button(manager, 'Delete Temporary board').click();
  await button(manager, 'Delete').click();

  await save.getByText('Choose another dashboard to save this card.', { exact: true }).waitFor();
  assert.equal(await cardTitle.inputValue(), 'Keep this unsaved card');
  assert.equal(new URL(page.url()).hash, draftHash);
  assert.equal(await button(save, 'Save').isDisabled(), true);
  await save.getByLabel('Dashboard', { exact: true }).selectOption('custom');
  await button(save, 'Save').click();
  await save.getByText('Saved "Keep this unsaved card" to Custom Board', { exact: true }).waitFor();
});

test('a stale Explorer edit preserves the draft after another tab publishes a card update', async t => {
  const page = await start(t, 'explorer?sample=1', { emptyBoard: true });
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  const title = save.getByLabel('Card title', { exact: true });
  await title.fill('Shared source');
  await makeBoard(save, 'Shared dashboard');
  await button(save, 'Save').click();
  await save.getByText('Saved "Shared source" to Shared dashboard', { exact: true }).waitFor();
  const boardId = await save.getByLabel('Dashboard', { exact: true }).inputValue();
  await openBoard(page, boardId);
  await button(page, 'Open Shared source in Chart Explorer').click();
  await title.fill('Unsaved first draft');
  const draftHash = new URL(page.url()).hash;

  const other = await page.context().newPage();
  await openBoard(other, boardId);
  await button(other, 'Open Shared source in Chart Explorer').click();
  await other.getByLabel('Card title', { exact: true }).fill('Saved by another tab');
  await button(other, 'Update card').click();
  await other.getByText('Updated "Saved by another tab" on Shared dashboard', { exact: true }).waitFor();

  // Wait until the first tab has received the new card via the storage event.
  await title.and(save.getByPlaceholder('Saved by another tab', { exact: true })).waitFor();
  await button(save, 'Update card').click();
  await save.getByRole('alert').filter({ hasText: 'Couldn’t save the card' }).waitFor();
  assert.equal(await title.inputValue(), 'Unsaved first draft');
  assert.equal(new URL(page.url()).hash, draftHash);
  assert.equal((await dashboard(page, boardId)).charts[0].title, 'Saved by another tab');
});

test('an empty dashboard opens Explorer with that dashboard selected', async t => {
  const page = await start(t, 'overview?sample=1', { emptyBoard: true });
  async function manager() {
    await button(page, 'More actions').click();
    await page.getByRole('menuitem', { name: 'Dashboard Manager', exact: true }).click();
    return page.getByRole('dialog', { name: 'Dashboard Manager' });
  }
  async function create(name) {
    const dialog = await manager();
    await button(dialog, 'New dashboard').click();
    await dialog.getByLabel('Dashboard name', { exact: true }).fill(name);
    await button(dialog, 'Create dashboard').click();
    await heading(page, name).waitFor();
    return new URL(page.url()).hash.split('?')[0].slice(2);
  }
  const first = await create('Field notes');
  const second = await create('Studio');
  await openBoard(page, first);
  await button(page, 'Open Chart Explorer').click();
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  assert.equal(await save.getByLabel('Dashboard', { exact: true }).inputValue(), first);
  await save.getByLabel('Card title', { exact: true }).fill('Field cameras');
  await button(save, 'Save').click();
  await save.getByText('Saved "Field cameras" to Field notes', { exact: true }).waitFor();
  assert.equal((await dashboard(page, first)).charts[0].title, 'Field cameras');
  assert.deepEqual((await dashboard(page, second)).charts, []);

  const dialog = await manager();
  await button(dialog, 'Edit Custom Board').click();
  await dialog.getByLabel('Dashboard name', { exact: true }).fill('Archive');
  await button(dialog, 'Save changes').click();
  await dialog.getByRole('status').filter({ hasText: 'Updated Archive.' }).waitFor();
  await button(dialog, 'Close dialog').click();
  await openBoard(page, 'custom');
  await heading(page, 'Archive').waitFor();
  await heading(page, 'This dashboard is empty').waitFor();
});
