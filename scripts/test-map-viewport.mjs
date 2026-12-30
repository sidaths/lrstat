import { chartCard, chooseChartView, clickChartAction, getChartAction, selectedChartView } from './browser/chart-toolbar.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { registerTravelCountryCases } from './travel-country-cases.mjs';
import { openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';
import { selectPreset } from './explorer-preset.mjs';

let browser, server, origin;
before(async () => {
  server = await createServer({
    // Parallel browser suites must not replace one another's optimized modules.
    cacheDir: 'node_modules/.vite-tests/map-viewport',
    server: { host: '127.0.0.1', port: 53031, hmr: false },
  });
  await server.listen();
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function mapPage(t, canvas, { pageOptions, routeExternal = route => route.abort() } = {}) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 560 }, reducedMotion: 'reduce', serviceWorkers: 'block',
    ...pageOptions,
  });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : routeExternal(route)
  );
  if (canvas) {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type.startsWith('webgl') ? null : original.call(this, type, ...args);
      };
    });
  }
  return { page, errors };
}

async function openMap(t, canvas, query = '', options = {}) {
  const { page, errors } = await mapPage(t, canvas, options);
  if (options.clock) await page.clock.install();
  await page.goto(origin + (query.startsWith('/#/') ? query : '/scripts/map-viewport.html' + query));
  const stage = page.locator('.gps-map-stage');
  const button = name => page.getByRole('button', { name, exact: true });
  const subtitle = page.locator('.world-map-card .card-subtitle');
  const waitForItems = n => subtitle.filter({ hasText: `· ${n} item${n === 1 ? '' : 's'} in view` }).waitFor();
  await stage.locator(canvas ? '.chart-host canvas' : '.maplibregl-canvas').waitFor();

  if (canvas) {
    // Import once. Poll a boolean, since a Promise can satisfy the wait
    // before its resolved value says the map has finished loading.
    await page.evaluate(async () => {
      const { echarts } = await import('/src/lib/echartsCore.ts');
      window.getChart = () => {
        const host = document.querySelector('.gps-map-stage .chart-host');
        return host && echarts.getInstanceByDom(host);
      };
    });
    await page.waitForFunction(() => {
      const option = window.getChart()?.getOption();
      return (option?.geo?.[0] ?? option?.series?.[0])?.map === 'world';
    });
  }
  const clickMapCentre = async text => {
    const map = stage.locator(canvas ? '.chart-host canvas' : '.maplibregl-canvas').first();
    await map.scrollIntoViewIfNeeded();
    // The count can arrive before the country tiles or points are painted.
    await page.waitForFunction(({ el, text }) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true, clientX: left + width / 2, clientY: top + height / 2,
      }));
      return el.closest('.gps-map-stage').textContent.includes(text);
    }, { el: await map.elementHandle(), text });
    await map.click();
  };
  return { page, errors, stage, button, subtitle, waitForItems, clickMapCentre };
}

registerTravelCountryCases(openMap);

for (const renderer of ['MapLibre', 'ECharts']) {
  test(`${renderer} Travel log scale uses raw legend values and exports the selected scale`, async t => {
    const canvas = renderer === 'ECharts';
    const { page, stage, button, errors } = await openMap(t, canvas, '/#/travel?sample=1');
    const scale = page.getByLabel('Country map color scaling');
    assert.equal(await scale.inputValue(), 'adaptive');
    async function exportPng() {
      const [download] = await Promise.all([page.waitForEvent('download'), clickChartAction(chartCard(page, 'World Photo Coverage'), 'Save World Photo Coverage screenshot as PNG')]);
      const bytes = await readFile(await download.path());
      assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
      return bytes;
    }
    const original = await exportPng();
    await scale.selectOption('log');
    assert.match(new URL(page.url()).hash, /v.scale=log/);
    if (canvas) {
      await page.waitForFunction(() => window.getChart()?.getOption()?.visualMap[0].text[0].startsWith('Log'));
      const actual = await page.evaluate(() => {
        const { visualMap: [legend], series: [countries] } = window.getChart().getOption();
        const japan = countries.data.find(row => row.name === 'Japan');
        return { raw: japan.rawValue, scale: japan.value, label: legend.formatter(japan.value) };
      });
      assert.equal(actual.raw, 418);
      assert.equal(actual.label, '418');
      assert.ok(actual.scale > 0 && actual.scale < 1);
    } else {
      const legend = stage.getByRole('group', { name: 'Country colour scale' });
      await legend.getByText('Log scale', { exact: true }).waitFor();
      const maximum = legend.getByRole('slider', { name: 'Maximum highlighted value' });
      const end = await maximum.getAttribute('aria-valuetext');
      await maximum.press('PageDown');
      assert.notEqual(await maximum.getAttribute('aria-valuetext'), end);
      await maximum.press('End');
      assert.equal(await maximum.getAttribute('aria-valuetext'), end);
    }
    assert.notDeepEqual(await exportPng(), original);

    await page.goBack();
    assert.equal(await scale.inputValue(), 'adaptive');
    await page.goForward();
    assert.equal(await scale.inputValue(), 'log');
    await page.reload();
    assert.equal(await scale.inputValue(), 'log');
    await button('Clusters').click();
    await scale.waitFor({ state: 'hidden' });
    await button('Countries').click();
    assert.equal(await scale.inputValue(), 'log');
    await clickChartAction(chartCard(page, 'World Photo Coverage'), 'Open World Photo Coverage in Chart Explorer');
    const log = page.getByRole('button', { name: 'Log', exact: true });
    await log.waitFor();
    assert.equal(await log.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errors, []);
  });
}

