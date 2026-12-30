import { chartMinimum, chartViews, chooseChartView, clickChartAction, setChartMinimum, waitForChartPng } from './browser/chart-toolbar.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { holdWorkspaceLock } from './workspace-lock.mjs';
import { selectPreset } from './explorer-preset.mjs';
import { openDashboard } from './browser/dashboard-navigation.mjs';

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

async function assertThresholdSize(floor, chartSwitch) {
  await floor.waitFor();
  const dimensions = await floor.evaluate(button => {
    const label = button.querySelector('.chart-picker-label > [aria-hidden=false]');
    const arrow = button.querySelector('svg');
    const field = button.getBoundingClientRect();
    const text = label.getBoundingClientRect();
    const artwork = arrow.getBoundingClientRect();
    const center = rect => rect.top + rect.height / 2;
    return {
      height: field.height,
      centered: [text, artwork].every(rect => Math.abs(center(rect) - center(field)) < 1),
      textFits: label.scrollWidth <= label.clientWidth + 1 && text.right <= artwork.left,
    };
  });
  const views = await chartSwitch.boundingBox();
  assert.ok(views && Math.abs(dimensions.height - views.height) <= 8, 'Minimum and view controls have comparable heights');
  assert.ok(dimensions.centered, 'The label and chevron are vertically centered');
  assert.ok(dimensions.textFits, 'The minimum label fits before the chevron');
}

const readMinimum = async scope => {
  const floor = chartMinimum(scope);
  await floor.waitFor();
  return (await floor.getAttribute('aria-label')).split(', ').at(-1);
};
const titledCard = (page, title) => page.locator('section.card').filter({ has: heading(page, title) });

for (const width of [1320, 320]) {
  test(`Culling keeps lens counts inline and long tooltips reachable at ${width}px`, async t => {
    const page = await start(t, 'culling?sample=1', { viewport: { width, height: 844 }, locale: 'en-US' });
    const lens = 'Fujinon 23mm f/2';
    const card = titledCard(page, 'Pick Rate by Lens');
    const plot = card.locator('.chart-host');
    await plot.locator('canvas').first().waitFor();
    await waitForChartPng(card);
    await plot.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const tip = plot.locator('.chart-axis-tooltip');
    const [x, y] = await plot.evaluate(async (host, label) => {
      const { echarts } = await import('/src/lib/echartsCore.ts');
      return echarts.getInstanceByDom(host).convertToPixel({ seriesIndex: 0 }, [20, label]);
    }, lens);
    const inspect = async () => {
      const box = await plot.boundingBox();
      const point = [Math.round(box.x + x), Math.round(box.y + y)];
      await page.mouse.move(...point);
      await tip.getByText(lens, { exact: true }).waitFor();
      return point;
    };

    await inspect();
    await tip.getByText('24.74% (144 of 582 photos)', { exact: true }).waitFor();
    assert.equal(await tip.getByText(/^20\d\d$/).count(), 8);
    assert.ok(await tip.evaluate(el => el.getBoundingClientRect().right <= innerWidth &&
      [el, ...el.querySelectorAll('[data-tooltip-series]')].every(item =>
        item.scrollHeight <= item.clientHeight + 1 && item.scrollWidth <= item.clientWidth + 1)));
    const note = tip.getByText('10 of 582 picked', { exact: true });
    assert.ok(await note.evaluate(el => {
      const value = el.parentElement;
      return value.innerText === '10 of 582 picked 1.72%' && Number(getComputedStyle(el).opacity) < 1 &&
        value.offsetHeight <= parseFloat(getComputedStyle(value).lineHeight) + 1;
    }));

    // Scroll part of the same chart behind the pinned bar so the years
    // now need to scroll while the heading and total stay in view.
    await page.mouse.move(1, 1);
    await tip.waitFor({ state: 'hidden' });
    await plot.evaluate(el => scrollBy({ top: el.getBoundingClientRect().top + 60, behavior: 'instant' }));
    const [startX, startY] = await inspect();
    const list = tip.getByRole('region', { name: 'Series values' });
    const box = await list.boundingBox();
    const pageTop = await page.evaluate(() => scrollY);
    // Approach a pixel at a time. A jump can land even in a moving tooltip.
    const dx = box.x + box.width / 2 - startX;
    const dy = box.y + box.height / 2 - startY;
    const distance = Math.max(Math.abs(dx), Math.abs(dy));
    await page.mouse.move(startX + 8 * dx / distance, startY + 8 * dy / distance, { steps: 8 });
    assert.ok(await tip.evaluate(el => el.matches(':hover')));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 16 });
    assert.ok(await list.evaluate(el => el.matches(':hover') && el.scrollTop > 0));
    await page.mouse.wheel(0, -500);
    await page.waitForFunction(el => el.scrollTop === 0, await list.elementHandle());
    assert.equal(await page.evaluate(() => scrollY), pageTop);
    assert.ok(await tip.getByText(lens, { exact: true }).isVisible());
  });
}

test('Culling rate floors carry into Explorer, exports, and saved cards', async t => {
  const page = await start(t, 'culling?sample=1', {
    emptyBoard: true, viewport: { width: 390, height: 844 }, locale: 'en-US',
  });
  const camera = titledCard(page, 'Pick Rate by Camera Model');
  const lens = titledCard(page, 'Pick Rate by Lens');
  const cameraFloor = () => readMinimum(camera);
  const lensFloor = () => readMinimum(lens);
  assert.equal(await cameraFloor(), '50+');
  assert.equal(await lensFloor(), '50+');
  await setChartMinimum(camera, 'None');
  await page.waitForURL('**/#/culling?sample=1&v.cam.min=1');
  await page.reload();
  assert.equal(await cameraFloor(), 'None');
  await setChartMinimum(camera, '100+');
  await page.waitForURL('**/#/culling?sample=1&v.cam.min=100');
  await page.reload();
  assert.equal(await cameraFloor(), '100+');
  assert.equal(await lensFloor(), '50+');

  await clickChartAction(camera, 'Open Pick Rate by Camera Model in Chart Explorer');
  const chartLink = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.equal(chartLink.get('e.type'), 'stacked_hbar');
  assert.equal(chartLink.get('e.by'), 'year');
  assert.equal(chartLink.get('e.top'), '20');
  assert.equal(chartLink.get('e.xtop'), '15');
  const floor = page.getByLabel('Threshold', { exact: true });
  assert.equal(await floor.inputValue(), '100');
  await clickChartAction(page.locator('.explorer-preview'), 'Show underlying data table');
  const table = page.getByRole('region', { name: 'Underlying data' }).getByRole('table');
  await table.getByRole('row').nth(1).waitFor();
  const csvButton = button(page.locator('section.card').filter({ has: table }), 'Download underlying data as CSV');
  const [download] = await Promise.all([page.waitForEvent('download'), csvButton.click()]);
  const csvRows = (await readFile(await download.path(), 'utf8')).trim().split('\n').slice(1);
  assert.equal(csvRows.length, await table.getByRole('row').count() - 1);
  // A year can have fewer than 100 entries, while every camera meets the
  // threshold across all of its years. Reconcile each stack from the export.
  const groups = new Map();
  for (const row of csvRows) {
    const [, model, rate, count, picked, total] =
      /^"((?:[^"]|"")*)","[^"]*",([\d.]+),(\d+),photos,(\d+),(\d+),within_camera$/.exec(row) ?? [];
    assert.ok(Number(total) >= 100);
    assert.ok(Math.abs(Number(rate) - 100 * Number(picked) / Number(total)) < 1e-9);
    const group = groups.get(model) ?? { count: 0, total };
    assert.equal(total, group.total);
    group.count += Number(count);
    groups.set(model, group);
  }
  assert.ok([...groups.values()].every(({ count, total }) => count === Number(total)));

  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await save.getByLabel('Card title').fill('Camera groups with 100 observations');
  await button(save, 'Save').click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1'))
    .dashboards[0].charts.some(({ config }) => config.minGroupSize === 100 &&
      config.chartType === 'stacked_hbar' && config.breakdownDim === 'year'));
  await openBoard(page, 'custom');
  await page.getByText(/At least 100 observations per group/).waitFor();
  await clickChartAction(titledCard(page, 'Camera groups with 100 observations'), 'Open Camera groups with 100 observations in Chart Explorer');
  assert.equal(await floor.inputValue(), '100');
  await floor.selectOption('1');
  await page.waitForURL(url => url.hash.startsWith('#/explorer?') && new URLSearchParams(url.hash.split('?')[1]).get('e.min') === '1');
  await page.reload();
  assert.equal(await floor.inputValue(), '1');

  await page.goto(origin + '/#/culling?sample=1&v.cam.min=1000000');
  await page.getByText('No matching groups with at least 1,000,000 observations', { exact: true }).waitFor();
});

