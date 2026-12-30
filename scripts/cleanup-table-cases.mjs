import assert from 'node:assert/strict';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const filter = (panel, label) => panel.getByRole('searchbox', { name: 'Filter ' + label, exact: true });

export function registerTableTests({ test, openSampleCameras, readWorkspace, openApp, selectFile, snapshot }) {
  test('column controls sort and filter the view while rename previews and rules retain their full scope', async t => {
    const { page, cameras, rename, name, merge, rules } = await openSampleCameras(t);
    const before = await readWorkspace(page);
    const rows = cameras.locator('tbody tr[aria-current]');
    const counts = () => rows.evaluateAll(rs => rs.map(r => Number(r.cells[4].textContent.replaceAll(',', ''))));
    assert.equal(await page.locator('.cleanup-dot, .cleanup-badge').count(), 0);
    const original = await counts();
    const sort = button(cameras, 'Sort by Items');
    await sort.click();
    assert.deepEqual(await counts(), [...original].sort((a, b) => a - b));
    await sort.click();
    assert.deepEqual(await counts(), [...original].sort((a, b) => b - a));
    await sort.click();
    assert.deepEqual(await counts(), original);

    await button(cameras, 'Filter Camera').click();
    await filter(cameras, 'Camera').fill('ILCE-7RM3');
    await button(cameras, 'Filter Items').click();
    await filter(cameras, 'Items').fill('>643');
    assert.equal(await rows.count(), 0);
    await filter(cameras, 'Items').press('Escape');
    assert.deepEqual(await counts(), [643]);
    await rename.click();
    await name.fill('Fujifilm X100F');
    await merge.waitFor();
    await button(cameras, 'Cancel').click();
    assert.equal(await filter(cameras, 'Camera').inputValue(), 'ILCE-7RM3');
    await rules.click();
    await button(cameras, /^2\. Exact aliases/).click();
    await button(cameras, 'Sort by From').click();
    await button(cameras, 'Filter From').click();
    await filter(cameras, 'From').fill('no-such-camera');
    assert.equal(await cameras.getByRole('checkbox').count(), 0);
    await filter(cameras, 'From').press('Escape');
    assert.ok(await cameras.getByRole('checkbox').count() > 0);
    assert.deepEqual(await readWorkspace(page), before);
    await button(cameras, 'Filter From').click();
    await filter(cameras, 'From').fill('FC7303');
    // Controlled checkboxes reflect the committed rules after the async save.
    const alias = cameras.getByRole('checkbox', { name: 'Toggle alias FC7303' });
    await alias.click();
    await cameras.getByRole('button', { name: 'Undo', exact: true, disabled: false }).waitFor();
    assert.equal(await alias.isChecked(), false);
    const changed = await readWorkspace(page);
    const { updatedAt } = changed.cleanupRules.camera.aliases.find(a => a.from === 'FC7303');
    assert.equal(updatedAt, new Date(updatedAt).toISOString());
    assert.deepEqual(changed.cleanupRules.camera.aliases, before.cleanupRules.camera.aliases.map(a =>
      a.from === 'FC7303' ? { ...a, enabled: false, updatedAt } : a));
  });

  test('cleanup controls match their row layout and fit at phone and tablet widths', async t => {
    const { page } = await openSampleCameras(t);
    await page.setViewportSize({ width: 768, height: 850 });
    const categories = page.getByRole('group', { name: 'Rule category' });
    await button(categories, 'Lenses').click();
    const lenses = page.getByRole('region', { name: 'Lenses', exact: true });
    const filter = lenses.getByLabel('Filter lenses', { exact: true });
    await filter.waitFor();
    assert.equal(await filter.evaluate(select => getComputedStyle(select).appearance), 'none');
    await button(lenses, /^All groups/).click();
    const lensHead = lenses.locator('.lens-workspace .review-columns');
    const toolbarLayout = head => head.evaluate(el => {
      const style = getComputedStyle(el);
      const left = el.firstElementChild.getBoundingClientRect().left;
      return [style.display, Math.abs(left - el.getBoundingClientRect().left) < 1, style.flexWrap];
    });
    assert.deepEqual(await toolbarLayout(lensHead), ['flex', true, 'wrap']);
    await button(lensHead, 'Sort by Items').press('Enter');
    assert.equal(await lensHead.locator('[aria-sort]').getAttribute('aria-sort'), 'ascending');
    await button(lenses, 'Lens rules').click();
    await button(lenses, /Identification/).click();
    await lenses.getByRole('table').waitFor();
    for (const selector of ['html', 'main', '.cleanup-categories', '.lens-review']) {
      assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1), selector);
    }
    await button(categories, 'Countries').click();
    const countries = page.getByRole('region', { name: 'Countries', exact: true });
    await button(countries, 'Rename Japan').waitFor();
    for (const selector of ['html', 'main', '.cleanup-categories', '.camera-review']) {
      assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1), selector);
    }
    const mappingHead = countries.locator('.mapping-list .review-columns');
    assert.equal(await mappingHead.evaluate(el => getComputedStyle(el).display), 'table-row');
    const columnAlignment = await mappingHead.evaluate(head => {
      const row = head.closest('table').tBodies[0].rows[0];
      return [...head.cells].map((cell, index) => {
        const header = cell.getBoundingClientRect();
        const body = row.cells[index].getBoundingClientRect();
        return Math.abs(header.left - body.left) < 1 && Math.abs(header.right - body.right) < 1;
      });
    });
    assert.deepEqual(columnAlignment, [true, true, true, true]);
    await page.setViewportSize({ width: 390, height: 850 });
    assert.deepEqual(await toolbarLayout(mappingHead), ['flex', true, 'wrap']);
    await button(mappingHead, 'Filter Items').press('Enter');
    await countries.getByRole('searchbox', { name: 'Filter Items' }).waitFor();
    for (const selector of ['html', 'main', '.camera-review', '.review-columns']) {
      assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1), selector);
    }
  });

  test('pending rows match the badge and resolving the last one clears the header indicator', async t => {
    const page = await openApp(t);
    const file = snapshot('Places.lrstat', 5, {
      country_raw: ['Türkiye', 'Vatican City', 'Frnce', 'Frnce', 'United Kingdom'],
    });
    await selectFile(page, file);
    const link = page.getByRole('link', { name: 'Cleanup Rules', exact: true });
    await link.locator('.cleanup-dot').waitFor();
    await link.click();
    const category = button(page.getByRole('group', { name: 'Rule category' }), 'Countries');
    assert.equal(await category.locator('.cleanup-badge').innerText(), '1');
    await category.click();
    const panel = page.getByRole('region', { name: 'Countries', exact: true });
    const queueBadge = button(panel, 'Needs review (1)').locator('.cleanup-badge');
    assert.equal(await queueBadge.innerText(), '1');
    await button(panel, 'Needs review (1)').click();
    await button(panel, 'Rename Frnce').waitFor();
    assert.equal(await panel.locator('tbody tr[aria-current]').count(), 1);
    await button(panel, 'Rename Frnce').click();
    await panel.getByLabel('Display name', { exact: true }).fill('France');
    await button(panel, 'Save global rename').click();
    await link.locator('.cleanup-dot').waitFor({ state: 'detached' });
    assert.equal(await category.locator('.cleanup-badge').count(), 0);
    await queueBadge.waitFor({ state: 'detached' });
    await button(panel, 'Rename United Kingdom').waitFor();
    await button(panel, 'Rename Türkiye').waitFor();
    await button(panel, 'Rename Vatican City').waitFor();
    await button(panel, 'Undo').click();
    await link.locator('.cleanup-dot').waitFor();
    assert.equal(await queueBadge.innerText(), '1');
  });

  test('Countries shows automatic region matches without adding findings or saved rules', async t => {
    const page = await openApp(t);
    const raw = ['Cape Verde', 'Cabo Verde', 'Côte d’Ivoire', 'French Polynesia', 'Cayman Islands', 'Türkiye', 'Vatican City'];
    await selectFile(page, snapshot('Countries.lrstat', raw.length, { country_raw: raw }));
    await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    const category = button(page.getByRole('group', { name: 'Rule category' }), 'Countries');
    await category.click();
    const panel = page.getByRole('region', { name: 'Countries', exact: true });
    const row = name => panel.getByRole('row').filter({ has: button(page, 'Rename ' + name) });
    await row('Cape Verde').waitFor();
    assert.equal(await panel.locator('tr[aria-current]').count(), raw.length);
    assert.equal(await category.locator('.cleanup-badge').count(), 0);
    assert.equal(await button(panel, /Needs review/).count(), 0);
    const original = await readWorkspace(page);
    const search = panel.getByRole('searchbox', { name: 'Search countries' });
    await search.fill('Cabo Verde');
    assert.equal(await panel.locator('tr[aria-current]').count(), 2);
    assert.match(await row('Cape Verde').innerText(), /Maps to Cabo Verde/);
    assert.doesNotMatch(await row('Cabo Verde').innerText(), /Maps to/);
    await search.press('Escape');

    await page.setViewportSize({ width: 390, height: 850 });
    assert.match(await row('Côte d’Ivoire').innerText(), /Maps to Côte d'Ivoire/);
    await button(row('French Polynesia'), 'Why this display name for French Polynesia?').click();
    await button(panel, /3\. Map regions.*Fr\. Polynesia/).click();
    const regions = panel.getByRole('table', { name: 'Country map regions' });
    const match = regions.locator('.camera-match');
    await match.waitFor();
    assert.deepEqual(await match.getByRole('cell').allTextContents(), ['Fr. Polynesia', 'French Polynesia']);
    await button(regions, 'Filter Alternate names').click();
    await filter(regions, 'Alternate names').fill('East Timor');
    assert.deepEqual(await regions.locator('tbody td').allTextContents(), ['Timor-Leste', 'East Timor']);
    assert.ok(await regions.evaluate(el => el.scrollWidth <= el.parentElement.clientWidth + 1));
    await button(panel, 'Country list').click();
    await row('Vatican City').waitFor();
    assert.deepEqual(await readWorkspace(page), original);
  });

  test('lens column filters compose with the queue and badges follow the saved snapshot, including Undo', async t => {
    const page = await openApp(t);
    const file = snapshot('Pending.lrstat', 5, {
      camera_raw: Array(5).fill('ILCE-7R'), camera_sn: Array(5).fill('A'),
      lens_raw: ['70-200mm F4 OSS', '70-200mm F4 OSS', '70-200mm F4 OSS', 'Mandler 35mm f/2', 'Mandler 35mm f/2'],
    });
    await selectFile(page, file);
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    const link = page.getByRole('link', { name: 'Cleanup Rules', exact: true });
    await link.locator('.cleanup-dot').waitFor();
    await link.click();
    const category = button(page.getByRole('group', { name: 'Rule category' }), 'Lenses');
    const badge = category.locator('.cleanup-badge');
    assert.equal(await badge.innerText(), '2');
    await category.click();
    const panel = page.getByRole('region', { name: 'Lenses', exact: true });
    const count = name => button(panel, name).locator('.cleanup-badge').innerText();
    assert.equal(await count('Needs review (2)'), '2');
    assert.equal(await count('All groups (2)'), '2');
    assert.equal(await count('Decisions (0)'), '0');
    await page.setViewportSize({ width: 320, height: 840 });
    const rows = panel.locator('tbody tr[aria-current]');
    await button(panel, 'Sort by Items').click();
    assert.match(await rows.first().innerText(), /Mandler/);
    await button(panel, 'Filter Identification').click();
    await filter(panel, 'Identification').fill('Unknown brand');
    for (const section of ['.main-nav', '.cleanup-categories .segmented', '.camera-views', '.review-columns', '.review-query-row']) {
      assert.ok(await page.locator(section).evaluate(el => el.scrollWidth <= el.clientWidth + 1), section);
    }
    assert.equal(await rows.count(), 1);
    assert.match(await rows.first().innerText(), /70-200/);
    assert.equal(await badge.innerText(), '2');
    await button(panel, 'Already correct').click();
    assert.equal(await count('Needs review (1)'), '1');
    assert.equal(await count('Decisions (1)'), '1');
    assert.equal(await badge.innerText(), '1');
    await button(panel, 'Undo').click();
    assert.equal(await count('Needs review (2)'), '2');
    assert.equal(await count('Decisions (0)'), '0');
    assert.equal(await badge.innerText(), '2');
    assert.equal(await rows.count(), 1);
    await filter(panel, 'Identification').press('Escape');
    assert.equal(await rows.count(), 2);
  });

  test('lens brand review flags usable fixed lens reports and updates after mapping and Undo', async t => {
    const page = await openApp(t);
    const report = '6.7 mm f/1.7';
    const camera = 'iPhone11,2';
    const file = snapshot('Lens brand review.lrstat', 5, {
      camera_raw: Array(5).fill(camera),
      lens_raw: [report, report, '', 'Unknown', '0.0 mm f/0.0'],
      country_raw: Array(5).fill('United Kingdom'),
    });
    await selectFile(page, file);
    const dot = page.getByRole('link', { name: 'Cleanup Rules', exact: true }).locator('.cleanup-dot');
    await dot.waitFor();
    await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    const categories = page.getByRole('group', { name: 'Rule category' });
    const category = button(categories, 'Lens Brands');
    const badge = category.locator('.cleanup-badge');
    assert.equal(await badge.innerText(), '1');
    assert.equal(await button(categories, 'Lenses').locator('.cleanup-badge').count(), 0);
    await category.click();

    const panel = page.getByRole('region', { name: 'Lens Brands', exact: true });
    const setBrand = button(panel, `Set brand ${report} · ${camera}`);
    await setBrand.waitFor();
    const rows = panel.locator('tbody tr[aria-current]');
    assert.equal(await rows.count(), 4);
    const review = button(panel, 'Needs review (1)');
    await review.click();
    assert.equal(await rows.count(), 1);
    assert.equal(await rows.first().locator('td').nth(2).innerText(), '2');

    await setBrand.click();
    await panel.getByLabel('Brand', { exact: true }).fill('Apple');
    await button(panel, 'Save global mapping').click();
    await dot.waitFor({ state: 'detached' });
    assert.equal(await badge.count(), 0);
    await review.waitFor({ state: 'detached' });
    await rows.filter({ hasText: report }).locator('td').nth(1).getByText('Apple', { exact: true }).waitFor();

    await button(panel, 'Undo').click();
    await dot.waitFor();
    await review.waitFor();
    assert.equal(await badge.innerText(), '1');
    await rows.first().locator('td').nth(1).getByText('Unknown', { exact: true }).waitFor();
    assert.equal(await rows.count(), 1);
  });
}
