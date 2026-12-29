import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { holdWorkspaceLock } from './workspace-lock.mjs';

let server, browser, origin;
before(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-tests/selection-comparison',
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

async function checkDropdownAlignment(dialog, count) {
  const dropdowns = dialog.locator('.saved-filter-select');
  assert.equal(await dropdowns.count(), count);
  for (const control of await dropdowns.all()) {
    const select = control.getByRole('combobox');
    const [input, chevron] = await Promise.all([select.boundingBox(), control.locator('svg').boundingBox()]);
    assert.ok(input && chevron);
    assert.ok(Math.abs(input.y + input.height / 2 - chevron.y - chevron.height / 2) <= 0.5);
    assert.ok(Math.abs(input.x + input.width - chevron.x - chevron.width - 10) <= 0.5);
    assert.equal(await select.evaluate(el => getComputedStyle(el).appearance), 'none');
  }
}

test('saves and loads filters on a small phone and shares the list with Compare', async t => {
  const context = await browser.newContext({
    viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true,
    locale: 'en-US', reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(15000);

  const compare = page.getByRole('button', { name: 'Compare selections', exact: true });
  const savedFilters = page.getByRole('button', { name: 'Saved filters', exact: true });
  const saved = page.getByRole('dialog', { name: 'Saved filters' });
  const load = saved.getByLabel('Load saved filters');
  const dialog = page.getByRole('dialog', { name: 'Compare selections' });
  const table = dialog.getByRole('table', { name: 'Selection comparison results' });
  const row = label => table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: label, exact: true }) });
  const cells = label => row(label).getByRole('cell').allTextContents();
  const a = dialog.getByLabel('Selection A', { exact: true });
  const b = dialog.getByLabel('Selection B', { exact: true });
  const allPhotos = 'All sample photos — all shooting dates and camera models for comparison';

  async function openAt(query = '') {
    await page.goto(`${origin}/#/overview?sample=1${query}`);
  }

  async function save(name) {
    await savedFilters.tap();
    await saved.getByLabel('Name for current filters').fill(name);
    await saved.getByRole('button', { name: 'Save current filters', exact: true }).click();
    await saved.getByText(`Saved ${name}.`).waitFor();
    assert.equal(await load.locator('option:checked').textContent(), name);
    await page.keyboard.press('Escape');
    await saved.waitFor({ state: 'hidden' });
    assert.ok(await savedFilters.evaluate(button => button === document.activeElement));
  }

  await openAt();
  await compare.tap();
  await dialog.getByText('Save two sets of filters', { exact: false }).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await compare.evaluate(button => button === document.activeElement));
  await save(allPhotos);

  await openAt('&y=2023');
  await save('2023 photos');
  await compare.click();
  await row('Matching entries').getByText('532', { exact: true }).waitFor();
  assert.deepEqual(await cells('Matching entries'), ['3,415', '532', '-2,883']);
  assert.match((await cells('Flagged as picked'))[0], /23\.92%817 of 3,415/);
  assert.match((await cells('Rated 3★ or higher'))[0], /33\.06%1,129 of 3,415/);
  for (const width of [320, 1440, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await checkDropdownAlignment(dialog, 2);
    assert.ok(await dialog.evaluate(el => [el, el.querySelector('table'), ...el.querySelectorAll('select')]
      .every(node => node.scrollWidth <= node.clientWidth + 1)));
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  await openAt('&y=1900');
  await save('Empty year');
  await compare.click();
  await row('Matching entries').getByText('0', { exact: true }).waitFor();
  assert.deepEqual((await cells('Flagged as picked')).slice(1), ['—', '—']);
  await page.reload();
  await compare.click();
  await table.waitFor();
  assert.equal(await a.locator('option:checked').textContent(), '2023 photos');
  assert.equal(await b.locator('option:checked').textContent(), 'Empty year');
  assert.deepEqual(await cells('Matching entries'), ['532', '0', '-532']);
  await b.selectOption({ label: allPhotos });
  await row('Matching entries').getByText('3,415', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Apply filters from selection A' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForURL('**/#/overview?sample=1&y=2023');
  await page.goBack();
  await page.waitForURL('**/#/overview?sample=1&y=1900');

  await savedFilters.click();
  await checkDropdownAlignment(saved, 1);
  await load.selectOption({ label: allPhotos });
  await saved.getByRole('button', { name: 'Apply filters', exact: true }).click();
  await saved.waitFor({ state: 'hidden' });
  await page.waitForURL('**/#/overview?sample=1');
  await page.goBack();
  await page.waitForURL('**/#/overview?sample=1&y=1900');
  await page.goForward();
  await page.waitForURL('**/#/overview?sample=1');

  const observer = await context.newPage();
  observer.on('pageerror', error => errors.push(error.message));
  await observer.goto(`${origin}/#/overview?sample=1`);
  await observer.getByRole('button', { name: 'Compare selections', exact: true }).click();
  const observerA = observer.getByLabel('Selection A', { exact: true });
  const observerB = observer.getByLabel('Selection B', { exact: true });
  await observerB.selectOption({ label: allPhotos });
  assert.equal(await observerA.locator('option:checked').textContent(), '2023 photos');

  await savedFilters.click();
  await load.selectOption({ label: '2023 photos' });
  await saved.getByText('Manage saved filters', { exact: true }).click();
  const remove = saved.getByRole('button', { name: 'Remove saved filters', exact: true });
  await remove.click();
  await saved.getByText('Remove “2023 photos” from saved filters?', { exact: true }).waitFor();
  await saved.getByRole('button', { name: 'Cancel', exact: true }).click();
  await observerB.getByRole('option', { name: '2023 photos' }).waitFor({ state: 'attached' });
  await remove.click();
  await saved.getByRole('button', { name: 'Remove', exact: true }).click();
  await saved.getByText('Removed 2023 photos.').waitFor();
  await observerB.getByRole('option', { name: '2023 photos' }).waitFor({ state: 'detached' });
  assert.equal(await observerA.locator('option:checked').textContent(), 'Empty year');
  assert.equal(await observerB.locator('option:checked').textContent(), allPhotos);
});

test('restoring all former chip filters activates only their six panels', async t => {
  const page = await browser.newPage({ locale: 'en-US', serviceWorkers: 'block' });
  t.after(() => page.context().close());
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const filterKey = new URLSearchParams({
    'cam.exclude': 'Canon EOS 5D Mark IV', 'lens.exclude': 'FE 35mm F1.4 ZA',
    fl35: '25–34 mm', fl: '50–69 mm', hdr: '1', bw: '1', invdate: '1',
    kw: 'golden hour', col: 'Travel Highlights', shoot: '2023.02 London',
  }).toString();
  await page.addInitScript(key => {
    localStorage.setItem('lrstat.workspace.v1', JSON.stringify({
      savedSelections: [{ id: 'trip', name: 'Trip', filterKey: key }],
    }));
  }, filterKey);
  await page.goto(`${origin}/#/overview?sample=1`);
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  await bar.getByRole('button', { name: 'Saved filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Saved filters' });
  await dialog.getByLabel('Load saved filters').selectOption({ label: 'Trip' });
  await dialog.getByRole('button', { name: 'Apply filters', exact: true }).click();
  await bar.getByText('6 active filters', { exact: true }).waitFor();
  const active = bar.locator('.sfd-box.is-active');
  const labels = [
    'Camera Models: All cameras · 1 excluded',
    'Lens Specs: 25–34 mm equiv. · Actual 50–69 mm',
    'Lenses: All lenses · 1 excluded',
    'Ratings & Tags: Keyword: golden hour · Collection: Travel Highlights',
    'Edits: HDR Edit · B&W',
    'Media: Invalid dates · Shoot: 2023.02 London',
  ];
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 860 });
    await bar.getByRole('button', { name: width === 320 ? 'Show filters' : 'Hide filters' }).waitFor();
    assert.equal(await active.count(), labels.length);
    for (const name of labels) await active.getByRole('button', { name, exact: true }).waitFor();
    assert.equal(await bar.locator('.filter-chips, .chip').count(), 0);
    assert.equal(await bar.locator('.filter-summary-values .filter-summary-value').count(), labels.length);
  }
  await bar.getByRole('button', { name: 'Reset all filters' }).click();
  await page.waitForURL('**/#/overview?sample=1');
  assert.equal(await active.count(), 0);
});

