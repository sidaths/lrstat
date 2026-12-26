import { holdWorkspaceLock } from './workspace-lock.mjs';
import { selectPreset } from './explorer-preset.mjs';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { createEmptyDashboard, openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';

let server, browser, origin;
before(async () => {
  server = await createServer({
    // Parallel browser suites must not replace one another's optimized modules.
    cacheDir: 'node_modules/.vite-tests/navigation',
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

async function start(t, path, { hasTouch = false } = {}) {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block', hasTouch });
  t.after(() => context.close());
  const errors = [];
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.includes('PRIVATE') || url.search.includes('PRIVATE')) errors.push('Label in request');
    return route.continue();
  });
  await page.goto(origin + '/' + path);
  return page;
}

const hash = page => new URL(page.url()).hash;
const link = (page, name) => page.getByRole('link', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const active = (page, name) => link(page.getByRole('banner'), name).and(page.locator('[aria-current="page"]')).waitFor();
const total = (page, n) => page.locator('.kpi-value').first().filter({ hasText: new RegExp('^' + n + '$') }).waitFor();

async function failNextFilterUrl(page, fragment) {
  await page.evaluate(fragment => {
    const original = history.replaceState;
    history.replaceState = function (...args) {
      if (String(args[2]).includes(fragment)) {
        history.replaceState = original;
        throw new DOMException('Could not update the selected history entry', 'SecurityError');
      }
      return original.apply(this, args);
    };
  }, fragment);
}

async function trackExplorerQueries(page) {
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine.queryExplorer.bind(duckdbEngine);
    window.explorerQueries = 0;
    duckdbEngine.queryExplorer = (...args) => { window.explorerQueries++; return query(...args); };
  });
  return () => page.evaluate(() => window.explorerQueries);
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
  await page.getByRole('button', { name: /Go to slide .*At 50 mm/ }).click();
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

for (const [id, marker, tab, title] of [
  ['yearCamera', /Go to slide .*one camera/, 'Overview', 'Shots per Year by Camera Model'],
  ['develop', /Go to slide .*Which edits/, 'Develop & AI', 'Develop & AI Feature Adoption by Year'],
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
    await page.getByRole('button', { name: marker }).click();
    const preview = await readSeries(page.locator(`[data-slide="${id}"][data-active=true] .chart-host`));
    await page.getByRole('link', { name: /^Explore this example/ }).click();
    await active(page, tab);
    const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title }) });
    assert.deepEqual(await readSeries(card.locator('.chart-host')), preview);
  });
}

test('the welcome clusters open Travel on all 3,008 geotagged photos', async t => {
  const page = await start(t, '');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: /Go to slide .*Where do my photos cluster/ }).click();
  await page.getByRole('link', { name: /Explore this example.*Where do my photos cluster/ }).click();
  await active(page, 'Travel & Map');
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.has('country'), false);
  assert.equal(params.get('v.map'), 'gps');
  assert.equal(params.has('v.view'), false);
  assert.equal(params.has('bbox'), false);
  // The grid refines to suit the viewport. The same photos stay in view.
  await page.locator('.world-map-card').getByText(/clusters .*3,008 items in view/).first().waitFor();
});

for (const touch of [false, true]) {
  test(`welcome clusters reveal details on ${touch ? 'tap on a narrow phone' : 'hover, zoom and drag'}`, async t => {
    const page = await start(t, '', { hasTouch: touch });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (touch) await page.setViewportSize({ width: 320, height: 900 });
    await page.getByRole('button', { name: /Go to slide .*Where do my photos cluster/ }).click();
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

  await page.goto(origin + '/#/overview?sample=1&media=p,vc');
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
  const csv = card.getByRole('button', { name: 'Download calendar totals as CSV' });
  const png = card.getByRole('button', { name: 'Save Activity Calendar screenshot as PNG' });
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
  const download = async action => {
    const pending = page.waitForEvent('download');
    await action.click();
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
    await page.setViewportSize({ width, height: 844 });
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
    await page.setViewportSize({ width, height: 844 });
    assert.deepEqual(await checkYear(), { columns: 4, rows: 3 });
    await checkHeight(440);
    assert.equal((await card.boundingBox()).height, monthHeights.get(width));
  }
  await card.getByRole('button', { name: 'View Activity Calendar full screen' }).click();
  assert.deepEqual(await checkYear(), { columns: 4, rows: 3 });
  assert.ok((await year.boundingBox()).height > 540, 'The year plot expands with the fullscreen card');
  await button(card, 'Exit full screen for Activity Calendar').click();
  await button(card, 'View Activity Calendar full screen').waitFor();
  await page.setViewportSize({ width: 320, height: 844 });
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
  await card.getByRole('button', { name: `Open ${boardTitle} in Chart Explorer` }).click();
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
  await card.getByRole('button', { name: 'Open Activity Calendar in Chart Explorer' }).click();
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
  await page.goto(origin + '/#/explorer?sample=1&e.type=calendar&e.period=2025-01');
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
  const page = await start(t, '#/explorer?sample=1&e.type=calendar&e.activity=develop&e.period=2019-06-22');
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const { hours, series, legend } = await readCalendarBars(card);
  assert.deepEqual(hours, Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0') + ':00'));
  assert.ok(series.every(s => s.type === 'bar' && s.stack === 'total'));
  assert.deepEqual(legend, series.map(s => s.name));
  assert.deepEqual(legend.sort(), ['Contrast', 'Crop', 'Exposure', 'Local Exposure', 'Retouch']);
  const totals = hours.map((_, hour) => series.reduce((sum, s) => sum + s.data[hour], 0));
  assert.deepEqual(totals, hours.map((_, h) => ({ 5: 2, 6: 3, 22: 5 })[h] ?? 0));
  await card.locator('.activity-calendar-hours .chart-host').evaluate(async host => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    echarts.getInstanceByDom(host).dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: 22 });
  });
  const tooltip = card.locator('.chart-axis-tooltip');
  await tooltip.getByText('22:00', { exact: true }).waitFor();
  assert.match(await tooltip.innerText(), /Total\s*5/);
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
  const day = card.getByRole('button', { name: /June 22, 2019, 10 Develop actions/ });
  await day.hover();
  const tooltip = page.getByRole('tooltip');
  await tooltip.getByText('Develop Tool', { exact: true }).waitFor();
  await tooltip.getByText('Contrast', { exact: true }).waitFor();
  for (const [tool, count] of [['Contrast', '3'], ['Crop', '1']]) {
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
  await button(subjects, 'Develop').tap();
  assert.equal(await search.inputValue(), 'clarity');
  await button(page, 'Develop Tools by Edit Year').waitFor();
  assert.equal(await button(page, 'Saved Develop Tools').count(), 0);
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

async function readExplorerYearSeries(page, seriesCount, type = 'bar') {
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  try {
    const result = await page.waitForFunction(({ core: { echarts }, seriesCount, type }) => {
      const host = document.querySelector('.explorer-preview .chart-host');
      const option = host && echarts.getInstanceByDom(host)?.getOption();
      const series = option?.series?.filter(entry => !entry.id?.startsWith('__lrstat_median__:'));
      if (host?.style.opacity !== '1' || series?.length !== seriesCount) return false;
      if (!option.xAxis?.[0]?.data?.length || !series.every(entry => entry.type === type)) return false;
      return {
        years: option.xAxis[0].data,
        series: series.map(({ name, data }) => ({ name, data })),
      };
    }, { core, seriesCount, type });
    const bars = await result.jsonValue();
    await result.dispose();
    return bars;
  } finally {
    await core.dispose();
  }
}

const toolPicker = page => page.getByRole('button', { name: /^Develop tools:/ });

async function chooseTools(page, ...names) {
  await toolPicker(page).click();
  const dialog = page.getByRole('dialog', { name: 'Develop tools', exact: true });
  if (names.length === 0) await button(dialog, 'All tools').click();
  for (const name of names) await dialog.getByRole('checkbox', { name, exact: true }).check();
  await button(dialog, 'Apply').click();
  await dialog.waitFor({ state: 'hidden' });
}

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

  // The sample has 104 events in 2019, 106 for items captured that year,
  // and just 79 items whose most recent export occurred in 2019.
  const { years, series } = await readExplorerYearSeries(page, 1);
  assert.deepEqual(years, ['2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026']);
  assert.deepEqual(series[0].data, [104, 71, 133, 184, 214, 271, 198, 151]);
  await button(page, 'Show underlying data table').click();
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
  const breakdown = await readExplorerYearSeries(page, 5);
  const exposure = [154, 141, 194, 229, 289, 310, 317, 200];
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

  // One Exposure action on a 2020 capture occurred in 2021.
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('group', { name: 'Years' }).getByRole('button', { name: '2020', exact: true }).click();
  await button(dialog, 'Apply').click();
  assert.equal(params().get('y'), '2020');
  const captures2020 = await readExplorerYearSeries(page, 1);
  assert.deepEqual(captures2020.years, ['2020', '2021']);
  assert.deepEqual(captures2020.series[0].data, [141, 1]);

  await chooseTools(page);
  await page.getByRole('heading', { name: 'Develop Actions by Edit Year (UTC)', exact: true }).waitFor();
  assert.equal(params().has('e.tool'), false);
  const allTools = await readExplorerYearSeries(page, 1);
  assert.deepEqual(allTools.years, captures2020.years);
  assert.deepEqual(allTools.series[0].data, [420, 3]);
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
  assert.equal((await dimension.innerText()).trim(), 'Year');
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

  await button(page, 'Show underlying data table').click();
  await preview.getByRole('columnheader', { name: 'Shoot', exact: true }).waitFor();
  await preview.getByRole('cell', { name: ranking[0][0], exact: true }).waitFor();
  const title = 'Most editing by shoot';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('.custom-board-slot').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await card.waitFor();
  assert.deepEqual(await readRanking('.custom-board-slot'), ranking);
  await button(card, `Open ${title} in Chart Explorer`).click();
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
  for (const index of [0, 2, 3]) {
    await editor.getByRole('tab', { name: labels[index], exact: true }).click();
    await verifyView(index);
  }

  assert.equal(await titleInput.inputValue(), '');
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('.custom-board-slot').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const viewPicker = card.getByRole('group', { name: 'Chart view', exact: true });
  await viewPicker.getByRole('button', { name: labels[3], exact: true, pressed: true }).waitFor();
  assert.deepEqual(await viewPicker.getByRole('button').allTextContents(), labels);
  await button(card, `Open ${title} in Chart Explorer`).click();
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
  assert.deepEqual(plot.series.find(series => series.name === 'Exposure').data, [154, 141, 194, 229, 289, 310, 317, 200]);

  await button(page, 'Chart Type').click();
  await page.getByRole('listbox', { name: 'Chart Type' }).getByRole('option', { name: 'Line', exact: true }).click();
  assert.deepEqual(await readExplorerYearSeries(page, 3, 'line'), plot);
  await page.getByLabel('Card title').fill('Selected tools over time');
  await saveFirstChart(page, 'Selected tools over time');
  await page.reload();
  await openDashboard(page, 'My charts');
  await button(page, 'Open Selected tools over time in Chart Explorer').click();
  await page.getByRole('button', { name: 'Develop tools: 3 tools selected' }).waitFor();
  assert.deepEqual(await readExplorerYearSeries(page, 3, 'line'), plot);
});

test('Compare Develop Tools finds recorded names and exports a median date for each chosen tool', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=bar&e.by=none&e.m=develop_actions');
  await page.getByRole('searchbox', { name: 'Search presets' }).fill('compare retouch');
  await button(page, 'Compare Develop Tools').click();
  await chooseTools(page, 'Exposure', 'Retouch');
  const plot = await readExplorerYearSeries(page, 2, 'line');
  assert.deepEqual(plot.series.map(series => series.name).sort(), ['Exposure', 'Retouch']);
  assert.match(await page.getByLabel('Card title').getAttribute('placeholder'), /^Exposure vs Retouch · /);
  assert.ok(await page.locator('#exp-median').isChecked());
  const [file] = await Promise.all([
    page.waitForEvent('download'), button(page, 'Download underlying data as CSV').click(),
  ]);
  const csv = await readFile(await file.path(), 'utf8');
  assert.match(csv, /"Exposure",.*,"exposure,retouch",2023-09-16$/m);
  assert.match(csv, /"Retouch",.*,"exposure,retouch",2023-12-09$/m);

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
    '3,415', '1,913', '7', '19', '22', '817', '56.7%', '34h 53m',
  ]);
  const captions = page.locator('.kpi-sub');
  assert.deepEqual((await captions.allTextContents()).slice(1, -1), [
    '1.8 shots/day', '7 brands', '9 brands', '26 city names', '23.9% pick rate', '1,938 edited',
  ]);
  const exactDates = ['1 Jan 2019 – 27 Dec 2026', '4 Jan 2019 – 28 Dec 2026'];
  await page.setViewportSize({ width: 1600, height: 900 });
  assert.deepEqual(await captions.locator('.kpi-date-exact').allTextContents(), exactDates);
  assert.equal(await captions.locator('.kpi-date-compact:visible').count(), 0);
  await checkKpiGrid(page);
  const compact = captions.locator('.kpi-date-compact:visible');
  assert.deepEqual(await compact.allTextContents(), ['Jan 2019 – Dec 2026', 'Jan 2019 – Dec 2026']);
  assert.deepEqual(await captions.filter({ has: page.locator('.kpi-date-compact:visible') })
    .evaluateAll(items => items.map(item => item.title)), exactDates);

  await page.goto(origin + '/#/overview?sample=1&d=2026-08-04..2026-10-24');
  await total(page, '81');
  await ready();
  assert.equal(await page.locator('.kpi-value').last().innerText(), '54m 2s');
  assert.equal(await compact.count(), 0);
  assert.deepEqual(await page.locator('.kpi-date-range').allTextContents(), [
    '4 Aug – 23 Oct 2026', '5 Aug – 25 Oct 2026',
  ]);
  await checkKpiGrid(page);

  await page.goto(origin + '/#/overview?sample=1&cbrand=Canon');
  await total(page, '683');
  assert.deepEqual((await captions.allTextContents()).slice(2, 4), ['1 brand', '2 brands']);
  await page.goto(origin + '/#/overview?sample=1&lbrand=Sigma');
  await total(page, '172');
  assert.deepEqual((await captions.allTextContents()).slice(2, 4), ['2 brands', '1 brand']);
  await page.goto(origin + '/#/overview?sample=1&lbrand=Fujifilm');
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
  assert.equal(await card('AI Denoise').locator('.kpi-sub:visible').innerText(), '0 SR · 0 Raw Details');
  assert.equal(await card('HDR Edit Mode').locator('.kpi-sub:visible').innerText(), '187 B&W · 331 Point Color');
  const external = card('External / PS Edits');
  const share = external.locator('.kpi-sub');
  assert.equal(await external.locator('.kpi-value').innerText(), '97');
  assert.equal(await share.innerText(), '2.84% of 3,415');
  assert.match(await share.getAttribute('title'), /PSD.*Edit marker.*editing app is unknown/);
  await page.goto(origin + '/#/develop?sample=1&cbrand=Canon');
  await external.getByText('1.90% of 683', { exact: true }).waitFor();
  assert.equal(await external.locator('.kpi-value').innerText(), '13');
  await page.goto(origin + '/#/develop?sample=1&country=Unavailable');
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
  await page.goto(origin + '/#/travel?sample=1&country=Unavailable');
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

  await page.goto(origin + '/#/culling?sample=1&media=v');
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

    await button(page, `Open ${title} in Chart Explorer`).click();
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
  await button(page, 'Open Rated 3★ or Higher by Camera Model in Chart Explorer').click();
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
  await page.getByText('Rated 3★ or Higher by Camera Model', { exact: true }).waitFor();
  assert.equal(hash(page), source);
  await page.reload();
  await page.getByText('Rated 3★ or Higher by Camera Model', { exact: true }).waitFor();
});

test('Explorer stack scale shares count rows and keeps orientation, limits and history', async t => {
  const page = await start(t, '?perf=1#/explorer?sample=1&e.type=stacked_hbar&e.x=lens&e.top=4&e.xtop=3&media=p,v');
  await page.setViewportSize({ width: 390, height: 844 });
  const scale = page.getByRole('group', { name: 'Stack scale' });
  const selected = name => scale.getByRole('button', { name, pressed: true, exact: true }).waitFor();
  await selected('Count');
  await button(page, 'Show underlying data table').click();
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
  await button(page, 'Open Lens shares in Chart Explorer').click();
  await selected('100%');
  assert.equal(hash(page), normalized);
});

test('Overview opens with all years and an independent camera limit in Explorer', async t => {
  const page = await start(t, '#/overview?sample=1');
  await button(page, 'Open Shots per Year by Camera Model in Chart Explorer').click();
  const categories = page.getByRole('group', { name: 'Category limit mode' });
  const all = categories.getByRole('button', { name: 'All', pressed: true });
  const series = page.getByRole('slider', { name: 'Top series' });
  const years = page.getByRole('slider', { name: 'Top categories' });
  await all.waitFor();
  assert.equal(await series.inputValue(), '20');
  assert.equal(await years.count(), 0);
  await button(page, 'Show underlying data table').click();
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
  await button(page, 'Show underlying data table').click();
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
    await page.goto(origin + '/#/explorer?sample=1&' + state);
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
  await button(page, 'Open Pick Rate by Camera Model in Chart Explorer').click();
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
    await page.goto(origin + '/#/explorer?' + params);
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

  await page.goto(origin + '/#/explorer?sample=1&e.type=bar&e.x=camera&e.by=none&e.top=6');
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
  await button(page, 'Open Top Camera Models in Chart Explorer').click();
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
  await button(page, 'Open Top Lenses in Chart Explorer').click();
  await active(page, 'Chart Explorer');
  const lensParams = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(lensParams.get('e.type'), 'stacked_hbar_100');
  assert.equal(lensParams.get('e.x'), 'lens');
  assert.equal(lensParams.get('e.bunk'), '1');
  await page.goBack();
  await expectModes('100%', '100%');
  await button(page, 'Open Top Camera Models in Chart Explorer').click();
  await active(page, 'Chart Explorer');
  assert.equal(hash(page), chartHash);
  await page.reload();
  assert.equal(await page.getByRole('checkbox', { name: 'Keep Unknown in the breakdown' }).isChecked(), true);
  await page.locator('#exp-save-title').fill('Camera usage test');
  await saveFirstChart(page, 'Camera usage test');
  await openDashboard(page, 'My charts');
  await page.reload();
  await button(page, 'Open Camera usage test in Chart Explorer').click();
  assert.equal(hash(page), chartHash);
});

test('Gear lens spec links keep unknown secondary values visible', async t => {
  const page = await start(t, '#/gear?sample=1');
  for (const [title, category, breakdown] of [
    ['Prime vs. Zoom', 'lens_type', 'lens_speed_class'],
    ['Lens Speed Class', 'lens_speed_class', 'lens_type'],
  ]) {
    await button(page, `Open ${title} in Chart Explorer`).click();
    await active(page, 'Chart Explorer');
    const params = new URLSearchParams(hash(page).split('?')[1]);
    assert.equal(params.get('e.x'), category);
    assert.equal(params.get('e.by'), breakdown);
    assert.equal(params.get('e.bunk'), '1');
    assert.equal(await page.getByRole('checkbox', { name: 'Keep Unknown in the breakdown' }).isChecked(), true);
    await page.goBack();
    await active(page, 'Gear & Optics');
  }
});

async function readHeatmap(plot) {
  const page = plot.page();
  const host = await plot.elementHandle();
  const charts = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  try {
    const reading = await page.waitForFunction(({ host, charts: { echarts } }) => {
      const option = echarts.getInstanceByDom(host)?.getOption();
      const values = option?.series?.[0]?.data;
      if (!values?.length || option.series[0].type !== 'heatmap') return false;
      const xs = option.xAxis[0].data;
      const ys = option.yAxis[0].data;
      return { xs, ys, cells: values.map(([x, y, metric]) => [xs[x], ys[y], metric]) };
    }, { host, charts });
    return await reading.jsonValue();
  } finally {
    await charts.dispose();
    await host.dispose();
  }
}

for (const [tab, title, fixedX, fixedY] of [
  ['overview', 'Shooting Activity: Year × Month', 1, 12],
  ['gear', 'Focal Length (35mm) × Aperture Heatmap', 11, 9],
]) {
  test(`${tab} heatmap keeps empty buckets in Explorer links and saved cards`, async t => {
    const page = await start(t, `#/${tab}?sample=1&d=2023-12-31..2024-01-01`);
    const dashboard = page.locator('section.card').filter({
      has: page.getByRole('heading', { name: title, exact: true }),
    });
    const source = await readHeatmap(dashboard.locator('.chart-host'));
    assert.equal(source.xs.length, fixedX);
    assert.equal(source.ys.length, fixedY);
    assert.ok(source.cells.length < fixedX * fixedY);

    await button(page, `Open ${title} in Chart Explorer`).click();
    const explorer = page.locator('.explorer-layout .chart-host');
    assert.deepEqual(await readHeatmap(explorer), source);
    await page.reload();
    assert.deepEqual(await readHeatmap(explorer), source);

    const [file] = await Promise.all([
      page.waitForEvent('download'), button(page, 'Download underlying data as CSV').click(),
    ]);
    const csv = (await readFile(await file.path(), 'utf8')).trim().split('\n').slice(1);
    assert.deepEqual(csv.map(row => row.split(',').slice(0, 4).join(',')),
      source.cells.map(([x, y, count]) => `"${x}","${y}",${count},${count}`));

    await page.locator('#exp-save-title').fill('Saved heatmap');
    await saveFirstChart(page, 'Saved heatmap');
    await openDashboard(page, 'My charts');
    const card = page.locator('section.card').filter({
      has: page.getByRole('heading', { name: 'Saved heatmap', exact: true }),
    });
    assert.deepEqual(await readHeatmap(card.locator('.chart-host')), source);
  });
}

for (const title of ['File Formats', 'Pick Rate by Camera Model']) {
  test(`Culling ${title} can switch to a heatmap immediately after opening Explorer`, async t => {
    const page = await start(t, '#/culling?sample=1');
    await button(page, `Open ${title} in Chart Explorer`).click();
    await page.locator('#exp-chart-type').click();
    await page.getByRole('option', { name: '2D Heatmap', exact: true }).click();
    assert.match(await page.locator('#exp-y-dim').innerText(), /Month of Year/);
    const plot = page.locator('.explorer-layout .chart-host');
    const result = await readHeatmap(plot);
    assert.equal(result.ys.length, 12);
    await page.reload();
    assert.deepEqual(await readHeatmap(plot), result);
  });
}

test('Explorer remembers median choices in history and saved cards', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=line&e.x=year_month&e.by=none');
  // Check the live ECharts option after each asynchronous query as well
  // as the checkbox. An old secondary axis must not survive a change.
  const expectLine = async (axis, savedCard = false) => {
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    try {
      await page.waitForFunction(({ axis, savedCard, core: { echarts } }) => {
        const plot = [...document.querySelectorAll('.chart-host')].find(el =>
          !savedCard || el.closest('.card')?.textContent.includes('Monthly exposure'));
        if (!plot) return false;
        const option = echarts.getInstanceByDom(plot)?.getOption();
        if (option?.series?.[0]?.data?.length !== 96) return false;
        const line = option.series.find(s => s.markLine)?.markLine.data[0];
        if (axis === 'x') return option.xAxis.length === 2 && Number.isFinite(line?.xAxis);
        if (option.xAxis.length !== 1) return false;
        return axis === 'y'
          ? line?.yAxis === 400 && line.lineStyle.opacity === 1 && line.label.show &&
            line.label.formatter === 'Median photo ISO: 400'
          : !line;
      }, { axis, savedCard, core });
    } finally {
      await core.dispose();
    }
  };
  const chooseMetric = async metric => {
    await page.locator('#exp-metric').click();
    await page.locator(`[role=option][id$="-opt-${metric}"]`).click();
  };
  const dates = page.getByRole('checkbox', { name: /Median Capture Date/ });
  const iso = page.getByRole('checkbox', { name: 'Median photo ISO · horizontal line', exact: true });
  assert.equal(await dates.isChecked(), true);
  await expectLine('x');
  await dates.uncheck();
  await expectLine('off');
  assert.match(hash(page), /e\.median=off/);
  await page.goBack();
  await page.waitForSelector('#exp-median:checked');
  await chooseMetric('avg_iso');
  assert.equal(await iso.isChecked(), false);
  await expectLine('off');
  await iso.check();
  await expectLine('y');
  const saved = hash(page);
  assert.match(saved, /e\.median=y/);
  await page.reload();
  assert.equal(await iso.isChecked(), true);
  await page.locator('#exp-save-title').fill('Monthly exposure');
  await saveFirstChart(page, 'Monthly exposure');
  await chooseMetric('pick_rate');
  assert.equal(await page.locator('#exp-median').count(), 0);
  assert.doesNotMatch(hash(page), /e\.median/);
  await openDashboard(page, 'My charts');
  await expectLine('y', true);
  await button(page, 'Open Monthly exposure in Chart Explorer').click();
  assert.equal(await iso.isChecked(), true);
  assert.equal(hash(page), saved);
  await selectPreset(page, 'Pick Rate by Lens');
  await button(page.getByRole('dialog', { name: 'Use this preset?' }), 'Apply to card').click();
  await button(page, 'Update card').waitFor();
  assert.equal(await page.locator('#exp-median').count(), 0);
  assert.doesNotMatch(hash(page), /e\.median/);
});

test('Explorer keeps a single median label visible and reveals breakdown labels on hover', async t => {
  const route = '#/explorer?sample=1&e.type=area&e.x=year_month&e.m=avg_iso&e.median=y';
  const page = await start(t, `${route}&e.by=none`);
  const plot = page.locator('.chart-host').first();

  for (const breakdown of ['none', 'camera']) {
    const multiple = breakdown === 'camera';
    if (multiple) await page.goto(`${origin}/${route}&e.by=${breakdown}`);
    await plot.scrollIntoViewIfNeeded();
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    try {
      const expectMedian = visible => page.waitForFunction(({ multiple, visible, core: { echarts } }) => {
        const chart = echarts.getInstanceByDom(document.querySelector('.chart-host'));
        if (!chart?.getZr().animation.isFinished()) return false;
        const markers = chart.getOption().series?.flatMap(s => s.markLine?.data ?? []) ?? [];
        if (multiple ? markers.length < 2 : markers.length !== 1) return false;
        const visibleLines = markers.filter(m => Number.isFinite(m.yAxis) && m.lineStyle.opacity === 1);
        if (visibleLines.length !== 1 || (!multiple && visibleLines[0].yAxis !== 400)) return false;
        if (visibleLines[0].label.show !== visible) return false;
        // Check the painted text too. A merged option can leave a stale label on the canvas.
        const labels = chart.getZr().storage.getDisplayList()
          .filter(el => el.type === 'tspan' && el.style.text?.startsWith('Median photo ISO:'));
        if (!visible) return labels.length === 0;
        return labels.length === 1 && visibleLines[0].label.fontWeight === 'normal' &&
          (multiple ? /^Median photo ISO: [\d,.]+$/.test(labels[0].style.text)
            : labels[0].style.text === 'Median photo ISO: 400');
      }, { multiple, visible, core });

      await expectMedian(!multiple);
      const { x, y, top } = await plot.evaluate(async host => {
        const { echarts } = await import('/src/lib/echartsCore.ts');
        const chart = echarts.getInstanceByDom(host);
        const [series] = chart.getOption().series;
        const readings = series.data.flatMap((value, index) => Number.isFinite(value) ? [[index, value]] : []);
        const [px, py] = chart.convertToPixel({ seriesIndex: 0 }, readings[Math.floor(readings.length / 2)]);
        const rect = host.getBoundingClientRect();
        return { x: rect.left + px, y: rect.top + py, top: rect.top };
      });
      await page.mouse.move(x, y);
      await expectMedian(true);
      await page.mouse.move(x, top + 7);
      await expectMedian(!multiple);
      await page.mouse.move(0, 0);
    } finally {
      await core.dispose();
    }
  }
});

test('manual fragment edits and history restore Cleanup without transferring a draft', async t => {
  const page = await start(t, '#/cleanup?sample=1&v.field=country');
  const countries = page.getByRole('region', { name: 'Countries', exact: true });
  const search = countries.getByRole('searchbox', { name: 'Search countries', exact: true });
  await search.waitFor();
  await page.evaluate(() => { location.hash = '#/cleanup?sample=1&v.field=lens'; });
  await button(page.getByRole('region', { name: 'Lenses', exact: true }), 'Lens rules').click();
  const pattern = page.getByPlaceholder(/^Regex pattern/).first();
  await pattern.fill('PRIVATE draft');
  await page.goBack();
  await search.waitFor();
  await button(countries, 'Country rules').click();
  assert.equal(await pattern.inputValue(), '');
  await page.goForward();
  await button(page.getByRole('region', { name: 'Lenses', exact: true }), 'Lens rules').click();
  assert.equal(await pattern.inputValue(), '');
});

test('gear links restore an explicit brand plus a model minus an exclusion', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const lenses = page.locator('[data-filter-id="lens"] .sfd-trigger');
  const picker = page.getByRole('dialog', { name: 'Lenses filter' });
  await lenses.click();
  // Sony (465) plus the Canon (178), excluding one Sony model (123).
  await picker.getByRole('checkbox', { name: /^Sony / }).check();
  await picker.getByRole('checkbox', { name: /^EF 50mm/ }).check();
  await button(page, 'Exclude FE 35mm F1.4 ZA').click();
  await picker.getByText('520 matching').waitFor();
  await button(page, 'Apply').click();
  await total(page, '520');
  const mixed = hash(page);
  assert.equal(mixed, '#/overview?sample=1&lens=EF+50mm+f%2F1.2L+USM&lbrand=Sony&lens.exclude=FE+35mm+F1.4+ZA');
  await page.reload();
  await total(page, '520');
  await lenses.click();
  await button(page, 'Undo exclusion of FE 35mm F1.4 ZA').click();
  await picker.getByText('643 matching').waitFor();
  await button(page, 'Apply').click();
  await total(page, '643');
  await page.goBack();
  await total(page, '520');
  assert.equal(hash(page), mixed);
});


