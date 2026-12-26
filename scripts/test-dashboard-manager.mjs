import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let browser, server, origin;
before(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-tests/dashboard-manager',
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

const button = (parent, name) => parent.getByRole('button', { name, exact: true });
const link = (parent, name) => parent.getByRole('link', { name, exact: true });
const row = (dialog, name) => dialog.getByRole('listitem').filter({
  has: dialog.page().getByRole('group', { name: name + ' controls', exact: true }),
});
const fragment = page => new URL(page.url()).hash;
const boardRoute = page => fragment(page).split('?')[0];
const storedWorkspace = page => page.evaluate(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1')));
const resized = nav => nav.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const longDashboardName = 'Wildlife and landscapes photographed from the same road trip through New Zealand';

async function checkCappedLabel(tab) {
  const label = tab.locator('.nav-tab-label');
  await label.waitFor();
  const layout = await label.evaluate(el => {
    const tabBox = el.closest('a').getBoundingClientRect();
    const labelBox = el.getBoundingClientRect();
    const text = el.querySelector('.nav-tab-label-text');
    return {
      inline: labelBox.left > tabBox.left && labelBox.right <= tabBox.right + 1 &&
        labelBox.top >= tabBox.top - 1 && labelBox.bottom <= tabBox.bottom + 1,
      capped: text.scrollWidth > text.clientWidth + 1 && getComputedStyle(text).textOverflow === 'ellipsis',
    };
  });
  assert.deepEqual(layout, { inline: true, capped: true });
  assert.equal(await label.textContent(), longDashboardName);
}

function pickerWorkspace(count) {
  const dashboards = [
    { id: 'custom', name: 'Custom Board', icon: 'layout-grid', charts: [] },
    ...Array.from({ length: count }, (_, index) => ({
      id: `board-photo-${index + 1}`, name: index === count - 1 ? longDashboardName : `Photo dashboard ${index + 1}`,
      icon: 'camera', charts: [],
    })),
    { id: 'board-hidden', name: 'Hidden archive', icon: 'images', charts: [] },
  ];
  return {
    version: 5, dashboards,
    dashboardNavigation: {
      order: ['overview', 'gear', 'travel', 'culling', 'develop', ...dashboards.map(board => board.id)],
      hidden: ['board-hidden'], home: 'overview',
    },
  };
}

async function session(t, {
  width = 1280, touch = false, colorScheme = 'light', path = '#/overview?sample=1&y=2023', workspace,
} = {}) {
  const context = await browser.newContext({
    locale: 'en-US', serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: touch, colorScheme,
    viewport: { width, height: 790 },
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === origin ? route.continue() : route.abort();
  });
  t.after(() => context.close());
  const errors = [];
  const page = await context.newPage();
  if (workspace) await page.addInitScript(value => {
    localStorage.setItem('lrstat.workspace.v1', JSON.stringify(value));
  }, workspace);
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(origin + '/' + path);
  return { page, context };
}

async function manager(page) {
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Dashboard Manager' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await dialog.waitFor();
  return dialog;
}

async function create(page, name, template = null) {
  const dialog = await manager(page);
  await button(dialog, 'New dashboard').click();
  if (template) await dialog.getByLabel('Start from').selectOption({ label: template });
  if (name) await dialog.getByLabel('Dashboard name').fill(name);
  await button(dialog, 'Create dashboard').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: name ?? template, exact: true }).waitFor();
  return boardRoute(page);
}

async function copyViewLink(page) {
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  const dialog = page.getByRole('dialog', { name: 'Copy view link' });
  await dialog.waitFor();
  return dialog;
}