test('Explorer can expose population controls on individual views and save changes from the card', async t => {
  const rateQuery = 'e.type=hbar&e.x=focal_length_35mm_bucket&e.by=none&e.m=pick_rate&e.top=all&e.min=1000000';
  const viewsQuery = 'e.view=1&e.label1=Rate&e.label2=Ratings&e.alt.type=table&e.alt.x=rating&e.alt.by=none';
  const page = await start(t, `explorer?sample=1&${rateQuery}&${viewsQuery}`, {
    emptyBoard: true, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-US',
  });
  const params = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  const preview = page.locator('.explorer-preview');
  const sidebar = page.getByRole('complementary', { name: 'Chart configuration' });
  const floor = scope => scope.getByRole('combobox', { name: 'Threshold', exact: true });
  const rated = scope => scope.getByRole('checkbox', { name: 'Exc. Unrated', exact: true });
  const switchTo = chooseChartView;

  assert.equal(await floor(sidebar).inputValue(), '1000000');
  assert.equal(await chartMinimum(preview).count(), 0);
  await sidebar.getByRole('checkbox', { name: 'Show Threshold on chart' }).check();
  await preview.getByText('No matching groups with at least 1,000,000 observations', { exact: true }).waitFor();
  assert.equal(params().get('e.showmin'), '1');
  assert.equal(await floor(sidebar).count(), 0);
  await assertThresholdSize(chartMinimum(preview), chartViews(preview));
  if (process.env.LRSTAT_THRESHOLD_SCREENSHOTS) {
    await preview.locator('.card-header').screenshot({ path: process.env.LRSTAT_THRESHOLD_SCREENSHOTS + '/phone-empty-threshold.png' });
  }
  await setChartMinimum(preview, 'None');
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('e.min') === '1');
  await page.reload();
  await preview.locator('.chart-host canvas').first().waitFor();
  assert.equal(await readMinimum(preview), 'None');
  await clickChartAction(preview, 'Show underlying data table');
  const rateRows = preview.locator('tbody tr');
  await rateRows.first().waitFor();
  const allGroups = await rateRows.count();
  await setChartMinimum(preview, '50+');
  await page.waitForFunction(previous => {
    const count = document.querySelectorAll('.explorer-preview tbody tr').length;
    return count > 0 && count < previous;
  }, allGroups);
  const rateHeader = preview.locator('.card-header').filter({ has: chartMinimum(page) });
  await rateHeader.getByText(/At least 50 observations per group/).waitFor();
  if (process.env.LRSTAT_THRESHOLD_SCREENSHOTS) {
    const rateCard = preview.locator('section.card').filter({ has: chartMinimum(page) });
    await rateCard.locator('.chart-host canvas').first().waitFor();
    await rateCard.screenshot({ path: process.env.LRSTAT_THRESHOLD_SCREENSHOTS + '/phone-threshold.png' });
  }

  await switchTo(preview, 'Ratings');
  await sidebar.getByText('Exc. Unrated', { exact: true }).waitFor();
  await rated(sidebar).check();
  await sidebar.getByRole('checkbox', { name: 'Show Exclude Unrated on chart' }).check();
  await rated(preview).and(page.locator(':checked')).waitFor();
  assert.equal(await rated(preview).getAttribute('title'), 'Exclude unrated entries from this chart');
  await preview.getByText('Exc. Unrated', { exact: true }).waitFor();
  await sidebar.getByText('Exc. Unrated', { exact: true }).waitFor();
  assert.equal(await rated(sidebar).count(), 0);
  await preview.locator('tbody tr').first().waitFor();
  assert.equal(await preview.getByText('Unrated', { exact: true }).count(), 0);
  await page.reload();
  await rated(preview).and(page.locator(':checked')).waitFor();
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await save.getByLabel('Card title').fill('Curation comparison');
  await button(save, 'Save').click();
  await save.getByRole('status').filter({ hasText: 'Curation comparison' }).waitFor();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/#/custom?sample=1&r=0');
  const card = page.locator('.custom-board-slot').filter({ has: heading(page, 'Curation comparison') });
  await card.getByText('No rated entries match the current filters', { exact: true }).waitFor();
  if (process.env.LRSTAT_THRESHOLD_SCREENSHOTS) {
    await card.screenshot({ path: process.env.LRSTAT_THRESHOLD_SCREENSHOTS + '/desktop-unrated.png' });
  }
  await rated(card).click();
  await rated(card).and(page.locator(':not(:checked)')).waitFor();
  await card.getByText('Unrated', { exact: true }).waitFor();
  if (process.env.LRSTAT_THRESHOLD_SCREENSHOTS) {
    await card.screenshot({ path: process.env.LRSTAT_THRESHOLD_SCREENSHOTS + '/desktop-unrated-recovered.png' });
  }
  assert.equal(params().get('r'), '0');
  await page.reload();
  await rated(card).and(page.locator(':not(:checked)')).waitFor();
  await card.getByText('Unrated', { exact: true }).waitFor();
  await switchTo(card, 'Rate');
  assert.equal(await readMinimum(card), '50+');
  await assertThresholdSize(chartMinimum(card), chartViews(card));
  await page.setViewportSize({ width: 390, height: 844 });
  await assertThresholdSize(chartMinimum(card), chartViews(card));
  await page.setViewportSize({ width: 1440, height: 900 });
  await setChartMinimum(card, '100+');
  await card.getByText(/At least 100 observations per group/).waitFor();
  await switchTo(card, 'Ratings');
  await rated(card).and(page.locator(':not(:checked)')).waitFor();
  await switchTo(card, 'Rate');
  assert.equal(await readMinimum(card), '100+');
  await clickChartAction(card, 'Open Curation comparison in Chart Explorer');
  assert.equal(await readMinimum(preview), '100+');
  await sidebar.getByRole('checkbox', { name: 'Show Threshold on chart' }).uncheck();
  assert.equal(await floor(sidebar).inputValue(), '100');
  await button(save, 'Update card').click();
  await save.getByRole('status').filter({ hasText: 'Updated' }).waitFor();
  await openBoard(page, 'custom');
  await card.getByText(/At least 100 observations per group/).waitFor();
  assert.equal(await chartMinimum(card).count(), 0);
});

