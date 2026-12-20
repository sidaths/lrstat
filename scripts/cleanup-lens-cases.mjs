import assert from 'node:assert/strict';

const reported = 'Sigma 85mm F1.4 DG HSM Art';
const camera = 'ILCE-7RM3';
const review = /^Review Sigma 85mm F1\.4 DG HSM Art · ILCE-7RM3$/;
const rename = /^Rename Sigma 85mm F1\.4 DG HSM Art · ILCE-7RM3$/;
const allGroups = /^All groups \(19\)$/;
const button = (scope, name) => scope.getByRole('button', { name });

async function openLenses(page) {
  await button(page.getByRole('group', { name: /^Rule category$/ }), /^Lenses$/).click();
  return page.getByRole('region', { name: /^Lenses$/ });
}

export function registerLensTests({
  test, openSampleCameras, readWorkspace, failNextWorkspaceWrite, openApp, selectFile, snapshot,
}) {
  async function openSampleLenses(t) {
    const { page } = await openSampleCameras(t);
    const panel = await openLenses(page);
    // A sample with nothing pending opens the whole list immediately.
    await button(panel, allGroups).waitFor();
    await button(panel, review).waitFor();
    return { page, panel };
  }

  test('a failed lens decision keeps the draft and Undo and Redo restore the exact snapshot profile', async t => {
    const { page, panel } = await openSampleLenses(t);
    const before = await readWorkspace(page);
    assert.deepEqual(before.lensProfiles, []);
    await button(panel, review).click();
    const input = panel.getByLabel(/^Lens model$/);
    const save = button(panel, /^Save decision$/);

    // The completion popup is portalled outside the panel. Escape should
    // close that popup first, leaving the inline editor ready for typing.
    await input.fill('Sigma');
    const suggestions = page.getByRole('listbox', { name: /^Suggestions$/ });
    await suggestions.waitFor();
    await input.press('ArrowDown');
    await suggestions.getByRole('option', { selected: true }).waitFor();
    await input.press('Escape');
    await suggestions.waitFor({ state: 'hidden' });
    assert.equal(await input.inputValue(), 'Sigma');

    const model = 'My portrait prime';
    await input.fill(model);
    // An unmatched manual name should get the same first Escape as a
    // known name even when no completion popup is visible.
    await input.press('Escape');
    assert.equal(await input.inputValue(), model);
    await failNextWorkspaceWrite(page);
    await save.click();
    await panel.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
    assert.equal(await input.inputValue(), model);
    assert.deepEqual(await readWorkspace(page), before);

    await save.click();
    const undo = panel.getByRole('button', { name: /^Undo$/, disabled: false });
    const redo = panel.getByRole('button', { name: /^Redo$/, disabled: false });
    await undo.waitFor();
    const saved = await readWorkspace(page);
    assert.deepEqual(saved.cleanupRules, before.cleanupRules);
    assert.equal(saved.lensProfiles.length, 1);
    const [profile] = saved.lensProfiles;
    assert.match(profile.snapshotId, /^[a-f0-9]{64}$/);
    assert.equal(profile.decisions.length, 1);
    const [choice] = profile.decisions;
    assert.ok(choice.id && choice.enabled);
    assert.equal(choice.lensRaw, reported);
    assert.equal(choice.cameraRaw, camera);
    assert.equal(choice.model, model);

    // Opening the last decision from global rules must reveal an editor.
    // Saving it unchanged would consume the only Undo with a no-op.
    await button(panel, /^Lens rules$/).click();
    await button(panel, /^Edit$/).click();
    assert.equal(await input.inputValue(), model);
    await panel.getByText(/^86 items of 86$/).waitFor();
    assert.ok(await save.isDisabled());
    await panel.getByLabel(/^Lens brand$/).fill('Unknown');
    assert.ok(await save.isDisabled());
    await button(panel, /^Leave unresolved$/).click();
    assert.ok(await save.isEnabled());
    await button(panel, /^Cancel$/).click();
    await undo.click();
    await redo.waitFor();
    assert.deepEqual(await readWorkspace(page), before);
    await page.getByRole('link', { name: /^Overview$/ }).click();
    await page.locator('.kpi-value').first().waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    await redo.click();
    await undo.waitFor();
    assert.deepEqual(await readWorkspace(page), saved);
    await panel.getByRole('row').filter({ hasText: model }).waitFor();
  });

  test('a lens decision splits an ambiguous report by body and blocks overlapping dates', async t => {
    const page = await openApp(t);
    // The same reported lens can be adapted on one body and native on another.
    const file = snapshot('Two bodies.lrstat', 5, {
      camera_raw: Array(5).fill('ILCE-7R'),
      lens_raw: Array(5).fill('70-200mm F4 OSS'),
      camera_sn: ['A', 'A', 'A', 'B', 'B'],
      capture_time: [1, 2, 3, 1, 2].map(day => '2022-01-0' + day + 'T12:00:00'),
    });
    await selectFile(page, file);
    await page.locator('.brand-title').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    const panel = await openLenses(page);
    const pending = button(panel, /^Needs review \(1\)$/);
    const reviewGroup = button(panel, /^Review 70-200mm F4 OSS · ILCE-7R$/);
    const editor = panel.getByRole('form', { name: /^Snapshot decision$/ });
    const body = editor.getByRole('combobox', { name: /^Camera body$/ });
    const save = button(editor, /^Save decision$/);
    await pending.waitFor();
    await reviewGroup.click();
    await editor.getByText(/^5 items of 5$/).waitFor();
    await button(editor, /^Edit scope$/).click();
    assert.deepEqual(await body.locator('option').allTextContents(), ['All bodies (5)', 'A (3)', 'B (2)']);
    await body.selectOption('A');
    await editor.getByText(/^3 items of 5$/).waitFor();
    await editor.getByLabel(/^Through$/).fill('2022-01-02');
    await editor.getByText(/^2 items of 5$/).waitFor();
    await button(editor, /^All lenses$/).click();
    const results = editor.getByRole('toolbar', { name: /^Lens results$/ });
    const candidates = results.getByRole('button');
    await candidates.first().focus();
    await page.keyboard.press('ArrowDown');
    assert.ok(await candidates.nth(1).evaluate(el => el === document.activeElement));
    await page.keyboard.press('Tab');
    assert.ok(await editor.getByLabel(/^Lens model$/).evaluate(el => el === document.activeElement));
    const lensSearch = editor.getByLabel(/^Search all lenses$/);
    await lensSearch.fill('Canon 70-200 f/4 IS');
    await button(results, /^Canon EF 70-200mm f\/4L IS USM/).click();
    assert.equal(await editor.getByLabel(/^Lens brand$/).inputValue(), 'Canon');
    const model = 'Canon EF 70-200mm f/4L IS';
    await editor.getByLabel(/^Lens model$/).fill(model);
    await save.click();
    await button(panel, /^All groups \(2\)$/).waitFor();
    await button(panel, /^Decisions \(1\)$/).waitFor();
    const saved = await readWorkspace(page);
    const [decision] = saved.lensProfiles[0].decisions;
    assert.equal(decision.model, model);
    assert.equal(decision.body, 'A');
    assert.equal(decision.to, '2022-01-02');

    // The editor starts on the whole report, even when opened from its
    // unassigned remainder. The day at the boundary belongs to the first lens.
    await pending.click();
    await reviewGroup.click();
    await editor.getByLabel(/^Lens model$/).fill('Sony FE 70-200mm F4 G OSS');
    const conflict = editor.getByRole('status').filter({ hasText: /^Overlaps Canon EF/ });
    await conflict.waitFor();
    await button(editor, /^Narrow scope$/).click();
    assert.deepEqual(await body.locator('option').allTextContents(), ['All bodies (5)', 'A (3)', 'B (2)']);
    await body.selectOption('A');
    const from = editor.getByLabel(/^From$/);
    await from.fill('2022-01-02');
    await editor.getByText(/^2 items of 5$/).waitFor();
    assert.ok(await conflict.isVisible());
    assert.ok(await save.isDisabled());
    assert.deepEqual(await readWorkspace(page), saved);
    await from.fill('2022-01-03');
    await editor.getByText(/^1 item of 5$/).waitFor();
    assert.equal(await conflict.count(), 0);
    await save.click();
    await button(panel, /^Decisions \(2\)$/).waitFor();
    await button(panel, /^All groups \(3\)$/).waitFor();
    await button(panel, /^Undo$/).click();
    await button(panel, /^Decisions \(1\)$/).waitFor();
    assert.deepEqual(await readWorkspace(page), saved);
  });

  test('partial same-body evidence opens review but cannot assign the whole report', async t => {
    const page = await openApp(t);
    const file = snapshot('Mixed bodies.lrstat', 4, {
      camera_raw: Array(4).fill('ILCE-7'),
      lens_raw: ['35mm F1.4', '35mm F1.4', '35mm F1.4', 'Sigma 35/1.4 EX HSM'],
      camera_sn: ['S1', 'S2', '', 'S1'],
    });
    await selectFile(page, file);
    await page.locator('.brand-title').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    const panel = await openLenses(page);
    const row = panel.getByRole('row').filter({ hasText: '35mm F1.4' });
    await button(row, /^1 same-body match$/).waitFor();
    assert.equal(await button(row, /^Decide now$/).count(), 0);
    await button(row, /^1 same-body match$/).click();
    await button(panel, /Sigma 35\/1.4 EX HSM.*S1/).waitFor();
    assert.deepEqual((await readWorkspace(page)).lensProfiles, []);
  });

  test('focal-only matches flag slower lenses using the widest valid shot across bodies', async t => {
    const page = await openApp(t);
    const file = snapshot('Apertures.lrstat', 4, {
      camera_raw: Array(4).fill('ILCE-7'), lens_raw: Array(4).fill('50mm'),
      camera_sn: ['S1', 'S2', 'S2', 'S2'], aperture: [4, 1.4, 0, null],
    });
    await selectFile(page, file);
    await page.locator('.brand-title').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    const panel = await openLenses(page);
    await button(panel, /^Review 50mm/).click();
    await panel.getByLabel('Search possible matches').fill('FE 50mm');
    const results = panel.getByRole('toolbar', { name: 'Lens results' });
    await button(results, /FE 50mm f\/1\.8.*Check aperture.*f\/1\.4/).first().waitFor();
    assert.doesNotMatch(await button(results, /FE 50mm f\/1\.2 GM/).first().innerText(), /Check aperture/);
  });

  test('keeping a reported name can be reversed and skipping never writes a decision', async t => {
    const page = await openApp(t);
    const file = snapshot('Manual lens.lrstat', 3, {
      camera_raw: Array(3).fill('NIKON Z6_3'), camera_sn: Array(3).fill('A'),
      lens_raw: ['Mandler 35mm f/2', 'Mandler 35mm f/2', '50mm'],
    });
    await selectFile(page, file);
    await page.locator('.brand-title').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    const panel = await openLenses(page);
    const row = panel.getByRole('row').filter({ hasText: 'Mandler' });
    const before = await readWorkspace(page);
    await button(row, /^Skip for now$/).click();
    assert.equal(await row.count(), 0);
    assert.deepEqual(await readWorkspace(page), before);
    await button(panel, /^Restore skipped$/).click();
    await button(row, /^Already correct$/).click();
    await button(panel, /^Needs review \(1\)$/).waitFor();
    const [choice] = (await readWorkspace(page)).lensProfiles[0].decisions;
    assert.equal(choice.model, 'Mandler 35mm f/2');
    assert.equal(choice.brand, undefined);
    assert.equal(choice.body, 'A');
    assert.equal(await row.count(), 0);
    assert.ok(await button(panel, /^Review 50mm/).evaluate(el => el === document.activeElement));
    await button(panel, /^Undo$/).click();
    await row.waitFor();
    assert.deepEqual(await readWorkspace(page), before);
  });

  test('a global lens rename highlights the affected row and can be undone from Lens rules', async t => {
    const { page, panel } = await openSampleLenses(t);
    const before = await readWorkspace(page);
    const model = 'Studio 85mm';
    await button(panel, rename).click();
    await panel.getByLabel(/^Display name$/).fill(model);
    await panel.getByText(/86 items would change/).waitFor();
    assert.deepEqual(await readWorkspace(page), before);
    await button(panel, /^Save global rename$/).click();
    const changed = panel.getByRole('row').filter({ hasText: model });
    await changed.waitFor();
    assert.match(await changed.innerText(), /Last edit/);
    assert.match(await changed.innerText(), /Global rename/);
    const saved = await readWorkspace(page);
    assert.deepEqual(saved.lensProfiles, before.lensProfiles);
    assert.ok(saved.cleanupRules.lens.aliases.some(a => a.enabled && a.from === reported && a.to === model));

    await button(panel, /^Lens rules$/).click();
    await button(panel, /^Undo$/).click();
    await panel.getByRole('button', { name: /^Redo$/, disabled: false }).waitFor();
    await button(panel, allGroups).click();
    await button(panel, rename).waitFor();
    assert.equal(await changed.count(), 0);
    assert.deepEqual(await readWorkspace(page), before);
  });
}
