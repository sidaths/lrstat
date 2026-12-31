import { chartCard, chartViewLabels, selectedChartView, clickChartAction, previewChart } from './browser/chart-toolbar.mjs';
import { selectPreset } from './explorer-preset.mjs';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';
import { registerNavigationFixture, active, button, chooseTools, countedCheckbox, hash, link, readExplorerYearSeries, toolPicker, total } from './browser/navigation-fixture.mjs';

const { app, start } = registerNavigationFixture(import.meta.url);
async function chooseShowcase(page, id) {
  await page.getByRole('combobox', { name: 'Choose a chart question' }).selectOption(id);
  await page.waitForFunction(expected => {
    const track = document.querySelector('.carousel-track');
    const slide = track?.querySelector('[data-active=true]');
    if (slide?.dataset.slide !== expected || track.style.scrollSnapType || track.style.overflowX) return false;
    const viewport = track.getBoundingClientRect();
    const card = slide.getBoundingClientRect();
    return Math.abs((card.left + card.right - viewport.left - viewport.right) / 2) < 3;
  }, id);
}

for (const path of ['privacy.html', 'terms.html']) {
  test(`${path} keeps its visible theme icon, label and workspace in sync`, async t => {
    const page = await start(t, path);
    const toggle = page.locator('#theme-toggle');
    const check = async theme => {
      const icons = toggle.locator('[data-theme-icon]:visible');
      assert.equal(await icons.count(), 1);
      assert.equal(await icons.getAttribute('data-theme-icon'), theme);
      assert.match(await toggle.getAttribute('aria-label'), new RegExp('^Theme: ' + theme, 'i'));
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme === 'system' ? null : theme);
    };
    await check('system');
    await page.evaluate(() => {
      localStorage.setItem('lrstat.workspace.v1', JSON.stringify({ theme: 'system', savedCharts: [] }));
    });
    for (const theme of ['dark', 'light', 'system']) {
      await toggle.click();
      await check(theme);
      // The icon reacts immediately, but a workspace write waits for other tabs.
      await page.waitForFunction(expected =>
        JSON.parse(localStorage.getItem('lrstat.workspace.v1'))?.theme === expected, theme);
      await page.reload();
      await check(theme);
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1'))),
        { theme, savedCharts: [] });
    }
  });
}

test('a welcome example opens its filtered chart and Exit Sample returns to the welcome page', async t => {
  const page = await start(t, '');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await chooseShowcase(page, 'picks');
  const example = page.getByRole('link', { name: /Explore this example.*At 50 mm/ });
  await example.click();
  await active(page, 'Chart Explorer');
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.get('sample'), '1');
  assert.equal(params.get('cam'), 'Canon EOS 5D Mark IV');
  assert.equal(params.get('fl35'), '50–69 mm');
  assert.equal(params.get('e.m'), 'pick_rate');
  // Poll for the rows, since the canvas appears before the query resolves.
  // An async predicate returns a truthy Promise even while the bars are empty.
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const bars = await page.waitForFunction(({ echarts }) => {
    const plot = document.querySelector('.explorer-layout .chart-host');
    const data = plot && echarts.getInstanceByDom(plot)?.getOption()?.series?.[0]?.data;
    return data?.length && data;
  }, core);
  assert.deepEqual(await bars.jsonValue(), [7.27, 33.15]);
  const sampleNotice = page.getByRole('region', { name: 'Sample catalog notice' });
  const exitDestination = sampleNotice.getByText('Exit to your cached catalog or Welcome.');
  const exitSample = button(page, 'Exit Sample');
  assert.ok(await exitDestination.isVisible());
  assert.equal(await exitSample.getAttribute('aria-describedby'), await exitDestination.getAttribute('id'));
  await exitSample.click();
  await button(page, 'Try Sample Catalog').waitFor();
  assert.equal(hash(page), '');
});

for (const [id, tab, title] of [
  ['yearCamera', 'Overview', 'Shots per Year by Camera Model'],
  ['develop', 'Develop & AI', 'Develop & AI Feature Adoption by Year'],
]) {
  test(`the welcome ${id} example opens the same seven series in ${tab}`, async t => {
    const page = await start(t, '');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const readSeries = async host => {
      const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
      const result = await page.waitForFunction(({ el, core: { echarts } }) => {
        const option = echarts.getInstanceByDom(el)?.getOption();
        if (option?.series?.length !== 7 || !option.series[0].data.length) return false;
        return {
          years: option.xAxis[0].data,
          series: option.series.map(({ name, type, stack, data }) => ({ name, type, stack, data })),
        };
      }, { el: await host.elementHandle(), core });
      return result.jsonValue();
    };
    await chooseShowcase(page, id);
    const preview = await readSeries(page.locator(`[data-slide="${id}"][data-active=true] .chart-host`));
    await page.getByRole('link', { name: /^Explore this example/ }).click();
    await active(page, tab);
    const heading = page.getByRole('heading', { name: title });
    await heading.and(page.locator(':focus')).waitFor();
    const card = page.locator('section.card').filter({ has: heading });
    assert.deepEqual(await readSeries(card.locator('.chart-host')), preview);
  });
}

test('the welcome clusters open Travel on all 3,008 geotagged photos', async t => {
  const page = await start(t, '');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await chooseShowcase(page, 'clusters');
  await page.getByRole('link', { name: /Explore this example.*photos cluster/ }).click();
  await active(page, 'Travel & Map');
  await page.getByRole('heading', { name: 'World Photo Coverage' }).and(page.locator(':focus')).waitFor();
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.has('country'), false);
  assert.equal(params.get('v.map'), 'gps');
  assert.equal(params.has('v.view'), false);
  assert.equal(params.has('bbox'), false);
  // The grid refines to suit the viewport. The same photos stay in view.
  await page.locator('.world-map-card').getByText(/clusters .*3,008 items in view/).first().waitFor();
});

test('the welcome preview switches share the chosen views with Explorer and Back', async t => {
  const page = await start(t, '', { hasTouch: true });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 320, height: 568 });
  const preview = id => page.locator(`[data-slide="${id}"][data-active=true]`);
  const example = page.getByRole('link', { name: /^Explore this example/ });
  const parameters = async () => new URLSearchParams((await example.getAttribute('href')).split('?')[1]);
  const cameraMeasure = preview('exports').getByRole('group', { name: 'Camera export measure' });
  const activityMeasure = preview('edits').getByRole('group', { name: 'Annual activity measure' });
  const batches = preview('batch').getByRole('checkbox', { name: 'Include likely batches' });

  async function checkWidth(id) {
    const { panel, chooser, controlRows, stageBottom } = await preview(id).evaluate(el => {
      const selector = el.querySelector('.carousel-slide-views');
      return {
        panel: el.querySelector('.carousel-slide-panel').getBoundingClientRect().toJSON(),
        chooser: selector.getBoundingClientRect().toJSON(),
        controlRows: new Set([...selector.querySelectorAll('button')].map(button => button.offsetTop)).size,
        stageBottom: el.closest('.carousel-stage').getBoundingClientRect().bottom,
      };
    });
    assert.ok(panel.left >= 0 && panel.right <= 320);
    assert.ok(chooser.left >= panel.left && chooser.right <= panel.right);
    assert.ok(controlRows <= 1);
    assert.ok(stageBottom - panel.bottom <= 15);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole('img', { name: 'Preview paused' }).waitFor();
  }

  await chooseShowcase(page, 'exports');
  assert.equal((await parameters()).get('e.m'), 'export_events');
  await button(cameraMeasure, 'Export rate').click();
  await cameraMeasure.getByRole('button', { name: 'Export rate', pressed: true }).waitFor();
  assert.equal((await parameters()).get('e.m'), 'recorded_export_rate');
  await checkWidth('exports');

  await chooseShowcase(page, 'edits');
  for (const [label, metric] of [['Photos', null], ['Edits (UTC)', 'develop_actions'], ['Exports (UTC)', 'export_events']]) {
    await button(activityMeasure, label).click();
    await activityMeasure.getByRole('button', { name: label, pressed: true }).waitFor();
    assert.equal((await parameters()).get('e.m'), metric);
  }
  await checkWidth('edits');

  await chooseShowcase(page, 'batch');
  await batches.setChecked(false);
  assert.equal((await parameters()).get('e.batch'), null);
  await batches.setChecked(true);
  assert.equal((await parameters()).get('e.batch'), '1');
  await preview('batch').getByRole('table').waitFor();
  await checkWidth('batch');
  const manualPause = page.getByRole('button', { name: 'Resume auto-advance', pressed: true });
  await button(page, 'Pause auto-advance').click();
  await manualPause.waitFor();
  const destination = await example.getAttribute('href');
  await example.click();
  await active(page, 'Chart Explorer');
  assert.equal(hash(page), destination);
  await page.locator('.explorer-preview .card-title:focus').waitFor();

  await page.goBack();
  await example.and(page.locator(':focus')).waitFor();
  await manualPause.waitFor();
  assert.equal(await batches.isChecked(), true);
  assert.equal(await example.getAttribute('href'), destination);
  await chooseShowcase(page, 'exports');
  await cameraMeasure.getByRole('button', { name: 'Export rate', pressed: true }).waitFor();
  await chooseShowcase(page, 'edits');
  await activityMeasure.getByRole('button', { name: 'Exports (UTC)', pressed: true }).waitFor();
});

for (const touch of [false, true]) {
  test(`welcome clusters reveal details on ${touch ? 'tap on a narrow phone' : 'hover, zoom and drag'}`, async t => {
    const page = await start(t, '', { hasTouch: touch });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (touch) await page.setViewportSize({ width: 320, height: 900 });
    await chooseShowcase(page, 'clusters');
    const selector = '[data-slide="clusters"][data-active="true"] .chart-host';
    const plot = page.locator(selector);
    await plot.scrollIntoViewIfNeeded();
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    let point;
    try {
      const hit = await page.waitForFunction(({ core: { echarts }, selector }) => {
        const el = document.querySelector(selector);
        const chart = el && echarts.getInstanceByDom(el);
        const series = chart?.getOption()?.series?.[0];
        // This isolated point is near the right edge, even on a phone.
        const sydney = series?.data?.find(d => d.city === 'Sydney');
        if (!sydney || !chart.getZr().animation.isFinished()) return false;
        const [x, y] = chart.convertToPixel({ geoIndex: 0 }, sydney.value);
        const rect = el.getBoundingClientRect();
        window.clusterView = () => chart.getOption().geo[0];
        return { x: rect.x + x, y: rect.y + y, zoom: window.clusterView().zoom, labels: series.label?.show };
      }, { core, selector });
      point = await hit.jsonValue();
      await hit.dispose();
    } finally {
      await core.dispose();
    }
    assert.ok(!point.labels);
    if (touch) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.move(point.x, point.y);
    const tooltip = plot.getByText('Australia · Sydney').first();
    await tooltip.waitFor();
    assert.match(await plot.innerText(), /Items: 64/);
    const tip = await tooltip.boundingBox();
    const box = await plot.boundingBox();
    assert.ok(tip.x >= box.x - 1 && tip.x + tip.width <= box.x + box.width + 1);
    if (touch) return;
    await page.mouse.wheel(0, -150);
    await page.waitForFunction(z => window.clusterView().zoom > z, point.zoom);
    const before = await page.evaluate(() => window.clusterView().center[0]);
    await page.mouse.move(point.x - 50, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 30, point.y, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(lon => window.clusterView().center[0] < lon, before);
  });
}

test('a bookmark survives first import and reload, and sample links leave the cache intact', async t => {
  const page = await start(t, '?perf=1#/overview?y=2023');
  await button(page, 'Import .lrcat or Open .lrstat').click();
  await page.locator('input[accept*=".lrcat"]').setInputFiles('public/sample.lrstat');
  await total(page, '532');
  await page.reload();
  await total(page, '532');
  assert.equal(new URL(page.url()).search, '?perf=1');
  await link(page, 'Gear & Optics').click();
  await active(page, 'Gear & Optics');
  assert.equal(hash(page), '#/gear?y=2023');
  await button(page, 'Reset all filters').click();
  assert.equal(hash(page), '#/gear');
  await page.goBack();
  await page.getByRole('button', { name: 'Reset all filters', disabled: false }).waitFor();
  await page.goBack();
  await total(page, '532');
  await page.goForward();
  await active(page, 'Gear & Optics');
  await page.goForward();
  await page.getByRole('button', { name: 'Reset all filters', disabled: true }).waitFor();
  assert.equal(hash(page), '#/gear');

  await page.goto(app.origin + '/#/overview?sample=1&media=p,vc');
  await total(page, '3,468');
  await button(page, 'Exit Sample').click();
  await total(page, '3,415');
  assert.equal(hash(page), '');
  assert.equal(await button(page, 'Exit Sample').count(), 0);
});

test('More actions supports keyboard navigation and returns focus after dismissal', async t => {
  const page = await start(t, '#/overview?sample=1');
  const trigger = button(page, 'More actions');
  const menu = page.getByRole('menu', { name: 'Catalog and workspace actions' });
  const info = menu.getByRole('menuitem', { name: 'Catalog Info' });
  const copy = menu.getByRole('menuitem', { name: 'Copy view link' });
  const light = menu.getByRole('menuitemradio', { name: 'Light' });
  const privacy = menu.getByRole('menuitem', { name: 'Privacy Policy' });
  const terms = menu.getByRole('menuitem', { name: 'Terms of Service' });
  const signIn = menu.getByRole('menuitem', { name: 'Sign in with Google' });
  const catalogInfo = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  await active(page, 'Overview');
  assert.equal(await button(page.getByRole('banner'), 'Import catalog or snapshot').count(), 0);
  await trigger.press('Enter');
  await info.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('ArrowDown');
  await copy.and(page.locator(':focus')).waitFor();
  await menu.getByRole('menuitem', { name: /^Download \.lrstat/ }).waitFor();
  await menu.getByRole('menuitem', { name: 'Import catalog or snapshot…', exact: true }).waitFor();
  assert.equal(await privacy.getAttribute('href'), 'privacy.html');
  assert.equal(await terms.getAttribute('href'), 'terms.html');
  assert.equal(await signIn.count(), 0);
  await page.keyboard.press('Escape');
  await trigger.and(page.locator(':focus')).waitFor();
  await menu.waitFor({ state: 'hidden' });

  await trigger.press('ArrowUp');
  await terms.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('ArrowUp');
  await privacy.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('ArrowUp');
  await light.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('ArrowDown');
  await privacy.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('ArrowDown');
  await terms.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('ArrowDown');
  await info.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Enter');
  await catalogInfo.waitFor();
  await page.keyboard.press('Escape');
  await catalogInfo.waitFor({ state: 'hidden' });
  await trigger.and(page.locator(':focus')).waitFor();

  await trigger.press('ArrowDown');
  await info.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('End');
  await terms.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Tab');
  await menu.waitFor({ state: 'hidden' });
  await button(page, 'Import Your Catalog').and(page.locator(':focus')).waitFor();

  await trigger.press('Enter');
  await info.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Shift+Tab');
  await menu.waitFor({ state: 'hidden' });
  await trigger.and(page.locator(':focus')).waitFor();
});

test('More actions offers workspace commands only while a catalog is open', async t => {
  const page = await start(t, '');
  const trigger = button(page, 'More actions');
  const sample = button(page, 'Try Sample Catalog');
  const menu = page.getByRole('menu', { name: 'Catalog and workspace actions' });
  const device = menu.getByRole('group', { name: 'On this device' });
  const actions = ['Dashboard Manager', 'Load Workspace', 'Export Workspace'];
  const importItem = device.getByRole('menuitem', { name: 'Import catalog or snapshot…', exact: true });
  const focused = page.locator(':focus');

  const checkWithoutCatalog = async () => {
    await sample.waitFor();
    await trigger.press('ArrowDown');
    await importItem.and(focused).waitFor();
    assert.deepEqual(await device.getByRole('menuitem').allTextContents(), ['Import catalog or snapshot…']);
    await page.keyboard.press('ArrowDown');
    await menu.getByRole('menuitemradio', { name: /^System/ }).and(focused).waitFor();
    await page.keyboard.press('Escape');
    await trigger.and(focused).waitFor();
  };

  const checkOpenCatalog = async () => {
    await active(page, 'Overview');
    await trigger.press('ArrowDown');
    await menu.getByRole('menuitem', { name: 'Catalog Info', exact: true }).and(focused).waitFor();
    await page.keyboard.press('d');
    await device.getByRole('menuitem', { name: /^Download \.lrstat/ }).and(focused).waitFor();
    for (const name of actions) {
      await page.keyboard.press('ArrowDown');
      await device.getByRole('menuitem', { name, exact: true }).and(focused).waitFor();
    }
  };

  await checkWithoutCatalog();
  await sample.click();
  await checkOpenCatalog();
  await menu.getByRole('menuitem', { name: 'Exit Sample Catalog', exact: true }).click();
  await checkWithoutCatalog();

  await trigger.press('ArrowDown');
  await importItem.press('Enter');
  await page.locator('input[accept*=".lrcat"]').setInputFiles('public/sample.lrstat');
  await checkOpenCatalog();
  const confirmation = page.waitForEvent('dialog').then(dialog => dialog.accept());
  await Promise.all([confirmation, menu.getByRole('menuitem', { name: 'Clear Cached Catalog', exact: true }).click()]);
  await checkWithoutCatalog();

  const previousWorkspace = JSON.stringify({ version: 5, theme: 'system' });
  await page.evaluate(bytes => localStorage.setItem('lrstat.workspace.v1.before-replace', bytes), previousWorkspace);
  await page.reload();
  await sample.waitFor();
  await trigger.press('ArrowDown');
  await importItem.and(focused).waitFor();
  await page.keyboard.press('ArrowDown');
  const backup = device.getByRole('menuitem', { name: 'Download previous workspace', exact: true });
  await backup.and(focused).waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), backup.press('Enter')]);
  assert.equal(await readFile(await download.path(), 'utf8'), previousWorkspace);
  await trigger.and(focused).waitFor();
});