test('a map link preserves the applied date-line rectangle independently of the live view', async t => {
  const area = 'bbox=-15.1234567890123,30,170,-170';
  const startHash = '#/travel?sample=1&' + area + '&v.view=-25,40,165,-165';
  const page = await start(t, startHash);
  const map = page.locator('.gps-map-stage canvas').first();
  const locationNames = pressed => page.getByRole('button', { name: 'Location Names', exact: true, pressed });
  await map.waitFor();
  await button(page, 'Location Names').click();
  await locationNames(true).waitFor();
  assert.equal(hash(page), startHash + '&v.by=source');
  await link(page, 'Gear & Optics').click();
  assert.equal(hash(page), '#/gear?sample=1&' + area);
  await page.goBack();
  await locationNames(true).waitFor();
  await map.waitFor();
  await page.goBack();
  await locationNames(false).waitFor();
  assert.equal(hash(page), startHash);
  await page.goForward();
  await page.goForward();
  await active(page, 'Gear & Optics');
  assert.equal(hash(page), '#/gear?sample=1&' + area);
});

test('copying a link omits private filters and viewport by default without changing history', async t => {
  const path = '#/travel?sample=1&bbox=-15,30,170,-170&kw=PRIVATE+label&v.view=-25,40,165,-165&v.by=source';
  const page = await start(t, '?perf=1' + path, { hasTouch: true });
  await active(page, 'Travel & Map');
  await page.getByRole('region', { name: 'Sample catalog notice' }).waitFor();
  await page.setViewportSize({ width: 375, height: 720 });
  const toast = page.locator('.info-toast');
  assert.equal(await toast.count(), 0);
  const originalLength = await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async value => { window.copied = value; } },
    });
    return history.length;
  });
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  const dialog = page.getByRole('dialog', { name: 'Copy view link' });
  const preview = dialog.getByRole('textbox', { name: /View link/ });
  const clean = origin + '/#/travel?sample=1&v.by=source';
  assert.equal(await preview.inputValue(), clean);
  await dialog.getByText(/^The link shares settings only and opens the sample catalog\./).waitFor();
  assert.equal(await toast.count(), 0);
  assert.equal(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth), true);

  await dialog.getByText('This link excludes filters and map area.', { exact: true }).waitFor();
  await button(dialog, 'Copy link').tap();
  await dialog.getByText('Link copied').waitFor();
  assert.equal(await toast.count(), 0);
  const copied = await page.evaluate(() => window.copied);
  assert.equal(copied, clean);
  await dialog.getByRole('checkbox', { name: 'Include filters and map area' }).check();
  assert.equal(await preview.inputValue(), origin + '/' + path);
  assert.equal(await preview.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await button(dialog, 'Copy link').click();
  await dialog.getByText('Link copied').waitFor();
  assert.equal(await toast.count(), 0);
  assert.equal(await page.evaluate(() => window.copied), origin + '/' + path);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => history.length), originalLength);
  assert.equal(page.url(), origin + '/?perf=1' + path);

  await page.goto(copied);
  await active(page, 'Travel & Map');
  await page.getByRole('region', { name: 'Sample catalog notice' }).waitFor();
  assert.equal(await toast.count(), 0);
});

test('Built-in chart save notices restart, pause for hover and focus, and respect reduced motion', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const title = 'Shots per Year by Camera Model';
  const boardName = 'Analysis and charts for our complete travel photo archive';
  const add = button(page, `Add ${title} to dashboard`);
  const dialog = page.getByRole('dialog', { name: 'Add to dashboard' });
  const toast = page.locator('.info-toast');
  const message = toast.getByRole('status').filter({ hasText: `Saved to ${boardName}.` });
  const dismiss = button(toast, 'Dismiss notification');
  const ring = toast.locator('.info-toast-progress');
  const save = async () => {
    await add.click();
    await button(dialog, 'Add card').click();
    await dialog.waitFor({ state: 'hidden' });
    await message.waitFor();
  };

  await add.click();
  await button(dialog, 'Create dashboard…').click();
  const manager = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await manager.getByLabel('Dashboard name').fill(boardName);
  await button(manager, 'Create dashboard and save chart').click();
  await dialog.waitFor({ state: 'hidden' });
  await message.waitFor();
  const countdown = await ring.evaluateHandle(el => el.getAnimations()[0]);
  assert.equal(await countdown.evaluate(animation => animation.effect.getTiming().duration), 10_000);

  const readCountdown = () => countdown.evaluate(async animation => {
    await animation.ready;
    return { time: animation.currentTime, state: animation.playState };
  });
  // Seek the actual countdown so the test needn't wait for it to drain.
  await countdown.evaluate(animation => { animation.currentTime = 4000; });
  const closeIcon = dismiss.locator('.info-toast-close-icon');
  const buttonSize = await dismiss.boundingBox();
  await dismiss.hover();
  await closeIcon.waitFor();
  assert.deepEqual(await dismiss.boundingBox(), buttonSize);
  await message.hover();
  const paused = await readCountdown();
  assert.equal(paused.state, 'paused');
  const drain = await ring.evaluate(el => parseFloat(getComputedStyle(el).strokeDashoffset));
  assert.ok(drain > 0 && drain < 1, 'the circle should be partially drained');

  await closeIcon.waitFor({ state: 'hidden' });
  await page.getByRole('contentinfo').getByRole('link').last().focus();
  await page.keyboard.press('Tab');
  assert.equal(await dismiss.evaluate(el => el.matches(':focus-visible')), true);
  assert.ok(await closeIcon.isVisible());
  assert.deepEqual(await dismiss.boundingBox(), buttonSize);
  await page.mouse.move(1, 1);
  assert.deepEqual(await readCountdown(), paused);
  await message.hover();
  await page.keyboard.press('Shift+Tab');
  assert.deepEqual(await readCountdown(), paused);
  await page.mouse.move(1, 1);
  const resumed = await readCountdown();
  assert.equal(resumed.state, 'running');
  assert.ok(resumed.time >= paused.time && resumed.time < paused.time + 1000);

  const exit = await toast.evaluate((el, animation) => {
    const top = el.getBoundingClientRect().top;
    return new Promise(resolve => {
      const timeout = setTimeout(() => resolve(null), 2000);
      el.addEventListener('animationstart', event => {
        if (event.target !== el) return;
        const [leaving] = el.getAnimations();
        leaving.pause();
        leaving.currentTime = 100;
        clearTimeout(timeout);
        resolve({
          duration: leaving.effect.getTiming().duration,
          opacity: Number(getComputedStyle(el).opacity),
          offset: el.getBoundingClientRect().top - top,
        });
        leaving.finish();
      });
      animation.finish();
    });
  }, countdown);
  assert.ok(exit, 'the notice should animate its exit');
  assert.equal(exit.duration, 200);
  assert.ok(exit.opacity > 0 && exit.opacity < 1);
  assert.ok(exit.offset < 0 && exit.offset >= -6);
  await toast.waitFor({ state: 'detached' });

  await save();
  const restartedAt = await ring.evaluate(async el => {
    const [animation] = el.getAnimations();
    await animation.ready;
    return animation.currentTime;
  });
  assert.ok(restartedAt >= 0 && restartedAt < paused.time);
  await dismiss.click();
  await toast.waitFor({ state: 'detached' });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await save();
  const exitAnimations = await toast.evaluateHandle(el => {
    let started = 0;
    el.addEventListener('animationstart', event => { if (event.target === el) started++; });
    el.querySelector('.info-toast-progress').getAnimations()[0].finish();
    return () => started;
  });
  await toast.waitFor({ state: 'detached' });
  assert.equal(await exitAnimations.evaluate(count => count()), 0);

  await page.setViewportSize({ width: 320, height: 760 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const pageTops = () => page.evaluate(() =>
    ['.brand-title', 'main'].map(selector => document.querySelector(selector).getBoundingClientRect().top + scrollY));
  const beforeSave = await pageTops();
  await save();
  assert.ok(await toast.evaluate(el => {
    const { top, left, right, bottom } = el.getBoundingClientRect();
    return getComputedStyle(el).position === 'fixed' &&
      top >= 0 && left >= 0 && right <= innerWidth && bottom <= innerHeight;
  }), 'the notice stays fixed and fits the phone viewport');
  assert.deepEqual(await pageTops(), beforeSave);

  await button(page, 'More actions').click();
  assert.ok(await message.isVisible());
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  const sharing = page.getByRole('dialog', { name: 'Copy view link' });
  await sharing.waitFor();
  assert.equal(await toast.count(), 0);
  await page.keyboard.press('Escape');
  await sharing.waitFor({ state: 'hidden' });
  assert.equal(await toast.count(), 0);
  assert.deepEqual(await pageTops(), beforeSave);
});

test('long links remain selectable even when clipboard access is blocked', async t => {
  const path = '#/gear?sample=1&lens=' + 'A'.repeat(2100);
  const page = await start(t, path);
  await active(page, 'Gear & Optics');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  await page.getByRole('checkbox', { name: 'Include filters and map area' }).check();
  await page.getByText(/Some apps may shorten long links/).waitFor();
  await button(page, 'Copy link').click();
  await page.getByText('Copy the selected link manually.').waitFor();
  assert.equal(await page.evaluate(() => {
    const el = document.activeElement;
    return el.value.slice(el.selectionStart, el.selectionEnd);
  }), origin + '/' + path);
});

test('an explicit camera brand absorbs covered bodies in the picker and on history traversal', async t => {
  const path = '#/overview?sample=1&cam=Canon+EOS+5D+Mark+IV,Nikon+Z+7';
  const compact = '#/overview?sample=1&cam=Nikon+Z+7&cbrand=Canon';
  const page = await start(t, path);
  await total(page, '1,129');
  const trigger = page.locator('[data-filter-id="camera"] .sfd-trigger');
  const picker = page.getByRole('dialog', { name: 'Camera Models filter' });
  await trigger.click();
  const canon = picker.getByRole('checkbox', { name: /^Canon \d/ });
  const body = picker.getByRole('checkbox', { name: /^Canon EOS 5D/ });
  await canon.check();
  await picker.getByRole('checkbox', { name: /^Canon EOS 5D/, disabled: true }).waitFor();
  assert.equal(await body.isChecked(), true);
  await button(page, 'Apply').click();
  assert.equal(hash(page), compact);
  await trigger.click();
  await canon.uncheck();
  assert.equal(await body.isChecked(), false);
  await button(page, 'Apply').click();
  await total(page, '446');
  assert.equal(hash(page), '#/overview?sample=1&cam=Nikon+Z+7');
  await page.goBack();
  await total(page, '1,129');
  assert.equal(hash(page), compact);
  await page.goBack();
  assert.equal(hash(page), path);
  await page.goForward();
  assert.equal(hash(page), compact);
});

test('pasted links compact both kinds of gear without adding history or losing missing names', async t => {
  const raw = 'cam=Canon+EOS+5D+Mark+IV,Canon+Missing&cbrand=Canon&lens=EF+50mm+f%2F1.2L+USM,FE+35mm+F1.4+ZA&lbrand=Sony&lens.exclude=FE+35mm+F1.4+ZA';
  const compact = 'cam=Canon+Missing&cbrand=Canon&lens=EF+50mm+f%2F1.2L+USM&lbrand=Sony&lens.exclude=FE+35mm+F1.4+ZA';
  const page = await start(t, '#/cleanup?sample=1&' + raw);
  await active(page, 'Cleanup Rules');
  assert.equal(hash(page), '#/cleanup?sample=1&' + compact);
  await page.evaluate(query => { location.hash = '#/gear?sample=1&' + query; }, raw);
  await active(page, 'Gear & Optics');
  assert.equal(hash(page), '#/gear?sample=1&' + compact);
  await page.goBack();
  await active(page, 'Cleanup Rules');
  await page.goForward();
  await active(page, 'Gear & Optics');
  assert.equal(hash(page), '#/gear?sample=1&' + compact);
});

test('renaming an excluded camera reveals the stale exclusion without changing the link', async t => {
  const url = '#/overview?sample=1&cam.exclude=Sony+%CE%B17R+III';
  const page = await start(t, url);
  await total(page, '2,812');
  const remove = button(page, 'Remove missing camera filters');
  assert.equal(await remove.count(), 0);
  await link(page, 'Cleanup Rules').click();
  await button(page, 'Rename ILCE-7RM3').click();
  await page.getByLabel('Display name', { exact: true }).fill('My Sony');
  await page.getByText('Current filters include excluded camera Sony α7R III.', { exact: true }).waitFor();
  await button(page, 'Check filter matches').click();
  await page.getByText('2,812 before · 3,415 after rename · 2,812 with repair', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Update current filters').isChecked(), false);
  await button(page, 'Save global rename').click();
  await button(page, 'Undo').waitFor();
  await page.goBack();
  await total(page, '3,415');
  assert.equal(hash(page), url);
  await remove.waitFor({ timeout: 2000 });
  await page.reload();
  await remove.click();
  assert.equal(hash(page), '#/overview?sample=1');
  await page.goBack();
  await remove.waitFor();
  assert.equal(hash(page), url);
});

test('a Sony rename repairs the current and saved scope with separate consent and restores them on Undo', async t => {
  const page = await start(t, '#/overview?sample=1&cam=Sony+%CE%B17R+III');
  await total(page, '603');
  const saved = page.getByRole('dialog', { name: 'Saved filters' });
  await button(page, 'Saved filters').click();
  await saved.getByLabel('Name for current filters').fill('Sony photos');
  await button(saved, 'Save current filters').click();
  await saved.getByText('Saved Sony photos.', { exact: true }).waitFor();
  await page.keyboard.press('Escape');

  const other = await page.context().newPage();
  await other.goto(page.url());
  await total(other, '603');

  await link(page, 'Cleanup Rules').click();
  await button(page, 'Rename ILCE-7RM3').click();
  await page.getByLabel('Display name', { exact: true }).fill('My Sony');
  await button(page, 'Check filter matches').click();
  await page.getByLabel('Update current filters').waitFor();
  assert.equal(await page.getByText('603 before · 0 after rename · 603 with repair', { exact: true }).count(), 2);
  const preset = page.getByLabel('Update saved filters for “Sony photos”', { exact: true });
  assert.equal(await preset.isChecked(), false);
  await page.getByLabel('Update current filters', { exact: true }).check();
  assert.equal(await preset.isChecked(), false);
  await preset.check();

  const save = button(page, 'Save global rename');
  await page.evaluate(() => {
    const key = 'lrstat.workspace.v1';
    const original = localStorage.getItem(key);
    const competing = JSON.parse(original);
    competing.savedSelections[0].filterKey += '&y=2019';
    localStorage.setItem(key, JSON.stringify(competing));
    window.restoreSelection = () => localStorage.setItem(key, original);
  });
  await save.click();
  await page.getByText('Saved filters for “Sony photos” changed.', { exact: false }).waitFor();
  assert.match(hash(page), /cam=Sony\+%CE%B17R\+III/);
  await page.evaluate(() => window.restoreSelection());

  const workspaceBeforeFailure = await page.evaluate(() => localStorage.getItem('lrstat.workspace.v1'));
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lrstat.workspace.v1') throw new Error('out of storage');
      original.call(this, key, value);
    };
    window.restoreWrites = () => { Storage.prototype.setItem = original; };
  });
  await save.click();
  await page.getByText('Could not save the workspace. Check available browser storage.', { exact: true }).waitFor();
  assert.match(hash(page), /cam=Sony\+%CE%B17R\+III/);
  assert.equal(await page.evaluate(() => localStorage.getItem('lrstat.workspace.v1')), workspaceBeforeFailure);
  assert.equal(await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const { createDefaultFilters } = await import('/src/lib/sqlQueryBuilder.ts');
    return duckdbEngine.queryFilterCount({ ...createDefaultFilters(), cameras: ['Sony α7R III'] });
  }), 603);
  await page.evaluate(() => window.restoreWrites());
  await save.click();
  const undo = button(page, 'Undo');
  await undo.waitFor();
  assert.match(hash(page), /cam=My\+Sony/);
  await other.getByText('Another tab updated Cleanup and saved filters.', { exact: false }).waitFor();

  await page.goBack();
  await active(page, 'Overview');
  assert.match(hash(page), /cam=Sony\+%CE%B17R\+III/);
  await total(page, '0');
  await page.goForward();
  await active(page, 'Cleanup Rules');
  assert.match(hash(page), /cam=My\+Sony/);

  await page.evaluate(() => { location.hash += '&y=2020'; });
  await link(page, 'Overview').and(page.locator('a[href*="y=2020"]')).waitFor();
  await undo.click();
  await page.waitForFunction(() => new URLSearchParams(location.hash.split('?')[1]).get('cam') === 'Sony α7R III');
  assert.match(hash(page), /cam=Sony\+%CE%B17R\+III/);
  assert.match(hash(page), /y=2020/);
  await button(page, 'Redo').click();
  await page.waitForFunction(() => new URLSearchParams(location.hash.split('?')[1]).get('cam') === 'My Sony');
  assert.match(hash(page), /cam=My\+Sony/);
  assert.match(hash(page), /y=2020/);

  await other.reload();
  await button(other, 'Saved filters').click();
  await button(other.getByRole('dialog', { name: 'Saved filters' }), 'Apply filters').click();
  await total(other, '603');
  assert.match(hash(other), /cam=My\+Sony/);
  await other.reload();
  await total(other, '603');

  for (const change of ['edited', 'removed']) {
    const { original, competing } = await other.evaluate(change => {
      const key = 'lrstat.workspace.v1';
      const original = localStorage.getItem(key);
      const next = JSON.parse(original);
      if (change === 'removed') next.savedSelections.pop();
      else next.savedSelections[0].filterKey = 'y=2019&cam=My+Sony';
      const competing = JSON.stringify(next);
      localStorage.setItem(key, competing);
      return { original, competing };
    }, change);
    await undo.click();
    const expected = change === 'removed' ? 'were removed' : 'changed';
    const alert = page.getByRole('alert').filter({ hasText: `Saved filters for “Sony photos” ${expected}.` });
    await alert.waitFor();
    assert.match(await alert.innerText(), /Review Saved filters on a dashboard before using Rename/);
    assert.equal(await page.evaluate(() => localStorage.getItem('lrstat.workspace.v1')), competing);
    assert.match(hash(page), /cam=My\+Sony/);
    await other.evaluate(value => localStorage.setItem('lrstat.workspace.v1', value), original);
  }

  await page.evaluate(() => { location.hash = '#/cleanup?sample=1&y=2020'; });
  await link(page, 'Overview').and(page.locator('a:not([href*="cam="])')).waitFor();
  await undo.click();
  await page.getByText('Your later filter choices were kept.', { exact: false }).waitFor();
  assert.equal(hash(page), '#/cleanup?sample=1&y=2020');
});

test('URL write failures keep a committed rename or Undo and its saved filter repairs', async t => {
  const oldKey = 'cam=Sony+%CE%B17R+III';
  const repairedKey = 'cam=My+Sony';
  const page = await start(t, '#/overview?sample=1&' + oldKey);
  await total(page, '603');
  const saved = page.getByRole('dialog', { name: 'Saved filters' });
  await button(page, 'Saved filters').click();
  await saved.getByLabel('Name for current filters').fill('Sony photos');
  await button(saved, 'Save current filters').click();
  await saved.getByText('Saved Sony photos.', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await link(page, 'Cleanup Rules').click();

  const urlIssue = page.getByText('The browser could not update the current filter URL.', { exact: false });
  const rename = async () => {
    await button(page, 'Rename ILCE-7RM3').click();
    await page.getByLabel('Display name', { exact: true }).fill('My Sony');
    await button(page, 'Check filter matches').click();
    await page.getByLabel('Update current filters', { exact: true }).check();
    await page.getByLabel('Update saved filters for “Sony photos”', { exact: true }).check();
  };
  const readPublication = () => page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const { createDefaultFilters } = await import('/src/lib/sqlQueryBuilder.ts');
    const workspace = JSON.parse(localStorage.getItem('lrstat.workspace.v1'));
    const populations = await Promise.all(['Sony α7R III', 'My Sony'].map(camera =>
      duckdbEngine.queryFilterCount({ ...createDefaultFilters(), cameras: [camera] })));
    return {
      savedKey: workspace.savedSelections[0].filterKey,
      alias: workspace.cleanupRules.camera.aliases.find(a => a.from === 'ILCE-7RM3')?.to,
      populations,
    };
  });
  const original = await readPublication();
  const repaired = { savedKey: repairedKey, alias: 'My Sony', populations: [0, 603] };
  const undo = button(page, 'Undo');
  const redo = button(page, 'Redo');
  const ready = page.locator('button:enabled');

  await rename();
  await failNextFilterUrl(page, repairedKey);
  await button(page, 'Save global rename').click();
  await urlIssue.waitFor();
  assert.equal(hash(page), '#/cleanup?sample=1&' + oldKey);
  assert.deepEqual(await readPublication(), repaired);
  assert.equal(await page.getByText('Your later filter choices were kept.', { exact: false }).count(), 0);
  await undo.click();
  await redo.and(ready).waitFor();
  await urlIssue.waitFor({ state: 'hidden' });
  assert.deepEqual(await readPublication(), original);

  await rename();
  await button(page, 'Save global rename').click();
  await undo.and(ready).waitFor();
  assert.equal(hash(page), '#/cleanup?sample=1&' + repairedKey);
  await failNextFilterUrl(page, oldKey);
  await undo.click();
  await urlIssue.waitFor();
  assert.equal(hash(page), '#/cleanup?sample=1&' + repairedKey);
  assert.deepEqual(await readPublication(), original);
  await redo.click();
  await undo.and(ready).waitFor();
  await urlIssue.waitFor({ state: 'hidden' });
  assert.deepEqual(await readPublication(), repaired);
});

test('a URL compaction failure keeps a committed brand mapping available to Undo', async t => {
  const page = await start(t, '#/cleanup?sample=1&v.field=cbrand&cam=Sony+%CE%B17R+III&cbrand=Studio+equipment');
  await button(page, 'Set brand ILCE-7RM3').click();
  await page.getByLabel('Brand', { exact: true }).fill('Studio equipment');
  const before = hash(page);
  await failNextFilterUrl(page, 'v.field=cbrand');
  await button(page, 'Save global mapping').click();
  const issue = page.getByText('The browser could not update the current filter URL.', { exact: false });
  await issue.waitFor();
  assert.equal(hash(page), before);
  const readBrand = () => page.evaluate(() => {
    const workspace = JSON.parse(localStorage.getItem('lrstat.workspace.v1'));
    return workspace.cleanupRules.cameraBrand.aliases.find(a => a.from === 'Sony α7R III')?.to;
  });
  assert.equal(await readBrand(), 'Studio equipment');
  await button(page, 'Undo').click();
  await issue.waitFor({ state: 'hidden' });
  assert.equal(await readBrand(), undefined);
});

for (const phase of ['before', 'after']) {
  test(`Back ${phase} a rename commit keeps the earlier history entry with the same filters`, async t => {
    const url = '#/overview?sample=1&cam=Sony+%CE%B17R+III';
    const page = await start(t, url);
    await total(page, '603');
    const workspace = () => page.evaluate(() => localStorage.getItem('lrstat.workspace.v1'));
    const before = await workspace();
    await link(page, 'Cleanup Rules').click();
    await button(page, 'Rename ILCE-7RM3').click();
    await page.getByLabel('Display name', { exact: true }).fill('My Sony');
    await button(page, 'Check filter matches').click();
    await page.getByLabel('Update current filters', { exact: true }).check();
    await page.evaluate(async phase => {
      const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
      const apply = db.applyCleanupRules.bind(db);
      db.applyCleanupRules = async (...args) => {
        if (phase === 'after') await apply(...args);
        await new Promise(resolve => { window.continueRename = resolve; });
        db.applyCleanupRules = apply;
        if (phase === 'before') await apply(...args);
      };
    }, phase);
    await button(page, 'Save global rename').click();
    await page.waitForFunction(() => !!window.continueRename);
    await page.goBack();
    assert.equal(hash(page), url);
    await active(page, 'Overview');
    await page.evaluate(() => window.continueRename());
    await page.locator('main:not([inert])').waitFor();
    await total(page, phase === 'before' ? '603' : '0');
    assert.equal(hash(page), url);
    if (phase === 'before') {
      assert.equal(await workspace(), before);
    } else {
      assert.notEqual(await workspace(), before);
      await page.goForward();
      await page.getByText('Your later filter choices were kept.', { exact: false }).waitFor();
      assert.equal(hash(page), '#/cleanup?sample=1&cam=Sony+%CE%B17R+III');
    }
  });
}

test('renaming a country warns about current and saved selections and lets them be repaired', async t => {
  const url = '#/overview?sample=1&country=Japan';
  const page = await start(t, url);
  await total(page, '418');
  const openSaved = button(page, 'Saved filters');
  const saved = page.getByRole('dialog', { name: 'Saved filters' });
  await openSaved.click();
  await saved.getByLabel('Name for current filters').fill('Japan trip');
  await button(saved, 'Save current filters').click();
  await saved.getByText('Saved Japan trip.', { exact: true }).waitFor();
  await page.keyboard.press('Escape');

  await link(page, 'Cleanup Rules').click();
  await button(page.getByRole('group', { name: 'Rule category' }), 'Countries').click();
  const panel = page.getByRole('region', { name: 'Countries', exact: true });
  await button(panel, 'Rename Japan').click();
  await panel.getByLabel('Display name', { exact: true }).fill('Nippon');
  await panel.getByText('Current filters include country Japan.', { exact: true }).waitFor();
  await panel.getByText('Saved selections affected include Japan trip.', { exact: true }).waitFor();
  await button(panel, 'Save global rename').click();
  await button(panel, 'Undo').waitFor();
  await link(page, 'Overview').click();
  await total(page, '0');
  const remove = button(page, 'Remove missing country filters');
  await remove.waitFor();
  assert.equal(hash(page), url);

  await button(page, 'Locations: Japan').click();
  const picker = page.getByRole('dialog', { name: 'Locations filter' });
  await button(picker, 'Countries').click();
  await picker.getByRole('checkbox', { name: 'Japan (unavailable) 0', exact: true }).uncheck();
  await countedCheckbox(picker, 'Nippon').check();
  await button(picker, 'Apply').click();
  await total(page, '418');
  assert.equal(hash(page), '#/overview?sample=1&country=Nippon');
  await remove.waitFor({ state: 'hidden' });

  await openSaved.click();
  await saved.getByLabel('Load saved filters').selectOption({ label: 'Japan trip' });
  await button(saved, 'Apply filters').click();
  await total(page, '0');
  assert.equal(hash(page), url);
  await remove.waitFor();

  await link(page, 'Cleanup Rules').click();
  await button(panel, 'Undo').click();
  await button(panel, 'Redo').waitFor();
  await link(page, 'Overview').click();
  await total(page, '418');
  await remove.waitFor({ state: 'hidden' });
  assert.equal(hash(page), url);
});

test('clearing missing camera selections retains valid models, exclusions and dates', async t => {
  const page = await start(t, '#/overview?sample=1&y=2023&cam=Gone,Fujifilm+X100F' +
    '&cbrand=Missing&cam.exclude=Leica+Q2,Absent');
  const remove = button(page, 'Remove missing camera filters');
  await remove.click({ timeout: 6000 });
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.get('cam'), 'Fujifilm X100F');
  assert.equal(params.get('cam.exclude'), 'Leica Q2');
  assert.equal(params.get('y'), '2023');
  assert.equal(params.has('cbrand'), false);
  assert.equal(await remove.count(), 0);
});

test('removing missing lens filters preserves valid gear, dates and browser history', async t => {
  const base = '#/overview?sample=1&y=2023&cam=Nikon+Z+7&cam.exclude=Missing+Camera';
  const clean = base + '&lens=EF+50mm+f%2F1.2L+USM&lbrand=Sony&lens.exclude=FE+35mm+F1.4+ZA';
  const stale = base + '&lens=EF+50mm+f%2F1.2L+USM,Missing+Lens&lbrand=Missing+Brand,Sony' +
    '&lens.exclude=FE+35mm+F1.4+ZA,Missing+Exclusion';
  const page = await start(t, stale);
  const remove = button(page, 'Remove missing lens filters');
  const cameraRemove = button(page, 'Remove missing camera filters');
  const notice = page.getByRole('status').filter({ has: remove });
  await notice.waitFor();
  assert.match(await notice.innerText(), /Selected lenses or brands missing from this catalog — Missing Brand, Missing Lens\./);
  assert.match(await notice.innerText(), /These lens exclusions have no effect — Missing Exclusion\./);
  assert.equal(hash(page), stale);

  await remove.click();
  assert.equal(hash(page), clean);
  await remove.waitFor({ state: 'hidden' });
  assert.equal(await cameraRemove.isVisible(), true);
  await page.goBack();
  await notice.waitFor();
  assert.equal(hash(page), stale);
  await page.goForward();
  await remove.waitFor({ state: 'hidden' });
  assert.equal(hash(page), clean);
});

