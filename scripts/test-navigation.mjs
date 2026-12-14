import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let server, browser, origin;
before(async () => {
  server = await createServer({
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

async function start(t, path) {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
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
const active = (page, name) => page.locator('.main-nav [aria-current="page"][aria-label="' + name + '"]').waitFor();
const total = (page, n) => page.locator('.kpi-value').first().filter({ hasText: new RegExp('^' + n + '$') }).waitFor();

test('a bookmark survives first import and reload, and sample links leave the cache intact', async t => {
  const page = await start(t, '?perf=1#/overview?y=2023');
  await button(page, 'Import .lrcat or Open .lrstat').click();
  await page.locator('input[accept*=".lrstat"]').setInputFiles('public/sample.lrstat');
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
  await button(page, 'Reset all filters').waitFor();
  await page.goBack();
  await total(page, '532');
  await page.goForward();
  await active(page, 'Gear & Optics');
  await page.goForward();
  await button(page, 'Reset all filters').waitFor({ state: 'hidden' });
  assert.equal(hash(page), '#/gear');

  await page.goto(origin + '/#/overview?sample=1&vc=1');
  await total(page, '3,468');
  await button(page, 'Exit Sample').click();
  await total(page, '3,415');
  assert.equal(hash(page), '');
  assert.equal(await button(page, 'Exit Sample').count(), 0);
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

test('the Dates picker never publishes an inverted year range', async t => {
  const page = await start(t, '#/overview?sample=1&y=2023');
  await total(page, '532');
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  const startYear = page.getByRole('combobox', { name: 'Capture Years From' });
  await startYear.selectOption('2024');
  assert.equal(await button(page, 'Apply').isDisabled(), true);
  await startYear.selectOption('2022');
  await button(page, 'Apply').click();
  assert.equal(hash(page), '#/overview?sample=1&y=2022-2023');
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
  await button(page, 'Reset all filters').waitFor();
  assert.match(hash(page), /cbrand=Unavailable/);
});

test('Culling updates its five cards with one summary query per filter change', async t => {
  const page = await start(t, '?perf=1#/culling?sample=1');
  const values = page.locator('.kpi-value');
  const copyShare = page.locator('.kpi-card').filter({ hasText: 'Virtual Copies' }).locator('.kpi-sub');
  await total(page, '3,415');
  assert.deepEqual(await values.allTextContents(), ['3,415', '817', '1,129', '53', '484']);
  assert.equal(await copyShare.innerText(), '1.5% of 3,468 matching entries');

  // Measure the update alone, independent of Strict Mode's initial effect replay.
  await page.evaluate(() => {
    window.__lrstatPerf.reset();
    location.hash = '#/culling?sample=1&vc=1';
  });
  await total(page, '3,468');
  assert.deepEqual(await values.allTextContents(), ['3,468', '830', '1,152', '53', '491']);
  assert.equal(await copyShare.innerText(), '1.5% of 3,468 matching entries');
  const queries = await page.evaluate(() => window.__lrstatPerf.getReport().queries.map(q => q.name));
  assert.deepEqual(queries.filter(name => ['summaryKpis', 'developStats', 'cullingKpis'].includes(name)),
    ['cullingKpis']);
});

test('one Explorer gesture adds one entry and Back restores the original Culling measure', async t => {
  const page = await start(t, '#/culling?sample=1');
  await page.getByRole('group', { name: 'Camera Model rate' }).getByText('3★+').click();
  const source = hash(page);
  assert.match(source, /v.cam=stars/);
  await button(page, 'Open Rated 3★ or Higher by Camera Model in Chart Explorer').click();
  const slider = page.locator('#exp-topn');
  await slider.waitFor();
  assert.equal(await slider.inputValue(), '15');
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
  assert.notEqual(changed, before);
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('#exp-topn')?.value === '15');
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

test('manual fragment edits and history restore Cleanup without transferring a draft', async t => {
  const page = await start(t, '#/cleanup?sample=1&v.field=country');
  await page.getByPlaceholder('Search country...').waitFor();
  await page.evaluate(() => { location.hash = '#/cleanup?sample=1&v.field=lens'; });
  await page.getByPlaceholder('Search lens...').waitFor();
  const pattern = page.getByPlaceholder(/^Regex pattern/).first();
  await pattern.fill('PRIVATE draft');
  await page.goBack();
  await page.getByPlaceholder('Search country...').waitFor();
  assert.equal(await pattern.inputValue(), '');
  await page.goForward();
  await page.getByPlaceholder('Search lens...').waitFor();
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
  await page.locator('.gps-map-stage canvas').first().waitFor();
  await button(page, 'Location Names').click();
  assert.equal(hash(page), startHash + '&v.by=source');
  await link(page, 'Gear & Optics').click();
  assert.equal(hash(page), '#/gear?sample=1&' + area);
  await page.goBack();
  await page.locator('.gps-map-stage canvas').first().waitFor();
  assert.equal(await button(page, 'Location Names').getAttribute('aria-pressed'), 'true');
  await page.goBack();
  await page.waitForFunction(() => location.hash.endsWith('165,-165'));
  assert.equal(hash(page), startHash);
  await page.goForward();
  await page.goForward();
  await active(page, 'Gear & Optics');
  assert.equal(hash(page), '#/gear?sample=1&' + area);
});

test('copying a link omits private filters and viewport by default without changing history', async t => {
  const path = '#/travel?sample=1&bbox=-15,30,170,-170&kw=PRIVATE+label&v.view=-25,40,165,-165&v.by=source';
  const page = await start(t, '?perf=1' + path);
  await active(page, 'Travel & Map');
  await page.setViewportSize({ width: 375, height: 720 });
  const originalLength = await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async value => { window.copied = value; } },
    });
    return history.length;
  });
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  const preview = page.getByRole('textbox', { name: /View link/ });
  const clean = origin + '/#/travel?sample=1&v.by=source';
  assert.equal(await preview.inputValue(), clean);
  const dialog = page.getByRole('dialog', { name: 'Copy view link' });
  assert.equal(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth), true);
  await button(page, 'Copy link').click();
  await dialog.getByText('Link copied').waitFor();
  assert.equal(await page.evaluate(() => window.copied), clean);
  await page.getByRole('checkbox', { name: 'Include filters and map area' }).check();
  assert.equal(await preview.inputValue(), origin + '/' + path);
  assert.equal(await preview.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await button(page, 'Copy link').click();
  await dialog.getByText('Link copied').waitFor();
  assert.equal(await page.evaluate(() => window.copied), origin + '/' + path);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => history.length), originalLength);
  assert.equal(page.url(), origin + '/?perf=1' + path);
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
  assert.equal(await body.isDisabled(), true);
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