test('MapLibre country legend only shows a hover badge within the selected range', async t => {
  const { page, stage, errors } = await openMap(t, false);
  const legend = stage.getByRole('group', { name: 'Country colour scale' });
  const ramp = legend.locator('.country-map-ramp');
  const badge = legend.locator('.country-map-preview');
  const maximum = legend.getByRole('slider', { name: 'Maximum highlighted value' });
  await maximum.press('Home');
  await maximum.press('PageUp');
  await maximum.press('PageUp');
  await maximum.press('PageUp');
  const cutoff = Number(await maximum.inputValue());
  assert.ok(cutoff > 0.1 && cutoff < 0.5, `limited maximum, got ${cutoff}`);
  await ramp.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await ramp.boundingBox();
  await page.mouse.move(x + width * 0.85, y + height / 2);
  await badge.waitFor({ state: 'hidden' });
  await page.mouse.move(x + width * cutoff / 2, y + height / 2);
  await badge.waitFor();
  assert.deepEqual(errors, []);
});

async function openFreeMapFixture(route) {
  const { origin: host, pathname } = new URL(route.request().url());
  if (host !== 'https://tiles.openfreemap.org') return route.abort();
  const headers = { 'access-control-allow-origin': '*' };
  if (pathname.startsWith('/styles/')) {
    return route.fulfill({ headers, json: {
      version: 8,
      sources: { streets: { type: 'vector', url: `${host}/test-tilejson` } },
      layers: [{ id: 'streets', type: 'line', source: 'streets', 'source-layer': 'streets' }],
    } });
  }
  if (pathname === '/test-tilejson') {
    return route.fulfill({ headers, json: {
      tilejson: '3.0.0',
      tiles: [`${host}/test-tiles/{z}/{x}/{y}.pbf`],
      vector_layers: [{ id: 'streets' }],
      attribution: '<a href="https://openfreemap.org/">OpenFreeMap</a> | ' +
        '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',
    } });
  }
  if (pathname.startsWith('/test-tiles/')) {
    return route.fulfill({ headers, contentType: 'application/x-protobuf', body: Buffer.alloc(0) });
  }
  return route.abort();
}

for (const hasTouch of [false, true]) {
  test(`GPS Clusters starts with collapsed OpenFreeMap attribution on ${hasTouch ? 'phone' : 'desktop'}`, async t => {
    const viewport = hasTouch ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const { page, errors, stage, button } = await openMap(t, false, '', {
      pageOptions: { hasTouch, viewport, colorScheme: 'dark' },
      routeExternal: openFreeMapFixture,
    });
    const toggle = stage.getByLabel('Toggle attribution', { exact: true });
    const attribution = stage.locator('details.maplibregl-ctrl-attrib');
    const credit = attribution.locator('a[href="https://openfreemap.org/"]');
    const osm = attribution.locator('a[href="https://www.openstreetmap.org/copyright"]');
    const activate = () => hasTouch ? toggle.tap() : toggle.press('Enter');
    const checkCollapsed = async () => {
      await toggle.waitFor();
      assert.equal(await attribution.evaluate(el => el.open), false);
      assert.equal(await credit.isVisible(), false);
      assert.equal(await osm.isVisible(), false);
      assert.equal(await toggle.evaluate(el => {
        const context = new OffscreenCanvas(1, 1).getContext('2d');
        context.fillStyle = getComputedStyle(el).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
        return Math.max(r, g, b) < 85 && alpha >= 200;
      }), true);
    };

    await button('Clusters').click();
    await credit.waitFor({ state: 'attached' });
    await checkCollapsed();
    await activate();
    await credit.waitFor();
    await osm.waitFor();
    assert.equal(await attribution.evaluate(el => el.open), true);
    assert.ok(await credit.evaluate(link => {
      const context = new OffscreenCanvas(1, 1).getContext('2d');
      const luminance = (color, underlying) => {
        context.fillStyle = underlying;
        context.fillRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map(byte => {
          const s = byte / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const background = getComputedStyle(link.closest('details')).backgroundColor;
      const dark = luminance(background, '#fff');
      const text = luminance(getComputedStyle(link).color, background);
      return (text + 0.05) / (dark + 0.05) >= 4.5;
    }), 'expanded dark attribution links should meet 4.5:1 contrast');
    if (!hasTouch) {
      await page.keyboard.press('Tab');
      assert.equal(await credit.evaluate(el => el === document.activeElement), true);
    }

    await button('View World Photo Coverage full screen').click();
    await page.setViewportSize(hasTouch ? { width: 844, height: 390 } : { width: 600, height: 900 });
    await page.waitForFunction(() => {
      const map = document.querySelector('.gps-map-stage .world-map-canvas');
      const image = map?.querySelector('canvas');
      return !!image && map.clientWidth > 0 && map.clientHeight > 0 &&
        image.clientWidth === map.clientWidth && image.clientHeight === map.clientHeight;
    });
    await button('Exit full screen for World Photo Coverage').click();
    await credit.waitFor();
    assert.equal(await attribution.evaluate(el => el.open), true);
    await activate();
    await checkCollapsed();

    await button('Countries').click();
    await toggle.waitFor({ state: 'hidden' });
    await button('Clusters').click();
    await checkCollapsed();
    await page.context().setOffline(true);
    await toggle.waitFor({ state: 'hidden' });
    await page.context().setOffline(false);
    await checkCollapsed();
    assert.deepEqual(errors, []);
  });
}

for (const renderer of ['MapLibre', 'ECharts']) {
  test(`${renderer} embedded map lets a touch swipe scroll the page`, async t => {
    const canvas = renderer === 'ECharts';
    const { page, errors, stage, button } = await openMap(t, canvas, '/#/travel?sample=1', {
      pageOptions: { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } },
    });
    const client = await page.context().newCDPSession(page);
    const map = stage.locator(canvas ? '.chart-host canvas' : '.maplibregl-canvas').first();
    const drag = async (dx, dy) => {
      await map.evaluate(async el => {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const { x, y, width, height } = await map.boundingBox();
      const origin = { x: Math.round(x + width * 0.7), y: Math.round(y + height * 0.65) };
      const details = await page.evaluate(point => {
        const hit = document.elementFromPoint(point.x, point.y);
        if (!hit?.closest('.gps-map-stage') || hit.closest('.country-map-legend')) {
          throw new Error(`Touch gesture would start over ${hit?.className} at ${JSON.stringify(point)}`);
        }
        return { scroll: window.scrollY, hit: hit.className, touchAction: getComputedStyle(hit).touchAction,
          documentHeight: document.documentElement.scrollHeight };
      }, origin);
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [origin] });
      for (const fraction of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1]) {
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
          x: origin.x + dx * fraction, y: origin.y + dy * fraction,
        }] });
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return details;
    };
    const roam = () => canvas ? page.evaluate(() => {
      const option = window.getChart()?.getOption();
      return (option?.geo?.[0] ?? option?.series?.[0])?.roam;
    }) : stage.locator('.maplibregl-canvas-container').evaluate(el => el.classList.contains('maplibregl-cooperative-gestures'));
    for (const mode of ['Countries', 'Clusters']) {
      await button(mode).click();
      await stage.locator(canvas ? '.chart-host' : '.maplibregl-cooperative-gestures').waitFor({ state: 'attached' });
      if (!canvas) await stage.locator('.gps-map-host[aria-busy="false"]').waitFor();
      const details = await drag(0, -130);
      try {
        await page.waitForFunction(before => window.scrollY > before + 20, details.scroll, { timeout: 5000 });
      } catch {
        assert.fail(`${mode} did not scroll from ${JSON.stringify(details)} to ${await page.evaluate(() => window.scrollY)}`);
      }
      assert.equal(await roam(), canvas ? 'scale' : true);
    }
    await button('View World Photo Coverage full screen').click();
    assert.equal(await roam(), canvas ? true : false);
    const initialCamera = page.url();
    await button('Zoom in map').click();
    await page.waitForURL(url => url.href !== initialCamera, { timeout: 5000 });
    const previousCamera = page.url();
    await drag(-80, 0);
    await page.waitForURL(url => url.href !== previousCamera, { timeout: 5000 });
    await button('Exit full screen for World Photo Coverage').click();
    assert.equal(await roam(), canvas ? 'scale' : true);
    assert.deepEqual(errors, []);
  });
}