test('renaming an excluded lens reveals the stale exclusion without changing the link', async t => {
  const url = '#/overview?sample=1&lens.exclude=FE+35mm+F1.4+ZA';
  const page = await start(t, url);
  await total(page, '3,292');
  const remove = button(page, 'Remove missing lens filters');
  assert.equal(await remove.count(), 0);
  await link(page, 'Cleanup Rules').click();
  await button(page.getByRole('group', { name: 'Rule category' }), 'Lenses').click();
  const lenses = page.getByRole('region', { name: 'Lenses', exact: true });
  await lenses.getByRole('button', { name: /^All groups \(/ }).click();
  await lenses.getByRole('button', { name: /^Rename FE 35mm F1\.4 ZA ·/ }).click();
  await lenses.getByLabel('Display name', { exact: true }).fill('My 35 mm');
  await button(lenses, 'Save global rename').click();
  await button(lenses, 'Undo').waitFor();
  await link(page, 'Overview').click();

  await total(page, '3,415');
  const notice = page.getByRole('status').filter({ has: remove });
  await notice.waitFor();
  assert.match(await notice.innerText(), /These lens exclusions have no effect — FE 35mm F1\.4 ZA\./);
  assert.equal(hash(page), url);
  await page.reload();
  await remove.click();
  assert.equal(hash(page), '#/overview?sample=1');
});

test('Explorer and Cleanup shortcuts share the Dashboards action styling', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const header = page.getByRole('banner');
  const manage = button(header, 'Dashboards');
  const explorer = link(header, 'Chart Explorer');
  const cleanup = link(header, 'Cleanup Rules');
  const iconStyle = control => control.locator('svg').evaluate(icon => {
    const { stroke, strokeWidth } = getComputedStyle(icon);
    return { stroke, strokeWidth };
  });
  const buttonStyle = control => control.evaluate(async element => {
    await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
    const { backgroundColor, borderColor } = getComputedStyle(element);
    return { backgroundColor, borderColor };
  });

  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 844 });
    const actionIcon = await iconStyle(manage);
    await manage.hover();
    const actionHover = await buttonStyle(manage);
    assert.notEqual(actionHover.backgroundColor, 'rgba(0, 0, 0, 0)');
    for (const shortcut of [explorer, cleanup]) {
      assert.deepEqual(await iconStyle(shortcut), actionIcon);
      await shortcut.hover();
      assert.deepEqual(await buttonStyle(shortcut), actionHover);
    }

    await page.mouse.move(1, 1);
    await page.setViewportSize({ width: 320, height: 844 });
    const overview = link(header, 'Overview');
    const current = await buttonStyle(overview);
    await explorer.focus();
    await page.keyboard.press('Tab');
    await cleanup.and(page.locator(':focus-visible')).waitFor();
    assert.equal((await buttonStyle(cleanup)).backgroundColor, actionHover.backgroundColor);
    await page.keyboard.press('Shift+Tab');
    await explorer.and(page.locator(':focus-visible')).waitFor();
    await page.keyboard.press('Enter');
    await active(page, 'Chart Explorer');
    assert.deepEqual(await buttonStyle(explorer), current);
    await cleanup.click();
    await active(page, 'Cleanup Rules');
    assert.deepEqual(await buttonStyle(cleanup), current);
    await overview.click();
    await active(page, 'Overview');
    await page.mouse.move(1, 1);
  }
});

test('compact headers keep the menu, navigation and catalog actions reachable', async t => {
  const page = await start(t, '');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 740 });
  const header = page.getByRole('banner');
  const actions = header.locator('.header-actions');
  const more = button(actions, 'More actions');
  const menu = page.getByRole('menu', { name: 'Catalog and workspace actions' });
  const headerShortcuts = actions.getByRole('button', { name: /^(?:Theme:|Download \.lrstat)/ });
  await button(page, 'Import .lrcat or Open .lrstat').waitFor();
  assert.equal(await headerShortcuts.count(), 0);
  await more.click();
  const menuBox = await menu.boundingBox();
  assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= 320);
  await menu.getByRole('menuitemradio', { name: 'Dark', exact: true }).waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: /^Download \.lrstat/ }).count(), 0);
  await page.keyboard.press('Escape');
  await button(page, 'Try Sample Catalog').click();
  await total(page, '3,415');
  assert.equal(await headerShortcuts.count(), 0);

  const nav = page.locator('.main-nav');
  const links = nav.locator('a.nav-tab');
  const manage = button(nav, 'Dashboards');
  const navControls = nav.locator('a.nav-tab, button.dashboard-manager-trigger');
  const overview = link(nav, 'Overview');
  const overflow = button(nav, 'More dashboards');
  const utilities = [link(actions, 'Chart Explorer'), link(actions, 'Cleanup Rules')];
  const settled = () => nav.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const resize = async width => {
    await page.setViewportSize({ width, height: 844 });
    await settled();
  };
  const geometry = () => nav.evaluate(element => {
    const neighbors = ['.brand', '.header-actions'].map(selector =>
      element.parentElement.querySelector(selector).getBoundingClientRect());
    const box = element.getBoundingClientRect();
    const tabs = [...element.querySelectorAll('a.nav-tab, button.dashboard-manager-trigger, button.dashboard-overflow-trigger')];
    const stripLeft = tabs[0].getBoundingClientRect().left;
    const stripRight = tabs.at(-1).getBoundingClientRect().right;
    const header = element.parentElement.getBoundingClientRect();
    if (Math.abs((stripLeft + stripRight - header.left - header.right) / 2) > 1) {
      throw new Error('Dashboard strip is off center at ' + window.innerWidth + 'px');
    }
    for (const tab of tabs) {
      const { left, top, right, bottom } = tab.getBoundingClientRect();
      const overlapsNeighbor = neighbors.some(other =>
        left < other.right && right > other.left && top < other.bottom && bottom > other.top);
      if (left < box.left - 1 || right > box.right + 1 || overlapsNeighbor) {
        throw new Error('Navigation overlaps at ' + window.innerWidth + 'px: ' + tab.getAttribute('aria-label'));
      }
    }
  });
  const expandsInline = tab => tab.evaluate(el => {
    const label = el.querySelector('.nav-tab-label');
    const icon = el.querySelector('.nav-tab-icon').getBoundingClientRect();
    const tabBox = el.getBoundingClientRect();
    const labelBox = label.getBoundingClientRect();
    return getComputedStyle(label).visibility === 'visible' && labelBox.width > 1 &&
      labelBox.left >= icon.right - 1 && labelBox.right <= tabBox.right + 1 &&
      labelBox.top >= tabBox.top - 1 && labelBox.bottom <= tabBox.bottom + 1;
  });
  const selection = () => overview.evaluate(el => {
    const style = getComputedStyle(el);
    return { current: el.getAttribute('aria-current'), color: style.color, fill: style.backgroundColor };
  });
  const selected = await selection();
  assert.equal(selected.current, 'page');

  for (const width of [320, 380, 390, 414, 470, 520, 600, 768, 900, 1024]) {
    await resize(width);
    for (const utility of utilities) await utility.waitFor();
    await page.mouse.move(1, 1);
    assert.ok(await expandsInline(overview), `The selected dashboard stays expanded at ${width}px`);
    await geometry();
    const inactive = navControls.and(page.locator(':not([aria-current="page"])'));
    for (const tab of await inactive.all()) {
      await page.mouse.move(1, 1);
      const name = await tab.getAttribute('aria-label');
      const restingWidth = (await tab.boundingBox()).width;
      assert.equal(await expandsInline(tab), false);
      await tab.hover();
      assert.ok(await expandsInline(tab), `Hover expands ${name} at ${width}px`);
      const caption = await tab.locator('.nav-tab-label').textContent();
      assert.ok(caption && name.includes(caption), `The inline label identifies ${name}`);
      assert.ok((await tab.boundingBox()).width > restingWidth + 1, 'The hovered control grows to fit the label');
      assert.ok(await tab.evaluate(el => el.matches(':hover')), 'The hovered control stays under the pointer');
      assert.equal(await expandsInline(overview), false, 'Hover collapses the selected label');
      assert.deepEqual(await selection(), selected, 'The selected dashboard keeps its accent fill');
      await geometry();
    }
    await page.mouse.move(1, 1);
    assert.ok(await expandsInline(overview), 'The selected label returns when the pointer leaves');
  }

  await page.mouse.move(1, 1);
  await resize(1280);
  assert.deepEqual(await links.evaluateAll(tabs => tabs.map(tab => tab.getAttribute('aria-label'))), [
    'Overview', 'Gear & Optics', 'Travel & Map', 'Culling & Tags', 'Develop & AI',
  ]);
  assert.equal(await navControls.last().getAttribute('aria-label'), 'Dashboards');
  assert.equal(await overflow.count(), 0);
  const develop = link(nav, 'Develop & AI');
  await develop.locator('.nav-tab-icon').hover();
  assert.ok(await expandsInline(develop));
  const icon = await manage.locator('.nav-tab-icon').boundingBox();
  const point = { x: icon.x + icon.width / 2, y: icon.y + icon.height / 2 };
  await page.mouse.move(point.x, point.y);
  await settled();
  assert.ok(await manage.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), point),
    'Dashboards stays under the pointer when leaving the expanded Develop dashboard');
  assert.ok(await expandsInline(manage));
  assert.equal(await expandsInline(develop), false);
  assert.equal(await expandsInline(overview), false);
  await geometry();
  const checkHoverFill = async (control, token, percent) => {
    const [actual, expected] = await control.evaluate((el, fill) => {
      const reference = document.createElement('span');
      reference.style.display = 'none';
      reference.style.backgroundColor = fill;
      el.append(reference);
      const colors = [getComputedStyle(el).backgroundColor, getComputedStyle(reference).backgroundColor];
      reference.remove();
      return colors;
    }, `color-mix(in srgb, var(${token}) ${percent}%, transparent)`);
    assert.equal(actual, expected, `${await control.getAttribute('aria-label')} hover fill`);
  };
  await checkHoverFill(manage, '--accent', 9);
  await page.mouse.move(1, 1);
  await develop.locator('.nav-tab-icon').hover();
  await checkHoverFill(develop, '--text-primary', 7);

  await page.mouse.move(1, 1);
  assert.equal(await expandsInline(manage), false);
  assert.ok(await expandsInline(overview));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const reveal = develop.locator('.nav-tab-label');
  // Slow this transition so the test can seek to its middle without racing the animation clock.
  await reveal.evaluate(el => { el.style.transitionDuration = '3000ms'; });
  await develop.locator('.nav-tab-icon').hover();
  const halfway = await reveal.evaluate(async el => {
    const transition = el.getAnimations().find(animation => ['inline-size', 'width'].includes(animation.transitionProperty));
    if (!transition) throw new Error('The inline label did not start expanding');
    transition.pause();
    await transition.ready;
    transition.currentTime = transition.effect.getTiming().duration / 2;
    const text = el.querySelector('.nav-tab-label-text');
    return {
      partlyRevealed: el.clientWidth > 1 && el.clientWidth < text.clientWidth,
      textFits: text.scrollWidth <= text.clientWidth + 1,
    };
  });
  assert.deepEqual(halfway, { partlyRevealed: true, textFits: true });
  await geometry();
  assert.deepEqual(await selection(), selected);
  await reveal.evaluate(el => { el.style.removeProperty('transition-duration'); });
  await page.emulateMedia({ reducedMotion: 'reduce' });

  await page.mouse.move(1, 1);
  await resize(1440);
  assert.ok(await page.locator('.brand-catalog-name').evaluate(name => name.scrollWidth <= name.clientWidth));

  const resizeWarnings = await page.evaluateHandle(() => {
    const messages = [];
    const listener = new AbortController();
    window.addEventListener('error', event => {
      if (event.message?.includes('ResizeObserver loop')) messages.push(event.message);
    }, { signal: listener.signal });
    return () => {
      listener.abort();
      return messages;
    };
  });
  await resize(320);
  assert.ok(await page.locator('html').evaluate(el => el.scrollWidth === el.clientWidth));
  assert.deepEqual(await resizeWarnings.evaluate(read => read()), []);
  await resizeWarnings.dispose();

  await resize(390);
  const tabs = await navControls.all();
  assert.ok(await overview.evaluate(el => {
    const swatch = document.createElement('span');
    swatch.style.color = 'var(--accent)';
    el.append(swatch);
    const accented = getComputedStyle(el).color === getComputedStyle(swatch).color;
    swatch.remove();
    return accented;
  }));
  await overview.focus();
  for (const tab of tabs.slice(1)) {
    await page.keyboard.press('Tab');
    if (await overflow.and(page.locator(':focus-visible')).count()) {
      await page.keyboard.press('Tab');
    }
    await tab.and(page.locator(':focus-visible')).waitFor();
    assert.ok(await expandsInline(tab), `Focus expands ${await tab.getAttribute('aria-label')}`);
    assert.equal(await expandsInline(overview), false, 'Keyboard focus uses the same label slot');
    assert.deepEqual(await selection(), selected);
    await geometry();
  }

  const focusedTab = tabs.at(-1);
  const mouseTab = tabs[1];
  await mouseTab.locator('.nav-tab-icon').hover();
  await focusedTab.and(page.locator(':focus')).waitFor();
  assert.ok(await expandsInline(mouseTab), 'Hover takes over without moving keyboard focus');
  assert.equal(await expandsInline(focusedTab), false);
  assert.equal(await expandsInline(overview), false);
  await page.mouse.move(1, 1);
  assert.equal(await expandsInline(mouseTab), false);
  assert.ok(await expandsInline(focusedTab), 'The keyboard label returns when the pointer leaves');
  await geometry();

  await utilities[0].focus();
  assert.ok(await expandsInline(overview), 'The selected label returns when focus leaves the strip');
  await utilities[0].press('Enter');
  await active(page, 'Chart Explorer');
  await utilities[1].press('Enter');
  await active(page, 'Cleanup Rules');

  await page.setViewportSize({ width: 375, height: 740 });
  await page.getByRole('button', { name: /^Catalog info for / }).click();
  const dialog = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  await dialog.getByRole('button', { name: 'Exit Sample Catalog' }).scrollIntoViewIfNeeded();
  const clipped = await dialog.evaluate(el => {
    const { left, right } = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll('button')).filter(button => {
      const rect = button.getBoundingClientRect();
      return rect.left < left || rect.right > right;
    }).map(button => button.innerText);
  });
  assert.deepEqual(clipped, []);
});

test('Cleanup distinguishes hover, keyboard focus and both kinds of selection', async t => {
  const page = await start(t, '#/cleanup?sample=1');
  const categories = page.getByRole('group', { name: 'Rule category' });
  const views = page.locator('.camera-views');
  const style = button => button.evaluate(el => {
    const css = getComputedStyle(el);
    return { fill: css.backgroundColor, shadow: css.boxShadow, outline: css.outlineStyle };
  });
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await page.mouse.move(1, 1);
    const raised = await style(categories.locator('[aria-pressed="true"]'));
    const accent = await style(views.locator('[aria-pressed="true"]'));
    assert.notEqual(raised.shadow, 'none');
    assert.notEqual(accent.fill, raised.fill);
    for (const group of [categories, views]) {
      const selected = group.locator('[aria-pressed="true"]');
      const target = group.locator('[aria-pressed="false"]').first();
      const before = await style(selected);
      await target.hover();
      const [current, hovered] = await Promise.all([selected.boundingBox(), target.boundingBox()]);
      assert.ok(hovered.x - current.x - current.width >= 4, 'leave space between highlights');
      if (group === categories) {
        // A transparent border must reserve the same pixel as the selected border.
        assert.equal(await target.evaluate(el => getComputedStyle(el).backgroundClip), 'padding-box');
      }
      assert.equal((await style(target)).fill, raised.fill);
      assert.equal((await style(target)).shadow, 'none');
      await selected.hover();
      assert.deepEqual(await style(selected), before);
      await selected.press('Tab');
      await target.and(page.locator(':focus-visible')).waitFor();
      const focused = await style(target);
      assert.equal(focused.fill, raised.fill);
      assert.equal(focused.outline, 'solid');
    }
  }
});

test('keyword shares carry the same population to Explorer, CSV and the Board', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table&e.x=year&e.by=keyword&e.m=pct&e.top=2');
  const row = page.locator('tbody tr').first();
  await row.waitFor();
  const headers = () => page.locator('thead th').allTextContents();
  const expected = await headers();
  assert.deepEqual(expected.slice(-2), ['% within year', 'Keyword assignments']);
  const values = await row.locator('td').allTextContents();
  const [file] = await Promise.all([
    page.waitForEvent('download'), button(page, 'Download underlying data as CSV').click(),
  ]);
  const [header, first] = (await readFile(await file.path(), 'utf8')).trim().split(/\r?\n/);
  const fields = header.split(',');
  const value = name => first.split(',')[fields.indexOf(name)];
  assert.equal(value('count_unit'), 'keyword assignments');
  assert.equal(value('denominator_scope'), 'within_year');
  assert.equal(values.at(-1), value('row_count') + ' of ' + value('denominator_count'));
  const title = 'Tag shares';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const savedRow = card.locator('tbody tr').first();
  await savedRow.waitFor();
  assert.deepEqual(await card.locator('thead th').allTextContents(), expected);
  assert.deepEqual(await savedRow.locator('td').allTextContents(), values);
});

test('Explorer metadata survives a share link, CSV export and a saved Board card', async t => {
  const page = await start(t, '#/explorer?sample=1&media=p,vc&e.type=table&e.by=none');
  const preview = page.locator('.explorer-preview');
  const choose = async (control, search, text, option) => {
    await button(page, control).click();
    await page.getByPlaceholder(search).fill(text);
    await page.getByRole('listbox', { name: control }).getByRole('option', { name: option }).click();
  };
  await choose('Primary Dimension', 'Search dimensions...', 'lens brand source', /^Lens Brand Source/);
  await preview.getByRole('cell', { name: 'Confirmed', exact: true }).waitFor();
  await choose('Primary Dimension', 'Search dimensions...', 'virtual copy', /^Copy Status/);
  await choose('Metric', 'Search metrics...', 'edited rate', /^Edited Rate/);
  await preview.getByRole('columnheader', { name: 'Edited Rate (%)', exact: true }).waitFor();
  const copyRow = preview.getByRole('row').filter({ hasText: 'Virtual Copy' });
  await copyRow.waitFor();
  const values = await copyRow.getByRole('cell').allTextContents();
  assert.equal(values.at(-1), '53');
  const [file] = await Promise.all([
    page.waitForEvent('download'), button(page, 'Download underlying data as CSV').click(),
  ]);
  const csv = await readFile(await file.path(), 'utf8');
  assert.ok(csv.split('\n').includes(`"Virtual Copy","Total",${values.at(-2)},53,photos,,53,group`));

  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  await page.getByRole('checkbox', { name: 'Include filters and map area' }).check();
  const shared = await page.getByRole('textbox', { name: /View link/ }).inputValue();
  const params = new URLSearchParams(new URL(shared).hash.split('?')[1]);
  assert.equal(params.get('e.x'), 'is_virtual_copy');
  assert.equal(params.get('e.m'), 'edited_rate');
  assert.equal(params.get('media'), 'p,vc');
  await page.goto(shared);
  await copyRow.waitFor();
  assert.deepEqual(await copyRow.getByRole('cell').allTextContents(), values);

  const title = 'Edited rate by copy status';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  await page.reload();
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const restored = card.getByRole('row').filter({ hasText: 'Virtual Copy' });
  await restored.waitFor();
  assert.deepEqual(await restored.getByRole('cell').allTextContents(), values);
});

test('a late-page preset follows its link across tabs, return visits and reshuffles', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const pager = page.getByRole('navigation', { name: 'Preset pages' });
  const next = button(page, 'Next preset page');
  const prev = button(page, 'Previous preset page');
  await pager.waitFor();
  const [initialPage, pageCount] = (await pager.locator('.chart-legend-pager-label').innerText()).split('/').map(Number);
  const latePage = Math.min(initialPage + 3, pageCount);
  const waitForPage = number => pager.getByText(`${number} / ${pageCount}`, { exact: true }).waitFor();
  for (let i = initialPage + 1; i <= latePage; i++) {
    await next.click();
    await waitForPage(i);
  }
  const late = await page.locator('.preset-chip:not(.is-active)').first().locator('span').first().innerText();
  for (let i = latePage - 1; i >= Math.max(1, latePage - 3); i--) {
    await prev.click();
    await waitForPage(i);
  }
  assert.equal(await button(page, late).count(), 0);
  await selectPreset(page, late);
  const selected = p => p.locator('.preset-list').getByRole('button', {
    name: late, pressed: true, exact: true,
  }).waitFor();
  await selected(page);
  const route = hash(page);
  await prev.click();
  await waitForPage(latePage - 1);
  assert.equal(await button(page, late).count(), 0, 'manual paging stays possible');
  await link(page, 'Overview').click();
  await active(page, 'Overview');
  await link(page, 'Chart Explorer').click();
  await selected(page);
  assert.equal((await pager.innerText()).trim(), `${latePage} / ${pageCount}`);
  await page.reload();
  await selected(page);
  await selected(await start(t, route));
});

test('Quick Presets search finds off-page views and restores paging when cleared at phone width', async t => {
  const page = await start(t, '#/explorer?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 820 });
  const presets = page.getByRole('region', { name: 'Quick Presets' });
  const search = presets.getByRole('searchbox', { name: 'Search presets' });
  const clear = button(presets, 'Clear preset search');
  const pager = presets.getByRole('navigation', { name: 'Preset pages' });
  const next = button(pager, 'Next preset page');
  const previous = button(pager, 'Previous preset page');
  const locations = button(presets, 'Photo Locations');
  const chips = presets.locator('.preset-chip');
  const status = presets.getByRole('status');
  await pager.waitFor();
  while (await next.isEnabled()) await next.click();
  if (await locations.count()) await previous.click();
  assert.equal(await locations.count(), 0);
  const browsePage = await pager.innerText();
  const browseChips = await chips.allTextContents();
  const original = hash(page);

  await search.fill('by');
  await next.tap();
  assert.match(await pager.innerText(), /^2 \/ /);
  await search.fill('year');
  await pager.waitFor();
  assert.match(await pager.innerText(), /^1 \/ /);
  await search.fill('no-such-preset');
  assert.equal(await status.innerText(), 'No presets match your search.');
  assert.equal(await chips.count(), 0);
  await pager.waitFor({ state: 'hidden' });
  assert.equal(hash(page), original);
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  assert.equal(await pager.innerText(), browsePage);
  assert.deepEqual(await chips.allTextContents(), browseChips);

  await search.fill('  cOuNtRy    TabLE  ');
  await locations.waitFor();
  assert.equal(await status.innerText(), '1 preset found');
  assert.ok(await presets.evaluate(panel => {
    const search = panel.querySelector('input[type="search"]').getBoundingClientRect();
    const clear = panel.querySelector('.preset-search-clear').getBoundingClientRect();
    return panel.scrollWidth <= panel.clientWidth + 1 &&
      search.left >= 0 && search.right <= document.documentElement.clientWidth &&
      clear.left >= search.left && clear.right <= search.right;
  }), 'search and clear control fit at 320px');
  await search.press('Enter');
  assert.equal(hash(page), original);
  await page.keyboard.press('Tab');
  assert.equal(await clear.and(page.locator(':focus')).count(), 1);
  await page.keyboard.press('Tab');
  assert.equal(await locations.and(page.locator(':focus')).count(), 1);
  await page.keyboard.press('Enter');
  await presets.getByRole('button', { name: 'Photo Locations', pressed: true, exact: true }).waitFor();
  await clear.tap();
  assert.equal(await search.and(page.locator(':focus')).count(), 1);
  assert.equal(await pager.innerText(), browsePage);
  assert.deepEqual(await chips.allTextContents(), browseChips);
});

test('editing and reapplying a multi-view preset restores its original views', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const tabs = page.getByRole('tablist', { name: 'Edit view' });
  const tab = name => tabs.getByRole('tab', { name, exact: true });
  const selectedTab = name => tabs.getByRole('tab', { name, selected: true, exact: true });
  const preset = page.locator('.preset-list').getByRole('button', { name: 'Photo Locations', exact: true });
  const limit = page.getByRole('slider', { name: 'Top categories', exact: true });
  const name = page.getByRole('textbox', { name: 'View name' });

  await selectPreset(page, 'Photo Locations');
  await selectedTab('World Map').waitFor();
  const original = hash(page);

  await tab('City Treemap').click();
  assert.equal(await limit.inputValue(), '25');
  await limit.press('ArrowLeft');
  await name.fill('Fewer cities');
  await name.press('Enter');
  await selectedTab('Fewer cities').waitFor();
  assert.equal(await limit.inputValue(), '24');
  await button(page, 'Add view').click();
  await selectedTab('View 4').waitFor();
  await tab('Country Table').click();
  await selectedTab('Country Table').waitFor();
  assert.equal(await preset.getAttribute('aria-pressed'), 'false');

  await preset.click();
  await button(page.getByRole('dialog', { name: 'Replace unsaved chart?' }), 'Load preset').click();
  await selectedTab('World Map').waitFor();
  assert.equal(hash(page), original);
  assert.equal(await preset.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await tabs.getByRole('tab').allTextContents(), ['World Map', 'Country Table', 'City Treemap']);
  await tab('City Treemap').click();
  assert.equal(await limit.inputValue(), '25');
});

test('a Quick Preset replaces the whole chart only after confirmation', async t => {
  const page = await start(t, '#/explorer?sample=1&y=2025-2026&e.view=1&e.label1=Camera+mix&e.label2=Lens+picks' +
    '&e.alt.type=hbar&e.alt.x=lens&e.alt.by=none&e.alt.m=pick_rate&e.alt.sort=metric_desc&e.alt.top=15');
  const editor = page.getByRole('tablist', { name: 'Edit view' });
  const tabs = editor.getByRole('tab');
  const selectedTab = name => editor.getByRole('tab', { name, selected: true, exact: true });
  const viewName = page.getByRole('textbox', { name: 'View name' });
  const title = page.getByRole('textbox', { name: 'Card title' });
  const width = button(page, 'Saved card width');
  const height = button(page, 'Saved card height');
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  const showTable = button(page, 'Show underlying data table');
  const hideTable = button(page, 'Hide underlying data table');
  const rate = page.getByRole('group', { name: 'Culling rate' });

  await editor.getByRole('tab', { name: 'Lens picks' }).click();
  await button(rate, '3★+').click();
  await viewName.fill('Lens ratings');
  await viewName.press('Enter');
  await title.fill('My camera and lens chart');
  await width.click();
  await page.getByRole('option', { name: '2/3 Width', exact: true }).click();
  await height.click();
  await page.getByRole('option', { name: 'Full Height', exact: true }).click();
  await showTable.click();
  const previous = hash(page);
  const checkDraft = async () => {
    assert.equal(hash(page), previous);
    await selectedTab('Lens ratings').waitFor();
    assert.deepEqual(await tabs.allTextContents(), ['Camera mix', 'Lens ratings']);
    await rate.getByRole('button', { name: '3★+', pressed: true, exact: true }).waitFor();
    assert.equal(await title.inputValue(), 'My camera and lens chart');
    assert.equal(await width.innerText(), '2/3 Width');
    assert.equal(await height.innerText(), 'Full Height');
    await hideTable.waitFor();
  };

  await selectPreset(page, 'Photo Locations');
  await button(dialog, 'Keep editing').click();
  await dialog.waitFor({ state: 'hidden' });
  await checkDraft();
  await selectPreset(page, 'Photo Locations');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await checkDraft();
  await selectPreset(page, 'Photo Locations');
  await button(dialog, 'Load preset').click();

  await selectedTab('World Map').waitFor();
  assert.deepEqual(await tabs.allTextContents(), ['World Map', 'Country Table', 'City Treemap']);
  assert.equal(await viewName.inputValue(), 'World Map');
  assert.equal(await button(page, 'Chart Type').innerText(), 'World Map');
  assert.equal(await title.inputValue(), '');
  assert.equal(await width.innerText(), '1/2 Width');
  assert.equal(await height.innerText(), '1/2 Height');
  await showTable.waitFor();
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.get('y'), '2025-2026');
  assert.equal(params.get('e.view'), '1');
});

test('a delayed Explorer save leaves a replacement preset and its new title alone', async t => {
  const page = await start(t, '#/explorer?sample=1');
  await createEmptyDashboard(page);
  const title = page.getByRole('textbox', { name: 'Card title' });
  const width = button(page, 'Saved card width');
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  const save = button(page, 'Save');
  await title.fill('My comparison');
  await width.click();
  await page.getByRole('option', { name: '2/3 Width', exact: true }).click();

  await holdWorkspaceLock(page, async () => {
    await save.click();
    await save.and(page.locator(':disabled')).waitFor();
    await selectPreset(page, 'Pick Rate by Lens');
    await button(dialog, 'Load preset').click();
    await page.getByRole('group', { name: 'Culling rate' }).waitFor();
    assert.equal(await title.inputValue(), '');
    // The same text now belongs to a different draft.
    await title.fill('My comparison');
  });
  await save.and(page.locator(':enabled')).waitFor();
  const card = await page.evaluate(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1')).dashboards[0].charts.at(-1));
  assert.equal(card.title, 'My comparison');
  assert.equal(card.width, 'two_thirds');
  assert.equal(await title.inputValue(), 'My comparison');
  assert.equal(await width.innerText(), '1/2 Width');

  // Clearing the new title leaves the untouched preset at its default size.
  await title.clear();
  await selectPreset(page, 'Photo Locations');
  await dialog.or(button(page, 'World Map')).waitFor();
  assert.equal(await dialog.count(), 0);
});

test('switching a preset view and saving edits both allow loading a preset without a warning', async t => {
  const page = await start(t, '#/explorer?sample=1&e.view=1&e.type=stacked_hbar&e.x=lens&e.top=4');
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  const editor = page.getByRole('tablist', { name: 'Edit view' });
  const selectedTab = name => editor.getByRole('tab', { name, selected: true, exact: true }).waitFor();
  const preview = page.getByRole('group', { name: 'Chart view' });
  const rate = page.getByRole('group', { name: 'Culling rate' });
  const selectedPreset = page.locator('.preset-list').getByRole('button', {
    name: 'Photo Locations', pressed: true, exact: true,
  });

  await selectPreset(page, 'Photo Locations');
  await selectedTab('World Map');
  await button(preview, 'Country Table').click();
  await selectedTab('Country Table');
  await page.getByRole('columnheader', { name: 'Country', exact: true }).waitFor();
  await selectedPreset.waitFor();
  await button(preview, 'City Treemap').click();
  await selectedTab('City Treemap');
  assert.equal(await button(page, 'Chart Type').innerText(), 'Treemap');
  await selectPreset(page, 'Pick Rate by Lens');
  await selectedTab('View 1');
  await preview.waitFor({ state: 'hidden' });
  assert.equal(await dialog.count(), 0);
  await rate.getByRole('button', { name: 'Picks', pressed: true, exact: true }).waitFor();

  await button(rate, '3★+').click();
  await button(page, 'Add view').click();
  await selectedTab('View 2');
  await button(preview, 'View 1').click();
  await selectedTab('View 1');
  const title = 'Saved lens ratings';
  await page.getByRole('textbox', { name: 'Card title' }).fill(title);
  await button(page, 'Saved card width').click();
  await page.getByRole('option', { name: '2/3 Width', exact: true }).click();
  await saveFirstChart(page, title);
  await page.goBack();
  await selectedTab('View 2');
  await selectPreset(page, 'Photo Locations');
  await selectedTab('World Map');
  assert.equal(await dialog.count(), 0);
  await openDashboard(page, 'My charts');
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
});

test('Back restores the preset warning only for entries with unsaved changes', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const draft = page.getByRole('group', { name: 'Stack scale' });
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  await button(draft, 'Count').click();
  const edited = hash(page);
  await link(page, 'Overview').click();
  await link(page, 'Chart Explorer').click();
  await selectPreset(page, 'Photo Locations');
  await button(dialog, 'Load preset').click();
  await button(page, 'World Map').waitFor();
  await page.goBack();
  await draft.waitFor();
  assert.equal(hash(page), edited);
  await selectPreset(page, 'Photo Locations');
  await dialog.waitFor();
  assert.equal(await button(dialog, 'Keep editing').and(page.locator(':focus')).count(), 1);
  await page.goForward();
  await dialog.waitFor({ state: 'hidden' });
  await button(page, 'World Map').waitFor();
  await selectPreset(page, 'Shooting Rhythm');
  await button(page, 'Day × Hour').waitFor();
  await page.goBack();
  await button(page, 'World Map').waitFor();
  await selectPreset(page, 'Pick Rate by Lens');
  await page.getByRole('group', { name: 'Culling rate' }).waitFor();
});

