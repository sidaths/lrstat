import assert from 'node:assert/strict';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const editor = scope => scope.getByRole('form', { name: 'Edit rule', exact: true });

export function registerRuleEditTests({ test, openSampleCameras, readWorkspace, failNextWorkspaceWrite }) {
  test('editing an existing alias preserves its ID, order and disabled state through Undo and Redo', async t => {
    const { page, cameras, rules, undo, redo } = await openSampleCameras(t);
    await rules.click();
    await button(cameras, /^2\. Exact aliases/).click();
    const sort = button(cameras, 'Sort by From');
    await sort.click();
    await sort.click();
    await button(cameras, 'Filter From').click();
    const search = cameras.getByRole('searchbox', { name: 'Filter From', exact: true });
    await search.fill('FC7303');
    const toggles = cameras.getByRole('checkbox');
    assert.equal(await toggles.count(), 1);
    await toggles.click();
    await cameras.getByRole('button', { name: 'Undo', exact: true, disabled: false }).waitFor();
    assert.equal(await toggles.isChecked(), false);

    const before = await readWorkspace(page);
    const current = button(cameras, 'Edit alias FC7303');
    await current.click();
    const form = editor(cameras);
    const from = form.getByRole('textbox').nth(0);
    const to = form.getByRole('textbox').nth(1);
    assert.equal(await from.inputValue(), 'FC7303');
    assert.equal(await to.inputValue(), 'DJI Mini 2');
    await from.fill('FC7303-Alternate');
    await to.fill('Studio Drone');
    await button(form, 'Save edit').click();

    const updated = button(cameras, 'Edit alias FC7303-Alternate');
    await updated.waitFor();
    assert.equal(await search.inputValue(), 'FC7303');
    assert.equal(await toggles.isChecked(), false);
    const saved = await readWorkspace(page);
    const { updatedAt } = saved.cleanupRules.camera.aliases.find(rule => rule.from === 'FC7303-Alternate');
    assert.equal(updatedAt, new Date(updatedAt).toISOString());
    assert.ok(updatedAt > before.cleanupRules.camera.aliases.find(rule => rule.from === 'FC7303').updatedAt);
    const expected = structuredClone(before);
    expected.cleanupRules.camera.aliases = before.cleanupRules.camera.aliases.map(rule =>
      rule.from === 'FC7303' ? { ...rule, from: 'FC7303-Alternate', to: 'Studio Drone', updatedAt } : rule);
    assert.deepEqual(saved, expected);

    await undo.click();
    await current.waitFor();
    assert.deepEqual(await readWorkspace(page), before);
    await redo.click();
    await updated.waitFor();
    assert.deepEqual(await readWorkspace(page), expected);
  });

  test('switching categories keeps Undo available in the owning category', async t => {
    const { page, cameras, undo } = await openSampleCameras(t);
    const before = await readWorkspace(page);
    await button(cameras, 'Rename ILCE-7RM3').click();
    await cameras.getByLabel('Display name', { exact: true }).fill('Studio Sony');
    await button(cameras, 'Save global rename').click();
    await undo.and(page.locator(':enabled')).waitFor();
    await button(page.getByRole('group', { name: 'Rule category' }), 'Countries').click();
    await page.getByText('Undo for the latest change is available in Camera Models.', { exact: true }).waitFor();
    assert.equal(await undo.count(), 0);
    await button(page, 'Open Camera Models').click();
    await undo.click();
    await button(cameras, 'Redo').and(page.locator(':enabled')).waitFor();
    assert.deepEqual(await readWorkspace(page), before);
  });

  test('Cleanup keeps new rule drafts in their category and clears them after replacing or resetting the workspace', async t => {
    const { page, cameras, rules } = await openSampleCameras(t);
    const categories = page.getByRole('group', { name: 'Rule category' });
    const pattern = page.getByPlaceholder(/^Regex pattern/).first();
    const replacement = page.getByPlaceholder('Replacement (empty to strip)').first();
    const switchToCameras = async () => {
      await button(categories, 'Camera Models').click();
      await rules.click();
    };
    await rules.click();
    await pattern.fill('(?=Sony)');
    await replacement.fill('Unfinished camera');
    await button(cameras, 'Add Regex').click();
    await cameras.getByRole('alert').filter({ hasText: /regex|pattern|expression/i }).waitFor();

    await button(categories, 'Lenses').click();
    await button(page, 'Lens rules').click();
    assert.equal(await pattern.inputValue(), '');
    await pattern.fill('^Different lens$');
    await switchToCameras();
    assert.equal(await pattern.inputValue(), '(?=Sony)');
    assert.equal(await replacement.inputValue(), 'Unfinished camera');
    await button(categories, 'Lenses').click();
    await button(page, 'Lens rules').click();
    assert.equal(await pattern.inputValue(), '^Different lens$');

    await page.locator('input[accept*=".lrstat-workspace"]').setInputFiles({
      name: 'Empty workspace.lrstat-workspace', mimeType: 'application/json', buffer: Buffer.from('{}'),
    });
    const preview = page.getByRole('dialog', { name: 'Replace workspace?' });
    await button(preview, 'Replace workspace').click();
    await button(page.getByRole('dialog', { name: 'Workspace replaced' }), 'Done').click();
    await switchToCameras();
    assert.equal(await pattern.inputValue(), '');
    assert.equal(await replacement.inputValue(), '');

    await pattern.fill('^Synthetic camera$');
    await replacement.fill('Test model');
    await button(cameras, 'Add Regex').click();
    await button(cameras, 'Edit regex ^Synthetic camera$').waitFor();
    await pattern.fill('^Another draft$');
    await button(page, 'Reset all cleanup rules').click();
    await button(page.getByRole('dialog', { name: 'Reset all cleanup rules?' }), 'Reset all rules').click();
    await pattern.and(page.locator('[value=""]')).waitFor();
    const reset = await readWorkspace(page);
    assert.equal(reset.cleanupRules.camera.regexes.some(rule => rule.pattern === '^Synthetic camera$'), false);
    assert.equal(await pattern.inputValue(), '');
  });

  test('a conflicting match can be cancelled without losing the add draft or closing fullscreen', async t => {
    const { page, cameras, rules } = await openSampleCameras(t);
    await page.setViewportSize({ width: 320, height: 840 });
    await rules.click();
    await button(cameras, /^2\. Exact aliases/).click();
    await button(cameras, 'View Cameras full screen').click();
    const add = cameras.getByRole('form', { name: 'Add rule' }).getByRole('textbox').first();
    await add.fill('New alias');
    const before = await readWorkspace(page);
    const current = button(cameras, 'Edit alias FC7303');
    await current.click();
    const form = editor(cameras);
    const from = form.getByRole('textbox').first();
    const other = before.cleanupRules.camera.aliases.find(rule => rule.from !== 'FC7303');
    await from.fill(other.from);
    await button(form, 'Save edit').click();
    await cameras.getByRole('alert').filter({ hasText: /already/ }).waitFor();
    const table = cameras.locator('.cleanup-rule-editor .table-wrap');
    assert.ok(await table.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await from.press('Escape');
    await button(cameras, 'Exit full screen for Cameras').waitFor();
    assert.equal(await add.inputValue(), 'New alias');
    assert.ok(await current.evaluate(el => document.activeElement === el));
    assert.equal(await cameras.getByRole('alert').count(), 0);
    assert.deepEqual(await readWorkspace(page), before);
  });

  test('editing an existing post-regex retains failed drafts and Cancel restores the saved rule', async t => {
    const { page, cameras, rules, back } = await openSampleCameras(t);
    const before = await readWorkspace(page);
    const original = '^Sony Alpha\\s+';
    const updated = '^Sony Alpha ';
    const format = button(cameras, /^4\. Final formatting/);
    await rules.click();
    await format.click();
    await button(cameras, `Edit post-regex ${original}`).click();

    const form = editor(cameras);
    const pattern = form.getByRole('textbox').nth(0);
    const replacement = form.getByRole('textbox').nth(1);
    const save = button(form, 'Save edit');
    assert.equal(await pattern.inputValue(), original);
    assert.equal(await replacement.inputValue(), 'Sony α');
    await pattern.fill(updated);
    await replacement.fill('Studio ');
    await failNextWorkspaceWrite(page);
    await save.click();
    await cameras.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
    assert.equal(await pattern.inputValue(), updated);
    assert.equal(await replacement.inputValue(), 'Studio ');
    assert.deepEqual(await readWorkspace(page), before);

    await save.click();
    // Playwright trims trailing whitespace in accessible names.
    const edit = button(cameras, `Edit post-regex ${updated.trimEnd()}`);
    await edit.waitFor();
    const saved = await readWorkspace(page);
    const { updatedAt } = saved.cleanupRules.camera.postRegexes.find(rule => rule.pattern === updated);
    assert.equal(updatedAt, new Date(updatedAt).toISOString());
    const expected = structuredClone(before);
    expected.cleanupRules.camera.postRegexes = before.cleanupRules.camera.postRegexes.map(rule =>
      rule.pattern === original ? { ...rule, pattern: updated, replacement: 'Studio ', updatedAt } : rule);
    assert.deepEqual(saved, expected);

    await edit.click();
    await pattern.fill('(?=Sony)');
    await replacement.fill('Unsaved');
    await save.click();
    const error = cameras.getByRole('alert').filter({ hasText: /regex|pattern|expression/i });
    await error.waitFor();
    assert.doesNotMatch(await cameras.getByRole('alert').innerText(), /Invalid Input Error|SELECT regexp_matches|LINE \d+/);
    assert.equal(await pattern.inputValue(), '(?=Sony)');
    assert.equal(await replacement.inputValue(), 'Unsaved');
    assert.deepEqual(await readWorkspace(page), expected);

    await button(form, 'Cancel').click();
    await form.waitFor({ state: 'hidden' });
    await error.waitFor({ state: 'hidden' });
    await edit.click();
    assert.equal(await pattern.inputValue(), updated);
    assert.equal(await replacement.inputValue(), 'Studio ');
    await button(form, 'Cancel').click();
    await back.click();
    await cameras.getByText('Studio 7R III', { exact: true }).waitFor();
    assert.deepEqual(await readWorkspace(page), expected);
  });
}
