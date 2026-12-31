import { chartCard, clickChartAction } from './browser/chart-toolbar.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { downloadSnapshot } from './browser/catalog-actions.mjs';
import { readBuildVersion } from './build-version.mjs';

const buildVersion = readBuildVersion();
let browser, server, origin, outDir, controlsPath, analyticsPath, sqlPath, wrapperPath;
before(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'lrstat-offline-'));
  // Check the files a static host actually receives, without Vite dev middleware.
  const config = { build: { outDir }, logLevel: 'error' };
  const { output } = await build(config);
  // Locate modules even if Rolldown merges them or changes the chunk name.
  function chunkPath(source) {
    const chunk = output.find(file => file.type === 'chunk' &&
      Object.keys(file.modules).some(id => id.replaceAll('\\', '/').endsWith('/' + source)));
    assert.ok(chunk, `No output chunk for ${source}`);
    return '/' + chunk.fileName;
  }
  controlsPath = chunkPath('src/components/catalogControls.ts');
  analyticsPath = chunkPath('src/lib/duckdbEngine.ts');
  sqlPath = chunkPath('src/lib/sqlQueryBuilder.ts');
  wrapperPath = chunkPath('src/lib/duckdbBrowser.ts');
  server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
});

after(async () => {
  await browser?.close();
  await server?.close();
  if (outDir) await rm(outDir, { recursive: true });
});

async function localPage(t, { hasTouch = false, deviceScaleFactor = 1 } = {}) {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block', hasTouch, deviceScaleFactor });
  // Drain intercepted requests before closing the context. The first
  // visible KPI can arrive while the remaining charts are still loading.
  t.after(async () => {
    try {
      await context.unrouteAll({ behavior: 'wait' });
    } finally {
      await context.close();
    }
  });
  const paths = new Set();
  const blocked = [];
  // Keep one handler in place while failing a chunk and retrying. Removing
  // a page route can race the context handler for an in-flight preload.
  const unavailable = new Set();
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      blocked.push(url.href);
      return route.abort();
    }
    if (unavailable.has(url.pathname)) return route.abort();
    paths.add(url.pathname);
    return route.continue();
  });
  const page = await context.newPage();
  const count = page.locator('.kpi-value').filter({ hasText: /^3,415$/ });
  const button = name => page.getByRole('button', { name, exact: true });
  return { page, count, button, paths, blocked, unavailable };
}

const showcaseSlide = (page, id) => page.locator(`.carousel-slide[data-slide="${id}"]`);
const showcasePicker = page => page.getByRole('combobox', { name: 'Choose a chart question' });
async function showcaseOrder(page) {
  const picker = showcasePicker(page);
  await picker.waitFor();
  return picker.locator('option').evaluateAll(options => options.map(option => option.value));
}
const chooseShowcase = (page, id) => showcasePicker(page).selectOption(id);
const sampleRequests = paths => [...paths].filter(path =>
  [controlsPath, analyticsPath, sqlPath, wrapperPath].includes(path) || /duckdb|\/sample\.lrstat$/.test(path));

function activeSlideIsCentred(tolerance) {
  // A stable scrollbar gutter can occupy part of innerWidth even in
  // headless Chrome. The carousel centres in the remaining page area.
  const content = document.documentElement.getBoundingClientRect();
  const slide = document.querySelector('.carousel-slide[data-active=true]').getBoundingClientRect();
  return Math.abs(slide.left + slide.right - content.left - content.right) / 2 < tolerance;
}

for (const variant of ['eh', 'mvp']) {
  test(`cold ${variant} browser opens, downloads and restores Parquet using only local assets`, async t => {
    const { page, count, button, paths, blocked } = await localPage(t);
    if (variant === 'mvp') {
      // Simulate failed feature detection on the page. The worker still runs
      // the actual MVP module and verifies its extension signatures normally.
      await page.addInitScript(() => { WebAssembly.validate = () => false; });
    }
    const checkOverview = async () => {
      const error = page.locator('.error-banner');
      await count.or(error).first().waitFor();
      assert.deepEqual(blocked, []);
      assert.deepEqual(await error.allTextContents(), []);
      assert.ok(paths.has(wrapperPath));
      for (const engine of ['eh', 'mvp']) {
        const selected = engine === variant;
        assert.equal([...paths].some(path => path.includes(`duckdb-browser-${engine}.worker-`)), selected);
        assert.equal([...paths].some(path => path.includes(`duckdb-${engine}-`) && path.endsWith('.wasm')), selected);
        assert.equal(paths.has(`/assets/duckdb/v1.4.3/wasm_${engine}/parquet.duckdb_extension.wasm`), selected);
      }
    };

    await page.goto(origin);
    await button('Try Sample Catalog').waitFor();
    const source = page.getByRole('contentinfo').getByRole('link', { name: /Source on GitHub/ });
    await source.locator('svg').waitFor();
    assert.equal(await source.getAttribute('href'), 'https://github.com/sidaths/lrstat');
    assert.equal(await source.getAttribute('target'), '_blank');
    assert.match(await source.getAttribute('rel'), /\bnoreferrer\b/);
    assert.deepEqual(sampleRequests(paths), []);
    await button('Try Sample Catalog').click();
    await checkOverview();
    await source.waitFor();
    assert.ok([...paths].some(path => path.endsWith('/sample.lrstat')));
    const download = await downloadSnapshot(page);
    const buffer = await readFile(await download.path());
    assert.deepEqual(buffer, await readFile('public/sample.lrstat'));

    await button('Exit Sample').click();
    await button('More actions').click();
    await page.getByRole('menuitem', { name: /^Import catalog or snapshot/ }).click();
    await page.locator('input[accept*=".lrcat"]').setInputFiles({
      name: download.suggestedFilename(), mimeType: 'application/octet-stream', buffer,
    });
    await checkOverview();
    paths.clear();
    await page.reload();
    await checkOverview();
  });
}

test('the welcome menu switches theme by keyboard before a catalog opens', async t => {
  const { page, button } = await localPage(t);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto(origin);
  // Wait for the cache lookup to finish and release the inert header.
  await button('Try Sample Catalog').waitFor();
  const more = button('More actions');
  await more.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Catalog and workspace actions' });
  await menu.getByRole('menuitem', { name: /^Import catalog or snapshot/ })
    .and(page.locator(':focus')).waitFor();
  assert.deepEqual(await menu.getByRole('group', { name: 'On this device' }).getByRole('menuitem').allTextContents(),
    ['Import catalog or snapshot…']);
  const dark = menu.getByRole('menuitemradio', { name: 'Dark', exact: true });
  await dark.press('Enter');
  await page.locator('html[data-theme="dark"]').waitFor();
  assert.equal(await dark.getAttribute('aria-checked'), 'true');
  await dark.press('Escape');
  await more.and(page.locator(':focus')).waitFor();
});