test('Forward to a saved panel stays clean after visiting an earlier draft', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const editor = page.getByRole('tablist', { name: 'Edit view' });
  const selectedTab = name => editor.getByRole('tab', { name, selected: true, exact: true });
  await button(page.getByRole('group', { name: 'Stack scale' }), 'Count').click();
  const earlierDraft = hash(page);
  await button(page, 'Add view').click();
  await selectedTab('View 2').waitFor();
  const savedPanel = hash(page);
  await editor.getByRole('tab', { name: 'View 1', exact: true }).click();
  await saveFirstChart(page);
  await page.getByText(/Saved .* to My charts/).waitFor();

  // Saved tabs remain clean across a reload, even if an older entry
  // still carries the draft comparison from before the save.
  await page.reload();
  await selectedTab('View 1').waitFor();
  await page.goBack();
  await selectedTab('View 2').waitFor();
  assert.equal(hash(page), savedPanel);
  await page.goBack();
  await selectedTab('View 1').waitFor();
  assert.equal(hash(page), earlierDraft);
  await selectPreset(page, 'Photo Locations');
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  await button(dialog, 'Keep editing').click();
  // Native close hides the dialog before React clears the pending preset.
  await page.locator('dialog.preset-confirm').waitFor({ state: 'detached' });
  await page.goForward();
  await selectedTab('View 2').waitFor();
  assert.equal(hash(page), savedPanel);

  await selectPreset(page, 'Photo Locations');
  const worldMap = selectedTab('World Map');
  await worldMap.or(dialog).waitFor();
  assert.equal(await dialog.count(), 0, 'Forward treated a saved panel as an unsaved draft');
  assert.ok(await worldMap.isVisible(), 'Photo Locations selects the World Map view');
});

for (const [description, edit] of [
  ['a chart setting', page => button(page.getByRole('group', { name: 'Stack scale' }), 'Count').click()],
  ['a view name', page => page.getByRole('textbox', { name: 'View name' }).fill('Renamed view')],
  ['the card title', page => page.getByRole('textbox', { name: 'Card title' }).fill('My draft')],
  ['the saved card size', async page => {
    await button(page, 'Saved card width').click();
    await page.getByRole('option', { name: '2/3 Width', exact: true }).click();
  }],
]) {
  test(`a Quick Preset warns when only ${description} has changed`, async t => {
    const page = await start(t, '#/explorer?sample=1&e.view=1');
    await edit(page);
    await selectPreset(page, 'Photo Locations');
    const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
    await dialog.waitFor();
    await button(dialog, 'Keep editing').click();
    await dialog.waitFor({ state: 'hidden' });
  });
}

test('Most frequent first ranks cameras by volume and leaves focal ranges in ascending order', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar_100&e.x=camera' +
    '&e.by=focal_length_35mm_bucket&e.m=pct&e.top=8&e.xtop=10&e.view=1&e.n=1&e.label1=Line');
  const order = button(page, 'Sort Order');
  const series = button(page, 'Series Order');
  await order.waitFor();
  assert.equal(await order.innerText(), 'Alphabetic A–Z');
  await order.click();
  await page.getByRole('option', { name: 'Most frequent first', exact: true }).click();
  assert.match(hash(page), /e\.sort=metric_desc/);
  // This sample has seven camera models. Select three to check which
  // ones make the cutoff, even though every stack adds up to 100%.
  const limit = page.getByRole('slider', { name: 'Top categories' });
  await limit.press('Home');
  await limit.press('ArrowRight');
  await limit.press('ArrowRight');
  await page.reload();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const result = await page.waitForFunction(({ echarts }) => {
    const host = document.querySelector('.explorer-preview .chart-host');
    const opt = host && echarts.getInstanceByDom(host)?.getOption();
    if (opt?.yAxis?.[0]?.data?.length !== 3 || !opt.series?.length) return false;
    // Horizontal bar labels run bottom to top in ECharts' option.
    return { cameras: [...opt.yAxis[0].data].reverse(), bands: opt.series.map(s => s.name) };
  }, core);
  const { cameras, bands } = await result.jsonValue();
  assert.deepEqual(cameras, ['Canon EOS 5D Mark IV', 'Sony α7R III', 'Fujifilm X100F']);
  assert.equal(await order.innerText(), 'Most frequent first');
  assert.equal(await series.innerText(), 'Ascending');
  assert.deepEqual(bands, [...bands].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)));
  await series.click();
  await page.getByRole('option', { name: 'Descending', exact: true }).click();
  assert.equal(await order.innerText(), 'Most frequent first');
  await order.click();
  await page.getByRole('option', { name: 'Alphabetic Z–A', exact: true }).click();
  assert.equal(await series.innerText(), 'Descending');
  await core.dispose();
});

test('Changing Metric keeps the most frequent cameras until the sort changes', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=hbar&e.x=camera&e.by=none&e.top=3&e.sort=metric_desc');
  const choose = async (control, option) => {
    await button(page, control).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  await button(page, 'Show underlying data table').click();
  const table = page.getByRole('region', { name: 'Underlying data' });
  const cameras = table.locator('tbody td:first-child');
  await cameras.first().waitFor();
  const frequent = await cameras.allTextContents();
  assert.deepEqual(frequent, ['Canon EOS 5D Mark IV', 'Sony α7R III', 'Fujifilm X100F']);
  await choose('Metric', 'Pick Rate (%)');
  assert.equal(await button(page, 'Sort Order').innerText(), 'Most frequent first');
  assert.match(hash(page), /e\.sort=frequency_desc/);
  await table.getByRole('columnheader', { name: 'Pick Rate (%)', exact: true }).waitFor();
  await cameras.first().waitFor();
  assert.deepEqual(await cameras.allTextContents(), frequent);
  await choose('Sort Order', 'Metric Descending');
  await cameras.first().waitFor();
  assert.notDeepEqual(await cameras.allTextContents(), frequent);
});

test('Series Order rearranges focal ranges without changing cameras, percentages or queries', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar_100&e.x=camera' +
    '&e.by=focal_length_35mm_bucket&e.m=pct&e.top=8&e.xtop=25&e.view=1&e.n=1&e.label1=Line');
  const order = button(page, 'Series Order');
  const choose = async label => {
    await order.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  };
  const stack = async (host, first) => {
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    const chart = await page.waitForFunction(({ el, first, core: { echarts } }) => {
      const option = echarts.getInstanceByDom(el)?.getOption();
      if (option?.series?.[0]?.name !== first) return false;
      return {
        cameras: option.yAxis[0].data,
        bands: option.series.map(s => s.name),
        values: Object.fromEntries(option.series.map(s => [s.name, s.data])),
      };
    }, { el: await host.elementHandle(), first, core });
    await core.dispose();
    return chart.jsonValue();
  };
  const plot = page.locator('.explorer-preview .chart-host').first();
  const original = await stack(plot, '0–14 mm');
  assert.deepEqual(original.bands, [
    '0–14 mm', '15–24 mm', '25–34 mm', '35–49 mm', '50–69 mm', '70–99 mm', '100–150 mm', '151–200 mm',
  ]);
  assert.equal(await order.innerText(), 'Ascending');
  const queryCount = await trackExplorerQueries(page);
  await choose('Most frequent first');
  const frequent = await stack(plot, '25–34 mm');
  assert.deepEqual(frequent.cameras, original.cameras);
  assert.deepEqual(frequent.values, original.values);
  await choose('Descending');
  const reversed = await stack(plot, '151–200 mm');
  assert.deepEqual(reversed.bands, [...original.bands].reverse());
  assert.deepEqual(reversed.cameras, original.cameras);
  assert.deepEqual(reversed.values, original.values);
  assert.equal(await queryCount(), 0);
  assert.match(hash(page), /e\.series=dim_desc/);
  await page.reload();
  assert.deepEqual(await stack(plot, '151–200 mm'), reversed);
  await page.locator('#exp-save-title').fill('Focal ranges');
  await saveFirstChart(page, 'Focal ranges');
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'Focal ranges' }) });
  assert.deepEqual(await stack(card.locator('.chart-host'), '151–200 mm'), reversed);
  await button(card, 'Open Focal ranges in Chart Explorer').click();
  await choose('Ascending');
  assert.deepEqual(await stack(plot, '0–14 mm'), original);
  assert.doesNotMatch(hash(page), /e\.series=/);
});

test('focal coverage names the overlapping unit in the chart, table and CSV', async t => {
  const page = await start(t, '#/explorer?sample=1');
  await selectPreset(page, 'Focal Coverage by Camera');
  await page.getByText(/Each bar shows the share of focal band memberships/).waitFor();
  await button(page, 'Show underlying data table').click();
  await page.getByRole('columnheader', { name: 'Focal band memberships' }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'), button(page, 'Download underlying data as CSV').first().click(),
  ]);
  const [, ...lines] = (await readFile(await download.path(), 'utf8')).trim().split(/\r?\n/);
  const cameras = new Map();
  for (const line of lines) {
    const [camera, , metric, count, unit, , denominator, scope] = line.split(',');
    assert.equal(unit, 'focal band memberships');
    assert.equal(scope, 'within_camera');
    assert.ok(Math.abs(Number(metric) - 100 * Number(count) / Number(denominator)) < 0.006);
    const current = cameras.get(camera) ?? { total: 0, denominator: Number(denominator) };
    current.total += Number(count);
    cameras.set(camera, current);
  }
  assert.ok(cameras.size > 1);
  for (const { total, denominator } of cameras.values()) assert.equal(total, denominator);
  assert.ok([...cameras.values()].reduce((sum, c) => sum + c.total, 0) > 3415);
});

test('ten filter controls fit at desktop and tablet widths and stay usable on phones', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await total(page, '3,415');
  await page.evaluate(() => document.fonts.ready);
  const controls = page.locator('.filter-controls');
  const icons = controls.locator('.sfd-trigger .sfd-field-label > svg[aria-hidden="true"][focusable="false"]');
  assert.equal(await icons.count(), 10);
  await icons.first().click();
  await page.getByRole('dialog', { name: 'Dates filter' }).waitFor();
  await page.keyboard.press('Escape');
  await button(controls, 'Dates: All dates').and(page.locator(':focus')).waitFor();
  const cases = [
    [1920, [10]], [1536, [10]], [1440, [10]], [1320, [5, 5]], [1280, [5, 5]],
    [1024, [5, 5]], [768, [5, 5]], [761, [5, 5]],
    [760, [2]], [640, [2]], [390, [2]], [320, [2]],
  ];
  for (const [width, expected] of cases) {
    await page.setViewportSize({ width, height: 850 });
    await button(page, width <= 760 ? 'Show filters' : 'Hide filters').waitFor();
    const result = await controls.evaluate(el => {
      const rows = new Map();
      for (const field of el.querySelectorAll('.sfd-field')) {
        if (!field.getClientRects().length) continue;
        const bottom = Math.round(field.getBoundingClientRect().bottom);
        rows.set(bottom, (rows.get(bottom) ?? 0) + 1);
      }
      const clipped = [...el.querySelectorAll('.sfd-trigger-label, .sfd-field-label')]
        .filter(label => label.getClientRects().length && label.scrollWidth > label.clientWidth + 1)
        .map(label => label.textContent);
      const panel = el.closest('.filter-bar');
      const panelBounds = panel.getBoundingClientRect();
      const gridBounds = el.getBoundingClientRect();
      const summaryBounds = panel.querySelector('.filter-summary').getBoundingClientRect();
      const contentBounds = [gridBounds, summaryBounds];
      const insets = [
        Math.min(...contentBounds.map(r => r.top)) - panelBounds.top,
        panelBounds.right - Math.max(...contentBounds.map(r => r.right)),
        panelBounds.bottom - Math.max(...contentBounds.map(r => r.bottom)),
        Math.min(...contentBounds.map(r => r.left)) - panelBounds.left,
      ];
      return {
        rows: [...rows.values()], clipped,
        overflow: [el, panel].some(node => node.scrollWidth > node.clientWidth + 1),
        balancedPadding: Math.max(...insets) - Math.min(...insets) <= 1,
        pickersAboveSummary: gridBounds.bottom <= summaryBounds.top + 1,
      };
    });
    assert.deepEqual(result, {
      rows: expected, clipped: [], overflow: false, balancedPadding: true, pickersAboveSummary: true,
    }, String(width));
  }
  await button(page, 'Show filters').tap();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 850 });
    const clipped = await controls.locator('.sfd-field-label, .sfd-trigger-label').evaluateAll(
      labels => labels.filter(label => label.scrollWidth > label.clientWidth + 1).map(label => label.textContent)
    );
    assert.deepEqual(clipped, [], String(width));
  }
  const specs = controls.getByRole('button', { name: 'Lens Specs: All specs' });
  await specs.locator('.sfd-field-label').tap();
  await page.getByText('Primary Focal Class (35mm equiv.)', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await specs.waitFor();
});

const canonSample = '#/overview?sample=1&cam=Canon+EOS+5D+Mark+IV';
const exposureGroup = (picker, name) => picker.getByRole('group', { name, exact: true });
const countedCheckbox = (group, value) => group.getByRole('checkbox', {
  name: new RegExp('^' + RegExp.escape(value) + ' [\\d,]+$'),
});

test('Exposure loads on demand and reuses one distribution for drafts and reopening', async t => {
  const page = await start(t, '?perf=1#/overview?sample=1');
  const queries = () => page.evaluate(() => window.__lrstatPerf.getReport().queries
    .map(q => q.name).filter(name => name === 'filterOpts:exposure' || name === 'filterCount'));
  const result = page.locator('.filter-summary-count');
  const trigger = button(page, 'Exposure: All exposures');
  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  await result.filter({ hasText: /^3,415 of / }).waitFor();
  await page.evaluate(() => { location.hash = '#/overview?sample=1&iso=1000%E2%80%931600'; });
  await button(page, 'Reset exposure filter').click();
  await result.filter({ hasText: /^3,415 of / }).waitFor();
  await page.evaluate(url => { location.hash = url; }, canonSample + '&country=Japan&y=2023');
  await result.filter({ hasText: /^6 of / }).waitFor();
  assert.deepEqual(await queries(), []);

  await trigger.click();
  await picker.getByText('6 matching', { exact: true }).waitFor();
  await countedCheckbox(exposureGroup(picker, 'ISO'), '1000–1600').check();
  await picker.getByText('2 matching', { exact: true }).waitFor();
  await button(picker, 'Apply').click();
  await result.filter({ hasText: /^2 of / }).waitFor();
  await button(page, 'Exposure: ISO 1000–1600').click();
  await picker.getByText('2 matching', { exact: true }).waitFor();
  await button(picker, 'Cancel').click();
  await button(page, 'Reset all filters').click();
  await result.filter({ hasText: /^3,415 of / }).waitFor();
  assert.deepEqual(await queries(), ['filterOpts:exposure']);

  await trigger.click();
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
  assert.deepEqual(await queries(), ['filterOpts:exposure', 'filterOpts:exposure']);
});

test('Exposure retries on reopening and ignores a late result from a cancelled load', async t => {
  const page = await start(t, '#/overview?sample=1&iso=1000%E2%80%931600');
  const trigger = button(page, 'Exposure: ISO 1000–1600');
  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  await trigger.waitFor();
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const query = db.queryExposureDistribution.bind(db);
    let attempts = 0;
    db.queryExposureDistribution = async filters => {
      attempts++;
      if (attempts === 1) return new Promise(resolve => { window.release = () => resolve([]); });
      if (attempts === 2) throw new Error('Simulated exposure query failure');
      return query(filters);
    };
  });
  await trigger.click();
  await picker.getByText('Loading exposure options…').waitFor();
  assert.equal(await picker.getByRole('checkbox').count(), 0);
  assert.equal(await button(picker, 'Apply').isDisabled(), true);
  await button(picker, 'Cancel').click();
  await trigger.click();
  await picker.getByText('Could not load exposure options. Reopen the filter to try again.').waitFor();
  assert.equal(await button(picker, 'Apply').isDisabled(), true);
  assert.equal(await button(picker, 'Clear filter').isDisabled(), true);
  await button(picker, 'Cancel').click();
  await trigger.click();
  const selected = countedCheckbox(exposureGroup(picker, 'ISO'), '1000–1600');
  assert.equal(await selected.isChecked(), true);
  await page.evaluate(() => window.release());
  await button(picker, 'Clear filter').click();
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
});

test('Exposure edits a chart selection using the existing link and focal-length filter', async t => {
  const page = await start(t, '#/gear?sample=1&fl35=50%E2%80%9369+mm');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1320, height: 850 });
  const chartHost = page.locator('section.card')
    .filter({ has: page.getByRole('heading', { name: 'ISO Sensitivity Distribution' }) })
    .locator('.chart-host');
  await chartHost.scrollIntoViewIfNeeded();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const hit = await page.waitForFunction(({ host, core: { echarts } }) => {
    const chart = echarts.getInstanceByDom(host);
    const option = chart?.getOption();
    const labels = option?.xAxis?.[0]?.data;
    const value = option?.series[0]?.data[0];
    if (!labels?.length || !value || !chart.getZr().animation.isFinished()) return false;
    const [x, y] = chart.convertToPixel({ gridIndex: 0 }, [0, value / 2]);
    const rect = host.getBoundingClientRect();
    return { x: rect.left + x, y: rect.top + y, label: labels[0] };
  }, { host: await chartHost.elementHandle(), core });
  const { x, y, label } = await hit.jsonValue();
  await hit.dispose();
  await core.dispose();
  await page.mouse.click(x, y);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  const trigger = page.getByRole('button', { name: /^Exposure: ISO / });
  await trigger.waitFor();
  const chartHash = hash(page);
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params().get('iso'), label);
  assert.equal(params().get('fl35'), '50–69 mm');
  assert.equal(await page.getByRole('button', { name: /^Remove ISO:/ }).count(), 0);
  await button(page, 'Lens Specs: 50–69 mm equiv.').waitFor();

  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  const iso = exposureGroup(picker, 'ISO');
  const aperture = exposureGroup(picker, 'Shot Aperture');
  const shutter = exposureGroup(picker, 'Shutter Speed');
  const apply = button(picker, 'Apply');
  const count = async option => Number((await option.locator('.sfd-count').textContent()).replaceAll(',', ''));
  const labelFor = bucket => bucket.locator('..').locator('.sfd-option-label').textContent();
  const firstAvailable = group => group.getByRole('checkbox', {
    name: / [1-9][\d,]*$/, checked: false,
  }).first();
  await trigger.click();
  const chartBucket = countedCheckbox(iso, label);
  assert.equal(await chartBucket.isChecked(), true);
  const allApertures = aperture.getByRole('button', { name: /^All shot apertures / });
  const allShutters = shutter.getByRole('button', { name: /^All shutter speeds / });
  const initialCount = await count(chartBucket.locator('..'));
  assert.equal(await count(allApertures), initialCount);
  assert.equal(await count(allShutters), initialCount);
  const nextIso = firstAvailable(iso);
  const isoValue = await labelFor(nextIso);
  const combinedCount = initialCount + await count(nextIso.locator('..'));
  await nextIso.check();
  assert.equal(await count(allApertures), combinedCount);
  assert.equal(await count(allShutters), combinedCount);
  await picker.getByText(combinedCount.toLocaleString() + ' matching', { exact: true }).waitFor();

  const nextAperture = firstAvailable(aperture);
  const apertureValue = await labelFor(nextAperture);
  const apertureCount = await count(nextAperture.locator('..'));
  await nextAperture.check();
  assert.equal(await count(allShutters), apertureCount);
  const nextShutter = firstAvailable(shutter);
  const shutterValue = await labelFor(nextShutter);
  const shutterCount = await count(nextShutter.locator('..'));
  await nextShutter.check();
  await picker.getByText(shutterCount.toLocaleString() + ' matching', { exact: true }).waitFor();
  assert.equal(hash(page), chartHash);
  await apply.click();
  const appliedHash = hash(page);
  const isoList = [label, isoValue].sort().join(',');
  assert.equal(params().get('iso'), isoList);
  assert.equal(params().get('ap'), apertureValue);
  assert.equal(params().get('shutter'), shutterValue);
  assert.equal(params().get('fl35'), '50–69 mm');
  await page.goBack();
  assert.equal(hash(page), chartHash);
  await page.goForward();
  assert.equal(hash(page), appliedHash);
  await page.reload();
  await trigger.click();
  assert.equal(await countedCheckbox(iso, label).isChecked(), true);
  assert.equal(await countedCheckbox(iso, isoValue).isChecked(), true);
  assert.equal(await countedCheckbox(aperture, apertureValue).isChecked(), true);
  assert.equal(await countedCheckbox(shutter, shutterValue).isChecked(), true);
  await allApertures.click();
  assert.equal(await allApertures.getAttribute('aria-pressed'), 'true');
  await apply.click();
  assert.equal(params().has('ap'), false);
  assert.equal(params().get('iso'), isoList);
  assert.equal(params().get('shutter'), shutterValue);
  await button(page, 'Reset exposure filter').click();
  await button(page, 'Exposure: All exposures').waitFor();
  assert.equal(params().has('iso'), false);
  assert.equal(params().has('shutter'), false);
  assert.equal(params().get('fl35'), '50–69 mm');
});

test('Exposure distinguishes an unavailable linked range, no ranges, and all ranges', async t => {
  const page = await start(t, '#/overview?sample=1&none=iso');
  await page.setViewportSize({ width: 1320, height: 850 });
  await page.getByText('No matching items', { exact: true }).waitFor();
  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  const iso = exposureGroup(picker, 'ISO');
  const all = iso.getByRole('button', { name: /^All ISO values / });
  const apply = button(picker, 'Apply');
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  await button(page, 'Exposure: No ISO values (0)').press('Enter');
  assert.equal(await all.getAttribute('aria-pressed'), 'false');
  await picker.getByText('0 matching', { exact: true }).waitFor();
  await all.click();
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
  assert.equal(params().get('none'), 'iso');
  await apply.click();
  await total(page, '3,415');
  assert.equal(params().has('none'), false);

  await page.goto(origin + '/#/overview?sample=1&iso=Unavailable%2C+range');
  await button(page, 'Exposure: ISO Unavailable, range').press('Enter');
  const unavailable = iso.getByRole('checkbox', { name: 'Unavailable, range (unavailable) 0', exact: true });
  assert.equal(await unavailable.isChecked(), true);
  assert.equal(await all.getAttribute('aria-pressed'), 'false');
  await picker.getByText('0 matching', { exact: true }).waitFor();
  await unavailable.uncheck();
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  await apply.click();
  await total(page, '3,415');
  assert.equal(hash(page), '#/overview?sample=1');
});

test('selecting only one country and unchecking it restores all locations', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const locations = button(page, 'Locations: All locations');
  const picker = page.getByRole('dialog', { name: 'Locations filter' });
  const japan = countedCheckbox(picker, 'Japan');
  const all = button(picker, 'All countries');
  const apply = button(picker, 'Apply');
  await locations.click();
  await button(picker, 'Countries').click();
  await japan.hover();
  await button(picker, 'Select only Japan').click();
  await apply.click();
  await total(page, '418');
  await button(page, 'Locations: Japan').click();
  await button(picker, 'Countries').click();
  await japan.uncheck();
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
  assert.equal(hash(page), '#/overview?sample=1&country=Japan');
  await apply.click();
  await total(page, '3,415');
  assert.equal(hash(page), '#/overview?sample=1');
});

test('active filter groups keep their accent and selection summaries when collapsed', async t => {
  const url = '#/overview?sample=1&country=Japan';
  const page = await start(t, url);
  const picker = page.getByRole('dialog', { name: 'Locations filter' });
  const group = name => picker.getByRole('group', { name, exact: true });
  const header = name => group(name).locator('.sfd-section-header').first();
  const hasAccent = name => header(name).evaluate(el => el.classList.contains('is-active'));
  const countries = button(group('Countries'), 'Countries');
  await button(page, 'Locations: Japan').click();
  assert.equal(await countries.getAttribute('aria-expanded'), 'false');
  assert.equal(await countries.locator('.sfd-count').innerText(), 'Japan');
  assert.equal(await hasAccent('Countries'), true);
  const gps = 'GPS Coordinates';
  for (const name of [gps, 'Offline Lookup']) assert.equal(await hasAccent(name), false);
  const colors = name => header(name).locator('.sfd-section-disclosure').evaluate(el => ({
    title: getComputedStyle(el.querySelector('.sfd-section-title')).color,
    icon: getComputedStyle(el.querySelector('svg')).color,
  }));
  const neutral = await colors(gps);
  const selected = await colors('Countries');
  assert.notEqual(selected.title, neutral.title);
  assert.equal(selected.icon, selected.title);
  await countries.click();
  await countedCheckbox(group('Countries'), 'Japan').uncheck();
  await countries.click();
  assert.equal(await hasAccent('Countries'), false);
  await group(gps).getByRole('radio', { name: /^No GPS/ }).check();
  await button(group(gps), gps).click();
  assert.equal(await hasAccent(gps), true);
  await group('Offline Lookup').getByRole('checkbox').uncheck();
  assert.equal(await hasAccent('Offline Lookup'), true);
  assert.equal(hash(page), url);
  await button(picker, 'Cancel').click();

  await button(page, 'Dates: All dates').click();
  const dates = page.getByRole('dialog', { name: 'Dates filter' });
  const dateGroup = name => dates.getByRole('group', { name, exact: true });
  const dateAccent = name => dateGroup(name).locator('.sfd-section-header.is-active');
  assert.equal(await dates.locator('.sfd-section-header.is-active').count(), 0);
  await button(dateGroup('Quick ranges'), 'This year').click();
  await button(dateGroup('Quick ranges'), 'Quick ranges').click();
  assert.equal(await dateAccent('Quick ranges').locator('.sfd-count').innerText(), 'This year');
  assert.equal(await dateAccent('Years').count(), 0);
  await button(dateGroup('Decades'), '2020s').click();
  for (const name of ['Years', 'Decades', 'Date Range']) assert.equal(await dateAccent(name).count(), 1);
  assert.equal(await dateAccent('Quick ranges').count(), 0);
});

test('checkbox search applies bulk actions only to the shown ranges or formats', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 1320, height: 850 });
  await total(page, '3,415');
  const cases = [
    {
      trigger: 'Exposure: All exposures', pickerName: 'Exposure filter', groupName: 'ISO',
      allName: /^All ISO values(?: |$)/, kept: '500–800', shown: '250–400',
    },
    {
      trigger: 'Media: Photos only', pickerName: 'Media filter', groupName: 'File Formats',
      allName: /^All file formats(?: |$)/, kept: 'RAF', shown: 'DNG',
    },
  ];
  for (const { trigger, pickerName, groupName, allName, kept, shown } of cases) {
    const picker = page.getByRole('dialog', { name: pickerName });
    const group = picker.getByRole('group', { name: groupName, exact: true });
    const search = picker.getByRole('textbox', { name: /^Search / });
    const all = group.getByRole('button', { name: allName });
    const keptOption = countedCheckbox(group, kept);
    const shownOption = countedCheckbox(group, shown);
    await button(page, trigger).press('Enter');
    await all.waitFor();
    assert.equal(await button(picker, 'Select none').count(), 0);
    assert.equal(await all.getAttribute('aria-pressed'), 'true');
    await keptOption.check();
    await search.fill(shown);
    await all.waitFor({ state: 'hidden' });
    await keptOption.waitFor({ state: 'hidden' });
    await button(group, 'Select shown').click();
    assert.equal(await shownOption.isChecked(), true);

    await button(picker, 'Clear search').click();
    await all.waitFor();
    assert.equal(await all.getAttribute('aria-pressed'), 'false');
    assert.equal(await keptOption.isChecked(), true);
    assert.equal(await shownOption.isChecked(), true);

    await search.fill(shown);
    await button(group, 'Deselect shown').click();
    assert.equal(await shownOption.isChecked(), false);
    await button(picker, 'Clear search').click();
    await all.waitFor();
    assert.equal(await keptOption.isChecked(), true);
    assert.equal(await shownOption.isChecked(), false);
    await keptOption.uncheck();
    assert.equal(await all.getAttribute('aria-pressed'), 'true');
    await button(picker, 'Cancel').click();
    await picker.waitFor({ state: 'hidden' });
    assert.equal(hash(page), '#/overview?sample=1');
  }
});

test('a Media draft exposes formats that the applied video counts would hide', async t => {
  const url = '#/overview?sample=1&media=v';
  const page = await start(t, url);
  await total(page, '132');
  await button(page, 'Media: Videos only').click();
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const clock = picker.getByRole('checkbox', { name: /^Include videos with possible clock resets/ });
  const formats = picker.getByRole('group', { name: 'File Formats' });
  const show = button(formats, 'Show 6 with 0 matches');
  await show.waitFor();
  assert.equal(await formats.getByRole('checkbox').count(), 1);
  await picker.getByRole('radio', { name: /^Photos only/ }).check();
  await clock.waitFor({ state: 'hidden' });
  await formats.getByRole('checkbox', { name: 'MP4 0', exact: true }).waitFor();
  assert.equal(await show.count(), 0);
  assert.equal(await formats.getByRole('checkbox').count(), 7);
  await picker.getByRole('radio', { name: /^Videos only/ }).check();
  await clock.waitFor();
  assert.equal(await clock.isChecked(), false);
  await show.waitFor();
  assert.equal(hash(page), url);
});