test('changing a saved chart control rejects a concurrent edit to that chart', async t => {
  const page = await start(t, 'explorer?sample=1&e.type=hbar&e.showmin=1&e.x=camera&e.by=none&e.m=pick_rate', { emptyBoard: true });
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await save.getByLabel('Card title').fill('Pick rate threshold');
  await button(save, 'Save').click();
  await save.getByRole('status').filter({ hasText: 'Pick rate threshold' }).waitFor();
  await openBoard(page, 'custom');
  const otherTab = await page.context().newPage();
  await openBoard(otherTab, 'custom');
  const card = titledCard(page, 'Pick rate threshold');
  const floor = chartMinimum(card);
  await button(page, 'Edit layout').click();
  await floor.focus();
  await holdWorkspaceLock(page, async () => {
    await setChartMinimum(card, '100+');
    await floor.and(page.locator(':disabled')).waitFor();
    await button(page, 'Switch Pick rate threshold width').and(page.locator(':disabled')).waitFor();
    await otherTab.evaluate(() => {
      const key = 'lrstat.workspace.v1';
      const workspace = JSON.parse(localStorage.getItem(key));
      workspace.dashboards[0].charts[0].config.minGroupSize = 10;
      localStorage.setItem(key, JSON.stringify(workspace));
    });
  });
  await page.getByRole('alert').filter({ hasText: 'Couldn’t update this dashboard' }).waitFor();
  await floor.and(page.locator(':enabled:focus')).waitFor();
  assert.equal((await dashboard(page, 'custom')).charts[0].config.minGroupSize, 10);
  await page.reload();
  assert.equal(await readMinimum(card), '10+');
  const edit = button(page, 'Edit layout');
  await floor.focus();
  await holdWorkspaceLock(page, async () => {
    await setChartMinimum(card, '100+');
    await floor.and(page.locator(':disabled')).waitFor();
    await edit.focus();
  });
  await page.getByText(/At least 100 observations per group/).waitFor();
  assert.equal(await edit.and(page.locator(':focus')).count(), 1);
  assert.equal((await dashboard(page, 'custom')).charts[0].config.minGroupSize, 100);
});

test('Overview and Culling share Ratings Distribution without changing the global rating scope', async t => {
  const page = await start(t, 'overview?sample=1', { emptyBoard: true, locale: 'en-US' });
  const title = 'Ratings Distribution';
  const ratings = page.locator('section.card').filter({ has: heading(page, title) });
  const toggle = ratings.getByRole('checkbox', { name: 'Exc. Unrated', exact: true });
  const summary = page.getByRole('region', { name: 'Catalog Summary KPIs' });
  const overviewUrl = '**/#/overview?sample=1';
  const ratedUrl = '**/#/overview?sample=1&v.rated=1';
  const waitForToggle = (toggle, checked) => toggle.and(page.locator(checked ? ':checked' : ':not(:checked)')).waitFor();
  const barCounts = async excluded => {
    await waitForChartPng(ratings);
    // Resolve the import before polling. A promise is truthy even if it
    // resolves to false, so an async predicate can finish too early.
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    const host = await ratings.locator('.chart-host').elementHandle();
    let counts;
    try {
      counts = await page.waitForFunction(({ host, excluded, core: { echarts } }) => {
        const option = echarts.getInstanceByDom(host)?.getOption();
        const labels = option?.xAxis?.[0]?.data;
        const values = option?.series?.[0]?.data;
        if (!labels?.length || !values?.length || labels.includes('Unrated') === excluded) return false;
        return labels.map((label, index) => [label, values[index]?.value ?? values[index]]);
      }, { host, excluded, core });
      return await counts.jsonValue();
    } finally {
      await Promise.all([counts?.dispose(), host.dispose(), core.dispose()]);
    }
  };

  await summary.and(page.locator('[aria-busy="false"]')).waitFor();
  await waitForToggle(toggle, false);
  const kpis = await summary.innerText();
  const all = await barCounts(false);
  const stars = all.filter(([label]) => label !== 'Unrated');
  assert.ok(stars.length > 0 && all.length > stars.length);

  await toggle.click();
  await page.waitForURL(ratedUrl);
  await waitForToggle(toggle, true);
  assert.deepEqual(await barCounts(true), stars);
  assert.equal(await summary.innerText(), kpis);
  await page.goBack();
  await page.waitForURL(overviewUrl);
  await waitForToggle(toggle, false);
  assert.deepEqual(await barCounts(false), all);
  await page.goForward();
  await page.waitForURL(ratedUrl);
  await waitForToggle(toggle, true);
  await page.reload();
  await waitForToggle(toggle, true);
  assert.deepEqual(await barCounts(true), stars);

  await openDashboard(page, 'Culling & Tags');
  const cullingRatedUrl = '**/#/culling?sample=1&v.rated=1';
  await page.waitForURL(cullingRatedUrl);
  await waitForToggle(toggle, true);
  assert.deepEqual(await barCounts(true), stars);
  const curation = page.getByRole('region', { name: 'Curation KPIs' }).and(page.locator('[aria-busy="false"]'));
  const cullingKpis = await curation.innerText();
  await toggle.click();
  await waitForToggle(toggle, false);
  assert.deepEqual(await barCounts(false), all);
  assert.equal(await curation.innerText(), cullingKpis);
  await page.goBack();
  await page.waitForURL(cullingRatedUrl);
  await page.reload();
  await waitForToggle(toggle, true);
  assert.deepEqual(await barCounts(true), stars);

  await ratings.scrollIntoViewIfNeeded();
  const hitRatedBar = await ratings.locator('.chart-host').evaluate(async el => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    const chart = echarts.getInstanceByDom(el);
    const option = chart.getOption();
    const index = option.xAxis[0].data.length - 1;
    const datum = option.series[0].data[index];
    const [x, y] = chart.convertToPixel({ gridIndex: 0 }, [index, (datum.value ?? datum) / 2]);
    const bounds = el.getBoundingClientRect();
    return { x: x + bounds.left, y: y + bounds.top, label: option.xAxis[0].data[index] };
  });
  await page.mouse.click(hitRatedBar.x, hitRatedBar.y);
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('r') === hitRatedBar.label[0] + '-');
  await page.goBack();
  await page.waitForURL(cullingRatedUrl);
  assert.deepEqual(await barCounts(true), stars);

  await clickChartAction(ratings, 'Add Ratings Distribution to dashboard');
  const dialog = page.getByRole('dialog', { name: 'Add to dashboard' });
  await button(dialog, 'Add card').click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await dashboard(page, 'custom')).charts[0].config.excludeUnrated, true);
  await clickChartAction(ratings, 'Open Ratings Distribution in Chart Explorer');
  const explorerToggle = page.getByRole('checkbox', { name: 'Exc. Unrated', exact: true });
  await waitForToggle(explorerToggle, true);
  await clickChartAction(page.locator('.explorer-preview'), 'Show underlying data table');
  const table = page.getByRole('region', { name: 'Underlying data' }).getByRole('table');
  await table.getByRole('row').nth(stars.length).waitFor();
  assert.equal(await table.getByText('Unrated', { exact: true }).count(), 0);
  await explorerToggle.click();
  await waitForToggle(explorerToggle, false);
  await table.getByText('Unrated', { exact: true }).waitFor();

  await openBoard(page, 'custom');
  await ratings.getByText('Unrated excluded', { exact: false }).waitFor();
  assert.deepEqual(await barCounts(true), stars);
  await page.goto(origin + '/#/overview?sample=1&r=0&v.rated=1');
  await ratings.getByText('No rated entries match the current filters', { exact: true }).waitFor();
});

