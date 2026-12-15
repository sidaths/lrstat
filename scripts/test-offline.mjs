import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';

let browser, server, origin, outDir;
before(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'lrstat-offline-'));
  // Check the files a static host actually receives, without Vite dev middleware.
  const config = { build: { outDir }, logLevel: 'error' };
  await build(config);
  server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
});

after(async () => {
  await browser?.close();
  await server?.close();
  if (outDir) await rm(outDir, { recursive: true });
});

async function localPage(t) {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
  t.after(() => context.close());
  const paths = new Set();
  const blocked = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      blocked.push(url.href);
      return route.abort();
    }
    paths.add(url.pathname);
    return route.continue();
  });
  const page = await context.newPage();
  const count = page.locator('.kpi-value').filter({ hasText: /^3,415$/ });
  const button = name => page.getByRole('button', { name, exact: true });
  return { page, count, button, paths, blocked };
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
      assert.ok([...paths].some(path => path.includes('/vendor-duckdb-')));
      for (const engine of ['eh', 'mvp']) {
        const selected = engine === variant;
        assert.equal([...paths].some(path => path.includes(`duckdb-browser-${engine}.worker-`)), selected);
        assert.equal([...paths].some(path => path.includes(`duckdb-${engine}-`) && path.endsWith('.wasm')), selected);
        assert.equal(paths.has(`/assets/duckdb/v1.4.3/wasm_${engine}/parquet.duckdb_extension.wasm`), selected);
      }
    };

    await page.goto(origin);
    await button('Try Sample Catalog').waitFor();
    assert.deepEqual([...paths].filter(path => path.includes('duckdb')), []);
    await button('Try Sample Catalog').click();
    await checkOverview();
    const downloading = page.waitForEvent('download');
    await button('Download .lrstat snapshot').click();
    const download = await downloading;
    const buffer = await readFile(await download.path());
    assert.deepEqual(buffer, await readFile('public/sample.lrstat'));

    await button('Exit Sample').click();
    await page.locator('.welcome-actions button').first().click();
    await page.locator('input[accept*=".lrstat"]').setInputFiles({
      name: download.suggestedFilename(), mimeType: 'application/octet-stream', buffer,
    });
    await checkOverview();
    paths.clear();
    await page.reload();
    await checkOverview();
  });
}