test('the modal dismissal fallback checks both pointer endpoints and returns focus', async t => {
  const page = await start(t, '');
  await page.addInitScript(() => { delete HTMLDialogElement.prototype.closedBy; });
  await page.reload();
  const outsideGesture = (dialog, startOutside, endOutside) => dialog.evaluate((el, endpoints) => {
    const { left, top } = el.getBoundingClientRect();
    for (const [index, event] of ['pointerdown', 'pointerup'].entries()) {
      el.dispatchEvent(new PointerEvent(event, {
        bubbles: true, clientX: left + (endpoints[index] ? -1 : 1), clientY: top + 1,
      }));
    }
  }, [startOutside, endOutside]);
  const dismiss = async (dialog, focus) => {
    await dialog.waitFor();
    await outsideGesture(dialog, true, false);
    assert.equal(await dialog.isVisible(), true);
    await outsideGesture(dialog, false, true);
    assert.equal(await dialog.isVisible(), true);
    await outsideGesture(dialog, true, true);
    await dialog.waitFor({ state: 'hidden' });
    await focus.and(page.locator(':focus')).waitFor();
  };

  const importButton = button(page, 'Import .lrcat or Open .lrstat');
  await importButton.press('Enter');
  await dismiss(page.getByRole('dialog', { name: 'Import Lightroom Catalog or Snapshot' }), importButton);

  await button(page, 'Try Sample Catalog').click();
  await total(page, '3,415');
  const more = button(page, 'More actions');
  await more.press('Enter');
  await page.getByRole('menuitem', { name: 'Catalog Info' }).press('Enter');
  await dismiss(page.getByRole('dialog', { name: 'Catalog & Snapshot Info' }), more);
});

test('open catalog and filter dialogs close on history or hash navigation', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const navigate = async value => {
    await page.evaluate(h => { location.hash = h; }, value);
    await page.waitForURL('**/' + value);
  };
  const closed = dialog => dialog.waitFor({ state: 'hidden' });
  await navigate('#/overview?sample=1&pick=picked');
  const catalogInfo = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  await page.getByRole('button', { name: /^Catalog info for / }).click();
  await catalogInfo.waitFor();
  await page.goBack();
  await closed(catalogInfo);

  const importDialog = page.getByRole('dialog', { name: 'Import Lightroom Catalog or Snapshot' });
  await button(page, 'Import Your Catalog').click();
  await importDialog.waitFor();
  await page.goForward();
  await closed(importDialog);

  const savedFilters = page.getByRole('dialog', { name: 'Saved filters' });
  await button(page, 'Saved filters').click();
  await savedFilters.waitFor();
  // Exercise hashchange independently of Chrome's popstate on hash writes.
  await page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
  await closed(savedFilters);
});

test('the mobile filter sheet contains focus and restores it on dismissal', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 390, height: 844 });
  const trigger = button(page, 'Camera Models: All cameras');
  const sheet = page.getByRole('dialog', { name: 'Camera Models filter' });
  const search = sheet.getByRole('textbox', { name: 'Search camera models options' });
  const models = sheet.getByRole('group', { name: 'Camera Models', exact: true });
  const modelDisclosure = button(models, 'Camera Models');
  const sony = countedCheckbox(models, 'Sony α7R III');
  const apply = sheet.getByRole('button', { name: 'Apply', exact: true });
  await trigger.press('Enter');
  await search.and(page.locator(':focus')).waitFor();
  assert.equal(await page.locator('#root').evaluate(app => app.inert), true);
  await page.keyboard.press('Shift+Tab');
  await apply.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Tab');
  await search.and(page.locator(':focus')).waitFor();
  await sony.waitFor();
  assert.equal(await modelDisclosure.getAttribute('aria-expanded'), 'true');
  await modelDisclosure.press('Space');
  await modelDisclosure.and(page.locator(':focus[aria-expanded="false"]')).waitFor();
  await sony.waitFor({ state: 'hidden' });
  await search.fill('Sony');
  await sony.check();
  assert.equal(await sony.isChecked(), true);
  await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(), '');
  await search.and(page.locator(':focus')).waitFor();
  assert.equal(await modelDisclosure.getAttribute('aria-expanded'), 'false');
  await sony.waitFor({ state: 'hidden' });
  await modelDisclosure.press('Enter');
  await modelDisclosure.and(page.locator(':focus[aria-expanded="true"]')).waitFor();
  assert.equal(await sony.isChecked(), true);
  await search.focus();
  assert.equal(await page.locator('#root').evaluate(app => app.inert), true);
  await search.dispatchEvent('keydown', { key: 'Escape', repeat: true });
  await sheet.waitFor();
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  await trigger.and(page.locator(':focus')).waitFor();
  assert.equal(await page.locator('#root').evaluate(app => app.inert), false);

  await trigger.press('Enter');
  await search.and(page.locator(':focus')).waitFor();
  assert.equal(await search.inputValue(), '');
  await page.mouse.click(2, 2);
  await sheet.waitFor({ state: 'hidden' });
  await trigger.and(page.locator(':focus')).waitFor();
});

test('clearing a populated filter search keeps the pending selection', async t => {
  const page = await start(t, '#/overview?sample=1');
  const trigger = button(page, 'Camera Models: All cameras');
  const picker = page.getByRole('dialog', { name: 'Camera Models filter' });
  const search = picker.getByRole('textbox', { name: 'Search camera models options' });
  await page.setViewportSize({ width: 1320, height: 900 });
  await trigger.waitFor();
  assert.ok(await trigger.locator('.sfd-trigger-label').evaluate(el => el.scrollWidth <= el.clientWidth));
  const canon = picker.getByRole('checkbox', { name: /^Canon(?: \d+)?$/ });
  await trigger.press('Enter');
  await canon.check();
  await search.fill('Sony');
  await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  assert.equal(await search.inputValue(), 'Sony');
  await picker.getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('Escape');
  await search.and(page.locator(':focus')).waitFor();
  assert.equal(await search.inputValue(), '');
  assert.equal(await canon.isChecked(), true);
  assert.ok(await picker.locator('.sfd-body').evaluate(body =>
    body.scrollTop === body.querySelector('.sfd-group-actions').offsetHeight));
  await picker.getByRole('button', { name: 'Apply', exact: true }).click();
  assert.match(hash(page), /cbrand=Canon/);
});

async function readCalendarBars(card) {
  const plot = card.locator('.activity-calendar-hours .chart-host');
  await plot.locator('canvas').first().waitFor();
  return plot.evaluate(async host => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    const option = echarts.getInstanceByDom(host).getOption();
    return {
      hours: option.xAxis[0].data,
      series: option.series.map(({ name, type, stack, data }) => ({ name, type, stack, data })),
      legend: (option.legend ?? []).flatMap(row => row.data.map(item => item.name ?? item)),
    };
  });
}

test('Explorer Calendar drills with the keyboard, fits mobile and restores on a custom dashboard', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table');
  await button(page, 'Chart Type').click();
  await page.getByPlaceholder('Search chart types...').fill('calendar');
  await page.getByRole('option', { name: 'Calendar', exact: true }).click();
  // Exercise a wrapped Board title even on systems with narrow fonts.
  const boardTitle = 'Daily Activity Calendar';
  const boardCard = page.getByRole('region', { name: boardTitle, exact: true });
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true }).or(boardCard)
    .or(page.getByRole('dialog', { name: 'Activity Calendar', exact: true }));
  const measure = card.getByRole('group', { name: 'Activity', exact: true });
  const measureNames = ['Captures', 'Edits', 'Exports'];
  const body = card.locator('.activity-calendar-body');
  const checkHeight = async height => {
    assert.equal((await body.boundingBox()).height, height);
    assert.ok(await body.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  };
  const csv = () => clickChartAction(card, 'Download calendar totals as CSV');
  const png = () => clickChartAction(card, 'Save Activity Calendar screenshot as PNG');
  const measureLayout = () => measure.evaluate(group => {
    const header = group.closest('.card-header');
    const plot = group.getBoundingClientRect();
    const title = header.querySelector('.card-title').getBoundingClientRect();
    const actions = header.querySelector('.card-actions').getBoundingClientRect();
    const names = [...group.querySelectorAll('button')];
    const midpoint = rect => rect.top + rect.height / 2;
    return {
      labelsFit: names.every(name => name.scrollWidth <= name.clientWidth),
      overflow: plot.right - header.getBoundingClientRect().right,
      actionOffset: Math.abs(midpoint(title) - midpoint(actions)),
      measureOffset: Math.abs(midpoint(title) - midpoint(plot)),
    };
  });
  const checkMeasure = async wide => {
    const { labelsFit, overflow, actionOffset, measureOffset } = await measureLayout();
    assert.ok(labelsFit, 'Activity button labels fit');
    assert.ok(overflow <= 1, `Activity buttons overflow the header by ${overflow}px`);
    assert.ok(actionOffset <= 2, `Calendar title and action centres differ by ${actionOffset}px`);
    if (wide) assert.ok(measureOffset <= 2, `Title and Activity centres differ by ${measureOffset}px`);
  };
  const resizeExplorer = async width => {
    await page.setViewportSize({ width, height: 844 });
    // The chart header uses ResizeObserver to move its options to a new row.
    const placement = width === 320 ? '[data-tools-below]' : ':not([data-tools-below])';
    await card.locator(`.chart-card-header${placement}`).waitFor();
  };
  const download = async action => {
    const pending = page.waitForEvent('download');
    await action();
    const file = await pending;
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
  };
  const checkPng = async period => {
    const file = await download(png);
    assert.equal(file.name, `lrstat-calendar-captures-${period}.png`);
    assert.equal(file.bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const rendered = await page.evaluate(async ({ base64, hourly }) => {
      const { getThemeColors } = await import('/src/lib/chartOptions.ts');
      const { getSystemTheme } = await import('/src/lib/theme.ts');
      const colors = getThemeColors(document.documentElement.dataset.theme ?? getSystemTheme());
      const color = hourly ? colors.palette[0] : colors.heatmapRange.at(-1);
      const [r, g, b] = color.match(/[\da-f]{2}/gi).map(hex => parseInt(hex, 16));
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      for (let index = 0; index < data.length; index += 4) {
        if (data[index] === r && data[index + 1] === g && data[index + 2] === b) return true;
      }
      return false;
    }, { base64: file.bytes.toString('base64'), hourly: period.length === 10 });
    assert.ok(rendered, `PNG contains the themed chart colour for ${period}`);
  };
  const cells = card.locator('.activity-calendar-days button:not(:disabled)');
  await button(card, 'Latest').click();
  await cells.first().waitFor();
  assert.deepEqual(await measure.getByRole('button').allTextContents(), measureNames);
  assert.match(hash(page), /e.type=calendar/);
  assert.equal(await page.getByRole('button', { name: 'Primary Dimension', exact: true }).count(), 0);

  const monthHeights = new Map();
  for (const width of [1280, 320]) {
    await resizeExplorer(width);
    await checkMeasure(width === 1280);
    monthHeights.set(width, (await card.boundingBox()).height);
    const { chartFits, keyBottomGap } = await card.locator('.activity-calendar-days').evaluate(grid => {
      const body = grid.closest('.activity-calendar-body');
      const bounds = body.getBoundingClientRect();
      const { left, right, top, bottom, height } = grid.getBoundingClientRect();
      const ramp = grid.querySelector('.activity-calendar-ramp').getBoundingClientRect();
      return {
        chartFits: height >= 132 && left >= bounds.left && right <= bounds.right
          && top >= bounds.top && bottom <= bounds.bottom && body.scrollWidth <= body.clientWidth + 1
          && document.documentElement.scrollWidth <= window.innerWidth,
        keyBottomGap: bottom - ramp.bottom,
      };
    });
    assert.ok(chartFits, `Calendar fits its grid at ${width}px`);
    assert.ok(keyBottomGap >= 0 && keyBottomGap <= 18,
      `The key sits ${keyBottomGap}px above the grid bottom at ${width}px`);
    const fill = await cells.locator('strong').first().evaluate(label =>
      getComputedStyle(label.parentElement).backgroundColor);
    assert.notEqual(fill, 'rgba(0, 0, 0, 0)', `An active day has a visible fill at ${width}px`);
  }

  const breadcrumb = card.getByRole('navigation', { name: 'Calendar periods' });
  await breadcrumb.getByRole('button', { name: 'Decades' }).click();
  await checkPng('all');
  await card.locator('.activity-calendar-periods button').last().click();
  await card.locator('.activity-calendar-periods button:not(:disabled)').last().click();
  const year = card.locator('.activity-calendar-periods');
  const checkYear = () => year.evaluate(grid => {
    const cells = Array.from(grid.children, cell => cell.getBoundingClientRect());
    const columns = new Set(cells.map(cell => Math.round(cell.left)));
    const rows = new Set(cells.map(cell => Math.round(cell.top)));
    return { columns: columns.size, rows: rows.size };
  });
  assert.equal(await year.locator('button').count(), 12);
  for (const width of [320, 1280]) {
    await resizeExplorer(width);
    assert.deepEqual(await checkYear(), { columns: 4, rows: 3 });
    await checkHeight(440);
    assert.equal((await card.boundingBox()).height, monthHeights.get(width));
  }
  await card.getByRole('button', { name: 'View Activity Calendar full screen' }).click();
  assert.deepEqual(await checkYear(), { columns: 4, rows: 3 });
  assert.ok((await year.boundingBox()).height > 540, 'The year plot expands with the fullscreen card');
  await button(card, 'Exit full screen for Activity Calendar').click();
  await button(card, 'View Activity Calendar full screen').waitFor();
  await resizeExplorer(320);
  await card.getByRole('button', { name: 'Latest', exact: true }).click();
  await cells.first().waitFor();
  const month = new URLSearchParams(hash(page).split('?')[1]).get('e.period');
  const monthlyCsv = await download(csv);
  assert.equal(monthlyCsv.name, `lrstat-calendar-captures-${month}.csv`);
  assert.match(monthlyCsv.bytes.toString(), new RegExp(
    `^Period,Measure,Count,Granularity,Clock\\r\\n${month}-\\d{2},Captures,\\d+,day,camera-local`,
  ));
  await checkPng(month);

  const hours = card.locator('.activity-calendar-hours canvas').first();
  const active = card.locator('.activity-calendar-days button').filter({ has: page.locator('strong') }).first();
  const monthCardHeight = (await card.boundingBox()).height;
  await active.press('Enter');
  await hours.waitFor();
  assert.equal(await card.locator('details').count(), 0);
  await checkHeight(440);
  assert.equal((await card.boundingBox()).height, monthCardHeight);
  assert.ok((await hours.boundingBox()).height >= 170, 'The hour plot leaves room for the axes and legend');
  await card.getByRole('heading', { level: 4 }).and(page.locator(':focus')).waitFor();
  const period = new URLSearchParams(hash(page).split('?')[1]).get('e.period');
  assert.match(period, /^\d{4}-\d{2}-\d{2}$/);
  await checkPng(period);
  for (const name of measureNames) {
    const option = button(measure, name);
    await option.press('Enter');
    await card.getByText('Loading activity…', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await option.getAttribute('aria-pressed'), 'true');
    assert.equal(await option.evaluate(button => button === document.activeElement), true);
    assert.equal(new URLSearchParams(hash(page).split('?')[1]).get('e.period'), period);
    assert.equal(await card.getByRole('alert').count(), 0);
  }
  const exportCsv = await download(csv);
  assert.equal(exportCsv.name, `lrstat-calendar-exports-${period}.csv`);
  assert.match(exportCsv.bytes.toString(), new RegExp(
    `^Period,Measure,Count,Granularity,Clock\\r\\n${period}T00:00:00Z,Exports,\\d+,hour,UTC`,
  ));
  await button(measure, 'Captures').click();
  await page.reload();
  await hours.waitFor();
  await page.getByRole('textbox', { name: 'Card title' }).fill(boardTitle);
  await saveFirstChart(page, boardTitle);
  await openDashboard(page, 'My charts');
  await boardCard.waitFor();
  await hours.waitFor();
  await checkMeasure(false);
  await checkHeight(340);
  await page.setViewportSize({ width: 1280, height: 844 });
  await breadcrumb.getByRole('button', { name: period.slice(0, 4), exact: true }).click();
  assert.deepEqual(await checkYear(), { columns: 4, rows: 3 });
  await checkHeight(340);
  await button(page, 'Edit layout').click();
  const layout = page.getByRole('group', { name: `Layout for ${boardTitle}` });
  await button(layout, `Switch ${boardTitle} to full height`).click();
  await button(layout, `Switch ${boardTitle} to 1/2 height`).waitFor();
  await button(page, 'Done editing').click();
  assert.deepEqual(await checkYear(), { columns: 4, rows: 3 });
  await checkHeight(700);
  await card.getByRole('button', { name: 'Latest', exact: true }).click();
  await card.locator('.activity-calendar-days button').filter({ has: page.locator('strong') }).first().click();
  await hours.waitFor();
  await checkHeight(700);
  assert.ok((await hours.boundingBox()).height >= 550, 'The hour plot expands on a full-height Board card');
  await clickChartAction(card, `Open ${boardTitle} in Chart Explorer`);
  await hours.waitFor();
  assert.match(hash(page), new RegExp(`e.period=${period}`));
  await checkHeight(440);
});

