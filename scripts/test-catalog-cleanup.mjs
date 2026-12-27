import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCatalog, selectFile } from './browser/catalog-actions.mjs';
import { failNextWorkspaceWrite, readWorkspace, registerCatalogFixture, registerCatalogSnapshots } from './browser/catalog-fixture.mjs';
import { registerRuleEditTests } from './cleanup-rule-edit-cases.mjs';
import { registerTableTests } from './cleanup-table-cases.mjs';
import { registerLensTests } from './cleanup-lens-cases.mjs';
import { registerMappingTests } from './cleanup-mapping-cases.mjs';
import { registerValueTests } from './cleanup-value-cases.mjs';

const { openApp } = registerCatalogFixture(import.meta.url);
const { snapshot } = registerCatalogSnapshots();

// Rules and rows can render before the workspace write finishes. Check
// the command itself, including visibility, before asserting its effects.
const waitForEnabled = button => button.and(button.page().locator('button:enabled')).waitFor();

async function openSampleCameras(t, overviewLink) {
  // Only the filtered navigation case needs to render Overview first.
  const page = await openApp(t, overviewLink ?? '#/cleanup?sample=1');
  if (overviewLink) await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
  const cameras = page.getByRole('region', { name: 'Cameras', exact: true })
    .or(page.getByRole('dialog', { name: /^Cameras(?: \(|$)/ }));
  const rename = cameras.getByRole('button', { name: 'Rename ILCE-7RM3', exact: true });
  await rename.waitFor({ timeout: 8000 });
  const search = cameras.getByRole('searchbox', { name: 'Search cameras', exact: true });
  const name = cameras.getByLabel('Display name', { exact: true });
  const save = cameras.getByRole('button', { name: 'Save global rename', exact: true });
  const merge = cameras.getByRole('checkbox', { name: 'Merge these names', exact: true });
  const undo = cameras.getByRole('button', { name: 'Undo', exact: true });
  const redo = cameras.getByRole('button', { name: 'Redo', exact: true });
  const rules = cameras.getByRole('button', { name: 'Camera rules', exact: true });
  const back = cameras.getByRole('button', { name: 'Camera list', exact: true });
  return { page, cameras, rename, search, name, save, merge, undo, redo, rules, back };
}

async function addPattern(scope, pattern, replacement) {
  await scope.getByPlaceholder(/^Regex pattern/).first().fill(pattern);
  await scope.getByPlaceholder('Replacement (empty to strip)').first().fill(replacement);
  await scope.getByRole('button', { name: 'Add Regex', exact: true }).click();
}

test('sample actions cannot retire the worker during a pending cleanup edit', async t => {
  const page = await openApp(t);
  await page.getByRole('button', { name: 'Try Sample Catalog' }).click();
  await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
  await page.getByRole('button', { name: 'Camera rules', exact: true }).click();
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const apply = db.applyCleanupRules.bind(db);
    db.applyCleanupRules = async (...args) => {
      await new Promise(resolve => { window.continueEdit = resolve; });
      return apply(...args);
    };
  });
  await page.getByPlaceholder(/^Regex pattern/).first().fill('^Canon.*');
  await page.getByPlaceholder('Replacement (empty to strip)').first().fill('Working camera');
  await page.getByRole('button', { name: 'Add Regex', exact: true }).click();
  await page.waitForFunction(() => !!window.continueEdit);
  const actions = page.locator('.sample-banner-actions button');
  assert.deepEqual(await actions.evaluateAll(buttons =>
    buttons.map(b => b.disabled || !!b.closest('[inert]'))), [true, true]);
  await page.evaluate(() => window.continueEdit());
  await page.getByText('Working camera', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Exit Sample' }).click();
  await page.locator('.welcome-actions').waitFor();
});