test('a saved VIDEO selection can be narrowed to a recorded video extension', async t => {
  const page = await start(t, '#/overview?sample=1&media=p,v&file=VIDEO');
  await total(page, '132');
  await button(page, 'Media: Photos + Videos · All video formats').click();
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const legacy = picker.getByRole('checkbox', { name: 'All video formats 132', exact: true });
  await legacy.uncheck();
  await picker.getByText('3,547 matching', { exact: true }).waitFor();
  assert.equal(await legacy.isChecked(), false);
  await picker.getByRole('checkbox', { name: 'MP4 132', exact: true }).check();
  await button(picker, 'Apply').click();
  await button(page, 'Media: Photos + Videos · MP4').waitFor();
  assert.equal(new URLSearchParams(hash(page).split('?')[1]).get('file'), 'MP4');
  await total(page, '132');
});

test('Media pages and searches shoots, combines them with a video format and clears just the shoots', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const shoots = picker.getByRole('group', { name: 'Shoots / Folders', exact: true });
  const disclosure = button(picker, 'Shoots / Folders');
  await button(bar, 'Media: Photos only').click();
  await picker.getByRole('radio', { name: /^Videos only/ }).check();
  await picker.getByRole('checkbox', { name: 'MP4 132', exact: true }).check();
  await picker.getByText('132 matching', { exact: true }).waitFor();
  await disclosure.and(page.locator('[aria-expanded="false"]')).waitFor();
  const more = button(shoots, 'Show more shoots / folders');
  assert.equal(await more.count(), 0);
  await disclosure.press('Enter');
  await more.waitFor();
  const shown = await shoots.getByRole('checkbox').count();
  assert.equal(shown, 20);
  const firstRow = shoots.locator('.sfd-option-row').filter({ has: page.getByRole('checkbox') }).first();
  const firstName = await firstRow.locator('.sfd-option-label').innerText();
  const firstCount = await firstRow.locator('.sfd-count').innerText();
  await firstRow.getByRole('checkbox').check();
  await picker.getByText(firstCount + ' matching', { exact: true }).waitFor();
  await more.click();
  assert.ok(await shoots.getByRole('checkbox').count() > shown);
  const choice = shoots.getByRole('checkbox', { name: '2026.12 Munich 1', exact: true });
  assert.equal(await choice.count(), 0);
  await disclosure.press('Space');
  await disclosure.and(page.locator(':focus[aria-expanded="false"]')).waitFor();
  await more.waitFor({ state: 'hidden' });
  await picker.getByRole('textbox').fill('2026.12 Munich');
  await choice.check();
  const unionCount = (Number(firstCount.replaceAll(',', '')) + 1).toLocaleString('en-US');
  await picker.getByText(unionCount + ' matching', { exact: true }).waitFor();
  await button(picker, 'Clear search').click();
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
  await choice.waitFor({ state: 'hidden' });
  await button(picker, 'Apply').click();
  await total(page, unionCount);
  const parameters = () => new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(parameters().get('file'), 'MP4');
  const selectedNames = [firstName, '2026.12 Munich'].sort();
  assert.deepEqual(parameters().getAll('shoot'), selectedNames);
  assert.equal(await bar.locator('.chip').count(), 0);
  await page.reload();
  await total(page, unionCount);
  await button(bar, `Media: Videos only · MP4 · 2 shoots: ${selectedNames[0]}`).click();
  await disclosure.and(page.locator('[aria-expanded="false"]')).waitFor();
  await disclosure.press('Enter');
  assert.ok(await choice.isChecked());
  assert.ok(await countedCheckbox(shoots, firstName).isChecked());
  assert.equal(await shoots.getByRole('checkbox').count(), shown + 1);
  await button(shoots, 'All shoots / folders').click();
  await button(picker, 'Apply').click();
  await total(page, '132');
  await button(bar, 'Media: Videos only · MP4').waitFor();
  assert.equal(parameters().has('shoot'), false);
});

test('Ratings & Tags combines several keywords with a collection and restores a missing value', async t => {
  const page = await start(t, '?perf=1#/overview?sample=1&kw=MissingKeyword');
  await total(page, '0');
  const tagQueries = () => page.evaluate(() => window.__lrstatPerf.getReport().queries
    .map(q => q.name).filter(name => name === 'filterOpts:keywords' || name === 'filterOpts:collections'));
  assert.deepEqual(await tagQueries(), []);
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const picker = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  await button(bar, 'Ratings & Tags: Keyword: MissingKeyword').click();
  const missing = picker.getByRole('checkbox', { name: 'MissingKeyword (unavailable) 0', exact: true, checked: true });
  await missing.waitFor();
  const search = picker.getByRole('textbox');
  await search.fill('golden hour');
  await picker.getByRole('checkbox', { name: 'golden hour 342', exact: true }).check();
  await search.fill('Travel Highlights');
  await picker.getByRole('radio', { name: 'Travel Highlights', exact: true }).check();
  await picker.getByText('12 matching', { exact: true }).waitFor();
  await button(picker, 'Apply').click();
  await total(page, '12');
  assert.deepEqual((await tagQueries()).sort(), ['filterOpts:collections', 'filterOpts:keywords']);
  const applied = button(bar, 'Ratings & Tags: 2 keywords: MissingKeyword · Collection: Travel Highlights');
  await applied.waitFor();
  assert.equal(await bar.locator('.chip').count(), 0);
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.deepEqual(params.getAll('kw'), ['MissingKeyword', 'golden hour']);
  assert.equal(params.get('col'), 'Travel Highlights');
  await applied.click();
  await missing.waitFor();
  await button(picker, 'All keywords').click();
  await button(picker, 'Apply').click();
  await total(page, '132');
  await button(bar, 'Ratings & Tags: Collection: Travel Highlights').waitFor();
  await page.goBack();
  await applied.waitFor();
  await button(bar, 'Reset ratings & tags filter').click();
  await total(page, '3,415');
  assert.equal(hash(page), '#/overview?sample=1');
});

test('a failed tag lookup keeps ratings and the current keywords editable and retries on reopen', async t => {
  const page = await start(t, '#/overview?sample=1&kw=MissingKeyword&kw=golden+hour');
  await total(page, '342');
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const query = db.queryTagOptions.bind(db);
    db.queryTagOptions = async () => {
      db.queryTagOptions = query;
      throw new Error('Simulated tag query failure');
    };
  });
  const picker = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  await button(page, 'Ratings & Tags: 2 keywords: MissingKeyword').click();
  await picker.getByText('Could not load keywords and collections.', { exact: false }).waitFor();
  await picker.getByRole('checkbox', { name: 'golden hour', exact: true, checked: true }).waitFor();
  await picker.getByRole('checkbox', { name: 'MissingKeyword', exact: true, checked: true }).waitFor();
  await picker.getByRole('checkbox', { name: /^5 ★/ }).check();
  await button(picker, 'Apply').click();
  const trigger = button(page, 'Ratings & Tags: 5 ★ · 2 keywords: MissingKeyword');
  await trigger.click();
  await picker.getByRole('radiogroup', { name: 'Collections' }).waitFor();
  await button(picker, 'All keywords').click();
  await button(picker, 'Apply').click();
  await button(page, 'Ratings & Tags: 5 ★').waitFor();
  assert.equal(hash(page), '#/overview?sample=1&r=5');
});

test('lens search includes zero counts and restores the preceding disclosure state', async t => {
  const page = await start(t, canonSample);
  await total(page, '683');
  const trigger = button(page, 'Lenses: All lenses');
  const picker = page.getByRole('dialog', { name: 'Lenses filter' });
  const search = picker.getByRole('textbox', { name: 'Search lenses options' });
  const brands = picker.getByRole('group', { name: 'Brands', exact: true });
  const models = picker.getByRole('group', { name: 'Lens Models', exact: true });
  const show = button(models, 'Show 14 with 0 matches');
  const hide = button(models, 'Hide 14 with 0 matches');
  const nikkor = models.getByRole('checkbox', { name: /^Nikkor .* 0$/ });
  const searchForNikkor = async () => {
    await search.fill('Nikkor');
    await nikkor.first().waitFor();
    assert.equal(await nikkor.count(), 3);
    assert.equal(await models.getByRole('button', { name: /with 0 matches$/ }).count(), 0);
    await button(models, 'Select shown').waitFor();
    await button(picker, 'Clear search').click();
  };

  await trigger.click();
  assert.equal(await show.getAttribute('aria-expanded'), 'false');
  assert.equal(await models.getByRole('checkbox').count(), 5);
  await searchForNikkor();
  await show.waitFor();
  assert.equal(await nikkor.count(), 0);
  await show.press('Enter');
  assert.equal(await hide.getAttribute('aria-expanded'), 'true');
  assert.equal(await models.getByRole('checkbox').count(), 19);
  assert.equal(await button(brands, 'Show 7 with 0 matches').getAttribute('aria-expanded'), 'false');
  await searchForNikkor();
  await hide.waitFor();
  assert.equal(await nikkor.count(), 3);

  await button(picker, 'Cancel').click();
  await trigger.click();
  await show.waitFor();
  assert.equal(await nikkor.count(), 0);
  assert.equal(hash(page), canonSample);
});

test('collapsing lenses keeps checked, excluded and brand-covered zero counts visible', async t => {
  const page = await start(t, canonSample);
  await total(page, '683');
  const picker = page.getByRole('dialog', { name: 'Lenses filter' });
  const brands = picker.getByRole('group', { name: 'Brands', exact: true });
  const models = picker.getByRole('group', { name: 'Lens Models', exact: true });
  const selected = countedCheckbox(models, 'Nikkor Z 14-30mm f/4 S');
  const excluded = 'Nikkor Z 24-70mm f/4 S';
  const covered = 'Nikkor Z 85mm f/1.8 S';
  const undoExclusion = button(models, 'Undo exclusion of ' + excluded);

  await button(page, 'Lenses: All lenses').click();
  await button(models, 'Show 14 with 0 matches').click();
  await button(models, 'Exclude ' + excluded).click();
  await button(models, 'Lens Models').click();
  const activeHeader = models.locator('.sfd-section-header.is-active');
  assert.equal(await activeHeader.locator('.sfd-count').innerText(), '1 excluded');
  await button(models, 'Lens Models').click();
  await selected.check();
  await button(models, 'Hide 12 with 0 matches').click();
  assert.equal(await selected.isChecked(), true);
  await undoExclusion.waitFor();
  assert.equal(await countedCheckbox(models, covered).count(), 0);

  await button(brands, 'Show 7 with 0 matches').click();
  assert.equal(await brands.getByRole('checkbox').count(), 9);
  const nikon = countedCheckbox(brands, 'Nikon');
  await nikon.check();
  await button(brands, 'Hide 6 with 0 matches').click();
  assert.equal(await nikon.isChecked(), true);
  await button(models, 'Show 11 with 0 matches').waitFor();
  const viaBrand = models.getByRole('checkbox', { name: covered + ' via brand 0', exact: true });
  assert.equal(await viaBrand.isChecked(), true);
  assert.equal(await viaBrand.isDisabled(), true);
  await undoExclusion.waitFor();
});

test('the phone Exposure sheet reveals ISO ranges in numerical order', async t => {
  const page = await start(t, canonSample + '&country=Japan&y=2023&iso=1000%E2%80%931600,2000%E2%80%933200',
    { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const trigger = button(page, 'Exposure: ISO 1000–1600, 2000–3200');
  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  const iso = picker.getByRole('group', { name: 'ISO', exact: true });
  const checkedZero = countedCheckbox(iso, '2000–3200');
  const show = button(iso, 'Show 2 with 0 matches');
  const hide = button(iso, 'Hide 2 with 0 matches');
  await trigger.tap();
  await show.waitFor();
  assert.equal(await checkedZero.isChecked(), true);
  assert.equal(await countedCheckbox(iso, '500–800').count(), 0);

  await show.tap();
  await hide.waitFor();
  const ranges = ['<=100 1', '125–200 1', '250–400 1', '500–800 0',
    '1000–1600 2', '2000–3200 0', '4000–6400 0', '8000+ 1'];
  const checkboxes = iso.getByRole('checkbox');
  assert.equal(await checkboxes.count(), ranges.length);
  for (const [index, name] of ranges.entries()) {
    const range = iso.getByRole('checkbox', { name, exact: true });
    assert.equal(await range.and(checkboxes.nth(index)).count(), 1, name);
  }

  await hide.tap();
  await show.waitFor();
  assert.equal(await checkedZero.isChecked(), true);
  assert.equal(await countedCheckbox(iso, '500–800').count(), 0);

  await checkedZero.press('Space');
  await button(iso, 'Show 3 with 0 matches').and(page.locator(':focus')).waitFor();
  assert.equal(await checkedZero.count(), 0);
});

test('clearing camera inclusions preserves explicit model exclusions', async t => {
  const page = await start(t, '#/overview?sample=1&cbrand=Canon&cam.exclude=Canon+EOS+5D+Mark+IV');
  const buttonForCamera = page.getByRole('button', { name: /^Camera Models: Canon/ });
  await buttonForCamera.click();
  const picker = page.getByRole('dialog', { name: 'Camera Models filter' });
  const all = button(picker, 'All except excluded');
  await all.waitFor();
  assert.equal(await button(picker, 'Select none').count(), 0);
  assert.equal(await all.getAttribute('aria-pressed'), 'false');
  const canon = countedCheckbox(picker, 'Canon');
  await canon.uncheck();
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  await canon.check();
  await all.click();
  await picker.getByText('2,732 matching', { exact: true }).waitFor();
  await button(picker, 'Apply').click();
  await total(page, '2,732');
  await button(page, 'Camera Models: All cameras · 1 excluded').waitFor();
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.has('cbrand'), false);
  assert.equal(params.get('cam.exclude'), 'Canon EOS 5D Mark IV');
});

test('desktop filters summarize the applied selection against the eligible media and reset together', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const summary = bar.locator('.filter-summary');
  const result = summary.locator('.filter-summary-count');
  const select = async filters => {
    await page.evaluate(filters => {
      location.hash = '#/overview?' + new URLSearchParams({ sample: '1', ...filters });
    }, filters);
  };
  const expectResult = async (n, description, count) => {
    const label = n ? n + ' active ' + (n === 1 ? 'filter' : 'filters') : 'No active filters';
    await summary.getByText(label, { exact: true }).waitFor();
    await result.filter({ hasText: count }).waitFor();
    assert.equal(await result.textContent(), count);
    const values = summary.locator('.filter-summary-values');
    assert.equal((await values.locator('.filter-summary-value').allTextContents()).join(''), description);
    assert.equal(await values.getAttribute('title'), description);
    const artwork = icons => icons.map(icon => icon.innerHTML);
    const icons = await values.locator('svg[aria-hidden="true"]').evaluateAll(artwork);
    assert.equal(icons.length, n);
    // Independent chart filters follow the active pickers in the summary.
    const pickers = await bar.locator('.sfd-box.is-active .sfd-field-icon').evaluateAll(artwork);
    assert.deepEqual(icons.slice(0, pickers.length), pickers);
  };
  const reset = button(summary, 'Reset all filters');
  const full = () => expectResult(0, '', '3,415 of 3,415 photos (100%)');
  await full();
  assert.ok(await reset.isDisabled());
  const initialHeight = (await bar.boundingBox()).height;
  const resetPosition = await reset.boundingBox();
  const exposure = { iso: '250–400', ap: 'f/4.5–5.6', shutter: '>1/500–1/125s' };
  const exposureDescription = 'ISO 250–400 · f/4.5–5.6 · >1/500–1/125s';
  await select(exposure);
  await expectResult(1, exposureDescription, '36 of 3,415 photos (1.1%)');
  await page.getByRole('button', { name: /^Exposure: ISO/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Exposure filter' });
  await button(dialog, 'Clear filter').click();
  await dialog.getByText('3,415 matching').waitFor();
  assert.equal(await result.textContent(), '36 of 3,415 photos (1.1%)');
  await page.keyboard.press('Escape');
  await select({ pick: 'picked', media: 'p,v' });
  await expectResult(2, 'Picked / Photos + Videos', '846 of 3,547 items (23.9%)');
  await select({ media: 'p,v' });
  const allMedia = () => expectResult(1, 'Photos + Videos', '3,547 of 3,547 items (100%)');
  await allMedia();
  const media = page.getByRole('dialog', { name: 'Media filter' });
  const copies = media.getByRole('checkbox', { name: /^Include virtual copies/ });
  const clock = media.getByRole('checkbox', { name: /^Include videos with possible clock resets/ });
  const allMediaTrigger = button(bar, 'Media: Photos + Videos');
  await allMediaTrigger.click();
  await copies.waitFor();
  await clock.waitFor();
  assert.equal(await copies.isChecked(), false);
  assert.equal(await clock.isChecked(), false);
  await copies.check();
  await clock.check();
  await button(media, 'Cancel').click();
  assert.equal(hash(page), '#/overview?sample=1&media=p,v');
  await allMediaTrigger.press('Enter');
  await copies.waitFor();
  await clock.waitFor();
  assert.equal(await copies.isChecked(), false);
  assert.equal(await clock.isChecked(), false);
  await copies.check();
  await clock.check();
  await button(media, 'Apply').click();
  const included = 'Photos + Videos · Virtual copies · Clock resets';
  const includedTrigger = button(bar, 'Media: ' + included);
  await includedTrigger.and(page.locator(':focus')).waitFor();
  const allIncluded = () => expectResult(1, included, '3,600 of 3,600 items (100%)');
  await allIncluded();
  assert.equal(hash(page), '#/overview?sample=1&media=all&resets=1');
  assert.equal(await bar.locator('.chip').count(), 0);
  assert.equal((await bar.boundingBox()).height, initialHeight);
  assert.deepEqual(await reset.boundingBox(), resetPosition);
  await page.goBack();
  await allMedia();
  await page.goForward();
  await allIncluded();
  await page.reload();
  await allIncluded();
  await reset.click();
  await full();
  assert.equal(hash(page), '#/overview?sample=1');
  assert.equal((await bar.boundingBox()).height, initialHeight);
  assert.deepEqual(await reset.boundingBox(), resetPosition);
  await button(bar, 'Media: Photos only').click();
  await copies.waitFor();
  assert.equal(await copies.isChecked(), false);
  await media.getByRole('radio', { name: /^Photos \+ Videos/ }).check();
  await clock.waitFor();
  assert.equal(await clock.isChecked(), false);
  await button(media, 'Cancel').click();
  await select({ ...exposure, kw: 'MissingKeyword' });
  await expectResult(2, exposureDescription + ' / Keyword: MissingKeyword', '0 of 3,415 photos (0%)');
  await select({ kw: 'MissingKeyword' });
  await expectResult(1, 'Keyword: MissingKeyword', '0 of 3,415 photos (0%)');
  await reset.press('Enter');
  await total(page, '3,415');
  await full();
  await reset.and(page.locator(':focus')).waitFor();
  assert.ok(await reset.isDisabled());
  await reset.press('Enter');
  assert.equal(hash(page), '#/overview?sample=1');
  await page.goBack();
  await expectResult(1, 'Keyword: MissingKeyword', '0 of 3,415 photos (0%)');
  await page.setViewportSize({ width: 390, height: 844 });
  await summary.getByText('1 active', { exact: true }).waitFor();
  assert.equal(await summary.locator('.filter-summary-values').isVisible(), false);
  assert.equal(await result.isVisible(), false);
  await button(bar, 'Reset all filters').click();
  await total(page, '3,415');
});

test('filter summary indicates extra groups and wheel scrolling stays inside a picker', async t => {
  const page = await start(t, '#/overview?sample=1&y=2023&cam=Gone,Fujifilm+X100F&country=Japan' +
    '&lens=Fujinon+23mm+f%2F2&iso=%3C%3D100&r=5&pick=picked&edit=1');
  await page.setViewportSize({ width: 1040, height: 840 });
  const summary = page.locator('.filter-summary-values');
  const extra = summary.locator('.filter-summary-more:not([data-measure])');
  await extra.waitFor();
  const concealed = await summary.locator('.filter-summary-value[data-clipped="true"]').count();
  assert.equal(await extra.innerText(), `+${concealed} more`);
  assert.match(await summary.getAttribute('title'), /5 ★ · Picked/);
  assert.match(await summary.getAttribute('title'), /Japan/);

  await button(page, 'Locations: Japan').click();
  const picker = page.getByRole('dialog', { name: 'Locations filter' });
  await picker.waitFor();
  for (const region of ['.sfd-search-wrap', '.sfd-footer']) {
    await picker.locator(region).hover();
    const before = await page.evaluate(() => window.scrollY);
    await page.mouse.wheel(0, 700);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(() => window.scrollY), before);
    assert.equal(await picker.isVisible(), true);
  }

  const search = picker.locator('.sfd-search-input');
  await search.fill('Japan');
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  assert.equal(await picker.isVisible(), true);
  await search.press('Escape');
  await picker.waitFor({ state: 'hidden' });
});

test('desktop filters collapse to the applied summary and keep their own disclosure state', async t => {
  const page = await start(t,
    '#/overview?sample=1&media=p,v&resets=1&kw=MissingKeyword&cam.exclude=MissingCamera');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const summary = bar.locator('.filter-summary');
  const values = summary.locator('.filter-summary-values');
  const result = summary.locator('.filter-summary-count');
  const controls = bar.locator('.filter-controls');
  const disclosure = bar.locator('.filter-disclosure');
  const reset = button(bar, 'Reset all filters');
  const keyword = button(bar, 'Ratings & Tags: Keyword: MissingKeyword');
  const warning = bar.getByText(/These camera exclusions have no effect/);
  const media = button(controls, 'Media: Photos + Videos · Clock resets');
  const focus = page.locator(':focus');
  await result.filter({ hasText: /^0 of [\d,]+ items \(0%\)$/ }).waitFor();
  await media.waitFor();
  await keyword.waitFor();
  await warning.waitFor();
  const applied = hash(page);
  assert.equal(new URLSearchParams(applied.split('?')[1]).get('resets'), '1');
  const description = await values.getAttribute('title');
  const count = await result.innerText();
  assert.match(description, /Keyword: MissingKeyword/);
  assert.equal(await disclosure.getAttribute('aria-controls'), await controls.getAttribute('id'));

  await button(bar, 'Hide filters').press('Enter');
  const show = bar.getByRole('button', { name: 'Show filters', exact: true, expanded: false });
  const hide = bar.getByRole('button', { name: 'Hide filters', exact: true, expanded: true });
  await show.and(focus).waitFor();
  await controls.waitFor({ state: 'hidden' });
  await keyword.waitFor({ state: 'hidden' });
  await warning.waitFor();
  assert.equal(await values.getAttribute('title'), description);
  assert.equal(await result.innerText(), count);
  assert.equal(hash(page), applied);

  await page.setViewportSize({ width: 390, height: 844 });
  await show.and(focus).waitFor();
  await media.waitFor();
  await keyword.waitFor();
  await show.press('Enter');
  await hide.and(focus).waitFor();
  await media.focus();
  await page.setViewportSize({ width: 1024, height: 844 });
  await show.and(focus).waitFor();
  await controls.waitFor({ state: 'hidden' });

  await page.setViewportSize({ width: 390, height: 844 });
  await hide.and(focus).waitFor();
  await button(controls, 'Dates: All dates').waitFor();
  await page.setViewportSize({ width: 1024, height: 844 });
  await show.and(focus).waitFor();
  await show.press('Enter');
  await page.keyboard.press('Tab');
  await button(controls, 'Dates: All dates').and(focus).waitFor();
  await media.waitFor();
  await keyword.waitFor();
  await media.press('Enter');
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  await picker.getByRole('checkbox', {
    name: /^Include videos with possible clock resets/, checked: true,
  }).waitFor();
  await page.keyboard.press('Escape');
  await media.and(focus).waitFor();
  assert.equal(hash(page), applied);

  await button(bar, 'Hide filters').press('Enter');
  await reset.press('Enter');
  await total(page, '3,415');
  await summary.getByText('No active filters', { exact: true }).waitFor();
  await reset.and(focus).waitFor();
  await show.waitFor();
  await controls.waitFor({ state: 'hidden' });
  assert.ok(await reset.isDisabled());
  assert.equal(hash(page), '#/overview?sample=1');
});

for (const width of [320, 1440]) {
  test(`filter summary pins on scroll and opens the pickers in place at ${width}px`, async t => {
    const page = await start(t, '#/overview?sample=1&pick=picked', { hasTouch: width === 320 });
    await page.setViewportSize({ width, height: 700 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const bar = page.getByRole('search', { name: 'Catalog filters' });
    const controls = bar.locator('.filter-controls');
    const summary = bar.locator('.filter-summary');
    const actions = summary.locator('.filter-bar-actions');
    const reset = button(actions, 'Reset all filters');
    const pin = button(actions, 'Pin filter summary');
    const show = button(actions, 'Show filters');
    const hide = button(actions, 'Hide filters');
    const disclosure = width === 320 ? show : hide;
    await button(controls, 'Ratings & Tags: Picked').waitFor();
    await disclosure.waitFor();
    assert.equal(await pin.getAttribute('aria-pressed'), 'true');
    const [resetBox, pinBox, disclosureBox] = await Promise.all(
      [reset, pin, disclosure].map(action => action.boundingBox())
    );
    const panel = await bar.boundingBox();
    const inlineGrid = await controls.boundingBox();
    assert.ok(resetBox.x < pinBox.x && pinBox.x < disclosureBox.x);
    assert.equal((await summary.boundingBox()).height, 32);
    assert.deepEqual([resetBox.height, pinBox.height, disclosureBox.height], [32, 32, 32]);
    assert.equal(pinBox.width, 32);
    if (width === 320) {
      assert.equal(resetBox.width, 32);
      assert.equal(disclosureBox.width, 32);
      assert.equal(await show.innerText(), '');
    }
    const applied = hash(page);

    const scrollPastFilters = () => bar.evaluate(el => {
      window.scrollBy({ top: el.getBoundingClientRect().bottom + 120, behavior: 'instant' });
    });
    const waitForSummaryToScrollAway = () => page.waitForFunction(() =>
      document.querySelector('.filter-summary').getBoundingClientRect().bottom < 0
    );
    const naturalPinTop = await pin.evaluate(el => el.getBoundingClientRect().top + window.scrollY);

    await scrollPastFilters();
    await page.waitForFunction(() => {
      const row = document.querySelector('.filter-summary').getBoundingClientRect();
      const editor = document.querySelector('.filter-editor');
      return editor.inert && row.top > 0 && row.bottom < innerHeight / 4 &&
        row.left >= -1 && row.right <= innerWidth + 1;
    });

    await show.waitFor();
    const surface = bar.locator('.filter-surface');
    const floating = await surface.evaluate(el => {
      const { top, bottom, left, width } = el.getBoundingClientRect();
      const { backdropFilter, backgroundColor } = getComputedStyle(el);
      const above = document.elementFromPoint(left + width / 2, top / 2);
      return { top, bottom, left, width, gapClear: !el.contains(above), backdropFilter, backgroundColor };
    });
    const overhang = width === 320 ? 4 : 8;
    assert.equal(floating.left, panel.x - overhang);
    assert.equal(floating.width, panel.width + 2 * overhang);
    assert.equal(floating.bottom - floating.top, 54);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.ok(floating.gapClear, 'the gap above the panel leaves the page exposed');
    const alpha = Number(floating.backgroundColor.match(/(?:\/|rgba\([^)]*,)\s*([\d.]+)\)$/)?.[1]);
    assert.ok(alpha > 0 && alpha < 1, floating.backgroundColor);
    assert.ok(Number.parseFloat(floating.backdropFilter.match(/blur\(([^)]+)\)/)?.[1]) > 0);
    const [floatingResetBox, floatingPinBox, showBox] = await Promise.all(
      [reset, pin, show].map(action => action.boundingBox())
    );
    assert.deepEqual([floatingResetBox.height, floatingPinBox.height, showBox.height], [32, 32, 32]);
    assert.equal(floatingPinBox.width, 32);
    assert.equal(showBox.x + showBox.width, disclosureBox.x + disclosureBox.width);
    assert.ok(showBox.y >= floating.top && showBox.y + showBox.height <= floating.bottom);
    await summary.locator('.filter-summary-values').getByText('Picked', { exact: true }).waitFor();
    assert.ok(await summary.evaluate(el => el.scrollWidth <= el.clientWidth));
    if (width === 320) {
      assert.deepEqual([floatingResetBox.width, showBox.width], [32, 32]);
    }

    // Near the changeover the pin follows the page until it reaches its floating position.
    const floatingPinTop = floatingPinBox.y;
    const changeover = naturalPinTop - floatingPinTop;
    const pinElement = await pin.elementHandle();
    for (const offset of [-4, 4]) {
      await page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), changeover + offset);
      await page.waitForFunction(({ pin, expected }) =>
        Math.abs(pin.getBoundingClientRect().top - expected) <= 1,
      { pin: pinElement, expected: floatingPinTop + Math.max(0, -offset) });
    }
    await scrollPastFilters();
    await show.waitFor();
    const scrollY = await page.evaluate(() => window.scrollY);
    const chartTop = () => page.locator('.kpi-value').first().evaluate(el => el.getBoundingClientRect().top);
    const before = await chartTop();
    if (width === 320) await show.tap();
    else await show.press('Enter');
    await hide.waitFor();
    const dates = button(controls, 'Dates: All dates');
    await dates.waitFor();
    assert.equal(await controls.locator('.sfd-box:visible').count(), 10);
    const grid = await controls.boundingBox();
    const openSurface = await surface.boundingBox();
    assert.deepEqual([openSurface.x, openSurface.y, openSurface.width], [floating.left, floating.top, floating.width]);
    assert.ok(openSurface.height > floating.bottom - floating.top);
    assert.deepEqual([grid.x, grid.width], [inlineGrid.x, inlineGrid.width]);
    assert.ok(grid.y >= floating.bottom - 1 && grid.y + grid.height <= 700);
    assert.equal((await pin.boundingBox()).y, floatingPinTop);
    assert.equal(await chartTop(), before);
    assert.equal(await page.evaluate(() => window.scrollY), scrollY);
    assert.equal(hash(page), applied);

    if (width === 320) {
      await button(controls, 'Ratings & Tags: Picked').tap();
      const picker = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
      await button(picker, 'Clear filter').tap();
      await button(picker, 'Apply').tap();
      await total(page, '3,415');
      await button(controls, 'Ratings & Tags: All ratings & tags').and(page.locator(':focus')).waitFor();
      assert.equal(hash(page), '#/overview?sample=1');
      await hide.tap();
    } else {
      await page.keyboard.press('Tab');
      await dates.and(page.locator(':focus')).waitFor();
      await page.keyboard.press('Escape');
      await show.and(page.locator(':focus')).waitFor();
    }
    await show.waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), scrollY);
    await pin.click();
    assert.equal(await pin.getAttribute('aria-pressed'), 'false');
    await waitForSummaryToScrollAway();
    assert.equal(await page.evaluate(() => window.scrollY), scrollY);

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await scrollPastFilters();
    await waitForSummaryToScrollAway();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await pin.click();
    await page.mouse.move(1, 1);
    assert.equal(await pin.getAttribute('aria-pressed'), 'true');
    await scrollPastFilters();
    await bar.locator('.filter-summary[data-docked="true"]').waitFor();
  });
}

