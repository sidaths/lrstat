import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let server, browser, origin;
before(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-tests/location-develop-filters',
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

async function openSample(t, path, { perf = false, ...options } = {}) {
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
  await page.goto(origin + (perf ? '/?perf=1' : '/') + '#/' + path);
  return page;
}

test('searching a collapsed Cities group on mobile applies a shareable filter within the country', async t => {
  const page = await openSample(t, 'overview?sample=1&country=Japan', {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  const trigger = page.locator('[data-filter-id="location"] .sfd-trigger');
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Locations filter' });
  const countries = dialog.getByRole('group', { name: 'Countries', exact: true });
  const cities = dialog.getByRole('group', { name: 'Cities', exact: true });
  const cityDisclosure = cities.getByRole('button', { name: 'Cities', exact: true });
  const paris = cities.getByRole('checkbox', { name: 'Paris 0', exact: true });
  const tokyo = cities.getByRole('checkbox', { name: /^Tokyo\b/ });
  // Japan's two matching cities fit without expanding the hidden zero-match rows.
  await tokyo.waitFor();
  assert.equal(await cityDisclosure.getAttribute('aria-expanded'), 'true');
  assert.equal(await countries.getByRole('button', { name: 'Countries' }).getAttribute('aria-expanded'), 'false');
  await cities.getByRole('button', { name: /^Show \d+ with 0 matches$/ }).tap();
  await paris.waitFor();
  await cities.getByRole('button', { name: /^Hide \d+ with 0 matches$/ }).tap();
  await paris.waitFor({ state: 'hidden' });
  await cityDisclosure.tap();
  await tokyo.waitFor({ state: 'hidden' });

  const search = dialog.getByRole('textbox', { name: 'Search locations options' });
  await search.fill('Paris');
  await paris.waitFor();
  await cityDisclosure.waitFor({ state: 'hidden' });
  await search.press('Escape');
  assert.equal(await cityDisclosure.getAttribute('aria-expanded'), 'false');
  await paris.waitFor({ state: 'hidden' });

  await search.fill('Tokyo');
  await tokyo.check();
  await dialog.getByRole('button', { name: 'Clear search' }).tap();
  assert.equal(await cityDisclosure.getAttribute('aria-expanded'), 'false');
  await cityDisclosure.getByText('Tokyo', { exact: true }).waitFor();
  const status = dialog.locator('.sfd-footer-meta').filter({ hasText: /^\d+ matching$/ });
  await status.waitFor();
  const count = (await status.textContent()).split(' ')[0];
  assert.ok(Number(count) > 0 && Number(count) < 418);
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.waitForURL(url => url.hash.endsWith('country=Japan&city=Tokyo'));
  await page.reload();
  await page.locator('.kpi-value').first().filter({ hasText: new RegExp(`^${count}$`) }).waitFor();
  assert.match(await trigger.textContent(), /Tokyo/);
  await trigger.click();
  await search.fill('Tokyo');
  await tokyo.uncheck();
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.waitForURL(url => url.hash.endsWith('country=Japan'));
  await page.locator('.kpi-value').first().filter({ hasText: /^418$/ }).waitFor();

  await page.goto(origin + '/#/overview?sample=1&country=Japan&city=Missing+city');
  await page.locator('.kpi-value').first().filter({ hasText: /^0$/ }).waitFor();
  await trigger.click();
  await dialog.getByRole('checkbox', { name: /Missing city \(unavailable\)/ }).press('Space');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.locator('.kpi-value').first().filter({ hasText: /^418$/ }).waitFor();
});

test('desktop Locations opens small groups and keeps large country and city lists collapsed', async t => {
  const page = await openSample(t, 'overview?sample=1', { perf: true });
  await page.locator('.kpi-value').first().filter({ hasText: /^3,415$/ }).waitFor();
  const cityQueries = () => page.evaluate(() => window.__lrstatPerf.getReport().queries
    .filter(query => query.name === 'filterOpts:cities').length);
  assert.equal(await cityQueries(), 0);

  const trigger = page.locator('[data-filter-id="location"] .sfd-trigger');
  const dialog = page.getByRole('dialog', { name: 'Locations filter' });
  const countries = dialog.getByRole('group', { name: 'Countries', exact: true });
  const cities = dialog.getByRole('group', { name: 'Cities', exact: true });
  const countryDisclosure = countries.getByRole('button', { name: 'Countries', exact: true });
  const cityDisclosure = cities.getByRole('button', { name: 'Cities', exact: true });
  const gpsDisclosure = dialog.getByRole('button', { name: 'GPS Coordinates', exact: true });
  const gps = dialog.getByRole('radio', { name: /^Any GPS status/ });
  const offlineDisclosure = dialog.getByRole('button', { name: 'Offline Lookup', exact: true });
  const offline = dialog.getByRole('checkbox', { name: /^Include offline GPS countries/ });
  const search = dialog.getByRole('textbox', { name: 'Search locations options' });
  const collapse = dialog.getByRole('button', { name: 'Collapse all 4 groups', exact: true });
  const expand = dialog.getByRole('button', { name: 'Expand all 4 groups', exact: true });
  const body = dialog.locator('.sfd-body');
  await trigger.press('Enter');
  await cities.waitFor();
  const bodyBounds = await body.boundingBox();
  const collapseBounds = await collapse.boundingBox();
  assert.ok(collapseBounds.y + collapseBounds.height <= bodyBounds.y);
  for (const disclosure of [countryDisclosure, cityDisclosure]) {
    assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
    const bounds = await disclosure.boundingBox();
    assert.ok(bounds.y >= bodyBounds.y && bounds.y + bounds.height <= bodyBounds.y + bodyBounds.height);
  }
  assert.equal(await countries.getByRole('checkbox').count(), 0);
  assert.equal(await cities.getByRole('checkbox').count(), 0);
  assert.equal(await gpsDisclosure.getAttribute('aria-expanded'), 'true');
  assert.ok(await gps.isChecked());
  assert.equal(await offlineDisclosure.getAttribute('aria-expanded'), 'true');
  assert.ok(await offline.isChecked());

  await search.press('Tab');
  await collapse.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Enter');
  for (const disclosure of [countryDisclosure, cityDisclosure, gpsDisclosure, offlineDisclosure]) {
    assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
  }
  const collapsedBody = await body.boundingBox();
  const lastHeading = await offlineDisclosure.boundingBox();
  assert.ok(lastHeading.y + lastHeading.height <= collapsedBody.y + collapsedBody.height);
  const expandedByScroll = await expand.boundingBox();
  assert.ok(expandedByScroll.y >= (await body.boundingBox()).y);
  await page.keyboard.press('Tab');
  await expand.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Space');
  for (const disclosure of [countryDisclosure, cityDisclosure, gpsDisclosure, offlineDisclosure]) {
    assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  }
  await collapse.click();
  await expand.press('Tab');
  await countryDisclosure.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Space');
  assert.equal(await countryDisclosure.getAttribute('aria-expanded'), 'true');
  // The sample has 22 named countries, plus an Unknown bucket.
  const namedCountries = countries.getByRole('checkbox', { name: /^(?!Unknown\b)/ });
  assert.equal(await namedCountries.count(), 22);
  await cityDisclosure.press('Space');
  assert.equal(await cityDisclosure.getAttribute('aria-expanded'), 'true');
  assert.equal(await countryDisclosure.getAttribute('aria-expanded'), 'true');
  assert.equal(await cities.getByRole('checkbox').count(), 20);
  await cities.getByRole('button', { name: 'Show more cities' }).press('Enter');
  assert.equal(await cities.getByRole('checkbox').count(), 26);
  await countryDisclosure.press('Space');
  await search.fill('Mexico');
  await countries.getByRole('checkbox', { name: /^Mexico\b/ }).waitFor();
  await cities.getByRole('checkbox', { name: /^Mexico City\b/ }).waitFor();
  await search.press('Enter');
  assert.ok(await dialog.isVisible());
  await search.press('Escape');
  assert.equal(await countryDisclosure.getAttribute('aria-expanded'), 'false');
  assert.equal(await cityDisclosure.getAttribute('aria-expanded'), 'true');

  await gps.waitFor({ state: 'hidden' });
  await offline.waitFor({ state: 'hidden' });
  await search.fill('Offline Lookup');
  await offlineDisclosure.waitFor({ state: 'hidden' });
  assert.ok(await offline.isChecked());
  await search.press('Escape');
  assert.equal(await offlineDisclosure.getAttribute('aria-expanded'), 'false');
  assert.equal(await gpsDisclosure.getAttribute('aria-expanded'), 'false');
  await offline.waitFor({ state: 'hidden' });
  await offlineDisclosure.press('Space');
  assert.ok(await offline.isChecked());
  assert.equal(await cityQueries(), 1);
});

test('Locations keeps bulk button focus when counts arrive after reopening', async t => {
  const page = await openSample(t, 'overview?sample=1&country=Japan');
  const trigger = page.locator('[data-filter-id="location"] .sfd-trigger');
  const dialog = page.getByRole('dialog', { name: 'Locations filter' });
  const search = dialog.getByRole('textbox', { name: 'Search locations options' });
  const collapse = dialog.getByRole('button', { name: 'Collapse all 4 groups', exact: true });
  const gps = dialog.getByRole('radio', { name: /^Any GPS status \d/ });
  const focus = page.locator(':focus');
  await page.locator('.filter-summary-count').filter({ hasText: /^418 of/ }).waitFor();
  await trigger.click();
  await search.fill('Tokyo');
  await dialog.getByRole('checkbox', { name: /^Tokyo\b/ }).check();
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const queryFilters = duckdbEngine.queryFilterOptions.bind(duckdbEngine);
    const queryCities = duckdbEngine.queryCityOptions.bind(duckdbEngine);
    window.linkedCityReads = 0;
    duckdbEngine.queryCityOptions = filters => {
      window.linkedCityReads++;
      return queryCities(filters);
    };
    duckdbEngine.queryFilterOptions = async filters => {
      const options = await queryFilters(filters);
      await new Promise(resolve => { window.releaseFilterCounts = resolve; });
      return options;
    };
  });
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.waitForURL(url => url.hash.endsWith('country=Japan&city=Tokyo'));
  await page.waitForFunction(() => typeof window.releaseFilterCounts === 'function');
  await trigger.press('Enter');
  await collapse.waitFor();
  await search.press('Tab');
  await collapse.and(focus).waitFor();
  const bodyScroll = () => dialog.locator('.sfd-body').evaluate(body => body.scrollTop);
  const revealedScroll = await bodyScroll();
  assert.equal(await gps.count(), 0);

  await page.evaluate(() => window.releaseFilterCounts());
  await gps.waitFor();
  assert.equal(await page.evaluate(() => window.linkedCityReads), 1);
  assert.equal(await collapse.and(focus).count(), 1);
  assert.equal(await bodyScroll(), revealedScroll);
  await page.keyboard.press('Space');
  assert.equal(await dialog.locator('.sfd-section-disclosure[aria-expanded="false"]').count(), 4);
});

test('Develop tile clicks narrow the displayed population and can be cleared in Edits', async t => {
  const page = await openSample(t, 'develop?sample=1&feat=cropped,masks');
  const tiles = page.getByRole('region', { name: 'Develop and Editing KPIs' });
  const adjusted = tiles.getByRole('button', { name: /^Adjusted / });
  const masks = tiles.getByRole('button', { name: /^Masks / });
  const aiMasks = tiles.getByRole('button', { name: /with AI$/ });
  const params = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  await adjusted.and(page.locator(':enabled')).waitFor();
  await adjusted.press('Enter');
  await masks.and(page.locator(':enabled')).waitFor();
  await masks.click();
  assert.equal(await masks.getAttribute('aria-pressed'), 'true');
  await aiMasks.and(page.locator(':enabled')).waitFor();
  const count = (await aiMasks.innerText()).trim().split(' ')[0];
  await aiMasks.click();
  assert.equal(params().get('develop'), 'adjusted,ai_masks,masks');
  assert.equal(params().get('feat'), 'cropped,masks');
  await page.goto(page.url().replace('/develop?', '/overview?'));
  await page.locator('.kpi-value').first().filter({ hasText: new RegExp(`^${count}$`) }).waitFor();

  const trigger = page.locator('[data-filter-id="edits"] .sfd-trigger');
  await trigger.click();
  const dialog = page.getByRole('dialog');
  const selected = dialog.getByRole('group', { name: 'From Develop (match all)' });
  for (const label of ['Adjusted', 'AI Masks', 'Masks']) {
    await selected.getByRole('checkbox', { name: label, exact: true }).uncheck();
  }
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.waitForURL(url => !url.hash.includes('develop='));
  assert.equal(params().get('feat'), 'cropped,masks');
});

for (const [colorScheme, hasTouch, viewport] of [
  ['light', false, { width: 1320, height: 960 }],
  ['dark', true, { width: 390, height: 844 }],
]) {
  test(`Develop tiles keep their pressed styling after activation in ${colorScheme} mode`, async t => {
    const page = await openSample(t, 'develop?sample=1', { colorScheme, hasTouch, viewport });
    const tiles = page.getByRole('region', { name: 'Develop and Editing KPIs' });
    const aiMasks = tiles.getByRole('button', { name: 'AI Masks 435 with AI', exact: true });
    const cropped = tiles.getByRole('button', { name: /^Cropped / });
    const appearance = tile => tile.evaluate(async el => {
      await new Promise(resolve => requestAnimationFrame(resolve));
      await Promise.all(el.getAnimations().map(animation => animation.finished));
      const { borderTopColor, backgroundColor } = getComputedStyle(el);
      return { borderTopColor, backgroundColor };
    });

    await aiMasks.and(page.locator(':enabled')).waitFor();
    assert.equal(await aiMasks.innerText(), '435 with AI');
    assert.ok((await aiMasks.boundingBox()).height >= 32);
    await aiMasks.press('Space');
    assert.equal(await aiMasks.getAttribute('aria-pressed'), 'true');
    assert.ok(await aiMasks.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'));

    const selected = await appearance(aiMasks);
    const unselected = await appearance(cropped);
    assert.notEqual(selected.borderTopColor, unselected.borderTopColor);
    assert.notEqual(selected.backgroundColor, unselected.backgroundColor);
    if (hasTouch) await cropped.tap();
    else await cropped.click();
    assert.equal(await cropped.getAttribute('aria-pressed'), 'true');
    if (!hasTouch) assert.ok(await cropped.evaluate(el => el.matches(':hover')));
    assert.deepEqual(await appearance(cropped), selected);
  });
}

test('a linked zero-match Develop filter can be cleared from the active tile', async t => {
  const page = await openSample(t, 'develop?sample=1&develop=ai_denoise&media=v');
  const tile = page.getByRole('button', { name: /^AI Denoise / });
  await tile.filter({ has: page.getByText('0', { exact: true }) }).waitFor();
  assert.equal(await tile.getAttribute('aria-pressed'), 'true');
  await tile.click();
  await page.waitForURL(url => url.hash.endsWith('media=v'));
  assert.equal(await tile.isDisabled(), true);
});
