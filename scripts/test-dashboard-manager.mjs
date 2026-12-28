import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { chartCard, chartViewLabels, chooseChartView, getChartAction, selectedChartView, waitForChartPng } from './browser/chart-toolbar.mjs';
import { holdWorkspaceLock } from './workspace-lock.mjs';
import { confirmWorkspaceReplacement } from './workspace-restore.mjs';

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
  width = 1280, touch = false, colorScheme = 'light', reducedMotion = 'reduce',
  path = '#/overview?sample=1&y=2023', workspace,
} = {}) {
  const context = await browser.newContext({
    locale: 'en-US', serviceWorkers: 'block', reducedMotion, hasTouch: touch, colorScheme,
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

test('Dashboards opens the manager without becoming a dashboard or changing the route', async t => {
  const { page } = await session(t, { workspace: pickerWorkspace(1) });
  const nav = page.getByRole('navigation', { name: 'Primary views' });
  const manage = button(nav, 'Dashboards');
  await manage.waitFor();
  assert.equal(await nav.locator('a.nav-tab, button.dashboard-manager-trigger').last().getAttribute('aria-label'),
    'Dashboards');
  assert.equal(await link(nav, 'Dashboards').count(), 0);
  assert.equal(await manage.locator('svg.lucide-layout-grid').count(), 1);
  const route = fragment(page);
  await manage.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await dialog.waitFor();
  assert.equal(await row(dialog, 'Dashboards').count(), 0);
  assert.equal(fragment(page), route);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await manage.and(page.locator(':focus')).waitFor();

  await button(page, 'More actions').click();
  const menuItem = page.getByRole('menuitem', { name: 'Dashboard Manager', exact: true });
  assert.equal(await menuItem.locator('svg.lucide-layout-grid').count(), 1);
  await menuItem.click();
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  await link(page.getByRole('banner'), 'Chart Explorer').click();
  await page.getByRole('option', { name: 'Custom Board', exact: true }).waitFor({ state: 'attached' });
  assert.equal(await page.getByRole('option', { name: 'Dashboards', exact: true }).count(), 0);
});

test('Dashboard Manager highlights the whole row under the pointer', async t => {
  const { page } = await session(t, { workspace: pickerWorkspace(1) });
  const dialog = await manager(page);
  const dashboard = row(dialog, 'Custom Board');
  const neighbour = row(dialog, 'Overview');
  const surface = dashboard.locator('.dashboard-manager-page');
  const grip = button(dashboard, 'Drag Custom Board to reorder');
  const action = button(dashboard, 'Edit Custom Board');
  const toolbar = button(dialog, 'New dashboard');
  const background = target => target.evaluate(el => getComputedStyle(el).backgroundColor);
  const elevated = await dashboard.evaluate(el => {
    const probe = document.createElement('span');
    probe.style.backgroundColor = 'var(--bg-elevated)';
    el.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  const untouched = await background(neighbour);
  assert.notEqual(untouched, elevated);

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 790 });
    for (const target of [grip, surface, action]) {
      await target.hover();
      assert.equal(await background(dashboard), elevated);
      assert.equal(await background(surface), 'rgba(0, 0, 0, 0)');
      assert.equal(await background(neighbour), untouched);
    }
    await toolbar.hover();
    assert.equal(await background(dashboard), untouched);
  }

  await page.keyboard.press('Tab');
  await surface.focus();
  assert.equal(await surface.evaluate(el => el.matches(':focus-visible')), true);
  assert.equal(await background(dashboard), elevated);
  await toolbar.focus();
  assert.equal(await background(dashboard), untouched);
});

test('returning from the right controls leaves dashboard labels at their natural widths', async t => {
  const workspace = pickerWorkspace(2);
  workspace.dashboards[1].name = 'Kit';
  const { page } = await session(t, { workspace });
  const nav = page.getByRole('navigation', { name: 'Primary views' });
  const manage = button(nav, 'Dashboards');
  const short = link(nav, 'Kit');
  const long = link(nav, longDashboardName);
  const right = button(page.getByRole('banner'), 'More actions');
  await manage.waitFor();
  const center = async control => {
    const box = await control.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const iconCenter = tab => center(tab.locator('.nav-tab-icon'));
  const settle = async () => {
    await resized(nav);
    await nav.evaluate(el => Promise.allSettled(el.getAnimations({ subtree: true }).map(animation => animation.finished)));
  };
  const fromRight = async (tab, steps) => {
    const origin = await center(right);
    await page.mouse.move(origin.x, origin.y);
    await settle();
    const entry = await iconCenter(tab);
    await page.mouse.move(origin.x, entry.y);
    await page.mouse.move(entry.x, entry.y, { steps });
  };
  const width = async (tab, approach) => {
    await settle();
    const measured = await tab.evaluate(el => {
      const style = getComputedStyle(el);
      const icon = el.querySelector('.nav-tab-icon').getBoundingClientRect();
      const label = el.querySelector('.nav-tab-label-text').getBoundingClientRect();
      return {
        hovered: el.matches(':hover'),
        actual: el.getBoundingClientRect().width,
        natural: icon.width + label.width + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth),
      };
    });
    assert.ok(measured.hovered, `${approach} still hovers ${await tab.getAttribute('aria-label')}`);
    assert.ok(Math.abs(measured.actual - measured.natural) <= 1,
      `${approach} settled at ${measured.actual}px instead of the natural ${measured.natural}px`);
    return measured.actual;
  };

  for (const reducedMotion of ['reduce', 'no-preference']) {
    await page.emulateMedia({ reducedMotion });
    const returns = [];
    for (let pass = 0; pass < 2; pass++) {
      await fromRight(manage, 12);
      returns.push([manage, await width(manage, 'Horizontal entry from More actions')]);
      for (const tab of [long, short, long, manage]) {
        const { x, y } = await iconCenter(tab);
        await page.mouse.move(x, y);
        returns.push([tab, await width(tab, 'Horizontal dashboard handoff')]);
      }
      await fromRight(short, 1);
      returns.push([short, await width(short, 'Horizontal entry on Kit from More actions')]);
    }
    for (const tab of [short, long, manage]) {
      await page.mouse.move(1, 1);
      await settle();
      const { x, y } = await iconCenter(tab);
      await page.mouse.move(x, 1);
      await page.mouse.move(x, y);
      const direct = await width(tab, 'Direct entry');
      for (const [, returned] of returns.filter(([control]) => control === tab)) assert.equal(returned, direct);
    }
    await page.mouse.move(1, 1);
  }

  await settle();
  const point = await iconCenter(manage);
  await page.mouse.move(point.x, point.y);
  await width(manage, 'Before scrolling');
  await page.evaluate(() => window.scrollBy(0, 400));
  await settle();
  const scrolled = await manage.evaluate((el, { x, y }) => ({
    offscreen: el.getBoundingClientRect().bottom < 0,
    hit: el.contains(document.elementFromPoint(x, y)),
  }), point);
  assert.deepEqual(scrolled, { offscreen: true, hit: false });
});

test('board URLs use IDs, keep filters and override Home even for hidden dashboards', async t => {
  const { page, context } = await session(t);
  const route = await create(page, 'PRIVATE wildlife');
  assert.match(route, /^#\/board-[a-z0-9-]+$/);
  assert.equal(fragment(page), route + '?sample=1&y=2023');
  const nav = page.getByRole('navigation', { name: 'Primary views' });
  assert.equal(await link(nav, 'PRIVATE wildlife').locator('svg.lucide-chart-no-axes-combined').count(), 1);
  assert.equal(await button(nav, 'Dashboards').locator('svg.lucide-layout-grid').count(), 1);
  let dialog = await manager(page);
  await button(dialog, 'Edit PRIVATE wildlife').click();
  await dialog.getByLabel('Dashboard name').fill('PRIVATE landscape');
  await button(dialog, 'Dashboard icon: Chart').click();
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
  await button(dialog, 'Delete').click();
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
  const manage = button(nav, 'Dashboards');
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
    assert.equal(await manage.isVisible(), !hasOverflow, `Direct Dashboards action at ${width}px`);
    const layout = await nav.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const brandElement = element.parentElement.querySelector('.brand');
      const brand = brandElement.getBoundingClientRect();
      const catalog = brandElement.querySelector('.brand-catalog-name');
      const actions = element.parentElement.querySelector('.header-actions').getBoundingClientRect();
      const header = element.parentElement.getBoundingClientRect();
      const root = document.documentElement;
      const controls = [...element.querySelectorAll('a.nav-tab, button.dashboard-overflow-trigger, button.dashboard-manager-trigger')];
      const stripLeft = controls[0].getBoundingClientRect().left;
      const stripRight = controls.at(-1).getBoundingClientRect().right;
      const wrapped = rect.top >= Math.max(brand.bottom, actions.bottom) - 1;
      return {
        wrapped,
        centered: Math.abs((stripLeft + stripRight - header.left - header.right) / 2) <= 1,
        inPage: rect.left >= 0 && rect.right <= document.documentElement.clientWidth + 1,
        apart: wrapped || (rect.left >= brand.right - 1 && rect.right <= actions.left + 1),
        catalogHasRoom: wrapped || catalog.clientWidth * 2 >= catalog.scrollWidth,
        // The stable scrollbar gutter can count toward clientWidth but not the usable page width.
        fullWidth: root.scrollWidth <= Math.min(root.clientWidth, root.offsetWidth),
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
  await manage.waitFor();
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
  const manage = button(panel, 'Dashboards');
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
  assert.equal(await manage.locator('svg.lucide-layout-grid').count(), 1);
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
  const icon = button(dialog, 'Dashboard icon: Chart');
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
  const chart = button(options, 'Chart');
  await chart.and(page.locator(':focus')).waitFor();
  assert.equal(await chart.getAttribute('aria-pressed'), 'true');
  assert.ok(await options.getByRole('button').count() > 1);
  assert.equal(await options.innerText(), '');
  assert.equal(await button(options, 'Stars').getAttribute('title'), 'Stars');
  await page.keyboard.press('Escape');
  await options.waitFor({ state: 'hidden' });
  await icon.and(page.locator(':focus')).waitFor();

  await page.keyboard.press('Enter');
  await chart.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('ArrowRight');
  await button(options, 'Grid').and(page.locator(':focus')).waitFor();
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
  await button(panel, 'Dashboards').tap();
  const dialog = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await button(dialog, 'New dashboard').tap();
  const name = dialog.getByLabel('Dashboard name');
  const icon = button(dialog, 'Dashboard icon: Chart');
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
  await button(dialog, 'Dashboard icon: Grid').waitFor();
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

const dragCopy = dialog => dialog.locator('.dashboard-manager-drag-copy');
const orderedRows = list => list.locator('[data-dashboard-page]').evaluateAll(rows => rows.map(el => el.dataset.dashboardPage));
const center = box => ({ x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) });

async function waitForRowTop(target, y) {
  const id = await target.getAttribute('data-dashboard-page');
  await target.evaluate(async el => {
    await Promise.allSettled(el.getAnimations().map(animation => animation.finished));
  });
  await target.page().waitForFunction(({ id, y }) => {
    const rect = document.querySelector(`[data-dashboard-page="${id}"]`)?.getBoundingClientRect();
    return rect && Math.abs(rect.top - y) < 1;
  }, { id, y });
}

test('row dragging follows the pointer and moves neighbours before persisting a drop', async t => {
  const { page } = await session(t, { reducedMotion: 'no-preference' });
  let dialog = await manager(page);
  await button(dialog, 'Hide Travel & Map').click();
  await dialog.getByRole('status').filter({ hasText: 'Hidden Travel & Map.' }).waitFor();
  let list = dialog.getByRole('list');
  const source = list.locator('[data-dashboard-page="gear"]');
  const neighbour = list.locator('[data-dashboard-page="travel"]');
  const copy = dragCopy(dialog);
  const [listBox, sourceBox, neighbourBox, surfaceBox] = await Promise.all([
    list.boundingBox(), source.boundingBox(), neighbour.boundingBox(),
    source.locator('.dashboard-manager-page').boundingBox(),
  ]);
  const midpoint = center(neighbourBox).y;
  const x = Math.round(surfaceBox.x + 8);
  const y = center(surfaceBox).y;
  const originalOrder = await orderedRows(list);
  const originalWorkspace = await storedWorkspace(page);
  const route = fragment(page);
  const cursorAt = (x, y) => page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)).cursor, { x, y });

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 3, y + 3);
  assert.equal(await copy.count(), 0, 'A move under 5 px still permits a click');
  await page.mouse.move(x + 3, y + 4);
  await copy.waitFor();
  assert.equal(await copy.getAttribute('aria-hidden'), 'true');
  assert.equal(await copy.evaluate(el => el.inert), true);
  assert.deepEqual(await copy.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.position, style.opacity, style.pointerEvents];
  }), ['fixed', '1', 'none']);
  assert.equal(await copy.textContent(), await source.textContent());
  assert.equal(await source.evaluate(el => getComputedStyle(el).visibility), 'hidden');
  assert.deepEqual(await source.boundingBox(), sourceBox);

  const outsideX = Math.round(listBox.x - 30);
  const dragX = x + 40;
  async function checkCopyAt(pointerX, pointerY) {
    const { x: copyX, y: copyY, width, height } = await copy.boundingBox();
    assert.ok(Math.abs(copyX - (sourceBox.x + pointerX - x)) < 1);
    assert.ok(Math.abs(copyY - (sourceBox.y + pointerY - y)) < 1);
    assert.ok(Math.abs(width - sourceBox.width) < 1 && Math.abs(height - sourceBox.height) < 1);
  }
  await checkCopyAt(x + 3, y + 4);
  await page.mouse.move(dragX, midpoint + 5);
  await checkCopyAt(dragX, midpoint + 5);
  await waitForRowTop(neighbour, neighbourBox.y);
  await page.mouse.move(dragX, midpoint + 11);
  assert.deepEqual(await neighbour.evaluate(el => {
    const { transitionProperty, transitionDuration, transitionTimingFunction } = getComputedStyle(el);
    return [transitionProperty, transitionDuration, transitionTimingFunction];
  }), ['transform', '0.14s', 'ease-out']);
  await waitForRowTop(neighbour, sourceBox.y);
  await page.mouse.move(dragX, midpoint - 5);
  await waitForRowTop(neighbour, sourceBox.y);
  await page.mouse.move(dragX, midpoint - 11);
  await waitForRowTop(neighbour, neighbourBox.y);

  await page.mouse.move(dragX, midpoint + 11);
  await waitForRowTop(neighbour, sourceBox.y);
  await page.mouse.move(outsideX, midpoint + 11);
  assert.equal(await cursorAt(outsideX, midpoint + 11), 'grabbing');
  await checkCopyAt(outsideX, midpoint + 11);
  await waitForRowTop(neighbour, neighbourBox.y);
  const releaseY = Math.round(neighbourBox.y + neighbourBox.height + 2);
  await page.mouse.move(dragX, releaseY);
  await waitForRowTop(neighbour, sourceBox.y);
  assert.deepEqual(await orderedRows(list), originalOrder);
  assert.deepEqual(await storedWorkspace(page), originalWorkspace);

  await copy.evaluate(el => {
    function sampleLanding() {
      const effect = el.getAnimations()[0]?.effect;
      if (effect) {
        const { duration, easing } = effect.getTiming();
        window.dragLanding = { duration, easing, keyframes: effect.getKeyframes() };
      } else if (el.isConnected) {
        requestAnimationFrame(sampleLanding);
      } else {
        window.dragLanding = null;
      }
    }
    requestAnimationFrame(sampleLanding);
  });
  await page.mouse.up();
  await page.waitForFunction(() => window.dragLanding !== undefined);
  const landing = await page.evaluate(() => window.dragLanding);
  assert.equal(landing?.duration, 220);
  assert.equal(landing.easing, 'cubic-bezier(0.2, 0.8, 0.2, 1)');
  const [from, to] = await page.evaluate(keyframes => keyframes.map(({ transform }) => {
    const matrix = new DOMMatrixReadOnly(transform);
    return { x: matrix.m41, y: matrix.m42 };
  }), landing.keyframes);
  assert.deepEqual(from, { x: sourceBox.x + dragX - x, y: sourceBox.y + releaseY - y });
  await dialog.getByRole('status').filter({ hasText: 'Moved Gear & Optics to position 3 of 5.' }).waitFor();
  await copy.waitFor({ state: 'detached' });
  await source.and(dialog.locator('[data-reordered]')).waitFor();
  const landed = await source.boundingBox();
  assert.ok(Math.abs(landed.x - to.x) < 1 && Math.abs(landed.y - to.y) < 1, 'The copy lands on the reordered row');
  const order = ['overview', 'travel', 'gear', 'culling', 'develop'];
  assert.deepEqual(await orderedRows(list), order);
  assert.deepEqual((await storedWorkspace(page)).dashboardNavigation.order, order);
  assert.equal(fragment(page), route, 'A drag release must not open the row');
  assert.notEqual(await cursorAt(dragX, releaseY), 'grabbing');

  await page.reload();
  dialog = await manager(page);
  list = dialog.getByRole('list');
  assert.deepEqual(await orderedRows(list), order);
  const surface = row(dialog, 'Gear & Optics').locator('.dashboard-manager-page');
  const click = center(await surface.boundingBox());
  await page.mouse.move(click.x, click.y);
  await page.mouse.down();
  await page.mouse.move(click.x + 3, click.y + 3);
  await page.mouse.up();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(boardRoute(page), '#/gear');
  dialog = await manager(page);
  await row(dialog, 'Travel & Map').locator('.dashboard-manager-page').press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(boardRoute(page), '#/travel');
});