test('a failed wrapper request can be retried before starting any worker', async t => {
  const { page, count, button, blocked } = await localPage(t);
  await page.goto(origin);
  const start = button('Try Sample Catalog');
  // The browser can fetch the wrapper both as a preload and through the
  // module graph. Block it for the whole attempt, then restore the route.
  const wrapper = `${origin}/assets/vendor-duckdb-*.js`;
  await page.route(wrapper, route => route.abort());
  await start.click();
  await page.getByRole('alert').filter({ hasText: /database code/ }).waitFor();
  assert.ok(!page.workers().some(w => w.url().includes('duckdb-browser-')));
  await page.unroute(wrapper);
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

test('the welcome carousel renders the current chart and both cyclic neighbours', async t => {
  const { page, button } = await localPage(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.goto(origin);
  const track = page.getByRole('group', { name: 'Chart slides' });
  const slots = track.locator('.carousel-slide');
  const markers = page.locator('.carousel-marker');
  async function checkSlide(number) {
    const current = slots.nth(number - 1);
    await current.locator('canvas').first().waitFor();
    assert.equal(await current.getAttribute('data-active'), 'true');
    assert.equal(await markers.nth(number - 1).getAttribute('aria-current'), 'true');
    const mounted = await slots.evaluateAll(slides =>
      slides.flatMap((slide, i) => slide.querySelector('.chart-host, .gps-map-host') ? [i + 1] : []));
    const count = await slots.count();
    assert.deepEqual(mounted, [(number + count - 2) % count + 1, number, number % count + 1]
      .sort((a, b) => a - b));
    const offset = await current.evaluate(el => {
      const track = el.parentElement.getBoundingClientRect();
      const slide = el.getBoundingClientRect();
      return Math.abs(slide.left + slide.right - track.left - track.right);
    });
    assert.ok(offset < 4, 'active slide should stay centred');
  }
  await checkSlide(1);
  assert.equal(await track.evaluate(el => el.getAnimations().length), 0);
  await page.clock.fastForward(5000);
  await checkSlide(1);
  await track.press('ArrowLeft');
  await checkSlide(12);
  await button('Next chart').click();
  await checkSlide(1);
  await markers.nth(7).click();
  await checkSlide(8);
  await button('Previous chart').click();
  await checkSlide(7);
  await track.press('ArrowRight');
  await checkSlide(8);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.waitForFunction(() => {
    const el = document.querySelector('.carousel-slide[data-active=true]');
    const rect = el.getBoundingClientRect();
    return Math.abs(rect.left + rect.right - innerWidth) < 5;
  });
  await checkSlide(8);
});

test('keyboard users can inspect coincident focal medians without loading DuckDB', async t => {
  const { page, paths } = await localPage(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin);
  await page.getByRole('button', { name: /Go to slide 5: Focal Length/ }).click();
  const slide = page.locator('.carousel-slide[data-active=true]');
  const chart = slide.locator('.chart-host');
  await chart.locator('canvas').first().waitFor();
  assert.equal(await chart.getAttribute('tabindex'), '0');
  await chart.focus();
  const labels = [];
  for (let i = 0; i < 6; i++) {
    await chart.press('ArrowDown');
    labels.push(await slide.getByRole('status').innerText());
  }
  assert.equal(new Set(labels).size, 6);
  for (const [name, value] of [['Sony α7R III', 35], ['Nikon Z 7', 35], ['iPhone XS', 39]]) {
    assert.ok(labels.some(label => label.includes(name) && label.includes(`${value} mm`)), name);
  }
  assert.deepEqual([...paths].filter(path => path.includes('duckdb')), []);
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
  async function advanceTo(number) {
    // Seek close to the end of the native animation. Leave the hand-off,
    // fast scroll and settling to the browser.
    await page.waitForFunction(() => !document.querySelector('.carousel-track').style.scrollSnapType);
    const jump = await track.evaluate(async el => {
      const slide = el.querySelector('[data-active=true]');
      const [drift] = el.getAnimations();
      if (drift.playState !== 'running') throw new Error('Autoplay should be running');
      drift.currentTime = drift.effect.getTiming().duration - 100;
      const left = slide.getBoundingClientRect().left;
      await new Promise(resolve => drift.addEventListener('finish', resolve, { once: true }));
      return slide.getBoundingClientRect().left - left;
    });
    assert.ok(Math.abs(jump) < 3, `Drift jumped ${jump}px on hand-off to scrolling`);
    await page.waitForFunction(n => {
      const track = document.querySelector('.carousel-track');
      return !track.style.scrollSnapType &&
        track.querySelector('[data-active=true]').getAttribute('aria-label') === n + ' of 12';
    }, number, { timeout: 2500 });
  }
  return { page, button, active, track, pointAt, advanceTo };
}

test('welcome autoplay freezes the drift on the live chart and resumes from that position', async t => {
  const { page, active, track, pointAt, advanceTo } = await autoplayPage(t);
  const label = active.getByText('Paused', { exact: true });
  const position = async () => (await active.boundingBox()).x;
  const start = await position();
  await page.waitForTimeout(650);
  const moving = await position();
  assert.ok(start - moving > 1 && start - moving < 15, 'the active slide should drift slowly left');
  await pointAt(active.locator('.carousel-chart-wrap'));
  await label.waitFor({ timeout: 1500 });
  const stopped = await position();
  await page.waitForTimeout(400);
  assert.ok(Math.abs(await position() - stopped) < 1);
  assert.equal(await track.evaluate(el => el.getAnimations()[0].playState), 'paused');
  await pointAt(active.locator('h4'));
  await label.waitFor({ state: 'hidden' });
  await page.waitForTimeout(400);
  assert.ok(await position() < stopped - 1, 'leaving the chart must continue the same drift');
  await advanceTo(2);

  const chart = await active.locator('.carousel-chart-wrap').boundingBox();
  await page.mouse.move(chart.x - 100, chart.y + chart.height / 2);
  assert.equal(await page.locator('.carousel-slide[data-active=false]:hover').count(), 1);
  await advanceTo(3);
});

test('welcome autoplay continues with focus on the track or controls unless manually paused', async t => {
  const { page, button, active, track, advanceTo } = await autoplayPage(t);
  await track.focus();
  await advanceTo(2);
  await button('Next chart').click();
  await advanceTo(4);
  await button('Pause auto-advance').click();
  await page.mouse.move(1, 1);
  await active.getByText('Paused', { exact: true }).waitFor({ timeout: 1500 });
  assert.equal(await track.evaluate(el => el.getAnimations()[0].playState), 'paused');
  await button('Resume auto-advance').click();
  await advanceTo(5);
});

test('rapid arrow presses keep the visible charts mounted during a transition', async t => {
  const { page, button } = await localPage(t);
  await page.clock.install({ time: new Date('2026-01-01T12:00Z') });
  await page.goto(origin);
  const track = page.locator('.carousel-track');
  await track.locator('canvas').first().waitFor();
  await button('Pause auto-advance').click();
  await track.focus();
  await page.clock.pauseAt(new Date('2026-01-01T12:01Z'));
  // Hold animation frames at the starting position while sending two keys.
  for (let step = 0; step < 2; step++) {
    await page.keyboard.press('ArrowLeft');
    const empty = await track.locator('.carousel-slide').evaluateAll(slides =>
      slides.filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.right > 50 && rect.left < innerWidth - 50 && !el.querySelector('canvas');
      }).map(el => el.getAttribute('aria-label')));
    assert.deepEqual(empty, []);
  }
  await page.clock.runFor(500);
  assert.equal(await track.locator('[data-active=true]').getAttribute('aria-label'), '11 of 12');
  assert.equal(await track.locator('.carousel-slide:has(canvas)').count(), 3);
});

test('welcome maps share one small atlas and leave detailed maps for Travel', async t => {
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
  await drawn('Shots per Year by Camera Model');
  assert.deepEqual([...paths].filter(path => path.includes('countries-')), []);
  const markers = page.locator('.carousel-marker');
  await markers.nth(2).click();
  await drawn('Global Travel Map');
  await markers.nth(3).click();
  await drawn('GPS Photo Clusters (Europe)');
  await markers.first().click();
  await markers.nth(2).click();
  await page.locator('.carousel-slide[data-active=true] canvas').first().waitFor();
  assert.equal(previews.length, 1);
  assert.deepEqual([...paths].filter(path => /countries-10m|worldMapWorker|maplibre/i.test(path)), []);

  await button('Try Sample Catalog').click();
  await count.first().waitFor();
  await page.getByRole('link', { name: /Travel/ }).click();
  await drawn('World Photo Coverage');
  assert.ok([...paths].some(path => path.includes('countries-10m')));
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    button('Save World Photo Coverage screenshot as PNG').click(),
  ]);
  assert.ok((await readFile(await png.path())).length > 5000);
  assert.deepEqual(blocked, []);
  assert.deepEqual(errors, []);
});