test('Ratings Distribution draws every rating label on narrow and third-width charts', async t => {
  const page = await start(t, 'culling?sample=1', {
    emptyBoard: true, viewport: { width: 320, height: 800 }, reducedMotion: 'reduce',
  });
  const title = 'Ratings Distribution';
  const card = page.locator('section.card').filter({ has: heading(page, title) });
  const ratings = ['Unrated', '1★', '2★', '3★', '4★', '5★'];
  const charts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
  async function checkLabels() {
    await waitForChartPng(card);
    const el = await card.locator('.chart-host').elementHandle();
    const ready = await page.waitForFunction(({ el, charts, ratings }) => {
      const chart = charts.getInstanceByDom(el);
      if (!chart || chart.getWidth() !== el.clientWidth || !chart.getZr().animation.isFinished()) return false;
      const labels = chart.getZr().storage.getDisplayList().filter(item => ratings.includes(item.style?.text)).map(item => {
        const bounds = item.getBoundingRect().clone();
        const transform = item.getComputedTransform();
        if (transform) bounds.applyTransform(transform);
        return { text: item.style.text, left: bounds.x, right: bounds.x + bounds.width };
      });
      return { labels: labels.sort((a, b) => a.left - b.left), width: chart.getWidth() };
    }, { el, charts, ratings });
    const { labels, width } = await ready.jsonValue();
    assert.deepEqual(labels.map(label => label.text), ratings);
    for (const [index, label] of labels.entries()) {
      const left = index > 0 ? labels[index - 1].right + 2 : 0;
      assert.ok(label.right <= width && label.left >= left, `${label.text} has room on the axis`);
    }
    await Promise.all([el.dispose(), ready.dispose()]);
  }

  await checkLabels();
  await page.setViewportSize({ width: 390, height: 844 });
  await checkLabels();

  await clickChartAction(card, `Open ${title} in Chart Explorer`);
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await button(save, 'Saved card width').click();
  await page.getByRole('option', { name: '1/3 Width', exact: true }).click();
  await save.getByLabel('Card title').fill(title);
  await button(save, 'Save').click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1'))
    .dashboards[0].charts.some(chart => chart.width === 'third'));

  await page.setViewportSize({ width: 1101, height: 850 });
  await openBoard(page, 'custom');
  await checkLabels();
  assert.equal(await card.locator('..').evaluate(el => el.style.getPropertyValue('--card-col-span')), '4');
  await charts.dispose();
});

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
  await clickChartAction(titledCard(page, 'Camera mix'), 'Open Camera mix in Chart Explorer');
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
  await chooseChartView(titledCard(page, 'Shots per Year by Camera Model'), 'Brands');
  const original = 'Shots per Year by Camera Brand';
  const chart = titledCard(page, original);
  await button(chart.getByRole('group', { name: 'Chart scale' }), '100%').click();
  const action = `Add ${original} to dashboard`;
  const caret = button(chart, 'Chart actions');
  const shortcut = chart.getByRole('menuitem', { name: action, exact: true });
  const add = page.getByRole('dialog', { name: 'Add to dashboard' });
  await caret.press('Enter');
  await shortcut.press('Enter');
  await add.waitFor();
  await page.keyboard.press('Escape');
  await add.waitFor({ state: 'hidden' });
  await caret.and(page.locator(':focus')).waitFor();
  // A WebKit mouse click can invoke a button without moving focus to it.
  await caret.click();
  await shortcut.evaluate(el => {
    document.activeElement.blur();
    el.click();
  });
  await add.waitFor();
  await page.keyboard.press('Escape');
  await add.waitFor({ state: 'hidden' });
  await caret.and(page.locator(':focus')).waitFor();
  await clickChartAction(chart, action);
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
    clickChartAction(titledCard(page, 'Built-in chart'), 'Save Built-in chart screenshot as PNG'),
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
  const transfer = page.getByRole('dialog', { name: 'Move or copy card' });
  await button(transfer, 'Cancel').click();
  await button(tools, 'Move or copy').and(page.locator(':focus')).waitFor();
  await button(tools, 'Move or copy').click();
  await button(transfer, 'Copy card').click();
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

  // A stale drop target can disappear while the chart write waits for the
  // workspace lock. A no-op must report the conflict instead of a move.
  await page.setViewportSize({ width: 1280, height: 850 });
  await secondTitle.scrollIntoViewIfNeeded();
  const beforeDrop = (await dashboard(page, 'custom')).charts;
  await holdWorkspaceLock(page, async () => {
    const from = await grip.boundingBox();
    const to = await secondTitle.boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await button(page, 'Switch First travel chart width').and(page.locator(':disabled')).waitFor();
    await page.evaluate(() => {
      const key = 'lrstat.workspace.v1';
      const workspace = JSON.parse(localStorage.getItem(key));
      workspace.dashboards[0].charts = workspace.dashboards[0].charts.filter(card => card.title !== 'Second travel chart');
      localStorage.setItem(key, JSON.stringify(workspace));
    });
  });
  await page.getByRole('alert').filter({ hasText: 'Couldn’t update this dashboard' }).waitFor();
  assert.equal(await page.getByText('Card moved', { exact: true }).count(), 0);
  assert.deepEqual((await dashboard(page, 'custom')).charts, [beforeDrop[0]]);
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
  await clickChartAction(titledCard(page, 'Shared source'), 'Open Shared source in Chart Explorer');
  assert.equal(await title.inputValue(), 'Shared source');
  await title.fill('Unsaved first draft');
  const draftHash = new URL(page.url()).hash;
  const publication = await page.evaluateHandle(boardId => {
    const state = { received: false };
    function observe(event) {
      if (event.key !== 'lrstat.workspace.v1' || !event.newValue) return;
      const board = JSON.parse(event.newValue).dashboards?.find(item => item.id === boardId);
      if (board?.charts[0]?.title !== 'Saved by another tab') return;
      state.received = true;
      window.removeEventListener('storage', observe);
    }
    window.addEventListener('storage', observe);
    return state;
  }, boardId);

  const other = await page.context().newPage();
  await openBoard(other, boardId);
  await clickChartAction(titledCard(other, 'Shared source'), 'Open Shared source in Chart Explorer');
  await other.getByLabel('Card title', { exact: true }).fill('Saved by another tab');
  await button(other, 'Update card').click();
  await other.getByText('Updated "Saved by another tab" on Shared dashboard', { exact: true }).waitFor();

  // The first tab keeps its edit receipt and draft after receiving the write.
  await page.waitForFunction(state => state.received, publication);
  await publication.dispose();
  assert.equal(await title.inputValue(), 'Unsaved first draft');
  assert.equal(await page.evaluate(() => history.state.explorerSource.card.title), 'Shared source');
  await button(save, 'Update card').click();
  await save.getByRole('alert').filter({ hasText: 'Couldn’t save the card' }).waitFor();
  assert.equal(await title.inputValue(), 'Unsaved first draft');
  assert.equal(new URL(page.url()).hash, draftHash);
  assert.equal((await dashboard(page, boardId)).charts[0].title, 'Saved by another tab');
});