test('board URLs use IDs, keep filters and override Home even for hidden dashboards', async t => {
  const { page, context } = await session(t);
  const route = await create(page, 'PRIVATE wildlife');
  assert.match(route, /^#\/board-[a-z0-9-]+$/);
  assert.equal(fragment(page), route + '?sample=1&y=2023');
  let dialog = await manager(page);
  await button(dialog, 'Edit PRIVATE wildlife').click();
  await dialog.getByLabel('Dashboard name').fill('PRIVATE landscape');
  await button(dialog, 'Dashboard icon: Grid').click();
  await button(dialog, 'Mountain').click();
  await button(dialog, 'Save changes').click();
  await row(dialog, 'PRIVATE landscape').waitFor();
  await button(dialog, 'Make PRIVATE landscape Home').click();
  await row(dialog, 'PRIVATE landscape').getByText('0 charts · Home').waitFor();
  await button(dialog, 'Close dialog').click();
  assert.equal(fragment(page), route + '?sample=1&y=2023');
  assert.equal(await page.title(), 'PRIVATE landscape — LRStat');

  dialog = await copyViewLink(page);
  assert.equal(await dialog.locator('textarea').inputValue(), origin + '/' + route + '?sample=1');
  await dialog.getByLabel('Include filters and map area').check();
  assert.equal(await dialog.locator('textarea').inputValue(), origin + '/' + route + '?sample=1&y=2023');
  await page.keyboard.press('Escape');

  const recipient = await context.newPage();
  await recipient.goto(origin + '/#?sample=1');
  await recipient.getByRole('heading', { name: 'PRIVATE landscape', exact: true }).waitFor();
  assert.equal(fragment(recipient), route + '?sample=1');
  await recipient.goto(origin + '/#/overview?sample=1');
  await link(recipient, 'Overview').and(recipient.locator('[aria-current="page"]')).waitFor();

  dialog = await manager(page);
  await button(dialog, 'Hide PRIVATE landscape').click();
  await row(dialog, 'PRIVATE landscape').getByText('0 charts · Hidden').waitFor();
  await button(dialog, 'Close dialog').click();
  assert.equal(await link(page, 'PRIVATE landscape').count(), 0);
  await link(page, 'Gear & Optics').click();
  assert.equal(fragment(page), '#/gear?sample=1&y=2023');
  await page.goBack();
  await page.getByRole('heading', { name: 'PRIVATE landscape', exact: true }).waitFor();
  assert.equal(fragment(page), route + '?sample=1&y=2023');
  await page.goForward();
  await link(page, 'Gear & Optics').and(page.locator('[aria-current="page"]')).waitFor();

  dialog = await manager(page);
  await button(dialog, 'Delete PRIVATE landscape').click();
  await button(dialog, 'Delete dashboard').click();
  await dialog.getByText('Deleted PRIVATE landscape.').waitFor();
  await button(dialog, 'Close dialog').click();
  await page.evaluate(destination => { location.hash = destination + '?sample=1&y=2023'; }, route);
  await page.getByText('This dashboard is no longer available in this workspace. Your home dashboard is open.').waitFor();
  assert.equal(fragment(page), '#/overview?sample=1&y=2023');
});

test('keyboard adds, reorders and resets pages', async t => {
  const { page } = await session(t);
  await create(page, 'One');
  await create(page, 'Two');
  const dialog = await manager(page);
  const moveTwo = button(dialog, 'Move Two up');
  await moveTwo.focus();
  await page.keyboard.press('Enter');
  await dialog.getByText('Moved Two.').waitFor();
  assert.match((await dialog.getByRole('listitem').allTextContents()).at(-2), /^Two/);
  await button(dialog, 'Restore navigation defaults').click();
  await dialog.getByText('Restored navigation defaults.').waitFor();
  assert.match((await dialog.getByRole('listitem').allTextContents()).at(-1), /^Two/);
  await page.keyboard.press('Escape');
  await button(page, 'More actions').and(page.locator(':focus')).waitFor();
});

test('dashboard icons compress before wrapping onto a second header row', async t => {
  const { page } = await session(t, { workspace: pickerWorkspace(14) });
  const nav = page.getByRole('navigation', { name: 'Primary views' });
  const overflow = button(nav, 'More dashboards');
  const actions = page.getByRole('banner').locator('.header-actions');
  const direct = nav.locator('a.nav-tab');
  const resize = async width => {
    await page.setViewportSize({ width, height: 790 });
    await resized(nav);
  };
  const layouts = [];
  // The gap between the one-dashboard layout and wrapping can be as small as one icon.
  const compactWidths = Array.from({ length: 29 }, (_, index) => 768 - 16 * index);
  for (const width of [1920, 1440, 1024, 901, 900, ...compactWidths]) {
    await resize(width);
    await link(actions, 'Chart Explorer').waitFor();
    await link(actions, 'Cleanup Rules').waitFor();
    const dashboards = await direct.count();
    const hasOverflow = dashboards < 20;
    assert.equal(await overflow.isVisible(), hasOverflow, `Chevron at ${width}px`);
    const layout = await nav.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const brandElement = element.parentElement.querySelector('.brand');
      const brand = brandElement.getBoundingClientRect();
      const catalog = brandElement.querySelector('.brand-catalog-name');
      const actions = element.parentElement.querySelector('.header-actions').getBoundingClientRect();
      const header = element.parentElement.getBoundingClientRect();
      const controls = [...element.querySelectorAll('a.nav-tab, button.dashboard-overflow-trigger')];
      const stripLeft = controls[0].getBoundingClientRect().left;
      const stripRight = controls.at(-1).getBoundingClientRect().right;
      const wrapped = rect.top >= Math.max(brand.bottom, actions.bottom) - 1;
      return {
        wrapped,
        centered: Math.abs((stripLeft + stripRight - header.left - header.right) / 2) <= 1,
        inPage: rect.left >= 0 && rect.right <= document.documentElement.clientWidth + 1,
        apart: wrapped || (rect.left >= brand.right - 1 && rect.right <= actions.left + 1),
        catalogHasRoom: wrapped || catalog.clientWidth * 2 >= catalog.scrollWidth,
        fullWidth: document.documentElement.scrollWidth === document.documentElement.clientWidth,
        childrenFit: Array.from(element.children)
          .filter(child => !child.classList.contains('dashboard-nav-sizer'))
          .every(child => {
            const box = child.getBoundingClientRect();
            return box.left >= rect.left - 1 && box.right <= rect.right + 1;
          }),
      };
    });
    const { wrapped, ...fit } = layout;
    assert.deepEqual(fit, {
      centered: true, inPage: true, apart: true, catalogHasRoom: true, fullWidth: true, childrenFit: true,
    }, 'Header at ' + width);
    assert.ok(dashboards >= 1, `A dashboard remains directly reachable at ${width}px`);
    layouts.push({ width, wrapped, dashboards });
  }

  const wrapIndex = layouts.findIndex(layout => layout.wrapped);
  assert.ok(wrapIndex > 0, 'Navigation moves from the first row onto a second row');
  const singleRow = layouts.slice(0, wrapIndex);
  const secondRow = layouts.slice(wrapIndex);
  assert.ok(secondRow.every(layout => layout.wrapped), 'Navigation remains on the second row as the viewport narrows');
  for (const row of [singleRow, secondRow]) {
    const counts = row.map(layout => layout.dashboards);
    assert.deepEqual(counts, counts.toSorted((a, b) => b - a), 'Dashboards overflow progressively within each row');
  }
  const narrowest = singleRow.at(-1);
  assert.equal(singleRow[0].dashboards, 20);
  assert.equal(narrowest.dashboards, 1, `The first row fits one dashboard before wrapping at ${secondRow[0].width}px`);
  assert.ok(secondRow[0].dashboards > narrowest.dashboards, 'The second row restores additional dashboard icons');

  await resize(narrowest.width);
  await overflow.click();
  const panel = nav.locator('.dashboard-overflow-panel');
  const menu = await panel.boundingBox();
  assert.ok(menu.x >= 0 && menu.x + menu.width <= narrowest.width + 1, 'The menu fits at the narrowest single row');
  await link(panel, longDashboardName).click();
  await page.mouse.move(1, 1);
  const active = link(nav, longDashboardName).and(nav.locator('a.nav-tab[aria-current="page"]'));
  await active.waitFor();
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await direct.count(), 1, 'The selected dashboard takes the remaining icon slot');
  await checkCappedLabel(active);

  await resize(1920);
  assert.equal(await direct.count(), 20);
  assert.equal(await overflow.count(), 0);
  assert.equal(await nav.locator('.dashboard-nav-divider').count(), 0);
  await checkCappedLabel(active);
});

