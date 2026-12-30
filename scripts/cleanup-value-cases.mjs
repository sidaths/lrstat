import assert from 'node:assert/strict';

const button = (panel, name) => panel.getByRole('button', { name, exact: true });

async function openCategory(page, name) {
  await button(page.getByRole('group', { name: 'Rule category' }), name).click();
  return page.getByRole('region', { name, exact: true });
}

export function registerValueTests({ test, openSampleCameras, readWorkspace, failNextWorkspaceWrite }) {
  test('countries protect missing values and require merge approval before a reversible rename', async t => {
    const { page } = await openSampleCameras(t);
    const panel = await openCategory(page, 'Countries');
    const missing = panel.getByRole('row').filter({ hasText: 'Missing country' });
    const japan = panel.getByRole('row').filter({ has: button(page, 'Rename Japan') });
    const rename = button(panel, 'Rename Japan');
    const name = panel.getByLabel('Display name', { exact: true });
    const save = button(panel, 'Save global rename');
    const before = (await readWorkspace(page)).cleanupRules;
    const search = panel.getByRole('searchbox');
    await search.fill('Missing country');
    await missing.waitFor();
    await search.press('Escape');
    assert.match(await missing.innerText(), /425/);
    assert.equal(await missing.getByRole('button', { name: /^Rename/ }).count(), 0);
    // Approval also covers a destination hidden behind the current search.
    await search.fill('Japan');

    await rename.press('Enter');
    await name.press('Escape');
    await rename.and(page.locator(':focus')).waitFor();
    await rename.press('Enter');
    await name.fill('United Kingdom');
    const merge = panel.getByRole('checkbox', { name: 'Merge these names', exact: true });
    await merge.waitFor();
    assert.ok(await save.isDisabled());
    assert.deepEqual((await readWorkspace(page)).cleanupRules, before);
    await merge.check();
    await save.click();
    const merged = japan.filter({ hasText: 'United Kingdom' });
    await merged.waitFor();
    await merged.getByRole('cell', { name: '446', exact: true }).waitFor();
    const saved = (await readWorkspace(page)).cleanupRules;
    assert.ok(saved.country.aliases.some(a => a.from === 'Japan' && a.to === 'United Kingdom' && a.enabled));

    await button(panel, 'Country rules').click();
    await button(panel, 'Undo').click();
    await panel.getByRole('button', { name: 'Redo', exact: true, disabled: false }).waitFor();
    await button(panel, 'Country list').click();
    await japan.waitFor();
    assert.doesNotMatch(await japan.innerText(), /United Kingdom/);
    assert.deepEqual((await readWorkspace(page)).cleanupRules, before);
    await button(panel, 'Redo').click();
    await merged.waitFor();
    assert.deepEqual((await readWorkspace(page)).cleanupRules, saved);
  });

  test('a failed lens brand mapping keeps its draft and a successful retry can be undone', async t => {
    const { page } = await openSampleCameras(t);
    const panel = await openCategory(page, 'Lens Brands');
    const sigma = /^Set brand Sigma 85mm/;
    const row = panel.getByRole('row').filter({ has: page.getByRole('button', { name: sigma }) });
    const before = await readWorkspace(page);
    await panel.getByRole('button', { name: sigma }).click();
    const brand = panel.getByLabel('Brand', { exact: true });
    const save = button(panel, 'Save global mapping');
    await brand.fill('Studio Optics');
    await failNextWorkspaceWrite(page);
    await save.click();
    await panel.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
    assert.equal(await brand.inputValue(), 'Studio Optics');
    assert.deepEqual(await readWorkspace(page), before);

    await save.click();
    await row.filter({ hasText: 'Studio Optics' }).waitFor();
    await row.getByRole('cell', { name: '90', exact: true }).waitFor();
    await row.getByRole('button', { name: /Why this brand/ }).click();
    const steps = panel.getByRole('list').filter({ hasText: 'Exact mappings' });
    await steps.getByRole('button', { name: /Exact mappings.*Changed.*Studio Optics/ }).waitFor();
    await steps.getByRole('button', { name: /Fallback patterns.*Overridden.*Sigma/ }).click();
    const highlighted = panel.locator('tr.camera-match');
    assert.match(await highlighted.innerText(), /Sigma/);
    await button(panel, 'Brand list').click();
    const saved = await readWorkspace(page);
    assert.ok(saved.cleanupRules.lensBrand.aliases.some(a =>
      a.from === 'Sigma 85mm F1.4 DG HSM Art' && a.to === 'Studio Optics' && a.enabled));
    assert.deepEqual(saved.lensProfiles, before.lensProfiles);
    await button(panel, 'Undo').click();
    await panel.getByRole('button', { name: 'Redo', exact: true, disabled: false }).waitFor();
    await row.filter({ hasNotText: 'Studio Optics' }).waitFor();
    assert.deepEqual(await readWorkspace(page), before);
  });

  test('lens brand final formatting changes the displayed brand and supports Undo and Redo', async t => {
    const { page } = await openSampleCameras(t);
    const panel = await openCategory(page, 'Lens Brands');
    const row = panel.getByRole('row').filter({ has: page.getByRole('button', { name: /^Set brand Sigma 85mm/ }) });
    const brand = row.getByRole('cell').nth(1);
    const steps = panel.getByRole('list').filter({ hasText: 'Fallback patterns' });
    const formatted = steps.getByRole('button', { name: /^4\. Final formatting Changed SIGMA$/ });
    const before = await readWorkspace(page);
    await brand.getByText('Sigma', { exact: true }).waitFor();

    await button(panel, 'Brand rules').click();
    await panel.getByRole('button', { name: /^4\. Final formatting/ }).click();
    await panel.getByPlaceholder(/^Regex pattern/).fill('^Sigma$');
    await panel.getByPlaceholder(/^Replacement/).fill('SIGMA');
    await button(panel, 'Add Post-Regex').click();
    await panel.getByRole('checkbox', { name: 'Toggle post-regex ^Sigma$', exact: true }).waitFor();

    await button(panel, 'Brand list').click();
    await brand.getByText('SIGMA', { exact: true }).waitFor();
    await row.getByRole('button', { name: /Why this brand/ }).click();
    await steps.getByRole('button', { name: /^2\. Fallback patterns.* Sigma$/ }).waitFor();
    await formatted.waitFor();
    const saved = await readWorkspace(page);
    assert.ok(saved.cleanupRules.lensBrand.postRegexes.some(rule =>
      rule.pattern === '^Sigma$' && rule.replacement === 'SIGMA' && rule.enabled));
    assert.deepEqual(saved.cleanupRules.lensBrand.aliases, before.cleanupRules.lensBrand.aliases);
    assert.deepEqual(saved.cleanupRules.lensBrand.regexes, before.cleanupRules.lensBrand.regexes);
    assert.deepEqual(saved.lensProfiles, before.lensProfiles);

    await button(panel, 'Undo').click();
    await brand.getByText('Sigma', { exact: true }).waitFor();
    await steps.getByRole('button', { name: /^4\. Final formatting Sigma$/ }).waitFor();
    assert.deepEqual(await readWorkspace(page), before);

    await button(panel, 'Redo').click();
    await brand.getByText('SIGMA', { exact: true }).waitFor();
    await formatted.waitFor();
    assert.deepEqual(await readWorkspace(page), saved);
  });
}