test('a fullscreen chart can create a dashboard and save to an existing dashboard', async t => {
  const page = await start(t, 'overview?sample=1');
  const title = 'Shots per Year by Camera Model';
  const expand = button(page, `View ${title} full screen`);
  await expand.click();
  const full = page.getByRole('dialog', { name: title, exact: true });
  const shortcut = button(full, `Add ${title} to dashboard`);
  const add = page.getByRole('dialog', { name: 'Add to dashboard', exact: true });
  const titleInput = add.getByLabel('Card title', { exact: true });
  const create = button(add, 'Create dashboard…');
  const manager = dashboardManager(page);
  const boardName = manager.getByLabel('Dashboard name', { exact: true });
  const confirmation = page.getByText('Saved to Fullscreen board.', { exact: true });
  const dismissConfirmation = button(full, 'Dismiss notification');

  await shortcut.press('Enter');
  await page.locator('dialog:modal').waitFor();
  assert.equal(await page.locator('dialog:modal').evaluate(dialog => dialog.inert), false);
  await button(add, 'Close dialog').and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Tab');
  await titleInput.and(page.locator(':focus')).waitFor();
  await titleInput.fill('First fullscreen card');
  await page.keyboard.press('Tab');
  await create.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Enter');
  await boardName.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Escape');
  await manager.waitFor({ state: 'hidden' });
  await create.and(page.locator(':focus')).waitFor();

  await create.click();
  await boardName.and(page.locator(':focus')).waitFor();
  await boardName.fill('Fullscreen board');
  await boardName.press('Enter');
  await manager.waitFor({ state: 'hidden' });
  await add.waitFor({ state: 'hidden' });
  await shortcut.and(page.locator(':focus')).waitFor();
  const [board] = await savedDashboards(page);
  assert.equal(board.name, 'Fullscreen board');
  assert.deepEqual(board.charts.map(chart => chart.title), ['First fullscreen card']);
  await confirmation.waitFor();
  await dismissConfirmation.click();
  await confirmation.waitFor({ state: 'detached' });
  assert.ok(await full.isVisible());

  await shortcut.click();
  const destination = add.getByLabel('Dashboard', { exact: true });
  assert.equal(await destination.inputValue(), board.id);
  await page.keyboard.press('Escape');
  await add.waitFor({ state: 'hidden' });
  await shortcut.and(page.locator(':focus')).waitFor();

  await shortcut.click();
  await titleInput.click();
  await titleInput.fill('Second fullscreen card');
  await button(add, 'Add card').click();
  await add.waitFor({ state: 'hidden' });
  await shortcut.and(page.locator(':focus')).waitFor();
  await dismissConfirmation.waitFor();
  await page.keyboard.press('Escape');
  await expand.and(page.locator(':focus')).waitFor();
  await confirmation.waitFor({ state: 'detached', timeout: 2000 });

  await expand.click();
  await shortcut.click();
  await titleInput.fill('Third fullscreen card');
  await button(add, 'Add card').click();
  await add.waitFor({ state: 'hidden' });
  await full.getByRole('link', { name: board.name, exact: true }).click();
  await full.waitFor({ state: 'hidden' });
  await heading(page, 'First fullscreen card').waitFor();
  await heading(page, 'Second fullscreen card').waitFor();
  assert.deepEqual((await dashboard(page, board.id)).charts.map(chart => chart.title),
    ['First fullscreen card', 'Second fullscreen card', 'Third fullscreen card']);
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

test('a delayed in-place update advances the same card session without clearing its draft', async t => {
  const page = await start(t, 'explorer?sample=1&e.type=bar');
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  const type = button(page, 'Chart Type');
  const changeType = async label => {
    await type.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  };
  await save.getByLabel('Card title').fill('My chart');
  await button(save, 'Save').click();
  await dashboardManager(page).getByLabel('Dashboard name').fill('My board');
  await createAndSave(page).click();
  await save.getByText('Saved "My chart" to My board', { exact: true }).waitFor();
  const boardId = await save.getByLabel('Dashboard', { exact: true }).inputValue();
  await button(save, 'Open dashboard').click();
  await heading(page, 'My board').waitFor();
  await clickChartAction(titledCard(page, 'My chart'), 'Open My chart in Chart Explorer');
  await changeType('Line');
  await holdWorkspaceLock(page, async () => {
    await button(save, 'Update card').click();
    await button(save, 'Update card').and(page.locator(':disabled')).waitFor();
    await changeType('Area');
  });
  await save.getByText('Updated "My chart" on My board', { exact: true }).waitFor();
  assert.equal(await type.innerText(), 'Area');
  assert.equal((await dashboard(page, boardId)).charts[0].config.chartType, 'line');
  await button(save, 'Update card').click();
  await save.getByText('Updated "My chart" on My board', { exact: true }).waitFor();
  assert.equal((await dashboard(page, boardId)).charts[0].config.chartType, 'area');

  await page.goBack();
  assert.equal(await type.innerText(), 'Line');
  await selectPreset(page, 'Photo Locations');
  const draft = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  await button(draft, 'Keep editing').click();
  assert.equal(await type.innerText(), 'Line');
  await button(save, 'Update card').click();
  await save.getByText('Updated "My chart" on My board', { exact: true }).waitFor();
  assert.equal((await dashboard(page, boardId)).charts[0].config.chartType, 'line');

  await selectPreset(page, 'Photo Locations');
  const choice = page.getByRole('dialog', { name: 'Use this preset?' });
  await button(choice, 'Apply to card').click();
  await button(save, 'Update card').waitFor();
  assert.equal(await save.getByLabel('Save as new to dashboard').inputValue(), boardId);
  await page.getByText('Editing “My chart” on My board', { exact: true }).waitFor();
  assert.equal((await dashboard(page, boardId)).charts.length, 1);
  assert.equal((await dashboard(page, boardId)).charts[0].config.chartType, 'line');
  const navigate = name => page.getByRole('link', { name, exact: true }).click();
  await holdWorkspaceLock(page, async () => {
    await button(save, 'Update card').click();
    await button(save, 'Update card').and(page.locator(':disabled')).waitFor();
    await navigate('Overview');
  });
  await page.waitForFunction(id => JSON.parse(localStorage.getItem('lrstat.workspace.v1'))
    .dashboards.find(board => board.id === id).charts[0].config.chartType === 'world_map', boardId);
  await navigate('Chart Explorer');
  await save.getByLabel('Card title').fill('Reopened chart');
  await button(save, 'Update card').click();
  await save.getByText('Updated "Reopened chart" on My board', { exact: true }).waitFor();
  await selectPreset(page, 'Pick Rate by Lens');
  await button(choice, 'Start new chart').click();
  await button(save, 'Save').waitFor();
  assert.equal(await button(save, 'Update card').count(), 0);
  assert.equal((await dashboard(page, boardId)).charts.length, 1);
});

test('regrouping dashboard cards preserves their queries and each removed card can be restored', async t => {
  const page = await start(t, 'overview?sample=1', { emptyBoard: true });
  await button(page, 'Exit Sample').waitFor();
  await page.evaluate(async () => {
    const { DEFAULT_EXPLORER_CONFIG } = await import('/src/lib/explorerOptions.ts');
    const key = 'lrstat.workspace.v1';
    const workspace = JSON.parse(localStorage.getItem(key));
    workspace.dashboards[0].charts = [
      { id: 'camera-card', title: 'Cameras', width: 'half', createdAt: '2026-01-01T00:00:00.000Z',
        config: { ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'camera', breakdownDim: 'none' } },
      { id: 'year-card', title: 'Calendar years', width: 'half', createdAt: '2026-01-01T00:00:00.000Z',
        config: { ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'year_month', breakdownDim: 'none', topN: 200 } },
      { id: 'lens-card', title: 'Lens history', width: 'full', createdAt: '2026-01-01T00:00:00.000Z',
        config: { ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'lens', breakdownDim: 'none' } },
    ];
    localStorage.setItem(key, JSON.stringify(workspace));
  });
  await page.goto(origin + '/#/custom?sample=1');
  await page.reload();
  await heading(page, 'Lens history').waitFor();
  const table = page.getByRole('region', { name: 'Calendar years', exact: true }).getByRole('table');
  await table.getByRole('row').nth(1).waitFor();
  const firstRow = await table.getByRole('row').nth(1).innerText();
  const original = (await dashboard(page, 'custom')).charts;
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const run = duckdbEngine.queryExplorer.bind(duckdbEngine);
    window.boardQueries = 0;
    duckdbEngine.queryExplorer = (...args) => {
      window.boardQueries++;
      return run(...args);
    };
    window.boardSlots = [...document.querySelectorAll('[data-board-card]')];
  });

  await button(page, 'Edit layout').click();
  await button(page, 'Switch Cameras width').click();
  await page.getByRole('status').filter({ hasText: 'Width changed' }).waitFor();
  const layout = await page.evaluate(() => ({
    connected: window.boardSlots.every(slot => slot.isConnected),
    queries: window.boardQueries,
    rows: window.boardSlots.map(slot => getComputedStyle(slot).gridRowStart),
  }));
  assert.deepEqual(layout, { connected: true, queries: 0, rows: ['1', '2', '3'] });
  assert.equal(await table.getByRole('row').nth(1).innerText(), firstRow);

  await button(page, 'Delete Calendar years').click();
  await button(page, 'Undo removal').and(page.locator(':focus')).waitFor();
  await button(page, 'Delete Cameras').click();
  await button(page, 'Restore Cameras').and(page.locator(':focus')).waitFor();
  await page.getByRole('link', { name: 'Gear & Optics', exact: true }).click();
  await page.getByRole('link', { name: 'Custom Board', exact: true }).click();
  await button(page, 'Restore Calendar years').click();
  await heading(page, 'Calendar years').waitFor();
  await button(page, 'Undo removal').click();
  await heading(page, 'Cameras').waitFor();
  const restored = (await dashboard(page, 'custom')).charts;
  assert.deepEqual(restored.map(card => card.id), original.map(card => card.id));
  assert.deepEqual(restored.map(card => card.config), original.map(card => card.config));
  assert.equal(restored[0].width, 'two_thirds');
});