test('Explorer Calendar applies or clears just the displayed capture period from the funnel', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=calendar&e.period=2024-01&country=Italy');
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const filter = card.getByRole('button', { name: /^(Filter to|Clear .+ capture filter)/ });
  const periods = card.getByRole('navigation', { name: 'Calendar periods' });
  const january5 = card.getByRole('button', { name: /January 5, 2024, 1 photo/ });
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  await card.locator('.activity-calendar-days').waitFor();
  assert.equal(await filter.getAttribute('title'), 'Filter to January 2024');
  assert.equal(await filter.innerText(), '');
  const background = () => filter.evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(await background(), 'rgba(0, 0, 0, 0)');
  await filter.hover();
  assert.notEqual(await background(), 'rgba(0, 0, 0, 0)');
  await filter.click();
  assert.equal(params().get('d'), '2024-01-01..2024-01-31');
  assert.equal(await filter.getAttribute('aria-pressed'), 'true');
  assert.equal(await filter.getAttribute('title'), 'Clear January 2024 capture filter');
  const appearance = () => filter.evaluate(el => {
    const { color, backgroundColor, borderTopColor } = getComputedStyle(el);
    return { color, backgroundColor, borderTopColor };
  });
  await filter.hover();
  const pressed = await appearance();
  assert.equal(pressed.color, await button(card, 'Captures').evaluate(el => getComputedStyle(el).color));
  assert.notEqual(pressed.backgroundColor, 'rgba(0, 0, 0, 0)');
  await page.mouse.move(2, 2);
  assert.deepEqual(await appearance(), pressed);
  await january5.click();
  await card.locator('.activity-calendar-hours').waitFor();
  assert.equal(await filter.getAttribute('aria-pressed'), 'false');
  await filter.press('Enter');
  assert.equal(params().get('d'), '2024-01-05');
  await button(card, 'Undo capture date change').click();
  assert.equal(params().get('d'), '2024-01-01..2024-01-31');
  await periods.getByRole('heading', { name: 'January 2024', exact: true }).waitFor();
  await january5.click();
  await filter.and(page.locator('[aria-disabled="false"]')).waitFor();
  await filter.press('Enter');
  assert.equal(params().get('d'), '2024-01-05');
  await filter.press('Enter');
  assert.equal(params().has('d'), false);
  await periods.getByRole('heading', { name: 'Decades', exact: true }).waitFor();
  assert.equal(await button(card, 'Open a period to filter captures').getAttribute('aria-pressed'), 'false');
  assert.equal(params().get('country'), 'Italy');
  await page.setViewportSize({ width: 320, height: 844 });
  await card.getByRole('button', { name: /^2020s, / }).click();
  await card.getByRole('button', { name: /^2024, / }).click();
  await card.getByRole('button', { name: /^January 2024, / }).click();
  await filter.press('Enter');
  await january5.click();
  await filter.and(page.locator('[aria-disabled="false"]')).waitFor();
  await filter.press('Enter');
  const undo = button(card, 'Undo capture date change');
  await undo.waitFor();
  const location = card.locator('.activity-calendar-location');
  assert.equal(await location.evaluate(group => {
    const heading = group.querySelector('h4').getBoundingClientRect();
    const [funnel, undo] = [...group.querySelectorAll(':scope > button')].map(button => button.getBoundingClientRect());
    return funnel.left >= heading.right && funnel.top <= heading.top && funnel.bottom >= heading.bottom &&
      undo.left >= funnel.right && undo.top === funnel.top && undo.right <= group.getBoundingClientRect().right + 1;
  }), true);
  await undo.click();
  // The filters above the card can finish reflowing after the resize.
  // Check that removing the funnel leaves each button in place on the card.
  const positions = () => card.getByRole('group', { name: 'Activity', exact: true }).evaluate(group => {
    const bounds = group.closest('.activity-calendar-card').getBoundingClientRect();
    return Array.from(group.querySelectorAll('button'), el => {
      const rect = el.getBoundingClientRect();
      return [rect.left - bounds.left, rect.top - bounds.top];
    });
  });
  const original = await positions();
  for (const measure of ['Edits', 'Exports']) {
    await button(card, measure).click();
    assert.equal(await filter.count(), 0);
    assert.deepEqual(await positions(), original);
  }
});

test('Explorer Calendar fills decade rows and fits large counts on a phone', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table');
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    duckdbEngine.queryActivityCalendar = async () => [1970, 1980, 1990, 2000, 2010, 2020].flatMap(year => [
      { date: `${year}-01-01`, hour: null, count: 74_298, catalog_count: 74_298 },
      { date: `${year + 1}-01-01`, hour: null, count: 74_298, catalog_count: 74_298 },
    ]);
  });
  await button(page, 'Chart Type').click();
  await page.getByPlaceholder('Search chart types...').fill('calendar');
  await page.getByRole('option', { name: 'Calendar', exact: true }).click();
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const grid = card.locator('.activity-calendar-periods');
  for (const [width, expectedRows] of [[1280, [3, 3]], [320, [2, 2, 2]]]) {
    await page.setViewportSize({ width, height: 844 });
    const result = await grid.evaluate(plot => {
      const rows = new Map();
      const bounds = plot.getBoundingClientRect();
      for (const cell of plot.children) {
        const rect = cell.getBoundingClientRect();
        const group = rows.get(Math.round(rect.top)) ?? [];
        group.push(rect);
        rows.set(Math.round(rect.top), group);
      }
      return {
        rows: [...rows.values()].map(row => row.length),
        fullWidth: [...rows.values()].every(row => Math.abs(row.at(-1).right - bounds.right) <= 1),
        countsFit: [...plot.querySelectorAll('strong')].every(count => count.scrollWidth <= count.clientWidth),
      };
    });
    assert.deepEqual(result, { rows: expectedRows, fullWidth: true, countsFit: true });
  }
  await grid.getByRole('button', { name: /^2020s,/ }).click();
  assert.ok(await grid.locator('button strong').evaluateAll(counts =>
    counts.length === 2 && counts.every(count => count.scrollWidth <= count.clientWidth)),
  'Five-digit year counts fit at 320px');
});

test('a narrow hourly Calendar PNG includes every legend page and preserves the live selection', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table');
  await page.setViewportSize({ width: 320, height: 800 });
  const day = '2024-06-14';
  const labels = Array.from({ length: 10 }, (_, i) => `Field Camera Model ${i + 1}`);
  await button(page, 'Chart Type').waitFor();
  await page.evaluate(async ({ day, labels }) => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    duckdbEngine.queryActivityCalendar = async (_metric, _filters, selectedDay) => selectedDay
      ? [{ date: day, hour: 10, count: labels.length, catalog_count: labels.length },
        { date: day, hour: null, count: 1, catalog_count: 1 }]
      : [{ date: day, hour: null, count: labels.length + 1, catalog_count: labels.length + 1 }];
    duckdbEngine.queryActivityCalendarBreakdown = async () => [
      ...labels.map(label => ({ cell: '10:00', label, count: 1 })),
      { cell: 'Unknown hour', label: labels[0], count: 1 },
    ];
    location.hash = `#/explorer?sample=1&e.type=calendar&e.period=${day}`;
  }, { day, labels });
  const calendar = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const chart = calendar.locator('.activity-calendar-hours .chart-host');
  const next = button(calendar, 'Next legend page');
  const previous = button(calendar, 'Previous legend page');
  await next.waitFor();
  const toggle = name => chart.evaluate(async (host, series) => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    echarts.getInstanceByDom(host).dispatchAction({ type: 'legendToggleSelect', name: series });
  }, name);
  const download = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), clickChartAction(calendar, 'Save Activity Calendar screenshot as PNG')]);
    assert.equal(file.suggestedFilename(), `lrstat-calendar-captures-${day}.png`);
    return readFile(await file.path());
  };
  const visible = await download();
  await toggle(labels[0]);
  await page.evaluate(() => {
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    window.hourlyPngText = [];
    CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
      if (!this.canvas.isConnected) window.hourlyPngText.push(text);
      fillText.call(this, text, ...rest);
    };
  });
  const firstPage = await download();
  const labelsDrawn = await page.evaluate(() => window.hourlyPngText);
  for (const name of labels) assert.ok(labelsDrawn.includes(name), name);
  assert.ok(labelsDrawn.some(text => text.includes('June 14, 2024')));
  assert.ok(labelsDrawn.some(text => text.includes('unknown hour')));
  assert.equal(firstPage.equals(visible), false, 'The PNG honors a hidden series');
  await next.click();
  assert.ok((await download()).equals(firstPage), 'The complete PNG is independent of the live legend page');
  await previous.click();
  await toggle(labels[0]);
  assert.ok((await download()).equals(visible), 'Closing export leaves the live selection and pager intact');
});

test('Explorer Calendar links its color scale to the hovered count even without a breakdown', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button(page, 'Chart Type').waitFor();
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    // A skewed distribution makes the difference between adaptive and linear visible.
    duckdbEngine.queryActivityCalendar = async () => [11, 23, 500].map((count, i) => ({
      date: `2024-0${i + 1}-01`, hour: null, count, catalog_count: count,
    }));
    location.hash = '#/explorer?sample=1&e.type=calendar&e.period=2024&e.by=none';
  });
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const cell = card.locator('.activity-calendar-periods button').first();
  const ramp = card.locator('.activity-calendar-key .activity-calendar-ramp');
  const indicator = card.locator('.activity-calendar-indicator');
  const tooltip = page.getByRole('tooltip');
  // Keep the first cell's pending hide timer on the same clock as re-entry.
  await page.clock.install();
  await cell.hover({ position: { x: 12, y: 20 } });
  await indicator.filter({ hasText: /^11$/ }).waitFor();
  await tooltip.filter({ hasText: /11 photos/ }).waitFor();
  assert.equal(await cell.getAttribute('title'), null);
  const startX = (await tooltip.boundingBox()).x;
  await cell.hover({ position: { x: 72, y: 20 } });
  await page.waitForFunction(x => document.querySelector('[role="tooltip"]')?.getBoundingClientRect().x > x + 25, startX);

  const { width, height } = await ramp.boundingBox();
  await ramp.hover({ position: { x: width - 1, y: height / 2 } });
  const highlighted = card.locator('.activity-calendar-cell[data-highlighted="true"]');
  await highlighted.first().waitFor();
  assert.deepEqual(await highlighted.locator('strong').allTextContents(), ['500']);
  const shadowDuration = () => highlighted.evaluate(cell => {
    const style = getComputedStyle(cell);
    return style.transitionProperty.includes('box-shadow') ? style.transitionDuration : '0s';
  });
  assert.equal(await shadowDuration(), '0.3s');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await shadowDuration(), '0s');
  await tooltip.waitFor({ state: 'hidden' });
  await page.mouse.move(2, 2);
  await highlighted.waitFor({ state: 'hidden' });
  await indicator.waitFor({ state: 'hidden' });

  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await cell.hover();
  await tooltip.filter({ hasText: /11 photos/ }).waitFor();
  const cellBounds = await cell.boundingBox();
  await page.mouse.move(2, 2);
  assert.equal(await cell.evaluate(el => el.matches(':hover')), false);
  await page.mouse.move(cellBounds.x + cellBounds.width / 2, cellBounds.y + cellBounds.height / 2);
  assert.equal(await cell.evaluate(el => el.matches(':hover')), true);
  await page.clock.fastForward(180);
  assert.equal(await tooltip.isVisible(), true);
  const adjacent = card.locator('.activity-calendar-periods button').nth(1);
  await adjacent.hover();
  await tooltip.filter({ hasText: /23 photos/ }).waitFor();
  await page.mouse.move(2, 2);
  await page.clock.fastForward(180);
  await tooltip.waitFor({ state: 'hidden' });
  await page.clock.resume();

  const scale = page.getByRole('group', { name: 'Color scaling mode' });
  const fill = () => cell.evaluate(el => getComputedStyle(el).backgroundColor);
  const adaptive = await fill();
  await button(scale, 'Linear').click();
  assert.match(hash(page), /e\.scale=linear/);
  assert.notEqual(await fill(), adaptive);
  await button(scale, 'Adaptive').click();
  assert.doesNotMatch(hash(page), /e\.scale=/);
  assert.equal(await fill(), adaptive);

  // History can replace the scale without a pointerleave on the original ramp.
  await ramp.hover();
  await indicator.waitFor();
  await page.evaluate(() => { location.hash = '#/explorer?sample=1&e.type=calendar&e.period=2024-01&e.by=none'; });
  await card.locator('.activity-calendar-days').waitFor();
  await indicator.waitFor({ state: 'hidden' });
});