test('Compare keeps the latest selections when an earlier query finishes late', async t => {
  const page = await browser.newPage({
    locale: 'en-US', reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.context().close();
    assert.deepEqual(errors, []);
  });
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await page.addInitScript(() => {
    localStorage.setItem('lrstat.workspace.v1', JSON.stringify({ savedSelections: [
      { id: 'empty', name: 'Empty year', filterKey: 'y=1900' },
      { id: 'all', name: 'All sample photos', filterKey: '' },
      { id: 'year', name: '2023 photos', filterKey: 'y=2023' },
    ] }));
  });
  // Overview also requests summary KPIs. Count only Compare queries here.
  await page.goto(`${origin}/#/gear?sample=1`);
  const compare = page.getByRole('button', { name: 'Compare selections', exact: true });
  await compare.waitFor();
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const query = db.querySummaryKpis.bind(db);
    const waiting = new Promise(resolve => { window.releaseComparisonQuery = resolve; });
    window.comparisonQueryYears = [];
    db.querySummaryKpis = async filters => {
      window.comparisonQueryYears.push(filters.yearFrom ?? null);
      const result = await query(filters);
      if (filters.yearFrom === 2023) {
        window.delayedComparisonCount = result.totalShots;
        await waiting;
      }
      return result;
    };
  });

  const dialog = page.getByRole('dialog', { name: 'Compare selections' });
  const selectionB = dialog.getByRole('combobox', { name: 'Selection B' });
  const table = dialog.getByRole('table', { name: 'Selection comparison results' });
  const matches = table.getByRole('row').filter({ hasText: 'Matching entries' });
  const counts = matches.getByRole('cell');
  await compare.click();
  assert.equal(await selectionB.locator('option:checked').textContent(), '2023 photos');
  await dialog.getByRole('status').filter({ hasText: 'Calculating comparison…' }).waitFor();
  await page.waitForFunction(() => window.delayedComparisonCount === 532);
  await selectionB.selectOption({ label: 'Empty year' });
  await table.getByRole('columnheader', { name: 'Selection B, Empty year', exact: true }).waitFor();
  assert.deepEqual(await counts.allTextContents(), ['3,415', '0', '-3,415']);

  await page.evaluate(async () => {
    window.releaseComparisonQuery();
    // Allow the released query and any resulting React update to reach the DOM.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.deepEqual(await counts.allTextContents(), ['3,415', '0', '-3,415']);
  assert.deepEqual(await page.evaluate(() => window.comparisonQueryYears), [null, 2023, 1900]);

  await selectionB.selectOption({ label: 'All sample photos' });
  await table.getByRole('columnheader', { name: 'Selection B, All sample photos', exact: true }).waitFor();
  assert.deepEqual(await counts.allTextContents(), ['3,415', '3,415', '0']);
  assert.deepEqual(await page.evaluate(() => window.comparisonQueryYears), [null, 2023, 1900]);
});