test('the welcome page introduces catalog actions and keeps capability tiles readable on phones', async t => {
  const { page, button, blocked } = await localPage(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto(origin);
  await page.getByRole('heading', { name: 'From the first shot to the first export' }).waitFor();
  await button('Import .lrcat or Open .lrstat').waitFor();
  await button('Try Sample Catalog').waitFor();
  const storage = page.getByRole('list', { name: 'Catalog processing and storage' });
  const storageItems = storage.getByRole('listitem');
  assert.deepEqual(await storageItems.allTextContents(), [
    'Local & read-only', 'Multi-GB catalogs', 'MB-sized snapshots', 'Optional Google Drive saves',
  ]);
  const previews = page.getByRole('region', { name: 'Interactive chart previews' });
  assert.equal(await previews.getByText(/OpenFreeMap/).count(), 0);
  assert.equal(await page.getByRole('contentinfo').getByRole('link', { name: 'MIT License', exact: true }).count(), 0);
  const features = page.getByRole('region', { name: 'Capabilities' });
  assert.deepEqual(await features.getByRole('heading').allTextContents(), [
    'Custom dashboards', 'Chart Explorer', 'Search & filter', 'Gear & picks',
    'Develop & AI', 'Export history', 'Activity calendar', 'Maps & locations',
    'Metadata cleanup', 'Privacy', 'Open source', 'Portable snapshots',
  ]);
  assert.ok(await features.getByText(/Search ten filter groups/).isVisible());
  const snapshots = features.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'Portable snapshots' }),
  });
  assert.match(await snapshots.innerText(), /\.lrstat.*Google Drive\. Open it on your phone.*\.lrcat\./);
  assert.equal(await features.getByRole('link').count(), 0);
  assert.equal(await features.getByRole('button').count(), 0);
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    for (const [width, columns, trustRows] of [[1200, 4, 1], [800, 2, 1], [640, 2, 2], [390, 1, 2], [320, 1, 2]]) {
      await page.setViewportSize({ width, height: 900 });
      const cards = await features.getByRole('article').evaluateAll(elements =>
        elements.map(el => ({ top: el.offsetTop, align: getComputedStyle(el).textAlign,
          iconLeft: el.querySelector('.welcome-feature-icon').getBoundingClientRect().left,
          headingLeft: el.querySelector('h3').getBoundingClientRect().left })));
      assert.equal(new Set(cards.map(card => card.top)).size, 12 / columns);
      assert.equal(await storageItems.evaluateAll(elements => new Set(elements.map(el => el.offsetTop)).size), trustRows);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (width <= 390) {
        assert.ok(cards.every(card => card.align === 'left' && card.headingLeft > card.iconLeft + 34));
      }
    }
  }
  assert.deepEqual(blocked, []);
});

test('the welcome page defers the catalog controls and analytics code until catalog open', async t => {
  const { page, button, count, paths, unavailable } = await localPage(t);
  await page.goto(origin);
  await page.locator('.carousel-slide[data-active=true] canvas').first().waitFor();
  assert.ok(!paths.has(controlsPath));
  assert.ok(!paths.has(analyticsPath));
  assert.ok(!paths.has(sqlPath));

  const start = button('Try Sample Catalog');
  unavailable.add(controlsPath);
  await start.click();
  await page.getByRole('alert').filter({ hasText: /catalog (controls|analytics)/ }).waitFor();
  assert.ok(!paths.has('/sample.lrstat'));
  assert.equal(page.workers().length, 0);

  unavailable.delete(controlsPath);
  await start.click();
  await count.first().waitFor();
  assert.ok(paths.has(controlsPath));
  assert.ok(paths.has(analyticsPath));
  assert.ok(paths.has(sqlPath));
});

test('a failed analytics download leaves the cached catalog available on reload', async t => {
  const { page, count, blocked, unavailable } = await localPage(t);
  await page.goto(origin);
  await page.locator('.welcome-actions button').first().click();
  await page.locator('input[accept*=".lrcat"]').setInputFiles('public/sample.lrstat');
  await count.first().waitFor();
  unavailable.add(analyticsPath);
  await page.reload();
  await page.getByRole('alert').filter({ hasText: /cached catalog/ }).waitFor();
  assert.equal(page.workers().length, 0);
  unavailable.delete(analyticsPath);
  await page.reload();
  await count.first().waitFor();
  assert.deepEqual(blocked, []);
});

test('a failed wrapper request can be retried before starting any worker', async t => {
  const { page, count, button, blocked, unavailable } = await localPage(t);
  await page.goto(origin);
  const start = button('Try Sample Catalog');
  // The browser can fetch the wrapper both as a preload and through the
  // module graph. Block it for the whole attempt, then restore the route.
  unavailable.add(wrapperPath);
  await start.click();
  await page.getByRole('alert').filter({ hasText: /database code/ }).waitFor();
  assert.ok(!page.workers().some(w => w.url().includes('duckdb-browser-')));
  unavailable.delete(wrapperPath);
  await start.click();
  await count.first().waitFor();
  assert.deepEqual(blocked, []);
});

test('a failed Parquet request releases the worker and allows retry without reloading', async t => {
  const { page, count, button, blocked } = await localPage(t);
  await page.route(`${origin}/**/parquet.duckdb_extension.wasm`, route => route.abort(), { times: 1 });
  await page.goto(origin);
  const start = button('Try Sample Catalog');
  const worker = page.waitForEvent('worker', w => w.url().includes('duckdb-browser-'));
  await start.click();
  await page.getByRole('alert').filter({ hasText: /Parquet/ }).waitFor();
  await start.click();
  await count.first().waitFor();
  assert.ok(!page.workers().includes(await worker));
  assert.deepEqual(blocked, []);
});