for (const renderer of ['MapLibre', 'ECharts']) {
  test(`${renderer} viewport filter shares the panel action hover and keeps keyboard focus`, async t => {
    const { page, errors, button, waitForItems } =
      await openMap(t, renderer === 'ECharts', '?dateline#bookmark');
    const group = page.getByRole('group', { name: 'Map viewport filter' });
    const filter = button('Filter catalog to items in current map view');
    const clear = button('Clear map viewport location filter');
    const fullscreen = button('View World Photo Coverage full screen');
    const frame = locator => locator.evaluate(el => {
      const style = getComputedStyle(el);
      return {
        background: style.backgroundColor,
        border: style.borderTopColor,
        radius: style.borderRadius,
        shadow: style.boxShadow,
      };
    });
    const transparent = 'rgba(0, 0, 0, 0)';
    await waitForItems(2);
    const rest = await frame(fullscreen);
    assert.deepEqual(await frame(filter), rest);
    const wrapper = await frame(group);
    assert.equal(wrapper.background, transparent);
    assert.equal(wrapper.shadow, 'none');
    assert.equal(await group.evaluate(el => getComputedStyle(el).borderTopWidth), '0px');

    const toolbar = page.locator('.world-map-card .card-toolbar');
    const toolbarBounds = await toolbar.boundingBox();
    const filterBounds = await filter.boundingBox();
    const groupBounds = await group.boundingBox();
    // Map tools can take their own row while Full screen stays beside the title.
    assert.ok(filterBounds.y >= toolbarBounds.y);
    assert.ok(filterBounds.y + filterBounds.height <= toolbarBounds.y + toolbarBounds.height + 1);
    await fullscreen.hover();
    const hover = await frame(fullscreen);
    assert.notEqual(hover.background, transparent);
    await filter.hover();
    assert.deepEqual(await frame(filter), hover);
    assert.deepEqual(await frame(group), wrapper);

    await page.mouse.move(0, 0);
    await page.keyboard.press('Tab');
    await filter.focus();
    const focusColor = await filter.evaluate(el => {
      const style = getComputedStyle(el);
      return el.matches(':focus-visible') && style.outlineWidth !== '0px' && style.outlineColor;
    });
    assert.ok(focusColor);
    await page.keyboard.press('Enter');
    await clear.and(page.locator(':focus-visible')).waitFor();
    assert.equal(await clear.getAttribute('aria-pressed'), 'true');
    assert.equal((await group.boundingBox()).width, groupBounds.width);
    assert.equal((await toolbar.boundingBox()).y, toolbarBounds.y);
    assert.deepEqual(await frame(clear), rest);
    assert.equal(await clear.evaluate(el => getComputedStyle(el).color), focusColor);
    await clear.hover();
    assert.deepEqual(await frame(clear), hover);
    assert.deepEqual(await frame(group), wrapper);
    assert.deepEqual(errors, []);
  });

  test(`${renderer} zooms into a mixed GPS cluster without picking a country`, async t => {
    const { page, errors, stage, button, subtitle, waitForItems, clickMapCentre } =
      await openMap(t, renderer === 'ECharts', '?mixed');
    await button('Clusters').click();
    await waitForItems(3);
    const initialSubtitle = await subtitle.textContent();
    assert.ok(!initialSubtitle.includes('° grid'), initialSubtitle);
    assert.ok(initialSubtitle.includes('5 Jan 2022'), initialSubtitle);
    if (renderer === 'ECharts') {
      // A wheel gesture can take the fallback close to its zoom limit.
      // The marker click must keep zooming in, even at that scale.
      await page.evaluate(() => {
        const chart = window.getChart();
        chart.dispatchAction({
          type: 'geoRoam', componentType: 'geo', geoIndex: 0,
          originX: chart.getWidth() / 2, originY: chart.getHeight() / 2,
          zoom: 190 / chart.getOption().geo[0].zoom,
        });
      });
      await page.waitForFunction(() =>
        Number(document.querySelector('.gps-map-stage')?.getAttribute('data-zoom')) >= 190
      );
      await waitForItems(3);
    }
    const zoom = Number(await stage.getAttribute('data-zoom'));
    await clickMapCentre('2 countries · 3 cities');
    await page.waitForFunction(previous =>
      Number(document.querySelector('.gps-map-stage')?.getAttribute('data-zoom')) > previous, zoom);
    await waitForItems(3);
    const nextZoom = Number(await stage.getAttribute('data-zoom'));
    assert.ok(nextZoom > zoom, `${zoom} → ${nextZoom}`);
    assert.equal(await page.locator('main').getAttribute('data-countries'), null);
    assert.deepEqual(errors, []);
  });

  test(`${renderer} can return to, update and clear a selected area after moving`, async t => {
    const { page, errors, stage, button, waitForItems } =
      await openMap(t, renderer === 'ECharts', '?dateline#bookmark');
    const selection = () => page.locator('main').getAttribute('data-selection');
    const clear = button('Clear map viewport location filter');
    const update = button('Update map area filter to current view');
    const back = button('Return to selected area');
    await waitForItems(2);
    await button('Filter catalog to items in current map view').click();
    const applied = await selection();
    assert.equal(await clear.innerText(), 'Clear filter');
    await button('View World Photo Coverage full screen').click();
    await page.setViewportSize({ width: 320, height: 720 });
    // Wait for the renderer to finish resizing before starting a new gesture.
    await page.waitForFunction(() => {
      const stage = document.querySelector('.gps-map-stage');
      const canvas = stage.querySelector('canvas');
      return canvas.clientHeight === stage.clientHeight && canvas.clientWidth === stage.clientWidth;
    });
    await button('Reset map zoom').click();
    await update.and(page.locator('button:disabled')).waitFor();
    assert.equal(await selection(), applied);
    assert.ok(await clear.isEnabled());
    const header = page.locator('.world-map-card .card-header');
    assert.ok(await header.evaluate(el => el.scrollWidth <= el.clientWidth));
    await back.click();
    await page.waitForFunction(() => history.state.bounds !== null);
    assert.deepEqual(await page.evaluate(() => history.state.bounds), JSON.parse(applied));
    assert.equal(await selection(), applied);
    await waitForItems(2);

    await button('Zoom in map').click();
    await update.and(page.locator('button:enabled')).waitFor();
    await page.waitForFunction(() => window.travelChanges.length === 3);
    assert.equal(await selection(), applied);
    const height = await stage.evaluate(el => el.clientHeight);
    await update.click();
    assert.notEqual(await selection(), applied);
    assert.equal(await clear.innerText(), 'Clear filter');
    assert.equal(await stage.evaluate(el => el.clientHeight), height);

    // The same portrait panel should recover the exact selected edges,
    // both from another regional view and from the shorter world canvas.
    for (const move of ['Zoom in map', 'Reset map zoom']) {
      const before = await page.evaluate(() => window.travelChanges.length);
      await button(move).click();
      await page.waitForFunction(n => window.travelChanges.length > n, before);
      await back.click();
      await page.locator('.map-viewport-filter-btn').filter({ hasText: 'Clear filter' }).waitFor({ timeout: 3000 });
    }
    await button('Reset map zoom').click();
    await update.and(page.locator('button:disabled')).waitFor();
    await clear.click();
    await waitForItems(3);
    assert.equal(await selection(), 'null');
    assert.ok(await button('Filter catalog to items in current map view').isDisabled());
    assert.deepEqual(errors, []);
  });

  test(`${renderer} restores Travel history without recording layout changes`, async t => {
    const canvas = renderer === 'ECharts';
    const { page, errors, stage, button, waitForItems } = await openMap(t, canvas, '?dateline#bookmark', { clock: canvas });
    const changes = () => page.evaluate(() => window.travelChanges);
    const pressed = name => button(name).getAttribute('aria-pressed');
    assert.equal(await pressed('Clusters'), 'true');
    assert.equal(await pressed('Count'), 'true');
    await selectedChartView(chartCard(page, 'GPS & Location Breakdown'), 'Location Names').waitFor();
    await waitForItems(2);
    await button('View World Photo Coverage full screen').click();
    await button('Exit full screen for World Photo Coverage').click();
    await waitForItems(2);
    assert.deepEqual(await changes(), []);

    await button('Reset map zoom').click();
    await waitForItems(3);
    await button('Countries').click();
    await page.goBack();
    await waitForItems(3);
    await page.goBack();
    await waitForItems(2);
    await page.goForward();
    await waitForItems(3);
    assert.deepEqual(await changes(), [{ bounds: null }, { mode: 'choropleth' }]);

    await button('Zoom in map').click();
    await page.waitForFunction(() => window.travelChanges.length >= 3);
    const zoomed = (await changes())[2].bounds;
    assert.ok(zoomed && zoomed.maxLat > zoomed.minLat);
    await button('Filter catalog to items in current map view').click();
    const selection = () => page.locator('main').getAttribute('data-selection');
    const applied = await selection();
    assert.ok(applied);
    await page.goBack();
    await page.waitForFunction(() => history.state.bounds === null);
    await page.goForward();
    await page.waitForFunction(() => history.state.bounds !== null);
    assert.equal(await selection(), applied);
    assert.equal((await changes()).length, 3);

    // A drag can span many move events. The destination is one history
    // entry, while the selection remains the pre-drag rectangle.
    await stage.scrollIntoViewIfNeeded();
    const rect = await stage.boundingBox();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width * 0.65, rect.y + rect.height / 2, { steps: 8 });
    assert.equal((await changes()).length, 3);
    await page.mouse.up();
    await page.waitForFunction(() => window.travelChanges.length >= 4);
    await page.goBack();
    assert.deepEqual(await page.evaluate(() => history.state.bounds), zoomed);
    assert.equal(await selection(), applied);

    if (canvas) {
      // Traverse before the wheel debounce can commit. A stale timer
      // would overwrite the new camera and remove Forward. Freeze time
      // across Back so a slow history traversal cannot lose that race.
      await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 5000)));
      await page.evaluate(() => {
        window.getChart().dispatchAction({
          type: 'geoRoam', componentType: 'geo', geoIndex: 0, dx: 30, dy: 0,
        });
      });
      await page.goBack();
      assert.equal(await page.evaluate(() => history.state.bounds), null);
      // Cross the 200 ms wheel debounce even if a cached count is ready.
      await page.clock.runFor(300);
      await page.clock.resume();
      await page.waitForFunction(() => window.getChart().getOption().geo[0].zoom < 1.2);
      await waitForItems(3);
      await page.goForward();
      assert.deepEqual(await page.evaluate(() => history.state.bounds), zoomed);
    }
    assert.equal((await changes()).length, 4);
    if (canvas) {
      // Applying a filter within a wheel burst must record the camera first.
      const count = await page.evaluate(() => {
        window.getChart().dispatchAction({
          type: 'geoRoam', componentType: 'geo', geoIndex: 0, dx: 40, dy: 0,
        });
        document.querySelector('.map-viewport-filter-btn').click();
        return window.travelChanges.length;
      });
      assert.equal(count, 5);
    }
    assert.deepEqual(errors, []);
  });

  test(`${renderer} keeps counts and the applied selection aligned with the map`, async t => {
    const canvas = renderer === 'ECharts';
    const { page, errors, stage, button, subtitle, waitForItems } = await openMap(t, canvas);
    const rendererCanvas = stage.locator(canvas ? '.chart-host canvas' : '.maplibregl-canvas').first();
    await rendererCanvas.evaluate(el => { el.dataset.beforeModeSwitch = 'true'; });

    // The overview clips both longitudes to the world edges. Panning in
    // the margins still changes the camera used for the next mode.
    let pannedLongitude, afterSwitch;
    if (canvas) {
      pannedLongitude = await page.evaluate(() => {
        const chart = window.getChart();
        chart.dispatchAction({ type: 'geoRoam', componentType: 'series', seriesIndex: 0, dx: 20, dy: 0 });
        return chart.getOption().series[0].center[0];
      });
    }
    await button('Clusters').click();
    await waitForItems(3);
    assert.equal(await rendererCanvas.getAttribute('data-before-mode-switch'), 'true');
    const initialSubtitle = await subtitle.textContent();
    assert.ok(!initialSubtitle.includes('° grid'), initialSubtitle);
    assert.ok(initialSubtitle.includes('5 Jan 2022'), initialSubtitle);
    if (canvas) afterSwitch = await page.evaluate(() => window.getChart().getOption().geo[0].center[0]);
    for (let i = 0; i < 2; i++) {
      const previous = Number(await stage.getAttribute('data-zoom'));
      await button('Zoom in map').click();
      await page.waitForFunction(zoom =>
        Number(document.querySelector('.gps-map-stage')?.getAttribute('data-zoom')) > zoom, previous);
      await waitForItems(3);
    }

    // Hold the actual count query so a stale subtitle is observable even on fast machines.
    await page.evaluate(async () => {
      const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
      const original = duckdbEngine.queryGpsViewSummary.bind(duckdbEngine);
      duckdbEngine.queryGpsViewSummary = async (...args) => {
        duckdbEngine.queryGpsViewSummary = original;
        const summary = await original(...args);
        await new Promise(resolve => { window.finishCount = resolve; });
        return summary;
      };
    });
    const panel = page.locator('main');
    await panel.evaluate(el => { el.style.width = '600px'; });
    await page.waitForFunction(() => window.finishCount !== undefined);
    const whilePending = await subtitle.innerText();
    await page.evaluate(() => window.finishCount());
    await waitForItems(1);
    // Before filtering, fullscreen must expand the counted area and
    // closing it must restore the narrower count.
    await button('View World Photo Coverage full screen').click();
    await waitForItems(3);
    await button('Exit full screen for World Photo Coverage').click();
    await waitForItems(1);
    await panel.evaluate(el => { el.style.width = ''; });
    await waitForItems(3);

    // Apply before the ResizeObserver callback. The selection should
    // use the new layout and remain fixed through passive view changes.
    await stage.evaluate(el => {
      el.style.width = '525px';
      document.querySelector('.map-viewport-filter-btn').click();
    });
    await waitForItems(1);
    const selection = () => panel.getAttribute('data-selection');
    const applied = await selection();
    const { minLon, maxLon } = JSON.parse(applied);
    await stage.evaluate(el => { el.style.width = ''; });
    await button('View World Photo Coverage full screen').click();
    await button('Countries').click();
    await button('Clusters').click();
    await button('Exit full screen for World Photo Coverage').click();
    assert.equal(await selection(), applied);
    assert.deepEqual(errors, []);
    assert.deepEqual({
      staleCount: /3 items in view/.test(whilePending),
      middlePhotoOnly: minLon > -68 && minLon <= 0 && maxLon >= 0 && maxLon < 68,
      sameCamera: !canvas || (Math.abs(pannedLongitude) > 1 && afterSwitch === pannedLongitude),
    }, { staleCount: false, middlePhotoOnly: true, sameCamera: true });
    await waitForItems(1);
  });
}