test('phone filter actions fit on one summary row below the active Dates picker', async t => {
  const page = await browser.newPage({
    viewport: { width: 384, height: 700 }, isMobile: true, hasTouch: true,
    reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  t.after(() => page.context().close());
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await page.goto(`${origin}/#/overview?sample=1&y=2010-2012`);

  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const controls = bar.locator('.filter-controls');
  const dates = controls.getByRole('button', { name: 'Dates: 2010–2012', exact: true });
  const summary = bar.locator('.filter-summary');
  const heading = summary.locator('.filter-bar-heading');
  const headingLabel = heading.getByText('Filters', { exact: true });
  const activeCount = heading.getByText('1 active', { exact: true });
  const actions = summary.locator('.filter-bar-actions');
  const search = actions.getByRole('button', { name: 'Search filters', exact: true });
  const saved = actions.getByRole('button', { name: 'Saved filters', exact: true });
  const compare = actions.getByRole('button', { name: 'Compare selections', exact: true });
  const reset = actions.getByRole('button', { name: 'Reset all filters', exact: true });
  const pin = actions.getByRole('button', { name: 'Pin filter summary', exact: true });
  const show = actions.getByRole('button', { name: 'Show filters', exact: true });
  const hide = actions.getByRole('button', { name: 'Hide filters', exact: true });

  async function checkSummary(width, textSize, disclosureLabel) {
    const description = `${width} px at ${textSize} text size`;
    const labels = summary.locator('.filter-action-label-short:visible');
    assert.deepEqual(await labels.allTextContents(), width === 320 ? [] : [disclosureLabel], description);
    const renderedLabels = summary.locator('.filter-bar-heading > span:visible, .filter-action-label-short:visible');
    const clipped = await renderedLabels.evaluateAll(elements => elements.filter(label => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const bounds = label.getBoundingClientRect();
      const button = label.closest('button')?.getBoundingClientRect() ?? bounds;
      return label.scrollWidth > label.clientWidth + 1 || [...range.getClientRects()].some(rect =>
        rect.left < Math.max(bounds.left, button.left) - 1 ||
        rect.right > Math.min(bounds.right, button.right) + 1 ||
        rect.top < button.top - 1 || rect.bottom > button.bottom + 1);
    }).map(label => label.textContent));
    assert.deepEqual(clipped, [], `clipped summary labels at ${description}`);
    assert.ok(await summary.evaluate(el => {
      const card = el.closest('.filter-bar');
      const bounds = el.getBoundingClientRect();
      const panel = card.getBoundingClientRect();
      return bounds.left >= panel.left - 1 && bounds.right <= panel.right + 1 &&
        bounds.top >= panel.top - 1 && bounds.bottom <= panel.bottom + 1 &&
        el.scrollWidth <= el.clientWidth + 1 && card.scrollWidth <= card.clientWidth + 1;
    }), `summary fits inside the filter card at ${description}`);
  }

  await dates.waitFor();
  assert.equal(await bar.locator('button[aria-label="Saved filters"], button[aria-label="Compare selections"]').count(), 2);
  for (const textSize of ['100%', '150%']) {
    if (textSize === '150%') {
      await page.addStyleTag({ content: `
        .filter-summary .filter-action-label-short { font-size: 150%; }
        .filter-summary .filter-bar-heading { font-size: 19.5px; }
        .filter-summary .filter-bar-count { font-size: 16.5px; }
      ` });
    }
    for (const width of [384, 320, 440]) {
      await page.setViewportSize({ width, height: 700 });
      await show.waitFor();
      await dates.waitFor();
      assert.equal(await controls.locator('.sfd-field:visible').count(), 1);
      if (textSize === '100%') {
        const [gridBox, summaryBox] = await Promise.all([controls.boundingBox(), summary.boundingBox()]);
        assert.ok(summaryBox.y >= gridBox.y + gridBox.height - 1);
        const row = await Promise.all(
          [headingLabel, activeCount, search, saved, compare, reset, pin, show].map(element => element.boundingBox())
        );
        const [, , searchBox, savedBox, compareBox] = row;
        const midpoint = savedBox.y + savedBox.height / 2;
        assert.ok(row.every(box => box.y <= midpoint + 1 && box.y + box.height >= midpoint - 1),
          `heading and controls share a row at ${width} px`);
        assert.ok(row.slice(1).every((box, i) => box.x >= row[i].x + row[i].width - 1),
          `heading and controls retain their order at ${width} px`);
        assert.ok([searchBox, savedBox, compareBox].every(box => box.width >= 32 && box.height === 32));
        for (const button of [search, saved, compare, reset]) {
          assert.equal(await button.innerText(), '');
          assert.ok(await button.locator('svg').isVisible());
        }
        assert.ok(await show.locator('svg').isVisible());
      }
      await checkSummary(width, textSize, 'Show');

      await show.tap();
      await hide.waitFor();
      await checkSummary(width, textSize, 'Hide');
      await hide.tap();
    }
  }
});

test('saved filters stay usable in the pinned bar through desktop and phone resizing', async t => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 700 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  t.after(() => page.context().close());
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const summary = bar.locator('.filter-summary');
  const docked = summary.and(page.locator('[data-docked="true"]'));
  const actions = summary.locator('.filter-bar-actions');
  const openSaved = actions.getByRole('button', { name: 'Saved filters', exact: true });
  const compare = actions.getByRole('button', { name: 'Compare selections', exact: true });
  const saved = page.getByRole('dialog', { name: 'Saved filters' });
  const name = saved.getByLabel('Name for current filters');
  const close = saved.getByRole('button', { name: 'Close dialog' });
  await page.addInitScript(() => {
    // CSS can cross the breakpoint before React handles the media query change.
    const resumed = new Promise(resolve => { window.resumeFilterResize = resolve; });
    const addListener = MediaQueryList.prototype.addEventListener;
    MediaQueryList.prototype.addEventListener = function(type, listener, options) {
      if (type === 'change' && this.media === '(max-width: 760px)') {
        return addListener.call(this, type, event => { void resumed.then(() => listener.call(this, event)); }, options);
      }
      return addListener.call(this, type, listener, options);
    };
  });
  await page.goto(`${origin}/#/overview?sample=1&y=2023&gps=yes&pick=picked`);
  await openSaved.waitFor();
  const reset = summary.getByRole('button', { name: 'Reset all filters', exact: true });
  const hide = summary.getByRole('button', { name: 'Hide filters', exact: true });
  const heading = summary.locator('.filter-bar-heading');
  const headingLabel = heading.getByText('Filters', { exact: true });
  const activeCount = heading.getByText('3 active', { exact: true });
  assert.equal(await openSaved.innerText(), 'Saved');
  assert.equal(await compare.innerText(), 'Compare');
  assert.equal(await reset.innerText(), 'Reset');
  assert.equal(await hide.innerText(), 'Hide filters');

  // Match a 320 px window with a 15 px classic scrollbar on overlay-scrollbar hosts too.
  await page.addStyleTag({ content: '@media (max-width: 320px) { body { max-inline-size: 305px; } }' });
  for (const width of [440, 320]) {
    await page.setViewportSize({ width, height: 700 });
    assert.equal(await reset.innerText(), '');
    assert.equal(await reset.getAttribute('title'), 'Reset all filters');
    assert.equal(await hide.innerText(), width === 320 ? '' : 'Hide');
    assert.equal(await hide.getAttribute('title'), 'Hide filters');
    assert.ok(await summary.evaluate(el => el.scrollWidth <= el.clientWidth));
    const row = await summary.boundingBox();
    assert.equal(row.height, 32);
    const [label, count] = await Promise.all([headingLabel.boundingBox(), activeCount.boundingBox()]);
    assert.ok(count.x >= label.x + label.width,
      `the active count stays beside the heading in a ${row.width}px summary at ${width}px viewport`);
  }

  for (const [label, button] of [['Saved filters', openSaved], ['Compare selections', compare]]) {
    await button.waitFor();
    assert.equal(await button.innerText(), '');
    assert.equal(await button.getAttribute('title'), label);
    assert.ok(await button.locator('svg').isVisible());
    const bounds = await button.boundingBox();
    assert.ok(bounds?.width >= 32 && bounds?.height === 32);
    const background = () => button.evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(await background(), 'rgba(0, 0, 0, 0)');
    await button.hover();
    assert.equal(await background(), 'rgba(0, 0, 0, 0)');
  }
  await page.mouse.move(0, 0);
  await openSaved.focus();
  await page.keyboard.press('Tab');
  await compare.and(page.locator(':focus-visible')).waitFor();
  const { backgroundColor, outlineStyle } = await compare.evaluate(button => {
    const style = getComputedStyle(button);
    return { backgroundColor: style.backgroundColor, outlineStyle: style.outlineStyle };
  });
  assert.equal(backgroundColor, 'rgba(0, 0, 0, 0)');
  assert.equal(outlineStyle, 'solid');
  assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.evaluate(() => window.resumeFilterResize());
  await page.setViewportSize({ width: 1440, height: 700 });
  await summary.getByRole('button', { name: 'Saved filters', exact: true }).waitFor();

  await page.evaluate(() => window.scrollTo(0, 500));
  await docked.waitFor();
  await openSaved.click();
  await name.fill('2023 photos');
  await page.setViewportSize({ width: 390, height: 700 });
  assert.equal(await name.inputValue(), '2023 photos');
  await saved.getByRole('button', { name: 'Save current filters' }).click();
  await saved.getByText('Saved 2023 photos.').waitFor();
  await checkDropdownAlignment(saved, 1);
  await close.click();

  const show = bar.getByRole('button', { name: 'Show filters', exact: true });
  await openSaved.and(page.locator(':focus')).waitFor();
  await docked.waitFor();
  await show.waitFor();
  assert.equal(await show.getAttribute('aria-expanded'), 'false');
  assert.equal(await show.innerText(), '');
  assert.equal(await reset.innerText(), '');
  await compare.waitFor();
  await openSaved.click();
  await close.click();
  await openSaved.and(page.locator(':focus')).waitFor();
  await show.press('Enter');
  await hide.waitFor();
  await page.setViewportSize({ width: 761, height: 700 });
  await summary.getByRole('button', { name: 'Saved filters', exact: true }).waitFor();
  assert.equal(await reset.innerText(), 'Reset');
  assert.equal(await compare.innerText(), '');
  assert.ok(await summary.evaluate(el => el.scrollWidth <= el.clientWidth));
  const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.equal(params.get('y'), '2023');
  assert.equal(params.get('gps'), 'yes');
  assert.equal(params.get('pick'), 'picked');
});