test('the question picker shows every preview and only mounts the active chart and its neighbours', async t => {
  const { page, button, paths, blocked } = await localPage(t, { hasTouch: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem('lrstat.perf', '1'));
  await page.goto(origin);
  const track = page.getByRole('group', { name: 'Chart slides' });
  const slots = track.locator('.carousel-slide');
  const picker = showcasePicker(page);
  const order = await showcaseOrder(page);
  assert.deepEqual(await picker.locator('option').evaluateAll(options =>
    options.map(option => [option.value, option.label])), [
    ['hour', 'Shooting hours'],
    ['picks', 'Picks at 50 mm'],
    ['denoise', 'AI Denoise'],
    ['exports', 'Exports by camera'],
    ['countries', 'Country map'],
    ['clusters', 'GPS clusters'],
    ['keywords', 'Keywords on picks'],
    ['yearCamera', 'Camera use by year'],
    ['lenses', 'Lens use vs pick rate'],
    ['focal', 'Focal lengths'],
    ['isoByHour', 'ISO by hour'],
    ['develop', 'Develop & AI by year'],
    ['edits', 'Photos, edits & exports'],
    ['first', 'Time to first export'],
    ['batch', 'Batch adjustments'],
  ]);
  assert.deepEqual(await slots.evaluateAll(slides => slides.map(slide => slide.dataset.slide)), order);
  assert.equal(await page.getByRole('button', { name: /auto-advance/ }).count(), 0);

  async function checkControls(width) {
    const [chooser, chart, prev, next, example] = await Promise.all([
      picker, track, button('Previous chart'), button('Next chart'),
      page.getByRole('link', { name: /^Explore this example/ }),
    ].map(control => control.boundingBox()));
    assert.ok(Math.abs(prev.y + prev.height / 2 - next.y - next.height / 2) < 1);
    assert.ok(chooser.y >= chart.y + chart.height);
    assert.ok(prev.x + prev.width < chooser.x && chooser.x + chooser.width < next.x);
    assert.ok([chooser, prev, next, example].every(box => box.x >= 0 && box.x + box.width <= width));
    const pickerLayout = await picker.evaluate(el => {
      const css = getComputedStyle(el);
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      context.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      const longest = Math.max(...[...el.options].map(option => context.measureText(option.label).width));
      const available = el.clientWidth - parseFloat(css.paddingInlineStart) - parseFloat(css.paddingInlineEnd);
      const caret = el.parentElement.querySelector('.carousel-question-caret');
      return {
        longest, available, appearance: css.appearance,
        caretClicks: getComputedStyle(caret).pointerEvents,
      };
    });
    assert.equal(pickerLayout.appearance, 'none');
    assert.equal(pickerLayout.caretClicks, 'none');
    assert.ok(pickerLayout.longest <= pickerLayout.available, JSON.stringify({ width, ...pickerLayout }));
  }
  async function checkSlide(id) {
    const current = showcaseSlide(page, id);
    await current.locator('canvas, .carousel-chart-wrap table').first().waitFor();
    assert.equal(await current.getAttribute('data-active'), 'true');
    const index = order.indexOf(id);
    const count = order.length;
    const title = await current.locator('h4').innerText();
    assert.equal(await current.getAttribute('aria-label'), `${index + 1} of ${count}: ${title}`);
    assert.equal(await picker.inputValue(), id);
    const mounted = await slots.evaluateAll(slides =>
      slides.filter(slide => slide.querySelector('.chart-host, .gps-map-loading, .carousel-chart-wrap table'))
        .map(slide => slide.dataset.slide));
    assert.deepEqual(mounted.sort(), [order[(index + count - 1) % count], id, order[(index + 1) % count]].sort());
    const offset = await current.evaluate(el => {
      const track = el.parentElement.getBoundingClientRect();
      const slide = el.getBoundingClientRect();
      return Math.abs(slide.left + slide.right - track.left - track.right);
    });
    assert.ok(offset < 4, 'active slide should stay centred');
    const example = page.getByRole('link', { name: 'Explore this example: ' + title, exact: true });
    const href = await example.getAttribute('href');
    const tabs = { yearCamera: 'overview', develop: 'develop', countries: 'travel', clusters: 'travel' };
    assert.ok(href.startsWith(`#/${tabs[id] ?? 'explorer'}?sample=1`));
    if (await current.locator('canvas').count()) {
      await page.waitForFunction(name => window.__lrstatPerf.getReport().spans
        .some(span => span.name === 'chart:setOption:' + name), title);
    }
  }

  await checkSlide('hour');
  assert.equal(await track.evaluate(el => el.getAnimations().length), 0);
  await page.clock.fastForward(5000);
  await checkSlide('hour');
  await track.press('ArrowLeft');
  await checkSlide(order.at(-1));
  await button('Next chart').click();
  await checkSlide('hour');
  // Jump across unmounted slides, then exercise every named question.
  for (const id of [order[Math.floor(order.length / 2)], ...order.slice(1)]) {
    await chooseShowcase(page, id);
    await checkSlide(id);
  }
  await button('Previous chart').click();
  await checkSlide(order.at(-2));
  await track.press('ArrowRight');
  await checkSlide(order.at(-1));
  for (const width of [320, 375, 400, 430, 476, 1200]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(activeSlideIsCentred, 3);
    await checkControls(width);
  }
  await checkSlide(order.at(-1));
  assert.equal(await page.locator('.carousel-position').count(), 0);
  await page.emulateMedia({ forcedColors: 'active' });
  assert.notEqual(await picker.evaluate(el => getComputedStyle(el).appearance), 'none');
  assert.equal(await page.locator('.carousel-question-caret').isVisible(), false);
  assert.deepEqual(sampleRequests(paths), []);
  assert.deepEqual(blocked, []);
});

test('the centred 2× heading stays as sharp as the same text without scaling', async t => {
  const { page, button } = await localPage(t, { deviceScaleFactor: 2 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(origin);
  await button('Pause auto-advance').click();
  await page.locator('.carousel-track').evaluate(async track => {
    await document.fonts.ready;
    const [drift] = track.getAnimations();
    await drift.ready;
    drift.currentTime = 0;
  });

  // Computed scale was already 1 when Chrome softened the rasterised text.
  // Compare horizontal edge contrast to a reference using this browser's
  // own font rendering, with both captures at the same pixel position.
  const slide = showcaseSlide(page, 'hour');
  const titles = slide.locator('.carousel-slide-titles');
  const contrast = async () => page.evaluate(async png => {
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const { width, height } = image;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, width, height);
    let sum = 0;
    for (let i = 4; i < data.length; i += 4) sum += (data[i] - data[i - 4]) ** 2;
    return sum / (width * height);
  }, (await titles.screenshot()).toString('base64'));
  const actual = await contrast();
  await slide.evaluate(el => el.style.setProperty('scale', '1', 'important'));
  const reference = await contrast();
  assert.ok(reference > 0 && actual >= reference * 0.85, `Heading contrast ${actual} vs ${reference}`);
});

test('the GitHub link fits the inline mark and only the icon changes colour on hover and focus', async t => {
  const { page, blocked } = await localPage(t);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto(origin);
  const link = page.getByRole('contentinfo').getByRole('link', { name: /Source on GitHub/ });
  const appearance = () => link.evaluate(el => ({
    fill: getComputedStyle(el.querySelector('path')).fill,
    text: getComputedStyle(el.closest('footer')).color,
    background: getComputedStyle(el).backgroundColor,
    border: getComputedStyle(el).borderStyle,
    size: [el.offsetWidth, el.offsetHeight],
  }));
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    const resting = await appearance();
    assert.equal(resting.fill, resting.text);
    assert.deepEqual(resting.size, [12, 12]);
    assert.equal(resting.background, 'rgba(0, 0, 0, 0)');
    assert.equal(resting.border, 'none');
    await link.hover();
    const hovered = await appearance();
    assert.notEqual(hovered.fill, resting.fill);
    assert.deepEqual(hovered, { ...resting, fill: hovered.fill });
    await page.mouse.move(0, 0);
    assert.deepEqual(await appearance(), resting);
    await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy', exact: true }).focus();
    await page.keyboard.press('Shift+Tab');
    await link.and(page.locator(':focus-visible')).waitFor();
    assert.deepEqual(await appearance(), hovered);
    await link.blur();
  }
  assert.deepEqual(blocked, []);
});

async function checkMobileFooterHierarchy(footer) {
  const layout = await footer.evaluate(el => {
    const credit = el.querySelector('p');
    const meta = el.querySelector('.footer-meta');
    const root = getComputedStyle(document.documentElement);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    function luminance(color) {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const channels = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
      const linear = channels.map(channel => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    }
    // The noise and radial glow blend the canvas and glow colours. Check
    // each foreground against both endpoints, including the strongest glow.
    const backgrounds = ['--bg-canvas', '--bg-glow'].map(name => luminance(root.getPropertyValue(name)));
    const contrast = element => {
      const text = luminance(getComputedStyle(element).color);
      return Math.min(...backgrounds.map(bg => (Math.max(text, bg) + 0.05) / (Math.min(text, bg) + 0.05)));
    };
    return {
      creditSize: getComputedStyle(credit).fontSize,
      metaSize: getComputedStyle(meta).fontSize,
      creditContrast: contrast(credit),
      metaContrast: contrast(meta),
      linkContrasts: Array.from(meta.querySelectorAll('a'), contrast),
      fits: meta.scrollWidth <= meta.clientWidth,
    };
  });
  assert.equal(layout.creditSize, '12px');
  assert.equal(layout.metaSize, '11px');
  assert.ok(layout.creditContrast >= layout.metaContrast * 1.5, JSON.stringify(layout));
  assert.ok(layout.metaContrast >= 4.5 && layout.linkContrasts.every(ratio => ratio >= 4.5), JSON.stringify(layout));
  assert.ok(layout.fits);
}

test('the offline build version has balanced spacing below the footer credit', async t => {
  const { page, blocked } = await localPage(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin);
  const footer = page.getByRole('contentinfo');
  const label = footer.locator('.footer-version');
  const { version, commit } = buildVersion;
  assert.equal(await label.innerText(), version);
  const meta = footer.locator('.footer-meta');
  assert.deepEqual(await meta.locator(':scope > *').allTextContents(), ['Privacy', '·', 'Terms', '·', version]);
  assert.equal(await meta.locator('.footer-sep[aria-hidden="true"]').count(), 2);
  for (const width of [1280, 440, 375, 320]) {
    await page.setViewportSize({ width, height: 720 });
    const layout = await footer.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      const credit = el.querySelector('p').getBoundingClientRect();
      const mark = el.querySelector('.footer-source svg').getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(el.querySelector('.footer-meta'));
      const row = text.getBoundingClientRect();
      return {
        creditTop: credit.top - bounds.top,
        creditFontSize: getComputedStyle(el.querySelector('p')).fontSize,
        metaFontSize: getComputedStyle(el.querySelector('.footer-meta')).fontSize,
        gapAbove: row.top - mark.bottom,
        gapBelow: bounds.bottom - row.bottom,
        centreOffset: (row.left + row.right - bounds.left - bounds.right) / 2,
        fits: row.top >= credit.bottom && row.bottom <= bounds.bottom && el.scrollWidth <= el.clientWidth,
      };
    });
    assert.equal(layout.creditTop, 24);
    assert.equal(layout.creditFontSize, width > 640 ? '13px' : '12px');
    assert.equal(layout.metaFontSize, width > 640 ? '12px' : '11px');
    assert.ok(Math.abs(layout.gapAbove - layout.gapBelow) <= 2, JSON.stringify(layout));
    assert.ok(Math.abs(layout.centreOffset) < 1);
    assert.ok(layout.fits);
  }
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    for (const width of [320, 440]) {
      await page.setViewportSize({ width, height: 720 });
      await checkMobileFooterHierarchy(footer);
    }
  }
  await page.setViewportSize({ width: 320, height: 720 });
  const link = label.getByRole('link');
  if (commit) {
    assert.equal(await link.getAttribute('href'), `https://github.com/sidaths/lrstat/commit/${commit}`);
    assert.equal(await link.getAttribute('title'), `Commit ${commit}`);
    const colour = () => link.evaluate(el => getComputedStyle(el).color);
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      const resting = await colour();
      await link.hover();
      const hover = await colour();
      assert.notEqual(hover, resting);
      await page.mouse.move(0, 0);
      assert.equal(await colour(), resting);
      await footer.getByRole('link', { name: /Source on GitHub/ }).focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      assert.equal(await colour(), hover);
      await link.blur();
      await page.emulateMedia({ contrast: 'more' });
      assert.equal(await colour(), await page.locator('body').evaluate(el => getComputedStyle(el).color));
      await page.emulateMedia({ contrast: 'no-preference' });
    }
  } else {
    assert.equal(await link.count(), 0);
  }
  const privacy = footer.getByRole('link', { name: 'Privacy', exact: true });
  assert.equal(await privacy.getAttribute('href'), 'privacy.html');
  assert.equal(await privacy.getAttribute('target'), '_blank');
  const privacyResting = await privacy.evaluate(el => getComputedStyle(el).color);
  await privacy.hover();
  assert.notEqual(await privacy.evaluate(el => getComputedStyle(el).color), privacyResting);
  const terms = footer.getByRole('link', { name: 'Terms', exact: true });
  assert.equal(await terms.getAttribute('href'), 'terms.html');
  assert.equal(await terms.getAttribute('target'), '_blank');
  const termsResting = await terms.evaluate(el => getComputedStyle(el).color);
  await terms.hover();
  assert.notEqual(await terms.evaluate(el => getComputedStyle(el).color), termsResting);
  await page.mouse.move(0, 0);
  await label.evaluate(el => {
    (el.querySelector('a') ?? el).textContent = 'v12.34.56+12345-dev';
  });
  assert.equal(await meta.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  assert.deepEqual(blocked, []);
});

