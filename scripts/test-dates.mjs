import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let server, browser, origin;
before(async () => {
  server = await createServer({
    // Parallel browser suites must not replace one another's optimized modules.
    cacheDir: 'node_modules/.vite-tests/dates',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    optimizeDeps: { include: ['@maplibre/geojson-vt', '@maplibre/vt-pbf'] },
  });
  await server.listen();
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function openSample(t, path, options = {}) {
  const context = await browser.newContext({
    locale: 'en-US',
    serviceWorkers: 'block',
    viewport: { width: 1320, height: 960 },
    ...options,
  });
  const errors = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/#/' + path);
  return page;
}

function datesPicker(page) {
  const dialog = page.getByRole('dialog');
  return {
    trigger: page.locator('[data-filter-id="years"] .sfd-trigger'),
    dialog,
    from: dialog.getByLabel('Date Range Start date'),
    to: dialog.getByLabel('Date Range End date'),
    search: dialog.getByRole('textbox', { name: 'Search dates options' }),
    apply: dialog.getByRole('button', { name: 'Apply', exact: true }),
    clear: dialog.getByRole('button', { name: 'Clear filter' }),
    year: year => dialog.getByRole('group', { name: 'Years' }).getByRole('button', {
      name: String(year), exact: true,
    }),
    status: text => dialog.locator('.sfd-footer-meta').filter({ hasText: text }).waitFor(),
  };
}

const hash = page => new URL(page.url()).hash;
const total = (page, count) => page.locator('.kpi-value').first()
  .filter({ hasText: new RegExp('^' + count + '$') }).waitFor();

test('a partial date stops counts and keyboard Apply until explicitly cleared', async t => {
  const page = await openSample(t, 'overview?sample=1&y=2023');
  const picker = datesPicker(page);
  await total(page, '532');
  await picker.trigger.click();
  await picker.status('532 matching');

  // Hold a real preview so an out-of-date result can finish during invalid input.
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine.queryFilterCount.bind(duckdbEngine);
    window.previewCalls = [];
    duckdbEngine.queryFilterCount = filters => {
      window.previewCalls.push([filters.dateFrom, filters.dateTo, filters.yearFrom, filters.yearTo]);
      if (filters.dateFrom === '2023-02-01') {
        const held = Promise.withResolvers();
        window.releaseDatePreview = held.resolve;
        window.datePreviewResult = held.promise.then(() => query(filters));
        return window.datePreviewResult;
      }
      return query(filters);
    };
  });
  await picker.from.fill('2023-02-01');
  await page.waitForFunction(() => typeof window.releaseDatePreview === 'function');
  await picker.from.focus();
  await page.keyboard.press('Backspace');
  assert.deepEqual(await picker.from.evaluate(el => [el.value, el.validity.badInput]), ['', true]);
  await picker.status('Complete or clear the date');
  assert.equal(await picker.apply.isDisabled(), true);

  await picker.search.fill('2020');
  await picker.search.press('Enter');
  await picker.dialog.waitFor();
  assert.equal(hash(page), '#/overview?sample=1&y=2023');
  await total(page, '532');

  await page.evaluate(async () => {
    window.releaseDatePreview();
    await window.datePreviewResult;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await picker.status('Complete or clear the date');
  assert.equal(await picker.apply.isDisabled(), true);
  assert.deepEqual(await page.evaluate(() => window.previewCalls), [['2023-02-01', '2023-12-31', null, null]]);

  // Explicitly empty the Start date to keep only the end bound.
  await picker.from.fill('');
  assert.equal(await picker.from.evaluate(el => el.validity.badInput), false);
  await picker.status('1,883 matching');
  await picker.apply.focus();
  await page.keyboard.press('Enter');
  assert.equal(hash(page), '#/overview?sample=1&y=-2023');
  await total(page, '1,883');
  await page.reload();
  await total(page, '1,883');
});

test('entering one date segment into an empty input blocks the preview and Apply', async t => {
  const page = await openSample(t, 'overview?sample=1');
  const picker = datesPicker(page);
  await picker.trigger.click();
  await picker.status('3,415 matching');

  await picker.from.focus();
  await page.keyboard.press('1');
  assert.deepEqual(await picker.from.evaluate(el => [el.value, el.validity.badInput]), ['', true]);
  await picker.status('Complete or clear the date');
  assert.equal(await picker.apply.isDisabled(), true);
  await picker.clear.click();
  assert.equal(await picker.from.evaluate(el => el.validity.badInput), false);
  await picker.status('3,415 matching');

  await picker.from.fill('12023-01-01');
  await picker.status('Enter a valid date (year 1–9999)');
  assert.equal(await picker.apply.isDisabled(), true);
  await picker.from.fill('2024-01-01');
  await picker.to.fill('2023-12-31');
  await picker.status('Start must come first');
  assert.equal(await picker.apply.isDisabled(), true);

  await picker.from.fill('2023-12-31');
  await picker.to.fill('2024-01-01');
  await picker.status('4 matching');
  await picker.apply.click();
  await total(page, '4');
  assert.equal(hash(page), '#/overview?sample=1&d=2023-12-31..2024-01-01');
  assert.equal(await picker.trigger.getAttribute('aria-label'), 'Dates: 31 Dec 2023 – 1 Jan 2024');
  await page.reload();
  await total(page, '4');
});

test('the filter names exact dates independently of the GPS viewport', async t => {
  const page = await openSample(t, 'overview?sample=1&d=2023-12-01..2024-01-31');
  const { trigger } = datesPicker(page);
  await total(page, '98');
  assert.equal(await trigger.getAttribute('aria-label'), 'Dates: 1 Dec 2023 – 31 Jan 2024');
  assert.match(await trigger.getAttribute('title'), /1 Dec 2023 – 31 Jan 2024/);
  await page.goto(origin + '/#/travel?sample=1&d=2023-12-01..2024-01-31&v.map=gps');
  await page.getByText(/items in view · Dec 2023 – Jan 2024/).waitFor();
  assert.equal(await trigger.getAttribute('aria-label'), 'Dates: 1 Dec 2023 – 31 Jan 2024');
});

test('a date before year 100 remains active and can be reset', async t => {
  const page = await openSample(t, 'overview?sample=1&d=0099-12-31');
  const picker = datesPicker(page);
  await total(page, '0');
  assert.equal(await picker.trigger.getAttribute('aria-label'), 'Dates: 31 Dec 99');
  const reset = page.getByRole('button', { name: 'Reset all filters' });
  await reset.waitFor();
  await picker.trigger.click();
  assert.equal(await picker.from.inputValue(), '0099-12-31');
  assert.equal(await picker.to.inputValue(), '0099-12-31');
  await picker.status('0 matching');
  await picker.dialog.getByRole('button', { name: 'Cancel' }).click();
  await reset.click();
  await total(page, '3,415');
  assert.equal(hash(page), '#/overview?sample=1');
});

test('the modifier shortcut can make a sparse set spanning more than 500 years', async t => {
  const page = await openSample(t, 'overview?sample=1');
  const picker = datesPicker(page);
  await picker.trigger.click();
  await picker.from.fill('1500-01-01');
  await picker.to.fill('2023-12-31');
  await picker.status('1,883 matching');
  await picker.year(2022).click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
  assert.equal(await picker.year(2022).getAttribute('aria-pressed'), 'false');
  await picker.status('1,439 matching');
  await picker.apply.click();
  const expected = '#/overview?sample=1&y=1500-2021,2023';
  assert.equal(hash(page), expected);
  await total(page, '1,439');
  await page.reload();
  await total(page, '1,439');
  assert.equal(hash(page), expected);
});

for (const width of [440, 320]) {
  test('the date inputs fit in separate rows in the ' + width + 'px touch sheet', async t => {
    const page = await openSample(t, 'overview?sample=1&d=2023-12-01..2024-01-31', {
      hasTouch: true, isMobile: true, viewport: { width, height: 844 },
    });
    const picker = datesPicker(page);
    await picker.trigger.tap();
    await picker.status('98 matching');
    assert.equal(await picker.dialog.getAttribute('aria-modal'), 'true');
    const [sheet, from, to] = await Promise.all([
      picker.dialog.boundingBox(), picker.from.boundingBox(), picker.to.boundingBox(),
    ]);
    assert.ok(sheet && from && to, 'The sheet and both native date inputs are visible');
    assert.ok(from.y + from.height <= to.y, 'Start date is entirely above End date');
    for (const field of [from, to]) {
      assert.ok(field.x >= sheet.x && field.x + field.width <= sheet.x + sheet.width,
        'The date input fits the sheet horizontally');
      assert.ok(field.y >= sheet.y && field.y + field.height <= sheet.y + sheet.height,
        'The date input fits the sheet vertically');
    }
  });
}

for (const width of [390, 320]) {
  test('touch multi-select adds and removes years at ' + width + 'px', async t => {
    const page = await openSample(t, 'overview?sample=1', {
      hasTouch: true, viewport: { width, height: 844 },
    });
    const picker = datesPicker(page);
    await picker.trigger.tap();
    const multi = picker.dialog.getByRole('checkbox', { name: 'Select multiple years or decades' });
    await multi.tap();
    await picker.year(2023).tap();
    await picker.year(2021).tap();
    await picker.status('889 matching');
    assert.equal(await picker.year(2023).getAttribute('aria-pressed'), 'true');
    assert.equal(await picker.year(2021).getAttribute('aria-pressed'), 'true');
    await picker.year(2023).tap();
    await picker.status('357 matching');
    await picker.year(2023).tap();
    await picker.status('889 matching');
    await picker.apply.tap();
    await total(page, '889');
    assert.equal(hash(page), '#/overview?sample=1&y=2021,2023');

    await picker.trigger.tap();
    await picker.year(2025).tap();
    await page.touchscreen.tap(10, 50);
    await picker.dialog.waitFor({ state: 'hidden' });
    await picker.trigger.and(page.locator(':focus')).waitFor();
    assert.equal(hash(page), '#/overview?sample=1&y=2021,2023');
    await total(page, '889');
  });
}