test('MapLibre fills tall panels after zooming and centres the whole world on reset', async t => {
  const { page, stage, button, waitForItems, errors } = await openMap(t, false, '?dateline#bookmark');
  await waitForItems(2);
  const canvas = stage.locator('.maplibregl-canvas');
  const fillsStage = () => page.waitForFunction(() => {
    const panel = document.querySelector('.gps-map-stage');
    const map = panel.querySelector('.maplibregl-canvas');
    return panel.clientHeight > 0 && map.clientHeight === panel.clientHeight &&
      map.clientWidth === panel.clientWidth;
  }, null, { timeout: 5000 });

  // A bookmarked region should fill the panel even when its height exceeds
  // its width. Test the painted canvas, not just the expanding outer frame.
  await button('View World Photo Coverage full screen').click();
  for (const viewport of [{ width: 920, height: 1200 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    assert.ok(await stage.evaluate(el => el.clientHeight > el.clientWidth));
    await fillsStage();
  }
  assert.deepEqual(await page.evaluate(() => window.travelChanges), []);

  await button('Countries').click();
  await button('Reset map zoom').click();
  await button('Zoom out map').and(page.locator('button:disabled')).waitFor();
  const overview = await canvas.boundingBox();
  const panel = await stage.boundingBox();
  assert.ok(overview.height < panel.width);
  assert.ok(Math.abs(overview.y + overview.height / 2 - panel.y - panel.height / 2) < 1);

  await button('Zoom in map').click();
  await button('Zoom in map').click();
  await fillsStage();
  await page.setViewportSize({ width: 844, height: 390 });
  await fillsStage();
  await button('Exit full screen for World Photo Coverage').click();
  await fillsStage();
  assert.deepEqual(errors, []);
});

test('ECharts draws both date-line spellings on the visible edge of a cached grid', async t => {
  const { page, errors, button, waitForItems } = await openMap(t, true, '?dateline');
  // The subtitle can update before ECharts applies the grid. A pan during that gap gets reset by the pending render.
  const waitForGrid = longitudes => page.waitForFunction(expected => {
    const series = window.getChart()?.getOption()?.series?.[0];
    if (series?.type !== 'scatter' || series.data.length !== expected.length) return false;
    const actual = series.data.map(({ value }) => value[0]).sort((a, b) => a - b);
    return actual.every((lon, i) => lon === expected[i]);
  }, longitudes);
  await button('Clusters').click();
  await waitForItems(3);
  await waitForGrid([-180, 150, 180]);
  await page.evaluate(() => {
    // Pan west without changing zoom. Only the western map edge remains in view.
    const chart = window.getChart();
    chart.dispatchAction({
      type: 'geoRoam', componentType: 'geo', geoIndex: 0, dx: chart.getWidth() / 2, dy: 0,
    });
  });
  await waitForItems(2);
  await waitForGrid([-180, -180, 150]);
  const drawn = await page.evaluate(() => {
    const chart = window.getChart();
    return chart.getOption().series[0].data.filter(({ value }) => {
      const [x, y] = chart.convertToPixel({ geoIndex: 0 }, value);
      return x >= 0 && x <= chart.getWidth() && y >= 0 && y <= chart.getHeight();
    }).length;
  });
  assert.equal(drawn, 2);
  assert.deepEqual(errors, []);
});

test('Travel explains empty charts and restores PNG export when filters are cleared', async t => {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
  );
  await page.goto(origin + '/#/travel?sample=1');
  const button = name => page.getByRole('button', { name, exact: true });
  const card = title => page.locator('section.card').filter({
    has: page.getByRole('heading', { name: title, exact: true }),
  });
  const titles = [
    ['GPS Coverage by Year', 'No matching items with capture years'],
    ['GPS & Location Breakdown', 'No matching items'],
    ['Top Countries', 'No matching items with country names'],
    ['Top Cities', 'No matching items with city names'],
    ['Countries Visited by Year', 'No matching items with capture years and country names'],
    ['Top Shoots / Trips', 'No matching items with shoot names'],
  ];
  const png = title => getChartAction(card(title), `Save ${title} screenshot as PNG`);
  const enabled = page.locator('button:enabled');
  const disabled = page.locator('button:disabled');
  const mapTitle = 'World Photo Coverage';
  const waitForCharts = async () => {
    await (await png(mapTitle)).and(enabled).waitFor();
    for (const [title] of titles) {
      await (await png(title)).and(enabled).waitFor();
      await card(title).locator('canvas').first().waitFor();
    }
  };
  await waitForCharts();

  const media = button('Media: Photos only');
  if (!await media.isVisible()) await button('Show filters').click();
  await media.click();
  const filter = page.getByRole('dialog', { name: 'Media filter' });
  await filter.getByRole('radio', { name: /^Videos only/ }).check();
  const formats = filter.getByRole('group', { name: 'File Formats' });
  await formats.getByRole('button', { name: 'Show 6 with 0 matches', exact: true }).click();
  await formats.getByRole('checkbox', { name: 'DNG 0', exact: true }).check();
  await button('Apply').click();

  for (const [title, empty] of titles) {
    await card(title).getByText(empty, { exact: true }).waitFor();
    await (await png(title)).and(disabled).waitFor();
    assert.equal(await card(title).locator('canvas').count(), 0);
  }
  await card(mapTitle).getByText('No matching items with country names', { exact: true }).waitFor();
  await (await png(mapTitle)).and(disabled).waitFor();
  await chooseChartView(card('GPS & Location Breakdown'), 'Location Names');
  await card('GPS & Location Breakdown').getByText('No matching items', { exact: true }).waitFor();
  await button('Clusters').click();
  await card(mapTitle).getByText(/No matching items with GPS in this view/).waitFor();
  await (await png(mapTitle)).and(disabled).waitFor();

  await button('Countries').click();
  await button('Reset all filters').click();
  await waitForCharts();
  const download = async title => {
    const [file] = await Promise.all([page.waitForEvent('download'), clickChartAction(card(title), `Save ${title} screenshot as PNG`)]);
    return file.suggestedFilename();
  };
  assert.equal(await download('GPS Coverage by Year'), 'gps-coverage-by-year.png');
  assert.equal(await download(mapTitle), 'world-photo-coverage.png');
  await button('Clusters').click();
  await (await png(mapTitle)).and(enabled).waitFor();
  assert.equal(await download(mapTitle), 'world-photo-coverage.png');
  assert.deepEqual(errors, []);
});

for (const renderer of ['MapLibre', 'ECharts']) {
  test(`${renderer} preset keeps both map modes and independent Board cameras`, async t => {
    const canvas = renderer === 'ECharts';
    const { page, errors } = await mapPage(t, canvas, { pageOptions: { viewport: { width: 1280, height: 850 } } });
    await page.goto(origin + '/#/explorer?sample=1&country=United%20Kingdom');
    const button = (scope, name) => scope.getByRole('button', { name, exact: true });
    await selectPreset(page, 'World Photo Coverage');

    const mapCanvas = scope => scope.locator(canvas ? '.chart-host canvas' : '.maplibregl-canvas').first();
    const zoom = scope => scope.locator('.gps-map-stage').getAttribute('data-zoom');
    const readyCountries = scope => scope.locator('.card-subtitle').filter({ hasText: /1 country · click again/ }).waitFor();
    const readyClusters = scope => scope.locator('.card-subtitle').filter({ hasText: /\d items? in view/ }).waitFor();
    const checkHeader = async scope => {
      const header = scope.locator('.card-header');
      await header.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await header.evaluate(el => {
        const { left, right } = el.getBoundingClientRect();
        const title = el.querySelector('.card-title');
        if (el.scrollWidth > el.clientWidth + 1 || title.clientWidth < 60 || title.scrollWidth > title.clientWidth + 1) {
          return false;
        }
        return Array.from(el.querySelectorAll('button')).filter(button => button.getClientRects().length).every(button => {
          const box = button.getBoundingClientRect();
          return box.left >= left - 1 && box.right <= right + 1;
        });
      }), `Title and controls fit inside the map card at ${page.viewportSize().width}px`);
    };
    const preview = page.locator('.explorer-preview .world-map-card');
    const switchMode = async (scope, to, ready) => {
      await mapCanvas(scope).evaluate(el => { el.dataset.keptMapCanvas = 'true'; });
      await chooseChartView(scope, to);
      await ready(scope);
      await selectedChartView(scope, to).waitFor();
      assert.equal(await mapCanvas(scope).getAttribute('data-kept-map-canvas'), 'true');
    };

    await readyCountries(preview);
    assert.equal(await page.locator('#exp-save-title').getAttribute('placeholder'), 'World Photo Coverage');
    await checkHeader(preview);
    await page.setViewportSize({ width: 320, height: 844 });
    await checkHeader(preview);
    await page.setViewportSize({ width: 1280, height: 850 });
    await page.locator('#exp-save-title').fill('Coverage A');
    await saveFirstChart(page, 'Coverage A');
    await switchMode(preview, 'Clusters', readyClusters);
    await switchMode(preview, 'Countries', readyCountries);
    await switchMode(preview, 'Clusters', readyClusters);
    await page.locator('#exp-save-title').fill('Coverage B');
    await button(page, 'Save').click();
    await page.getByText('Saved "Coverage B" to My charts', { exact: true }).waitFor();

    await openDashboard(page, 'My charts');
    const saved = title => page.locator('section.world-map-card').filter({
      has: page.getByRole('heading', { name: title, exact: true }),
    });
    const country = saved('Coverage A');
    const clusters = saved('Coverage B');
    await readyCountries(country);
    await readyClusters(clusters);
    await mapCanvas(country).waitFor();
    await switchMode(clusters, 'Countries', readyCountries);
    await switchMode(clusters, 'Clusters', readyClusters);

    await page.evaluate(async () => {
      const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
      const calls = window.areaQueries = [];
      const queryExplorer = duckdbEngine.queryExplorer.bind(duckdbEngine);
      duckdbEngine.queryExplorer = (config, filters, ...args) => {
        if (config.chartType === 'world_map') calls.push({ mode: 'choropleth', bounds: filters.locationBounds });
        return queryExplorer(config, filters, ...args);
      };
      for (const method of ['queryGpsViewSummary', 'queryGpsPoints']) {
        const query = duckdbEngine[method].bind(duckdbEngine);
        duckdbEngine[method] = (filters, ...args) => {
          calls.push({ mode: 'gps', bounds: filters.locationBounds });
          return query(filters, ...args);
        };
      }
    });
    const initial = { country: await zoom(country), clusters: await zoom(clusters) };
    await button(country, 'Zoom in map').click();
    await page.waitForFunction(({ node, previous }) => Number(node.dataset.zoom) > Number(previous), {
      node: await country.locator('.gps-map-stage').elementHandle(), previous: initial.country,
    });
    const filterView = button(country, 'Filter catalog to items in current map view');
    await filterView.and(page.locator(':enabled')).waitFor();
    assert.ok(Number(await zoom(country)) > Number(initial.country));
    assert.equal(await zoom(clusters), initial.clusters);
    assert.deepEqual(await page.evaluate(() => window.areaQueries), []);

    await filterView.click();
    await page.waitForFunction(() =>
      ['choropleth', 'gps'].every(mode => window.areaQueries.some(call => call.mode === mode && call.bounds))
    );
    const urlFilters = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
    assert.ok(urlFilters().has('bbox'));
    assert.equal(urlFilters().get('country'), 'United Kingdom');
    const clear = button(clusters, 'Clear map viewport location filter');
    await clear.click();
    await page.waitForFunction(() => !new URLSearchParams(location.hash.split('?')[1]).has('bbox'));
    assert.equal(urlFilters().get('country'), 'United Kingdom');
    await readyCountries(country);
    await readyClusters(clusters);

    // Repacking the Board replaces the row elements. Retain the position
    // with the chart ID, without writing it into the saved card.
    await button(page, 'Edit layout').click();
    const layout = page.getByRole('group', { name: 'Layout for Coverage A' });
    await button(layout, 'Move Coverage A up').click();
    await readyCountries(country);
    await filterView.and(page.locator(':enabled')).waitFor();
    await page.reload();
    await readyCountries(country);
    await readyClusters(clusters);
    await filterView.and(page.locator(':disabled')).waitFor();

    for (const card of [country, clusters]) {
      await checkHeader(card);
    }
    await page.setViewportSize({ width: 320, height: 844 });
    for (const card of [country, clusters]) {
      await checkHeader(card);
    }
    assert.deepEqual(errors, []);
  });
}