test('the arrow opens overflow beside the last dashboard and promotes the active dashboard', async t => {
  const width = 360;
  const { page } = await session(t, { width, workspace: pickerWorkspace(14) });
  const nav = page.getByRole('navigation', { name: 'Primary views' });
  const group = nav.locator('.dashboard-overflow');
  const last = nav.locator('a.nav-tab:has(+ .dashboard-overflow)');
  const overflow = button(group, 'More dashboards');
  const panel = group.locator('.dashboard-overflow-panel');
  const manage = button(panel, 'Dashboard Manager');
  const focus = page.locator(':focus');
  await overflow.waitFor();
  assert.equal(await overflow.locator('svg').count(), 1);
  assert.equal(await overflow.locator('svg.lucide-chevron-down').count(), 1);

  const displaced = await last.getAttribute('aria-label');
  assert.notEqual(displaced, 'Overview', 'The adjacent dashboard opens a different view');
  const destination = new URL(await last.getAttribute('href'), page.url()).hash;
  const [lastBounds, arrowBounds] = await Promise.all([last.boundingBox(), overflow.boundingBox()]);
  assert.ok(lastBounds.x + lastBounds.width <= arrowBounds.x + 1);
  await last.hover();
  const expandedArrow = await overflow.boundingBox();
  assert.ok((await last.boundingBox()).width > lastBounds.width + 1, 'The adjacent label expands inline');
  const x = expandedArrow.x + expandedArrow.width / 2;
  const y = expandedArrow.y + expandedArrow.height / 2;
  await page.mouse.move(x, y);
  assert.ok(await overflow.evaluate(el => el.matches(':hover')), 'The arrow stays under the pointer');
  await page.mouse.click(x, y);
  await panel.waitFor();
  await link(nav, 'Overview').locator('.nav-tab-label').waitFor();
  await last.click();
  assert.equal(fragment(page), destination);
  assert.equal(await link(nav, displaced).getAttribute('aria-current'), 'page');
  assert.equal(await panel.count(), 0);

  await link(nav, 'Overview').click();
  await overflow.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await last.and(focus).waitFor();
  await page.keyboard.press('Enter');
  assert.equal(fragment(page), destination);
  assert.equal(await panel.count(), 0);

  await overflow.press('ArrowDown');
  await panel.getByRole('link').first().and(focus).waitFor();
  const rect = await panel.boundingBox();
  assert.ok(rect.x >= 0 && rect.x + rect.width <= width + 1, 'Menu fits the phone viewport');
  assert.equal(await link(panel, 'Hidden archive').count(), 0);
  assert.equal(await link(panel, displaced).count(), 0);
  assert.equal(await manage.evaluate(el => el.previousElementSibling.getAttribute('role')), 'separator');
  await page.keyboard.press('End');
  await manage.and(focus).waitFor();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await overflow.and(focus).waitFor();

  await overflow.click();
  assert.equal(fragment(page), destination);
  const direct = nav.locator('a.nav-tab');
  const visibleCount = await direct.count();
  const promoted = longDashboardName;
  await link(panel, promoted).click();
  await page.mouse.move(1, 1);
  const active = link(nav, promoted).and(nav.locator('a.nav-tab[aria-current="page"]'));
  await active.waitFor();
  await panel.waitFor({ state: 'hidden' });
  await resized(nav);
  assert.equal(await direct.count(), visibleCount, 'Selecting a long dashboard name preserves the visible count');
  assert.equal(fragment(page), '#/board-photo-14?sample=1&y=2023');
  assert.equal(await link(nav, displaced).count(), 0);
  await checkCappedLabel(active);

  await overflow.press('ArrowDown');
  await link(panel, displaced).focus();
  assert.equal(await link(panel, promoted).count(), 0);
  assert.equal(await link(panel, 'Hidden archive').count(), 0);
  await page.setViewportSize({ width: 1920, height: 790 });
  await panel.waitFor({ state: 'hidden' });
  await link(nav, displaced).and(focus).waitFor();
  await page.setViewportSize({ width: 320, height: 790 });
  await active.waitFor();
  await overflow.and(focus).waitFor();
  await checkCappedLabel(active);
});