test('row dragging restores the order on Escape, lost capture, blur or outside release', async t => {
  const { page } = await session(t);
  const dialog = await manager(page);
  const list = dialog.getByRole('list');
  const source = row(dialog, 'Overview');
  const neighbour = row(dialog, 'Gear & Optics');
  const handle = button(source, 'Drag Overview to reorder');
  const start = center(await handle.boundingBox());
  const neighbourBox = await neighbour.boundingBox();
  const destination = { x: start.x, y: center(neighbourBox).y + 12 };
  const copy = dragCopy(dialog);
  const order = await orderedRows(list);
  const workspace = await storedWorkspace(page);
  const route = fragment(page);
  await list.evaluate(el => el.addEventListener('pointerdown', event => {
    el.releaseDragCapture = () => el.releasePointerCapture(event.pointerId);
  }));
  const cancel = {
    Escape: () => page.keyboard.press('Escape'),
    capture: async () => {
      await list.evaluate(el => el.releaseDragCapture());
      await page.mouse.move(destination.x + 1, destination.y);
    },
    blur: () => page.evaluate(() => window.dispatchEvent(new Event('blur'))),
    outside: () => page.mouse.move(12, destination.y),
  };
  for (const [reason, stop] of Object.entries(cancel)) {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(destination.x, destination.y);
    await copy.waitFor();
    await stop();
    if (reason === 'outside') await page.mouse.up();
    await copy.waitFor({ state: 'detached' });
    if (reason !== 'outside') await page.mouse.up();
    await source.waitFor();
    await waitForRowTop(neighbour, neighbourBox.y);
    assert.deepEqual(await orderedRows(list), order);
    assert.deepEqual(await storedWorkspace(page), workspace);
    assert.equal(fragment(page), route);
  }
});