test('pinned filters animate a shared surface and cancel closing when the pointer returns', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 1440, height: 800 });
  await total(page, '3,415');
  const surface = page.locator('.filter-surface[data-docked="true"]');
  const row = surface.locator('.filter-summary');
  const disclosure = row.locator('.filter-disclosure');
  await page.mouse.move(1, 1);
  await page.evaluate(() => window.scrollTo({ top: 800, behavior: 'instant' }));
  await button(row, 'Show filters').waitFor();
  await page.clock.install();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));

  const probe = await surface.evaluateHandle(el => {
    const bounds = selector => {
      const { top, height } = el.querySelector(selector).getBoundingClientRect();
      return { top, height };
    };
    const layout = () => ({
      height: el.getBoundingClientRect().height,
      summary: {
        row: bounds('.filter-summary'),
        pin: bounds('.filter-pin'),
        disclosure: bounds('.filter-disclosure'),
      },
    });
    const resize = () => el.getAnimations({ subtree: true })
      .find(animation => animation.transitionProperty === 'grid-template-rows');
    // Pause at the first frame so test runner timing cannot skip a short transition.
    el.addEventListener('transitionrun', event => {
      if (event.propertyName === 'grid-template-rows') resize()?.pause();
    });
    return { layout, resize };
  });
  const readLayout = () => probe.evaluate(({ layout }) => layout());
  const measure = () => probe.evaluate(async ({ layout, resize }) => {
    const transition = resize();
    if (!transition) throw new Error('The pinned editor did not animate its height');
    transition.pause();
    await transition.ready;
    const duration = transition.effect.getTiming().duration;
    const frames = [0, 0.25, 0.5, 0.9].map(progress => {
      transition.currentTime = duration * progress;
      return layout();
    });
    transition.finish();
    return { frames, end: layout() };
  });
  const closed = await readLayout();
  const checkSummary = ({ frames, end }, phase) => {
    for (const layout of [...frames, end]) {
      assert.deepEqual(layout.summary, closed.summary, `the summary stays fixed while ${phase}`);
    }
  };
  await row.hover();
  await page.clock.fastForward(400);
  await button(row, 'Hide filters').waitFor();
  const opening = await measure();
  checkSummary(opening, 'opening');
  const openingHeight = opening.frames[2].height;
  assert.ok(closed.height < openingHeight && openingHeight < opening.end.height, 'the editor opens through a partial height');
  const [shadow, ...joins] = await surface.evaluate(el => [
    getComputedStyle(el).boxShadow,
    ...['.filter-summary', '.filter-editor-slot', '.filter-editor'].map(selector => {
      const style = getComputedStyle(el.querySelector(selector));
      return [style.backgroundColor, style.backdropFilter, style.boxShadow, style.borderBlockStartWidth, style.borderBlockEndWidth];
    }),
  ]);
  assert.notEqual(shadow, 'none');
  for (const join of joins) assert.deepEqual(join, ['rgba(0, 0, 0, 0)', 'none', 'none', '0px', '0px']);

  const closeDelay = 600;
  const leave = async () => {
    await page.mouse.move(1, 1);
    await page.clock.fastForward(closeDelay - 1);
    assert.equal(await disclosure.getAttribute('aria-expanded'), 'true', 'the editor stays open through the leave delay');
    assert.deepEqual(await readLayout(), opening.end);
  };
  await leave();
  await row.hover();
  await page.clock.fastForward(closeDelay);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true', 'returning cancels the pending close');
  assert.deepEqual(await readLayout(), opening.end);
  await leave();
  await page.clock.fastForward(1);
  await button(row, 'Show filters').waitFor();
  const closing = await measure();
  checkSummary(closing, 'closing');
  const closingHeight = closing.frames[2].height;
  assert.ok(closing.end.height < closingHeight && closingHeight < opening.end.height, 'the editor closes through a partial height');
  assert.deepEqual(closing.end, closed);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await row.hover();
  await page.clock.fastForward(400);
  await button(row, 'Hide filters').waitFor();
  assert.equal(await surface.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  assert.deepEqual(await readLayout(), opening.end);
  await page.mouse.move(1, 1);
  await page.clock.fastForward(closeDelay);
  await button(row, 'Show filters').waitFor();
  assert.equal(await surface.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  assert.deepEqual(await readLayout(), closed);
});

test('pinned filters open on hover and let the pointer reach the picker without losing the chart', async t => {
  const page = await start(t, '#/overview?sample=1&fl35=50%E2%80%9369+mm&pick=picked');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  await button(bar, 'Lens Specs: 50–69 mm equiv.').waitFor();
  const row = bar.locator('.filter-summary');
  const pin = button(bar, 'Pin filter summary');
  const naturalPinTop = (await pin.boundingBox()).y;
  const rating = button(bar, 'Ratings & Tags: All ratings & tags');
  const pickedRating = button(bar, 'Ratings & Tags: Picked');
  const picker = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  const show = button(bar, 'Show filters');
  await page.mouse.move(1, 1);
  await page.evaluate(() => window.scrollTo(0, 800));
  await show.waitFor();
  const scrollY = await page.evaluate(() => window.scrollY);
  const cardTop = () => page.locator('main .card').first().evaluate(el => el.getBoundingClientRect().top);
  const before = await cardTop();
  await row.hover();
  await pickedRating.waitFor();
  await page.mouse.move(1, 1);
  await show.waitFor();
  await pickedRating.waitFor({ state: 'hidden' });
  await row.hover();
  await button(bar, 'Reset ratings & tags filter').click();
  await rating.waitFor();
  assert.doesNotMatch(hash(page), /pick=/);
  await page.mouse.move(1, 1);
  await show.waitFor();
  await rating.waitFor({ state: 'hidden' });
  await row.hover();
  await button(bar, 'Reset lens specs filter').click();
  await total(page, '3,415');
  assert.equal(hash(page), '#/overview?sample=1');
  assert.equal(await cardTop(), before, 'clearing the final filter keeps the chart in place');
  await row.hover();
  await rating.click();
  const picked = picker.getByRole('checkbox', { name: /^Picked/ });
  await picker.waitFor();
  // Cross the gap between the bar and the picker before choosing a value.
  await page.mouse.move(1, 1);
  await picked.check();
  assert.doesNotMatch(hash(page), /pick=/);
  const apply = button(picker, 'Apply');
  await apply.hover();
  assert.equal(await bar.evaluate(el => el.matches(':hover')), false);
  await apply.click();
  await row.locator('.filter-summary-values').getByText('Picked', { exact: true }).waitFor();
  assert.match(hash(page), /pick=picked/);
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);

  await show.waitFor();
  await pickedRating.waitFor({ state: 'hidden' });
  assert.equal(await cardTop(), before);
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  // On the way back, the shorter grid must not pin the summary a second time.
  const floatingPinTop = (await pin.boundingBox()).y;
  await page.evaluate(top => window.scrollTo(0, top), naturalPinTop - floatingPinTop - 4);
  await button(bar, 'Hide filters').waitFor();
  assert.ok(Math.abs((await pin.boundingBox()).y - floatingPinTop - 4) <= 1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await button(bar, 'Hide filters').waitFor();
  await button(bar, 'Ratings & Tags: Picked').waitFor();
});

test('hidden pinned filters ignore hover and open on demand without changing the inline layout', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const show = button(bar, 'Show filters');
  const hide = button(bar, 'Hide filters');
  const rating = button(bar, 'Ratings & Tags: All ratings & tags');
  await hide.click();
  await page.evaluate(() => window.scrollTo(0, 800));
  const row = bar.locator('.filter-summary[data-docked="true"]');
  await row.waitFor();
  // Wait past hover intent, even on a fast browser.
  await page.clock.install();
  await row.hover();
  await page.clock.fastForward(500);
  assert.equal(await show.getAttribute('aria-expanded'), 'false');
  assert.ok(await rating.isHidden());
  const scrollY = await page.evaluate(() => window.scrollY);
  await show.click();
  await rating.click();
  const picker = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  await picker.waitFor();
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  await rating.and(page.locator(':focus')).waitFor();
  await hide.click();
  await show.waitFor();
  // An explicit Show filters stays open when the mouse moves away.
  await show.click();
  await page.mouse.move(1, 1);
  await hide.waitFor();
  await page.mouse.click(1, 1);
  await show.waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  await page.evaluate(() => window.scrollTo(0, 0));
  await row.waitFor({ state: 'hidden' });
  assert.equal(await show.getAttribute('aria-expanded'), 'false');
  assert.ok(await rating.isHidden());
});

test('tabbing out of pinned filters leaves the next chart control unobscured', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 1024, height: 700 });
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  await page.mouse.move(1, 1);
  await page.evaluate(() => window.scrollTo(0, 500));
  const show = button(bar, 'Show filters');
  await show.press('Enter');
  await button(bar, 'Media: Photos only').focus();
  await page.keyboard.press('Tab');
  await show.waitFor();
  const next = page.locator('main :focus');
  assert.ok(await next.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return !el.closest('search') && el.contains(document.elementFromPoint(
      rect.left + rect.width / 2, rect.top + rect.height / 2
    ));
  }), 'the editor must yield focus and leave the chart control visible');
});

test('keyboard unpin continues at the visible chart without scrolling back to the filters', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 1024, height: 700 });
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const pin = button(bar, 'Pin filter summary');
  const activity = page.getByRole('heading', { name: 'Shooting Activity: Year × Month' });
  await pin.focus();
  await activity.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await bar.locator('.filter-summary[data-docked="true"]').waitFor();
  const scrollY = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('Enter');
  await bar.locator('.filter-summary[data-docked="false"]').waitFor();
  const focused = page.locator('main .card :focus');
  await focused.waitFor();
  for (const step of ['unpin', 'Tab']) {
    if (step === 'Tab') await page.keyboard.press('Tab');
    const box = await focused.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 700, step);
    assert.equal(await page.evaluate(() => window.scrollY), scrollY, step);
  }
  assert.equal(await pin.getAttribute('aria-pressed'), 'false');

  // At high zoom only the plot fits. Its panel is a temporary focus target.
  await page.setViewportSize({ width: 1024, height: 240 });
  await pin.press('Enter');
  const card = page.locator('section.card').filter({ has: activity });
  await card.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top + 120));
  await bar.locator('.filter-summary[data-docked="true"]').waitFor();
  const plotY = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('Space');
  await card.and(page.locator(':focus')).waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), plotY);
  await page.keyboard.press('Tab');
  assert.equal(await card.getAttribute('tabindex'), null);
});

test('pinned filters follow jumps past a grid taller than the viewport', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 256 });
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  await button(bar, 'Show filters').tap();
  await page.evaluate(() => window.scrollTo(0, 800));
  await bar.locator('.filter-summary[data-docked="true"]').waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await bar.locator('.filter-summary[data-docked="false"]').waitFor();
  assert.ok((await bar.locator('.filter-summary').boundingBox()).y > 256);
  await page.evaluate(() => window.scrollTo(0, 800));
  await bar.locator('.filter-summary[data-docked="true"]').waitFor();
});

test('pinning preserves an open draft on scroll and supports reset with the grid hidden', async t => {
  const page = await start(t, '#/overview?sample=1&pick=picked');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const pin = button(bar, 'Pin filter summary');
  const show = button(bar, 'Show filters');
  const scrollPastPanel = () => bar.evaluate(el =>
    window.scrollBy(0, el.getBoundingClientRect().bottom + 80)
  );
  await button(bar, 'Media: Photos only').click();
  const dng = picker.getByRole('checkbox', { name: /^DNG / });
  await dng.check();
  await scrollPastPanel();
  await show.waitFor();
  await picker.waitFor({ state: 'hidden' });
  await show.and(page.locator(':focus')).waitFor();
  const scrollY = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('Enter');
  await picker.waitFor();
  assert.ok(await dng.isChecked());
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  await page.evaluate(() => window.scrollTo(0, 0));
  await bar.locator('.filter-summary[data-docked="false"]').waitFor();
  await picker.waitFor();
  assert.ok(await dng.isChecked());
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });

  await button(bar, 'Hide filters').click();
  await scrollPastPanel();
  const summary = bar.locator('.filter-summary');
  await page.waitForFunction(el => {
    const { top, bottom } = el.getBoundingClientRect();
    return top > 0 && bottom < innerHeight / 4;
  }, await summary.elementHandle());
  await button(bar, 'Reset all filters').click();
  await bar.getByText('No active filters', { exact: true }).waitFor();
  assert.equal(await pin.getAttribute('aria-pressed'), 'true');
  const rowBox = await summary.boundingBox();
  const showBox = await show.boundingBox();
  assert.ok(showBox.y >= rowBox.y && showBox.y + showBox.height <= rowBox.y + rowBox.height);
  assert.equal(hash(page), '#/overview?sample=1');
});

test('pinned filters keep a Media draft through a short phone viewport', async t => {
  const page = await start(t, '#/overview?sample=1&pick=picked&media=p,v', { hasTouch: true });
  const desktop = { width: 1280, height: 840 };
  const phone = { width: 390, height: 360 };
  await page.setViewportSize(desktop);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const row = bar.locator('.filter-summary[data-docked="true"]');
  const editor = bar.locator('.filter-editor[data-location="docked"]');
  const media = button(editor, 'Media: Photos + Videos');
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const sheet = picker.and(page.locator('[aria-modal="true"]'));
  const copies = picker.getByRole('checkbox', { name: /^Include virtual copies/ });
  const clock = picker.getByRole('checkbox', { name: /^Include videos with possible clock resets/ });
  const dng = picker.getByRole('checkbox', { name: /^DNG / });
  const app = page.locator('#root');
  await button(bar, 'Media: Photos + Videos').waitFor();
  await page.mouse.move(1, 1);
  await page.evaluate(() => window.scrollTo({ top: 800, behavior: 'instant' }));
  await button(row, 'Show filters').press('Enter');
  await media.press('Enter');
  await copies.check();
  await clock.check();
  await dng.check();
  const applied = hash(page);
  const historyLength = await page.evaluate(() => history.length);

  await page.setViewportSize(phone);
  // On a touch screen the sheet itself takes focus to keep the keyboard closed.
  await sheet.and(page.locator(':focus')).waitFor();
  assert.ok(await app.evaluate(el => el.inert));
  assert.ok(await copies.isChecked());
  assert.ok(await clock.isChecked());
  assert.ok(await dng.isChecked());

  await page.setViewportSize(desktop);
  await picker.and(page.locator('.sfd-placement-bottom')).waitFor();
  await picker.locator(':focus').waitFor();
  assert.equal(await app.evaluate(el => el.inert), false);
  assert.ok(await copies.isChecked());
  assert.ok(await clock.isChecked());
  assert.ok(await dng.isChecked());
  const trigger = await media.boundingBox();
  const dialog = await picker.boundingBox();
  const gap = dialog.y - (trigger.y + trigger.height);
  assert.ok(gap >= 0 && gap <= 12 && dialog.x <= trigger.x && dialog.x + dialog.width > trigger.x,
    'the desktop picker returns to the Media trigger in the floating grid');
  await button(picker, 'Cancel').click();
  await picker.waitFor({ state: 'hidden' });

  await page.setViewportSize(phone);
  const scrollY = await page.evaluate(() => window.scrollY);
  assert.ok(await editor.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop > 0;
  }), 'the last row is reachable by scrolling the floating editor');
  await media.tap();
  await sheet.waitFor();
  await page.touchscreen.tap(2, 2);
  await sheet.waitFor({ state: 'hidden' });
  await media.and(page.locator(':focus')).waitFor();
  await button(row, 'Hide filters').waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  assert.equal(hash(page), applied);
  assert.equal(await page.evaluate(() => history.length), historyLength);
});

test('phone filters keep a draft anchored when resizing to a collapsed desktop', async t => {
  const page = await start(t, '#/overview?sample=1&pick=picked&media=p,v');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const media = button(bar, 'Media: Photos + Videos');
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  await media.waitFor();
  const applied = hash(page);
  await button(bar, 'Hide filters').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await button(bar, 'Show filters').waitFor();
  await media.press('Enter');
  await picker.locator(':focus').waitFor();
  const dng = picker.getByRole('checkbox', { name: /^DNG / });
  await dng.check();

  await page.setViewportSize({ width: 1024, height: 844 });
  await button(bar, 'Hide filters').waitFor();
  await picker.locator(':focus').waitFor();
  assert.ok(await dng.isChecked());
  const trigger = await media.boundingBox();
  const dialog = await picker.boundingBox();
  assert.ok(dialog.y >= trigger.y + trigger.height && dialog.x + dialog.width >= trigger.x,
    'the picker follows Media to the last column of the second row');

  // Keyboard activation outside the picker must dismiss the draft like a pointer click.
  await button(bar, 'Hide filters').press('Enter');
  await picker.waitFor({ state: 'hidden' });
  const show = button(bar, 'Show filters');
  await show.and(page.locator(':focus')).waitFor();
  assert.equal(hash(page), applied);
  await show.press('Enter');
  await media.press('Enter');
  await picker.locator(':focus').waitFor();
  assert.equal(await dng.isChecked(), false);
});

test('phone filters preserve the draft, active order, focus and history', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const disclosure = bar.locator('.filter-disclosure');
  const focus = page.locator(':focus');
  const reset = button(bar, 'Reset all filters');
  const visibleGroups = () => bar.locator('.sfd-box:visible').evaluateAll(
    boxes => boxes.map(box => box.dataset.filterId)
  );
  await disclosure.waitFor();
  assert.deepEqual(await visibleGroups(), ['years', 'camera']);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
  assert.equal(await reset.getAttribute('aria-disabled'), 'true');
  const initialResetBox = await reset.boundingBox();

  await disclosure.press('Enter');
  const allGroups = await visibleGroups();
  assert.deepEqual(allGroups, [
    'years', 'camera-specs', 'camera', 'lens-specs', 'lens',
    'exposure', 'location', 'rating', 'edits', 'media',
  ]);
  assert.equal(await disclosure.innerText(), 'Hide');
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  assert.equal(await bar.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  const ratings = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  const rating = summary => button(bar, 'Ratings & Tags: ' + summary);
  await rating('All ratings & tags').tap();
  await ratings.getByRole('checkbox', { name: /^Picked/ }).check();
  assert.equal(await bar.locator('.filter-bar-count').count(), 0);
  assert.doesNotMatch(hash(page), /pick=/);
  await button(ratings, 'Apply').tap();
  await rating('Picked').and(focus).waitFor();
  assert.match(hash(page), /pick=picked/);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await visibleGroups(), allGroups);
  assert.equal(await bar.locator('.filter-bar-count').textContent(), '1 active');

  await disclosure.press('Enter');
  assert.deepEqual(await visibleGroups(), ['rating']);
  assert.deepEqual(await reset.boundingBox(), initialResetBox);
  await rating('Picked').press('Enter');
  await button(ratings, 'Clear filter').click();
  await button(ratings, 'Apply').press('Enter');
  await disclosure.and(focus).waitFor();
  assert.deepEqual(await visibleGroups(), ['years', 'camera']);

  await page.goBack();
  await rating('Picked').focus();
  assert.deepEqual(await visibleGroups(), ['rating']);
  await page.goForward();
  await button(bar, 'Dates: All dates').waitFor();
  await disclosure.and(focus).waitFor();
  assert.deepEqual(await visibleGroups(), ['years', 'camera']);
  await page.goBack();
  await rating('Picked').waitFor();

  await disclosure.tap();
  const expandedResetBox = await reset.boundingBox();
  await reset.press('Enter');
  await reset.and(focus).waitFor();
  assert.equal(await reset.getAttribute('aria-disabled'), 'true');
  assert.deepEqual(await reset.boundingBox(), expandedResetBox);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await visibleGroups(), allGroups);
  await disclosure.press('Enter');
  assert.deepEqual(await visibleGroups(), ['years', 'camera']);
});

test('phone filters count multiple ranges across Exposure as one group', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const disclosure = bar.locator('.filter-disclosure');
  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  const facets = [
    { name: 'ISO', param: 'iso', ranges: [['250–400', 101], ['500–800', 45]] },
    { name: 'Shot Aperture', param: 'ap', ranges: [['f/4.5–5.6', 74], ['f/6.3–8.0', 72]] },
    { name: 'Shutter Speed', param: 'shutter', ranges: [['>1/500–1/125s', 88], ['>1/125–1/30s', 58]] },
  ];
  await disclosure.tap();
  await button(bar, 'Exposure: All exposures').tap();
  for (const { name, ranges } of facets) {
    const group = exposureGroup(picker, name);
    for (const [range] of ranges) await countedCheckbox(group, range).check();
  }
  for (const { name, ranges } of facets) {
    const group = exposureGroup(picker, name);
    for (const [range, count] of ranges) {
      await group.getByRole('checkbox', {
        name: range + ' ' + count, exact: true, checked: true,
      }).waitFor();
    }
  }
  await picker.getByText('146 matching', { exact: true }).waitFor();
  assert.equal(hash(page), '#/overview?sample=1');
  await button(picker, 'Apply').tap();
  await total(page, '146');
  const params = new URLSearchParams(hash(page).split('?')[1]);
  for (const { param, ranges } of facets) {
    assert.equal(params.get(param), ranges.map(([range]) => range).sort().join(','));
  }
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  await disclosure.tap();
  assert.equal(await bar.locator('.filter-bar-count').textContent(), '1 active');
  assert.equal(await bar.locator('.sfd-box:visible').getAttribute('data-filter-id'), 'exposure');
  assert.equal(await bar.locator('.chip').count(), 0);
  await button(bar,
    'Exposure: ISO 250–400, 500–800 · f/4.5–5.6, f/6.3–8.0 · >1/500–1/125s, >1/125–1/30s'
  ).tap();
  await button(picker, 'Clear filter').tap();
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
  await button(picker, 'Apply').tap();
  await total(page, '3,415');
  await disclosure.and(page.locator(':focus')).waitFor();
  await button(bar, 'Camera Models: All cameras').waitFor();
});

test('phone filters keep exclusions, empty matches and chart selections visible', async t => {
  const keyword = 'LongKeyword'.repeat(15);
  const camera = 'LongCameraModel'.repeat(10);
  const query = new URLSearchParams({
    sample: '1',
    'cam.exclude': camera,
    none: 'ltype',
    pick: 'picked',
    media: 'all',
    resets: '1',
    kw: keyword,
  });
  const page = await start(t, '#/overview?' + query.toString());
  await page.setViewportSize({ width: 320, height: 844 });
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const labels = () => bar.locator('.sfd-box:visible').evaluateAll(boxes => boxes.map(box => box.dataset.filterId));
  await bar.getByText('4 active', { exact: true }).waitFor();
  assert.deepEqual(await labels(), ['camera', 'lens-specs', 'rating', 'media']);
  await button(bar, 'Camera Models: All cameras · 1 excluded').waitFor();
  await button(bar, 'Lens Specs: No specs (0)').waitFor();
  await button(bar, 'Ratings & Tags: Picked · Keyword: ' + keyword).waitFor();
  const media = button(bar, 'Media: Photos + Videos · Virtual copies · Clock resets');
  await media.waitFor();
  assert.match(await media.getAttribute('title'), /Photos \+ Videos · Virtual copies · Clock resets/);
  assert.equal(await bar.locator('.chip').count(), 0);
  await button(bar, 'Camera Models: All cameras · 1 excluded').press('Enter');
  const gear = page.getByRole('dialog', { name: 'Camera Models filter' });
  await button(gear, 'Undo exclusion of ' + camera + ' (unavailable)').waitFor();
  await page.keyboard.press('Escape');
  await bar.getByText(/These camera exclusions have no effect/).waitFor();
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth), `Filter bar overflows at ${width}px`);
    assert.ok(await media.locator('.sfd-trigger-label').evaluate(
      el => el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).textOverflow === 'ellipsis'
    ), 'Overflowing Media selection has no ellipsis at ' + width);
  }

  await page.evaluate(() => { location.hash = '#/overview?sample=1&media=p,v'; });
  const originals = button(bar, 'Media: Photos + Videos');
  await originals.waitFor();
  assert.ok(await originals.locator('.sfd-trigger-label').evaluate(
    el => el.scrollWidth <= el.clientWidth + 1
  ), 'The default Photos + Videos label should fit at 320px');

  await page.evaluate(model => {
    location.hash = '#/overview?' + new URLSearchParams({ sample: '1', cam: model });
  }, camera);
  const longTrigger = button(bar, 'Camera Models: ' + camera);
  await longTrigger.waitFor();
  assert.equal(await longTrigger.locator('.sfd-trigger-label').evaluate(
    el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'
  ), true);
  await longTrigger.press('Enter');
  await page.getByRole('dialog', { name: 'Camera Models filter' }).getByText(camera).waitFor();
  await page.keyboard.press('Escape');
  await longTrigger.and(page.locator(':focus')).waitFor();

  await page.evaluate(() => { location.hash = '#/overview?sample=1&media=p,vc&invdate=1'; });
  const photosWithCopies = button(bar, 'Media: Photos only · Virtual copies · Invalid dates');
  await photosWithCopies.waitFor();
  assert.deepEqual(await labels(), ['media']);
  assert.equal(await button(bar, 'Reset all filters').getAttribute('aria-disabled'), 'false');
  await photosWithCopies.press('Enter');
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  await picker.getByRole('checkbox', { name: /^Include virtual copies/, checked: true }).uncheck();
  await button(picker, 'Apply').press('Enter');
  const withInvalidDates = button(bar, 'Media: Invalid dates');
  await withInvalidDates.and(page.locator(':focus')).waitFor();
  assert.deepEqual(await labels(), ['media']);
  assert.equal(hash(page), '#/overview?sample=1&invdate=1');
  await withInvalidDates.press('Enter');
  await picker.getByRole('checkbox', { name: /^Include invalid dates/, checked: true }).uncheck();
  await button(picker, 'Apply').press('Enter');
  await button(bar, 'Show filters').and(page.locator(':focus')).waitFor();
  assert.deepEqual(await labels(), ['years', 'camera']);
  assert.equal(hash(page), '#/overview?sample=1');
});