for (const repair of ['current', 'saved']) {
  test(`a lens reference arriving after preview blocks a stale ${repair} filter repair`, async t => {
    const page = await openApp(t);
    const button = name => page.getByRole('button', { name, exact: true });
    const body = 'Test unknown body';
    const lenses = ['LUMIX S 24-105/F4', 'Industar-50-2 3.5/50', 'ZEISS Batis 2/25', 'LEICA DG 10-25/F1.7', 'AF 56/1.4 XF'];
    let available = false;
    await page.route('**/lensfun.json*', route => available ? route.continue() : route.abort());
    const file = snapshot('Reference retry.lrstat', lenses.length, { camera_raw: lenses.map(() => body), lens_raw: lenses });
    await page.locator('input[accept*=".lrcat"]').first().setInputFiles(file);
    const total = page.locator('.kpi-value').first();
    await total.filter({ hasText: /^5$/ }).waitFor();
    await page.evaluate(() => { location.hash = '#/overview?cam=Test+unknown+body&ltype=Unknown'; });
    await total.filter({ hasText: /^2$/ }).waitFor();

    if (repair === 'saved') {
      await button('Saved filters').click();
      const saved = page.getByRole('dialog', { name: 'Saved filters' });
      await saved.getByLabel('Name for current filters').fill('Unknown lens type');
      await saved.getByRole('button', { name: 'Save current filters', exact: true }).click();
      await saved.getByText('Saved Unknown lens type.', { exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await page.evaluate(() => { location.hash = '#/cleanup'; });
    } else {
      await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    }
    await button('Rename ' + body).click();
    await page.getByLabel('Display name', { exact: true }).fill('Test Body');
    await button('Check filter matches').click();
    await page.getByText('2 before · 0 after rename · 2 with repair', { exact: true }).waitFor();
    const option = page.getByLabel(repair === 'current'
      ? 'Update current filters' : 'Update saved filters for “Unknown lens type”', { exact: true });
    await option.check();
    const before = await readWorkspace(page);
    const originalUrl = page.url();

    available = true;
    await button('Save global rename').click();
    await page.getByRole('alert').filter({ hasText: 'The rename would now change the matching items.' }).waitFor();
    assert.deepEqual(await readWorkspace(page), before);
    assert.equal(page.url(), originalUrl);
    assert.equal(await page.evaluate(async () => {
      const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
      const { readSelectionFilters } = await import('/src/lib/urlState.ts');
      return duckdbEngine.queryFilterCount(readSelectionFilters('cam=Test+unknown+body&ltype=Unknown'));
    }), 2);
    await button('Check filter matches').click();
    await page.getByText('2 before · 0 after rename · Review these filter names individually', { exact: true }).waitFor();
    assert.equal(await option.count(), 0);
  });
}

test('a bad pattern or failed workspace write keeps the last good rules and rows', async t => {
  const page = await openApp(t);
  const a = snapshot('A.lrstat', 3);
  await selectFile(page, a);
  await checkCatalog(page, a, 3);
  await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
  await page.getByRole('button', { name: 'Camera rules', exact: true }).click();
  const pattern = page.getByPlaceholder(/^Regex pattern/).first();
  const replacement = page.getByPlaceholder('Replacement (empty to strip)').first();
  const add = page.getByRole('button', { name: 'Add Regex', exact: true });
  const error = page.getByRole('alert');
  const cameras = () => page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    return (await duckdbEngine.queryFilterOptions()).cameras.map(r => r.value);
  });
  await pattern.fill('^Canon.*');
  await replacement.fill('Working camera');
  await add.click();
  await page.getByText('Working camera', { exact: true }).first().waitFor();
  assert.ok((await cameras()).includes('Working camera'));
  const good = await readWorkspace(page);
  await pattern.fill('[');
  await add.click();
  await error.filter({ hasText: /camera/i }).waitFor({ timeout: 6000 });
  assert.equal(await pattern.inputValue(), '[');
  assert.deepEqual(await readWorkspace(page), good);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  });
  await pattern.fill('^Fujifilm.*');
  await replacement.fill('Unsaved camera');
  await add.click();
  await error.filter({ hasText: /storage/i }).waitFor({ timeout: 6000 });
  assert.ok(!(await cameras()).includes('Unsaved camera'));
  assert.deepEqual(await readWorkspace(page), good);
  await page.reload();
  await page.getByRole('button', { name: 'Camera rules', exact: true }).click();
  await page.getByPlaceholder(/^Regex pattern/).first().waitFor();
  await page.getByRole('link', { name: 'Overview' }).click();
  await checkCatalog(page, a, 3);
  assert.ok((await cameras()).includes('Working camera'));
  assert.deepEqual(await readWorkspace(page), good);
});