test('manages saved filters without changing their IDs or the active selection', async t => {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 320, height: 700 } });
  t.after(() => context.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    if (localStorage.getItem('lrstat.workspace.v1')) return;
    localStorage.setItem('lrstat.workspace.v1', JSON.stringify({
      savedSelections: [
        { id: 'first', name: 'Previous year', filterKey: 'y=2023' },
        { id: 'second', name: 'Canon', filterKey: 'cbrand=Canon' },
      ],
    }));
  });
  await page.goto(`${origin}/#/overview?sample=1&y=2024`);

  const current = page.getByRole('dialog', { name: 'Saved filters', exact: true });
  const button = name => current.getByRole('button', { name, exact: true });
  const select = current.getByLabel('Load saved filters', { exact: true });
  const notice = current.getByRole('status');
  await page.getByRole('button', { name: 'Saved filters', exact: true }).click();
  await select.selectOption('first');
  const manage = current.getByText('Manage saved filters', { exact: true });
  await manage.click();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    const positions = await Promise.all(['Move saved filter up', 'Move saved filter down', 'Remove saved filters']
      .map(label => button(label).boundingBox()));
    assert.ok(positions.every(box => Math.abs(box.y - positions[0].y) < 2));
    assert.ok(await current.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  const newSelectionName = current.getByLabel('Name for current filters');
  await newSelectionName.fill('Fresh selection');
  await button('Rename').click();
  const name = current.getByLabel('New name', { exact: true });
  await name.fill('Discarded draft');
  await newSelectionName.waitFor({ state: 'hidden' });
  await manage.click();
  await button('Apply filters').and(page.locator(':enabled')).waitFor();
  await button('Save current filters').and(page.locator(':enabled')).waitFor();
  assert.equal(await newSelectionName.inputValue(), 'Fresh selection');
  await manage.click();
  await button('Rename').click();
  assert.equal(await name.inputValue(), 'Previous year');
  await name.fill('Canon');
  await button('Save name').click();
  await current.getByRole('alert').getByText('A saved filter already uses this name.', { exact: true }).waitFor();
  await name.fill('Year to compare');
  await button('Save name').click();
  await notice.getByText('Renamed to Year to compare.', { exact: true }).waitFor();
  assert.equal(await select.inputValue(), 'first');
  await button('Move saved filter down').click();
  await notice.getByText('Moved Year to compare down.', { exact: true }).waitFor();
  assert.deepEqual(await select.locator('option').allTextContents(), ['Canon', 'Year to compare']);

  await button('Replace').click();
  await current.getByText(/Replace the filters in “Year to compare” with .*2024/).waitFor();
  const other = await context.newPage();
  await other.goto(`${origin}/#/overview?sample=1`);
  await holdWorkspaceLock(other, async () => {
    await button('Replace filters').click();
    await other.evaluate(() => {
      const key = 'lrstat.workspace.v1';
      const storage = JSON.parse(localStorage.getItem(key));
      storage.savedSelections.find(item => item.id === 'first').filterKey = 'y=2022';
      localStorage.setItem(key, JSON.stringify(storage));
    });
  });
  await current.getByRole('alert').getByText(/another tab/).waitFor();
  await button('Replace filters').and(page.locator(':disabled')).waitFor();
  await button('Cancel').click();
  await button('Replace').click();
  await button('Replace filters').click();
  await notice.getByText('Replaced filters for Year to compare.', { exact: true }).waitFor();
  assert.match(new URL(page.url()).hash, /y=2024/);

  const entries = await page.evaluate(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1')).savedSelections);
  assert.deepEqual(entries, [
    { id: 'second', name: 'Canon', filterKey: 'cbrand=Canon' },
    { id: 'first', name: 'Year to compare', filterKey: 'y=2024' },
  ]);
  await select.selectOption('second');
  await button('Apply filters').click();
  await page.waitForURL('**/#/overview?sample=1&cbrand=Canon');
  await page.getByRole('button', { name: 'Compare selections', exact: true }).click();
  const compare = page.getByRole('dialog', { name: 'Compare selections', exact: true });
  assert.deepEqual(await compare.getByLabel('Selection A', { exact: true }).locator('option').allTextContents(),
    ['Canon', 'Year to compare']);
});