test('Explorer remembers its own saved card on older history entries after reload', async t => {
  const page = await start(t, 'explorer?sample=1&e.type=bar', { emptyBoard: true });
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await save.getByLabel('Card title').fill('History chart');
  await button(save, 'Save').click();
  await save.getByText('Saved "History chart" to Custom Board', { exact: true }).waitFor();
  await button(save, 'Open dashboard').click();
  await clickChartAction(titledCard(page, 'History chart'), 'Open History chart in Chart Explorer');
  const type = button(page, 'Chart Type');
  for (const label of ['Line', 'Area']) {
    await type.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  }
  await button(save, 'Update card').click();
  await save.getByText('Updated "History chart" on Custom Board', { exact: true }).waitFor();
  assert.equal((await dashboard(page, 'custom')).charts[0].config.chartType, 'area');

  await page.goBack();
  assert.equal(await type.innerText(), 'Line');
  const historyType = () => page.evaluate(() => history.state.explorerSource.card.config.chartType);
  assert.equal(await historyType(), 'area');
  assert.match(await page.evaluate(() => history.state.draftBase), /e\.type=area/);
  await page.reload();
  assert.equal(await type.innerText(), 'Line');
  await selectPreset(page, 'Photo Locations');
  const unsaved = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  await button(unsaved, 'Keep editing').click();

  // This earlier entry has not been revisited since Area was saved. The
  // receipt must still be usable after reloading on the later Line entry.
  await page.goBack();
  assert.equal(await type.innerText(), 'Bar (Vertical)');
  assert.equal(await historyType(), 'area');
  await button(save, 'Update card').click();
  await save.getByText('Updated "History chart" on Custom Board', { exact: true }).waitFor();
  assert.equal((await dashboard(page, 'custom')).charts[0].config.chartType, 'bar');

  // An outside save must keep its own title. Our receipt only authorizes
  // the Bar version we committed in this editor session.
  const other = await page.context().newPage();
  await openBoard(other, 'custom');
  await clickChartAction(titledCard(other, 'History chart'), 'Open History chart in Chart Explorer');
  await other.getByLabel('Card title').fill('Another tab’s version');
  await button(other, 'Update card').click();
  await other.getByText('Updated "Another tab’s version" on Custom Board', { exact: true }).waitFor();

  await page.goForward();
  assert.equal(await type.innerText(), 'Line');
  await page.reload();
  await button(save, 'Update card').click();
  await save.getByRole('alert').filter({ hasText: 'Couldn’t save the card' }).waitFor();
  assert.equal(await type.innerText(), 'Line');
  assert.equal((await dashboard(page, 'custom')).charts[0].title, 'Another tab’s version');
});