test('row dragging scrolls near the edge with a stationary pointer and keeps the drop scroll position', async t => {
  const { page } = await session(t, { workspace: pickerWorkspace(14) });
  const dialog = await manager(page);
  const list = dialog.getByRole('list');
  const source = row(dialog, 'Overview');
  const start = center(await button(source, 'Drag Overview to reorder').boundingBox());
  const visibleBounds = await dialog.boundingBox();
  const edgeY = Math.floor(visibleBounds.y + visibleBounds.height - 8);
  const copy = dragCopy(dialog);
  const initialScroll = await dialog.evaluate(el => el.scrollTop);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, edgeY - 70);
  await copy.waitFor();
  await resized(list);
  assert.equal(await dialog.evaluate(el => el.scrollTop), initialScroll);

  await page.mouse.move(start.x, edgeY);
  const floating = await copy.boundingBox();
  await page.waitForFunction(start => document.querySelector('.dashboard-manager').scrollTop > start + 180, initialScroll);
  assert.deepEqual(await copy.boundingBox(), floating);
  // Get the exact scroll offset before the drop code runs on the same event.
  await dialog.evaluate(el => window.addEventListener('pointerup', () => {
    el.scrollAtRelease = el.scrollTop;
  }, { capture: true, once: true }));
  await page.mouse.up();
  await copy.waitFor({ state: 'detached' });
  await dialog.getByRole('status').filter({ hasText: /^Moved Overview to position / }).waitFor();
  assert.equal(await dialog.evaluate(el => el.scrollTop), await dialog.evaluate(el => el.scrollAtRelease));
  const order = await orderedRows(list);
  assert.ok(order.indexOf('overview') >= 10, 'Scrolling moves the insertion slot past the initially visible rows');
  assert.deepEqual((await storedWorkspace(page)).dashboardNavigation.order, order);
});