test('compares and reloads a saved union with a legacy single keyword', async t => {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
  t.after(() => context.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const saved = page.getByRole('dialog', { name: 'Saved filters', exact: true });
  const compare = page.getByRole('dialog', { name: 'Compare selections', exact: true });
  const openSaved = page.getByRole('button', { name: 'Saved filters', exact: true });
  async function save(name) {
    await openSaved.click();
    await saved.getByLabel('Name for current filters').fill(name);
    await saved.getByRole('button', { name: 'Save current filters', exact: true }).click();
    await saved.getByText(`Saved ${name}.`).waitFor();
    await page.keyboard.press('Escape');
    await saved.waitFor({ state: 'hidden' });
  }

  await page.goto(`${origin}/#/overview?sample=1&kw=golden+hour`);
  await save('Golden hour');
  const union = '#/overview?sample=1&kw=Missing%2C+label%7Cdetails&kw=architecture&kw=golden+hour&shoot=2023.01+London&shoot=2024.02+Paris';
  await page.goto(`${origin}/${union}`);
  await save('Tag union');
  await page.reload();
  await page.getByRole('button', { name: 'Compare selections', exact: true }).click();
  await compare.getByLabel('Selection A', { exact: true }).selectOption({ label: 'Golden hour' });
  await compare.getByLabel('Selection B', { exact: true }).selectOption({ label: 'Tag union' });
  const entries = compare.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Matching entries' }) });
  await entries.getByText('342', { exact: true }).first().waitFor();
  assert.deepEqual(await entries.getByRole('cell').allTextContents(), ['342', '2', '-340']);
  await compare.getByText(/Shoots: 2023.01 London, 2024.02 Paris.*Keywords: Missing, label\|details, architecture, golden hour/).waitFor();
  await page.keyboard.press('Escape');
  await compare.waitFor({ state: 'hidden' });

  await openSaved.click();
  const load = saved.getByLabel('Load saved filters', { exact: true });
  const apply = saved.getByRole('button', { name: 'Apply filters', exact: true });
  await load.selectOption({ label: 'Golden hour' });
  await apply.click();
  await page.waitForURL('**/#/overview?sample=1&kw=golden+hour');
  await saved.waitFor({ state: 'hidden' });
  await openSaved.click();
  await load.selectOption({ label: 'Tag union' });
  await apply.click();
  await page.waitForURL('**/' + union);
  await page.getByRole('button', { name: 'Ratings & Tags: 3 keywords: Missing, label|details', exact: true }).waitFor();
});

test('saved filter management recovers from a concurrent reorder and removal', async t => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  const other = await context.newPage();
  await page.addInitScript(() => {
    const key = 'lrstat.workspace.v1';
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, JSON.stringify({
      savedSelections: ['A', 'B', 'C', 'D'].map((name, index) => ({ id: name, name, filterKey: `y=${2022 + index}` })),
    }));
  });

  async function openSavedFilters(tab) {
    tab.setDefaultTimeout(10000);
    await tab.goto(`${origin}/#/overview?sample=1`);
    await tab.getByRole('button', { name: 'Saved filters', exact: true }).click();
    const dialog = tab.getByRole('dialog', { name: 'Saved filters', exact: true });
    await dialog.getByText('Manage saved filters', { exact: true }).click();
    return dialog;
  }

  const current = await openSavedFilters(page);
  const concurrent = await openSavedFilters(other);
  const button = (dialog, name) => dialog.getByRole('button', { name, exact: true });
  const select = current.getByLabel('Load saved filters');
  await select.selectOption('B');
  await holdWorkspaceLock(other, async () => {
    await button(current, 'Move saved filter up').click();
    await other.evaluate(() => {
      const key = 'lrstat.workspace.v1';
      const storage = JSON.parse(localStorage.getItem(key));
      storage.savedSelections.push(storage.savedSelections.shift());
      localStorage.setItem(key, JSON.stringify(storage));
    });
  });
  await current.getByRole('alert').getByText(/order changed in another tab/).waitFor();
  assert.deepEqual(await select.locator('option').allTextContents(), ['B', 'C', 'D', 'A']);
  assert.equal(await select.inputValue(), 'B');

  async function remove(name) {
    await concurrent.getByLabel('Load saved filters').selectOption(name);
    await button(concurrent, 'Remove saved filters').click();
    await button(concurrent, 'Remove').click();
    await concurrent.getByRole('status').getByText(`Removed ${name}.`, { exact: true }).waitFor();
  }

  for (const name of ['A', 'C', 'D']) await remove(name);
  await page.waitForFunction(() => document.querySelector('.saved-filter-load select')?.options.length === 1);
  const newSelectionName = current.getByLabel('Name for current filters');
  await newSelectionName.fill('A new selection');
  await button(current, 'Rename').click();
  await current.getByLabel('New name', { exact: true }).fill('Unsaved rename');
  await remove('B');
  await current.getByRole('alert').getByText('“B” was removed in another tab.', { exact: true }).waitFor();
  assert.equal(await newSelectionName.inputValue(), 'A new selection');
  await button(current, 'Save current filters').click();
  await current.getByRole('status').getByText('Saved A new selection.', { exact: true }).waitFor();
});