test('a filter change during a failed save sees only the committed cameras', async t => {
  const page = await openApp(t);
  const a = snapshot('A.lrstat', 3);
  await selectFile(page, a);
  await checkCatalog(page, a, 3);
  const result = await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const { createDefaultFilters } = await import('/src/lib/sqlQueryBuilder.ts');
    const { createDefaultCleanupRules } = await import('/src/lib/defaultCleanupRules.ts');
    const filters = createDefaultFilters();
    await db.queryFilterOptions(filters);
    const rules = createDefaultCleanupRules();
    rules.camera.regexes.push({ id: 'one', pattern: '^.+$', replacement: 'Unsaved', enabled: true });
    // Back or Forward can trigger reads even while the controls are inert.
    // Start those reads after the table rebuild and before persistence.
    const rebuild = db.materializeCleanup.bind(db);
    let pending;
    db.materializeCleanup = async (...args) => {
      const result = await rebuild(...args);
      const next = { ...filters, excludeVirtualCopies: false };
      pending = Promise.all([db.querySummaryKpis(next), db.queryFilterOptions(next)]);
      return result;
    };
    const failure = await db.applyCleanupRules(rules, [], () => {
      throw new Error('Storage full');
    }).catch(error => error.message);
    const [summary, options] = await pending;
    return { failure, models: summary.camerasCount, choices: options.cameras.length };
  });
  assert.deepEqual(result, { failure: 'Storage full', models: 3, choices: 3 });
});