test('Calendar fullscreen closes on Escape without first previewing a tile under the cursor', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=calendar&e.period=all');
  await page.setViewportSize({ width: 1440, height: 800 });
  const calendar = page.locator('.activity-calendar-card');
  const decade = calendar.getByRole('button', { name: '2020s, 3,119 photos' });
  await decade.waitFor();
  const expand = button(calendar, 'View Activity Calendar full screen');
  const exit = button(calendar, 'Exit full screen for Activity Calendar');
  await expand.click();
  await exit.and(page.locator(':focus')).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.keyboard.press('Escape');
  await expand.and(page.locator(':focus')).waitFor();

  await decade.click();
  const year = calendar.getByRole('button', { name: /^2024, [\d,]+ photos$/ });
  await year.waitFor();
  await expand.click();
  await page.keyboard.press('Tab');
  await year.focus();
  const tooltip = page.getByRole('tooltip');
  await tooltip.waitFor();
  await page.keyboard.press('Escape');
  await tooltip.waitFor({ state: 'hidden' });
  await exit.waitFor();
  await page.keyboard.press('Escape');
  await expand.and(page.locator(':focus')).waitFor();
});

test('Explorer Calendar shows selection breakdowns on hover and focus and saves them to the Board', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=calendar&e.period=2019-06');
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const firstActive = () => card.locator('.activity-calendar-days button').filter({ has: page.locator('strong') }).first();
  const tooltip = page.getByRole('tooltip');
  const cell = firstActive();
  await cell.hover();
  await tooltip.getByText('Camera Model', { exact: true }).waitFor();
  await tooltip.locator('dd').first().waitFor();
  assert.equal(await cell.getAttribute('title'), null);
  const count = text => Number(text.replaceAll(',', ''));
  const sum = values => values.reduce((total, value) => total + count(value), 0);
  assert.equal(sum(await tooltip.locator('dd').allTextContents()), count(await cell.locator('strong').innerText()));

  await page.mouse.move(2, 2);
  await tooltip.waitFor({ state: 'hidden' });
  await cell.focus();
  await tooltip.getByText('Camera Model', { exact: true }).waitFor();
  assert.equal(await cell.getAttribute('aria-describedby'), await tooltip.getAttribute('id'));
  await page.keyboard.press('Escape');
  await tooltip.waitFor({ state: 'hidden' });
  await cell.and(page.locator(':focus')).waitFor();

  const settings = [
    ['Develop', 'Camera Brand'],
    ['Exports', 'Camera Model'],
    ['Captures', 'Country'],
  ];
  const checkSettings = async () => {
    await button(page, 'Captures breakdown').waitFor();
    const params = new URLSearchParams(hash(page).split('?')[1]);
    assert.equal(params.get('e.by.captures'), 'country');
    assert.equal(params.get('e.by.develop'), 'camera_brand');
    assert.equal(params.get('e.by.exports'), 'camera');
    for (const [activity, dimension] of settings) {
      assert.equal((await button(page, activity + ' breakdown').innerText()).trim(), dimension);
    }
  };
  for (const [activity, dimension] of settings) {
    await button(page, activity + ' breakdown').click();
    await page.getByPlaceholder('Search breakdown dimensions...').fill(dimension);
    await page.getByRole('option', { name: dimension, exact: true }).click();
  }
  await page.waitForURL(/e\.by\.captures=country/);
  await page.reload();
  await checkSettings();
  await cell.hover();
  await tooltip.getByText('Country', { exact: true }).waitFor();
  await tooltip.locator('dd').first().waitFor();
  const countries = await tooltip.locator('dt').allTextContents();
  await cell.press('Enter');
  await tooltip.waitFor({ state: 'hidden' });
  const accessible = card.getByRole('table', { name: 'Country by hour' });
  await accessible.waitFor({ state: 'attached' });
  const bars = await readCalendarBars(card);
  assert.deepEqual(bars.series.map(s => s.name).sort(), countries.sort());
  assert.deepEqual(bars.legend.sort(), countries);
  await saveFirstChart(page, 'Activity Calendar');
  await openDashboard(page, 'My charts');
  await accessible.waitFor({ state: 'attached' });
  assert.deepEqual(await readCalendarBars(card), bars);
  await clickChartAction(card, 'Open Activity Calendar in Chart Explorer');
  await checkSettings();
});

test('Explorer Calendar offers the bar chart breakdowns and drills into focal length ranges', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=bar');
  const subjects = page.getByRole('group', { name: 'Explore by', exact: true });
  const dimensions = async name => {
    await button(page, name).click();
    const options = page.getByRole('listbox', { name, exact: true }).getByRole('option');
    await options.first().waitFor();
    const labels = await options.allTextContents();
    await page.keyboard.press('Escape');
    return labels;
  };
  const barOptions = new Map();
  for (const activity of ['Captures', 'Develop', 'Exports']) {
    await button(subjects, activity).click();
    barOptions.set(activity, await dimensions('Breakdown'));
  }
  await page.goto(app.origin + '/#/explorer?sample=1&e.type=calendar&e.period=2025-01');
  for (const [activity, expected] of barOptions) {
    assert.deepEqual(await dimensions(activity + ' breakdown'), expected);
  }
  await button(page, 'Captures breakdown').click();
  await page.getByPlaceholder('Search breakdown dimensions...').fill('focal length range');
  await page.getByRole('option', { name: 'Focal Length (Actual)', exact: true }).waitFor();
  await page.getByRole('option', { name: 'Focal Length (35mm)', exact: true }).click();
  await page.waitForURL(/e\.by\.captures=focal_length_35mm_bucket/);
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const day = card.getByRole('button', { name: /January 14, 2025, 6 photos/ });
  await day.hover();
  const tooltip = page.getByRole('tooltip');
  await tooltip.getByText('Focal Length (35mm)', { exact: true }).waitFor();
  await tooltip.getByText('35–49 mm', { exact: true }).waitFor();
  const groups = await tooltip.locator('dl > div').evaluateAll(rows =>
    Object.fromEntries(rows.map(row => [row.querySelector('dt').textContent, Number(row.querySelector('dd').textContent)])));
  await day.press('Enter');
  const { series, legend } = await readCalendarBars(card);
  assert.deepEqual(legend, ['25–34 mm', '35–49 mm', '50–69 mm', '70–99 mm', '151–200 mm']);
  assert.deepEqual(Object.fromEntries(series.map(s => [s.name, s.data.reduce((a, b) => a + b, 0)])), groups);
});

test('Explorer Calendar stacks Develop actions by tool and keeps the same totals without a breakdown', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=calendar&e.activity=develop&e.period=2019-06-26');
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const { hours, series, legend } = await readCalendarBars(card);
  assert.deepEqual(hours, Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0') + ':00'));
  assert.ok(series.every(s => s.type === 'bar' && s.stack === 'total'));
  assert.deepEqual(legend, series.map(s => s.name));
  assert.deepEqual(legend.sort(), ['Contrast', 'Exposure', 'Highlights', 'Sharpening', 'Texture', 'White Balance']);
  const totals = hours.map((_, hour) => series.reduce((sum, s) => sum + s.data[hour], 0));
  assert.deepEqual(totals, hours.map((_, h) => ({ 18: 2, 19: 9 })[h] ?? 0));
  await card.locator('.activity-calendar-hours .chart-host').evaluate(async host => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    echarts.getInstanceByDom(host).dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: 19 });
  });
  const tooltip = card.locator('.chart-axis-tooltip');
  await tooltip.getByText('19:00', { exact: true }).waitFor();
  assert.match(await tooltip.innerText(), /Total\s*9/);
  await button(page, 'Develop breakdown').click();
  await page.getByRole('option', { name: 'None (Single Series)', exact: true }).click();
  const plain = await readCalendarBars(card);
  assert.equal(plain.series.length, 1);
  assert.deepEqual(plain.series[0].data, totals);
  assert.deepEqual(plain.legend, []);
});

test('Explorer Calendar uses the default breakdown for each activity', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=calendar&e.period=2019-06');
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  await button(card, 'Edits').click();
  const day = card.getByRole('button', { name: /June 26, 2019, 11 Develop actions/ });
  await day.hover();
  const tooltip = page.getByRole('tooltip');
  await tooltip.getByText('Develop Tool', { exact: true }).waitFor();
  await tooltip.getByText('Exposure', { exact: true }).waitFor();
  for (const [tool, count] of [['Exposure', '4'], ['Texture', '2']]) {
    const row = tooltip.locator('dl > div').filter({ has: page.getByText(tool, { exact: true }) });
    assert.equal(await row.locator('dd').textContent(), count);
  }
  const active = card.locator('.activity-calendar-days button').filter({ has: page.locator('strong') }).first();
  for (const [activity, dimension] of [['Exports', 'Capture Year'], ['Captures', 'Camera Model']]) {
    await button(card, activity).click();
    await active.hover();
    await tooltip.getByText(dimension, { exact: true }).waitFor();
    await tooltip.locator('dd').first().waitFor();
  }
  for (const [activity, dimension] of [['Captures', 'Camera Model'], ['Develop', 'Develop Tool'], ['Exports', 'Capture Year']]) {
    assert.equal((await button(page, activity + ' breakdown').innerText()).trim(), dimension);
  }
  assert.doesNotMatch(hash(page), /e\.by/);
});

test('Explorer subjects keep the preset search and capture selection on phones', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=gps_clusters&y=2020', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 820 });
  const subjects = page.getByRole('group', { name: 'Explore by', exact: true });
  const search = page.getByRole('searchbox', { name: 'Search presets' });
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  await search.fill('clarity');
  await button(page, 'Saved Develop Tools').waitFor();
  await button(page, 'Develop Tools by Edit Year').waitFor();
  await button(subjects, 'Develop').tap();
  assert.equal(await search.inputValue(), 'clarity');
  await button(page, 'Saved Develop Tools').waitFor();
  assert.equal(params().get('e.m'), 'develop_actions');
  assert.equal(params().get('e.type'), 'line');
  assert.equal(params().get('y'), '2020');

  await button(page, 'Chart Type').tap();
  await page.getByRole('option', { name: 'Calendar', exact: true }).waitFor();
  assert.equal(await page.getByRole('option', { name: 'GPS Clusters', exact: true }).count(), 0);
  await page.getByRole('option', { name: 'Calendar', exact: true }).tap();
  const calendar = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  await calendar.getByRole('button', { name: 'Edits', pressed: true }).waitFor();
  const presets = button(page, 'Quick Presets');
  await presets.tap();
  await button(calendar, 'Exports').tap();
  await subjects.getByRole('button', { name: 'Exports', pressed: true }).waitFor();
  assert.equal(await presets.getAttribute('aria-expanded'), 'false');
  assert.equal(params().get('e.activity'), 'exports');
  assert.equal(await subjects.evaluate(group => group.scrollWidth <= group.clientWidth), true);

  await presets.tap();
  assert.equal(await search.inputValue(), 'clarity');
  await search.fill('captures world map locations');
  const locations = button(page, 'Photo Locations');
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  await locations.tap();
  await button(dialog, 'Keep editing').tap();
  assert.equal(params().get('e.activity'), 'exports');
  await locations.tap();
  await button(dialog, 'Load preset').tap();
  await subjects.getByRole('button', { name: 'Captures', pressed: true }).waitFor();
  assert.equal(await locations.getAttribute('aria-pressed'), 'true');
  assert.equal(params().get('e.type'), 'world_map');
  assert.equal(params().get('y'), '2020');
});

test('Explorer keeps saved tools tied to the scan when counting dated activity', async t => {
  const page = await start(t, '#/explorer?sample=1');
  await selectPreset(page, 'Saved Develop Tools');
  await page.getByRole('tab', { name: 'By Year', exact: true }).click();
  const preview = page.locator('.explorer-preview');
  await preview.getByText(/Grouped by capture year/).waitFor();
  const subjects = page.getByRole('group', { name: 'Explore by', exact: true });
  for (const [name, axis] of [['Develop', 'Edit'], ['Exports', 'Export']]) {
    await button(subjects, name).click();
    await preview.getByRole('heading', { name: new RegExp(axis + ' Year') }).waitFor();
    await preview.getByText(/Date filters use capture dates · Each event counts once per tool saved at scan time/).waitFor();
    assert.doesNotMatch(await preview.innerText(), /Grouped by capture year/);
    await page.locator('.explorer-settings').getByRole('tab', { name: 'By Year', selected: true }).waitFor();
    await page.locator('.explorer-settings').getByRole('tab', { name: 'All Tools' }).waitFor();
  }
});