test('visited Explorer history retains the save receipt when session storage is unavailable', async t => {
  const page = await start(t, 'explorer?sample=1&e.type=bar', { emptyBoard: true });
  const denySessionStorage = () => {
    Object.defineProperty(window, 'sessionStorage', {
      get: () => { throw new DOMException('Session storage unavailable in this test', 'SecurityError'); },
    });
  };
  await page.addInitScript(denySessionStorage);
  await page.evaluate(denySessionStorage);
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await save.getByLabel('Card title').fill('Visited history');
  await button(save, 'Save').click();
  await save.getByText('Saved "Visited history" to Custom Board', { exact: true }).waitFor();
  await button(save, 'Open dashboard').click();
  await clickChartAction(titledCard(page, 'Visited history'), 'Open Visited history in Chart Explorer');
  assert.equal(await save.getByLabel('Card title').inputValue(), 'Visited history');
  const type = button(page, 'Chart Type');
  await type.click();
  await page.getByRole('option', { name: 'Line', exact: true }).click();
  await button(save, 'Update card').click();
  await save.getByText('Updated "Visited history" on Custom Board', { exact: true }).waitFor();

  await page.goBack();
  assert.equal(await type.innerText(), 'Bar (Vertical)');
  await page.reload();
  assert.equal(await type.innerText(), 'Bar (Vertical)');
  await button(save, 'Update card').click();
  await save.getByText('Updated "Visited history" on Custom Board', { exact: true }).waitFor();
  assert.equal((await dashboard(page, 'custom')).charts[0].config.chartType, 'bar');
});

test('Explorer restores untouched card fields across entries in one edit session', async t => {
  const page = await start(t, 'explorer?sample=1&e.type=bar', { emptyBoard: true });
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await save.getByLabel('Card title').fill('Earlier title');
  await button(save, 'Save').click();
  await save.getByText('Saved "Earlier title" to Custom Board', { exact: true }).waitFor();
  await button(save, 'Open dashboard').click();
  await clickChartAction(titledCard(page, 'Earlier title'), 'Open Earlier title in Chart Explorer');
  const type = button(page, 'Chart Type');
  await type.click();
  await page.getByRole('option', { name: 'Line', exact: true }).click();
  const source = await page.evaluate(() => {
    const entry = history.state;
    const source = entry.explorerSource;
    history.replaceState({
      ...entry,
      explorerSource: {
        ...source, saveSequence: 1,
        card: { ...source.card, title: 'Later title', width: 'full', height: 'full', fixedFilterKey: 'y=2023' },
      },
    }, '', location.href);
    return source.sessionId;
  });

  const title = save.getByLabel('Card title');
  const width = button(save, 'Saved card width');
  const height = button(save, 'Saved card height');
  await page.goBack();
  const first = { title: await title.inputValue(), width: await width.innerText(), height: await height.innerText() };
  assert.equal(first.title, 'Earlier title');
  await page.goForward();
  assert.equal(await page.evaluate(() => history.state.explorerSource.sessionId), source);
  assert.equal(await title.inputValue(), 'Later title');
  assert.notEqual(await width.innerText(), first.width);
  assert.notEqual(await height.innerText(), first.height);
  await save.locator('summary').getByText('Fixed · Dates: 2023', { exact: true }).waitFor();
  await page.goBack();
  assert.deepEqual(
    { title: await title.inputValue(), width: await width.innerText(), height: await height.innerText() },
    first,
  );
  await save.locator('summary').getByText('Follow global filters', { exact: true }).waitFor();
});

