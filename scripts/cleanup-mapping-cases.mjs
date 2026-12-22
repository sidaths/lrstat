import assert from 'node:assert/strict';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const sharedName = 'Fujifilm X100F';
const recordedSony = 'ILCE-7RM3';

// Use the same pair for both checks. Brand mappings target the shared
// display name. Crop overrides can instead follow just the recorded Sony.
async function openMergedPair({ page, cameras, rename, name, save, merge }, category) {
  await rename.click();
  await name.fill(sharedName);
  await merge.check();
  await save.click();
  await cameras.getByRole('row').filter({ has: button(page, 'Rename ILCE-7RM3') })
    .getByText(sharedName, { exact: true }).waitFor();
  await button(page.getByRole('group', { name: 'Rule category' }), category).click();
  const panel = page.getByRole('region', { name: category, exact: true });
  await panel.waitFor();
  return panel;
}

export function registerMappingTests({ test, openSampleCameras, readWorkspace, failNextWorkspaceWrite }) {
  test('a brand mapping changes both recorded models and survives a failed save, Undo and Redo', async t => {
    const sample = await openSampleCameras(t);
    const { page } = sample;
    const panel = await openMergedPair(sample, 'Camera Brands');
    const before = await readWorkspace(page);
    await button(panel, 'Set brand ILCE-7RM3').click();
    const input = panel.getByLabel('Brand', { exact: true });
    const save = button(panel, 'Save global mapping');
    await input.fill('Studio equipment');
    await panel.getByText(/1,261 items/).first().waitFor();
    await failNextWorkspaceWrite(page);
    await save.click();
    await panel.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
    assert.equal(await input.inputValue(), 'Studio equipment');
    assert.deepEqual(await readWorkspace(page), before);
    await save.click();
    const marked = panel.getByRole('row').filter({ hasText: 'Global mapping' });
    await marked.nth(1).waitFor();
    assert.equal(await marked.count(), 2);
    assert.equal(await marked.filter({ hasText: 'Studio equipment' }).count(), 2);
    const after = await readWorkspace(page);
    assert.equal(after.cleanupRules.cameraBrand.aliases.find(a => a.from === sharedName)?.to, 'Studio equipment');

    await button(panel, 'Undo').click();
    await panel.getByRole('button', { name: 'Redo', exact: true, disabled: false }).waitFor();
    await button(panel, 'Set brand ILCE-7RM3').waitFor();
    assert.equal(await marked.count(), 0);
    assert.deepEqual(await readWorkspace(page), before);
    await button(panel, 'Brand rules').click();
    await button(panel, 'Redo').click();
    await button(panel, 'Delete alias ' + sharedName).waitFor();
    assert.deepEqual(await readWorkspace(page), after);
  });

  test('a recorded crop override keeps its own count and factor after a camera merge', async t => {
    const sample = await openSampleCameras(t);
    const { page } = sample;
    const panel = await openMergedPair(sample, 'Crop Factors');
    const before = await readWorkspace(page);
    const sony = button(panel, 'Set crop factor ILCE-7RM3');
    const search = panel.getByRole('searchbox');
    await search.fill('1×');
    await sony.waitFor();
    await search.press('Escape');
    await sony.click();
    const input = panel.getByLabel('Crop factor', { exact: true });
    const save = button(panel, 'Save global override');
    await input.fill('0');
    await panel.getByRole('alert').filter({ hasText: /enter a crop factor/i }).waitFor();
    assert.ok(await save.isDisabled());
    assert.deepEqual(await readWorkspace(page), before);
    await input.fill('1.2');
    await panel.getByText(/643 items/).first().waitFor();
    await save.click();
    const marked = panel.getByRole('row').filter({ hasText: 'Global override' });
    await marked.waitFor();
    assert.match(await marked.innerText(), /1\.2×/);
    assert.match(await marked.innerText(), /643/);
    const other = panel.getByRole('row').filter({ has: button(page, 'Set crop factor ' + sharedName) });
    assert.match(await other.innerText(), /1\.528×/);
    assert.match(await other.innerText(), /618/);
    assert.doesNotMatch(await other.innerText(), /Global override/);
    const overrides = (await readWorkspace(page)).cleanupRules.cropFactor.aliases;
    assert.equal(overrides.find(a => a.from === recordedSony)?.to, '1.2');
    assert.ok(!overrides.some(a => a.from === sharedName));
    await button(panel, 'Undo').click();
    await panel.getByRole('button', { name: 'Redo', exact: true, disabled: false }).waitFor();
    await sony.waitFor();
    assert.equal(await marked.count(), 0);
    assert.deepEqual(await readWorkspace(page), before);
  });

  test('switching crop match keys does not copy an existing override onto a second model', async t => {
    const sample = await openSampleCameras(t);
    const panel = await openMergedPair(sample, 'Crop Factors');
    const sony = button(panel, 'Set crop factor ILCE-7RM3');
    const editor = panel.getByRole('form', { name: 'Set crop factor', exact: true });
    const match = panel.getByLabel('Match camera');
    const input = panel.getByLabel('Crop factor', { exact: true });
    const save = button(panel, 'Save global override');
    // Apply the shared override first. The newer recorded override then
    // wins for the Sony alone, so the two keys have independent values.
    for (const [key, value] of [[sharedName, '1.4'], [recordedSony, '1.2']]) {
      await sony.click();
      await match.selectOption(key);
      await input.fill(value);
      await save.click();
      await editor.waitFor({ state: 'hidden' });
      await panel.getByRole('button', { name: 'Undo', disabled: false }).waitFor();
    }
    await sony.click();
    assert.equal(await input.inputValue(), '1.2');
    await match.selectOption(sharedName);
    assert.equal(await input.inputValue(), '1.4');
    assert.ok(await save.isDisabled());
    await input.fill('1.5');
    await panel.getByText(/618 items would change/).waitFor();
    await save.click();
    await button(panel, 'View 1 changed camera').click();
    assert.equal(await sony.count(), 0);
    await button(panel, 'Set crop factor ' + sharedName).waitFor();
    await button(panel, 'Factor rules').click();
    await sample.page.setViewportSize({ width: 320, height: 700 });
    const table = panel.getByRole('table');
    assert.ok(await table.evaluate(el => el.scrollWidth <= el.parentElement.clientWidth + 1));
  });
}