test('Explorer Exports by Year counts repeat exports and switches between subjects', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const captureDraft = hash(page);
  const subjects = page.getByRole('group', { name: 'Explore by', exact: true });
  await button(subjects, 'Exports').click();
  await page.getByRole('button', { name: 'Exports by Year', exact: true, pressed: true }).waitFor();
  const heading = name => page.getByRole('heading', { name, exact: true });
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  const selected = name => subjects.getByRole('button', { name, exact: true, pressed: true }).waitFor();
  const switchSubject = async name => {
    await button(subjects, name).click();
    await selected(name);
  };
  await selected('Exports');
  await heading('Exports by Export Year (UTC)').waitFor();
  assert.equal(params().get('e.type'), 'bar');
  assert.equal(params().get('e.m'), 'export_events');

  // The 113 exports in 2019 use the year of each event. The 146 exports
  // associated with 2019 captures include later archive deliveries.
  const { years, series } = await readExplorerYearSeries(page, 1);
  assert.deepEqual(years, ['2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026']);
  assert.deepEqual(series[0].data, [113, 104, 139, 193, 238, 288, 268, 174]);
  await clickChartAction(previewChart(page), 'Show underlying data table');
  const table = page.getByRole('region', { name: 'Underlying data' }).getByRole('table');
  await table.getByRole('columnheader', { name: 'Export Year (UTC)', exact: true }).waitFor();
  await table.getByRole('columnheader', { name: 'Exports', exact: true }).waitFor();
  const rows = await table.locator('tbody tr').evaluateAll(rows => rows.map(row =>
    [row.cells[0].textContent, row.cells[row.cells.length - 1].textContent]));
  assert.deepEqual(rows, years.map((year, index) => [year, String(series[0].data[index])]));

  await switchSubject('Develop');
  await table.getByRole('columnheader', { name: 'Edit Year (UTC)', exact: true }).waitFor();
  await chooseTools(page, 'Exposure');
  await heading('Exposure Actions by Edit Year (UTC)').waitFor();
  assert.equal(params().get('e.tool'), 'exposure');

  await switchSubject('Exports');
  await heading('Exports by Export Year (UTC)').waitFor();
  await toolPicker(page).waitFor({ state: 'hidden' });
  assert.equal(params().has('e.tool'), false);
  assert.deepEqual(await readExplorerYearSeries(page, 1), { years, series });

  await switchSubject('Develop');
  await heading('Exposure Actions by Edit Year (UTC)').waitFor();
  assert.equal(params().get('e.tool'), 'exposure');
  await switchSubject('Captures');
  assert.equal(params().has('e.tool'), false);
  assert.equal(hash(page), captureDraft);
  await button(page, 'Chart Type').click();
  await page.getByRole('option', { name: 'Bar (Vertical)', exact: true }).click();
  await button(page, 'Breakdown').click();
  await page.getByRole('option', { name: 'None (Single Series)', exact: true }).click();
  await heading('Photo Count by Year').waitFor();
  await table.getByRole('columnheader', { name: 'Year', exact: true }).waitFor();
  const captures = await readExplorerYearSeries(page, 1);
  assert.deepEqual(captures.years, years);
  assert.deepEqual(captures.series[0].data, [296, 254, 357, 444, 532, 589, 562, 381]);
});

test('Explorer Develop Tools by Edit Year isolates one tool by its UTC edit year', async t => {
  const page = await start(t, '#/explorer?sample=1');
  await button(page.getByRole('group', { name: 'Explore by', exact: true }), 'Develop').click();
  await selectPreset(page, 'Develop Tools by Edit Year');
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params().get('e.by'), 'develop_tool');
  assert.equal(params().get('e.m'), 'develop_actions');
  const breakdown = await readExplorerYearSeries(page, 11);
  const exposure = [212, 204, 249, 308, 468, 462, 587, 314];
  assert.deepEqual(breakdown.years, ['2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026']);
  assert.deepEqual(breakdown.series.find(series => series.name === 'Exposure')?.data, exposure);

  await chooseTools(page, 'Exposure');
  const heading = page.getByRole('heading', { name: 'Exposure Actions by Edit Year (UTC)', exact: true });
  await heading.waitFor();
  assert.equal(params().get('e.tool'), 'exposure');
  assert.equal(params().get('e.by'), 'none');
  const singleTool = await readExplorerYearSeries(page, 1);
  assert.deepEqual(singleTool.years, breakdown.years);
  assert.deepEqual(singleTool.series[0].data, exposure);
  await page.reload();
  await heading.waitFor();
  assert.deepEqual(await readExplorerYearSeries(page, 1), singleTool);

  // The 2020 captures have new sessions in several later years.
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('group', { name: 'Years' }).getByRole('button', { name: '2020', exact: true }).click();
  await button(dialog, 'Apply').click();
  assert.equal(params().get('y'), '2020');
  const captures2020 = await readExplorerYearSeries(page, 1);
  assert.deepEqual(captures2020.years, ['2020', '2023', '2024', '2025', '2026']);
  assert.deepEqual(captures2020.series[0].data, [204, 8, 18, 21, 12]);

  await chooseTools(page);
  await page.getByRole('heading', { name: 'Develop Actions by Edit Year (UTC)', exact: true }).waitFor();
  assert.equal(params().has('e.tool'), false);
  const allTools = await readExplorerYearSeries(page, 1);
  assert.deepEqual(allTools.years, captures2020.years);
  assert.deepEqual(allTools.series[0].data, [939, 43, 73, 106, 51]);
});

test('Explorer ranks shoots by total edit time from a preset or custom setup and saves the chart', async t => {
  const page = await start(t, '#/explorer?sample=1&y=2020');
  const subjects = page.getByRole('group', { name: 'Explore by', exact: true });
  const preview = page.locator('.explorer-preview');
  const preset = 'Total Edit Time by Shoot';
  const metric = button(page, 'Metric');
  const editDates = page.getByRole('button', { name: /^Edit dates,/ });
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  const option = label => page.getByRole('option').filter({ has: page.getByText(label, { exact: true }) });
  const choose = async (control, label) => {
    await button(page, control).click();
    await option(label).click();
  };

  await button(subjects, 'Develop').click();
  await selectPreset(page, preset);
  await page.getByRole('button', { name: preset, exact: true, pressed: true }).waitFor();
  await preview.getByRole('heading', { name: preset, exact: true }).waitFor();
  const presetHash = hash(page);
  assert.equal(params().get('e.type'), 'hbar');
  assert.equal(params().get('e.x'), 'shoot_name');
  assert.equal(params().get('e.m'), 'total_edit_seconds');
  assert.equal(params().get('e.sort'), 'metric_desc');
  assert.equal(params().get('y'), '2020');

  await selectPreset(page, 'Develop Actions by Edit Year');
  await editDates.waitFor();
  await toolPicker(page).waitFor();
  await metric.click();
  for (const name of ['Develop Actions', 'Total Edit Time', 'Average Edit Time', 'Median Edit Time']) {
    await option(name).waitFor();
  }
  await option('Total Edit Time').click();
  await editDates.waitFor({ state: 'hidden' });
  await toolPicker(page).waitFor({ state: 'hidden' });
  assert.equal(params().get('y'), '2020');
  const dimension = button(page, 'Primary Dimension');
  assert.equal((await dimension.innerText()).trim(), 'Capture Year');
  await choose('Primary Dimension', 'Edit Year (UTC)');
  assert.equal(params().get('e.x'), 'edit_year');
  assert.equal(params().get('y'), '2020');
  await choose('Primary Dimension', 'Capture Year');
  await preview.getByRole('heading', { name: 'Total Edit Time by Capture Year', exact: true }).waitFor();
  await choose('Chart Type', 'Bar (Horizontal)');
  await choose('Primary Dimension', 'Shoot / Trip Folder');
  await button(page.getByRole('group', { name: 'Category limit mode' }), 'Top N').click();
  await choose('Sort Order', 'Metric Descending');
  assert.equal(hash(page), presetHash);

  await button(subjects, 'Captures').click();
  await button(subjects, 'Develop').click();
  assert.equal(hash(page), presetHash);
  await page.reload();
  assert.equal((await metric.innerText()).trim(), 'Total Edit Time');

  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  t.after(() => core.dispose().catch(() => {}));
  const readRanking = async scope => {
    const result = await page.waitForFunction(({ core: { echarts }, scope }) => {
      const host = document.querySelector(`${scope} .chart-host`);
      const option = host && echarts.getInstanceByDom(host)?.getOption();
      const labels = option?.yAxis?.[0]?.data;
      const series = option?.series?.[0];
      if (host?.style.opacity !== '1' || !labels?.length || series?.type !== 'bar') return false;
      return labels.map((label, index) => [label, series.data[index]?.value ?? series.data[index]]).reverse();
    }, { core, scope });
    const ranking = await result.jsonValue();
    await result.dispose();
    return ranking;
  };
  const ranking = await readRanking('.explorer-preview');
  assert.ok(ranking.length > 1);
  assert.ok(ranking.every(([label, seconds]) => label.startsWith('2020.') && Number.isFinite(seconds) && seconds > 0));
  const values = ranking.map(([, seconds]) => seconds);
  assert.deepEqual(values, [...values].sort((a, b) => b - a));

  await clickChartAction(previewChart(page), 'Show underlying data table');
  await preview.getByRole('columnheader', { name: 'Shoot', exact: true }).waitFor();
  await preview.getByRole('cell', { name: ranking[0][0], exact: true }).waitFor();
  const title = 'Most editing by shoot';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('.custom-board-slot').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await card.waitFor();
  assert.deepEqual(await readRanking('.custom-board-slot'), ranking);
  await clickChartAction(card, `Open ${title} in Chart Explorer`);
  assert.equal(params().get('e.m'), 'total_edit_seconds');
  await choose('Metric', 'Develop Actions');
  await editDates.waitFor();
  await toolPicker(page).waitFor();
  assert.equal(params().get('e.m'), 'develop_actions');
  assert.equal(params().get('e.x'), 'shoot_name');
});

test('Explorer preserves the flag preset title when switching between Captures and Develop views', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const title = 'Develop Intensity by Flag';
  const labels = ['Tool Actions', 'Median · 1 min gap', 'Median · 2 min gap', 'Median · 5 min gap'];
  const subjects = page.getByRole('group', { name: 'Explore by', exact: true });
  const editor = page.getByRole('tablist', { name: 'Edit view', exact: true });
  const preset = page.locator('.preset-list').getByRole('button', { name: title, exact: true, pressed: true });
  const titleInput = page.getByRole('textbox', { name: 'Card title', exact: true });
  const verifyView = async index => {
    await editor.getByRole('tab', { name: labels[index], exact: true, selected: true }).waitFor();
    await subjects.getByRole('button', { name: index === 0 ? 'Captures' : 'Develop', exact: true, pressed: true }).waitFor();
    await preset.waitFor();
    assert.equal(await titleInput.getAttribute('placeholder'), title);
  };
  await selectPreset(page, title);
  await verifyView(0);
  await editor.getByRole('tab', { name: labels[2], exact: true }).click();
  await verifyView(2);
  await preset.click();
  await verifyView(1);
  await page.goBack();
  await verifyView(2);
  await page.goForward();
  await verifyView(1);
  for (const index of [0, 2, 3]) {
    await editor.getByRole('tab', { name: labels[index], exact: true }).click();
    await verifyView(index);
  }

  assert.equal(await titleInput.inputValue(), '');
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('.custom-board-slot').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await selectedChartView(card, labels[3]).waitFor();
  assert.deepEqual(await chartViewLabels(card), labels);
  await clickChartAction(card, `Open ${title} in Chart Explorer`);
  await verifyView(3);
});

test('Explorer compares selected Develop tools in bars and lines and restores the saved selection', async t => {
  const page = await start(t, '#/explorer?sample=1');
  await button(page.getByRole('group', { name: 'Explore by', exact: true }), 'Develop').click();
  await chooseTools(page, 'Contrast', 'Exposure', 'Local Exposure');
  assert.match(hash(page), /e\.tools=contrast,exposure,local_exposure/);
  assert.equal(await page.getByRole('group', { name: 'Series limit mode' }).count(), 0);
  const plot = await readExplorerYearSeries(page, 3);
  assert.deepEqual(plot.series.map(series => series.name).sort(), ['Contrast', 'Exposure', 'Local Exposure']);
  assert.deepEqual(plot.series.find(series => series.name === 'Exposure').data, [212, 204, 249, 308, 468, 462, 587, 314]);

  await button(page, 'Chart Type').click();
  await page.getByRole('listbox', { name: 'Chart Type' }).getByRole('option', { name: 'Line', exact: true }).click();
  assert.deepEqual(await readExplorerYearSeries(page, 3, 'line'), plot);
  await page.getByLabel('Card title').fill('Selected tools over time');
  await saveFirstChart(page, 'Selected tools over time');
  await page.reload();
  await openDashboard(page, 'My charts');
  await clickChartAction(chartCard(page, 'Selected tools over time'), 'Open Selected tools over time in Chart Explorer');
  await page.getByRole('button', { name: 'Develop tools: 3 tools selected' }).waitFor();
  assert.deepEqual(await readExplorerYearSeries(page, 3, 'line'), plot);
});

test('Compare Develop Tools finds recorded names from Captures and exports a median date for each tool', async t => {
  const page = await start(t, '#/explorer?sample=1');
  await page.getByRole('searchbox', { name: 'Search presets' }).fill('compare retouch');
  await button(page, 'Compare Develop Tools').click();
  await chooseTools(page, 'Exposure', 'Retouch');
  const plot = await readExplorerYearSeries(page, 2, 'line');
  assert.deepEqual(plot.series.map(series => series.name).sort(), ['Exposure', 'Retouch']);
  assert.match(await page.getByLabel('Card title').getAttribute('placeholder'), /^Exposure vs Retouch · /);
  assert.ok(await page.locator('#exp-median').isChecked());
  const [file] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(previewChart(page), 'Download underlying data as CSV'),
  ]);
  const csv = await readFile(await file.path(), 'utf8');
  assert.match(csv, /"Exposure",.*,"exposure,retouch",2023-12-01$/m);
  assert.match(csv, /"Retouch",.*,"exposure,retouch",2024-06-12$/m);

  await button(page, 'Breakdown').click();
  await page.getByRole('option', { name: 'Camera Model', exact: true }).click();
  assert.equal(await button(page, 'Breakdown').textContent(), 'Camera Model');
  const byCamera = hash(page);
  await toolPicker(page).click();
  const dialog = page.getByRole('dialog', { name: 'Develop tools', exact: true });
  const exposure = dialog.getByRole('checkbox', { name: 'Exposure', exact: true });
  await exposure.uncheck();
  await exposure.check();
  await button(dialog, 'Apply').click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(hash(page), byCamera);
});

test('Explorer Develop tool picker searches, reviews choices and resets on a small screen', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=line&e.m=develop_actions', { hasTouch: true });
  await page.setViewportSize({ width: 375, height: 630 });
  await toolPicker(page).click();
  const dialog = page.getByRole('dialog', { name: 'Develop tools', exact: true });
  const search = dialog.getByRole('searchbox', { name: 'Search tools' });
  await search.fill('global exposure');
  await dialog.getByRole('checkbox', { name: 'Exposure', exact: true }).check();
  assert.equal(await dialog.getByRole('checkbox', { name: 'Local Exposure', exact: true }).count(), 0);
  await search.fill('contrast');
  await dialog.getByRole('checkbox', { name: 'Contrast', exact: true }).check();
  await button(dialog, 'Selected (2)').click();
  assert.deepEqual(await dialog.getByRole('checkbox', { checked: true }).count(), 2);
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 630 });
    const actions = await dialog.locator('.develop-tool-footer button').evaluateAll(els =>
      els.map(el => { const r = el.getBoundingClientRect(); return [r.left, r.right, r.top + r.height / 2, r.bottom]; }));
    assert.equal(actions.length, 3);
    assert.ok(actions.every(([left, right, center, bottom]) =>
      left >= 0 && right <= width && Math.abs(center - actions[0][2]) <= 1 && bottom <= 630));
  }
  assert.doesNotMatch(hash(page), /e\.tools=/);
  await button(dialog, 'Apply').click();
  await dialog.waitFor({ state: 'hidden' });
  assert.match(hash(page), /e\.tools=contrast,exposure/);
  assert.equal(await toolPicker(page).evaluate(el => el === document.activeElement), true);
  await chooseTools(page);
  assert.doesNotMatch(hash(page), /e\.tools?=/);
  assert.equal(await toolPicker(page).getAttribute('aria-label'), 'Develop tools: All tools');
});