test('a lens class and a covered band have different labels, totals and links', async t => {
  const band = 'Wide (24–<35mm)';
  for (const [param, prefix, count] of [['lfocal', 'Class', '329'], ['lcov', 'Covers', '1,256']]) {
    const page = await start(t, '#/overview?sample=1&' + param + '=' + encodeURIComponent(band));
    await page.setViewportSize({ width: 390, height: 850 });
    await total(page, count);
    const trigger = button(page, 'Lens Specs: ' + prefix + ' ' + band);
    assert.equal(await trigger.locator('.sfd-field-label').innerText(), 'Lens Specs');
    assert.equal(await trigger.locator('.sfd-trigger-label').innerText(), prefix + ' ' + band);
    await trigger.press('Enter');
    await page.getByText('Primary Focal Class (35mm equiv.)', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await button(page, 'Reset lens specs filter').click();
    await total(page, '3,415');
    assert.doesNotMatch(hash(page), /lfocal=|lcov=/);
  }
});

test('Lens Specs edits 35mm ranges and clears an actual focal length independently', async t => {
  const range = '50–69 mm';
  const params = new URLSearchParams({ sample: '1', fl: range, fl35: range });
  const page = await start(t, '#/overview?' + params);
  const picker = page.getByRole('dialog', { name: 'Lens Specs filter' });
  const ranges = picker.getByRole('group', { name: 'Primary Focal Class (35mm equiv.)' });
  const actual = picker.getByRole('group', { name: 'Actual Focal Length' });
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  await button(bar, 'Lens Specs: 50–69 mm equiv. · Actual 50–69 mm').click();
  await countedCheckbox(ranges, range).waitFor();
  assert.equal(await countedCheckbox(ranges, range).isChecked(), true);
  await actual.getByRole('checkbox', { name: range, exact: true }).uncheck();
  await countedCheckbox(ranges, '35–49 mm').check();
  await button(picker, 'Apply').click();
  await button(bar, 'Lens Specs: 2 equiv. ranges').waitFor();
  const applied = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(applied.get('fl'), null);
  assert.equal(applied.get('fl35'), '35–49 mm,50–69 mm');
  assert.equal(await bar.locator('.chip').count(), 0);
  await button(bar, 'Lens Specs: 2 equiv. ranges').click();
  await ranges.waitFor();
  assert.equal(await actual.count(), 0);
});

for (const [name, heading, heatmap] of [
  ['focal length chart', /by Focal Length \(35mm\)$/, false],
  ['focal length heatmap', /^Focal Length \(35mm\) × Aperture Heatmap$/, true],
]) {
  test(`Gear ${name} applies its 35mm range in Lens Specs`, async t => {
    const page = await start(t, '#/gear?sample=1');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 920 });
    const plot = page.locator('section.card')
      .filter({ has: page.getByRole('heading', { name: heading }) })
      .locator('.chart-host');
    await plot.scrollIntoViewIfNeeded();
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    const host = await plot.elementHandle();
    const hit = await page.waitForFunction(({ host, core: { echarts }, heatmap }) => {
      const chart = echarts.getInstanceByDom(host);
      const option = chart?.getOption();
      const data = option?.series?.[0]?.data;
      if (!data?.length || host.style.opacity !== '1' || !chart.getZr().animation.isFinished()) return false;

      let column, row, count;
      if (heatmap) {
        const cells = data.map(item => item.value ?? item);
        [column, row, count] = cells.reduce((largest, cell) => cell[2] > largest[2] ? cell : largest);
      } else {
        count = Math.max(...data);
        column = data.indexOf(count);
        row = count / 2;
      }
      if (!(count > 0)) return false;
      const [x, y] = chart.convertToPixel({ gridIndex: 0 }, [column, row]);
      return {
        x, y, count,
        focalLength: option.xAxis[0].data[column],
        aperture: heatmap ? option.yAxis[0].data[row] : null,
      };
    }, { host, core, heatmap });
    const { x, y, count, focalLength, aperture } = await hit.jsonValue();
    await hit.dispose();
    await host.dispose();
    await core.dispose();

    await plot.click({ position: { x, y } });
    const filters = urlHash => new URLSearchParams(urlHash.split('?')[1]);
    await page.waitForURL(url => filters(url.hash).get('fl35') === focalLength);
    assert.equal(filters(hash(page)).get('ap'), aperture);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    const bar = page.getByRole('search', { name: 'Catalog filters' });
    const countLabel = count.toLocaleString('en-US');
    await bar.locator('.filter-summary-count').getByText(new RegExp(`^${countLabel} of `)).waitFor();
    await button(bar, `Lens Specs: ${focalLength} equiv.`).click();
    const lens = page.getByRole('dialog', { name: 'Lens Specs filter' });
    await lens.getByRole('checkbox', {
      name: `${focalLength} ${countLabel}`, exact: true, checked: true,
    }).waitFor();
    await button(lens, 'Cancel').click();

    if (heatmap) {
      const exposure = page.getByRole('dialog', { name: 'Exposure filter' });
      await button(bar, `Exposure: ${aperture}`).click();
      const selected = countedCheckbox(exposureGroup(exposure, 'Shot Aperture'), aperture);
      await selected.waitFor();
      assert.equal(await selected.isChecked(), true);
      await button(exposure, 'Cancel').click();

      await button(bar, 'Reset lens specs filter').click();
      await page.waitForURL(url => !filters(url.hash).has('fl35'));
      assert.equal(filters(hash(page)).get('ap'), aperture);
    }
  });
}

test('an open Edits picker keeps its count across unrelated renders', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const picker = page.getByRole('dialog', { name: 'Edits filter' });
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine.queryFilterCount.bind(duckdbEngine);
    window.editsDraftReads = 0;
    duckdbEngine.queryFilterCount = (...args) => {
      window.editsDraftReads++;
      return query(...args);
    };
  });
  await button(bar, 'Edits: All edits').click();
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
  await page.evaluate(() => {
    const key = 'lrstat.workspace.v1';
    const oldValue = localStorage.getItem(key);
    const newValue = JSON.stringify({ ...JSON.parse(oldValue), theme: 'dark' });
    localStorage.setItem(key, newValue);
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue }));
  });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.locator('html').evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const reads = () => page.evaluate(() => window.editsDraftReads);
  assert.equal(await reads(), 1, 'a theme update keeps the existing count for the open draft');

  const hdr = picker.getByRole('checkbox', { name: /^HDR Edit/ });
  const count = (await hdr.locator('..').locator('.sfd-count').innerText()).trim();
  await hdr.check();
  await picker.getByText(count + ' matching', { exact: true }).waitFor();
  assert.equal(await reads(), 2, 'a different draft runs a fresh count');
});

test('Edit style keeps legacy single selections editable and intersects styles', async t => {
  const url = '#/overview?sample=1&feat=hdr_edit';
  const page = await start(t, url);
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const picker = page.getByRole('dialog', { name: 'Edits filter' });
  const style = picker.getByRole('group', { name: 'Edit style' });
  const hdr = style.getByRole('checkbox', { name: /^HDR Edit/ });
  const bw = style.getByRole('checkbox', { name: /^B&W/ });
  const trigger = button(bar, 'Edits: HDR Edit');
  await trigger.click();
  assert.equal(await picker.getByRole('checkbox', { name: /^HDR Edit/ }).count(), 1);
  assert.equal(await hdr.isChecked(), true);
  await button(picker, 'Apply').click();
  assert.equal(hash(page), url);

  await trigger.click();
  await countedCheckbox(style, 'B&W').waitFor();
  const count = (await bw.locator('..').locator('.sfd-count').innerText()).trim();
  await bw.check();
  await picker.getByText(count + ' matching', { exact: true }).waitFor();
  await button(picker, 'Apply').click();
  const applied = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(applied.get('feat'), 'hdr_edit');
  assert.equal(applied.get('bw'), '1');
  await total(page, count);
  assert.equal(await bar.locator('.chip').count(), 0);

  await button(bar, 'Edits: HDR Edit · B&W').click();
  await hdr.uncheck();
  await button(picker, 'Apply').click();
  await button(bar, 'Edits: B&W').waitFor();
  assert.equal(hash(page), '#/overview?sample=1&bw=1');
});

for (const width of [320, 1440]) {
  test(`Edit Types groups preserve shared selections and search at ${width}px`, async t => {
    const page = await start(t, '#/overview?sample=1', { hasTouch: width === 320 });
    await page.setViewportSize({ width, height: 840 });
    await total(page, '3,415');
    if (width === 320) await button(page, 'Show filters').tap();
    await button(page, 'Edits: All edits').click();
    const picker = page.getByRole('dialog', { name: 'Edits filter' });
    const types = picker.getByRole('group', { name: 'Edit Types', exact: true });
    const basic = types.getByRole('group', { name: 'Basic (Global)', exact: true });
    const local = types.getByRole('group', { name: 'Local Adjustments', exact: true });
    const basicDisclosure = button(basic, 'Basic (Global)');
    const localDisclosure = button(local, 'Local Adjustments');
    const globalExposure = basic.getByRole('checkbox', { name: /^Global Exposure(?: |$)/ });
    const localExposure = local.getByRole('checkbox', { name: /^Local Exposure(?: |$)/ });
    const search = picker.getByRole('textbox', { name: 'Search edits options' });
    assert.equal(await basicDisclosure.getAttribute('aria-expanded'), 'true');
    assert.equal(await localDisclosure.getAttribute('aria-expanded'), 'false');
    assert.equal(await localExposure.count(), 0);
    await globalExposure.check();
    await basicDisclosure.click();
    assert.equal(await basicDisclosure.locator('.sfd-count').innerText(), 'Exposure');

    await search.fill('exposure');
    await localExposure.waitFor();
    assert.equal(await local.getByText('Exposure', { exact: true }).isVisible(), true);
    assert.equal(await globalExposure.isChecked(), true);
    await button(types, 'Select shown').click();
    assert.equal(await localExposure.isChecked(), true);
    await search.fill('Local Exposure');
    assert.equal(await globalExposure.count(), 0);
    await button(types, 'Deselect shown').click();
    assert.equal(await localExposure.isChecked(), false);
    await localExposure.check();
    await button(picker, 'Clear search').click();
    for (const disclosure of [basicDisclosure, localDisclosure]) {
      assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
      assert.equal(await disclosure.locator('.sfd-count').innerText(), 'Exposure');
      assert.equal(await disclosure.locator('..').evaluate(el => el.classList.contains('is-active')), true);
    }
    assert.ok(await picker.locator('.sfd-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await button(picker, 'Apply').click();
    const applied = new URLSearchParams(hash(page).split('?')[1]);
    assert.equal(applied.get('feat'), 'global_exposure,local_exposure');

    await button(page, 'Edits: 2 edit types').click();
    await button(types, 'All edit types').click();
    await button(picker, 'Apply').click();
    await button(page, 'Edits: All edits').waitFor();
    assert.equal(hash(page), '#/overview?sample=1');
  });

  test(`Masks and AI Masks keep saved edit types independently editable at ${width}px`, async t => {
    const hasTouch = width === 320;
    const url = '#/overview?sample=1&feat=mask_brush,mask_sky';
    const page = await start(t, url, { hasTouch });
    await page.setViewportSize({ width, height: 840 });
    if (hasTouch) await button(page, 'Show filters').tap();
    const trigger = button(page, 'Edits: 2 edit types');
    if (hasTouch) await trigger.tap();
    else await trigger.click();

    const picker = page.getByRole('dialog', { name: 'Edits filter' });
    const masks = picker.getByRole('group', { name: 'Masks', exact: true });
    const aiMasks = picker.getByRole('group', { name: 'AI Masks', exact: true });
    const maskDisclosure = button(masks, 'Masks');
    const aiDisclosure = button(aiMasks, 'AI Masks');
    const brush = countedCheckbox(masks, 'Brush Mask');
    const sky = countedCheckbox(aiMasks, 'Sky Mask');
    assert.equal(await maskDisclosure.locator('.sfd-count').innerText(), 'Brush Mask');
    assert.equal(await aiDisclosure.locator('.sfd-count').innerText(), 'Sky Mask');
    await maskDisclosure.click();
    await aiDisclosure.click();
    await brush.waitFor();
    await sky.waitFor();
    assert.equal(await brush.isChecked(), true);
    assert.equal(await sky.isChecked(), true);
    assert.deepEqual(await masks.locator('.sfd-option-label').allTextContents(), [
      'Masks', 'Brush Mask', 'Linear Gradient Mask', 'Radial Gradient Mask', 'Color Range Mask',
      'Luminance Range Mask', 'Unknown Mask Type',
    ]);
    assert.deepEqual(await aiMasks.locator('.sfd-option-label').allTextContents(), [
      'AI Masks', 'Subject Mask', 'Sky Mask', 'Background Mask', 'Landscape Mask', 'People Mask', 'Objects Mask',
    ]);
    const brushCount = await brush.locator('..').locator('.sfd-count').innerText();
    const matching = picker.locator('.sfd-footer-meta');
    await matching.filter({ hasText: /\d matching/ }).waitFor();
    const eitherMaskCount = (await matching.innerText()).split(' ')[0];
    assert.ok(Number(eitherMaskCount.replaceAll(',', '')) > Number(brushCount.replaceAll(',', '')));
    await button(picker, 'Apply').click();
    assert.equal(hash(page), url);
    await total(page, eitherMaskCount);

    await trigger.click();
    const search = picker.getByRole('textbox', { name: 'Search edits options' });
    await search.fill('Sky Mask');
    assert.equal(await brush.count(), 0);
    await sky.uncheck();
    await picker.getByText(`${brushCount} matching`, { exact: true }).waitFor();
    await button(picker, 'Apply').click();
    await page.waitForURL('**/#/overview?sample=1&feat=mask_brush');
    await total(page, brushCount);
  });
}

test('phone Edits bulk disclosures collapse and expand nested groups without changing the draft', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 840 });
  await total(page, '3,415');
  await button(page, 'Show filters').tap();
  const trigger = button(page, 'Edits: All edits');
  await trigger.tap();
  const picker = page.getByRole('dialog', { name: 'Edits filter' });
  const types = picker.getByRole('group', { name: 'Edit Types', exact: true });
  const local = types.getByRole('group', { name: 'Local Adjustments', exact: true });
  const localDisclosure = button(local, 'Local Adjustments');
  const basic = types.getByRole('group', { name: 'Basic (Global)', exact: true });
  const exposure = basic.getByRole('checkbox', { name: /^Global Exposure(?: |$)/ });
  const body = picker.locator('.sfd-body');
  const atOptions = () => body.evaluate(body => {
    const actions = body.querySelector('.sfd-group-actions');
    return actions && body.scrollTop === actions.offsetHeight;
  });
  assert.equal(await atOptions(), true);
  assert.equal(await localDisclosure.getAttribute('aria-expanded'), 'false');
  await exposure.check();
  const count = picker.locator('.sfd-footer-meta');
  await count.filter({ hasText: /\d matching/ }).waitFor();
  const matching = await count.innerText();

  // Drag down to reveal the row above the first group using a touch gesture.
  const { x, y, width } = await body.boundingBox();
  const client = await page.context().newCDPSession(page);
  await client.send('Input.synthesizeScrollGesture', {
    x: Math.round(x + width / 2), y: Math.round(y + 48), yDistance: 800, gestureSourceType: 'touch',
  });
  assert.equal(await body.evaluate(body => body.scrollTop), 0);
  const collapse = picker.getByRole('button', { name: /^Collapse all \d+ groups$/ });
  const expand = picker.getByRole('button', { name: /^Expand all \d+ groups$/ });
  await collapse.tap();
  const typesDisclosure = button(types, 'Edit Types');
  assert.equal(await typesDisclosure.getAttribute('aria-expanded'), 'false');
  assert.equal(await typesDisclosure.locator('.sfd-count').innerText(), 'Exposure');
  assert.equal(await count.innerText(), matching);
  assert.ok(await body.evaluate(el => el.scrollHeight === el.clientHeight));
  const collapsedBounds = await body.boundingBox();
  const lastHeading = await typesDisclosure.boundingBox();
  assert.ok(lastHeading.y + lastHeading.height <= collapsedBounds.y + collapsedBounds.height);
  await expand.tap();
  const disclosures = picker.locator('.sfd-section-disclosure');
  assert.equal(await disclosures.count(), Number((await expand.innerText()).match(/\d+/)[0]));
  assert.equal(await disclosures.and(page.locator('[aria-expanded="false"]')).count(), 0);
  assert.equal(await localDisclosure.getAttribute('aria-expanded'), 'true');
  assert.equal(await exposure.isChecked(), true);

  await collapse.tap();
  await picker.getByRole('textbox', { name: 'Search edits options' }).fill('exposure');
  await exposure.waitFor();
  assert.equal(await expand.count(), 0);
  assert.equal(await exposure.isChecked(), true);
  await button(picker, 'Clear search').tap();
  assert.equal(await atOptions(), true);
  assert.equal(await typesDisclosure.getAttribute('aria-expanded'), 'false');
  await button(picker, 'Cancel').tap();
  await trigger.tap();
  assert.equal(await atOptions(), true);
  assert.equal(await typesDisclosure.getAttribute('aria-expanded'), 'true');
  assert.equal(await exposure.isChecked(), false);
  assert.equal(await localDisclosure.getAttribute('aria-expanded'), 'false');
});

test('Explorer keeps the view switch in place as scale and rate controls come and go', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar&e.x=camera&e.by=lens&e.xtop=3' +
    '&e.view=1&e.n=4&e.label1=Cameras&e.label2=Picks&e.label3=ISO&e.label4=Years' +
    '&e.alt.type=bar&e.alt.x=lens&e.alt.m=pick_rate&e.alt2.type=area&e.alt2.x=iso_bucket&e.alt2.by=none');
  const preview = page.locator('.explorer-preview');
  const group = name => preview.getByRole('group', { name, exact: true });
  const views = group('Chart view');
  const scale = group('Stack scale');
  const rate = group('Culling rate');
  await button(scale, '100%').click();
  await page.evaluate(() => document.fonts.ready);

  for (const width of [1440, 1200, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator('.main-nav').evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await preview.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 120));
    const start = await views.boundingBox();
    for (const [label, control] of [['Picks', rate], ['ISO', null], ['Cameras', scale]]) {
      await button(views, label).click();
      await views.getByRole('button', { name: label, pressed: true }).waitFor();
      const box = await views.boundingBox();
      assert.ok(Math.abs(box.x - start.x) <= 1 && Math.abs(box.y - start.y) <= 1 &&
        Math.abs(box.width - start.width) <= 1,
        `${label} at ${width}px moved the views from ${JSON.stringify(start)} to ${JSON.stringify(box)}`);
      if (control) {
        const mode = await control.boundingBox();
        if (width >= 768) assert.ok(mode.x + mode.width <= box.x);
        else assert.ok(mode.y >= box.y + box.height);
        assert.ok(await control.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      } else {
        assert.equal(await scale.count() + await rate.count(), 0);
      }
    }
    await scale.getByRole('button', { name: '100%', pressed: true }).waitFor();
  }
});

test('a custom dashboard reuses counts across scales and series order until a query limit changes', async t => {
  const page = await start(t, '#/explorer?sample=1&e.view=1&e.n=3&e.alt.type=stacked_bar' +
    '&e.alt.series=dim_desc&e.alt2.xtop=1');
  const title = 'Counts by camera';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const views = card.getByRole('group', { name: 'Chart view' });
  const shares = card.getByText(/^% within year · \d+ years, stacked with /);
  await shares.waitFor();
  const queryCount = await trackExplorerQueries(page);
  await button(views, 'View 2').click();
  await card.getByText(/^Photo Count · \d+ years, stacked with /).waitFor();
  await button(views, 'View 1').click();
  await shares.waitFor();
  assert.equal(await queryCount(), 0);
  await button(views, 'View 3').click();
  await card.getByText(/^% within year · 1 year, stacked with /).waitFor();
  assert.equal(await queryCount(), 1);
});

test('custom chart views keep independent edits, labels and the active view on a saved card', async t => {
  const page = await start(t, '#/explorer?sample=1&y=2025-2026');
  const group = (scope, name) => scope.getByRole('group', { name, exact: true });
  const pressed = (scope, name) => scope.getByRole('button', { name, pressed: true, exact: true }).waitFor();
  const editor = page.getByRole('tablist', { name: 'Edit view', exact: true });
  const tab = (name, selected) => editor.getByRole('tab', { name, selected, exact: true });
  const chartView = group(page, 'Chart view');
  const scale = group(page, 'Stack scale');
  const rate = group(page, 'Culling rate');
  const viewName = page.getByRole('textbox', { name: 'View name', exact: true });
  const saveTitle = page.locator('#exp-save-title');
  const saveWidth = button(page, 'Saved card width');
  const saveHeight = button(page, 'Saved card height');
  const first = 'Camera mix';
  const second = 'Lens ratings';
  const title = 'Camera and lens views';
  const checkDefaultName = async name => {
    assert.equal(await viewName.getAttribute('placeholder'), name);
    assert.equal(await viewName.inputValue(), '');
  };
  const checkSaveSettings = async () => {
    assert.equal(await saveTitle.inputValue(), title);
    assert.equal(await saveWidth.innerText(), '2/3 Width');
    assert.equal(await saveHeight.innerText(), 'Full Height');
  };

  await pressed(scale, '100%');
  await tab('View 1', true).waitFor();
  await checkDefaultName('View 1');
  await viewName.and(page.locator(':disabled')).waitFor();
  await button(page, 'Add view').press('Enter');
  await viewName.and(page.locator(':focus')).waitFor();
  await tab('View 2', true).waitFor();
  await pressed(chartView, 'View 2');
  await pressed(scale, '100%');

  await checkDefaultName('View 2');
  assert.equal(await viewName.evaluate(el => getComputedStyle(el, '::placeholder').opacity), '0');
  const defaultNameHash = hash(page);
  await viewName.press('Enter');
  assert.equal(hash(page), defaultNameHash);
  assert.equal(await page.getByText(/previous label was kept/).count(), 0);
  await viewName.fill('Discarded name');
  await viewName.press('Escape');
  await checkDefaultName('View 2');
  assert.equal(hash(page), defaultNameHash);
  await viewName.fill(second);
  assert.equal(await viewName.evaluate(el =>
    getComputedStyle(el).color === getComputedStyle(el.closest('.card').querySelector('h3')).color), true);
  await viewName.press('Enter');
  await tab('View 1').click();
  await checkDefaultName('View 1');
  await viewName.fill(first);
  await viewName.press('Tab');
  await button(page, 'Chart Type').and(page.locator(':focus')).waitFor();
  await pressed(chartView, first);
  const settings = page.getByRole('region', { name: 'Chart Settings' });
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await settings.getByRole('tabpanel', { name: first, exact: true }).waitFor();
  await tab(second).click();
  await pressed(chartView, second);
  await settings.getByRole('tabpanel', { name: second, exact: true }).waitFor();
  await save.getByText('Both views share this title and size.').waitFor();
  const choose = async (control, option) => {
    await button(settings, control).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  await choose('Chart Type', 'Bar (Horizontal)');
  await choose('Breakdown', 'None (Single Series)');
  await choose('Primary Dimension', 'Lens');
  await choose('Metric', 'Pick Rate (%)');
  await choose('Sort Order', 'Metric Descending');
  await button(settings.getByRole('group', { name: 'Category limit mode' }), 'Top N').click();
  await pressed(rate, 'Picks');
  await button(rate, '3★+').click();
  await pressed(rate, '3★+');
  const threshold = settings.getByRole('combobox', { name: 'Threshold', exact: true });
  assert.equal(await threshold.inputValue(), '50');
  await page.locator('.explorer-preview .card-subtitle')
    .filter({ hasText: /At least 50 observations per group/ }).waitFor();
  await threshold.selectOption({ label: 'None' });
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('e.min') === '1');

  await saveTitle.fill(title);
  const preview = page.locator('.explorer-preview .chart-host');
  const height = await preview.evaluate(el => el.clientHeight);
  await saveWidth.click();
  await page.getByRole('option', { name: '2/3 Width', exact: true }).click();
  await saveHeight.click();
  await page.getByRole('option', { name: 'Full Height', exact: true }).click();
  assert.equal(await preview.evaluate(el => el.clientHeight), height, 'the board size must not move Save');
  await tab(first).click();
  await pressed(chartView, first);
  await pressed(scale, '100%');
  await checkSaveSettings();
  await button(chartView, second).click();
  await tab(second, true).waitFor();
  await pressed(rate, '3★+');
  await checkSaveSettings();

  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({
    has: page.getByRole('heading', { name: title, exact: true }),
  });
  const savedViews = group(card, 'Chart view');
  await pressed(savedViews, second);
  await card.getByText('Rated 3★ or Higher (%) · 10 lenses · Top 10', { exact: true }).waitFor();
  await button(savedViews, first).click();
  await pressed(savedViews, first);
  await card.getByText(/^% within year · 2 years, stacked with /).waitFor();
  await page.reload();
  await pressed(savedViews, first);
  await card.getByText(/^% within year · 2 years, stacked with /).waitFor();

  await button(card, `Open ${title} in Chart Explorer`).click();
  await tab(first, true).waitFor();
  await pressed(scale, '100%');
  await button(chartView, second).click();
  await pressed(rate, '3★+');
  await page.reload();
  await tab(second, true).waitFor();
  await pressed(rate, '3★+');
  assert.equal(await threshold.inputValue(), '1');

  await tab(first).click();
  await button(page, 'Remove view').press('Enter');
  await tab(second, true).waitFor();
  assert.equal(await editor.getByRole('tab').count(), 1);
  assert.equal(await viewName.inputValue(), second);
  await viewName.and(page.locator(':disabled')).waitFor();
  await chartView.waitFor({ state: 'hidden' });
  await pressed(rate, '3★+');
  assert.equal(new URLSearchParams(hash(page).split('?')[1]).get('y'), '2025-2026');

  await page.reload();
  await tab(second, true).waitFor();
  await viewName.and(page.locator(':disabled')).waitFor();
  assert.equal(await viewName.inputValue(), second);
  await button(page, 'Add view').press('Enter');
  await viewName.and(page.locator(':focus')).waitFor();
  await tab(second).click();
  await tab(second, true).waitFor();
  await viewName.and(page.locator(':enabled')).waitFor();
  assert.equal(await viewName.inputValue(), second);
});

test('custom chart views keep keyboard focus, history and two limits across a table switch', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar&e.x=camera&e.by=lens&e.top=4&e.xtop=3' +
    '&e.view=1&e.label1=Kit&e.label2=Places&e.alt.type=table&e.alt.x=city&e.alt.by=none');
  await page.setViewportSize({ width: 320, height: 740 });
  const views = page.getByRole('group', { name: 'Chart view', exact: true });
  // The old button can still have focus while a queued save is pending.
  const focus = name => views.getByRole('button', { name, exact: true, pressed: true })
    .and(page.locator(':focus')).waitFor();
  const checkLimits = async () => {
    assert.equal(await page.locator('#exp-x-topn').inputValue(), '3');
    assert.equal(await page.locator('#exp-topn').inputValue(), '4');
  };
  await checkLimits();
  await button(page, 'Show underlying data table').click();
  await page.locator('.explorer-layout table tbody tr').first().waitFor();
  assert.equal(await views.count(), 1);
  await button(page, 'Hide underlying data table').click();
  const viewName = page.getByRole('textbox', { name: 'View name', exact: true });
  await viewName.fill('places');
  await viewName.press('Enter');
  await page.getByText(/previous label was kept/).waitFor();
  assert.equal(await viewName.inputValue(), 'Kit');
  await button(views, 'Places').press('Enter');
  await focus('Places');
  await page.locator('.explorer-layout table tbody tr').first().waitFor();
  await page.goBack();
  await checkLimits();
  await page.goForward();
  await views.getByRole('button', { name: 'Places', pressed: true }).waitFor();
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  const preview = page.getByRole('textbox', { name: /View link/ });
  assert.doesNotMatch(await preview.inputValue(), /Kit|Places/);
  assert.match(await preview.inputValue(), /e.alt.xtop=3/);
  await page.getByRole('checkbox', { name: /custom view names/ }).check();
  assert.match(await preview.inputValue(), /e.label1=Kit&e.label2=Places/);
  await page.keyboard.press('Escape');
  await saveFirstChart(page, 'Kit / Places');
  await openDashboard(page, 'My charts');
  await page.getByRole('heading', { name: 'Kit / Places' }).waitFor();
  await button(page, 'View Kit / Places full screen').click();
  await button(page, 'Exit full screen for Kit / Places').and(page.locator(':focus')).waitFor();
  // A different tab may hold the lock beyond the next animation frame.
  // Keep the table mounted until the original keypress has been painted.
  await holdWorkspaceLock(page, async () => {
    await button(views, 'Kit').press('Enter');
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await views.getByRole('button', { name: 'Kit', pressed: false }).and(page.locator(':focus')).waitFor();
    await views.getByRole('button', { name: 'Places', pressed: true }).waitFor();
  });
  await focus('Kit');
  await page.locator('.is-fullscreen .chart-host canvas').first().waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.is-fullscreen').waitFor({ state: 'hidden' });
  await button(page, 'View Kit / Places full screen').and(page.locator(':focus')).waitFor();
  assert.equal(await views.evaluate(el => {
    const header = el.closest('.card-header');
    return header.scrollWidth <= header.clientWidth && el.scrollWidth <= el.clientWidth;
  }), true);
  await button(views, 'Places').press('Enter');
  await focus('Places');

  // A delayed switch must not steal focus back after the user moves on.
  const elsewhere = link(page, 'Chart Explorer');
  await holdWorkspaceLock(page, async () => {
    await button(views, 'Kit').press('Enter');
    await elsewhere.focus();
  });
  await views.getByRole('button', { name: 'Kit', pressed: true }).waitFor();
  await elsewhere.and(page.locator(':focus')).waitFor();
});

test('a queued Board view switch keeps focus from a scatter data table', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=scatter&e.x=lens&e.by=none' +
    '&e.m=crop_rate&e.ym=avg_frame_retained_pct&e.min=10&e.view=1&e.label1=Plot&e.label2=Kit' +
    '&e.alt.type=bar&e.alt.x=camera&e.alt.by=none');
  const title = 'Crop and kit';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const selected = name => card.getByRole('button', { name, exact: true, pressed: true });
  const focused = page.locator(':focus');
  const row = card.locator('tbody tr').first();
  await selected('Plot').waitFor();
  await button(card, 'Show underlying data table').click();
  await row.waitFor();
  await button(card, 'Hide underlying data table').and(focused).waitFor();

  const kit = button(card, 'Kit');
  await holdWorkspaceLock(page, async () => {
    await kit.press('Enter');
    await page.waitForFunction(async () => (await navigator.locks.query()).pending
      .some(lock => lock.name === 'lrstat.workspace.v1'));
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await selected('Plot').count(), 1);
    assert.equal(await kit.and(focused).count(), 1, 'the queued view button keeps keyboard focus');
    assert.ok(await row.isVisible(), 'the scatter table stays open until the new view is saved');
  });
  await selected('Kit').and(focused).waitFor();
  await row.waitFor({ state: 'hidden' });

  await button(card, 'Plot').press('Enter');
  await selected('Plot').and(focused).waitFor();
  await button(card, 'Show underlying data table').waitFor();
  await card.locator('.chart-host canvas').first().waitFor();
});

test('a completed keyboard switch does not refocus another view on Back', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table&e.x=city&e.view=1&e.n=3' +
    '&e.label1=Places&e.label2=Bodies&e.label3=Lenses&e.alt.type=bar&e.alt.x=camera' +
    '&e.alt2.type=bar&e.alt2.x=lens');
  const views = page.getByRole('group', { name: 'Chart view', exact: true });
  const selected = name => views.getByRole('button', { name, exact: true, pressed: true });
  await selected('Places').waitFor();
  await button(views, 'Bodies').click();
  await selected('Bodies').waitFor();
  // Both plots use the same controls. This keypress is complete before Back.
  await button(views, 'Lenses').press('Enter');
  await selected('Lenses').and(page.locator(':focus')).waitFor();
  await page.goBack();
  await selected('Bodies').waitFor();
  await page.goBack();
  await selected('Places').waitFor();
  assert.equal(await views.locator(':focus').count(), 0);
});

test('a custom chart view with an invalid alternate cannot be saved until repaired or removed', async t => {
  const page = await start(t, '#/explorer?sample=1&e.view=1&e.alt.type=heatmap&e.alt.x=hour&e.alt.y=hour');
  const save = button(page, 'Save');
  await page.getByText(/Check View 2 before saving/).waitFor();
  await save.and(page.locator(':disabled')).waitFor();
  const views = page.getByRole('group', { name: 'Chart view', exact: true });
  await button(views, 'View 2').click();
  await page.getByText(/Choose different dimensions for the two heatmap axes/).waitFor();
  await button(page, 'Remove view').click();
  await page.getByRole('tab', { name: 'View 1', selected: true, exact: true }).waitFor();
  await save.and(page.locator(':enabled')).waitFor();
});

