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
    assert.deepEqual(changed.cleanupRules.camera.aliases, before.cleanupRules.camera.aliases.map(a =>
      a.from === 'FC7303' ? { ...a, enabled: false } : a));
  });

  test('pending rows match the badge and resolving the last one clears the header indicator', async t => {
    const page = await openApp(t);
    const file = snapshot('Places.lrstat', 3, { country_raw: ['Türkiye', 'Türkiye', 'United Kingdom'] });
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
    await button(panel, 'Rename Türkiye').waitFor();
    assert.equal(await panel.locator('tbody tr[aria-current]').count(), 1);
    await button(panel, 'Rename Türkiye').click();
    await panel.getByLabel('Display name', { exact: true }).fill('Turkey');
    await button(panel, 'Save global rename').click();
    await link.locator('.cleanup-dot').waitFor({ state: 'detached' });
    assert.equal(await category.locator('.cleanup-badge').count(), 0);
    await queueBadge.waitFor({ state: 'detached' });
    await button(panel, 'Rename United Kingdom').waitFor();
    await button(panel, 'Undo').click();
    await link.locator('.cleanup-dot').waitFor();
    assert.equal(await queueBadge.innerText(), '1');
  });
}
