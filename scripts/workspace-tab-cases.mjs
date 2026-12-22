import assert from 'node:assert/strict';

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
      const { save, undo, panel } = await renameDraft(page, 'Japan trip');
      const before = await readWorkspace(page);
      const board = await secondTab(t, page, '#/explorer?sample=1');
      const title = 'Saved in another tab';
      const card = board.getByRole('heading', { name: title, exact: true });
      await board.locator('#exp-save-title').fill(title);

      // Both tabs have the old workspace before either submits a change.
      const saveBoard = async () => {
        await button(board, 'Save').click();
        await board.getByRole('link', { name: 'Custom Board', exact: true }).click();
        await card.waitFor();
        return (await readWorkspace(board)).savedCharts;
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
      assert.deepEqual(saved.savedCharts, savedCharts);
      assert.ok(saved.cleanupRules.country.aliases.some(alias =>
        alias.from === 'Japan' && alias.to === 'Japan trip' && alias.enabled));
      await board.reload();
      await card.waitFor();
      assert.deepEqual(await readWorkspace(board), saved);

      // Undo should reverse only this tab's rename, even if the card came later.
      await undo.click();
      await panel.getByRole('button', { name: 'Redo', exact: true, disabled: false }).waitFor();
      assert.deepEqual(await readWorkspace(page), { ...before, savedCharts });
    });
  }

  test('workspace tabs serialize simultaneous board saves without dropping a card', async t => {
    const fragment = '#/explorer?sample=1';
    const first = await openApp(t, fragment);
    const second = await secondTab(t, first, fragment);
    const tabs = [first, second];
    const titles = ['First card', 'Second card'];
    await Promise.all(tabs.map((page, index) => page.locator('#exp-save-title').fill(titles[index])));
    const before = await readWorkspace(first);
    // Queue both saves behind a real lock. They must reread in order on release.
    await first.evaluate(() => new Promise(ready => {
      void navigator.locks.request('lrstat.workspace.v1', () => new Promise(release => {
        window.releaseWorkspace = release;
        ready();
      }));
    }));
    try {
      await Promise.all(tabs.map(page => button(page, 'Save').click()));
      await first.waitForFunction(async () => (await navigator.locks.query()).pending
        .filter(lock => lock.name === 'lrstat.workspace.v1').length === 2);
      assert.deepEqual(await readWorkspace(first), before);
    } finally {
      await first.evaluate(() => window.releaseWorkspace());
    }
    await Promise.all(tabs.map((page, index) =>
      page.getByText('Saved "' + titles[index] + '" to Custom Board').waitFor()));
    await first.waitForFunction(count =>
      JSON.parse(localStorage.getItem('lrstat.workspace.v1')).savedCharts.length === count, before.savedCharts.length + 2);
    const saved = await readWorkspace(first);
    assert.deepEqual(saved.savedCharts.slice(before.savedCharts.length).map(card => card.title).sort(), titles);
    assert.equal(new Set(saved.savedCharts.map(card => card.id)).size, saved.savedCharts.length);
  });

  test('workspace tabs keep consecutive edits to the same local card while queued', async t => {
    const page = await openApp(t, '#/custom?sample=1');
    const title = 'Shots per Year by Camera Model';
    const height = button(page, 'Switch ' + title + ' to full height');
    await height.waitFor();
    const errors = [];
    page.on('dialog', async dialog => { errors.push(dialog.message()); await dialog.dismiss(); });
    await page.evaluate(() => new Promise(ready => {
      void navigator.locks.request('lrstat.workspace.v1', () => new Promise(release => {
        window.releaseWorkspace = release;
        ready();
      }));
    }));
    try {
      await height.click();
      await page.getByRole('button', { name: new RegExp('^Switch ' + title + ' width') }).click();
    } finally {
      await page.evaluate(() => window.releaseWorkspace());
    }
    await page.evaluate(() => navigator.locks.request('lrstat.workspace.v1', () => {}));
    const [card] = (await readWorkspace(page)).savedCharts;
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