test('icon picker is icon-only and the editor keeps focus on desktop', async t => {
  const { page } = await session(t);
  const dialog = await manager(page);
  const newDashboard = button(dialog, 'New dashboard');
  await newDashboard.click();

  const name = dialog.getByLabel('Dashboard name');
  const icon = button(dialog, 'Dashboard icon: Grid');
  const cancel = button(dialog, 'Cancel');
  const createDashboard = button(dialog, 'Create dashboard');
  const [iconBox, nameBox, cancelBox, createBox] = await Promise.all(
    [icon, name, cancel, createDashboard].map(control => control.boundingBox()));
  assert.ok(iconBox.x < nameBox.x && nameBox.x < cancelBox.x && cancelBox.x < createBox.x);
  for (const action of [nameBox, cancelBox, createBox]) {
    assert.ok(Math.abs((action.y + action.height) - (iconBox.y + iconBox.height)) <= 1);
  }
  await name.and(page.locator(':focus')).waitFor();
  await name.press('Shift+Tab');
  await icon.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('ArrowDown');

  const options = dialog.getByRole('group', { name: 'Dashboard icons' });
  const grid = button(options, 'Grid');
  await grid.and(page.locator(':focus')).waitFor();
  assert.equal(await grid.getAttribute('aria-pressed'), 'true');
  assert.ok(await options.getByRole('button').count() > 1);
  assert.equal(await options.innerText(), '');
  assert.equal(await button(options, 'Stars').getAttribute('title'), 'Stars');
  await page.keyboard.press('Escape');
  await options.waitFor({ state: 'hidden' });
  await icon.and(page.locator(':focus')).waitFor();

  await page.keyboard.press('Enter');
  await grid.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('ArrowRight');
  await button(options, 'Stars').and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Enter');
  await button(dialog, 'Dashboard icon: Stars').and(page.locator(':focus')).waitFor();
  await name.fill('Observing light');
  await name.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'Observing light', exact: true }).waitFor();
  assert.equal((await storedWorkspace(page)).dashboards.find(board => board.name === 'Observing light').icon, 'sparkles');
});