test('Explorer Calendar scrolls long cell details and starts the next cell at the top', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table');
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const days = ['2024-06-14', '2024-06-15'];
    duckdbEngine.queryActivityCalendar = async () => days.map(date => ({
      date, hour: null, count: 20, catalog_count: 20,
    }));
    duckdbEngine.queryActivityCalendarBreakdown = async () => days.flatMap(cell =>
      Array.from({ length: 20 }, (_, i) => ({ cell, label: `Country ${i + 1}`, count: 1 })));
  });
  await button(page, 'Chart Type').click();
  await page.getByPlaceholder('Search chart types...').fill('calendar');
  await page.getByRole('option', { name: 'Calendar', exact: true }).click();
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const first = card.getByRole('button', { name: /June 14, 2024, 20 photos/ });
  const next = card.getByRole('button', { name: /June 15, 2024, 20 photos/ });
  const tooltip = page.getByRole('tooltip');
  await first.hover();
  const list = tooltip.locator('dl');
  await list.waitFor();
  assert.equal(await list.locator('dd').count(), 20);
  await list.hover();
  await page.mouse.wheel(0, 300);
  await page.waitForFunction(() => document.querySelector('[role="tooltip"] dl')?.scrollTop > 0);
  await next.hover();
  await tooltip.getByText(/June 15, 2024/).waitFor();
  assert.equal(await list.evaluate(el => el.scrollTop), 0);
  await next.focus();
  await page.keyboard.press('End');
  assert.ok(await list.evaluate(el => el.scrollTop > 0));
  await page.keyboard.press('Escape');
  await tooltip.waitFor({ state: 'hidden' });
});

test('Explorer Calendar drills on the first tap with a breakdown active', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=calendar&e.period=2019-06&e.by=country', { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  await card.locator('.activity-calendar-days button').filter({ has: page.locator('strong') }).first().tap();
  await card.getByRole('table', { name: 'Country by hour' }).waitFor({ state: 'attached' });
  const bars = await readCalendarBars(card);
  assert.ok(bars.legend.length > 0);
  assert.equal(await page.getByRole('tooltip').count(), 0);
});

test('Explorer clears search before closing and restores the selected highlight', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table');
  const trigger = button(page, 'Chart Type');
  const search = page.getByPlaceholder('Search chart types...');
  const listbox = page.getByRole('listbox', { name: 'Chart Type' });
  const selected = listbox.getByRole('option', { name: 'Data Table', selected: true });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await trigger.press('Enter');
    await search.and(page.locator(':focus')).waitFor();
    assert.equal(await page.locator('#root').evaluate(app => app.inert), width === 390);
    await search.fill('line');
    assert.equal(await selected.count(), 0);
    await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
    assert.equal(await search.inputValue(), 'line');
    await page.keyboard.press('Escape');
    assert.equal(await search.inputValue(), '');
    assert.equal(await search.getAttribute('aria-activedescendant'), await selected.getAttribute('id'));
    const [optionTop, optionBottom, listTop, listBottom] = await selected.evaluate(option => {
      const list = option.closest('[role="listbox"]').getBoundingClientRect();
      const rect = option.getBoundingClientRect();
      return [rect.top, rect.bottom, list.top, list.bottom];
    });
    assert.ok(optionTop >= listTop - 1 && optionBottom <= listBottom + 1,
      `selected option [${optionTop}, ${optionBottom}] should fit [${listTop}, ${listBottom}] at ${width}px`);
    await page.keyboard.press('Escape');
    await listbox.waitFor({ state: 'hidden' });
    await trigger.and(page.locator(':focus')).waitFor();
  }

  await trigger.press('Enter');
  await search.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Tab');
  await listbox.waitFor({ state: 'hidden' });
  await button(page, 'Primary Dimension').and(page.locator(':focus')).waitFor();
  assert.equal(await page.locator('#root').evaluate(app => app.inert), false);

  await trigger.press('Enter');
  await search.and(page.locator(':focus')).waitFor();
  await page.mouse.click(2, 2);
  await listbox.waitFor({ state: 'hidden' });
  await trigger.and(page.locator(':focus')).waitFor();
  assert.match(hash(page), /e\.type=table/);
});

test('tapping the mobile dropdown sheet backdrop does not click through to underlying controls', async t => {
  const page = await start(t, '#/explorer?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  // Use adjacent controls so the second trigger sits behind the backdrop.
  const trigger = page.locator('#exp-x-dim');
  await trigger.evaluate(el => el.scrollIntoView({ block: 'start' }));
  await trigger.tap();
  const backdrop = page.locator('.sfd-sheet-backdrop');
  await backdrop.locator('.sfd-popover').waitFor();
  const point = await page.locator('#exp-sort').evaluate(el => {
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    return { x, y, covered: document.elementFromPoint(x, y)?.matches('.sfd-sheet-backdrop') };
  });
  assert.ok(point.covered, 'the sheet backdrop must cover the Sort Order trigger');
  await page.touchscreen.tap(point.x, point.y);
  await backdrop.waitFor({ state: 'hidden' });
  await trigger.and(page.locator(':focus')).waitFor();
  assert.equal(await backdrop.count(), 0);
  assert.equal(await page.locator('[aria-haspopup="listbox"][aria-expanded="true"]').count(), 0);
});

test('only the latest pending filter change refreshes the menus', async t => {
  const page = await start(t, '?perf=1#/overview?sample=1');
  await total(page, '3,415');
  await page.waitForFunction(() => window.__lrstatPerf.getReport().queries
    .some(q => q.name === 'queryFilterOptions:total'));
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const query = db.queryFilterOptions.bind(db);
    const held = new Promise(resolve => { window.release = resolve; });
    window.years = [];
    db.queryFilterOptions = async filters => {
      window.years.push(filters.yearFrom);
      if (filters.yearFrom === 2022) await held;
      return query(filters);
    };
  });
  const select = year => page.evaluate(y => {
    location.hash = '#/overview?sample=1&y=' + y;
  }, year);
  await select(2022);
  await page.waitForFunction(() => window.years.includes(2022));
  // Each selection survives a frame while the first refresh is still held.
  await select(2023);
  await total(page, '532');
  await button(page, 'Reset all filters').click();
  await total(page, '3,415');
  await page.evaluate(() => window.release());
  await page.waitForFunction(() => window.years.at(-1) === null);
  assert.deepEqual(await page.evaluate(() => window.years), [2022, null]);
});