test('the standalone legal pages use the same short footer labels and credit', async t => {
  const { page, blocked } = await localPage(t);
  for (const [path, heading] of [
    ['/privacy.html', 'Privacy Policy for LRStat'],
    ['/terms.html', 'Terms of Service for LRStat'],
  ]) {
    await page.goto(origin + path);
    assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), heading);
    const footer = page.getByRole('contentinfo');
    const meta = footer.locator('.footer-meta');
    assert.deepEqual(await meta.locator(':scope > *').allTextContents(), ['Privacy', '·', 'Terms']);
    assert.equal(await meta.locator('.footer-sep[aria-hidden="true"]').count(), 1);
    const source = footer.getByRole('link', { name: /Source on GitHub/ });
    assert.equal(await source.getAttribute('href'), 'https://github.com/sidaths/lrstat');
    for (const [name, href] of [['Privacy', 'privacy.html'], ['Terms', 'terms.html']]) {
      assert.equal(await footer.getByRole('link', { name, exact: true }).getAttribute('href'), href);
    }
    if (path === '/terms.html') {
      assert.ok(await page.getByRole('main').getByRole('link', { name: 'MIT License', exact: true }).isVisible());
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    assert.equal(await footer.locator('p').evaluate(el => getComputedStyle(el).fontSize), '13px');
    assert.equal(await meta.evaluate(el => getComputedStyle(el).fontSize), '10px');
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      for (const width of [320, 440]) {
        await page.setViewportSize({ width, height: 720 });
        await checkMobileFooterHierarchy(footer);
      }
      const privacy = footer.getByRole('link', { name: 'Privacy', exact: true });
      const resting = await privacy.evaluate(el => getComputedStyle(el).color);
      await privacy.hover();
      const hovered = await privacy.evaluate(el => getComputedStyle(el).color);
      assert.notEqual(hovered, resting);
      await checkMobileFooterHierarchy(footer);
      await page.mouse.move(0, 0);
      await source.focus();
      await page.keyboard.press('Tab');
      await privacy.and(page.locator(':focus-visible')).waitFor();
      assert.equal(await privacy.evaluate(el => getComputedStyle(el).color), hovered);
      assert.equal(await privacy.evaluate(el => getComputedStyle(el).textDecorationLine), 'underline');
      await privacy.blur();
      await page.emulateMedia({ contrast: 'more' });
      assert.equal(await meta.evaluate(el => getComputedStyle(el).color),
        await page.locator('body').evaluate(el => getComputedStyle(el).color));
      await page.emulateMedia({ contrast: 'no-preference' });
    }
  }
  assert.deepEqual(blocked, []);
});