test('dark touch layout wraps the form actions and keeps the picker and utilities reachable', async t => {
  const { page } = await session(t, { width: 320, touch: true, colorScheme: 'dark', workspace: pickerWorkspace(4) });
  const nav = page.getByRole('navigation', { name: 'Primary views' });
  const overflow = button(nav, 'More dashboards');
  const panel = nav.locator('.dashboard-overflow-panel');
  const last = nav.locator('a.nav-tab:has(+ .dashboard-overflow)');
  const dashboard = await last.getAttribute('aria-label');
  const destination = new URL(await last.getAttribute('href'), page.url()).hash;
  await overflow.tap();
  await panel.waitFor();
  await last.tap();
  assert.equal(fragment(page), destination);
  assert.equal(await overflow.getAttribute('aria-expanded'), 'false');
  await link(nav, dashboard).and(nav.locator('[aria-current="page"]')).locator('.nav-tab-label').waitFor();
  await overflow.tap();
  assert.equal(fragment(page), destination);
  await button(panel, 'Dashboard Manager').tap();
  const dialog = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await button(dialog, 'New dashboard').tap();
  const name = dialog.getByLabel('Dashboard name');
  const icon = button(dialog, 'Dashboard icon: Grid');
  const cancel = button(dialog, 'Cancel');
  const [nameBox, iconBox, cancelBox] = await Promise.all([name, icon, cancel].map(control => control.boundingBox()));
  assert.ok(iconBox.x < nameBox.x);
  assert.ok(cancelBox.y >= nameBox.y + nameBox.height);
  await icon.tap();
  const options = dialog.getByRole('group', { name: 'Dashboard icons' });
  const optionsBox = await options.boundingBox();
  assert.ok(optionsBox.x >= 0 && optionsBox.x + optionsBox.width <= 320);
  await button(options, 'Mountain').tap();
  await button(dialog, 'Dashboard icon: Mountain').waitFor();
  await cancel.tap();
  await button(dialog, 'New dashboard').and(page.locator(':focus')).waitFor();

  async function checkInline(action) {
    for (const width of [390, 440, 480, 490, 500, 560, 680]) {
      await page.setViewportSize({ width, height: 790 });
      const [nameBox, cancelBox, actionBox] = await Promise.all(
        [name, cancel, button(dialog, action)].map(control => control.boundingBox()));
      assert.ok(cancelBox.x >= nameBox.x + nameBox.width, action + ' wraps at ' + width);
      assert.ok(actionBox.x >= cancelBox.x + cancelBox.width, action + ' overlaps at ' + width);
      assert.ok(Math.abs(actionBox.y + actionBox.height - nameBox.y - nameBox.height) <= 1);
    }
  }

  await page.setViewportSize({ width: 390, height: 790 });
  await button(dialog, 'New dashboard').tap();
  await checkInline('Create dashboard');
  await cancel.tap();
  await button(dialog, 'Edit Custom Board').tap();
  await checkInline('Save changes');

  await button(dialog, 'Close dialog').tap();
  await page.setViewportSize({ width: 320, height: 790 });
  await resized(nav);
  const actions = page.getByRole('banner').locator('.header-actions');
  const explorer = link(actions, 'Chart Explorer');
  const cleanup = link(actions, 'Cleanup Rules');
  await explorer.tap();
  assert.equal(boardRoute(page), '#/explorer');
  assert.equal(await explorer.getAttribute('aria-current'), 'page');
  await cleanup.tap();
  assert.equal(boardRoute(page), '#/cleanup');
  assert.equal(await cleanup.getAttribute('aria-current'), 'page');
});