test('the Dates picker never publishes an inverted range and supports exact calendar dates', async t => {
  const page = await start(t, '#/overview?sample=1&y=2023');
  await total(page, '532');
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  const dialog = page.getByRole('dialog');
  const search = dialog.getByRole('textbox', { name: 'Search dates options' });
  const typeDates = dialog.getByRole('button', { name: 'Type a date or range' });
  const dates = dialog.getByRole('textbox', { name: 'Date or range' });
  await search.and(page.locator(':focus')).waitFor();
  await dialog.getByRole('button', { name: 'Choose dates, 2023' }).waitFor();
  // Cmd/Ctrl+click selects disjoint years without filling the gap.
  const multiMod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await dialog.getByRole('group', { name: 'Years' }).getByRole('button', { name: '2020', exact: true }).click({ modifiers: [multiMod] });
  await button(page, 'Apply').click();
  assert.equal(hash(page), '#/overview?sample=1&y=2020,2023');
  // Disjoint multi-year runs compress into comma-separated ranges in the URL.
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  await dialog.getByRole('group', { name: 'Years' }).getByRole('button', { name: '2019', exact: true }).click({ modifiers: [multiMod] });
  await dialog.getByRole('group', { name: 'Years' }).getByRole('button', { name: '2024', exact: true }).click({ modifiers: [multiMod] });
  await button(page, 'Apply').click();
  assert.equal(hash(page), '#/overview?sample=1&y=2019-2020,2023-2024');
  // Consecutive decades keep both decade chips and their years highlighted.
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  const decadesGroup = dialog.getByRole('group', { name: 'Decades' });
  const yearsGroup = dialog.getByRole('group', { name: 'Years' });
  await decadesGroup.getByRole('button', { name: '2010s', exact: true }).click();
  await decadesGroup.getByRole('button', { name: '2020s', exact: true }).click({ modifiers: [multiMod] });
  assert.equal(await decadesGroup.getByRole('button', { name: '2010s', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await decadesGroup.getByRole('button', { name: '2020s', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await yearsGroup.getByRole('button', { name: '2019', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await yearsGroup.getByRole('button', { name: '2023', exact: true }).getAttribute('aria-pressed'), 'true');
  await button(page, 'Apply').click();
  assert.equal(hash(page), '#/overview?sample=1&y=2010-2029');
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  // Typing '2020' surfaces both 2020 and 2020s, but Enter selects only 2020.
  await search.fill('2020');
  await dialog.getByRole('group', { name: 'Decades' }).getByRole('button', { name: '2020s', exact: true }).waitFor();
  await dialog.getByRole('group', { name: 'Years' }).getByRole('button', { name: '2020', exact: true }).waitFor();
  await search.press('Enter');
  assert.equal(hash(page), '#/overview?sample=1&y=2020');
  // Typing '2020s' with trailing 's' selects the decade.
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  await search.fill('2020s');
  await search.press('Enter');
  assert.equal(hash(page), '#/overview?sample=1&y=2020-2029');
  // Typing '202' and hitting Enter selects the matching 202* years.
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  const shownYears = await dialog.getByRole('group', { name: 'Years' }).getByRole('button').allTextContents();
  const expected202 = shownYears.map(Number).filter(y => y >= 2020 && y <= 2029);
  const expectedHash = `#/overview?sample=1&y=${Math.min(...expected202)}-${Math.max(...expected202)}`;
  await search.fill('202');
  await search.press('Enter');
  assert.equal(hash(page), expectedHash);
  // Clicking a Decades pill toggles the decade selection.
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  await dialog.getByRole('group', { name: 'Decades' }).getByRole('button', { name: '2020s', exact: true }).click();
  await button(page, 'Apply').click();
  assert.equal(hash(page), '#/overview?sample=1&y=2020-2029');
  // The single text field rejects inverted ranges.
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  await typeDates.click();
  await dates.fill('2025-01-01..2023-12-31');
  await dialog.getByRole('button', { name: 'Apply', exact: true, disabled: true }).waitFor();
  await dates.fill('2022-01-01..2023-12-31');
  await button(page, 'Apply').click();
  assert.equal(hash(page), '#/overview?sample=1&y=2022-2023');
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  await typeDates.click();
  await dates.fill('2023-03-01..2023-06-30');
  await button(page, 'Apply').click();
  assert.equal(hash(page), '#/overview?sample=1&d=2023-03-01..2023-06-30');
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await total(page, '532');
});

test('a bad parameter does not lose a valid filter and missing values can be edited', async t => {
  const page = await start(t, '#gear?sample=1&country=PRIVATE%2C+A%2BB&y=oops&cbrand=Unavailable');
  await active(page, 'Gear & Optics');
  await page.getByText(/Some link settings/).waitFor();
  assert.equal(hash(page), '#/gear?sample=1&cbrand=Unavailable&country=PRIVATE%2C+A%2BB');
  assert.match(await link(page, 'Overview').getAttribute('href'), /#\/overview\?sample=1&cbrand=Unavailable/);
  await page.locator('[data-filter-id="camera"] .sfd-trigger').click();
  await page.getByRole('dialog').getByText(/Unavailable \(unavailable\)/).waitFor();
  await page.keyboard.press('Escape');
  await button(page, 'Reset all filters').click();
  await link(page, 'Overview').click();
  await total(page, '3,415');
  await page.goBack();
  await active(page, 'Gear & Optics');
  await page.locator('[data-filter-id="camera"] .sfd-trigger').click();
  await page.goBack();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Reset all filters', disabled: false }).waitFor();
  assert.match(hash(page), /cbrand=Unavailable/);
});

async function checkKpiGrid(page) {
  const cards = page.locator('.kpi-card');
  assert.equal(await cards.count(), 8);
  for (const [width, columns] of [[380, 1], [381, 2], [721, 4], [1480, 8]]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await cards.evaluateAll(items =>
      new Set(items.map(item => item.getBoundingClientRect().left)).size), columns);
    assert.deepEqual(await cards.locator('.kpi-sub').evaluateAll(items => items.filter(item => {
      const compact = item.querySelector('.kpi-date-compact');
      const visible = compact && getComputedStyle(compact).display !== 'none'
        ? compact : item.querySelector('.kpi-date-exact') ?? item;
      const text = document.createRange();
      text.selectNodeContents(visible);
      const lines = new Set([...text.getClientRects()].map(rect => rect.top));
      return lines.size > 1 || item.scrollWidth > item.clientWidth;
    }).map(item => item.textContent)), [], 'wrapped or clipped at ' + width);
  }
}

test('Overview values and captions reflect the selection and fit each grid layout', async t => {
  const page = await start(t, '#/overview?sample=1');
  const ready = () => page.locator('.kpi-grid[aria-busy="false"]').waitFor();
  await ready();
  assert.deepEqual((await page.locator('.kpi-label').allTextContents()).map(label => label.trim()), [
    'Total Shots', 'Shooting Days', 'Camera Models', 'Lenses', 'Countries', 'Picked', 'Edited %', 'Edit time',
  ]);
  assert.deepEqual(await page.locator('.kpi-value').allTextContents(), [
    '3,415', '1,913', '7', '19', '22', '817', '56.7%', '128h 30m',
  ]);
  const captions = page.locator('.kpi-sub');
  assert.deepEqual((await captions.allTextContents()).slice(1, -1), [
    '1.8 shots/day', '7 brands', '9 brands', '26 city names', '23.9% pick rate', '1,938 edited',
  ]);
  const exactDates = ['1 Jan 2019 – 27 Dec 2026', '2 Jan 2019 – 27 Dec 2026'];
  await page.setViewportSize({ width: 1600, height: 900 });
  assert.deepEqual(await captions.locator('.kpi-date-exact').allTextContents(), exactDates);
  assert.equal(await captions.locator('.kpi-date-compact:visible').count(), 0);
  await checkKpiGrid(page);
  const compact = captions.locator('.kpi-date-compact:visible');
  assert.deepEqual(await compact.allTextContents(), ['Jan 2019 – Dec 2026', 'Jan 2019 – Dec 2026']);
  assert.deepEqual(await captions.filter({ has: page.locator('.kpi-date-compact:visible') })
    .evaluateAll(items => items.map(item => item.title)), exactDates);

  await page.goto(app.origin + '/#/overview?sample=1&d=2026-08-04..2026-10-24');
  await total(page, '81');
  await ready();
  assert.equal(await page.locator('.kpi-value').last().innerText(), '2h 53m');
  assert.equal(await compact.count(), 0);
  assert.deepEqual(await page.locator('.kpi-date-range').allTextContents(), [
    '4 Aug – 23 Oct 2026', '4 Aug – 26 Oct 2026',
  ]);
  await checkKpiGrid(page);

  await page.goto(app.origin + '/#/overview?sample=1&cbrand=Canon');
  await total(page, '683');
  assert.deepEqual((await captions.allTextContents()).slice(2, 4), ['1 brand', '2 brands']);
  await page.goto(app.origin + '/#/overview?sample=1&lbrand=Sigma');
  await total(page, '172');
  assert.deepEqual((await captions.allTextContents()).slice(2, 4), ['2 brands', '1 brand']);
  await page.goto(app.origin + '/#/overview?sample=1&lbrand=Fujifilm');
  await total(page, '582');
  assert.deepEqual((await captions.allTextContents()).slice(2, 4), ['1 brand', '1 brand']);
});

test('Develop shows supporting counts in plain KPI captions', async t => {
  const page = await start(t, '#/develop?sample=1');
  const cards = page.locator('.kpi-card');
  const card = name => cards.filter({ has: page.getByText(name, { exact: true }) });
  const merges = card('HDR Merge / Panos');
  await merges.getByText('9 HDR panos', { exact: true }).waitFor();
  await checkKpiGrid(page);
  assert.equal(await cards.locator('details, summary').count(), 0);
  assert.equal(await card('Adjusted').locator('.kpi-sub').innerText(), '1,477 untouched');
  assert.equal(await merges.locator('.kpi-value').innerText(), '282');
  assert.equal(await merges.locator('.kpi-sub').innerText(), '9 HDR panos');
  assert.equal(await card('Masks').locator('.kpi-sub').innerText(), '435 with AI');
  assert.equal(await card('AI Denoise').locator('.kpi-sub:visible').innerText(), '32 SR · 52 Raw Details');
  assert.equal(await card('HDR Edit Mode').locator('.kpi-sub:visible').innerText(), '187 B&W · 331 Point Color');
  const external = card('External / PS Edits');
  const share = external.locator('.kpi-sub');
  assert.equal(await external.locator('.kpi-value').innerText(), '97');
  assert.equal(await share.innerText(), '2.84% of 3,415');
  assert.match(await share.getAttribute('title'), /PSD.*Edit marker.*editing app is unknown/);
  await page.goto(app.origin + '/#/develop?sample=1&cbrand=Canon');
  await external.getByText('1.90% of 683', { exact: true }).waitFor();
  assert.equal(await external.locator('.kpi-value').innerText(), '13');
  await page.goto(app.origin + '/#/develop?sample=1&country=Unavailable');
  await external.getByText('No matches', { exact: true }).waitFor();
});

test('GPS captions distinguish applying the filter from clearing it', async t => {
  const page = await start(t, '#/travel?sample=1');
  const gps = page.getByRole('button', { name: /^With GPS / });
  const values = page.locator('.kpi-value');
  const captions = page.locator('.kpi-sub');
  await gps.getByText('88.1% · Filter').waitFor();
  await checkKpiGrid(page);
  assert.deepEqual(await values.allTextContents(), [
    '3,008', '407', '2,509', '499', '22', '496', '3,008', '1,793',
  ]);
  assert.deepEqual((await captions.allTextContents()).slice(4), [
    '26 city names', 'United Kingdom', '88.1% of 3,415', '93.7% of 1,913',
  ]);
  const topCountry = page.locator('.kpi-card').filter({ hasText: 'Top Country' });
  assert.equal(await topCountry.locator('details, summary').count(), 0);
  await gps.click();
  await gps.getByText('100.0% · Clear').waitFor();
  assert.equal(await captions.last().innerText(), '100% of 1,793');
  await gps.click();
  await gps.getByText('88.1% · Filter').waitFor();
  const missing = page.getByRole('button', { name: /^Without GPS / });
  await missing.click();
  await missing.getByText('100.0% · Clear').waitFor();
  await captions.nth(5).filter({ hasText: /^No known country$/ }).waitFor();
  assert.deepEqual((await values.allTextContents()).slice(4), ['0', '—', '0', '0']);
  assert.equal(await captions.nth(5).innerText(), 'No known country');
  await page.goto(app.origin + '/#/travel?sample=1&country=Unavailable');
  await captions.last().filter({ hasText: 'No matches' }).waitFor();
  await captions.nth(5).filter({ hasText: /^No matches$/ }).waitFor();
  assert.deepEqual((await captions.allTextContents()).slice(5), ['No matches', 'No matches', 'No matches']);
});

test('Culling updates its eight cards with one summary query per filter change', async t => {
  const page = await start(t, '?perf=1#/culling?sample=1');
  const values = page.locator('.kpi-value');
  const copyShare = page.locator('.kpi-card').filter({ hasText: 'Virtual Copies' }).locator('.kpi-sub');
  const faces = page.locator('.kpi-card').filter({ hasText: 'Photos with Faces' }).locator('.kpi-sub');
  await total(page, '3,415');
  await checkKpiGrid(page);
  assert.deepEqual(await values.allTextContents(), [
    '3,415', '817', '193', '1,129', '53', '2,205', '597', '484',
  ]);
  assert.equal(await faces.innerText(), 'Detected in 14.2%');
  assert.equal(await faces.getAttribute('title'), '14.2% of 3,415');
  await page.setViewportSize({ width: 721, height: 850 });
  for (const text of [page.getByText('Photos with Faces', { exact: true }), faces]) {
    assert.equal(await text.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    }), 1);
  }
  assert.equal(await copyShare.innerText(), '1.5% of 3,468');

  // Measure the update alone, independent of Strict Mode's initial effect replay.
  await page.evaluate(() => {
    window.__lrstatPerf.reset();
    location.hash = '#/culling?sample=1&media=p,vc';
  });
  await total(page, '3,468');
  assert.deepEqual(await values.allTextContents(), [
    '3,468', '830', '196', '1,152', '53', '2,247', '608', '491',
  ]);
  assert.equal(await faces.getAttribute('title'), '14.2% of 3,468');
  assert.equal(await copyShare.innerText(), '1.5% of 3,468');
  const queries = await page.evaluate(() => window.__lrstatPerf.getReport().queries.map(q => q.name));
  assert.deepEqual(queries.filter(name => ['summaryKpis', 'developStats', 'cullingKpis'].includes(name)),
    ['cullingKpis']);

  await page.goto(app.origin + '/#/culling?sample=1&media=v');
  await total(page, '132');
  assert.deepEqual(await values.allTextContents(), [
    '132', '29', '12', '38', '0', '77', '18', '17',
  ]);
  const videos = page.locator('.kpi-card').filter({ hasText: 'Videos with Faces' });
  assert.equal(await videos.locator('.kpi-sub').innerText(), 'Detected in 12.9%');
});

for (const [dimension, title, filter] of [
  ['keyword', 'Top Keywords', 'kw'], ['collection', 'Top Collections', 'col'],
]) {
  test(`Culling ${title} preserves ranked totals and filter clicks across capture years`, async t => {
    const page = await start(t, '#/culling?sample=1');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await total(page, '3,415');
    const card = page.locator('section.card').filter({
      has: page.getByRole('heading', { name: title, exact: true }),
    });
    const plot = card.locator('.chart-host');
    let core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    t.after(() => core.dispose());
    const readStack = async host => {
      const stack = await page.waitForFunction(({ el, core: { echarts } }) => {
        const option = echarts.getInstanceByDom(el)?.getOption();
        if (!option?.series?.length || el.style.opacity !== '1') return false;
        return {
          labels: option.yAxis[0].data,
          series: option.series.map(({ name, stack, data }) => ({ name, stack, data })),
        };
      }, { el: await host.elementHandle(), core });
      return stack.jsonValue();
    };

    const expected = await page.evaluate(async xDim => {
      const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
      const { createDefaultFilters } = await import('/src/lib/sqlQueryBuilder.ts');
      const rows = await duckdbEngine.queryExplorer({
        chartType: 'hbar', xDim, yDim: 'month', breakdownDim: 'none', metric: 'count',
        topN: 18, sortOrder: 'metric_desc', hideUnknown: true,
      }, createDefaultFilters());
      return rows.map(row => [row.x_val, row.metric_val]);
    }, dimension);
    const source = await readStack(plot);
    assert.deepEqual(source.series.map(series => series.name),
      ['2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026']);
    assert.ok(source.series.every(series => series.stack === 'total'));
    assert.deepEqual(source.labels.map((label, index) => [
      label, source.series.reduce((sum, series) => sum + series.data[index], 0),
    ]).reverse(), expected);

    const category = expected[0][0];
    if (dimension === 'keyword') {
      const selected = [category, expected[1][0]].sort();
      await page.evaluate(selected => {
        const query = new URLSearchParams([['sample', '1'], ...selected.map(name => ['kw', name])]);
        location.hash = '#/culling?' + query;
      }, selected);
      await button(page, `Ratings & Tags: 2 keywords: ${selected[0]}`).waitFor();
    }
    for (const selected of [category, null]) {
      await plot.scrollIntoViewIfNeeded();
      const hit = await page.waitForFunction(({ el, core: { echarts }, category }) => {
        const chart = echarts.getInstanceByDom(el);
        const option = chart?.getOption();
        const index = option?.yAxis?.[0]?.data?.indexOf(category) ?? -1;
        if (index < 0 || el.style.opacity !== '1' || !chart.getZr().animation.isFinished()) return false;
        const positive = option.series.map(series => series.data[index]).filter(value => value > 0);
        const [x, y] = chart.convertToPixel({ gridIndex: 0 }, [positive[0] + positive[1] / 2, index]);
        const rect = el.getBoundingClientRect();
        return { x: rect.left + x, y: rect.top + y };
      }, { el: await plot.elementHandle(), core, category });
      const { x, y } = await hit.jsonValue();
      await page.mouse.click(x, y);
      await page.waitForFunction(({ filter, selected }) =>
        JSON.stringify(new URLSearchParams(location.hash.split('?')[1]).getAll(filter)) ===
        JSON.stringify(selected ? [selected] : []), { filter, selected });
      assert.equal(new URLSearchParams(hash(page).split('?')[1]).get('y'), null);
      const bar = page.getByRole('search', { name: 'Catalog filters' });
      assert.equal(await bar.locator('.chip').count(), 0);
      const label = dimension === 'keyword' ? 'Keyword' : 'Collection';
      const summary = selected ? label + ': ' + selected : 'All ratings & tags';
      assert.equal(await bar.locator('[data-filter-id="rating"] .sfd-trigger-label').textContent(), summary);
    }

    await clickChartAction(chartCard(page, `${title}`), `Open ${title} in Chart Explorer`);
    const params = new URLSearchParams(hash(page).split('?')[1]);
    assert.equal(params.get('e.type'), 'stacked_hbar');
    assert.equal(params.get('e.x'), dimension);
    assert.equal(params.get('e.by'), 'year');
    assert.equal(params.get('e.xtop'), '18');
    assert.equal(params.get('e.top'), '50');
    assert.equal(params.get('e.bunk'), '1');
    const explorer = page.locator('.explorer-layout .chart-host');
    assert.deepEqual(await readStack(explorer), source);
    await core.dispose();
    await page.reload();
    core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    assert.deepEqual(await readStack(explorer), source);
  });
}

test('one Explorer gesture adds one entry and Back restores the original Culling measure', async t => {
  const page = await start(t, '#/culling?sample=1');
  await page.getByRole('group', { name: 'Camera Model rate' }).getByText('3★+').click();
  const source = hash(page);
  assert.match(source, /v.cam=stars/);
  await clickChartAction(chartCard(page, 'Rated 3★ or Higher by Camera Model'), 'Open Rated 3★ or Higher by Camera Model in Chart Explorer');
  const slider = page.locator('#exp-x-topn');
  await slider.waitFor();
  assert.equal(await slider.inputValue(), '15');
  assert.equal(await page.locator('#exp-topn').inputValue(), '20');
  const before = hash(page);
  assert.match(before, /e.m=rated_3_plus_rate/);
  await slider.scrollIntoViewIfNeeded();
  const rect = await slider.boundingBox();
  await page.mouse.move(rect.x + rect.width * 0.27, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * 0.8, rect.y + rect.height / 2, { steps: 12 });
  assert.notEqual(await slider.inputValue(), '15', JSON.stringify(rect));
  assert.equal(hash(page), before);
  await page.mouse.up();
  await page.waitForFunction(h => location.hash !== h, before);
  const changed = hash(page);
  const limits = new URLSearchParams(changed.split('?')[1]);
  assert.equal(limits.get('e.top'), '20');
  assert.notEqual(limits.get('e.xtop'), '15');
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('#exp-x-topn')?.value === '15');
  assert.equal(hash(page), before);
  await page.goForward();
  assert.equal(hash(page), changed);
  await page.goBack();
  await page.goBack();
  await active(page, 'Culling & Tags');
  await page.getByRole('heading', { name: 'Rated 3★ or Higher by Camera Model', exact: true }).waitFor();
  assert.equal(hash(page), source);
  await page.reload();
  await page.getByRole('heading', { name: 'Rated 3★ or Higher by Camera Model', exact: true }).waitFor();
});

test('Explorer stack scale shares count rows and keeps orientation, limits and history', async t => {
  const page = await start(t, '?perf=1#/explorer?sample=1&e.type=stacked_hbar&e.x=lens&e.top=4&e.xtop=3&media=p,v');
  await page.setViewportSize({ width: 390, height: 844 });
  const scale = page.getByRole('group', { name: 'Stack scale' });
  const selected = name => scale.getByRole('button', { name, pressed: true, exact: true }).waitFor();
  await selected('Count');
  await clickChartAction(previewChart(page), 'Show underlying data table');
  const table = page.getByRole('region', { name: 'Underlying data' }).getByRole('table');
  const rows = table.locator('tbody tr');
  const readRows = () => rows.evaluateAll(rows => rows.map(row => Array.from(row.cells, cell => cell.textContent)));
  await rows.first().waitFor();
  await table.getByRole('columnheader', { name: 'Item Count', exact: true }).waitFor();
  const counts = await readRows();
  const asNumber = value => Number(value.replaceAll(',', ''));
  const totals = new Map();
  for (const row of counts) {
    assert.equal(row.length, 3);
    const [lens, , count] = row;
    assert.match(count, /^[\d,]+$/);
    totals.set(lens, (totals.get(lens) ?? 0) + asNumber(count));
  }
  const original = hash(page);
  await page.evaluate(() => window.__lrstatPerf.reset());
  await button(scale, '100%').click();
  await selected('100%');
  const normalized = hash(page);
  assert.equal(normalized, original.replace('stacked_hbar', 'stacked_hbar_100'));
  await table.getByRole('columnheader', { name: '% within lens', exact: true }).waitFor();
  const shares = await readRows();
  assert.equal(shares.length, counts.length);
  for (const [index, [lens, camera, share, population]] of shares.entries()) {
    const [countLens, countCamera, count] = counts[index];
    assert.deepEqual([lens, camera], [countLens, countCamera]);
    const total = totals.get(lens);
    assert.equal(population, `${count} of ${total.toLocaleString('en-US')}`);
    assert.ok(Math.abs(asNumber(share) - 100 * asNumber(count) / total) < 0.0051, share);
  }
  assert.equal(await scale.evaluate(el => el.closest('.card-toolbar').scrollWidth <= el.closest('.card-toolbar').clientWidth), true);
  const queries = await page.evaluate(() => window.__lrstatPerf.getReport().queries);
  assert.equal(queries.filter(q => q.name.startsWith('explorer:')).length, 0);
  await page.goBack();
  await selected('Count');
  assert.equal(hash(page), original);
  assert.deepEqual(await readRows(), counts);
  await page.goForward();
  assert.equal(hash(page), normalized);
  // The diagnostics overlay obscures Save at phone widths. Reload the
  // same chart without it once the query assertions are complete.
  await page.evaluate(() => history.replaceState(history.state, '', location.pathname + location.hash));
  await page.reload();
  await selected('100%');
  await page.locator('#exp-save-title').fill('Lens shares');
  await saveFirstChart(page, 'Lens shares');
  await openDashboard(page, 'My charts');
  await clickChartAction(chartCard(page, 'Lens shares'), 'Open Lens shares in Chart Explorer');
  await selected('100%');
  assert.equal(hash(page), normalized);
});

test('Overview opens with all years and an independent camera limit in Explorer', async t => {
  const page = await start(t, '#/overview?sample=1');
  await clickChartAction(chartCard(page, 'Shots per Year by Camera Model'), 'Open Shots per Year by Camera Model in Chart Explorer');
  const categories = page.getByRole('group', { name: 'Category limit mode' });
  const all = categories.getByRole('button', { name: 'All', pressed: true });
  const series = page.getByRole('slider', { name: 'Top series' });
  const years = page.getByRole('slider', { name: 'Top categories' });
  await all.waitFor();
  assert.equal(await series.inputValue(), '20');
  assert.equal(await years.count(), 0);
  await clickChartAction(previewChart(page), 'Show underlying data table');
  const rows = page.locator('.explorer-preview tbody tr td:first-child');
  const displayed = async () => {
    await rows.first().waitFor();
    return [...new Set(await rows.allTextContents())];
  };
  const original = await displayed();
  assert.ok(original.length > 1);
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine.queryExplorer.bind(duckdbEngine);
    const held = new Promise(resolve => { window.releaseOverviewRows = resolve; });
    duckdbEngine.queryExplorer = async (config, ...args) => {
      if (config.xTopN === 1) {
        window.overviewRowsPaused = true;
        await held;
      }
      return query(config, ...args);
    };
  });
  try {
    await button(categories, 'Top N').click();
    await years.press('Home');
    await page.waitForFunction(() => window.overviewRowsPaused);
    assert.equal(await rows.count(), 0);
    await page.locator('.explorer-preview').getByRole('status').filter({ hasText: 'Loading…' }).waitFor();
  } finally {
    await page.evaluate(() => window.releaseOverviewRows());
  }
  assert.deepEqual(await displayed(), original.slice(0, 1));
  assert.equal(await series.inputValue(), '20');
  assert.match(hash(page), /e\.xtop=1(?:&|$)/);
  await button(categories, 'Percentile').click();
  await page.getByRole('slider', { name: 'Category coverage' }).press('Home');
  await page.reload();
  assert.equal(await page.getByRole('slider', { name: 'Category coverage' }).inputValue(), '50');
  await button(categories, 'All').click();
  await all.waitFor();
  await clickChartAction(previewChart(page), 'Show underlying data table');
  assert.deepEqual(await displayed(), original);
  assert.doesNotMatch(hash(page), /e\.xtop=/);
});

test('Explorer offers a vertical scale only for counts with a breakdown', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const scale = page.getByRole('group', { name: 'Stack scale' });
  await button(scale, 'Count').click();
  assert.match(hash(page), /e.type=stacked_bar(?:&|$)/);
  await button(scale, '100%').click();
  assert.doesNotMatch(hash(page), /e.type=/); // Vertical 100% is the default.
  for (const state of [
    'e.type=stacked_bar&e.by=none', 'e.type=stacked_bar&e.by=none&e.m=pct', 'e.m=total_megapixels',
  ]) {
    await page.goto(app.origin + '/#/explorer?sample=1&' + state);
    await scale.waitFor({ state: 'hidden' });
    await page.locator('.explorer-layout .chart-host').waitFor();
    assert.equal(await page.locator('.explorer-layout .error-banner').count(), 0);
  }
});

