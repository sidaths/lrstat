import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createEmptyDashboard, openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';
import { holdWorkspaceLock } from './workspace-lock.mjs';

const countries = '#/cleanup?sample=1&v.field=country';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function secondTab(t, page, fragment) {
  const other = await page.context().newPage();
  const errors = [];
  other.on('pageerror', error => errors.push(error.stack || error.message));
  t.after(() => assert.deepEqual(errors, []));
  await other.goto(new URL(fragment, page.url()).href);
  return other;
}

async function renameDraft(page, title) {
  const panel = page.getByRole('region', { name: 'Countries', exact: true });
  await panel.getByRole('searchbox').fill('Japan');
  await button(panel, 'Rename Japan').click();
  const name = panel.getByLabel('Display name', { exact: true });
  await name.fill(title);
  const save = button(panel, 'Save global rename');
  const undo = panel.getByRole('button', { name: 'Undo', exact: true, disabled: false });
  return { panel, name, save, undo };
}

export function registerWorkspaceTabTests({ test, openApp, readWorkspace }) {
  for (const boardFirst of [true, false]) {
    const order = boardFirst ? 'Board then Cleanup' : 'Cleanup then Board';
    test(`workspace tabs preserve independent edits and Undo (${order})`, async t => {
      const page = await openApp(t, countries);
      await createEmptyDashboard(page);
      const { save, undo, panel } = await renameDraft(page, 'Japan trip');
      const before = await readWorkspace(page);
      const board = await secondTab(t, page, '#/explorer?sample=1');
      const title = 'Saved in another tab';
      const card = board.getByRole('heading', { name: title, exact: true });
      await board.locator('#exp-save-title').fill(title);

      // Both tabs have the old workspace before either submits a change.
      const saveBoard = async () => {
        await button(board, 'Save').click();
        await openDashboard(board, 'My charts');
        await card.waitFor();
        return (await readWorkspace(board)).dashboards[0].charts;
      };
      const saveCleanup = async () => {
        await save.click();
        await undo.waitFor();
      };
      if (!boardFirst) await saveCleanup();
      const savedCharts = await saveBoard();
      assert.ok(savedCharts.some(chart => chart.title === title));
      if (boardFirst) await saveCleanup();

      const saved = await readWorkspace(page);
      assert.deepEqual(saved.dashboards[0].charts, savedCharts);
      assert.ok(saved.cleanupRules.country.aliases.some(alias =>
        alias.from === 'Japan' && alias.to === 'Japan trip' && alias.enabled));
      await board.reload();
      await card.waitFor();
      assert.deepEqual(await readWorkspace(board), saved);

      // Undo should reverse only this tab's rename, even if the card came later.
      await undo.click();
      await panel.getByRole('button', { name: 'Redo', exact: true, disabled: false }).waitFor();
      assert.deepEqual(await readWorkspace(page), { ...before, dashboards: [{ ...before.dashboards[0], charts: savedCharts }] });
    });
  }

  test('workspace tabs serialize simultaneous board saves without dropping a card', async t => {
    const fragment = '#/explorer?sample=1';
    const first = await openApp(t, fragment);
    await createEmptyDashboard(first);
    const second = await secondTab(t, first, fragment);
    const tabs = [first, second];
    const titles = ['First card', 'Second card'];
    await Promise.all(tabs.map((page, index) => page.locator('#exp-save-title').fill(titles[index])));
    const before = await readWorkspace(first);
    // Queue both saves behind a real lock. They must reread in order on release.
    await holdWorkspaceLock(first, async () => {
      await Promise.all(tabs.map(page => button(page, 'Save').click()));
      await first.waitForFunction(async () => (await navigator.locks.query()).pending
        .filter(lock => lock.name === 'lrstat.workspace.v1').length === 2);
      assert.deepEqual(await readWorkspace(first), before);
    });
    await Promise.all(tabs.map((page, index) =>
      page.getByText('Saved "' + titles[index] + '" to My charts').waitFor()));
    await first.waitForFunction(count =>
      JSON.parse(localStorage.getItem('lrstat.workspace.v1')).dashboards[0].charts.length === count, before.dashboards[0].charts.length + 2);
    const saved = await readWorkspace(first);
    assert.deepEqual(saved.dashboards[0].charts.slice(before.dashboards[0].charts.length).map(card => card.title).sort(), titles);
    assert.equal(new Set(saved.dashboards[0].charts.map(card => card.id)).size, saved.dashboards[0].charts.length);
  });

  test('workspace export reads another tab’s completed card save under the workspace lock', async t => {
    const editor = await openApp(t, '#/explorer?sample=1');
    await createEmptyDashboard(editor);
    const exporter = await secondTab(t, editor, '#/overview?sample=1');
    const title = 'Saved before export handoff';
    await editor.locator('#exp-save-title').fill(title);
    const waitForQueue = count => editor.waitForFunction(async count => (await navigator.locks.query()).pending
      .filter(lock => lock.name === 'lrstat.workspace.v1').length === count, count);
    const download = exporter.waitForEvent('download');
    await holdWorkspaceLock(editor, async () => {
      await button(editor, 'Save').click();
      await waitForQueue(1);
      await button(exporter, 'More actions').click();
      await exporter.getByRole('menuitem', { name: 'Export Workspace', exact: true }).click();
      await waitForQueue(2);
    });
    const exported = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    assert.equal(exported.version, 5);
    assert.equal(exported.dashboards[0].charts.at(-1).title, title);
    assert.deepEqual(exported, await readWorkspace(editor));
  });

  test('workspace tabs apply the next layout edit to the saved card after the lock clears', async t => {
    const page = await openApp(t, '#/explorer?sample=1');
    const title = 'Queued layout changes';
    await page.locator('#exp-save-title').fill(title);
    await page.getByRole('button', { name: 'Saved card width' }).click();
    await page.getByRole('option', { name: 'Full Width', exact: true }).click();
    await saveFirstChart(page, title);
    await openDashboard(page, 'My charts');
    await button(page, 'Edit layout').click();
    const height = button(page, 'Switch ' + title + ' to full height');
    await height.waitFor();
    const errors = [];
    page.on('dialog', async dialog => { errors.push(dialog.message()); await dialog.dismiss(); });
    const width = page.getByRole('button', { name: new RegExp('^Switch ' + title + ' width') });
    await holdWorkspaceLock(page, async () => {
      await height.click();
      assert.equal(await width.isEnabled(), false);
    });
    await width.click();
    await page.evaluate(() => navigator.locks.request('lrstat.workspace.v1', () => {}));
    const [card] = (await readWorkspace(page)).dashboards[0].charts;
    assert.deepEqual(errors, []);
    assert.equal(card.height, 'full');
    assert.notEqual(card.width, 'full');
  });

  test('workspace tabs reject conflicting country edits and preserve the draft', async t => {
    const page = await openApp(t, countries);
    const stale = await renameDraft(page, 'My draft');
    const other = await secondTab(t, page, countries);
    const latest = await renameDraft(other, 'Japan trip');
    await latest.save.click();
    await latest.undo.waitFor();
    const saved = await readWorkspace(other);

    await stale.save.click();
    const alert = stale.panel.getByRole('alert');
    await alert.or(stale.undo).waitFor();
    assert.deepEqual(await readWorkspace(page), saved);
    assert.match(await alert.innerText(), /another tab|workspace changed/i);
    assert.equal(await stale.name.inputValue(), 'My draft');
    await page.reload();
    await stale.panel.getByRole('row').filter({
      has: button(page, 'Rename Japan'), hasText: 'Japan trip',
    }).waitFor();
  });
}