test('keyboard users can inspect the Canon and Sony focal medians without loading the sample', async t => {
  const { page, paths } = await localPage(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin);
  await chooseShowcase(page, 'focal');
  const slide = showcaseSlide(page, 'focal');
  const chart = slide.locator('.chart-host');
  await chart.locator('canvas').first().waitFor();
  assert.equal(await chart.getAttribute('tabindex'), '0');
  await chart.focus();
  const labels = [];
  for (let i = 0; i < 3; i++) {
    await chart.press('ArrowDown');
    labels.push(await slide.getByRole('status').innerText());
  }
  assert.equal(new Set(labels).size, 2);
  assert.equal(labels[0], labels[2]);
  for (const [name, value] of [['Canon EOS 5D Mark IV', 50], ['Sony α7R III', 35]]) {
    assert.ok(labels.some(label => label.includes(name) && label.includes(`${value} mm`)), name);
  }
  assert.deepEqual(sampleRequests(paths), []);
});

async function autoplayPage(t) {
  const { page, button } = await localPage(t);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(origin);
  const track = page.locator('.carousel-track');
  const active = track.locator('.carousel-slide[data-active=true]');
  await active.locator('canvas').first().waitFor();
  await track.evaluate(el => el.scrollIntoView({ block: 'center' }));

  // A drifting target never becomes stable enough for locator.hover().
  async function pointAt(target) {
    const box = await target.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  }
  async function advanceTo(id) {
    // Seek and subscribe in one frame. Leave the hand-off, fast scroll
    // and settling to Chrome, with a deadline even if finish never fires.
    const handoff = await page.waitForFunction(() => {
      const el = document.querySelector('.carousel-track');
      const [drift] = el.getAnimations();
      if (el.style.scrollSnapType || drift?.playState !== 'running' || drift.pending) return false;
      const slide = el.querySelector('[data-active=true]');
      drift.currentTime = drift.effect.getTiming().duration - 100;
      const left = slide.getBoundingClientRect().left;
      const result = {};
      drift.addEventListener('finish', () => {
        result.jump = slide.getBoundingClientRect().left - left;
      }, { once: true });
      drift.addEventListener('cancel', () => { result.cancelled = true; }, { once: true });
      return result;
    }, undefined, { timeout: 2500 });
    await page.waitForFunction(result => result.cancelled || 'jump' in result, handoff, { timeout: 2500 });
    const { jump } = await handoff.jsonValue();
    assert.notEqual(jump, undefined, 'Autoplay cancelled before hand-off');
    assert.ok(Math.abs(jump) < 3, `Drift jumped ${jump}px on hand-off to scrolling`);
    await page.waitForFunction(expected => {
      const track = document.querySelector('.carousel-track');
      return !track.style.scrollSnapType &&
        track.querySelector('.carousel-slide[data-active=true]')?.getAttribute('data-slide') === expected;
    }, id, { timeout: 2500 });
  }
  return { page, button, active, track, pointAt, advanceTo };
}

test('welcome autoplay freezes the drift on the live chart and resumes from that position', async t => {
  const { page, active, track, pointAt, advanceTo } = await autoplayPage(t);
  const label = page.getByRole('img', { name: 'Preview paused' });
  const [, second, third] = await showcaseOrder(page);
  const drift = await page.waitForFunction(() => {
    const [animation] = document.querySelector('.carousel-track').getAnimations();
    return animation?.playState === 'running' && !animation.pending && animation;
  });
  const sample = () => active.evaluate((slide, animation) => ({
    left: slide.getBoundingClientRect().left, time: animation.currentTime, frame: document.timeline.currentTime,
  }), drift);
  const waitForMovement = time => page.waitForFunction(({ drift, time }) => {
    if (drift.playState === 'idle') throw new Error('Drift was cancelled');
    return drift.currentTime >= time + 250;
  }, { drift, time }, { timeout: 2500 });
  const start = await sample();
  await waitForMovement(start.time);
  const moving = await sample();
  // Keep the same speed bounds even when Chrome skips a few frames.
  const distance = (start.left - moving.left) * 650 / (moving.frame - start.frame);
  assert.ok(distance > 1 && distance < 15, 'the active slide should drift slowly left');
  const chartBox = await active.locator('.carousel-chart-wrap').boundingBox();
  await pointAt(active.locator('.carousel-chart-wrap'));
  await label.waitFor({ timeout: 1500 });
  const badgeBox = await label.boundingBox();
  assert.ok(badgeBox.y + badgeBox.height < chartBox.y);
  assert.equal(await label.evaluate(el => Boolean(el.closest('.carousel-slide[data-active=true]'))), true);
  const pausedChart = await active.locator('.carousel-chart-wrap').boundingBox();
  assert.equal(pausedChart.y, chartBox.y);
  assert.equal(pausedChart.height, chartBox.height);
  await page.waitForFunction(drift => drift.playState === 'paused' && !drift.pending, drift);
  const stopped = await sample();
  // The page timeline advances while this animation stays frozen.
  await page.waitForFunction(frame => document.timeline.currentTime >= frame + 400, stopped.frame);
  const paused = await sample();
  assert.equal(paused.time, stopped.time);
  assert.ok(Math.abs(paused.left - stopped.left) < 1);
  assert.equal(await track.evaluate((el, animation) => el.getAnimations()[0] === animation, drift), true);
  await pointAt(active.locator('h4'));
  await label.waitFor({ state: 'hidden' });
  await waitForMovement(stopped.time);
  assert.ok((await sample()).left < stopped.left - 1, 'leaving the chart must continue the same drift');
  await advanceTo(second);

  const chart = await active.locator('.carousel-chart-wrap').boundingBox();
  await page.mouse.move(chart.x - 100, chart.y + chart.height / 2);
  assert.equal(await page.locator('.carousel-slide[data-active=false]:hover').count(), 1);
  await advanceTo(third);
});