for (const renderer of ['MapLibre', 'ECharts']) {
  test(`${renderer} hands a zoomed Travel cluster view to Explorer without saving the camera`, async t => {
    const canvas = renderer === 'ECharts';
    const { page, errors } = await mapPage(t, canvas);
    const button = name => page.getByRole('button', { name, exact: true });
    await page.goto(origin + '/#/travel?sample=1&v.map=gps&v.view=49,56,-5,2');
    const ready = () => page.locator('.world-map-card .card-subtitle').filter({ hasText: /\d items? in view/ }).waitFor();
    await ready();
    await clickChartAction(chartCard(page, 'World Photo Coverage'), 'Open World Photo Coverage in Chart Explorer');
    const preview = page.locator('.explorer-preview .world-map-card');
    await preview.waitFor();
    await ready();
    const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
    assert.equal(params.get('e.type'), 'gps_clusters');
    assert.equal(params.get('e.alt.type'), 'world_map');
    assert.equal(params.has('bbox') || params.has('v.view'), false);
    await selectedChartView(preview, 'Clusters').waitFor();
    assert.equal(await page.locator('#exp-metric, #exp-x-dim, #exp-sort, #exp-breakdown').count(), 0);
    assert.equal(await preview.getByRole('button', {
      name: 'Download underlying data as CSV', exact: true, includeHidden: true,
    }).count(), 0);
    const filter = button('Filter catalog to items in current map view');
    await filter.and(page.locator(':enabled')).waitFor();
    await filter.click();
    const [south, north, west, east] = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('bbox').split(',').map(Number);
    assert.ok(south < 52 && north > 52 && west < -1 && east > -1 && east - west < 60, [south, north, west, east]);
    await button('Clear map viewport location filter').click();
    await chooseChartView(preview, 'Countries');
    await (await getChartAction(preview, 'Download underlying data as CSV')).and(page.locator(':enabled')).waitFor();
    await clickChartAction(preview, 'Show underlying data table');
    await page.locator('.explorer-preview table tbody tr').first().waitFor();
    assert.deepEqual(errors, []);
  });
}