test('touch reorders by the grip at 320 px and swipes elsewhere scroll without picking up', async t => {
  const workspace = pickerWorkspace(14);
  const moved = 'board-photo-14';
  workspace.dashboardNavigation.order = [moved, ...workspace.dashboardNavigation.order.filter(id => id !== moved)];
  const { page, context } = await session(t, { width: 320, touch: true, workspace });
  const dialog = await manager(page);
  const longRow = row(dialog, longDashboardName);
  const overview = row(dialog, 'Overview');
  const handle = button(longRow, `Drag ${longDashboardName} to reorder`);
  await handle.scrollIntoViewIfNeeded();
  const start = center(await handle.boundingBox());
  const [longBox, overviewBox] = await Promise.all([longRow.boundingBox(), overview.boundingBox()]);
  assert.ok(longBox.height > overviewBox.height, 'The test row wraps at the narrow viewport');
  const y = center(overviewBox).y + 12;
  const copy = dragCopy(dialog);
  const client = await context.newCDPSession(page);
  const touch = (type, point) => client.send('Input.dispatchTouchEvent', {
    type, touchPoints: point ? [point] : [],
  });
  await touch('touchStart', start);
  await touch('touchMove', { x: start.x, y });
  await copy.waitFor();
  await waitForRowTop(overview, longBox.y);
  await touch('touchMove', start);
  await touch('touchEnd');
  await copy.waitFor({ state: 'detached' });
  assert.equal((await storedWorkspace(page)).dashboardNavigation.order[0], moved);

  await touch('touchStart', start);
  await touch('touchMove', { x: start.x, y: y - 18 });
  await copy.waitFor();
  await touch('touchMove', { x: start.x + 20, y });
  await waitForRowTop(overview, longBox.y);
  await touch('touchEnd');
  await copy.waitFor({ state: 'detached' });
  await dialog.getByRole('status').filter({ hasText: `Moved ${longDashboardName} to position 2 of` }).waitFor();
  assert.deepEqual((await storedWorkspace(page)).dashboardNavigation.order.slice(0, 2), ['overview', moved]);

  const route = fragment(page);
  const scrollTop = await dialog.evaluate(el => el.scrollTop);
  const target = row(dialog, 'Travel & Map').locator('.dashboard-manager-page');
  const surface = center(await target.boundingBox());
  assert.ok(await target.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), surface));
  await touch('touchStart', surface);
  for (const delta of [30, 60, 90, 120]) {
    await touch('touchMove', { x: surface.x, y: surface.y - delta });
    assert.equal(await copy.count(), 0);
  }
  await touch('touchEnd');
  await page.waitForFunction(scrollTop => document.querySelector('.dashboard-manager').scrollTop > scrollTop, scrollTop);
  assert.equal(fragment(page), route);
  assert.deepEqual((await storedWorkspace(page)).dashboardNavigation.order.slice(0, 2), ['overview', moved]);
});