test('welcome autoplay waits offscreen and pauses during focus or after a manual choice', async t => {
  const { page, button, active, track, advanceTo } = await autoplayPage(t);
  const order = await showcaseOrder(page);
  const playState = expected => page.waitForFunction(state => {
    const [animation] = document.querySelector('.carousel-track').getAnimations();
    return animation?.playState === state && !animation.pending;
  }, expected);
  const originalViewport = page.viewportSize();
  await page.setViewportSize({ width: originalViewport.width, height: 260 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await playState('paused');
  assert.equal(await active.getAttribute('data-slide'), 'hour');
  await page.setViewportSize(originalViewport);
  await track.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await playState('running');

  const explore = page.getByRole('link', { name: /^Explore this example/ });
  await explore.focus();
  await playState('paused');
  await track.focus();
  await playState('running');
  await advanceTo(order[1]);

  const picker = showcasePicker(page);
  await picker.focus();
  await playState('paused');
  await chooseShowcase(page, order[2]);
  await track.focus();
  await playState('paused');
  assert.equal(await active.getAttribute('data-slide'), order[2]);
  assert.equal(await button('Pause auto-advance').getAttribute('aria-pressed'), 'false');
  await button('Pause auto-advance').click();
  await button('Resume auto-advance').click();
  await advanceTo(order[3]);

  await button('Next chart').click();
  await playState('paused');
  assert.equal(await active.getAttribute('data-slide'), order[4]);
  await button('Pause auto-advance').click();
  await button('Resume auto-advance').click();
  await advanceTo(order[5]);
  await button('Pause auto-advance').click();
  await playState('paused');
});

async function idleCarousel(t) {
  const { page, button } = await localPage(t);
  const time = new Date('2026-01-01T12:00Z');
  await page.clock.install({ time });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(origin);
  const track = page.getByRole('group', { name: 'Chart slides' });
  await showcaseSlide(page, 'hour').locator('canvas').waitFor();
  await track.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const playState = expected => page.waitForFunction(state => {
    const [animation] = document.querySelector('.carousel-track').getAnimations();
    return animation?.playState === state && !animation.pending;
  }, expected);
  await playState('running');
  await page.clock.pauseAt(new Date(time.getTime() + 60_000));
  const settle = (duration = 500) => page.clock.runFor(duration);
  return { page, button, track, playState, settle };
}

test('welcome resumes after three idle minutes following a choice and resets on real input', async t => {
  const { page, button, track, playState, settle } = await idleCarousel(t);
  await chooseShowcase(page, 'batch');
  await settle();
  await playState('paused');
  await page.clock.fastForward(179_000);
  await playState('paused');
  await track.press('Shift');
  await page.clock.fastForward(179_000);
  await playState('paused');
  await page.clock.fastForward(1_050);
  await playState('running');
  assert.equal(await button('Pause auto-advance').getAttribute('aria-pressed'), 'false');
  assert.equal(await showcasePicker(page).inputValue(), 'batch');
});

test('welcome preserves keyboard focus when autoplay resumes after idle time', async t => {
  const { page, track, playState, settle } = await idleCarousel(t);
  const order = await showcaseOrder(page);
  const picker = showcasePicker(page);
  const focused = locator => locator.evaluate(el => el === document.activeElement);

  async function advanceTo(id) {
    await track.evaluate(el => new Promise(resolve => {
      const [drift] = el.getAnimations();
      drift.addEventListener('finish', () => resolve(), { once: true });
      drift.finish();
    }));
    await settle();
    assertCarouselSettled(await readCarouselFrame(track), id, order);
    await playState('running');
  }

  await chooseShowcase(page, 'batch');
  await settle();
  const measure = showcaseSlide(page, 'batch').getByRole('checkbox', { name: 'Include likely batches' });
  await measure.evaluate(el => el.focus({ preventScroll: true }));
  await page.clock.fastForward(179_000);
  await playState('paused');
  assert.equal(await focused(measure), true);
  await page.clock.fastForward(1_050);
  await playState('running');
  await advanceTo('hour');
  assert.equal(await focused(track), true, 'Focus should leave the outgoing chart for the carousel track');

  await picker.focus();
  await playState('paused');
  await page.clock.fastForward(180_050);
  await playState('running');
  await advanceTo('picks');
  assert.equal(await focused(picker), true);

  const sample = page.getByRole('button', { name: 'Try Sample Catalog', exact: true });
  await sample.evaluate(el => el.focus({ preventScroll: true }));
  await advanceTo('denoise');
  assert.equal(await focused(sample), true);
});

test('welcome resumes under a stationary pointer and pauses again on movement', async t => {
  const { page, playState } = await idleCarousel(t);
  const label = page.getByRole('img', { name: 'Preview paused' });
  const { x, y, width, height } = await showcaseSlide(page, 'hour').locator('.carousel-chart-wrap').boundingBox();
  const inside = [x + width / 2, y + height / 2];
  await page.mouse.move(...inside);
  await playState('paused');
  await label.waitFor();
  await page.clock.fastForward(179_000);
  await page.mouse.move(inside[0] + 4, inside[1]);
  await page.clock.fastForward(179_000);
  await playState('paused');
  await page.clock.fastForward(1_050);
  await playState('running');
  await label.waitFor({ state: 'hidden' });
  await page.mouse.move(inside[0] + 8, inside[1]);
  await playState('paused');
});

test('welcome drops an idle hold offscreen and still respects reduced motion', async t => {
  const { page, button, track, playState, settle } = await idleCarousel(t);
  await chooseShowcase(page, 'batch');
  await settle();
  await playState('paused');
  const original = page.viewportSize();
  await page.setViewportSize({ width: original.width, height: 260 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.clock.fastForward(181_000);
  await playState('paused');
  assert.equal(await showcasePicker(page).inputValue(), 'batch');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button('Pause auto-advance').waitFor({ state: 'hidden' });
  await page.setViewportSize(original);
  await track.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await page.clock.fastForward(5_000);
  assert.equal(await track.evaluate(el => el.getAnimations().length), 0);
  assert.equal(await showcasePicker(page).inputValue(), 'batch');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await playState('running');
});

test('the welcome pause button latches during a temporary hold and resumes explicitly', async t => {
  const { page, button, track, playState } = await idleCarousel(t);
  // Native scrollend can schedule further frames after a virtual clock step.
  // Let the clock run during navigation and fast-forward only the idle hold.
  await page.clock.resume();
  async function settleOn(id) {
    await page.waitForFunction(expected => {
      const track = document.querySelector('.carousel-track');
      const slide = track.querySelector('[data-active=true]');
      if (slide?.dataset.slide !== expected || track.style.scrollSnapType || track.style.overflowX) return false;
      const viewport = track.getBoundingClientRect();
      const card = slide.getBoundingClientRect();
      return Math.abs((card.left + card.right - viewport.left - viewport.right) / 2) < 3;
    }, id, { timeout: 3000 });
  }

  // Activate the in-card control without scrolling the carousel.
  async function activate(control) {
    await control.evaluate(el => el.focus({ preventScroll: true }));
    await control.and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Enter');
  }

  await chooseShowcase(page, 'exports');
  await settleOn('exports');
  await playState('paused');
  await activate(button('Pause auto-advance'));
  assert.equal(await button('Resume auto-advance').getAttribute('aria-pressed'), 'true');
  const measure = showcaseSlide(page, 'exports').getByRole('group', { name: 'Camera export measure' });
  const rate = measure.getByRole('button', { name: 'Export rate' });
  await activate(rate);
  assert.equal(await rate.getAttribute('aria-pressed'), 'true');

  await chooseShowcase(page, 'batch');
  await settleOn('batch');
  await track.evaluate(el => el.focus({ preventScroll: true }));
  await page.clock.fastForward(181_000);
  await playState('paused');
  assert.equal(await button('Resume auto-advance').getAttribute('aria-pressed'), 'true');
  await activate(button('Resume auto-advance'));
  await playState('running');
  assert.equal(await button('Pause auto-advance').getAttribute('aria-pressed'), 'false');
});

test('welcome waits to resume while its native question picker is open', async t => {
  const { page, playState } = await idleCarousel(t);
  const picker = showcasePicker(page);
  await picker.focus();
  await playState('paused');

  // Native picker open/close is browser chrome and is not stable under the
  // test clock. Simulate only that signal while testing the app's idle deadline.
  const close = await picker.evaluateHandle(el => {
    const matches = el.matches.bind(el);
    el.matches = selector => selector === ':open' || matches(selector);
    return () => { delete el.matches; };
  });
  try {
    await page.clock.fastForward(181_000);
    await playState('paused');
    await close.evaluate(restore => restore());
    await page.clock.fastForward(600);
    await playState('running');
    assert.equal(await picker.evaluate(el => el === document.activeElement), true);
  } finally {
    await close.evaluate(restore => restore());
    await close.dispose();
  }
});

test('swiping a preview on a phone selects the next question and pauses rotation', async t => {
  const { page, button } = await localPage(t, { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 720 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(origin);
  const track = page.getByRole('group', { name: 'Chart slides' });
  const [, next] = await showcaseOrder(page);
  await track.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const header = track.locator('[data-active=true] .carousel-slide-header');
  const { y } = await header.boundingBox();
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 340, y: y + 10 }] });
    for (let x = 300; x >= 60; x -= 40) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + 10 }] });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await session.detach();
  }
  await showcaseSlide(page, next).and(track.locator('[data-active=true]')).waitFor();
  await page.getByRole('img', { name: 'Preview paused' }).waitFor();
  assert.equal(await button('Pause auto-advance').getAttribute('aria-pressed'), 'false');
  assert.equal(await showcasePicker(page).inputValue(), next);
});