test('touch can reorder at 320 px and dropping back on the original row cancels', async t => {
  const { page, context } = await session(t, { width: 320, touch: true });
  const dialog = await manager(page);
  const overview = row(dialog, 'Overview');
  const gear = row(dialog, 'Gear & Optics');
  const handle = button(overview, 'Drag Overview to reorder');
  await handle.scrollIntoViewIfNeeded();
  const start = await handle.boundingBox();
  const destination = await gear.boundingBox();
  const x = Math.round(start.x + start.width / 2);
  const originY = Math.round(start.y + start.height / 2);
  const afterY = Math.round(destination.y + destination.height * .75);
  const client = await context.newCDPSession(page);
  const touch = (type, y) => client.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
  });
  await touch('touchStart', originY);
  await touch('touchMove', afterY);
  await gear.and(dialog.locator('[data-drop="after"]')).waitFor();
  await touch('touchMove', originY);
  await touch('touchEnd');
  assert.equal((await storedWorkspace(page)).dashboardNavigation.order[0], 'overview');

  await touch('touchStart', originY);
  await touch('touchMove', afterY);
  await gear.and(dialog.locator('[data-drop="after"]')).waitFor();
  await touch('touchEnd');
  await dialog.getByText('Moved Overview.').waitFor();
  assert.deepEqual((await storedWorkspace(page)).dashboardNavigation.order.slice(0, 2), ['gear', 'overview']);
});

test('starter templates render on the sample and export editable chart configurations', async t => {
  const { page } = await session(t);
  const expected = [
    ['Year in Review', ['Shooting Days by Capture Month', 'Photo Locations', 'Camera Brands Share', 'Rating × Pick Table']],
    ['Editing Habits', ['Develop Tools by Edit Year', 'Develop Actions by Weekday and Hour', 'Recorded Exports by Export Month',
      'Export Year × Capture Year', 'Saved Develop Settings by Tool']],
    ['Gear Analysis', ['Camera Use over Time', 'Lenses / Year', 'Focal Length and Picks', 'Pick Rate by Lens', 'Aperture Distribution']],
    ['Travel Photography', ['Photo Locations', 'Top Trips by Pick Rate', 'GPS Coverage / Year', 'Countries by Year']],
  ];
  const routes = [];
  for (const [name, titles] of expected) {
    routes.push(await create(page, null, name));
    for (const title of titles) {
      await page.getByRole('heading', { name: title, exact: true }).waitFor();
    }
    await page.getByRole('button', { name: `Save ${titles[0]} screenshot as PNG`, exact: true })
      .and(page.locator(':enabled')).waitFor();
  }
  await button(page, 'More actions').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Export Workspace' }).click(),
  ]);
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  const ids = exported.dashboards.flatMap(board => board.charts.map(chart => chart.id));
  assert.equal(new Set(ids).size, ids.length);
  for (const [index, [name, titles]] of expected.entries()) {
    const board = exported.dashboards.find(board => board.name === name);
    assert.equal('#/' + board.id, routes[index]);
    assert.deepEqual(board.charts.map(chart => chart.title), titles);
  }
  const dialog = await manager(page);
  await button(dialog, 'Duplicate Year in Review').click();
  await row(dialog, 'Year in Review copy').waitFor();
  const boards = (await storedWorkspace(page)).dashboards;
  const original = boards.find(board => board.name === 'Year in Review');
  const copy = boards.find(board => board.name === 'Year in Review copy');
  assert.notEqual(original.id, copy.id);
  assert.ok(original.charts.every((chart, index) => chart.id !== copy.charts[index].id));
  assert.deepEqual(original.charts.map(c => c.config), copy.charts.map(c => c.config));
});

test('two tabs retain a board when a card arrives during delete confirmation', async t => {
  const { page, context } = await session(t);
  const route = await create(page, 'Concurrent board');
  const dialog = await manager(page);
  await button(dialog, 'Delete Concurrent board').click();
  const second = await context.newPage();
  await second.goto(origin + '/#/explorer?sample=1');
  await second.getByLabel('Card title').fill('Concurrent chart');
  await button(second, 'Save').click();
  await second.getByText('Saved "Concurrent chart" to Concurrent board').waitFor();
  await row(dialog, 'Concurrent board').getByText('1 chart').waitFor();
  await button(dialog, 'Delete dashboard').click();
  await dialog.getByRole('alert').filter({ hasText: 'changed in another tab' }).waitFor();
  assert.equal(boardRoute(page), route);
  assert.equal((await storedWorkspace(page)).dashboards.find(board => board.name === 'Concurrent board').charts.length, 1);
});