test('starter dashboards render, survive reload, export chart lists, and duplicate chart configurations', async t => {
  const { page } = await session(t, { path: '#/overview?sample=1' });
  const existing = [
    ['Year in Review', ['Shooting Days by Capture Month', 'Photo Locations', 'Camera Brands Share', 'Rating × Pick Table']],
    ['Editing Habits', ['Develop Tools by Edit Year', 'Develop Actions by Weekday and Hour', 'Recorded Exports by Export Month',
      'Export Year × Capture Year', 'Saved Develop Settings by Tool']],
    ['Gear Analysis', ['Camera Use over Time', 'Lenses / Year', 'Focal Length and Picks', 'Pick Rate by Lens', 'Aperture Distribution']],
    ['Travel Photography', ['Photo Locations', 'Top Trips by Pick Rate', 'GPS Coverage / Year', 'Countries by Year']],
  ];
  const additional = [
    ['Keeper Review', ['Ratings and Pick Flags', 'Develop Intensity by Flag', 'Recorded Export Rate by Flag']],
    ['Shooting Rhythm', ['Captures and Picks by Time', 'Shooting Days by Month', 'Share Rated 3★+ by Month']],
    ['Low-Light Workflow', ['ISO × Shutter Speed', 'Enhance Types by ISO', 'Median ISO by Hour and Year']],
    ['Framing & Cropping', ['Orientation Mix by Capture Year', 'Orientation by Lens',
      'Crop Share by Focal Length', 'Crop Aggressiveness by Lens']],
    ['Archive Footprint', ['Catalog Growth by Capture Month', 'Median File Size by Extension', 'Total Megapixels by Camera']],
  ];
  const waitForTable = title => page.getByRole('table', { name: title, exact: true }).locator('tbody tr').first().waitFor();
  const waitForPlot = async title => {
    const card = chartCard(page, title);
    if (!await card.locator('.gps-map-stage').count()) return waitForChartPng(card);
    const action = await getChartAction(card, `Save ${title} screenshot as PNG`);
    await action.and(page.locator(':enabled')).waitFor();
    if (await action.getAttribute('role') === 'menuitem') await action.press('Escape');
  };
  const waitForCard = async title => {
    const heading = page.getByRole('heading', { name: title, exact: true });
    await heading.waitFor();
    if (title === 'Crop Aggressiveness by Lens') {
      const card = page.locator('section.card').filter({ has: heading });
      const views = await chartViewLabels(card);
      assert.deepEqual([...views].sort(), ['Plot', 'Table']);
      await selectedChartView(card, views[0]).waitFor();
      const firstIsTable = views[0] === 'Table';
      await (firstIsTable ? waitForTable : waitForPlot)(title);
      await chooseChartView(card, views[1]);
      await (firstIsTable ? waitForPlot : waitForTable)(title);
    } else if (title === 'Ratings and Pick Flags') {
      await waitForTable(title);
    } else {
      await waitForPlot(title);
    }
  };
  const routes = [];
  for (const [name, titles] of existing) {
    routes.push(await create(page, null, name));
    for (const title of titles) await page.getByRole('heading', { name: title, exact: true }).waitFor();
    await waitForCard(titles[0]);
  }
  for (const [name, titles] of additional) {
    routes.push(await create(page, null, name));
    await Promise.all(titles.map(waitForCard));
  }
  await page.reload();
  assert.equal(boardRoute(page), routes.at(-1));
  await Promise.all(additional.at(-1)[1].map(waitForCard));
  await button(page, 'More actions').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Export Workspace' }).click(),
  ]);
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  const ids = exported.dashboards.flatMap(board => board.charts.map(chart => chart.id));
  assert.equal(new Set(ids).size, ids.length);
  for (const [index, [name, titles]] of [...existing, ...additional].entries()) {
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

test('delete confirmation fits alongside the prompt and wraps within narrow screens', async t => {
  for (const colorScheme of ['light', 'dark']) {
    const { page } = await session(t, { colorScheme, workspace: pickerWorkspace(1) });
    const dialog = await manager(page);
    for (const name of ['Custom Board', longDashboardName]) {
      const dashboard = row(dialog, name);
      const remove = button(dashboard, `Delete ${name}`);
      const confirmation = dashboard.locator('.dashboard-manager-confirm');
      const prompt = confirmation.getByText(`Delete “${name}” and its charts?`, { exact: true });
      const cancel = button(confirmation, 'Cancel');
      const confirm = button(confirmation, 'Delete');

      await remove.click();
      assert.equal(await remove.locator('svg.lucide-trash-2').evaluate(icon => getComputedStyle(icon).stroke),
        await confirm.evaluate(element => getComputedStyle(element).color));

      for (const width of [1280, 400, 390, 320]) {
        await page.setViewportSize({ width, height: 790 });
        const [area, text, left, right] = await Promise.all(
          [confirmation, prompt, cancel, confirm].map(element => element.boundingBox()));
        assert.ok(area.x >= 0 && area.x + area.width <= width);
        assert.ok(left.x + left.width <= right.x && left.y === right.y);
        assert.ok(right.x + right.width <= area.x + area.width);
        assert.equal(await confirm.innerText(), 'Delete');
        if (width >= 390) {
          assert.ok(text.x + text.width <= left.x && text.y < left.y + left.height && left.y < text.y + text.height);
        } else {
          assert.ok(text.y + text.height <= left.y);
        }
      }

      await cancel.click();
      await confirmation.waitFor({ state: 'hidden' });
      assert.ok((await storedWorkspace(page)).dashboards.some(board => board.name === name));
      await remove.click();
      await confirm.click();
      await dashboard.waitFor({ state: 'hidden' });
      assert.ok(!(await storedWorkspace(page)).dashboards.some(board => board.name === name));
    }
  }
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
  await button(dialog, 'Delete').click();
  await dialog.getByRole('alert').filter({ hasText: 'changed in another tab' }).waitFor();
  assert.equal(boardRoute(page), route);
  assert.equal((await storedWorkspace(page)).dashboards.find(board => board.name === 'Concurrent board').charts.length, 1);
});

test('queued dashboard deletion stays visible and reports a storage failure', async t => {
  const { page } = await session(t);
  await create(page, 'Queued board');
  const dialog = await manager(page);
  const remove = button(dialog, 'Delete Queued board');
  const confirm = button(dialog, 'Delete');
  const cancel = button(dialog, 'Cancel');
  await remove.click();
  await cancel.click();
  assert.ok((await storedWorkspace(page)).dashboards.some(board => board.name === 'Queued board'));

  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lrstat.workspace.v1') {
        Storage.prototype.setItem = setItem;
        throw new DOMException('Test storage failure', 'QuotaExceededError');
      }
      return setItem.call(this, key, value);
    };
  });
  await remove.click();
  await holdWorkspaceLock(page, async () => {
    await confirm.click();
    await dialog.getByRole('status').filter({ hasText: 'Deleting “Queued board”' }).waitFor();
    assert.equal(await cancel.isDisabled(), true);
    assert.equal(await button(dialog, 'Close dialog').isDisabled(), true);
    assert.equal(await button(dialog, 'Edit Queued board').isDisabled(), true);
    await page.keyboard.press('Escape');
    assert.equal(await dialog.isVisible(), true);
    await page.mouse.click(1, 1);
    assert.equal(await dialog.isVisible(), true);
    assert.ok((await storedWorkspace(page)).dashboards.some(board => board.name === 'Queued board'));
  });
  await dialog.getByRole('alert').filter({ hasText: 'Could not save the workspace' }).waitFor();
  assert.ok((await storedWorkspace(page)).dashboards.some(board => board.name === 'Queued board'));
  await remove.click();
  await confirm.click();
  await dialog.getByRole('status').filter({ hasText: 'Deleted Queued board' }).waitFor();
  assert.ok(!(await storedWorkspace(page)).dashboards.some(board => board.name === 'Queued board'));
});

