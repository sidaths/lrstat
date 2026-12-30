import { confirmWorkspaceReplacement } from './workspace-restore.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { downloadSnapshot } from './browser/catalog-actions.mjs';
import { holdWorkspaceLock } from './workspace-lock.mjs';

const reported = 'Sigma 85mm F1.4 DG HSM Art';
const camera = 'ILCE-7RM3';
const review = /^Review Sigma 85mm F1\.4 DG HSM Art · ILCE-7RM3$/;
const rename = /^Rename Sigma 85mm F1\.4 DG HSM Art · ILCE-7RM3$/;
const sampleReportItemCount = 90;
const allGroups = /^All groups \(19\)$/;
const button = (scope, name) => scope.getByRole('button', { name });

async function openLenses(page) {
  await button(page.getByRole('group', { name: /^Rule category$/ }), /^Lenses$/).click();
  return page.getByRole('region', { name: 'Lenses', exact: true })
    .or(page.getByRole('dialog', { name: 'Lenses', exact: true }));
}

async function checkCatalogItems(page, name, count) {
  await button(page, `Catalog info for ${name}`).click();
  const info = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  const items = info.locator('.catalog-info-item').filter({ has: page.getByText('Items', { exact: true }) });
  assert.equal(await items.locator('.catalog-info-value').innerText(), String(count));
  await button(info, 'Close dialog').click();
}