async function readCarouselFrame(track) {
  return track.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    const cards = [...el.querySelectorAll('.carousel-slide')].map(slide => {
      const rect = slide.getBoundingClientRect();
      const plot = slide.querySelector('canvas, .carousel-chart-wrap table');
      return {
        id: slide.dataset.slide,
        position: (rect.left + rect.right - bounds.left - bounds.right) / 2,
        shown: rect.left < bounds.right - 12 && rect.right > bounds.left + 12,
        mounted: Boolean(plot),
        preserved: plot?.dataset.testOriginalChart === 'true',
      };
    });
    const visible = cards.filter(card => card.shown).sort((a, b) => a.position - b.position);
    return {
      moving: el.style.scrollSnapType === 'none',
      active: el.querySelector('[data-active=true]').dataset.slide,
      nearest: visible.reduce((a, b) => Math.abs(a.position) < Math.abs(b.position) ? a : b).id,
      mounted: cards.filter(card => card.mounted).map(card => card.id).sort(),
      visible,
    };
  });
}

async function rollingTour(t, width) {
  const { page, button, paths } = await localPage(t);
  const start = new Date('2026-01-01T12:00Z');
  await page.clock.install({ time: start });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width, height: 820 });
  await page.goto(origin);
  const track = page.getByRole('group', { name: 'Chart slides' });
  await showcaseSlide(page, 'hour').locator('canvas').waitFor();
  await button('Pause auto-advance').click();
  await page.clock.pauseAt(new Date(start.getTime() + 60_000));
  return { page, track, paths, order: await showcaseOrder(page) };
}

function assertRealNeighbours(frame, order) {
  assert.ok(frame.visible.every(card => card.mounted), JSON.stringify(frame.visible));
  for (let i = 1; i < frame.visible.length; i++) {
    const prev = order.indexOf(frame.visible[i - 1].id);
    assert.equal(frame.visible[i].id, order[(prev + 1) % order.length]);
  }
}

function assertCarouselSettled(frame, id, order) {
  assert.equal(frame.active, id);
  assert.equal(frame.moving, false);
  assert.ok(Math.abs(frame.visible.find(card => card.id === id).position) < 3);
  assertRealNeighbours(frame, order);
  const index = order.indexOf(id);
  assert.deepEqual(frame.mounted, [order[(index - 1 + order.length) % order.length], id,
    order[(index + 1) % order.length]].sort());
}

for (const width of [320, 1280]) {
  test(`the longest picker route rolls through the real intervening charts at ${width}px`, async t => {
    const { page, track, paths, order } = await rollingTour(t, width);
    await track.evaluate(el => {
      el.querySelectorAll('canvas, .carousel-chart-wrap table').forEach(plot => { plot.dataset.testOriginalChart = 'true'; });
    });
    const before = await readCarouselFrame(track);
    await chooseShowcase(page, 'yearCamera');
    await Promise.all(['countries', 'clusters'].map(id => showcaseSlide(page, id).locator('canvas').first().waitFor()));

    const start = await readCarouselFrame(track);
    assert.ok(start.moving);
    assert.deepEqual(start.mounted, ['batch', ...order.slice(0, 9)].sort());
    assert.deepEqual(start.visible.map(card => card.id), before.visible.map(card => card.id));
    for (const card of before.visible) {
      const current = start.visible.find(item => item.id === card.id);
      assert.ok(current.preserved && Math.abs(current.position - card.position) < 3, JSON.stringify({ card, current }));
    }

    const centered = [start.nearest];
    let previous = start;
    for (let frame = 0; frame < 20; frame++) {
      await page.clock.runFor(64);
      const current = await readCarouselFrame(track);
      assertRealNeighbours(current, order);
      if (previous.nearest !== current.nearest) centered.push(current.nearest);
      // Fixtures sample adjacent frames in the move, including the reanchor
      // at the destination. The common panels should keep moving left.
      for (const card of current.visible) {
        const prior = previous.visible.find(item => item.id === card.id);
        if (prior) assert.ok(card.position <= prior.position + 3, JSON.stringify({ card, prior }));
      }
      previous = current;
    }
    assert.deepEqual(centered, order.slice(0, 8));
    assertCarouselSettled(previous, 'yearCamera', order);
    assert.equal([...paths].filter(path => path.includes('countries-110m')).length, 1);
    assert.deepEqual(sampleRequests(paths), []);
  });
}