test('the Cleanup heading, subtitle and category buttons centre on the panel at every width', async t => {
  const { page } = await openSampleCameras(t);
  const panel = page.locator('.cleanup-categories');
  for (const width of [320, 390, 674, 806, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const result = await panel.evaluate(card => {
      const box = card.getBoundingClientRect();
      const centre = box.left + box.width / 2;
      const title = card.querySelector('.card-title').getBoundingClientRect();
      const reset = card.querySelector('.card-actions').getBoundingClientRect();
      const offsets = ['.card-title', '.card-subtitle', '.segmented'].map(selector => {
        const element = card.querySelector(selector);
        const rect = element.getBoundingClientRect();
        return Math.abs(rect.left + rect.width / 2 - centre);
      });
      return {
        offsets, aligned: getComputedStyle(card.querySelector('.card-title')).textAlign,
        overlap: title.right > reset.left && title.bottom > reset.top,
        fits: card.scrollWidth <= card.clientWidth && [...card.querySelectorAll('button')]
          .every(el => el.scrollWidth <= el.clientWidth + 1),
      };
    });
    assert.equal(result.aligned, 'center');
    assert.ok(result.offsets.every(n => n < 1) && !result.overlap && result.fits, JSON.stringify({ width, result }));
  }
});

const cleanupHelpers = { test, openSampleCameras, readWorkspace, failNextWorkspaceWrite, waitForEnabled };
registerLensTests({ ...cleanupHelpers, openApp, selectFile, snapshot });
registerTableTests({ ...cleanupHelpers, openApp, selectFile, snapshot });
registerMappingTests(cleanupHelpers);
registerValueTests(cleanupHelpers);
registerRuleEditTests(cleanupHelpers);

test('Cleanup category activation keeps keyboard focus and tab order', async t => {
  const { page } = await openSampleCameras(t);
  const categories = page.getByRole('group', { name: 'Rule category' });
  const lensBrands = categories.getByRole('button', { name: 'Lens Brands', exact: true });
  await categories.getByRole('button', { name: 'Camera Brands', exact: true }).focus();
  await page.keyboard.press('Tab');
  assert.equal(await lensBrands.evaluate(button => button === document.activeElement), true);
  await page.keyboard.press('Enter');
  await page.getByRole('region', { name: 'Lens Brands', exact: true }).waitFor();
  assert.equal(await lensBrands.evaluate(button => button === document.activeElement), true);
  await page.keyboard.press('Tab');
  assert.equal(await categories.locator(':focus').innerText(), 'Crop Factors');
});

test('camera rename previews hidden merge targets and keeps the draft after a failed save', async t => {
  const { page, cameras, rename, search, name, save, merge } = await openSampleCameras(t);
  const rows = cameras.getByRole('row').filter({ has: page.getByRole('button', { name: /^Rename / }) });
  assert.equal(await rows.count(), 7);
  // Searching the list must not hide a collision from the preview.
  await search.fill('ILCE-7RM3');
  assert.equal(await rows.count(), 1);
  await rename.click();
  const before = await readWorkspace(page);
  await name.fill('Fujifilm X100F');
  await cameras.getByText(/643 items would change/).waitFor();
  await cameras.getByText(/618 items already use/).waitFor();
  assert.equal(await save.isDisabled(), true);
  await merge.check();
  await waitForEnabled(save);
  await name.fill('My Sony');
  await merge.waitFor({ state: 'hidden' });
  assert.deepEqual(await readWorkspace(page), before);

  await failNextWorkspaceWrite(page);
  await save.click();
  await cameras.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
  assert.equal(await name.inputValue(), 'My Sony');
  assert.deepEqual(await readWorkspace(page), before);
  const renamed = rows.filter({ hasText: 'My Sony' });
  assert.equal(await renamed.count(), 0);
  await save.click();
  await renamed.waitFor();
  await page.reload();
  await renamed.waitFor();
  assert.match(await renamed.innerText(), /Global rename/);
  assert.doesNotMatch(await renamed.innerText(), /Last edit/);
});

test('camera search and Undo survive a trip to rules and a failed Undo can be retried', async t => {
  const { page, cameras, rename, search, name, save, undo, redo, rules, back } = await openSampleCameras(t);
  const before = await readWorkspace(page);
  await search.fill('ILCE-7RM3');
  await rename.click();
  await name.fill('My Sony');
  await save.click();
  const row = cameras.getByRole('row').filter({ hasText: 'ILCE-7RM3' });
  await row.filter({ hasText: 'My Sony' }).waitFor();
  const saved = await readWorkspace(page);
  await rules.click();
  await back.click();
  assert.equal(await search.inputValue(), 'ILCE-7RM3');

  await failNextWorkspaceWrite(page);
  await undo.click();
  await cameras.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
  assert.match(await row.innerText(), /My Sony/);
  assert.deepEqual(await readWorkspace(page), saved);
  await undo.click();
  await row.getByText('Sony α7R III', { exact: true }).waitFor();
  await waitForEnabled(redo);
  assert.ok(await undo.isVisible());
  assert.equal(await undo.isDisabled(), true);
  assert.deepEqual(await readWorkspace(page), before);
});

test('camera Redo survives Overview and a failed retry, then restores Last edit and Undo', async t => {
  const { page, cameras, rename, name, save, undo, redo, rules, back } = await openSampleCameras(t);
  const row = cameras.getByRole('row').filter({ hasText: 'ILCE-7RM3' });
  assert.ok(await redo.isVisible());
  assert.ok(await redo.isDisabled());
  await rename.click();
  await name.fill('My Sony');
  await save.click();
  await row.getByText('My Sony', { exact: true }).waitFor();
  const saved = (await readWorkspace(page)).cleanupRules;
  await waitForEnabled(undo);
  assert.ok(await redo.isDisabled());
  await undo.click();
  await row.getByText('Sony α7R III', { exact: true }).waitFor();
  const undone = (await readWorkspace(page)).cleanupRules;
  await waitForEnabled(redo);
  assert.doesNotMatch(await row.innerText(), /Global rename/);

  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await page.locator('.kpi-value').first().waitFor();
  await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
  await rules.click();
  await waitForEnabled(redo);
  await failNextWorkspaceWrite(page);
  await redo.click();
  await cameras.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
  assert.deepEqual((await readWorkspace(page)).cleanupRules, undone);
  await waitForEnabled(redo);
  assert.ok(await undo.isDisabled());
  await redo.click();
  await back.click();
  await row.getByText('My Sony', { exact: true }).waitFor();
  assert.match(await row.innerText(), /Last edit.*Sony α7R III\s*→\s*My Sony/s);
  assert.match(await row.innerText(), /Global rename/);
  assert.deepEqual((await readWorkspace(page)).cleanupRules, saved);
  await waitForEnabled(undo);
  assert.ok(await redo.isDisabled());
});

test('camera name steps distinguish changes from an overridden database suggestion', async t => {
  const { cameras, rename, name, save } = await openSampleCameras(t);
  const why = cameras.getByRole('button', { name: 'Why this name for ILCE-7RM3?' });
  const steps = cameras.getByRole('list', { name: 'How ILCE-7RM3 is displayed' }).getByRole('listitem');
  const labels = async () => (await steps.allInnerTexts()).map(text => text.match(/Changed|Overridden/g) ?? []);
  const phone = cameras.getByRole('row').filter({ hasText: 'iPhone11,2' });
  assert.doesNotMatch(await phone.innerText(), /Global rename/);
  await why.click();
  assert.deepEqual(await labels(), [[], [], ['Changed'], ['Changed']]);
  await why.click();
  await rename.click();
  await name.fill('My Sony');
  await save.click();
  await cameras.getByRole('row').getByText('My Sony', { exact: true }).waitFor();
  await why.click();
  assert.deepEqual(await labels(), [[], ['Changed'], ['Overridden'], []]);
  assert.match(await steps.nth(1).innerText(), /My Sony/);
  assert.match(await steps.nth(2).innerText(), /Sony Alpha 7R III/);
  await cameras.getByText(/Global rename.*all catalogs/).waitFor();
  await steps.nth(2).getByRole('button').click();
  const match = cameras.getByRole('row').filter({ hasText: 'ILCE-7RM3' });
  assert.match(await match.innerText(), /Sony Alpha 7R III.*Global rename.*My Sony/s);
});

test('camera name details follow actual database and formatting steps into the rules editor', async t => {
  const { cameras, back } = await openSampleCameras(t);
  const why = cameras.getByRole('button', { name: 'Why this name for ILCE-7RM3?' });
  await why.click({ timeout: 4000 });
  const steps = cameras.getByRole('list', { name: 'How ILCE-7RM3 is displayed' });
  const entries = steps.getByRole('listitem');
  assert.equal(await entries.count(), 4);
  assert.match(await entries.nth(2).innerText(), /Sony Alpha 7R III/);
  assert.match(await entries.nth(3).innerText(), /Sony α7R III/);
  await entries.nth(3).getByRole('button').click();
  await cameras.getByRole('button', { name: 'Add Post-Regex' }).waitFor();
  await back.click();
  assert.equal(await why.getAttribute('aria-expanded'), 'true');

  // A long alias list should open on the actual matching rule.
  await cameras.getByRole('button', { name: 'Why this name for iPhone11,2?' }).click();
  const phone = cameras.getByRole('list', { name: 'How iPhone11,2 is displayed' });
  await phone.getByRole('button', { name: /Exact aliases/ }).press('Enter');
  const selected = cameras.getByRole('button', { name: /Exact aliases/, pressed: true });
  assert.ok(await selected.evaluate(el => document.activeElement === el));
  const alias = cameras.getByRole('checkbox', { name: 'Toggle alias iPhone11,2', exact: true });
  assert.ok(await alias.evaluate(el => {
    const row = el.getBoundingClientRect();
    const table = el.closest('table');
    return row.top > table.tHead.getBoundingClientRect().bottom &&
      row.bottom <= table.parentElement.getBoundingClientRect().bottom;
  }));
});

test('camera rules mark affected rows and Undo after visiting Overview preserves the earlier pattern', async t => {
  const { page, cameras, rename, search, name, save, undo, redo, rules, back } = await openSampleCameras(t);
  assert.ok(await undo.isVisible());
  assert.ok(await undo.isDisabled());
  await search.fill('Canon');
  await rules.click();
  assert.ok(await undo.isVisible());
  assert.ok(await undo.isDisabled());
  await addPattern(cameras, '^ILCE-', 'Camera ');
  await cameras.getByRole('status').filter({ hasText: /643 items/ }).waitFor();
  await waitForEnabled(undo);
  const afterPattern = (await readWorkspace(page)).cleanupRules;
  const view = cameras.getByRole('button', { name: 'View 1 changed camera', exact: true });
  const [viewHeight, undoHeight, redoHeight] = await Promise.all([view, undo, redo].map(action =>
    action.evaluate(el => el.getBoundingClientRect().height)));
  assert.ok(viewHeight > 0);
  assert.equal(undoHeight, viewHeight, 'Undo and View should match in height');
  assert.equal(redoHeight, viewHeight, 'Redo and View should match in height');
  await view.click();
  assert.equal(await search.inputValue(), '');
  assert.equal(await cameras.getByRole('button', { name: /^Rename / }).count(), 1);
  const row = cameras.getByRole('row').filter({ hasText: 'ILCE-7RM3' });
  await row.filter({ hasText: 'Last edit' }).waitFor();
  assert.match(await row.innerText(), /Sony α7R III\s*→\s*Camera 7RM3/);

  await cameras.getByRole('button', { name: 'Show all' }).click();
  assert.equal(await cameras.getByRole('button', { name: /^Rename / }).count(), 7);
  await view.click();
  await rename.click();
  await name.fill('My Sony');
  await save.click();
  await row.getByText('My Sony', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await page.locator('.kpi-value').first().waitFor();
  await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
  await rules.click();
  await undo.click();
  await back.click();
  await row.getByText('Camera 7RM3', { exact: true }).waitFor();
  assert.deepEqual((await readWorkspace(page)).cleanupRules, afterPattern);
  await waitForEnabled(redo);
  assert.ok(await undo.isDisabled());

  // Resetting the remaining pattern must also retire the undone exact rename.
  await rules.click();
  await page.getByRole('button', { name: 'Reset all cleanup rules', exact: true }).click();
  await page.locator('dialog:modal').getByRole('button', { name: 'Reset all rules', exact: true }).click();
  await back.click();
  await row.getByText('Sony α7R III', { exact: true }).waitFor();
  assert.ok(await redo.isDisabled());
});

test('Undo covers unmatched camera rules, survives a failed save and expires on a country edit', async t => {
  const { page, cameras, undo, redo, rules, rename } = await openSampleCameras(t);
  const before = (await readWorkspace(page)).cleanupRules;
  await rules.click();
  await addPattern(cameras, '^AbsentModel$', 'New model');
  const pattern = cameras.getByRole('checkbox', { name: 'Toggle regex ^AbsentModel$', exact: true });
  await pattern.waitFor();
  await waitForEnabled(undo);
  await failNextWorkspaceWrite(page);
  await addPattern(cameras, '^ILCE-', 'Unsaved ');
  await cameras.getByRole('alert').filter({ hasText: /storage/i }).waitFor();

  // Hold the acknowledgement after the real save. Removing the rule
  // alone does not mean another edit is safe yet.
  await page.evaluate(() => {
    const lock = window.withWorkspaceLock;
    window.withWorkspaceLock = async action => {
      window.withWorkspaceLock = lock;
      const result = await lock(action);
      await new Promise(resolve => { window.acknowledgeUndo = resolve; });
      return result;
    };
  });
  await undo.click();
  await page.waitForFunction(() => typeof window.acknowledgeUndo === 'function');
  try {
    await pattern.waitFor({ state: 'hidden' });
    assert.deepEqual((await readWorkspace(page)).cleanupRules, before);
    assert.ok(await redo.isDisabled());
  } finally {
    await page.evaluate(() => window.acknowledgeUndo());
  }
  await waitForEnabled(redo);

  // Another committed edit must retire the older action.
  await addPattern(cameras, '^AbsentModel$', 'Different model');
  await pattern.waitFor();
  await waitForEnabled(undo);
  assert.ok(await redo.isDisabled());
  const categories = page.getByRole('group', { name: 'Rule category' });
  await categories.getByRole('button', { name: 'Countries' }).click();
  const countries = page.getByRole('region', { name: 'Countries', exact: true });
  await countries.getByRole('button', { name: 'Country rules', exact: true }).click();
  await addPattern(countries, '^England$', 'United Kingdom');
  await countries.getByRole('checkbox', { name: 'Toggle regex ^England$', exact: true }).waitFor();
  // A busy workspace disables Undo everywhere. Prove the country now owns it.
  await waitForEnabled(countries.getByRole('button', { name: 'Undo', exact: true }));
  await categories.getByRole('button', { name: 'Camera Models' }).click();
  await rename.waitFor();
  assert.ok(await undo.isDisabled());
});

test('global reset requires confirmation and only a confirmed reset retires camera Undo', async t => {
  const { page, cameras, rename, name, save, undo, rules, back } = await openSampleCameras(t);
  const defaults = (await readWorkspace(page)).cleanupRules;
  await rename.click();
  await name.fill('My Sony');
  await save.click();
  const row = cameras.getByRole('row').filter({ hasText: 'ILCE-7RM3' });
  await row.getByText('My Sony', { exact: true }).waitFor();
  const edited = (await readWorkspace(page)).cleanupRules;
  await rules.click();
  const reset = page.getByRole('button', { name: 'Reset all cleanup rules', exact: true });
  const dialog = page.locator('dialog:modal');
  await reset.click();
  await dialog.getByRole('heading', { name: 'Reset all cleanup rules?', exact: true }).waitFor();
  const warning = await dialog.innerText();
  assert.match(warning, /all catalogs/i);
  assert.match(warning, /lens decisions/i);
  assert.match(warning, /lens specifications/i);
  assert.match(warning, /Camera Models/);
  assert.equal(await dialog.getByRole('button', { name: 'Cancel' }).evaluate(b => document.activeElement === b), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual((await readWorkspace(page)).cleanupRules, edited);
  await waitForEnabled(undo);

  const confirm = dialog.getByRole('button', { name: 'Reset all rules', exact: true });
  await failNextWorkspaceWrite(page);
  await reset.click();
  await confirm.click();
  await page.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
  assert.deepEqual((await readWorkspace(page)).cleanupRules, edited);
  await waitForEnabled(undo);

  await reset.click();
  await confirm.click();
  await dialog.waitFor({ state: 'hidden' });
  await back.click();
  await row.getByText('Sony α7R III', { exact: true }).waitFor();
  assert.deepEqual((await readWorkspace(page)).cleanupRules, defaults);
  assert.ok(await undo.isDisabled());
});

test('fullscreen camera editor keeps merge approval reachable and handles Escape before the panel', async t => {
  const { page, cameras, rename, search, name, merge } = await openSampleCameras(t);
  await page.setViewportSize({ width: 390, height: 390 });
  await cameras.getByRole('button', { name: /^View Cameras .* full screen$/ }).click();
  const exit = cameras.getByRole('button', { name: /^Exit full screen for Cameras/ });
  await search.fill('ILCE-7RM3');
  await rename.click();
  await name.fill('Fujifilm X100F');
  await merge.waitFor();
  await page.keyboard.press('Tab');
  // A sticky Save bar can cover a focused checkbox that Playwright considers visible.
  assert.ok(await merge.evaluate(box => {
    const { left, right, top, bottom } = box.getBoundingClientRect();
    return document.activeElement === box && [top + 1, bottom - 1].every(y =>
      document.elementFromPoint((left + right) / 2, y) === box);
  }));
  await page.keyboard.press('Escape');
  await rename.and(page.locator(':focus')).waitFor();
  assert.equal(await name.count(), 0);
  assert.equal(await search.inputValue(), 'ILCE-7RM3');
  // With one matching row, Rename is last and Tab should wrap to search.
  await page.keyboard.press('Tab');
  assert.ok(await search.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(), '');
  assert.ok(await exit.isVisible());
  await rename.click();
  await name.press('Shift+Tab');
  await exit.and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Escape');
  await rename.and(page.locator(':focus')).waitFor();
  assert.ok(await exit.isVisible());
});

test('a late camera preview cannot bypass the current merge warning', async t => {
  const { page, rename, name, merge, save } = await openSampleCameras(t);
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const preview = db.previewCameraRename.bind(db);
    db.previewCameraRename = async (...args) => {
      const result = await preview(...args);
      if (args[3] === 'Earlier') await new Promise(done => { window.finishPreview = done; });
      return result;
    };
  });
  await rename.click();
  await name.fill('Earlier');
  await page.waitForFunction(() => !!window.finishPreview);
  await name.fill('Fujifilm X100F');
  await merge.waitFor();
  await page.evaluate(() => window.finishPreview());
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await save.isDisabled(), true);
  await merge.check();
  await name.fill('Earlier still');
  assert.equal(await save.isDisabled(), true);
  await name.fill('Fujifilm X100F');
  await merge.waitFor();
  assert.equal(await merge.isChecked(), false);
  assert.equal(await save.isDisabled(), true);
});

test('Cleanup warns only for the selection that gained entries when the edit was saved', async t => {
  const { page, cameras, rename, name, save, merge } =
    await openSampleCameras(t, '#/overview?sample=1&cam=Fujifilm+X100F');
  await rename.click();
  await name.fill('Fujifilm X100F');
  await merge.check();
  await save.click();
  await cameras.getByRole('button', { name: 'Undo', exact: true, disabled: false }).waitFor();
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  const warning = page.getByRole('status').filter({ hasText: 'Cleanup added' });
  await warning.waitFor();
  assert.match(await warning.innerText(), /603 items to the camera filter — Fujifilm X100F/);
  await page.locator('.kpi-value').first().filter({ hasText: '1,185' }).waitFor();
  await page.getByRole('button', { name: 'Reset all filters' }).click();
  await warning.waitFor({ state: 'detached' });
  await page.goBack();
  await warning.getByRole('button', { name: 'Dismiss' }).click();
  await warning.waitFor({ state: 'detached' });
});