test('Explorer retains layout and filter edits made while a card update waits', async t => {
  const page = await start(t, 'explorer?sample=1&e.type=bar&y=2020', { emptyBoard: true });
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await save.getByLabel('Card title').fill('Layout draft');
  await button(save, 'Save').click();
  await button(save, 'Open dashboard').click();
  await clickChartAction(titledCard(page, 'Layout draft'), 'Open Layout draft in Chart Explorer');

  const width = button(save, 'Saved card width');
  const height = button(save, 'Saved card height');
  const size = async (control, name) => {
    await control.click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const summary = save.locator('.card-filter-settings summary');
  const dates = save.getByRole('checkbox', { name: /Dates.*2020/ });
  await size(width, 'Full Width');
  await size(height, 'Full Height');
  await summary.click();
  await dates.check();
  const update = button(save, 'Update card');
  await holdWorkspaceLock(page, async () => {
    await update.click();
    await update.and(page.locator(':disabled')).waitFor();
    await size(width, '1/2 Width');
    await size(height, '1/2 Height');
    await dates.uncheck();
  });

  const notice = save.getByText('Updated "Layout draft" on Custom Board', { exact: true });
  await notice.waitFor();
  let [stored] = (await dashboard(page, 'custom')).charts;
  assert.deepEqual([stored.width, stored.height, stored.fixedFilterKey], ['full', 'full', 'y=2020']);
  assert.equal(await width.innerText(), '1/2 Width');
  assert.equal(await height.innerText(), '1/2 Height');
  assert.equal(await dates.isChecked(), false);

  await update.click();
  await page.waitForFunction(() => {
    const [card] = JSON.parse(localStorage.getItem('lrstat.workspace.v1')).dashboards[0].charts;
    return card.width === 'half' && card.height === 'half' && card.fixedFilterKey === undefined;
  });
});

test('fixed camera cards keep separate populations while following the global year', async t => {
  const page = await start(t, 'explorer?sample=1&cbrand=Canon&e.type=table&e.x=camera', { emptyBoard: true });
  const explorer = '#/explorer?sample=1&e.type=table&e.x=camera';
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  const board = new URL('/#/custom?sample=1&y=2023&cbrand=Sony', origin);
  const box = name => page.locator('.custom-board-slot').filter({ has: heading(page, name) });

  async function pin(name, brand) {
    await save.getByLabel('Card title').fill(name);
    await save.locator('summary').click();
    await save.getByRole('checkbox', { name: `Cameras · ${brand}` }).check();
    await button(save, 'Save').click();
    await save.getByRole('status').filter({ hasText: name }).waitFor();
  }

  await pin('Canon card', 'Canon');
  await page.goto(origin + explorer.replace('sample=1', 'sample=1&cbrand=Sony'));
  // A fresh card starts with live scope even if the prior saved card was fixed.
  await page.reload();
  await pin('Sony card', 'Sony');
  await page.goto(origin + '/#/explorer?sample=1&cbrand=Canon&e.type=table&e.x=year_month&e.by=hour');
  await page.reload();
  await pin('Canon by hour', 'Canon');
  await page.goto(origin + '/#/custom?sample=1&cbrand=Sony');
  const hours = box('Canon by hour');
  const pager = hours.getByRole('group', { name: 'Canon by hour pages' });
  await button(pager, 'Next page').click();
  await pager.getByRole('status').filter({ hasText: /^201–/ }).waitFor();
  const hourRows = hours.locator('tbody tr');
  const secondPage = await hourRows.allTextContents();
  assert.ok(secondPage.length > 0);
  await button(page, 'Edit layout').click();
  await hours.getByRole('button', { name: 'Switch Canon by hour to full height' }).click();
  await hours.getByRole('button', { name: 'Switch Canon by hour to 1/2 height' }).waitFor();
  assert.match(await pager.getByRole('status').textContent(), /^201–/);
  assert.deepEqual(await hourRows.allTextContents(), secondPage);
  await page.goto(origin + '/#/custom?sample=1&cbrand=Fujifilm');
  await page.waitForURL('**/#/custom?sample=1&cbrand=Fujifilm');
  assert.match(await pager.getByRole('status').textContent(), /^201–/);
  assert.deepEqual(await hourRows.allTextContents(), secondPage);
  await page.goto(board.href);

  const canon = box('Canon card');
  const sony = box('Sony card');
  await canon.getByText('Fixed · Cameras: Canon', { exact: true }).waitFor();
  await sony.getByText('Fixed · Cameras: Sony', { exact: true }).waitFor();
  const dataRows = card => card.locator('tbody tr');
  await dataRows(canon).first().waitFor();
  await dataRows(sony).first().waitFor();
  assert.match((await dataRows(canon).allTextContents()).join(' '), /Canon/);
  assert.match((await dataRows(sony).allTextContents()).join(' '), /Sony/);
  const canon2023 = await dataRows(canon).allTextContents();
  const open = button(canon, 'Open Canon card in Chart Explorer');
  await canon.locator('[data-fullscreen-toggle]').click();
  await canon.getByRole('dialog', { name: 'Canon card' }).getByText('Fixed · Cameras: Canon').waitFor();
  await page.keyboard.press('Escape');
  board.hash = '#/custom?sample=1&y=2023&cbrand=Fujifilm';
  await page.goto(board.href);
  assert.deepEqual(await dataRows(canon).allTextContents(), canon2023);
  board.hash = '#/custom?sample=1&y=2024&cbrand=Fujifilm';
  await page.goto(board.href);
  await page.waitForFunction(previous => {
    const rows = [...document.querySelectorAll('.custom-board-slot:first-child tbody tr')].map(row => row.textContent);
    return rows.length && JSON.stringify(rows) !== JSON.stringify(previous);
  }, canon2023);
  await open.click();
  assert.match(new URL(page.url()).hash, /cbrand=Fujifilm/);
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Copy view link', exact: true }).click();
  const share = page.getByRole('dialog', { name: 'Copy view link' });
  const link = share.locator('textarea');
  assert.doesNotMatch(await link.inputValue(), /cbrand/);
  await share.getByRole('checkbox').check();
  assert.match(await link.inputValue(), /cbrand=Canon/);
  assert.match(await link.inputValue(), /y=2024/);
  assert.doesNotMatch(await link.inputValue(), /Fujifilm/);
  await page.keyboard.press('Escape');

  await save.getByLabel('Card title').fill('Canon copy');
  await button(save, 'Save as new').click();
  await save.getByRole('status').filter({ hasText: 'Canon copy' }).waitFor();
  const copied = (await dashboard(page, 'custom')).charts.find(card => card.title === 'Canon copy');
  assert.equal(copied.fixedFilterKey, 'cbrand=Canon');

  const disclosure = save.locator('summary');
  await disclosure.getByText('Fixed · Cameras: Canon', { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await disclosure.click();
  const date = save.getByRole('checkbox', { name: 'Dates · 2024' });
  const camera = save.getByRole('checkbox', { name: 'Cameras · Canon' });
  const datePosition = await date.boundingBox();
  const cameraPosition = await camera.boundingBox();
  assert.ok(datePosition.x < cameraPosition.x && Math.abs(datePosition.y - cameraPosition.y) < 2);
  const replacement = save.getByRole('button', { name: 'Use Fujifilm for fixed Cameras' });
  const replacementPosition = await replacement.boundingBox();
  assert.ok(Math.abs(replacementPosition.x - cameraPosition.x) < 16 && replacementPosition.y > cameraPosition.y);
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.ok((await replacement.boundingBox()).x - (await camera.boundingBox()).x < 180);
  await replacement.click();
  await disclosure.getByText('Fixed · Cameras: Fujifilm', { exact: true }).waitFor();
  await save.getByRole('checkbox', { name: 'Cameras · Fujifilm' }).uncheck();
  await button(save, 'Update card').click();
  await save.getByRole('status').filter({ hasText: 'Updated' }).waitFor();
  assert.equal((await dashboard(page, 'custom')).charts.find(card => card.title === 'Canon card').fixedFilterKey, undefined);
});

test('fixed and inherited relative card dates refresh at local midnight', async t => {
  const page = await start(t, 'explorer?sample=1&y=2024&e.type=table&e.x=year_month', {
    emptyBoard: true, timezoneId: 'UTC',
  });
  await page.locator('tbody tr').first().waitFor();
  await page.clock.install({ time: new Date('2024-12-31T23:57:00Z') });
  const relative = origin + '/#/explorer?sample=1&d.preset=this_year&e.type=table&e.x=year_month';
  const save = page.getByRole('region', { name: 'Save to Dashboard' });

  async function pin(name, group) {
    await save.getByLabel('Card title').fill(name);
    await save.locator('summary').click();
    await save.getByRole('checkbox', { name: group }).check();
    await button(save, 'Save').click();
    await save.getByRole('status').filter({ hasText: name }).waitFor();
  }

  await page.goto(relative);
  await pin('Fixed Dates', 'Dates · This year');
  await page.goto(relative + '&cbrand=Canon');
  await page.reload();
  await pin('Inherited Dates', 'Cameras · Canon');
  assert.deepEqual((await dashboard(page, 'custom')).charts.map(card => card.fixedFilterKey),
    ['d.preset=this_year', 'cbrand=Canon']);
  const board = origin + '/#/custom?sample=1';
  await page.goto(board + '&d.preset=this_year&country=Japan');
  const rows = name => page.locator('.custom-board-slot').filter({ has: heading(page, name) }).locator('tbody tr');
  const year = (name, label) => rows(name).filter({ hasText: label }).first().waitFor();
  await Promise.all([year('Fixed Dates', '2024'), year('Inherited Dates', '2024')]);
  await page.clock.fastForward(4 * 60_000);
  await Promise.all([year('Fixed Dates', '2025'), year('Inherited Dates', '2025')]);
  const japan = await rows('Fixed Dates').allTextContents();
  await page.goto(board + '&y=2023&country=Italy');
  await Promise.all([year('Fixed Dates', '2025'), year('Inherited Dates', '2023')]);
  assert.notDeepEqual(await rows('Fixed Dates').allTextContents(), japan);
  const inherited = await rows('Inherited Dates').allTextContents();
  await page.clock.setSystemTime(new Date('2025-12-31T23:57:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.fastForward(4 * 60_000);
  // The bundled sample has no Italy photos in 2026.
  await page.locator('.custom-board-slot').filter({ has: heading(page, 'Fixed Dates') })
    .getByText('No matching data', { exact: true }).waitFor();
  assert.deepEqual(await rows('Inherited Dates').allTextContents(), inherited);
});