test('retargeting a roll across the seam leaves the visible charts in place', async t => {
  const { page, track, paths, order } = await rollingTour(t, 1280);
  await chooseShowcase(page, 'focal');
  const start = await readCarouselFrame(track);
  assert.ok(start.moving);
  assert.deepEqual(start.mounted, ['picks', 'hour', ...order.slice(8)].sort());
  assertRealNeighbours(start, order);
  await page.clock.runFor(420);
  const before = await readCarouselFrame(track);
  assert.ok(before.moving && before.nearest !== 'hour' && before.nearest !== 'focal');
  assertRealNeighbours(before, order);
  await track.evaluate(el => {
    el.querySelectorAll('canvas, .carousel-chart-wrap table').forEach(plot => { plot.dataset.testOriginalChart = 'true'; });
  });

  await chooseShowcase(page, 'picks');
  const reversed = await readCarouselFrame(track);
  assert.ok(reversed.moving);
  assert.equal(reversed.nearest, before.nearest);
  assert.deepEqual(reversed.visible.map(card => card.id), before.visible.map(card => card.id));
  for (const card of before.visible) {
    const current = reversed.visible.find(item => item.id === card.id);
    assert.ok(current.preserved && Math.abs(current.position - card.position) < 3);
  }
  const centered = [reversed.nearest];
  for (let frame = 0; frame < 16; frame++) {
    await page.clock.runFor(64);
    const current = await readCarouselFrame(track);
    assertRealNeighbours(current, order);
    if (centered.at(-1) !== current.nearest) centered.push(current.nearest);
  }
  const from = order.indexOf(reversed.nearest);
  assert.deepEqual(centered, [...order.slice(from), 'hour', 'picks']);
  assertCarouselSettled(await readCarouselFrame(track), 'picks', order);

  await track.press('ArrowRight');
  await page.clock.runFor(500);
  assertCarouselSettled(await readCarouselFrame(track), 'denoise', order);

  await chooseShowcase(page, 'edits');
  await page.clock.runFor(100);
  assert.equal((await readCarouselFrame(track)).moving, true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Resume auto-advance' }).waitFor({ state: 'hidden' });
  await page.clock.runFor(64);
  assertCarouselSettled(await readCarouselFrame(track), 'edits', order);
  assert.deepEqual([...paths].filter(path => path.includes('countries-')), []);
  assert.deepEqual(sampleRequests(paths), []);
});

test('rapid arrow presses keep the visible charts mounted during a transition', async t => {
  const { page, button } = await localPage(t);
  await page.clock.install({ time: new Date('2026-01-01T12:00Z') });
  await page.goto(origin);
  const track = page.locator('.carousel-track');
  await track.locator('canvas').first().waitFor();
  const order = await showcaseOrder(page);
  await button('Pause auto-advance').click();
  await track.focus();
  await page.clock.pauseAt(new Date('2026-01-01T12:01Z'));
  // Hold animation frames at the starting position while sending two keys.
  for (let step = 0; step < 2; step++) {
    await page.keyboard.press('ArrowLeft');
    const empty = await track.locator('.carousel-slide').evaluateAll(slides =>
      slides.filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.right > 50 && rect.left < innerWidth - 50 &&
          !el.querySelector('canvas, .carousel-chart-wrap table');
      }).map(el => el.getAttribute('data-slide')));
    assert.deepEqual(empty, []);
  }
  await page.clock.runFor(500);
  assert.equal(await showcaseSlide(page, order.at(-2)).getAttribute('data-active'), 'true');
  assert.equal(await track.locator('.carousel-slide:has(:is(canvas, .carousel-chart-wrap table))').count(), 3);
});

test('a cold link to Explorer loads the calendar renderer and exports its chart', async t => {
  const { page, blocked } = await localPage(t);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/#/explorer?sample=1&e.type=calendar&e.period=2024-12');
  const calendar = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  await calendar.locator('.activity-calendar-days button strong').first().waitFor();
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    clickChartAction(calendar, 'Save Activity Calendar screenshot as PNG'),
  ]);
  assert.equal(png.suggestedFilename(), 'lrstat-calendar-captures-2024-12.png');
  assert.ok((await readFile(await png.path())).length > 5000);
  assert.deepEqual(blocked, []);
  assert.deepEqual(errors, []);
});

test('both welcome maps share a small atlas and leave detailed geometry for Travel', async t => {
  const { page, count, button, paths, blocked } = await localPage(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  const previews = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => {
    if (r.url().includes('countries-110m')) previews.push(r.url());
  });
  // Exercise the detailed ECharts fallback in the same page as the previews.
  await page.addInitScript(() => {
    localStorage.setItem('lrstat.perf', '1');
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type.includes('webgl') ? null : getContext.call(this, type, ...args);
    };
  });
  const drawn = title => page.waitForFunction(name =>
    window.__lrstatPerf.getReport().spans.some(s => s.name === 'chart:setOption:' + name), title);
  await page.goto(origin);
  await showcaseSlide(page, 'hour').locator('canvas').first().waitFor();
  assert.deepEqual([...paths].filter(path => path.includes('countries-')), []);
  const countries = showcaseSlide(page, 'countries');
  const clusters = showcaseSlide(page, 'clusters');
  // Approach from the clusters side, so the atlas is fetched with the country map unmounted.
  const order = await showcaseOrder(page);
  const afterClusters = order[(order.indexOf('clusters') + 1) % order.length];
  await chooseShowcase(page, afterClusters);
  await drawn(await clusters.locator('h4').innerText());
  assert.equal(await countries.locator('canvas').count(), 0);
  assert.equal(previews.length, 1);
  await chooseShowcase(page, 'clusters');
  await clusters.locator('canvas').first().waitFor();
  await chooseShowcase(page, 'countries');
  await drawn(await countries.locator('h4').innerText());
  await chooseShowcase(page, 'hour');
  await countries.locator('canvas').first().waitFor({ state: 'detached' });
  await chooseShowcase(page, 'countries');
  await countries.locator('canvas').first().waitFor();
  assert.equal(previews.length, 1);
  assert.deepEqual([...paths].filter(path => /countries-10m|worldMapWorker|maplibre/i.test(path)), []);
  assert.deepEqual(sampleRequests(paths), []);

  await button('Try Sample Catalog').click();
  await count.first().waitFor();
  await page.getByRole('link', { name: /Travel/ }).click();
  await drawn('World Photo Coverage');
  assert.ok([...paths].some(path => path.includes('countries-10m')));
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    clickChartAction(chartCard(page, 'World Photo Coverage'), 'Save World Photo Coverage screenshot as PNG'),
  ]);
  assert.ok((await readFile(await png.path())).length > 5000);
  assert.deepEqual(blocked, []);
  assert.deepEqual(errors, []);
});

test('both maps recover from a failed preview atlas without opening a catalogue', async t => {
  const { page, paths } = await localPage(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const previews = [];
  page.on('request', request => {
    if (request.url().includes('countries-110m')) previews.push(request.url());
  });
  await page.route('**/countries-110m-*.json', route => route.abort(), { times: 1 });
  await page.goto(origin);
  const maps = ['countries', 'clusters'].map(id => showcaseSlide(page, id));
  await chooseShowcase(page, 'countries');
  await Promise.all(maps.map(map => map.getByText('Map preview unavailable').waitFor()));
  assert.equal(previews.length, 1);
  // Both previews stay mounted while switching between them, and retry together.
  await chooseShowcase(page, 'clusters');
  await Promise.all(maps.map(map => map.locator('canvas').first().waitFor()));
  assert.equal(previews.length, 2);
  assert.deepEqual(sampleRequests(paths), []);
});

test('resizing mid-transition keeps the selected slide in view', async t => {
  const { page, button } = await localPage(t);
  await page.clock.install({ time: new Date('2026-01-01T12:00Z') });
  await page.goto(origin);
  const track = page.locator('.carousel-track');
  await button('Pause auto-advance').click();
  const order = await showcaseOrder(page);
  await chooseShowcase(page, order.at(-3));
  await page.clock.runFor(1000);
  assertCarouselSettled(await readCarouselFrame(track), order.at(-3), order);
  await track.focus();
  await page.clock.pauseAt(new Date('2026-01-01T12:01Z'));
  await page.keyboard.press('ArrowRight');
  await page.clock.runFor(75);
  await page.setViewportSize({ width: 390, height: 800 });
  // Let native ResizeObserver deliver the new dimensions before the next frame.
  await page.evaluate(() => new Promise(resolve => {
    const observer = new ResizeObserver(() => { observer.disconnect(); resolve(); });
    observer.observe(document.querySelector('.carousel-track'));
  }));
  await page.clock.runFor(500);
  const current = showcaseSlide(page, order.at(-2));
  assert.equal(await current.getAttribute('data-active'), 'true');
  assert.ok(await page.evaluate(activeSlideIsCentred, 3));
});
