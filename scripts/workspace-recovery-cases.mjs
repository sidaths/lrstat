import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { holdWorkspaceLock } from './workspace-lock.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const stored = page => page.evaluate(() => localStorage.getItem('lrstat.workspace.v1'));

export function registerWorkspaceRecoveryTests({
  test, openApp, selectFile, snapshot, checkCatalog, readWorkspace, failNextWorkspaceWrite,
}) {
  // Persist a rule from an earlier workspace, bypassing today's editor validation.
  async function seed(page, withLensError = false) {
    const original = await readWorkspace(page);
    assert.equal(original.version, 5);
    const charts = [{
      id: 'personal', title: 'Personal chart', width: 'full', height: 'half',
      createdAt: '2024-03-15T12:00:00.000Z',
      config: {
        chartType: 'stacked_bar', xDim: 'year', yDim: 'month', breakdownDim: 'camera',
        metric: 'count', topN: 8, sortOrder: 'dim_asc', hideUnknown: true,
      },
    }];
    original.dashboards.push({ id: 'custom', name: 'Custom Board', icon: 'layout-grid', charts });
    original.dashboardNavigation.order.push('custom');
    original.lensProfiles.push({
      snapshotId: 'a'.repeat(64), name: 'Other catalog',
      decisions: [{ id: 'kept', cameraRaw: 'A', lensRaw: '35mm', model: 'Prime', enabled: true }],
    });
    const { camera, lens } = original.cleanupRules;
    lens.aliases.push(
      { id: 'legacy', from: '35mm', to: 'Custom prime', enabled: true },
      { id: 'off', from: '50mm', to: 'Another prime', enabled: false },
    );
    camera.regexes.push({ id: 'valid', pattern: '^.+$', replacement: 'Single model', enabled: true });
    camera.regexes.push({ id: 'lookahead', pattern: '(?=Canon)', replacement: 'X', enabled: true });
    if (withLensError) {
      lens.regexes.splice(1, 0, { id: 'broken', pattern: '[', replacement: 'Y', enabled: true });
    }
    const { dashboards, dashboardNavigation, ...settings } = original;
    assert.equal(dashboardNavigation.home, 'overview');
    const raw = JSON.stringify({ ...settings, version: 4, savedCharts: dashboards[0].charts }, null, 2);
    await page.evaluate(value => localStorage.setItem('lrstat.workspace.v1', value), raw);
    await page.reload();
    return { raw, original };
  }

  async function openTemporarily(page, raw, pattern) {
    const open = button(page, 'Open temporarily');
    await open.waitFor({ timeout: 8000 });
    await page.getByRole('alert').filter({ hasText: pattern }).first().waitFor();
    assert.equal(await stored(page), raw);
    await open.click();
    await button(page, 'Save recovered workspace').waitFor();
    // The good rename still applies, so falling back to defaults would fail.
    const models = page.locator('.kpi-card').filter({ hasText: 'Camera Models' }).locator('.kpi-value');
    await models.filter({ hasText: /^1$/ }).waitFor();
    assert.equal(await stored(page), raw);
  }

  // Keep the invalid rule identical while editing the stored v4 chart list.
  async function renameChartInOtherTab(page) {
    const other = await page.context().newPage();
    await other.goto(new URL(page.url()).origin);
    await other.locator('.welcome-actions').waitFor();
    const latest = await readWorkspace(other);
    latest.savedCharts[0].title = 'New title from another tab';
    const raw = JSON.stringify(latest);
    await other.evaluate(value => localStorage.setItem('lrstat.workspace.v1', value), raw);
    await other.close();
    return raw;
  }

  test('workspace recovery preserves a chart renamed before choosing the file', async t => {
    const page = await openApp(t);
    await seed(page);
    await page.locator('.welcome-actions').waitFor();
    const raw = await renameChartInOtherTab(page);
    await selectFile(page, snapshot('Selected.lrstat', 3));
    await openTemporarily(page, raw, '(?=Canon)');
    const save = button(page, 'Save recovered workspace');
    await save.click();
    await save.waitFor({ state: 'hidden' });
    const saved = await readWorkspace(page);
    assert.equal(saved.version, 5);
    assert.deepEqual(saved.dashboards[0].charts, JSON.parse(raw).savedCharts);
    assert.equal(saved.cleanupRules.camera.regexes[1].enabled, false);
  });

  test('workspace recovery refuses to replace a workspace changed after the prompt', async t => {
    const page = await openApp(t);
    await seed(page);
    await selectFile(page, snapshot('Selected.lrstat', 3));
    await button(page, 'Open temporarily').waitFor();
    const raw = await renameChartInOtherTab(page);
    await openTemporarily(page, raw, '(?=Canon)');
    await button(page, 'Save recovered workspace').click();
    await page.getByRole('alert').filter({ hasText: /another tab|workspace changed/i }).first().waitFor();
    assert.equal(await stored(page), raw);
    assert.equal(await button(page, 'Save recovered workspace').isVisible(), true);
  });

  test('a queued pre-open preference change finishes before recovery can open', async t => {
    const page = await openApp(t);
    const { raw } = await seed(page);
    await selectFile(page, snapshot('Selected.lrstat', 3));
    const open = page.locator('button').filter({ hasText: /^Open temporarily$/ });
    await open.waitFor();

    await holdWorkspaceLock(page, async () => {
      await button(page, 'More actions').click();
      await page.getByRole('menuitemradio', { name: 'Dark', exact: true }).click();
      await page.waitForFunction(async () => (await navigator.locks.query()).pending
        .some(lock => lock.name === 'lrstat.workspace.v1'));
      assert.equal(await stored(page), raw);
      assert.equal(await open.isDisabled(), true, 'Recovery must wait for its pending preference write');
    });
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1')).theme === 'dark');
    await page.keyboard.press('Escape');
    const original = await stored(page);
    await openTemporarily(page, original, '(?=Canon)');
    const download = page.waitForEvent('download');
    await button(page, 'Download original workspace').click();
    assert.equal(await readFile(await (await download).path(), 'utf8'), original);
    const save = button(page, 'Save recovered workspace');
    await save.click();
    await save.waitFor({ state: 'hidden' });
    await page.reload();
    await page.locator('html[data-theme="dark"]').waitFor();
    const saved = await readWorkspace(page);
    assert.equal(saved.theme, 'dark');
    assert.equal(saved.cleanupRules.camera.regexes[1].enabled, false);
  });

  test('a pre-open preference edit cannot adopt a recovery base changed by another tab', async t => {
    const page = await openApp(t);
    const { raw } = await seed(page);
    await selectFile(page, snapshot('Selected.lrstat', 3));
    await button(page, 'Open temporarily').waitFor();
    await renameChartInOtherTab(page);
    await button(page, 'More actions').click();
    await page.getByRole('menuitemradio', { name: 'Dark', exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1')).theme === 'dark');
    await page.keyboard.press('Escape');

    const latest = await stored(page);
    await openTemporarily(page, latest, '(?=Canon)');
    const download = page.waitForEvent('download');
    await button(page, 'Download original workspace').click();
    assert.equal(await readFile(await (await download).path(), 'utf8'), raw);
    await button(page, 'Save recovered workspace').click();
    await page.getByRole('alert').filter({ hasText: 'The saved workspace changed in another tab.' }).waitFor();
    assert.equal(await stored(page), latest);
    assert.equal((await readWorkspace(page)).dashboards[0].charts[0].title, 'New title from another tab');
  });

  test('workspace recovery keeps a cached catalog usable across a failed save and two reloads', async t => {
    const page = await openApp(t);
    const file = snapshot('Cached.lrstat', 3);
    await selectFile(page, file);
    await checkCatalog(page, file, 3);
    const { raw, original } = await seed(page, true);
    await openTemporarily(page, raw, '[');
    const [download] = await Promise.all([
      page.waitForEvent('download'), button(page, 'Download original workspace').click(),
    ]);
    assert.equal(await readFile(await download.path(), 'utf8'), raw);

    const save = button(page, 'Save recovered workspace');
    await failNextWorkspaceWrite(page);
    await save.click();
    await page.getByRole('alert').filter({ hasText: /storage/i }).first().waitFor();
    assert.equal(await stored(page), raw);
    await save.click();
    await save.waitFor({ state: 'hidden' });
    const repaired = structuredClone(original);
    repaired.cleanupRules.lens.regexes[1].enabled = false;
    repaired.cleanupRules.camera.regexes[1].enabled = false;
    assert.deepEqual(await readWorkspace(page), repaired);
    for (let i = 0; i < 2; i++) {
      await page.reload();
      await checkCatalog(page, file, 3);
      assert.deepEqual(await readWorkspace(page), repaired);
    }
  });

  test('workspace recovery retries the selected file and keeps a rule repair temporary until saved', async t => {
    const page = await openApp(t);
    const { raw, original } = await seed(page);
    const file = snapshot('Selected.lrstat', 3);
    await selectFile(page, file);
    await openTemporarily(page, raw, '(?=Canon)');
    await checkCatalog(page, file, 3);

    await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    await button(page, 'Camera rules').click();
    await button(page, 'Edit regex (?=Canon)').click();
    const form = page.getByRole('form', { name: 'Edit rule' });
    await form.getByLabel('Pattern', { exact: true }).fill('^Single model$');
    await form.getByLabel('Replacement', { exact: true }).fill('Recovered camera');
    await button(form, 'Save edit').click();
    const toggle = page.getByRole('checkbox', { name: 'Toggle regex ^Single model$', checked: false });
    await toggle.click();
    await button(page, 'Camera list').click();
    await page.getByText('Recovered camera', { exact: true }).first().waitFor();
    assert.equal(await stored(page), raw);

    const save = button(page, 'Save recovered workspace');
    await save.click();
    await save.waitFor({ state: 'hidden' });
    const saved = await readWorkspace(page);
    const { updatedAt } = saved.cleanupRules.camera.regexes[1];
    assert.equal(updatedAt, new Date(updatedAt).toISOString());
    const expected = structuredClone(original);
    Object.assign(expected.cleanupRules.camera.regexes[1], {
      pattern: '^Single model$', replacement: 'Recovered camera', updatedAt,
    });
    assert.deepEqual(saved, expected);
  });

  test('workspace recovery on Try Sample handles a pattern unsupported only in DuckDB', async t => {
    const page = await openApp(t);
    const { raw } = await seed(page);
    await button(page, 'Try Sample Catalog').click();
    await openTemporarily(page, raw, '(?=Canon)');
    assert.equal(await page.locator('.kpi-value').first().innerText(), '3,415');
    // A preference edit usually saves the entire workspace immediately.
    await button(page, 'More actions').click();
    await page.getByRole('menuitemradio', { name: 'Dark', exact: true }).click();
    await page.locator('html[data-theme="dark"]').waitFor();
    assert.equal(await stored(page), raw);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: 'Export Workspace', exact: true }).click(),
    ]);
    const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.equal(exported.version, 5);
    assert.equal(exported.theme, 'dark');
    assert.equal(exported.dashboards[0].charts[0].title, 'Personal chart');
    assert.equal(exported.cleanupRules.camera.regexes[1].enabled, false);
    assert.equal(await stored(page), raw);
    // Exit Sample reloads the app. Cancel it and verify the unsaved edit
    // remains available before choosing to reload the page explicitly.
    const confirmation = page.waitForEvent('dialog').then(async dialog => {
      const warning = dialog.message();
      await dialog.dismiss();
      return warning;
    });
    const [warning] = await Promise.all([confirmation, button(page, 'Exit Sample').click()]);
    assert.match(warning, /temporary|unsaved|discard/i);
    assert.equal(await button(page, 'Save recovered workspace').isVisible(), true);
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    assert.equal(await stored(page), raw);
    await page.reload();
    await button(page, 'Open temporarily').waitFor();
    assert.equal(await stored(page), raw);
  });
}