test('workspace replacement previews, refuses a stale base, and keeps a restorable backup', async t => {
  const { page, context } = await session(t);
  const key = 'lrstat.workspace.v1';
  const raw = (tab, storageKey = key) => tab.evaluate(key => localStorage.getItem(key), storageKey);
  const input = page.locator('input[accept*=".lrstat-workspace"]');
  const preview = page.getByRole('dialog', { name: 'Replace workspace?' });
  const complete = page.getByRole('dialog', { name: 'Workspace replaced' });
  const replace = button(preview, 'Replace workspace');
  await create(page, 'Family');
  await link(page, 'Chart Explorer').click();
  await page.getByLabel('Card title').fill('Family photos');
  await button(page, 'Save').click();
  await page.getByText('Saved "Family photos" to Family', { exact: true }).waitFor();
  const original = await raw(page);
  const before = JSON.parse(original);
  const incoming = {
    ...before, dashboards: [{ id: 'board-wildlife', name: 'Wildlife', icon: 'camera', charts: [] }],
    savedSelections: [{ id: 'year', name: 'Travel year', filterKey: 'y=2023' }],
    theme: 'dark',
    lensProfiles: [{
      snapshotId: 'a'.repeat(64), name: 'Other catalog',
      decisions: [{ id: 'prime', cameraRaw: 'A', lensRaw: '35mm', model: 'Prime', enabled: true }],
    }],
  };
  incoming.dashboardNavigation.order = [...before.dashboardNavigation.order.slice(0, -1), 'board-wildlife'];
  incoming.dashboardNavigation.home = 'board-wildlife';
  incoming.dashboardNavigation.hidden = ['overview'];
  const file = { name: 'Wildlife.lrstat-workspace', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(incoming)) };

  await input.setInputFiles(file);
  await preview.getByText('Family · 1 card', { exact: true }).waitFor();
  await preview.getByText('Wildlife · 0 cards', { exact: true }).waitFor();
  await preview.getByText('1 saved filter · Travel year', { exact: true }).waitFor();
  await preview.getByText('1 lens profile · 0 lens specification overrides', { exact: true }).waitFor();
  await preview.getByText('Home · Wildlife', { exact: true }).waitFor();
  await preview.getByText('Navigation order · Gear, Travel, Culling, Develop, Wildlife · Hidden: Overview', { exact: true }).waitFor();
  await preview.getByText('Theme · Dark', { exact: true }).waitFor();
  const manual = page.waitForEvent('download');
  await button(preview, 'Back up current workspace').click();
  assert.equal(await readFile(await (await manual).path(), 'utf8'), original);
  await button(preview, 'Cancel').click();
  assert.equal(await raw(page), original);
  assert.equal(await raw(page, key + '.before-replace'), null);

  const other = await context.newPage();
  await other.goto(origin);
  await input.setInputFiles(file);
  await preview.getByText('Family · 1 card', { exact: true }).waitFor();
  await holdWorkspaceLock(page, async () => {
    await replace.click();
    await preview.getByText('Replacing the workspace…', { exact: true }).waitFor();
    assert.equal(await button(preview, 'Cancel').isDisabled(), true);
    // A writer that does not use our lock can change the saved bytes while the
    // replacement waits. Keep even changes outside the normalized preview.
    await other.evaluate(key => {
      const workspace = JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify({ ...workspace, futureField: 'keep this byte-for-byte' }));
    }, key);
  });
  await preview.getByRole('alert').filter({ hasText: 'changed after this preview' }).waitFor();
  const latest = await raw(page);
  assert.notEqual(latest, original);
  assert.equal(await raw(page, key + '.before-replace'), null);
  await button(preview, 'Refresh preview').click();
  await preview.getByText('Family · 1 card', { exact: true }).waitFor();

  await page.evaluate(backupKey => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === backupKey) {
        Storage.prototype.setItem = setItem;
        throw new DOMException('Test storage failure', 'QuotaExceededError');
      }
      return setItem.call(this, key, value);
    };
  }, key + '.before-replace');
  await replace.click();
  await preview.getByRole('alert').filter({ hasText: 'Could not keep a workspace backup' }).waitFor();
  assert.equal(await raw(page), latest);
  assert.equal(await raw(page, key + '.before-replace'), null);
  await replace.click();
  await complete.getByRole('status').filter({ hasText: 'Loaded “Wildlife.lrstat-workspace”' }).waitFor();
  assert.deepEqual((await storedWorkspace(page)).dashboards.map(board => board.name), ['Wildlife']);
  assert.equal(await raw(page, key + '.before-replace'), latest);
  await button(complete, 'Done').click();

  await page.reload();
  await button(page, 'More actions').click();
  const recovered = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download previous workspace', exact: true }).click();
  const backup = await recovered;
  assert.equal(await readFile(await backup.path(), 'utf8'), latest);
  await input.setInputFiles({
    name: backup.suggestedFilename(), mimeType: 'application/json', buffer: await readFile(await backup.path()),
  });
  await confirmWorkspaceReplacement(page);
  assert.deepEqual((await storedWorkspace(page)).dashboards.map(board => board.name), ['Family']);
  assert.equal((await storedWorkspace(page)).dashboards[0].charts[0].title, 'Family photos');

  const legacy = { ...before.dashboards[0].charts[0], id: 'test-legacy-chart', title: 'Legacy chart' };
  await input.setInputFiles({
    name: 'Legacy.lrstat-workspace', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 4, savedCharts: [legacy] })),
  });
  await preview.getByText('Saved charts from workspace version 4 will be loaded as a dashboard.', { exact: true }).waitFor();
  await confirmWorkspaceReplacement(page);
  assert.deepEqual((await storedWorkspace(page)).dashboards.map(board => board.name), ['Family', 'Custom Board']);
  assert.equal((await storedWorkspace(page)).dashboards[1].charts[0].title, 'Legacy chart');
});