test('switching custom chart views preserves cards added or deleted in another tab', async t => {
  const page = await start(t, '#/explorer?sample=1&e.view=1&e.alt.type=line');
  await saveFirstChart(page, 'View 1 / View 2');
  await openDashboard(page, 'My charts');
  const views = page.getByRole('group', { name: 'Chart view', exact: true });
  await views.waitFor();
  const other = await page.context().newPage();
  await other.goto(origin + '/#/explorer?sample=1');
  await other.locator('#exp-save-title').fill('Another card');
  await button(other, 'Save').click();
  await other.getByText('Saved "Another card" to My charts').waitFor();
  await openDashboard(other, 'My charts');
  await other.getByRole('heading', { name: 'Another card' }).waitFor();
  await button(views, 'View 2').click();
  await views.getByRole('button', { name: 'View 2', pressed: true }).waitFor();
  await page.getByRole('heading', { name: 'Another card' }).waitFor();
  await button(other, 'Edit layout').click();
  const remove = button(other, 'Delete View 1 / View 2');
  const waitForQueuedWrites = count => page.waitForFunction(async count =>
    (await navigator.locks.query()).pending.filter(lock => lock.name === 'lrstat.workspace.v1').length === count, count);
  await holdWorkspaceLock(page, async () => {
    await remove.click();
    await waitForQueuedWrites(1);
    await button(views, 'View 1').click();
    await waitForQueuedWrites(2);
  });
  await remove.waitFor({ state: 'hidden' });
  await views.waitFor({ state: 'hidden' });
  await page.reload();
  await page.getByRole('heading', { name: 'Another card' }).waitFor();
  assert.equal(await views.count(), 0);
});

test('Explorer sidebar groups category and series controls and fits at phone, tablet and desktop widths', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar&e.x=camera&e.by=lens&e.top=4&e.xtop=3');
  const sidebar = page.getByRole('complementary', { name: 'Chart configuration' });
  const region = name => sidebar.getByRole('region', { name, exact: true });
  const presets = region('Quick Presets');
  const settings = region('Chart Settings');
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  const primary = settings.locator('.explorer-primary');
  const breakdown = settings.locator('.explorer-breakdown');
  const metric = settings.locator('.explorer-metric');

  const toggle = button(presets, 'Quick Presets');
  const list = presets.locator('.preset-list');
  await list.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await toggle.press('Enter');
  await list.waitFor({ state: 'hidden' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await toggle.press('Enter');
  await list.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');

  await primary.locator('#exp-x-dim').waitFor();
  await primary.locator('#exp-sort').waitFor();
  await breakdown.locator('#exp-breakdown').waitFor();
  await metric.locator('#exp-metric').waitFor();
  await save.locator('#exp-save-title').waitFor();
  assert.equal(await primary.locator('#exp-x-topn').inputValue(), '3');
  assert.equal(await breakdown.locator('#exp-topn').inputValue(), '4');

  const checkFit = async width => {
    for (const panel of [sidebar, presets, settings, save]) {
      assert.ok(await panel.evaluate(el => {
        const { left, right } = el.getBoundingClientRect();
        return el.scrollWidth <= el.clientWidth + 1 && left >= 0 && right <= document.documentElement.clientWidth + 1;
      }), `${panel} overflows at ${width}px`);
    }
  };
  for (const width of [1440, 1021, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await checkFit(width);
    // Both rectangles must come from the same frame while presets reflow.
    const [x, series] = await settings.evaluate(el => ['.explorer-primary', '.explorer-breakdown']
      .map(selector => el.querySelector(selector).getBoundingClientRect().toJSON()));
    if (width === 768) assert.ok(x.x + x.width < series.x, 'the tablet layout has two columns');
    else assert.ok(x.y + x.height <= series.y, `the primary controls precede the breakdown at ${width}px`);
  }

  const choose = async (id, name) => {
    await settings.locator('#' + id).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  await choose('exp-breakdown', 'None (Single Series)');
  assert.equal(await primary.locator('#exp-topn').inputValue(), '3');
  assert.equal(await settings.locator('#exp-x-topn').count(), 0);
  assert.equal(await breakdown.locator('#exp-topn').count(), 0);
  await checkFit(320);

  await choose('exp-chart-type', '2D Heatmap');
  await settings.locator('#exp-y-dim').waitFor();
  assert.equal(await settings.locator('#exp-breakdown, #exp-topn, #exp-x-topn').count(), 0);
  await checkFit(320);

  // A pointer user can go straight from typing a name to adding a tab.
  const viewName = settings.getByRole('textbox', { name: 'View name' });
  const add = button(settings, 'Add view');
  const tabs = settings.getByRole('tab');
  const tab = name => settings.getByRole('tab', { name, exact: true });
  const focusedTab = settings.getByRole('tab', { selected: true }).and(page.locator(':focus'));
  const names = ['Cameras', 'Lenses', 'ISO', 'By year'];
  await add.click();
  await focusedTab.waitFor();
  await tab('View 1').click();
  await viewName.fill(names[0]);
  await tab('View 2').click();
  for (const name of names.slice(1, -1)) {
    await viewName.fill(name);
    await add.click();
    await focusedTab.waitFor();
  }
  await viewName.fill(names[3]);
  await viewName.press('Enter');
  assert.deepEqual(await tabs.allTextContents(), names);
  assert.ok(await tabs.evaluateAll(items => items.every(el => el.scrollWidth <= el.clientWidth + 1)));
  await checkFit(320);
  await button(settings, 'Remove view').click();
  await button(settings, 'Add view').waitFor();
});

test('Back discards a pending view name without losing Forward on blur', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const name = page.getByRole('textbox', { name: 'View name', exact: true });
  const scale = page.getByRole('group', { name: 'Stack scale' });
  const checkDraft = async (changeTo, expected) => {
    const original = hash(page);
    await button(scale, changeTo).click();
    const changed = hash(page);
    assert.notEqual(changed, original);
    await name.fill('Uncommitted');
    await page.goBack();
    await page.waitForFunction(value => document.getElementById('exp-view-name')?.value === value, expected);
    await name.press('Tab');
    assert.equal(hash(page), original);
    await page.goForward();
    assert.equal(hash(page), changed);
  };

  await button(page, 'Add view').press('Enter');
  await name.and(page.locator(':focus')).waitFor();
  await checkDraft('Count', '');
  assert.equal(await name.getAttribute('placeholder'), 'View 2');
  await name.fill('My kit');
  await name.press('Enter');
  await page.getByRole('tab', { name: 'My kit', selected: true }).waitFor();
  await checkDraft('100%', 'My kit');
  await page.reload();
  await page.getByRole('tab', { name: 'My kit', selected: true }).waitFor();
  assert.equal(await name.inputValue(), 'My kit');
});

test('the final generated tab name stays a placeholder when saving a single chart', async t => {
  const page = await start(t, '#/explorer?sample=1&e.view=1');
  await button(page, 'Remove view').click();
  await page.getByRole('tab', { name: 'View 2', selected: true }).waitFor();
  await page.locator('#exp-view-name:disabled').waitFor();
  const title = await page.locator('.explorer-preview .card-title').first().textContent();
  assert.equal(await page.locator('#exp-save-title').getAttribute('placeholder'), title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  await page.getByRole('heading', { name: title, exact: true }).first().waitFor();
});

test('four custom views keep their limits, fit a half-width card, and save after removing a middle view', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar&e.x=camera&e.by=lens&e.top=4&e.xtop=3');
  await page.setViewportSize({ width: 1101, height: 900 });
  const editor = page.getByRole('tablist', { name: 'Edit view', exact: true });
  const tab = (name, selected) => editor.getByRole('tab', { name, selected, exact: true });
  const add = button(page, 'Add view');
  const viewName = page.getByRole('textbox', { name: 'View name', exact: true });
  const primaryLimit = page.locator('#exp-x-topn');
  const seriesLimit = page.locator('#exp-topn');
  const names = ['Bodies by lens option', 'Lens use by camera', 'Camera and lens counts', 'Most used camera kits'];
  const checkLimits = async index => {
    assert.equal(await primaryLimit.inputValue(), String(3 + index));
    assert.equal(await seriesLimit.inputValue(), String(4 + index));
  };

  await add.press('Enter');
  await viewName.and(page.locator(':focus')).waitFor();
  await tab('View 1').click();
  for (const [index, name] of names.entries()) {
    if (index === 1) await tab('View 2').click();
    else if (index > 1) {
      await add.press('Enter');
      await viewName.and(page.locator(':focus')).waitFor();
    }
    if (index > 0) {
      await primaryLimit.press('ArrowRight');
      await seriesLimit.press('ArrowRight');
    }
    await checkLimits(index);
    await viewName.fill(name);
    await viewName.press('Enter');
    await tab(name, true).waitFor();
  }
  assert.deepEqual(await editor.getByRole('tab').allTextContents(), names);
  await add.and(page.locator(':disabled')).waitFor();

  await tab(names[3]).press('ArrowLeft');
  await tab(names[2], true).and(page.locator(':focus')).waitFor();
  await checkLimits(2);
  await tab(names[2]).press('ArrowRight');
  await tab(names[3], true).and(page.locator(':focus')).waitFor();
  await checkLimits(3);

  const openSavedCard = async title => {
    await openDashboard(page, 'My charts');
    return page.locator('section.card').filter({
      has: page.getByRole('heading', { name: title, exact: true }),
    });
  };
  const title = 'Four kit views';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  const card = await openSavedCard(title);
  await button(page, 'Edit layout').click();
  await page.getByRole('group', { name: `Layout for ${title}` }).getByText('W: ½', { exact: true }).waitFor();
  await button(page, 'Done editing').click();
  const savedViews = scope => scope.getByRole('group', { name: 'Chart view', exact: true });
  const pressed = (scope, name) => scope.getByRole('button', { name, pressed: true, exact: true }).waitFor();
  const fourViews = savedViews(card);
  await pressed(fourViews, names[3]);
  assert.deepEqual(await fourViews.getByRole('button').allTextContents(), names);
  for (const width of [1101, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await fourViews.evaluate(el => {
      const header = el.closest('.card-header');
      return el.scrollWidth <= el.clientWidth + 1 && header.scrollWidth <= header.clientWidth + 1;
    }), `the four-view toolbar overflows at ${width}px`);
  }
  await button(fourViews, names[1]).click();
  await pressed(fourViews, names[1]);
  await page.reload();
  await pressed(fourViews, names[1]);

  await button(card, `Open ${title} in Chart Explorer`).click();
  await tab(names[1], true).waitFor();
  await checkLimits(1);
  await button(page, 'Remove view').click();
  await tab(names[0], true).waitFor();
  await checkLimits(0);
  const survivors = [0, 2, 3];
  const remaining = survivors.map(index => names[index]);
  assert.deepEqual(await editor.getByRole('tab').allTextContents(), remaining);
  await add.and(page.locator(':enabled')).waitFor();

  const revised = 'Three kit views';
  await page.locator('#exp-save-title').fill(revised);
  await button(page, 'Save as new').click();
  await page.getByText(`Saved "${revised}" to My charts`, { exact: true }).waitFor();
  const revisedCard = await openSavedCard(revised);
  const threeViews = savedViews(revisedCard);
  await pressed(threeViews, names[0]);
  await page.reload();
  await pressed(threeViews, names[0]);
  assert.deepEqual(await threeViews.getByRole('button').allTextContents(), remaining);
  await button(revisedCard, `Open ${revised} in Chart Explorer`).click();
  for (const index of survivors) {
    await tab(names[index]).click();
    await tab(names[index], true).waitFor();
    await checkLimits(index);
  }
});

test('Develop crop opens Plot first, shares rows with Table and restores the selected view', async t => {
  const page = await start(t, '#/develop?sample=1');
  const title = 'Crop Aggressiveness by Lens';
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const plot = (pressed = true) => card.getByRole('button', { name: 'Plot', exact: true, pressed });
  const table = (pressed = true) => card.getByRole('button', { name: 'Table', exact: true, pressed });
  await plot().waitFor();
  assert.deepEqual(await card.locator('.chart-view-switch button').allTextContents(), ['Plot', 'Table']);
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params().get('v.crop'), null);
  await table(false).click();
  await table().waitFor();
  assert.equal(params().get('v.crop'), 'table');
  await card.locator('tbody tr').nth(14).waitFor();
  for (const [full, short, sortName = full] of [
    ['Total Photos', 'Total'], ['Cropped Photos', 'Cropped'],
    ['Average Frame Retained (%)', 'Avg Frame Retained (%)', 'Avg Frame Retained (%)'],
  ]) {
    const header = card.getByRole('columnheader', { name: full, exact: true });
    const sort = button(header, `Sort by ${sortName}`);
    assert.equal(await sort.innerText(), short);
    assert.equal(await sort.getAttribute('title'), `Sort ${full} ascending`);
  }
  const expected = await card.getByRole('table').evaluate(el => {
    const headers = [...el.tHead.rows[0].cells].map(cell => cell.getAttribute('aria-label'));
    const xIndex = headers.indexOf('Crop Rate (%)');
    const yIndex = headers.indexOf('Average Frame Retained (%)');
    const countIndex = headers.indexOf('Total Photos');
    return [...el.tBodies[0].rows].map(row => ({
      name: row.cells[0].textContent.trim(),
      value: [Number.parseFloat(row.cells[xIndex].textContent), Number.parseFloat(row.cells[yIndex].textContent)],
      count: Number(row.cells[countIndex].textContent.replaceAll(',', '')),
    }));
  });
  const queries = await trackExplorerQueries(page);
  await plot(false).press('Enter');
  await plot().and(page.locator(':focus')).waitFor();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const host = card.locator('.chart-host');
  const result = await page.waitForFunction(({ el, core: { echarts } }) => {
    const option = echarts.getInstanceByDom(el)?.getOption();
    return option?.series[0]?.data.length && {
      x: option.xAxis[0].name, y: option.yAxis[0].name,
      data: option.series[0].data.map(({ name, value, symbolSize }) => ({ name, value, symbolSize })),
    };
  }, { el: await host.elementHandle(), core });
  const option = await result.jsonValue();
  assert.match(option.x, /Crop Rate/i);
  assert.match(option.y, /Frame Retained/i);
  assert.deepEqual(option.data.map(({ name, value }) => ({ name, value })), expected.map(({ name, value }) => ({ name, value })));
  const largest = Math.max(...expected.map(row => row.count));
  const maxSize = Math.max(...option.data.map(point => point.symbolSize));
  for (const [index, point] of option.data.entries()) {
    const expectedSize = Math.max(13, maxSize * Math.sqrt(expected[index].count / largest));
    assert.ok(Math.abs(point.symbolSize - expectedSize) < 0.001);
  }
  assert.ok(new Set(option.data.map(point => point.symbolSize)).size > 2);
  assert.equal(await queries(), 0);
  assert.equal(params().get('v.crop'), null);

  await page.goBack();
  await table().waitFor();
  await page.goForward();
  await plot().waitFor();
  await page.reload();
  await plot().waitFor();
  await page.setViewportSize({ width: 320, height: 750 });
  assert.ok(await card.locator('.card-header').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  const resizedCore = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const chartInsets = await page.waitForFunction(({ el, core: { echarts } }) => {
    const chart = echarts.getInstanceByDom(el);
    if (!chart || chart.getWidth() !== el.clientWidth) return false;
    const data = chart.getModel().getSeriesByIndex(0).getData();
    if (data.count() !== 15) return false;
    function fits(element) {
      const bounds = element.getBoundingRect().clone();
      const transform = element.getComputedTransform();
      if (transform) bounds.applyTransform(transform);
      return bounds.x >= 0 && bounds.y >= 0
        && bounds.x + bounds.width <= chart.getWidth() && bounds.y + bounds.height <= chart.getHeight();
    }
    return {
      width: chart.getWidth(), height: chart.getHeight(),
      bubbles: Array.from({ length: data.count() }, (_, i) => fits(data.getItemGraphicEl(i).getSymbolPath())),
      labels: Array.from({ length: data.count() }, (_, i) => data.getItemGraphicEl(i).getSymbolPath().getTextContent())
        .filter(label => label && !label.ignore)
        .map(label => ({ name: label.style.text, fits: fits(label) })),
    };
  }, { el: await host.elementHandle(), core: resizedCore });
  const insets = await chartInsets.jsonValue();
  assert.ok(insets.width < 320 && insets.bubbles.every(Boolean));
  assert.deepEqual(insets.labels.map(label => label.name).sort(), ['↑ Nikkor Z 14-30mm f/4 S', '↓ FE 35mm F1.4 ZA']);
  assert.ok(insets.labels.every(label => label.fits), 'extreme labels fit in the mobile canvas');
  const [download] = await Promise.all([
    page.waitForEvent('download'), button(card, `Save ${title} screenshot as PNG`).click(),
  ]);
  const png = await readFile(await download.path());
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 2 * insets.width);
  assert.equal(png.readUInt32BE(20), 2 * insets.height);
  await button(card, `View ${title} full screen`).click();
  await card.and(page.locator('.is-fullscreen')).locator('.chart-host canvas').first().waitFor();
  await page.keyboard.press('Escape');
  await button(card, `View ${title} full screen`).waitFor();
});

test('Develop bounds a plot of cropped photos and keeps edge bubbles clickable', async t => {
  const page = await start(t, '#/develop?sample=1&develop=cropped,ai_masks&v.crop=plot');
  await page.setViewportSize({ width: 320, height: 800 });
  const title = 'Crop Aggressiveness by Lens';
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const host = card.locator('.chart-host');
  const ready = button(card, `Save ${title} screenshot as PNG`).and(page.locator(':enabled'));
  const charts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);

  async function readEdge(single = false) {
    await ready.waitFor();
    await host.scrollIntoViewIfNeeded();
    const result = await page.waitForFunction(({ el, charts, single }) => {
      const chart = charts.getInstanceByDom(el);
      const plotted = chart?.getOption()?.series?.[0]?.data;
      if (!plotted?.length || (single ? plotted.length !== 1 : plotted.length < 2)) return false;
      const axis = chart.getModel().getComponent('xAxis').axis;
      const [point] = plotted.filter(point => point.name).sort((a, b) => a.value[1] - b.value[1]);
      const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, point.value);
      const bounds = el.getBoundingClientRect();
      return {
        extent: axis.scale.getExtent(),
        ticks: axis.scale.getTicks().map(tick => tick.value),
        showsMaximum: chart.getZr().storage.getDisplayList().some(item => item.style?.text === '100%'),
        rates: plotted.map(point => point.value[0]),
        fits: x + point.symbolSize / 2 < chart.getWidth(),
        name: point.name, x: x + bounds.left, y: y + bounds.top,
      };
    }, { el: await host.elementHandle(), charts, single });
    const edge = await result.jsonValue();
    assert.deepEqual(edge.extent, [90, 100]);
    assert.ok(edge.ticks.every(tick => tick >= 90 && tick <= 100));
    assert.ok(edge.showsMaximum, '100% is drawn at the right axis edge');
    assert.ok(edge.rates.every(rate => rate === 100));
    assert.ok(edge.fits, 'A complete bubble fits at the 100% edge');
    return edge;
  }

  const point = await readEdge();
  await page.mouse.click(point.x, point.y);
  const params = url => new URLSearchParams(url.hash.split('?')[1]);
  await page.waitForURL(url => params(url).get('lens') === point.name);
  const selected = await readEdge(true);
  assert.equal(selected.name, point.name);
  await page.mouse.click(selected.x, selected.y);
  await page.waitForURL(url => !params(url).has('lens'));
  await readEdge();
});

test('Develop opens the selected crop scatter with both views and saves it to a custom dashboard', async t => {
  const page = await start(t, '#/develop?sample=1&v.crop=plot');
  const cropTitle = 'Crop Aggressiveness by Lens';
  const handoff = button(page, `Open ${cropTitle} in Chart Explorer`);
  await handoff.click();
  await active(page, 'Chart Explorer');
  const editor = page.getByRole('tablist', { name: 'Edit view', exact: true });
  const tab = (name, selected) => editor.getByRole('tab', { name, selected, exact: true });
  await tab('Plot', true).waitFor();
  assert.deepEqual(await editor.getByRole('tab').allTextContents(), ['Plot', 'Table']);
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.get('e.type'), 'scatter');
  assert.equal(params.get('e.m'), 'crop_rate');
  assert.equal(params.get('e.ym'), 'avg_frame_retained_pct');
  assert.equal(params.get('e.rank'), 'cropped');
  assert.equal(params.get('e.min'), '10');
  assert.equal(await page.locator('#exp-save-title').getAttribute('placeholder'), cropTitle);
  const preview = page.locator('.explorer-preview');
  await preview.locator('.chart-host canvas').first().waitFor();
  await preview.getByText(/Size = matching photos/).waitFor();
  await tab('Table').click();
  await preview.locator('tbody tr').nth(14).waitFor();
  assert.equal(await preview.getByText(/Size = matching photos/).count(), 0);
  await tab('Plot').click();
  await tab('Plot', true).waitFor();
  const title = 'Lens crop comparison';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const selected = name => card.getByRole('button', { name, exact: true, pressed: true });
  await selected('Plot').waitFor();
  await page.reload();
  await selected('Plot').waitFor();
  await card.getByText(/Size = matching photos/).waitFor();
  await button(card, 'Table').click();
  await selected('Table').waitFor();
  await card.locator('tbody tr').nth(14).waitFor();
});

test('Explorer limits edits by UTC dates independently of capture dates and saves the window', async t => {
  const page = await start(t, '#/explorer?sample=1&y=2020&e.type=bar&e.by=none&e.m=develop_actions&e.tool=exposure');
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  const exposure = async () => (await readExplorerYearSeries(page, 1)).series[0].data;
  assert.deepEqual(await exposure(), [141, 1]);
  await page.setViewportSize({ width: 320, height: 640 });
  await button(page, 'Edit dates, All dates').click();
  const dialog = page.getByRole('dialog', { name: 'Edit dates (UTC)' });
  await dialog.getByRole('grid').waitFor();
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  await button(dialog, 'Type a date or range').click();
  const entry = dialog.getByRole('textbox', { name: 'Date or range' });
  await entry.fill('2021-01-01..2020-12-31');
  assert.ok(await button(dialog, 'Apply').isDisabled());
  await entry.fill('2021-01-01..2021-12-31');
  await button(dialog, 'Apply').click();
  assert.equal(params().get('y'), '2020');
  assert.equal(params().get('e.from'), '2021-01-01');
  assert.equal(params().get('e.to'), '2021-12-31');
  assert.deepEqual(await exposure(), [1]);
  const [file] = await Promise.all([
    page.waitForEvent('download'), button(page, 'Download underlying data as CSV').click(),
  ]);
  assert.match(await readFile(await file.path(), 'utf8'), /exposure,2021-01-01,2021-12-31$/);
  await page.reload();
  await button(page, 'Edit dates, 2021').waitFor();
  assert.deepEqual(await exposure(), [1]);
  await saveFirstChart(page, 'Exposure Actions by Edit Year (UTC)');
  await openDashboard(page, 'My charts');
  const saved = page.locator('.custom-board-slot').filter({ hasText: 'Exposure Actions by Edit Year' });
  await saved.getByText(/Edit dates: 2021 · Capture dates: 2020/).waitFor();
  await page.goBack();
  await button(page, 'Edit dates, 2021').click();
  await button(dialog, 'Clear').click();
  assert.equal(params().get('y'), '2020');
  assert.equal(params().has('e.from'), false);
  assert.deepEqual(await exposure(), [141, 1]);
});

test('Explorer Calendar limits both the visible days and the export to the activity range', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=calendar&e.activity=develop&e.period=2019-06&e.from=2019-06-22&e.to=2019-06-22');
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  await card.getByRole('button', { name: /June 22, 2019, 10 Develop actions/ }).waitFor();
  assert.equal(await card.locator('.activity-calendar-days button:enabled').count(), 1);
  const [file] = await Promise.all([
    page.waitForEvent('download'), button(card, 'Download calendar totals as CSV').click(),
  ]);
  const csv = (await readFile(await file.path(), 'utf8')).trim().split(/\r?\n/);
  assert.deepEqual(csv, [
    'Period,Measure,Count,Granularity,Clock,activity_from_utc,activity_to_utc',
    '2019-06-22,Develop Actions,10,day,UTC,2019-06-22,2019-06-22',
  ]);
  await button(card, 'Exports').click();
  await button(page, 'Export dates, 22 Jun 2019').waitFor();
  await button(card, 'Captures').click();
  assert.doesNotMatch(hash(page), /e\.(from|to)=/);
  await button(card, 'Edits').click();
  await button(page, 'Edit dates, All dates').waitFor();
});

test('Explorer remembers Develop tools per view when switching subjects', async t => {
  const page = await start(t, '#/explorer?sample=1&y=2026');
  const subjects = page.getByRole('group', { name: 'Explore by' });
  const viewTabs = page.getByRole('tablist', { name: 'Edit view' });
  await button(subjects, 'Develop').click();
  await selectPreset(page, 'Compare Develop Tools');
  await chooseTools(page, 'Contrast', 'Crop');
  await button(page, 'Add view').click();
  await viewTabs.getByRole('tab', { name: 'View 2', selected: true }).waitFor();
  const developHash = hash(page);
  await button(subjects, 'Exports').click();
  await button(subjects, 'Develop').click();
  assert.equal(hash(page), developHash);
  await viewTabs.getByRole('tab', { name: 'View 1', exact: true }).click();
  await viewTabs.getByRole('tab', { name: 'View 1', selected: true }).waitFor();
  await page.getByText('Contrast, Crop', { exact: true }).waitFor();
});

test('Explorer Calendar names the export clock and explains an empty video selection', async t => {
  const route = '#/explorer?sample=1&e.type=calendar&e.activity=exports&e.period=2026-12-22';
  const page = await start(t, route);
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const csv = button(card, 'Download calendar totals as CSV');
  const [file] = await Promise.all([page.waitForEvent('download'), csv.click()]);
  const lines = (await readFile(await file.path(), 'utf8')).trim().split(/\r?\n/);
  assert.equal(lines[0], 'Period,Measure,Count,Granularity,Clock');
  const occupied = lines.slice(1).filter(line => !line.includes(',0,hour,UTC'));
  assert.deepEqual(occupied, ['07', '11', '20'].map(hour => `2026-12-22T${hour}:00:00Z,Exports,1,hour,UTC`));
  await page.evaluate(hash => { location.hash = hash; }, `${route}&media=v`);
  await card.getByText(/The Export Calendar counts recorded still-photo exports/).waitFor();
  assert.equal(await card.getByRole('button', { name: /Filter to/ }).count(), 0);
});

for (const width of [320, 390]) {
  test(`welcome chart focus clears the pinned filters at ${width}px and Back keeps the slide`, async t => {
    const page = await start(t, '', { hasTouch: true });
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const pause = button(page, 'Pause auto-advance');
    await pause.click();
    const markers = page.getByRole('navigation', { name: 'Choose a chart slide' });
    const activeMarker = markers.locator('button[aria-current="true"]');
    await activeMarker.focus();
    assert.equal(await markers.locator('button[tabindex="0"]').count(), 1);
    await page.keyboard.press('Tab');
    await button(page, 'Next chart').and(page.locator(':focus')).waitFor();
    await activeMarker.focus();
    await page.keyboard.press('ArrowRight');
    await activeMarker.and(page.getByRole('button', { name: /ISO after 18:00/ })).and(page.locator(':focus')).waitFor();
    await page.getByRole('link', { name: /Explore this example.*ISO after 18:00/ }).click();

    const result = page.locator('.explorer-preview .card-title');
    await result.and(page.locator(':focus')).waitFor();
    await page.waitForFunction(() => {
      const title = document.querySelector('.explorer-preview .card-title');
      const pin = document.querySelector('.filter-surface[data-docked="true"]');
      if (!title || !pin || document.activeElement !== title) return false;
      const rect = title.getBoundingClientRect();
      return rect.top >= pin.getBoundingClientRect().bottom && rect.bottom < innerHeight * 0.65;
    }, undefined, { timeout: 3000 }).catch(async error => {
      const geometry = await page.evaluate(() => {
        const title = document.querySelector('.explorer-preview .card-title');
        const pin = document.querySelector('.filter-surface');
        return { title: title?.getBoundingClientRect().toJSON(), pin: pin?.getBoundingClientRect().toJSON(),
          docked: pin?.dataset.docked, scroll: scrollY, focused: document.activeElement === title };
      });
      throw new Error(JSON.stringify(geometry), { cause: error });
    });
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.explorer-preview .card-toolbar'))), true);
    await page.goBack();
    await activeMarker.and(page.getByRole('button', { name: /ISO after 18:00/ })).waitFor();
    await button(page, 'Resume auto-advance').waitFor();
    await page.getByRole('link', { name: /Explore this example.*ISO after 18:00/ }).and(page.locator(':focus')).waitFor();
    await page.waitForFunction(() => {
      const rect = document.querySelector('.carousel-marker[aria-current="true"]').getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight;
    });
  });
}

test('View chart jumps from a mobile preset to its result without changing the link', async t => {
  const page = await start(t, '#/explorer?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.clock.setFixedTime(new Date('2030-03-20T16:00:00Z'));
  await selectPreset(page, 'Activity Calendar');
  await page.getByRole('region', { name: 'Activity Calendar', exact: true })
    .getByRole('heading', { name: 'Decades', exact: true }).waitFor();
  const selected = hash(page);
  const presets = page.getByRole('region', { name: 'Quick Presets' });
  await button(presets, 'View chart').tap();
  const result = page.locator('.explorer-preview .card-title');
  await result.and(page.locator(':focus')).waitFor();
  await page.waitForFunction(() => {
    const title = document.activeElement;
    const pin = document.querySelector('.filter-surface[data-docked="true"]');
    return pin && title.getBoundingClientRect().top >= pin.getBoundingClientRect().bottom;
  });
  assert.equal(hash(page), selected);
});