test('a failed preview atlas can recover without opening a catalogue', async t => {
  const { page } = await localPage(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/countries-110m-*.json', route => route.abort(), { times: 1 });
  await page.goto(origin);
  const markers = page.locator('.carousel-marker');
  const active = page.locator('.carousel-slide[data-active=true]');
  // The first map fails as a neighbour. Both mounted maps must recover
  // together when the user moves to the failed preview.
  await markers.nth(1).click();
  await page.getByText('Map preview unavailable').waitFor();
  await markers.nth(2).click();
  await page.locator('.carousel-slide').nth(3).locator('canvas').first().waitFor();
  assert.equal(await active.getByText('Map preview unavailable').count(), 0);
  await active.locator('canvas').first().waitFor();
});

test('resizing mid-transition keeps the selected slide in view', async t => {
  const { page, button } = await localPage(t);
  await page.clock.install({ time: new Date('2026-01-01T12:00Z') });
  await page.goto(origin);
  const track = page.locator('.carousel-track');
  await button('Pause auto-advance').click();
  await page.locator('.carousel-marker').nth(6).click();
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
  const current = track.locator('[data-active=true]');
  assert.equal(await current.getAttribute('aria-label'), '8 of 12');
  const rect = await current.boundingBox();
  assert.ok(Math.abs(rect.x + rect.width / 2 - 195) < 3);
});