test('Explorer opens legacy 100% stacks as counts and shows percentages alone in the tooltip', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar_100&e.by=focal_length_35mm_bucket' +
    '&e.m=pct&e.top=8&e.sort=metric_desc&e.view=1&e.n=1&e.label1=Line');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const scale = page.getByRole('group', { name: 'Stack scale' });
  const selected = name => scale.getByRole('button', { name, pressed: true, exact: true }).waitFor();
  await selected('100%');
  const metric = button(page, 'Metric');
  await metric.click();
  const options = page.getByRole('listbox', { name: 'Metric', exact: true });
  await options.getByRole('option', { name: 'Photo Count', selected: true, exact: true }).waitFor();
  const withinYear = options.getByRole('option', { name: /^% within year\b/ });
  assert.equal(await withinYear.count(), 0);
  await page.keyboard.press('Escape');
  await options.waitFor({ state: 'hidden' });

  const plot = page.locator('.explorer-preview .chart-host');
  await plot.scrollIntoViewIfNeeded();
  const echarts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);
  const hoveredBar = await page.waitForFunction(({ el, echarts }) => {
    const chart = echarts.getInstanceByDom(el);
    const option = chart?.getOption();
    const series = option?.series;
    const years = option?.yAxis?.[0]?.data;
    if (!series?.length || !years?.length || !chart.getZr().animation.isFinished()) return false;
    const dataIndex = years.findIndex((_, i) => series.filter(s => s.data[i] > 0).length > 1);
    if (dataIndex < 0) return false;
    const seriesIndex = series.findIndex(s => s.data[dataIndex] > 0);
    chart.dispatchAction({ type: 'showTip', seriesIndex, dataIndex });
    return series.filter(s => s.data[dataIndex] > 0).map(s => [s.name, s.data[dataIndex]]);
  }, { el: await plot.elementHandle(), echarts });
  const tooltip = plot.locator('.chart-axis-tooltip');
  const footer = tooltip.getByText('Total', { exact: true }).locator('..');
  await footer.waitFor();
  assert.match(await footer.innerText(), /^Total\s+100%$/);
  for (const [name, share] of await hoveredBar.jsonValue()) {
    const row = tooltip.getByText(name, { exact: true }).locator('..');
    const displayed = share.toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%';
    assert.equal((await row.innerText()).trim().split(/\s+/).at(-1), displayed);
  }
  assert.doesNotMatch(await tooltip.innerText(), /\bof [\d,]+ photos?\b/i);
  await echarts.dispose();

  await button(scale, 'Count').click();
  await selected('Count');
  assert.match(hash(page), /e\.type=stacked_hbar(?:&|$)/);
  await button(page, 'Chart Type').click();
  await page.getByRole('option', { name: 'Bar (Vertical)', exact: true }).click();
  await scale.waitFor({ state: 'hidden' });
  await metric.click();
  await withinYear.click();
  assert.match(hash(page), /e\.m=pct(?:&|$)/);
});

test('Explorer rate switches keep stars and flags separate on return to Culling', async t => {
  const page = await start(t, '#/culling?sample=1');
  await clickChartAction(chartCard(page, 'Pick Rate by Camera Model'), 'Open Pick Rate by Camera Model in Chart Explorer');
  const rate = page.getByRole('group', { name: 'Culling rate' });
  const selected = name => rate.getByRole('button', { name, pressed: true, exact: true }).waitFor();
  await selected('Picks');
  const picks = hash(page);
  await button(rate, '3★+').click();
  await selected('3★+');
  assert.equal(hash(page), picks.replace('pick_rate', 'rated_3_plus_rate'));
  await page.getByRole('heading', { name: 'Rated 3★ or Higher (%) by Camera Model' }).waitFor();
  await page.reload();
  await selected('3★+');
  await page.goBack();
  await selected('Picks');
  assert.equal(hash(page), picks);
  await page.goBack();
  await active(page, 'Culling & Tags');
  await page.getByRole('group', { name: 'Camera Model rate' }).getByRole('button', { name: 'Picks', pressed: true }).waitFor();
});

test('Explorer preserves primary limits across controls and keyboard gestures', async t => {
  const url = '#/explorer?sample=1&e.type=bar&e.x=camera&e.by=lens&e.top=2&e.xtop=1';
  const page = await start(t, url);
  const waitLimit = (key, value) => page.waitForFunction(([key, value]) =>
    new URLSearchParams(location.hash.split('?')[1]).get(key) === value, [key, value]);

  for (const [id, key, min] of [['exp-x-topn', 'e.xtop', 1], ['exp-topn', 'e.top', 2]]) {
    const slider = page.locator('#' + id);
    assert.equal(await slider.inputValue(), String(min));
    await slider.press('ArrowRight');
    await waitLimit(key, String(min + 1));
    await slider.press('Home');
    await waitLimit(key, String(min));
    assert.equal(await slider.inputValue(), String(min));
  }

  const choose = async (id, name) => {
    await page.locator('#exp-' + id).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  for (const [xtop, top] of [['3', '3'], ['70p', '70p'], [null, null]]) {
    const params = new URLSearchParams(url.split('?')[1]);
    params.set('e.top', '6');
    params.set('e.sort', 'dim_desc');
    if (xtop) params.set('e.xtop', xtop);
    else params.delete('e.xtop');
    await page.goto(app.origin + '/#/explorer?' + params);
    await choose('chart-type', 'Donut / Pie');
    await waitLimit('e.type', 'pie');
    await waitLimit('e.top', top);
    await waitLimit('e.xtop', null);
    await waitLimit('e.other', xtop ? null : '1');
    await waitLimit('e.sort', xtop ? 'dim_desc' : 'metric_desc');
    if (!xtop) {
      assert.equal(await page.locator('#exp-topn').inputValue(), '10');
    }
  }

  await page.goto(app.origin + '/#/explorer?sample=1&e.type=bar&e.x=camera&e.by=none&e.top=6');
  await button(page.getByRole('group', { name: 'Category limit mode' }), 'All').click();
  await waitLimit('e.top', 'all');
  await choose('chart-type', 'Donut / Pie');
  await waitLimit('e.type', 'pie');
  await waitLimit('e.top', 'all');
  await waitLimit('e.other', null);
});

test('Doughnut defaults apply on first use and keep a year limit chosen in Explorer', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const waitForField = (key, value) => page.waitForFunction(([key, value]) =>
    new URLSearchParams(location.hash.split('?')[1]).get(key) === value, [key, value]);
  const switchToPie = async () => {
    await button(page, 'Chart Type').click();
    await page.getByRole('option', { name: 'Donut / Pie', exact: true }).click();
    await waitForField('e.type', 'pie');
  };

  await switchToPie();
  await waitForField('e.xtop', '10');
  await waitForField('e.other', '1');
  await waitForField('e.sort', 'metric_desc');
  await page.getByRole('checkbox', { name: 'Group remaining categories in Other', checked: true }).waitFor();
  await page.goBack();
  await waitForField('e.other', null);

  await button(page.getByRole('group', { name: 'Category limit mode' }), 'Top N').click();
  const years = page.locator('#exp-x-topn');
  await years.press('Home');
  await waitForField('e.xtop', '1');
  await years.press('ArrowRight');
  await waitForField('e.xtop', '2');
  await years.press('ArrowRight');
  await waitForField('e.xtop', '3');
  await switchToPie();
  await waitForField('e.xtop', '3');
  await waitForField('e.other', null);
  await waitForField('e.sort', null);
});

test('Gear primary clicks, 100% links and saved charts keep the same selection', async t => {
  const page = await start(t, '#/gear?sample=1&media=p,v');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('heading', { name: 'Items by Camera Brand', exact: true }).waitFor();
  const card = page.locator('section.card').filter({
    has: page.getByRole('heading', { name: 'Top Camera Models', exact: true }),
  });
  const plot = card.locator('.chart-host');
  const cameraScale = page.getByRole('group', { name: 'Top cameras scale' });
  const lensScale = page.getByRole('group', { name: 'Top lenses scale' });
  const mode = (group, name) => group.getByRole('button', { name, exact: true });
  const expectModes = async (cameras, lenses) => {
    await cameraScale.getByRole('button', { name: cameras, pressed: true, exact: true }).waitFor();
    await lensScale.getByRole('button', { name: lenses, pressed: true, exact: true }).waitFor();
  };
  await mode(lensScale, '100%').click();
  assert.match(hash(page), /v.lens=pct/);
  await mode(cameraScale, '100%').click();
  assert.match(hash(page), /v.cam=pct/);
  await page.goBack();
  await expectModes('Count', '100%');
  await page.goForward();
  await expectModes('100%', '100%');
  await page.reload();
  await expectModes('100%', '100%');
  await plot.scrollIntoViewIfNeeded();
  const host = await plot.elementHandle();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  let target;
  try {
    const hit = await page.waitForFunction(({ host, core: { echarts } }) => {
      const chart = echarts.getInstanceByDom(host);
      const option = chart?.getOption();
      const labels = option?.yAxis?.[0]?.data;
      if (!labels?.length || !chart.getZr().animation.isFinished()) return false;
      const index = labels.length - 1;
      const values = option.series.map(series => series.data[index]);
      if (Math.abs(values.reduce((sum, value) => sum + value, 0) - 100) > 0.5) return false;
      const value = values.find(value => value > 0);
      const [x, y] = chart.convertToPixel({ gridIndex: 0 }, [value / 2, index]);
      const rect = host.getBoundingClientRect();
      return { x: rect.left + x, y: rect.top + y, label: labels[index] };
    }, { host, core });
    target = await hit.jsonValue();
    await hit.dispose();
  } finally {
    await core.dispose();
    await host.dispose();
  }
  await page.mouse.click(target.x, target.y);
  await page.waitForFunction(label =>
    new URLSearchParams(location.hash.split('?')[1]).get('cam') === label, target.label);
  await clickChartAction(chartCard(page, 'Top Camera Models'), 'Open Top Camera Models in Chart Explorer');
  await active(page, 'Chart Explorer');
  const chartHash = hash(page);
  const params = new URLSearchParams(chartHash.split('?')[1]);
  assert.equal(params.get('e.type'), 'stacked_hbar_100');
  assert.equal(params.get('e.bunk'), '1');
  assert.equal(params.get('e.xtop'), '15');
  assert.equal(params.get('e.top'), '50');
  assert.equal(params.get('cam'), target.label);
  assert.equal(params.get('media'), 'p,v');

  await page.goBack();
  await expectModes('100%', '100%');
  await clickChartAction(chartCard(page, 'Top Lenses'), 'Open Top Lenses in Chart Explorer');
  await active(page, 'Chart Explorer');
  const lensParams = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(lensParams.get('e.type'), 'stacked_hbar_100');
  assert.equal(lensParams.get('e.x'), 'lens');
  assert.equal(lensParams.get('e.bunk'), '1');
  await page.goBack();
  await expectModes('100%', '100%');
  await clickChartAction(chartCard(page, 'Top Camera Models'), 'Open Top Camera Models in Chart Explorer');
  await active(page, 'Chart Explorer');
  assert.equal(hash(page), chartHash);
  await page.reload();
  assert.equal(await page.getByRole('checkbox', { name: 'Keep Unknown in the breakdown' }).isChecked(), true);
  await page.locator('#exp-save-title').fill('Camera usage test');
  await saveFirstChart(page, 'Camera usage test');
  await openDashboard(page, 'My charts');
  await page.reload();
  await clickChartAction(chartCard(page, 'Camera usage test'), 'Open Camera usage test in Chart Explorer');
  assert.equal(hash(page), chartHash);
});
