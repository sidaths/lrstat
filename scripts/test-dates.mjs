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
  });
  await server.listen();
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function openSample(t, path, options = {}, localTime) {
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
  if (localTime) await page.clock.setFixedTime(new Date(localTime));
  await page.goto(origin + '/#/' + path);
  return page;
}

test('This year previews in the local calendar and refreshes across a year boundary', async t => {
  const page = await openSample(t, 'overview?sample=1', {
    timezoneId: 'America/Los_Angeles',
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  const picker = datesPicker(page);
  const relativeHash = '#/overview?sample=1&d.preset=this_year';
  await total(page, '3,415');
  await page.clock.setFixedTime(new Date('2019-01-01T07:59:00Z'));
  await picker.trigger.click();
  await picker.dialog.getByRole('button', { name: 'This year', exact: true }).click();
  await picker.status('No matching captures');
  assert.equal(await picker.choose.innerText(), '2018');
  assert.equal(hash(page), '#/overview?sample=1');
  await picker.apply.click();
  await waitForHash(page, relativeHash);
  await total(page, '0');

  await page.clock.setFixedTime(new Date('2019-01-01T08:01:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await total(page, '296');
  await waitForHash(page, relativeHash);
  await page.reload();
  await total(page, '296');
  await picker.trigger.click();
  assert.equal(await picker.dialog.getByRole('button', { name: 'This year', exact: true })
    .getAttribute('aria-pressed'), 'true');
  assert.equal(await picker.choose.innerText(), '2019');
});

test('Calendar capture filtering can undo a replacement of relative dates', async t => {
  const page = await openSample(t,
    'explorer?sample=1&e.type=calendar&e.period=2024-01&d.preset=last_year&country=Italy',
    { timezoneId: 'Europe/Rome' }, '2025-07-01T10:00:00Z');
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  await card.locator('.activity-calendar-days').waitFor();
  await card.getByRole('button', { name: 'Filter captures to January 2024' }).click();
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params().get('d'), '2024-01-01..2024-01-31');
  assert.equal(params().get('d.preset'), null);
  await card.getByRole('button', { name: 'Undo capture date change' }).click();
  assert.equal(params().get('country'), 'Italy');
  assert.equal(params().get('d.preset'), 'last_year');
  assert.equal(params().get('d'), null);
});

function datesPicker(page) {
  const dialog = page.getByRole('dialog');
  return {
    trigger: page.locator('[data-filter-id="years"] .sfd-trigger'),
    dialog,
    choose: dialog.getByRole('button', { name: /^Choose dates/ }),
    type: dialog.getByRole('button', { name: 'Type a date or range' }),
    input: dialog.getByRole('textbox', { name: 'Date or range' }),
    calendar: dialog.getByRole('group', { name: 'Date calendar' }),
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
const waitForHash = (page, expected) => page.waitForURL(url => url.hash === expected);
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
  await picker.type.click();
  await picker.input.fill('2023-02-01');
  await page.waitForFunction(() => typeof window.releaseDatePreview === 'function');
  await picker.input.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  assert.equal(await picker.input.inputValue(), '2023-02-0');
  assert.equal(await picker.input.getAttribute('aria-invalid'), 'true');
  await picker.status('Complete or clear the date');
  assert.equal(await picker.apply.isDisabled(), true);
  const range = picker.dialog.getByRole('button', { name: 'Date Range', exact: true });
  await range.press('Enter');
  await picker.input.waitFor({ state: 'hidden' });
  assert.equal(await picker.apply.isDisabled(), true);
  await range.press('Enter');
  assert.equal(await picker.input.inputValue(), '2023-02-0');
  assert.equal(await picker.input.getAttribute('aria-invalid'), 'true');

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
  assert.deepEqual(await page.evaluate(() => window.previewCalls), [['2023-02-01', '2023-02-01', null, null]]);

  // The range syntax still allows a single open bound.
  await picker.input.fill('..2023-12-31');
  assert.equal(await picker.input.getAttribute('aria-invalid'), 'false');
  await picker.status('1,883 matching');
  await picker.apply.focus();
  await page.keyboard.press('Enter');
  assert.equal(hash(page), '#/overview?sample=1&y=-2023');
  await total(page, '1,883');
  await page.reload();
  await total(page, '1,883');
});

test('entering part of a date blocks the preview and Apply', async t => {
  const page = await openSample(t, 'overview?sample=1');
  const picker = datesPicker(page);
  await picker.trigger.click();
  await picker.status('3,415 matching');

  await picker.type.click();
  await page.keyboard.press('1');
  assert.equal(await picker.input.inputValue(), '1');
  assert.equal(await picker.input.getAttribute('aria-invalid'), 'true');
  await picker.status('Complete or clear the date');
  assert.equal(await picker.apply.isDisabled(), true);
  await picker.clear.click();
  assert.equal(await picker.choose.innerText(), 'All dates');
  await picker.status('3,415 matching');

  await picker.type.click();
  await picker.input.fill('12023-01-01');
  await picker.status('Enter a valid date (year 1–9999)');
  assert.equal(await picker.apply.isDisabled(), true);
  await picker.input.fill('2024-01-01..2023-12-31');
  await picker.status('Start must come first');
  assert.equal(await picker.apply.isDisabled(), true);

  await picker.input.fill('2023-12-31..2024-01-01');
  await picker.status('4 matching');
  await picker.apply.click();
  await total(page, '4');
  assert.equal(hash(page), '#/overview?sample=1&d=2023-12-31..2024-01-01');
  assert.equal(await picker.trigger.getAttribute('aria-label'), 'Dates: 31 Dec 2023 → 1 Jan 2024');
  await page.reload();
  await total(page, '4');
});

test('one text field accepts compact dates and ranges without losing focus', async t => {
  const page = await openSample(t, 'overview?sample=1', { timezoneId: 'America/Los_Angeles' });
  const picker = datesPicker(page);
  // Move into the picker before its scheduled default focus runs.
  await picker.trigger.evaluate(async trigger => {
    trigger.click();
    await Promise.resolve();
    document.querySelector('[aria-label="Type a date or range"]').click();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await picker.input.evaluate(field => field === document.activeElement), true);
  await picker.input.pressSequentially('2024022');
  await picker.status('Complete or clear the date');
  assert.equal(await picker.input.inputValue(), '2024022');
  await picker.input.press('9');
  await picker.input.press('Enter');
  assert.equal(await picker.choose.innerText(), '29 Feb 2024');
  await picker.apply.click();
  await waitForHash(page, '#/overview?sample=1&d=2024-02-29');
  await total(page, '0');

  await picker.trigger.click();
  await picker.type.click();
  assert.equal(await picker.input.inputValue(), '2024-02-29');
  await picker.input.fill('2024-02-26 -> 2024-02-29');
  await picker.status('6 matching');
  await picker.apply.click();
  await waitForHash(page, '#/overview?sample=1&d=2024-02-26..2024-02-29');
  await total(page, '6');
});

test('two clicks on one day select one date and start a fresh range on the next visit', async t => {
  const page = await openSample(t, 'overview?sample=1&d=2024-02-01..2024-02-29');
  const picker = datesPicker(page);
  await picker.trigger.click();
  assert.equal(await picker.choose.innerText(), 'Feb 2024');
  await picker.choose.click();
  const day = picker.calendar.getByRole('button', { name: 'Thursday, 15 February 2024' });
  await day.click();
  await picker.status('Pick end date');
  assert.equal(await picker.choose.innerText(), '15 Feb 2024 → End date');
  assert.equal(await picker.apply.isDisabled(), true);
  assert.equal(hash(page), '#/overview?sample=1&d=2024-02-01..2024-02-29');
  await day.click();
  await picker.calendar.waitFor({ state: 'hidden' });
  assert.equal(await picker.choose.innerText(), '15 Feb 2024');
  await picker.status('1 matching');
  await picker.apply.click();
  await waitForHash(page, '#/overview?sample=1&d=2024-02-15');
  await total(page, '1');
  assert.equal(await picker.trigger.getAttribute('aria-label'), 'Dates: 15 Feb 2024');
  await picker.trigger.click();
  await picker.choose.click();
  await day.click();
  await picker.calendar.getByRole('button', { name: 'Wednesday, 14 February 2024' }).click();
  assert.equal(await picker.choose.innerText(), '14-15 Feb 2024');
  await picker.apply.click();
  await waitForHash(page, '#/overview?sample=1&d=2024-02-14..2024-02-15');
});

test('change years and months between clicks and reopen the complete selection', async t => {
  const page = await openSample(t, 'overview?sample=1&d=2023-12-15');
  const picker = datesPicker(page);
  const { calendar } = picker;
  await picker.trigger.click();
  await picker.choose.click();
  await calendar.getByRole('button', { name: 'Sunday, 31 December 2023' }).click();
  await calendar.getByRole('button', { name: 'December 2023', exact: true }).click();
  const years = calendar.locator('.date-range-calendar-years');
  const months = calendar.locator('.date-range-calendar-months');
  assert.equal(await months.getByRole('button').count(), 12);
  const top = (await months.boundingBox()).y;
  assert.ok(await years.evaluate(el => el.scrollHeight > el.clientHeight));
  await page.keyboard.press('Home');
  await years.getByRole('button', { name: '2019' }).and(page.locator(':focus')).waitFor();
  assert.equal((await months.boundingBox()).y, top);
  await years.getByRole('button', { name: '2024', exact: true }).click();
  await calendar.getByRole('button', { name: 'December 2024', exact: true }).waitFor();
  await months.getByRole('button', { name: 'January', exact: true }).click();
  await picker.status('Pick end date');
  await calendar.getByRole('button', { name: 'Monday, 1 January 2024' }).click();
  assert.equal(await picker.choose.innerText(), '31 Dec 2023 → 1 Jan 2024');
  await picker.status('4 matching');
  await picker.apply.click();
  await waitForHash(page, '#/overview?sample=1&d=2023-12-31..2024-01-01');
  await page.reload();
  await total(page, '4');
  await picker.trigger.click();
  assert.equal(await picker.choose.innerText(), '31 Dec 2023 → 1 Jan 2024');
});

test('navigate without completing a range and cancel each level with Escape', async t => {
  const page = await openSample(t, 'overview?sample=1&d=..2024-01-31', { colorScheme: 'light' });
  const picker = datesPicker(page);
  const { calendar } = picker;
  await picker.trigger.click();
  await picker.search.and(page.locator(':focus')).waitFor();
  assert.equal(await picker.choose.innerText(), 'Up to 31 Jan 2024');
  await picker.choose.press('Enter');
  await calendar.getByRole('button', { name: 'Wednesday, 31 January 2024' }).and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.press('PageDown');
  const leapDay = calendar.getByRole('button', { name: 'Thursday, 29 February 2024' });
  await leapDay.and(page.locator(':focus')).waitFor();
  await calendar.getByRole('button', { name: 'February 2024', exact: true }).click();
  await calendar.locator('.date-range-calendar-years').waitFor();
  await page.keyboard.press('Escape');
  await leapDay.waitFor();
  await picker.status('Pick end date');
  await page.keyboard.press('Escape');
  await calendar.waitFor({ state: 'hidden' });
  await picker.choose.and(page.locator(':focus')).waitFor();
  assert.equal(await picker.choose.innerText(), 'Up to 31 Jan 2024');
  assert.equal(await picker.apply.isEnabled(), true);

  await picker.choose.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('PageDown');
  await page.keyboard.press('ArrowLeft');
  await calendar.getByRole('button', { name: 'Wednesday, 28 February 2024' })
    .and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Enter');
  assert.equal(await picker.choose.innerText(), '31 Jan → 28 Feb 2024');
  await picker.choose.press('Enter');
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Tab');
  await calendar.getByRole('button', { name: 'Whole month' }).and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Enter');
  assert.equal(await picker.choose.innerText(), 'Feb 2024');
  await picker.apply.click();
  await waitForHash(page, '#/overview?sample=1&d=2024-02-01..2024-02-29');
  assert.equal(await picker.trigger.getAttribute('aria-label'), 'Dates: Feb 2024');
});

test('compact picker and toolbar labels preserve editable date bounds', async t => {
  const page = await openSample(t, 'overview?sample=1', { viewport: { width: 1440, height: 960 } });
  const picker = datesPicker(page);
  const label = picker.trigger.locator('.sfd-trigger-label');
  const examples = [
    ['2026-12-01..2026-12-04', '1-4 Dec 2026'],
    ['2024-02-15..2024-03-03', '15 Feb → 3 Mar 2024'],
    ['2023-12-31..2024-01-01', '31 Dec 2023 → 1 Jan 2024'],
    ['2024-02-01..2024-02-29', 'Feb 2024'],
    ['2026-01-01..2026-08-31', 'Jan → Aug 2026'],
    ['2024-01-01..2026-08-31', 'Jan 2024 → Aug 2026'],
    ['2023-01-01..2023-12-31', '2023', 'y=2023'],
    ['2020-01-01..2023-12-31', '2020–2023', 'y=2020-2023'],
  ];

  for (const [dates, summary, query = `d=${dates}`] of examples) {
    await picker.trigger.click();
    await picker.type.click();
    await picker.input.fill(dates);
    await picker.input.press('Enter');
    assert.equal(await picker.choose.innerText(), summary);
    await picker.apply.click();
    await waitForHash(page, `#/overview?sample=1&${query}`);
    assert.equal(await label.innerText(), summary);
    if (summary.includes(' → ')) {
      const lines = await label.locator('span').evaluateAll(dates => dates.map(d => d.getClientRects().length));
      assert.deepEqual(lines, [1, 1], `Keep each date together in ${summary}`);
    }

    await picker.trigger.click();
    await picker.type.click();
    assert.equal(await picker.input.inputValue(), dates);
    await picker.dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  }
});

test('the filter and GPS viewport show their own date labels', async t => {
  const page = await openSample(t, 'overview?sample=1&d=2023-12-01..2024-01-31');
  const { trigger } = datesPicker(page);
  await total(page, '98');
  assert.equal(await trigger.getAttribute('aria-label'), 'Dates: Dec 2023 → Jan 2024');
  assert.match(await trigger.getAttribute('title'), /Dec 2023 → Jan 2024/);
  await page.goto(origin + '/#/travel?sample=1&d=2023-12-01..2024-01-31&v.map=gps');
  await page.getByText(/items in view · Dec 2023 – Jan 2024/).waitFor();
  assert.equal(await trigger.getAttribute('aria-label'), 'Dates: Dec 2023 → Jan 2024');
});

test('a date before year 100 remains active and can be reset', async t => {
  const page = await openSample(t, 'overview?sample=1&d=0099-12-31');
  const picker = datesPicker(page);
  await total(page, '0');
  assert.equal(await picker.trigger.getAttribute('aria-label'), 'Dates: 31 Dec 99');
  const reset = page.getByRole('button', { name: 'Reset all filters' });
  await reset.waitFor();
  await picker.trigger.click();
  assert.equal(await picker.choose.innerText(), '31 Dec 99');
  await picker.type.click();
  assert.equal(await picker.input.inputValue(), '0099-12-31');
  await picker.status('0 matching');
  await picker.dialog.getByRole('button', { name: 'Cancel' }).click();
  await reset.click();
  await total(page, '3,415');
  assert.equal(hash(page), '#/overview?sample=1');
});

test('year and decade presets support click, toggle and range shortcuts', async t => {
  const page = await openSample(t, 'overview?sample=1&y=2019');
  const picker = datesPicker(page);
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  const toggle = { modifiers: [modifier] };
  const shift = { modifiers: ['Shift'] };
  const apply = async years => {
    await picker.apply.click();
    await waitForHash(page, `#/overview?sample=1&y=${years}`);
  };

  await picker.trigger.click();
  await picker.year(2023).click();
  assert.equal(await picker.choose.innerText(), '2023');
  await picker.year(2023).click();
  assert.equal(await picker.choose.innerText(), 'All dates');
  await picker.year(2021).click(shift);
  assert.equal(await picker.choose.innerText(), '2021');
  await picker.year(2023).click();
  // Looking at the calendar without editing keeps the same Shift-click anchor.
  await picker.choose.press('Enter');
  await picker.calendar.waitFor();
  await page.keyboard.press('Escape');
  await picker.calendar.waitFor({ state: 'hidden' });
  await picker.year(2025).click(shift);
  assert.equal(await picker.choose.innerText(), '2023–2025');
  await picker.year(2020).click(shift);
  assert.equal(await picker.choose.innerText(), '2020–2023');
  await picker.year(2022).click(shift);
  assert.equal(await picker.choose.innerText(), '2022–2023');
  await apply('2022-2023');

  await picker.trigger.click();
  await picker.year(2021).click();
  await picker.year(2025).click(toggle);
  assert.equal(await picker.choose.innerText(), '2021, 2025');
  await picker.year(2025).click(toggle);
  assert.equal(await picker.choose.innerText(), '2021');
  await picker.year(2025).click(toggle);
  await picker.year(2023).click({ modifiers: [modifier, 'Shift'] });
  assert.equal(await picker.choose.innerText(), '2021, 2023–2025');
  await apply('2021,2023-2025');

  await picker.trigger.click();
  const decades = picker.dialog.getByRole('group', { name: 'Decades' });
  const firstDecade = decades.getByRole('button', { name: '2010s', exact: true });
  const lastDecade = decades.getByRole('button', { name: '2020s', exact: true });
  await firstDecade.click();
  await lastDecade.click(shift);
  assert.equal(await firstDecade.getAttribute('aria-pressed'), 'true');
  assert.equal(await lastDecade.getAttribute('aria-pressed'), 'true');
  await apply('2010-2029');

  await picker.trigger.click();
  await picker.year(2021).click();
  await picker.clear.click();
  await picker.year(2024).click(shift);
  assert.equal(await picker.choose.innerText(), '2024');
  await apply('2024');
});

test('folded year and decade groups reveal search matches on a phone', async t => {
  const page = await openSample(t, 'overview', {
    hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 },
  });
  // Add historical entries to the facet so both lists exceed 20 choices.
  // The selections below use real years and counts in the bundled catalog.
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine.queryFilterOptions.bind(duckdbEngine);
    duckdbEngine.queryFilterOptions = async (...args) => {
      const options = await query(...args);
      const historicalYears = Array.from({ length: 19 }, (_, index) => 1700 + index * 10);
      return { ...options, years: [...historicalYears, ...options.years] };
    };
  });
  await page.getByRole('button', { name: 'Try Sample Catalog', exact: true }).tap();
  await total(page, '3,415');
  const picker = datesPicker(page);
  const disclosure = name => picker.dialog.getByRole('button', { name, exact: true });
  const decade = picker.dialog.getByRole('group', { name: 'Decades' })
    .getByRole('button', { name: '2020s', exact: true });
  const clearSearch = picker.dialog.getByRole('button', { name: 'Clear search', exact: true });
  await picker.trigger.tap();
  const range = disclosure('Date Range');
  assert.equal(await range.getAttribute('aria-expanded'), 'true');
  await range.tap();
  assert.equal(await range.getAttribute('aria-expanded'), 'false');
  await range.getByText('All dates', { exact: true }).waitFor();
  await picker.choose.waitFor({ state: 'hidden' });
  await range.tap();
  await picker.choose.waitFor();
  assert.equal(await range.getAttribute('aria-expanded'), 'true');
  await disclosure('Years').and(page.locator('[aria-expanded="false"]')).waitFor();
  assert.equal(await disclosure('Decades').getAttribute('aria-expanded'), 'false');
  assert.equal(await disclosure('Quick ranges').getAttribute('aria-expanded'), 'true');
  await picker.year(2023).waitFor({ state: 'hidden' });
  await decade.waitFor({ state: 'hidden' });

  await picker.search.fill('2023');
  await picker.year(2023).tap();
  await picker.status('532 matching');
  await clearSearch.tap();
  assert.equal(await disclosure('Years').getAttribute('aria-expanded'), 'false');
  await picker.year(2023).waitFor({ state: 'hidden' });
  await disclosure('Years').tap();
  assert.equal(await picker.year(2023).getAttribute('aria-pressed'), 'true');
  await disclosure('Years').tap();

  await picker.search.fill('2020s');
  await decade.tap();
  assert.equal(await decade.getAttribute('aria-pressed'), 'true');
  await clearSearch.tap();
  assert.equal(await disclosure('Decades').getAttribute('aria-expanded'), 'false');
  await decade.waitFor({ state: 'hidden' });
  await picker.apply.tap();
  await waitForHash(page, '#/overview?sample=1&y=2020-2029');
  await total(page, '3,119');
});

test('the modifier shortcut can make a sparse set spanning more than 500 years', async t => {
  const page = await openSample(t, 'overview?sample=1');
  const picker = datesPicker(page);
  await picker.trigger.click();
  await picker.type.click();
  await picker.input.fill('1500-01-01..2023-12-31');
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
  test('one range fits the ' + width + 'px touch sheet and crosses a month boundary', async t => {
    const page = await openSample(t, 'overview?sample=1&d=2023-12-01..2024-01-31', {
      hasTouch: true, isMobile: true, viewport: { width, height: 844 },
    });
    const picker = datesPicker(page);
    const label = picker.trigger.locator('.sfd-trigger-label');
    assert.ok(await label.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
    const height = (await picker.trigger.boundingBox()).height;
    await picker.trigger.tap();
    await picker.status('98 matching');
    assert.equal(await picker.dialog.getAttribute('aria-modal'), 'true');
    assert.equal(await picker.choose.innerText(), 'Dec 2023 → Jan 2024');
    const [sheet, field] = await Promise.all([picker.dialog.boundingBox(), picker.choose.boundingBox()]);
    assert.ok(field.x >= sheet.x && field.x + field.width <= sheet.x + sheet.width);
    assert.equal(await picker.choose.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await picker.choose.tap();
    await picker.calendar.getByRole('button', { name: 'Sunday, 31 December 2023' }).tap();
    await picker.calendar.getByRole('button', { name: 'Next month' }).tap();
    await picker.calendar.getByRole('button', { name: 'Monday, 1 January 2024' }).tap();
    assert.equal(await picker.choose.innerText(), '31 Dec 2023 → 1 Jan 2024');
    await picker.status('4 matching');
    await picker.apply.tap();
    await total(page, '4');
    assert.equal((await picker.trigger.boundingBox()).height, height);
    assert.equal(await label.textContent(), '31 Dec 2023 → 1 Jan 2024');
    assert.ok(await label.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  });
}

test('tapping a preset or footer action works on the first tap with the calendar open', async t => {
  const page = await openSample(t, 'overview?sample=1&d=2024-09-12', {
    hasTouch: true, isMobile: true, viewport: { width: 320, height: 650 },
  });
  const picker = datesPicker(page);
  const calendar = picker.choose;
  const open = async () => {
    await calendar.tap();
    await picker.dialog.getByRole('button', { name: 'Whole month' }).waitFor();
  };
  await picker.trigger.tap();
  await open();
  await picker.clear.tap();
  assert.equal(await picker.choose.innerText(), 'All dates');
  await open();
  await picker.year(2023).tap();
  assert.equal(await picker.choose.innerText(), '2023');
  await open();
  await picker.apply.tap();
  await picker.dialog.waitFor({ state: 'hidden' });
  await waitForHash(page, '#/overview?sample=1&y=2023');
  await picker.trigger.tap();
  await open();
  await picker.dialog.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await picker.dialog.waitFor({ state: 'hidden' });
  await waitForHash(page, '#/overview?sample=1&y=2023');
});

test('the themed calendar and month action fit a 320px dark touch sheet', async t => {
  const page = await openSample(t, 'overview?sample=1&d=2024-01-01..2024-03-31', {
    viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, colorScheme: 'dark',
  });
  const picker = datesPicker(page);
  await picker.trigger.tap();
  await picker.choose.tap();
  const calendar = picker.calendar;
  await calendar.getByRole('button', { name: 'Next month' }).tap();
  await calendar.getByRole('grid', { name: 'February 2024' }).waitFor();
  await calendar.getByRole('button', { name: 'Thursday, 15 February 2024' }).tap();
  await picker.status('Pick end date');
  const wholeMonth = calendar.getByRole('button', { name: 'Whole month' });
  const [sheetBox, calendarBox] = await Promise.all([picker.dialog.boundingBox(), calendar.boundingBox()]);
  assert.ok(sheetBox && calendarBox && calendarBox.x >= sheetBox.x &&
    calendarBox.x + calendarBox.width <= sheetBox.x + sheetBox.width);
  const bodyBox = await picker.dialog.locator('.sfd-body').boundingBox();
  const selection = await picker.choose.boundingBox();
  const action = await wholeMonth.boundingBox();
  assert.ok(selection.y >= bodyBox.y && action.y + action.height <= bodyBox.y + bodyBox.height,
    'The pending selection and month action fit together');
  assert.ok(await picker.dialog.locator('.sfd-footer').evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.deepEqual(await calendar.evaluate(el => {
    const style = getComputedStyle(el);
    const button = el.querySelector('.date-range-calendar-grid button');
    return [style.backgroundColor, getComputedStyle(button).fontFamily];
  }), await picker.dialog.evaluate(el => [getComputedStyle(el).backgroundColor, getComputedStyle(document.body).fontFamily]));
  await wholeMonth.tap();
  assert.equal(await picker.choose.innerText(), 'Feb 2024');
  await picker.apply.tap();
  await waitForHash(page, '#/overview?sample=1&d=2024-02-01..2024-02-29');
});

for (const width of [390, 320]) {
  test('tapping year presets adds and removes years at ' + width + 'px', async t => {
    const page = await openSample(t, 'overview?sample=1', {
      hasTouch: true, viewport: { width, height: 844 },
    });
    const picker = datesPicker(page);
    await picker.trigger.tap();
    const multi = picker.dialog.getByRole('checkbox', { name: 'Select multiple years or decades' });
    assert.equal(await multi.count(), 0);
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