export function registerLensTests({
  test, openSampleCameras, readWorkspace, failNextWorkspaceWrite, openApp, selectFile, snapshot,
  waitForEnabled,
}) {
  async function openSampleLenses(t) {
    const { page } = await openSampleCameras(t);
    const panel = await openLenses(page);
    // A sample with nothing pending opens the whole list immediately.
    await button(panel, allGroups).waitFor();
    await button(panel, review).waitFor();
    return { page, panel };
  }

  test('focal report groups keep raw scopes and preview one reversible batch', async t => {
    const page = await openApp(t);
    const camera = 'X2D 100C';
    const name = 'XCD 20-35E';
    const reports = [20, 21, 24, 35].map(n => name + '@' + n);
    const otherCamera = 'X1D II 50C';
    const file = snapshot('Focal reports.lrstat', 8, {
      camera_raw: [camera, camera, camera, camera, camera, camera, camera, otherCamera],
      lens_raw: [reports[0], reports[0], reports[1], reports[2], reports[2], reports[3], 'XCD 20-35F@20', reports[0]],
      camera_sn: ['A', 'B', 'A', 'B', 'A', 'B', 'A', 'C'],
      capture_time: [1, 2, 3, 1, 2, 1, 1, 1].map(day => '2022-01-0' + day + 'T12:00:00'),
    });
    await selectFile(page, file);
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    const panel = await openLenses(page);
    const family = panel.getByRole('row').filter({ has: button(page, /4 focal reports for/) });
    const expand = button(family, /^Show 4 focal reports/);
    const member = (lens, body = camera) => button(panel, 'Review ' + lens + ' · ' + body);
    await expand.waitFor();
    await member('XCD 20-35F@20').waitFor();
    await member(reports[0], otherCamera).waitFor();
    assert.equal(await member(reports[0]).count(), 0);
    const original = await readWorkspace(page);
    await button(family, 'Skip reports').click();
    await panel.getByText('2 left now · 4 skipped', { exact: true }).waitFor();
    assert.deepEqual(await readWorkspace(page), original);
    await button(panel, 'Review skipped').click();
    await expand.waitFor();
    await button(panel, 'Restore skipped').click();
    await expand.click();
    await button(panel.getByRole('row').filter({ has: button(page, 'Review ' + reports[3] + ' · ' + camera) }), 'Skip for now').click();
    await panel.getByText('5 left now · 1 skipped', { exact: true }).waitFor();
    const category = button(page.getByRole('group', { name: 'Rule category' }), 'Lenses');
    assert.match(await category.getAttribute('aria-description'), /^6 report rows for review, including skipped rows/);
    await button(panel, 'Needs review (5)').waitFor();
    await button(panel, 'Review skipped').click();
    await member(reports[3]).waitFor();
    await button(panel, 'Restore skipped').click();
    await member(reports[0]).click();
    const editor = panel.getByRole('form', { name: 'Snapshot decision' });
    await button(editor, 'Edit scope').click();
    await editor.getByLabel('Camera body').selectOption('A');
    await editor.getByLabel('Through', { exact: true }).fill('2022-01-01');
    await button(editor, 'Leave unresolved').click();
    await editor.getByText('1 item of 2', { exact: true }).waitFor();
    await button(editor, 'Save decision').click();
    await panel.getByRole('button', { name: 'Decisions (1)' }).waitFor();
    const beforeBatch = await readWorkspace(page);
    await button(family, 'Review reports').click();
    const batch = panel.getByRole('form', { name: 'Focal report decisions' });
    await batch.getByText(/Existing decision · A · Through 2022-01-01/).waitFor();
    assert.equal(await batch.getByRole('checkbox', { name: /XCD 20-35E@20/ }).isDisabled(), true);
    await batch.getByText('4 items across 3 reports', { exact: true }).waitFor();
    assert.equal(await batch.getByRole('checkbox', { name: /XCD 20-35E@24/ }).isEnabled(), true);
    await batch.getByText('2 items · All bodies · All dates', { exact: true }).waitFor();
    assert.deepEqual(await readWorkspace(page), beforeBatch);
    await batch.getByRole('checkbox', { name: /XCD 20-35E@35/ }).uncheck();
    await batch.getByText('3 items across 2 reports', { exact: true }).waitFor();
    await batch.getByLabel('Lens model', { exact: true }).fill('Different model');
    await batch.getByText('0 items across 0 reports', { exact: true }).waitFor();
    await batch.getByLabel('Lens model', { exact: true }).fill(name);
    await batch.getByText('3 items across 2 reports', { exact: true }).waitFor();
    await button(batch, 'Cancel').click();
    await button(panel.getByRole('dialog', { name: 'Discard lens draft?' }), 'Discard draft').click();
    await button(family, 'Review reports').click();
    const omittedReport = batch.getByRole('checkbox', { name: /XCD 20-35E@35/ });
    // Before the new preview resolves, unchecked rows are unavailable and Playwright's uncheck can return without clicking.
    await batch.getByText('4 items across 3 reports', { exact: true }).waitFor();
    await omittedReport.uncheck();
    const partialPreview = batch.getByText('3 items across 2 reports', { exact: true });
    await partialPreview.waitFor();
    await failNextWorkspaceWrite(page);
    await button(batch, 'Save decisions').click();
    await batch.getByRole('alert').waitFor();
    assert.equal(await omittedReport.isChecked(), false);
    await partialPreview.waitFor();
    assert.deepEqual(await readWorkspace(page), beforeBatch);
    await button(batch, 'Save decisions').click();
    await button(panel, 'Decisions (3)').waitFor();
    await button(panel, 'Needs review (6)').waitFor();
    await button(family, 'Shared specs').click();
    const specs = panel.getByRole('form', { name: 'Lens specifications' });
    await specs.getByText('6 items on 2 camera models in this snapshot.', { exact: true }).waitFor();
    await button(specs, 'Cancel').click();
    const saved = await readWorkspace(page);
    const scoped = saved.lensProfiles[0].decisions;
    assert.deepEqual(scoped[0], beforeBatch.lensProfiles[0].decisions[0]);
    assert.deepEqual(scoped.slice(1).map(d => [d.cameraRaw, d.lensRaw, d.body, d.model]).sort(),
      [[camera, reports[1], 'A', name], [camera, reports[2], undefined, name]]);
    await button(panel, 'Undo').click();
    await button(panel, 'Decisions (1)').waitFor();
    assert.deepEqual(await readWorkspace(page), beforeBatch);
    await button(panel, 'Redo').click();
    await button(panel, 'Decisions (3)').waitFor();
    await page.reload();
    await button(panel, 'Decisions (3)').click();
    assert.deepEqual(await readWorkspace(page), saved);
  });

  test('consolidating earlier lens profiles is atomic with catalog import and survives export', async t => {
    const page = await openApp(t);
    const name = 'Archive.lrcat';
    const catalogId = 'f'.repeat(64);
    const file = snapshot('New scan.lrstat', 3, {
      camera_raw: [camera, camera, camera], lens_raw: [reported, reported, reported], camera_sn: ['A', 'B', 'A'],
    }, { schemaVersion: 2, sourceFileName: name, catalogId, ingestedAt: '2026-01-10T12:00:00.000Z' });
    const decisions = ['A', 'B', 'Missing'].map(body => ({
      id: body, cameraRaw: camera, lensRaw: reported, body, model: 'My prime', enabled: true,
    }));
    const profiles = ['a', 'b'].map(id => ({ name, snapshotId: id.repeat(64), decisions }));
    const importWorkspace = async () => {
      await page.locator('input[accept*=".json"]').setInputFiles({
        name: 'Old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ lensProfiles: profiles })),
      });
      await confirmWorkspaceReplacement(page);
    };
    await importWorkspace();
    const before = await readWorkspace(page);
    assert.deepEqual(before.lensProfiles, profiles);
    await page.evaluate(async () => {
      const { localSnapshotStore } = await import('/src/lib/snapshotStore.ts');
      const save = localSnapshotStore.saveSnapshot;
      localSnapshotStore.saveSnapshot = async () => {
        localSnapshotStore.saveSnapshot = save;
        throw new Error('Simulated cache failure');
      };
    });
    await selectFile(page, file);
    await page.getByRole('alert').filter({ hasText: 'Couldn’t open New scan.lrstat.' }).waitFor();
    assert.deepEqual(await readWorkspace(page), before);
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await selectFile(page, file);
    await checkCatalogItems(page, name, 3);
    await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    const panel = await openLenses(page);
    await button(panel, 'Decisions (2)').click();
    const saved = await readWorkspace(page);
    assert.equal(saved.lensProfiles.length, 1);
    assert.equal(saved.lensProfiles[0].catalogId, catalogId);
    assert.deepEqual(saved.lensProfiles[0].decisions, decisions.slice(0, 2));
    await button(page, 'More actions').click();
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Export Workspace' }).click();
    assert.deepEqual(JSON.parse(await readFile(await (await download).path())).lensProfiles, saved.lensProfiles);
    // Restoring the old settings after opening the scan takes the same path.
    await importWorkspace();
    await button(panel, 'Decisions (2)').waitFor();
    assert.deepEqual((await readWorkspace(page)).lensProfiles, saved.lensProfiles);

    // A cache can predate the restored workspace. A quota failure during
    // automatic migration must leave both the cache and original usable.
    await page.evaluate(old => {
      localStorage.setItem('lrstat.workspace.v1', JSON.stringify(old));
      sessionStorage.setItem('failMigration', 'once');
    }, before);
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'lrstat.workspace.v1' && sessionStorage.getItem('failMigration')) {
          sessionStorage.removeItem('failMigration');
          throw new DOMException('Simulated quota failure', 'QuotaExceededError');
        }
        return set.call(this, key, value);
      };
    });
    await page.reload();
    await checkCatalogItems(page, name, 3);
    assert.deepEqual(await readWorkspace(page), before);
    await page.reload();
    await checkCatalogItems(page, name, 3);
    assert.deepEqual((await readWorkspace(page)).lensProfiles, saved.lensProfiles);
  });

  test('Cleanup distinguishes same-name lens sources by the saved snapshot details', async t => {
    const page = await openApp(t, '', { locale: 'en-US', timezoneId: 'UTC' });
    const catalogName = 'Studio Archive.lrcat';
    const lens = 'Canon EF Studio 7';
    const body = 'Canon EOS R5';
    const legacy = {
      name: catalogName, snapshotId: 'a'.repeat(64),
      decisions: [{ id: 'legacy', cameraRaw: body, lensRaw: lens, model: 'Legacy prime', enabled: true }],
    };
    await page.evaluate(legacy => {
      const key = 'lrstat.workspace.v1';
      const workspace = JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify({ ...workspace, lensProfiles: [legacy] }));
    }, legacy);
    await page.reload();

    async function openVersion(count, ingestedAt) {
      const file = snapshot('Studio Archive.lrstat', count, {
        camera_raw: Array(count).fill(body), camera_sn: Array(count).fill('A'), lens_raw: Array(count).fill(lens),
      }, { schemaVersion: 2, sourceFileName: catalogName, ingestedAt });
      await selectFile(page, file);
      await checkCatalogItems(page, catalogName, count);
      await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
      return { file, panel: await openLenses(page) };
    }

    async function saveVersion(count, scanAt, model) {
      const { panel } = await openVersion(count, scanAt);
      await button(panel, /^Review Canon EF Studio 7 · Canon EOS R5$/).click();
      await panel.getByLabel('Lens model', { exact: true }).fill(model);
      await button(panel, /^Save decision$/).click();
      await button(panel, /^Undo$/).waitFor();
      const saved = (await readWorkspace(page)).lensProfiles.find(p => p.decisions.some(d => d.model === model));
      assert.equal(saved.name, catalogName);
      assert.equal(saved.scanAt, scanAt);
      assert.equal(saved.itemCount, count);
      return saved;
    }

    const older = await saveVersion(2, '2026-01-03T14:18:09.000Z', 'Older studio prime');
    const newer = await saveVersion(3, '2026-01-05T09:41:00.000Z', 'Newer studio prime');
    const targetScan = '2026-01-08T09:41:00.000Z';
    const { file, panel } = await openVersion(4, targetScan);
    await page.reload();
    await button(panel, 'View Lenses full screen').click();
    assert.equal(await panel.getAttribute('aria-modal'), 'true');
    await button(panel, 'Reuse decisions').click();
    const picker = panel.getByRole('button', { name: /^Copy from/ });
    const search = page.getByPlaceholder('Search profiles…');
    const options = page.getByRole('listbox', { name: /^Copy from/ }).getByRole('option');
    assert.equal(await picker.evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('ArrowDown');
    await options.last().waitFor();
    const entries = await options.allInnerTexts();
    assert.equal(entries.length, 3);
    assert.match(entries[0], /^Studio Archive\.lrcat\nScanned Jan 5, 2026.* · 3 items · 1 active decision · ID /);
    assert.match(entries[1], /^Studio Archive\.lrcat\nScanned Jan 3, 2026.* · 2 items · 1 active decision · ID /);
    assert.match(entries[2], /Scan date unavailable · 1 active decision · ID aaaaaaaa$/);
    await search.fill(newer.snapshotId.slice(0, 8));
    assert.equal(await options.count(), 1);
    await search.press('Enter');
    await panel.getByRole('table', { name: 'Decisions to reuse' }).getByText('Newer studio prime').waitFor();
    assert.equal(await picker.innerText(), catalogName);
    assert.match(await picker.getAttribute('aria-describedby'), /./);
    await button(panel, 'Select compatible').click();

    await page.setViewportSize({ width: 390, height: 840 });
    await picker.click();
    await search.and(page.locator(':focus')).waitFor();
    assert.equal(await picker.evaluate(el => Boolean(el.closest('[inert]'))), true);
    await search.fill('Jan 3');
    await search.press('Escape');
    assert.equal(await search.inputValue(), '');
    await search.press('Escape');
    await page.locator('.sfd-sheet-backdrop').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.matches('.lens-reuse-source button'));
    await picker.click();
    const olderOption = options.filter({ hasText: /Jan 3/ });
    await olderOption.waitFor();
    assert.equal(await olderOption.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await olderOption.click();
    const row = panel.getByRole('row').filter({ hasText: 'Older studio prime' });
    await row.getByText('Compatible', { exact: true }).waitFor();
    assert.equal(await row.getByRole('checkbox').isChecked(), false);
    await row.getByRole('checkbox').check();
    await holdWorkspaceLock(page, async () => {
      await button(panel, 'Copy selected (1)').click();
      await panel.getByRole('button', { name: /^Copy from/, disabled: true }).waitFor();
    });
    await button(panel, /^Undo$/).waitFor();
    const saved = (await readWorkspace(page)).lensProfiles;
    assert.deepEqual(saved.slice(0, 3), [legacy, older, newer]);
    const destination = saved[3];
    assert.equal(destination.scanAt, targetScan);
    assert.equal(destination.itemCount, 4);
    assert.equal(destination.decisions[0].model, 'Older studio prime');
    assert.notEqual(destination.decisions[0].id, older.decisions[0].id);

    // An exact reimport, including under a different filename, keeps the
    // destination decisions and the original scan time.
    await button(panel, 'Exit full screen for Lenses').click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await selectFile(page, { ...file, name: 'Reimported Studio Archive.lrstat' });
    await page.locator('input[accept*=".lrcat"]').waitFor({ state: 'hidden' });
    await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    await openLenses(page);
    await button(panel, /^Decisions \(1\)$/).click();
    await panel.getByRole('row').filter({ hasText: 'Older studio prime' })
      .getByRole('cell', { name: '4', exact: true }).waitFor();
    assert.deepEqual((await readWorkspace(page)).lensProfiles, saved);
  });

  test('lens Save and next follows the filtered queue and protects a phone draft', async t => {
    const page = await openApp(t, '', { viewport: { width: 390, height: 700 } });
    const labels = ['Canon EF Studio 7', 'Canon EF Studio 8', 'Canon EF Studio 9', 'Other report'];
    const file = snapshot('Lens review navigation.lrstat', 4, {
      camera_raw: Array(4).fill('Canon EOS R5'),
      camera_sn: Array(4).fill('A'),
      lens_raw: labels,
    });
    await selectFile(page, file);
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    const panel = await openLenses(page);
    const search = panel.getByLabel('Search lenses', { exact: true });
    const first = button(panel, 'Review ' + labels[0] + ' · Canon EOS R5');
    await search.fill('Studio');
    await button(panel.getByRole('row').filter({ hasText: labels[1] }), 'Skip for now').click();
    await first.click();
    const editor = panel.getByRole('form', { name: 'Snapshot decision' });
    const model = editor.getByLabel('Lens model', { exact: true });
    const back = button(editor, 'Back to lenses');
    assert.equal(await search.inputValue(), 'Studio');
    await back.waitFor();
    await model.fill('Studio seven');
    await back.click();
    const discard = page.getByRole('dialog', { name: 'Discard lens draft?' });
    await button(discard, 'Keep editing').and(page.locator(':focus')).waitFor();
    await button(discard, 'Keep editing').click();
    assert.equal(await model.inputValue(), 'Studio seven');
    await button(page.getByRole('group', { name: 'Rule category' }), 'Camera Models').click();
    await openLenses(page);
    assert.equal(await model.inputValue(), 'Studio seven');
    await button(editor, 'Save and next').click();
    await editor.getByRole('heading', { name: labels[2], exact: true }).waitFor();
    await model.and(page.locator(':focus')).waitFor();
    assert.equal(await search.inputValue(), 'Studio');
    assert.equal(await panel.getByLabel('Filter lenses').inputValue(), 'any');
    assert.equal(await button(editor, 'Save and next').count(), 0);

    // Suggestions are contained in the scrolling editor body and leave the footer accessible.
    await model.fill('RF');
    const completions = page.getByRole('listbox', { name: 'Suggestions' });
    await completions.waitFor();
    const footer = editor.locator('.lens-footer');
    const menuBounds = await completions.boundingBox();
    const footerBounds = await footer.boundingBox();
    assert.ok(menuBounds.y + menuBounds.height <= footerBounds.y);
    await model.press('Escape');
    await completions.waitFor({ state: 'hidden' });
    await model.press('Escape');
    await button(discard, 'Discard draft').click();
    await button(panel, 'Review ' + labels[2] + ' · Canon EOS R5').and(page.locator(':focus')).waitFor();
    const [saved] = (await readWorkspace(page)).lensProfiles[0].decisions;
    assert.equal(saved.lensRaw, labels[0]);
    assert.equal(saved.model, 'Studio seven');
  });

  test('Cleanup keeps the lens review queue across visits and resets it for a new snapshot', async t => {
    const page = await openApp(t);
    const label = 'Canon EF Studio 7';
    const other = 'Canon EF Studio 70';
    const file = snapshot('Lens review queue.lrstat', 3, {
      camera_raw: ['Canon EOS R5', 'Canon EOS R6', 'Canon EOS R5'],
      camera_sn: ['A', 'B', 'A'],
      lens_raw: [label, label, other],
    });
    await selectFile(page, file);
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    const cleanup = page.getByRole('link', { name: 'Cleanup Rules', exact: true });
    await cleanup.click();
    const panel = await openLenses(page);
    const row = panel.getByRole('row').filter({ hasText: other });
    await button(row, 'Skip for now').click();
    const filter = panel.getByLabel('Filter lenses');
    const search = panel.getByLabel('Search lenses', { exact: true });
    await filter.selectOption('skipped');
    await search.fill('Studio 70');
    const source = button(row, /^Why this name/);
    await source.click();
    await button(page.getByRole('group', { name: 'Rule category' }), 'Camera Models').click();
    await openLenses(page);
    assert.equal(await search.inputValue(), 'Studio 70');
    assert.equal(await source.getAttribute('aria-expanded'), 'true');

    await page.getByRole('link', { name: 'Gear & Optics', exact: true }).click();
    await page.getByRole('heading', { name: 'Top Lenses', exact: true }).waitFor();
    await page.goBack();
    await panel.getByRole('button', { name: 'Needs review (2)', pressed: true }).waitFor();
    await panel.getByText('2 left now · 1 skipped', { exact: true }).waitFor();
    assert.equal(await filter.inputValue(), 'skipped');
    assert.equal(await search.inputValue(), 'Studio 70');
    assert.equal(await source.getAttribute('aria-expanded'), 'true');

    const replacement = snapshot('Replacement lens queue.lrstat', 1, {
      camera_raw: ['Canon EOS R5'], camera_sn: ['A'], lens_raw: [other],
    });
    await selectFile(page, replacement);
    await page.locator('.brand-catalog-name').filter({ hasText: replacement.name }).waitFor();
    await cleanup.click();
    await openLenses(page);
    await button(row, 'Skip for now').waitFor();
    await panel.getByRole('button', { name: 'Needs review (1)', pressed: true }).waitFor();
    assert.equal(await panel.getByRole('button', { name: 'Review skipped' }).count(), 0);
    assert.equal(await filter.inputValue(), 'any');
    assert.equal(await search.inputValue(), '');
    assert.equal(await source.getAttribute('aria-expanded'), 'false');
  });

  test('Cleanup reloads the Lenses tab and shows every group changed by a rename', async t => {
    const page = await openApp(t);
    const label = 'Canon EF Studio 7';
    const renamed = 'Canon EF Workshop 7';
    const file = snapshot('Lens rename.lrstat', 3, {
      camera_raw: ['Canon EOS R5', 'Canon EOS R6', 'Canon EOS R5'],
      camera_sn: ['A', 'B', 'A'],
      lens_raw: [label, label, 'Canon EF Studio 70'],
    });
    await selectFile(page, file);
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).click();
    const panel = await openLenses(page);
    const all = panel.getByRole('status').filter({ hasText: /^3 groups · 3 items$/ });
    await all.waitFor();
    await page.reload();
    await all.waitFor();
    await button(panel, /^All groups \(3\)$/).click();
    await button(panel, /^Rename Canon EF Studio 7 · Canon EOS R5$/).click();
    await panel.getByLabel(/^Display name$/).fill(renamed);
    await panel.getByText(/2 items would change/).waitFor();
    await button(panel, /^Save global rename$/).click();
    await button(panel, /^View 2 changed lens groups$/).click();
    await panel.getByRole('status').filter({ hasText: /^2 groups · 2 items$/ }).waitFor();
    const changed = panel.getByRole('row').filter({ hasText: renamed });
    assert.equal(await changed.count(), 2);
    for (const row of await changed.all()) assert.match(await row.innerText(), /Last edit/);

    await button(panel, /^Show all$/).click();
    await all.waitFor();
  });

  test('lens specifications apply across cameras and survive a failed save, history and reload', async t => {
    const page = await openApp(t);
    const file = snapshot('Shared optics.lrstat', 3, {
      camera_raw: ['Canon EOS R5', 'Canon EOS R6', 'Canon EOS R6'],
      camera_sn: ['A', 'B', 'B'],
      lens_raw: ['Canon EF Studio 7', 'Canon EF Studio 7', 'Canon EF Studio 8'],
      focal_length: [28, 30, 35],
    });
    await selectFile(page, file);
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    const panel = await openLenses(page);
    const before = await readWorkspace(page);
    const pending = n => button(panel, 'Needs review (' + n + ')').waitFor();
    await pending(3);
    await panel.getByLabel('Filter lenses').selectOption('specs');
    const edit = button(panel, /^Specifications for .*Studio 7 · Canon EOS R5$/);
    const form = panel.getByRole('form', { name: 'Lens specifications' });
    await edit.click();
    await form.getByText(/2 items on 2 camera models/).waitFor();
    await button(form, /^Cancel$/).click();
    assert.ok(await edit.evaluate(el => el === document.activeElement));
    await edit.click();
    await page.setViewportSize({ width: 390, height: 844 });
    const save = button(form, /^Save specifications$/);
    await form.getByLabel('Focal length mode').selectOption('range');
    await form.getByLabel('Wide focal length (mm)').fill('70');
    await form.getByLabel('Telephoto focal length (mm)').fill('35');
    await save.click();
    await form.getByRole('alert').filter({ hasText: /wide to telephoto/ }).waitFor();
    await form.getByLabel('Wide focal length (mm)').fill('20');
    await form.getByLabel('Rated maximum aperture mode').selectOption('range');
    await form.getByLabel('Wide maximum aperture (f-number)').fill('3.2');
    const tele = form.getByLabel('Telephoto maximum aperture (f-number)');
    await tele.fill('4.5');
    assert.ok(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await failNextWorkspaceWrite(page);
    await save.click();
    await form.getByRole('alert').filter({ hasText: /storage/i }).waitFor();
    assert.equal(await tele.inputValue(), '4.5');
    assert.deepEqual(await readWorkspace(page), before);
    await save.click();
    await pending(1);
    await button(panel, /^Specifications for .*Studio 8/).waitFor();
    const saved = await readWorkspace(page);
    assert.deepEqual(saved.lensProfiles, before.lensProfiles);
    const { updatedAt } = saved.lensSpecs[0];
    assert.equal(updatedAt, new Date(updatedAt).toISOString());
    assert.deepEqual(saved.lensSpecs, [
      { maker: 'Canon', model: 'Canon EF Studio 7', focal: [20, 35], maxAp: [3.2, 4.5], updatedAt },
    ]);
    await button(panel, /^Undo$/).click();
    await pending(3);
    assert.deepEqual(await readWorkspace(page), before);
    await button(panel, /^Redo$/).click();
    await pending(1);
    assert.deepEqual(await readWorkspace(page), saved);
    await page.reload();
    await pending(1);
    await page.setViewportSize({ width: 1320, height: 900 });
    await button(page, /^More actions$/).click();
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Export Workspace' }).click();
    const buffer = await readFile(await (await download).path());
    assert.deepEqual(JSON.parse(buffer).lensSpecs, saved.lensSpecs);
    await button(panel, /^All groups \(3\)$/).click();
    await panel.getByLabel('Filter lenses').selectOption('custom');
    await panel.getByText(/^2 groups · 2 items$/).waitFor();
    await button(panel, /^Specifications for .*Studio 7 · Canon EOS R6$/).click();
    assert.equal(await tele.inputValue(), '4.5');
    await button(form, /^Clear overrides$/).click();
    await pending(3);
    assert.deepEqual((await readWorkspace(page)).lensSpecs, []);
    await page.locator('input[accept*=".json"]').setInputFiles({
      name: 'settings.lrstat-workspace', mimeType: 'application/json', buffer,
    });
    await confirmWorkspaceReplacement(page);
    await pending(1);
    await page.getByRole('link', { name: /^Gear & Optics$/ }).click();
    await button(page, /^Open Prime vs\. Zoom in Chart Explorer$/).click();
    const csvDownload = page.waitForEvent('download');
    await button(page, /^Download underlying data as CSV$/).click();
    const csv = await readFile(await (await csvDownload).path(), 'utf8');
    const [header, ...lines] = csv.trim().split(/\r?\n/);
    const count = header.split(',').indexOf('row_count');
    const zoom = lines.filter(line => line.includes('"Zoom"'));
    assert.equal(zoom.length, 1);
    assert.equal(Number(zoom[0].split(',')[count]), 2);
    const snapshotDownload = await downloadSnapshot(page);
    assert.deepEqual(await readFile(await snapshotDownload.path()), file.buffer);

    // A different snapshot and body can vary the capitalization. The saved
    // definition still belongs to this model, independent of the first file.
    const another = snapshot('Other catalog.lrstat', 1, {
      camera_raw: ['Canon EOS R3'], camera_sn: ['C'], lens_raw: ['Canon EF STUDIO 7'],
    });
    await selectFile(page, another);
    await page.locator('.brand-catalog-name').filter({ hasText: another.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    await openLenses(page);
    await pending(0);
    await button(panel, /^Specifications for .*STUDIO 7 · Canon EOS R3$/).click();
    assert.equal(await tele.inputValue(), '4.5');
    await form.getByText(/1 item on 1 camera model/).waitFor();
  });

  test('lens specifications disclose automatic values that would conflict with a prime', async t => {
    const page = await openApp(t);
    const file = snapshot('Automatic optics.lrstat', 1, {
      camera_raw: ['Canon EOS R5'], lens_raw: ['Canon EF Studio 20-35mm f/3.2-4.5'],
    });
    await selectFile(page, file);
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    const panel = await openLenses(page);
    await button(panel, /^Specifications for .*Studio/).click();
    const form = panel.getByRole('form', { name: 'Lens specifications' });
    await form.getByText(/20–35 mm · Inferred/).waitFor();
    await form.getByLabel('Lens type').selectOption('Prime');
    await form.getByText(/Incompatible focal length will be cleared/).waitFor();
    await form.getByText(/Variable maximum aperture will be cleared/).waitFor();
    await button(form, /^Save specifications$/).click();
    await button(panel, /^Needs review \(1\)$/).waitFor();
    await panel.getByText(/^Missing focal length and maximum aperture$/).waitFor();
  });

  test('lens specifications require an identity and partial edits keep remaining gaps pending', async t => {
    const page = await openApp(t);
    const file = snapshot('Unresolved optics.lrstat', 1, { camera_raw: ['Canon EOS R5'], lens_raw: ['50mm'] });
    await selectFile(page, file);
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    const panel = await openLenses(page);
    await panel.getByText(/Identify the model and maker first/).waitFor();
    assert.equal(await button(panel, /^Specifications for /).count(), 0);
    await button(panel, /^Review 50mm · Canon EOS R5$/).click();
    await panel.getByLabel(/^Lens model$/).fill('Studio Series 7');
    await panel.getByLabel(/^Lens brand$/).fill('Acme');
    await button(panel, /^Save decision$/).click();
    const edit = button(panel, /^Specifications for Studio Series 7/);
    const form = panel.getByRole('form', { name: 'Lens specifications' });
    await panel.getByText(/^Missing focal length and maximum aperture$/).waitFor();
    await edit.click();
    await form.getByLabel('Focal length mode').selectOption('single');
    await form.getByLabel('Focal length (mm)').fill('50');
    await button(form, /^Save specifications$/).click();
    await panel.getByText(/^Missing maximum aperture$/).waitFor();
    const previous = (await readWorkspace(page)).lensSpecs[0].updatedAt;
    await edit.click();
    await form.getByLabel('Rated maximum aperture mode').selectOption('single');
    await form.getByLabel('Rated maximum aperture (f-number)').fill('1.8');
    await button(form, /^Save specifications$/).click();
    await button(panel, /^Needs review \(0\)$/).waitFor();
    const { lensSpecs } = await readWorkspace(page);
    const { updatedAt } = lensSpecs[0];
    assert.ok(updatedAt > previous);
    assert.deepEqual(lensSpecs, [
      { maker: 'Acme', model: 'Studio Series 7', focal: [50, 50], maxAp: [1.8, 1.8], updatedAt },
    ]);
  });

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
    assert.equal(profile.scanAt, '2026-12-30T20:00:00.000Z');
    assert.ok(profile.itemCount > 0);
    assert.equal(profile.decisions.length, 1);
    const [choice] = profile.decisions;
    assert.ok(choice.id && choice.enabled);
    assert.equal(choice.updatedAt, new Date(choice.updatedAt).toISOString());
    assert.equal(choice.lensRaw, reported);
    assert.equal(choice.cameraRaw, camera);
    assert.equal(choice.model, model);

    // Opening the last decision from global rules must reveal an editor.
    // Saving it unchanged would consume the only Undo with a no-op.
    await button(panel, /^Lens rules$/).click();
    await button(panel, /^Edit$/).click();
    assert.equal(await input.inputValue(), model);
    await panel.getByText(`${sampleReportItemCount} items of ${sampleReportItemCount}`, { exact: true }).waitFor();
    assert.ok(await save.isDisabled());
    await panel.getByLabel(/^Lens brand$/).fill('Unknown');
    assert.ok(await save.isDisabled());
    await button(panel, /^Leave unresolved$/).click();
    await waitForEnabled(save);
    await button(panel, /^Cancel$/).click();
    await button(page.getByRole('dialog', { name: 'Discard lens draft?' }), 'Discard draft').click();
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
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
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
    assert.equal(await editor.getByLabel(/^Lens model$/).inputValue(), 'Canon EF 70-200mm f/4L IS USM');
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
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    const panel = await openLenses(page);
    const row = panel.getByRole('row').filter({ hasText: '35mm F1.4' });
    await button(row, /^1 same-body match$/).waitFor();
    assert.equal(await button(row, /^Apply match/).count(), 0);
    await button(row, /^1 same-body match$/).click();
    await button(panel, /Sigma 35\/1.4 EX HSM.*S1/).waitFor();
    assert.deepEqual((await readWorkspace(page)).lensProfiles, []);
  });

  test('a same-body shortcut previews an exact count before applying the match', async t => {
    const page = await openApp(t);
    const file = snapshot('Same body.lrstat', 4, {
      camera_raw: Array(4).fill('ILCE-7'),
      lens_raw: ['35mm F1.4', '35mm F1.4', '35mm F1.4', 'Sigma 35/1.4 EX HSM'],
      camera_sn: Array(4).fill('S1'),
    });
    await selectFile(page, file);
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    const panel = await openLenses(page);
    const row = panel.getByRole('row').filter({ hasText: '35mm F1.4' });
    const shortcut = button(row, /^Apply match \(3 items\)$/);
    const before = await readWorkspace(page);
    await shortcut.click();
    const editor = panel.getByRole('form', { name: 'Snapshot decision' });
    assert.equal(await editor.getByLabel(/^Lens model$/).inputValue(), 'Sigma 35/1.4 EX HSM');
    await editor.getByText('3 items of 3', { exact: true }).waitFor();
    assert.deepEqual(await readWorkspace(page), before);
    await button(editor, 'Cancel').click();
    assert.deepEqual(await readWorkspace(page), before);
    await shortcut.click();
    await button(editor, 'Save decision').click();
    await button(panel, /^Decisions \(1\)$/).waitFor();
    assert.deepEqual((await readWorkspace(page)).lensProfiles[0].decisions.map(decision =>
      [decision.lensRaw, decision.cameraRaw, decision.body, decision.model]),
      [['35mm F1.4', 'ILCE-7', 'S1', 'Sigma 35/1.4 EX HSM']]);
  });

  test('focal-only matches flag slower lenses using the widest valid shot across bodies', async t => {
    const page = await openApp(t);
    const file = snapshot('Apertures.lrstat', 4, {
      camera_raw: Array(4).fill('ILCE-7'), lens_raw: Array(4).fill('50mm'),
      camera_sn: ['S1', 'S2', 'S2', 'S2'], aperture: [4, 1.4, 0, null],
    });
    await selectFile(page, file);
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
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
    await page.locator('.brand-catalog-name').filter({ hasText: file.name }).waitFor();
    await page.getByRole('link', { name: /^Cleanup Rules$/ }).click();
    const panel = await openLenses(page);
    const row = panel.getByRole('row').filter({ hasText: 'Mandler' });
    const before = await readWorkspace(page);
    await button(row, /^Skip for now$/).click();
    assert.equal(await row.count(), 0);
    assert.deepEqual(await readWorkspace(page), before);
    await button(panel, /^Needs review \(1\)$/).waitFor();
    await panel.getByText('1 left now · 1 skipped', { exact: true }).waitFor();
    await button(panel, /^Review skipped$/).click();
    await row.waitFor();
    await button(panel, /^Restore skipped$/).click();
    await button(row, /^Already correct$/).click();
    await button(panel, /^Needs review \(1\)$/).waitFor();
    const [choice] = (await readWorkspace(page)).lensProfiles[0].decisions;
    assert.equal(choice.model, 'Mandler 35mm f/2');
    assert.equal(choice.brand, undefined);
    assert.equal(choice.body, 'A');
    assert.equal(await row.count(), 0);
    await button(panel, /^Review 50mm/).and(page.locator(':focus')).waitFor();
    await button(panel, /^Undo$/).click();
    await row.waitFor();
    assert.deepEqual(await readWorkspace(page), before);
  });

  test('Already correct survives reload, workspace restore and reuse in a newer snapshot', async t => {
    const page = await openApp(t);
    const lens = 'Mandler 35mm f/2';
    const camera = 'NIKON Z6_3';
    const name = 'Manual lens.lrstat';
    const original = snapshot(name, 2, {
      camera_raw: [camera, camera], camera_sn: ['A', 'A'], lens_raw: [lens, '50mm'],
    });
    const newer = snapshot(name, 3, {
      camera_raw: [camera, camera, camera], camera_sn: ['A', 'A', 'B'], lens_raw: [lens, lens, lens],
    });
    async function openSnapshot(tab, file, count) {
      await selectFile(tab, file);
      await checkCatalogItems(tab, name, count);
      await tab.getByRole('link', { name: /^Cleanup Rules$/ }).click();
      return openLenses(tab);
    }
    const lensRow = panel => panel.getByRole('row').filter({ hasText: lens });
    async function checkDecision(panel, items) {
      await button(panel, /^Decisions \(1\)$/).click();
      const row = lensRow(panel);
      await row.getByRole('cell', { name: items, exact: true }).waitFor();
      assert.match(await row.innerText(), /A · All dates/);
      assert.doesNotMatch(await row.innerText(), /Left unresolved/);
    }

    const panel = await openSnapshot(page, original, 2);
    await button(lensRow(panel), /^Already correct$/).click();
    await button(panel, /^Needs review \(1\)$/).waitFor();
    assert.equal(await lensRow(panel).count(), 0);
    await checkDecision(panel, '1');
    const [source] = (await readWorkspace(page)).lensProfiles;
    await page.reload();
    await checkDecision(panel, '1');
    await button(panel, /^All groups \(2\)$/).click();
    await lensRow(panel).getByText('Lens decision', { exact: true }).waitFor();

    await page.setViewportSize({ width: 1320, height: 900 });
    await button(page, /^More actions$/).click();
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Export Workspace' }).click();
    const buffer = await readFile(await (await download).path());
    assert.deepEqual(JSON.parse(buffer).lensProfiles, [source]);

    const restored = await openApp(t);
    const restoredPanel = await openSnapshot(restored, original, 2);
    await button(restoredPanel, /^Decisions \(0\)$/).waitFor();
    await restored.locator('input[accept*=".json"]').setInputFiles({
      name: 'settings.lrstat-workspace', mimeType: 'application/json', buffer,
    });
    await confirmWorkspaceReplacement(restored);
    await checkDecision(restoredPanel, '1');
    assert.deepEqual((await readWorkspace(restored)).lensProfiles, [source]);

    await openSnapshot(restored, newer, 3);
    await button(restoredPanel, /^Decisions \(0\)$/).waitFor();
    await button(restoredPanel, /^Reuse decisions$/).click();
    const candidate = restoredPanel.getByRole('table', { name: 'Decisions to reuse' }).getByRole('row')
      .filter({ hasText: lens });
    await candidate.getByText('Compatible', { exact: true }).waitFor();
    await candidate.getByRole('cell', { name: '2', exact: true }).waitFor();
    await candidate.getByRole('checkbox').check();
    await button(restoredPanel, /^Copy selected \(1\)$/).click();
    await checkDecision(restoredPanel, '2');
    const [savedSource, destination] = (await readWorkspace(restored)).lensProfiles;
    assert.deepEqual(savedSource, source);
    assert.notEqual(destination.snapshotId, source.snapshotId);
    assert.notEqual(destination.decisions[0].id, source.decisions[0].id);
    assert.deepEqual(destination.decisions, [{ ...source.decisions[0], id: destination.decisions[0].id }]);

    await restored.reload();
    await checkDecision(restoredPanel, '2');
    await button(restoredPanel, /^All groups \(2\)$/).click();
    await lensRow(restoredPanel).getByText('Lens decision', { exact: true }).waitFor();
    await button(restoredPanel, /^Needs review \(1\)$/).click();
    await lensRow(restoredPanel).getByRole('cell', { name: '1', exact: true }).waitFor();
    assert.equal(await button(lensRow(restoredPanel), /^Already correct$/).count(), 0);
  });

  test('a global lens rename highlights the affected row and can be undone from Lens rules', async t => {
    const { page, panel } = await openSampleLenses(t);
    const before = await readWorkspace(page);
    const model = 'Studio 85mm';
    await button(panel, rename).click();
    await panel.getByLabel(/^Display name$/).fill(model);
    await panel.getByText(new RegExp(`^${sampleReportItemCount} items would change`)).waitFor();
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