test('workspace preview blocks lossy replacement and can download the exact damaged workspace', async t => {
  const workspace = pickerWorkspace(0);
  workspace.dashboards[0].charts = [{ id: 'damaged', config: { chartType: 'invalid-chart' } }];
  const { page } = await session(t, { workspace });
  await link(page, 'Chart Explorer').waitFor();
  const input = page.locator('input[accept*=".lrstat-workspace"]');
  await input.setInputFiles({
    name: 'Boards.lrstat-workspace', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 5, dashboards: [] })),
  });
  const preview = page.getByRole('dialog', { name: 'Replace workspace?' });
  await preview.getByRole('alert').filter({ hasText: 'contains unreadable dashboards or cards' }).waitFor();
  assert.equal(await button(preview, 'Replace workspace').count(), 0);
  await button(preview, 'Refresh preview').waitFor();
  const download = page.waitForEvent('download');
  await button(preview, 'Back up current workspace').click();
  assert.equal(await readFile(await (await download).path(), 'utf8'), JSON.stringify(workspace));
  assert.deepEqual(await storedWorkspace(page), workspace);
});

test('a restored dashboard can reopen a link after falling back to Home', async t => {
  const { page } = await session(t, { path: '#/board-wildlife?sample=1&y=2023' });
  const missing = page.getByText(/This dashboard is no longer available in this workspace/);
  const open = button(page, 'Open restored dashboard');
  await missing.waitFor();
  assert.equal(boardRoute(page), '#/overview');
  const input = page.locator('input[accept*=".lrstat-workspace"]');
  const restore = async id => {
    await button(page, 'Exit Sample').and(page.locator(':enabled')).waitFor();
    await input.setInputFiles({
      name: 'Saved dashboard.lrstat-workspace', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 5, dashboards: [{ id, name: 'Restored dashboard', icon: 'camera', charts: [] }],
      })),
    });
    const preview = page.getByRole('dialog', { name: 'Replace workspace?' });
    await button(preview, 'Replace workspace').click();
    const error = preview.getByRole('alert');
    const done = button(page.getByRole('dialog', { name: 'Workspace replaced' }), 'Done');
    await error.or(done).waitFor();
    if (await error.isVisible()) throw new Error(await error.innerText());
    await done.click();
  };
  await restore('board-unrelated');
  await missing.waitFor();
  assert.equal(await open.count(), 0);
  await page.reload();
  await missing.waitFor();
  await restore('board-wildlife');
  await open.click();
  await page.getByRole('heading', { name: 'Restored dashboard', exact: true }).waitFor();
  assert.equal(boardRoute(page), '#/board-wildlife');
  assert.match(fragment(page), /y=2023/);
  assert.equal(await open.count(), 0);
});

test('dashboard names distinguish existing custom collisions and repeated icons', async t => {
  const workspace = pickerWorkspace(3);
  workspace.dashboards = [
    { id: 'board-overview', name: 'Overview', icon: 'chart-no-axes-combined', charts: [] },
    { id: 'board-wildlife', name: 'Wildlife', icon: 'chart-no-axes-combined', charts: [] },
    { id: 'board-family', name: 'Family', icon: 'chart-no-axes-combined', charts: [] },
  ];
  workspace.dashboardNavigation.order = workspace.dashboardNavigation.order.slice(0, 5)
    .concat(workspace.dashboards.map(board => board.id));
  workspace.dashboardNavigation.hidden = [];
  const { page } = await session(t, { width: 1440, touch: true, workspace });
  const nav = page.getByRole('navigation', { name: 'Primary views' });
  await link(nav, 'Overview').waitFor();
  const custom = link(nav, 'Overview (custom)');
  await custom.waitFor();
  assert.notEqual(await custom.getAttribute('href'), await link(nav, 'Overview').getAttribute('href'));
  for (const name of ['Wildlife', 'Family']) {
    const label = link(nav, name).locator('.nav-tab-label');
    await label.waitFor();
    assert.ok((await label.boundingBox()).width > 0, name);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await button(nav, 'More dashboards').tap();
  const list = nav.locator('.dashboard-overflow-panel');
  await link(list, 'Overview (custom)').waitFor();
  await link(list, 'Family').tap();
  await page.getByRole('heading', { name: 'Family', exact: true }).waitFor();

  const dialog = await manager(page);
  await button(dialog, 'New dashboard').click();
  await dialog.getByLabel('Dashboard name').fill('Travel & Map');
  await dialog.getByRole('alert').filter({ hasText: 'A built-in dashboard uses this name.' }).waitFor();
  assert.equal(await button(dialog, 'Create dashboard').isDisabled(), true);
  await dialog.getByLabel('Dashboard name').fill('  wildlife ');
  await dialog.getByRole('alert').filter({ hasText: 'A dashboard with this name already exists.' }).waitFor();
  assert.equal(await button(dialog, 'Create dashboard').isDisabled(), true);
  await dialog.getByLabel('Dashboard name').fill('Chart Explorer');
  await dialog.getByRole('alert').filter({ hasText: 'An app view uses this name.' }).waitFor();
  assert.equal(await button(dialog, 'Create dashboard').isDisabled(), true);
});

test('visible dashboard icons stay distinct when other dashboards overflow', async t => {
  const workspace = pickerWorkspace(14);
  const { order } = workspace.dashboardNavigation;
  workspace.dashboardNavigation.order = ['overview', 'gear', 'board-photo-1',
    ...order.filter(id => !['overview', 'gear', 'board-photo-1'].includes(id))];
  const { page } = await session(t, { width: 390, touch: true, workspace });
  const nav = page.getByRole('navigation', { name: 'Primary views' });
  await button(nav, 'More dashboards').waitFor();
  const overview = link(nav, 'Overview').locator('.nav-tab-label-text');
  const custom = link(nav, 'Photo dashboard 1').locator('.nav-tab-label');
  assert.ok(await custom.evaluate(label => label.clientWidth > 40));
  assert.ok(await overview.evaluate(label => label.scrollWidth <= label.clientWidth + 1));
});

test('hiding Home names the new destination in the Dashboard Manager status', async t => {
  const { page } = await session(t, { workspace: pickerWorkspace(14) });
  const dialog = await manager(page);
  await button(dialog, 'Hide Overview').click();
  await dialog.getByRole('status').filter({ hasText: 'Hidden Overview. Gear & Optics is Home.' }).waitFor();
  assert.equal((await storedWorkspace(page)).dashboardNavigation.home, 'gear');
  const close = button(dialog, 'Close dialog');
  await dialog.evaluate(el => { el.scrollTop = el.scrollHeight; });
  assert.ok(await close.evaluate(el => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
  }));
});
