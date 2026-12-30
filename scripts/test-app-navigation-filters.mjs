import { chartViewLabels, chartViews, chooseChartView, clickChartAction, selectedChartView, waitForChartPng } from './browser/chart-toolbar.mjs';
import { holdWorkspaceLock } from './workspace-lock.mjs';
import { selectPreset } from './explorer-preset.mjs';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';
import { registerNavigationFixture, active, button, chooseTools, countedCheckbox, hash, link, readExplorerYearSeries, total, trackExplorerQueries } from './browser/navigation-fixture.mjs';

const { app, start } = registerNavigationFixture(import.meta.url);

test('ten filter controls fit at desktop and tablet widths and stay usable on phones', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await total(page, '3,415');
  await page.evaluate(() => document.fonts.ready);
  const controls = page.locator('.filter-controls');
  const icons = controls.locator('.sfd-trigger .sfd-field-label > svg[aria-hidden="true"][focusable="false"]');
  assert.equal(await icons.count(), 10);
  await icons.first().click();
  await page.getByRole('dialog', { name: 'Dates filter' }).waitFor();
  await page.keyboard.press('Escape');
  await button(controls, 'Dates: All dates').and(page.locator(':focus')).waitFor();
  const cases = [
    [1920, [10]], [1536, [10]], [1440, [10]], [1320, [5, 5]], [1280, [5, 5]],
    [1024, [5, 5]], [768, [5, 5]], [761, [5, 5]],
    [760, [2]], [640, [2]], [390, [2]], [320, [2]],
  ];
  async function checkLayout(width, expected) {
    await page.setViewportSize({ width, height: 850 });
    await button(page, width <= 760 ? 'Show filters' : 'Hide filters').waitFor();
    const { insets, ...result } = await controls.evaluate(el => {
      const rows = new Map();
      for (const field of el.querySelectorAll('.sfd-field')) {
        if (!field.getClientRects().length) continue;
        const bottom = Math.round(field.getBoundingClientRect().bottom);
        rows.set(bottom, (rows.get(bottom) ?? 0) + 1);
      }
      const clipped = [...el.querySelectorAll('.sfd-trigger-label, .sfd-field-label')]
        .filter(label => label.getClientRects().length && label.scrollWidth > label.clientWidth + 1)
        .map(label => label.textContent);
      const panel = el.closest('.filter-bar');
      const summary = panel.querySelector('.filter-summary');
      const panelBounds = panel.getBoundingClientRect();
      const gridBounds = el.getBoundingClientRect();
      const summaryBounds = summary.getBoundingClientRect();
      const gridSides = [gridBounds.left - panelBounds.left, panelBounds.right - gridBounds.right];
      const summarySides = [summaryBounds.left - panelBounds.left, panelBounds.right - summaryBounds.right];
      const panelInsets = [gridBounds.top - panelBounds.top, ...gridSides, panelBounds.bottom - summaryBounds.bottom];
      // The summary can use the side gutters while the picker grid keeps its padding.
      const summaryAligned = Math.abs(summarySides[0] - summarySides[1]) <= 1 &&
        summarySides.every((inset, index) => inset >= 0 && inset <= gridSides[index] + 1);
      return {
        rows: [...rows.values()], clipped, insets: { panelInsets, summarySides },
        overflow: [el, panel, summary].some(node => node.scrollWidth > node.clientWidth + 1),
        balancedPadding: Math.max(...panelInsets) - Math.min(...panelInsets) <= 1,
        summaryAligned,
        pickersAboveSummary: gridBounds.bottom <= summaryBounds.top + 1,
      };
    });
    assert.deepEqual(result, {
      rows: expected, clipped: [], overflow: false, balancedPadding: true,
      summaryAligned: true, pickersAboveSummary: true,
    }, JSON.stringify({ width, ...insets }));
  }
  for (const [width, expected] of cases) await checkLayout(width, expected);
  // Reserve a 15 px classic scrollbar gutter on overlay-scrollbar hosts too.
  const classicGutter = await page.addStyleTag({ content: 'body { max-inline-size: 305px; }' });
  await checkLayout(320, [2]);
  await classicGutter.evaluate(el => el.remove());

  await button(page, 'Show filters').tap();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 850 });
    const clipped = await controls.locator('.sfd-field-label, .sfd-trigger-label').evaluateAll(
      labels => labels.filter(label => label.scrollWidth > label.clientWidth + 1).map(label => label.textContent)
    );
    assert.deepEqual(clipped, [], String(width));
  }
  const specs = controls.getByRole('button', { name: 'Lens Specs: All specs' });
  await specs.locator('.sfd-field-label').tap();
  await page.getByText('Primary Focal Class (35mm equiv.)', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await specs.waitFor();
});

test('global filter search combines picks across filters in one history entry', async t => {
  const initial = '#/overview?sample=1&country=Japan';
  const page = await start(t, initial);
  await total(page, '418');
  const trigger = button(page, 'Search filters');
  const dialog = page.getByRole('dialog', { name: 'Search filters', exact: true });
  const search = dialog.getByRole('searchbox', { name: 'Search all filters', exact: true });
  const cameraName = 'Sony α7R III';
  const sony = button(dialog, cameraName);
  const picked = button(dialog, 'Picked');

  await trigger.click();
  await search.and(page.locator(':focus')).waitFor();
  for (const name of ['Dates', 'Camera Specs', 'Camera Models', 'Lens Specs', 'Lenses',
    'Exposure', 'Locations', 'Ratings & Tags', 'Edits', 'Media']) {
    await button(dialog, name).waitFor();
  }
  await search.fill('ILCE-7RM3');
  await sony.waitFor();
  await dialog.getByText('Loading filter options…').waitFor({ state: 'hidden' });
  await search.press('Enter');
  assert.equal(await sony.getAttribute('aria-pressed'), 'true');
  await search.fill('Picked');
  await picked.click();
  assert.equal(await picked.getAttribute('aria-pressed'), 'true');
  assert.equal(hash(page), initial);

  await button(dialog, 'Apply').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('pick') === 'picked');
  const applied = hash(page);
  const params = new URLSearchParams(applied.split('?')[1]);
  assert.equal(params.get('cam'), cameraName);
  assert.equal(params.has('cbrand'), false);
  assert.equal(params.get('country'), 'Japan');
  await page.goBack();
  assert.equal(hash(page), initial);
  await page.goForward();
  assert.equal(hash(page), applied);

  await trigger.click();
  await search.fill('ILCE-7RM3');
  assert.equal(await sony.getAttribute('aria-pressed'), 'true');
  await sony.click();
  assert.equal(await sony.getAttribute('aria-pressed'), 'false');
  await button(dialog, 'Cancel').click();
  await dialog.waitFor({ state: 'hidden' });
  await trigger.and(page.locator(':focus')).waitFor();
  assert.equal(hash(page), applied);
});

test('global filter search distinguishes shared names and previews the combined draft', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  await button(page, 'Search filters').click();
  const dialog = page.getByRole('dialog', { name: 'Search filters' });
  const search = dialog.getByRole('searchbox');
  await search.fill('Sony');
  const cameras = dialog.getByRole('group', { name: 'Camera Models · Brands' });
  const lenses = dialog.getByRole('group', { name: 'Lenses · Brands' });
  await button(lenses, 'Sony').waitFor();
  await search.press('ArrowDown');
  await button(cameras, 'Sony').and(page.locator(':focus')).waitFor();
  assert.equal(await button(cameras, 'Sony').getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('Enter');
  assert.equal(await button(lenses, 'Sony').getAttribute('aria-pressed'), 'false');
  await dialog.getByText('603 matching', { exact: true }).waitFor();
  await button(dialog, 'Exclude Sony α7R III').click();
  await dialog.getByText('0 matching', { exact: true }).waitFor();
  await button(dialog, 'Undo exclusion of Sony α7R III').click();
  await dialog.getByText('603 matching', { exact: true }).waitFor();
  await button(dialog, 'Clear search').click();
  await button(dialog, 'Dates').click();
  await search.fill('20230230');
  await dialog.getByText(/No matching filters/).waitFor();
  await search.fill('20230101..20230131');
  await search.press('Enter');
  await search.press('Control+Enter');
  await dialog.waitFor({ state: 'hidden' });
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.get('d'), '2023-01-01..2023-01-31');
  assert.equal(params.get('cbrand'), 'Sony');
  assert.equal(params.has('cam.exclude'), false);
});

test('global filter search flags zero matches and applies only the current positive draft by shortcut', async t => {
  const page = await start(t, canonSample);
  await total(page, '683');
  const lens = 'FE 24-70mm F2.8 GM';
  await page.evaluate(async lens => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const query = db.queryFilterCount.bind(db);
    const held = new Set(['zero', 'positive']);
    window.releaseSearchCount = {};
    db.queryFilterCount = async filters => {
      const count = await query(filters);
      const draft = filters.cameras.length ? 'zero' : 'positive';
      if (filters.lenses.includes(lens) && held.delete(draft)) {
        await new Promise(resolve => { window.releaseSearchCount[draft] = resolve; });
      }
      return count;
    };
  }, lens);
  const waitForCount = draft => page.waitForFunction(draft => Boolean(window.releaseSearchCount[draft]), draft);
  const releaseCount = draft => page.evaluate(draft => {
    window.releaseSearchCount[draft]();
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, draft);

  await button(page, 'Search filters').click();
  const dialog = page.getByRole('dialog', { name: 'Search filters' });
  const search = dialog.getByRole('searchbox');
  const alert = dialog.getByRole('alert').getByText('0 matching', { exact: true });
  const apply = button(dialog, 'Apply');
  const hints = dialog.getByRole('group', { name: 'Keyboard shortcuts' });
  const applyHint = hints.getByText(/^(⌘|Ctrl) Enter$/);
  const clearCamera = button(dialog, 'Clear Camera Models filter · Canon EOS 5D Mark IV');
  await search.fill(lens);
  await button(dialog, lens).waitFor();
  await search.press('Enter');
  assert.equal(await button(dialog, lens).getAttribute('aria-pressed'), 'true');
  await waitForCount('zero');
  await search.press('Meta+Enter');
  assert.ok(await dialog.isVisible());
  assert.equal(hash(page), canonSample);

  await releaseCount('zero');
  await alert.waitFor();
  assert.equal(await apply.getAttribute('aria-keyshortcuts'), null);
  assert.equal(await applyHint.count(), 0);
  await search.press('Control+Enter');
  await button(dialog, 'Cancel').press('Meta+Enter');
  assert.ok(await dialog.isVisible());
  assert.equal(hash(page), canonSample);

  await clearCamera.click();
  await waitForCount('positive');
  await search.press('Meta+Enter');
  await search.fill('Canon EOS 5D Mark IV');
  await button(dialog, 'Canon EOS 5D Mark IV').click();
  await alert.waitFor();
  await releaseCount('positive');
  assert.ok(await alert.isVisible());
  assert.equal(hash(page), canonSample);

  await clearCamera.click();
  await dialog.getByText('176 matching', { exact: true }).waitFor();
  assert.equal(await alert.count(), 0);
  assert.equal(await apply.getAttribute('aria-keyshortcuts'), 'Control+Enter Meta+Enter');
  await applyHint.waitFor();
  await search.press('Meta+Enter');
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('lens') === lens);
  assert.equal(new URLSearchParams(hash(page).split('?')[1]).has('cam'), false);
  await total(page, '176');
});

test('global filter search checks only displayed results across groups before applying', async t => {
  const initial = '#/overview?sample=1';
  const page = await start(t, initial);
  await total(page, '3,415');
  await button(page, 'Search filters').click();
  const dialog = page.getByRole('dialog', { name: 'Search filters' });
  const search = dialog.getByRole('searchbox');
  const date = button(dialog.getByRole('group', { name: 'Dates · Date Range' }), '2026');
  const hints = dialog.getByRole('group', { name: 'Keyboard shortcuts' });
  const shoots = dialog.getByRole('group', { name: 'Media · Shoots / Folders' });
  const rows = shoots.locator('[data-choice]');
  const checked = shoots.locator('[data-choice][aria-pressed="true"]');
  const more = shoots.getByRole('button', { name: /^Show more/ });
  await search.fill('2026');
  await more.waitFor();
  await dialog.getByText('Loading filter options…').waitFor({ state: 'hidden' });
  const shown = await rows.allTextContents();
  assert.equal(shown.length, 6);
  assert.match(await shoots.getByRole('heading').innerText(), /6 of 202 shown/);
  assert.match(await hints.innerText(), /Enter Check 7 of 203/);

  await search.press('ArrowDown');
  await date.and(page.locator(':focus')).waitFor();
  assert.match(await hints.innerText(), /Enter or Space Toggle result/);
  assert.doesNotMatch(await hints.innerText(), /Check 7 of 203/);
  await page.keyboard.press('Space');
  assert.equal(await date.getAttribute('aria-pressed'), 'true');
  assert.equal(await checked.count(), 0);
  await page.keyboard.press('Enter');
  assert.equal(await date.getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('ArrowUp');
  await search.and(page.locator(':focus')).waitFor();

  for (let press = 0; press < 2; press++) {
    await page.keyboard.press('Enter');
    assert.equal(await date.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await checked.allTextContents(), shown);
    await search.and(page.locator(':focus')).waitFor();
    assert.deepEqual(await search.evaluate(input => [input.value, input.selectionStart, input.selectionEnd]), ['2026', 0, 4]);
    assert.equal(hash(page), initial);
  }

  await more.click();
  assert.ok(await rows.count() > shown.length);
  assert.match(await shoots.getByRole('heading').innerText(), /26 of 202 shown/);
  assert.deepEqual(await checked.allTextContents(), shown);
  await button(dialog, 'Cancel').press('Meta+Enter');
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('y') === '2026');
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.deepEqual(params.getAll('shoot').sort(), shown.sort());
});

test('global filter search offers a choice when only one collection can be selected', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  await button(page, 'Search filters').click();
  const dialog = page.getByRole('dialog', { name: 'Search filters' });
  const search = dialog.getByRole('searchbox');
  const hints = dialog.getByRole('group', { name: 'Keyboard shortcuts' });
  await button(dialog, 'Ratings & Tags').click();
  await search.fill('Collections');
  const travel = button(dialog, 'Travel Highlights');
  await travel.click();
  assert.equal(await travel.getAttribute('aria-pressed'), 'true');
  await search.focus();
  assert.match(await hints.innerText(), /Enter Go to choices/);
  await search.press('Enter');
  await dialog.locator('[data-choice]').first().and(page.locator(':focus')).waitFor();
  assert.equal(await travel.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  assert.equal(await travel.getAttribute('aria-pressed'), 'false');
  assert.equal(await dialog.locator('[data-choice][aria-pressed=true]').count(), 1);
});

test('global filter search keeps choices across media changes and prioritizes exact field names', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  await button(page, 'Search filters').click();
  const dialog = page.getByRole('dialog', { name: 'Search filters' });
  const search = dialog.getByRole('searchbox');
  const choose = async (text, label = text) => {
    await search.fill(text);
    await button(dialog, label).click();
  };
  await choose('keyword golden hour', 'golden hour');
  await choose('Travel Highlights');
  await dialog.getByText('12 matching', { exact: true }).waitFor();
  await choose('Include virtual copies');
  await dialog.getByText('Loading filter options…').waitFor({ state: 'hidden' });
  await search.fill('golden hour');
  assert.equal(await button(dialog, 'golden hour').getAttribute('aria-pressed'), 'true');
  await choose('2026.12 Munich');
  await choose('camera type', 'Mirrorless');
  await search.fill('lens type');
  const first = dialog.locator('.filter-search-list').getByRole('group').first();
  assert.equal(await first.getAttribute('aria-label'), 'Lens Specs · Lens Type');
  await button(dialog, 'Prime').click();
  await choose('FE 35mm F1.4 ZA');
  await choose('Not edited');
  await choose('Global Exposure');
  await button(dialog, 'Apply').click();
  await dialog.waitFor({ state: 'hidden' });
  const params = new URLSearchParams(hash(page).split('?')[1]);
  for (const [key, value] of Object.entries({
    kw: 'golden hour', col: 'Travel Highlights', media: 'p,vc', shoot: '2026.12 Munich',
    ctype: 'Mirrorless', ltype: 'Prime', lens: 'FE 35mm F1.4 ZA', feat: 'global_exposure',
  })) assert.equal(params.get(key), value, key);
  assert.equal(params.has('edit'), false, 'a specific edit replaces the status filter');
});

test('global filter search shows all ten groups when they fit and scrolls only the list on short screens', async t => {
  const page = await start(t, '#/overview?sample=1&country=Japan&pick=picked&ctype=Mirrorless&media=p,vc&y=2025');
  await button(page, 'Search filters').click();
  const dialog = page.getByRole('dialog', { name: 'Search filters' });
  await button(dialog, 'Media').waitFor();
  await dialog.getByText('Loading filter options…').waitFor({ state: 'hidden' });
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height, fits] of [[1360, 768, true], [1024, 640, true], [430, 932, true],
    [390, 844, true], [320, 568, false], [320, 320, false]]) {
    await page.setViewportSize({ width, height });
    const result = await dialog.evaluate(async el => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const list = el.querySelector('.filter-search-list');
      const groups = el.querySelectorAll('.filter-search-browse button');
      const bounds = list.getBoundingClientRect();
      const footer = el.querySelector('.filter-search-footer').getBoundingClientRect();
      const hints = el.querySelector('.filter-search-shortcuts');
      const actions = el.querySelector('.filter-search-footer-actions').getBoundingClientRect();
      const hintBounds = hints.getBoundingClientRect();
      const rows = new Map();
      for (const group of hints.children) {
        const { left, top, right } = group.getBoundingClientRect();
        rows.set(top, { left: rows.get(top)?.left ?? left, right });
      }
      const visible = [...groups].filter(group => {
        const rect = group.getBoundingClientRect();
        return rect.top >= bounds.top && rect.bottom <= bounds.bottom;
      });
      list.scrollTop = list.scrollHeight;
      const last = groups[groups.length - 1].getBoundingClientRect();
      list.scrollTop = 0;
      return {
        allVisible: visible.length === 10, scrolls: list.scrollHeight > list.clientHeight,
        reachable: last.bottom <= bounds.bottom + 1 && last.top >= bounds.top,
        footerVisible: footer.top >= bounds.bottom && footer.bottom <= innerHeight,
        hintsAboveActions: hintBounds.bottom <= actions.top,
        hintsCentered: innerHeight <= 440 ? !hintBounds.height : hintBounds.height > 0 && [...rows.values()].every(
          row => Math.abs(row.left + row.right - footer.left - footer.right) < 2),
        contained: el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth,
      };
    });
    assert.deepEqual(result, {
      allVisible: fits, scrolls: !fits, reachable: true, footerVisible: true, contained: true,
      hintsAboveActions: true, hintsCentered: true,
    }, width + ' × ' + height);
  }
});

test('global filter search clears text, leaves the group and discards the draft on successive Escapes', async t => {
  const initial = '#/overview?sample=1';
  const page = await start(t, initial);
  await total(page, '3,415');
  const trigger = button(page, 'Search filters');
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Search filters' });
  const all = dialog.getByRole('searchbox', { name: 'Search all filters' });
  const locations = dialog.getByRole('searchbox', { name: 'Search Locations' });
  const hints = dialog.getByRole('group', { name: 'Keyboard shortcuts' });
  const tokyo = button(dialog, 'Tokyo');
  await button(dialog, 'Locations').click();
  await locations.fill('Tokyo');
  await tokyo.click();
  assert.match(await hints.innerText(), /Esc Clear search/);
  await tokyo.press('Escape');
  await locations.and(page.locator(':focus')).waitFor();
  assert.equal(await locations.inputValue(), '');
  assert.match(await hints.innerText(), /Esc Back to groups/);
  await dialog.getByRole('group', { name: 'Current choices' }).getByText('Tokyo').waitFor();
  await locations.fill('Tokyo');
  assert.equal(await tokyo.getAttribute('aria-pressed'), 'true');

  await locations.fill(' ');
  await button(dialog, 'Apply').press('Escape');
  await locations.and(page.locator(':focus')).waitFor();
  assert.equal(await locations.inputValue(), '');
  await button(dialog, 'Apply').press('Escape');
  await all.and(page.locator(':focus')).waitFor();
  assert.equal(await all.inputValue(), '');
  assert.equal(await dialog.locator('.filter-search-browse button').count(), 10);
  assert.match(await hints.innerText(), /Esc Close/);
  await dialog.getByRole('group', { name: 'Current choices' }).getByText('Tokyo').waitFor();
  await button(dialog, 'Cancel').press('Escape');
  await page.locator('dialog.filter-search').waitFor({ state: 'detached' });
  await trigger.and(page.locator(':focus')).waitFor();
  assert.equal(hash(page), initial);

  await trigger.click();
  await button(dialog, 'Locations').click();
  await locations.fill('Tokyo');
  assert.equal(await tokyo.getAttribute('aria-pressed'), 'false');
});

test('global filter search shortcuts leave text entry and browser Find available', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const trigger = button(page, 'Search filters');
  const dialog = page.getByRole('dialog', { name: 'Search filters', exact: true });
  const search = dialog.getByRole('searchbox', { name: 'Search all filters', exact: true });
  await trigger.waitFor();
  const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'));
  assert.equal(await trigger.getAttribute('title'), mac
    ? 'Search filters (⌃⇧Space, ⌃⇧F, /, ⌘K)' : 'Search filters (Ctrl+Shift+Space, Ctrl+Shift+F, /)');
  const keys = ['Control+Shift+Space', 'Control+Shift+F', '/', ...(mac ? ['Meta+K'] : [])];
  assert.equal(await trigger.getAttribute('aria-keyshortcuts'), keys.join(' '));

  // Use a plain input so the edit guard is tested without another picker owning focus.
  const unhandled = await page.evaluate(() => {
    const input = document.createElement('input');
    document.body.append(input);
    input.focus({ preventScroll: true });
    const dispatch = (target, init) => target.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    );
    const insideInput = [
      { key: ' ', ctrlKey: true, shiftKey: true }, { key: 'F', ctrlKey: true, shiftKey: true },
      { key: '/' }, { key: 'k', metaKey: true },
    ].every(init => dispatch(input, init));
    input.remove();
    const editor = document.createElement('div');
    editor.contentEditable = 'true';
    document.body.append(editor);
    const insideEditor = dispatch(editor, { key: '/' });
    editor.remove();
    return insideInput && insideEditor && [
      { key: 'f', ctrlKey: true }, { key: 'f', metaKey: true },
      { key: ' ', metaKey: true, shiftKey: true }, { key: 'k', ctrlKey: true },
      { key: '/', repeat: true }, { key: '/', isComposing: true },
    ].every(init => dispatch(document, init));
  });
  assert.ok(unhandled);
  assert.equal(await dialog.isVisible(), false);

  for (const shortcut of keys) {
    await page.keyboard.press(shortcut);
    await search.and(page.locator(':focus')).waitFor();
    const apply = button(dialog, 'Apply');
    assert.equal(await apply.getAttribute('aria-keyshortcuts'), 'Control+Enter Meta+Enter');
    assert.equal(await apply.innerText(), 'Apply');
    const hints = dialog.getByRole('group', { name: 'Keyboard shortcuts' });
    await hints.getByText(mac ? '⌘ Enter' : 'Ctrl Enter', { exact: true }).waitFor();
    await page.keyboard.press('/');
    assert.equal(await search.inputValue(), '/');
    await page.keyboard.press('Escape');
    assert.equal(await search.inputValue(), '');
    await page.keyboard.press('Escape');
    // Native focus returns before the close event clears the active dialog.
    await page.locator('dialog.filter-search').waitFor({ state: 'detached' });
    await trigger.and(page.locator(':focus')).waitFor();
  }
});

test('global filter search can disable slash locally and keeps other shortcuts available', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const trigger = button(page, 'Search filters');
  const dialog = page.getByRole('dialog', { name: 'Search filters' });
  const slash = dialog.getByRole('checkbox', { name: 'Use / shortcut' });
  await page.keyboard.press('/');
  await slash.uncheck();
  await button(dialog, 'Cancel').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.reload();
  await total(page, '3,415');
  assert.doesNotMatch(await trigger.getAttribute('title'), /\//);
  assert.doesNotMatch(await trigger.getAttribute('aria-keyshortcuts'), /\//);
  await page.keyboard.press('/');
  assert.equal(await dialog.isVisible(), false);
  await page.keyboard.press('Control+Shift+F');
  await slash.check();
  await button(dialog, 'Cancel').click();
  await page.locator('dialog.filter-search').waitFor({ state: 'detached' });
  await page.keyboard.press('/');
  await dialog.getByRole('searchbox').and(page.locator(':focus')).waitFor();
});

test('global filter search finds lazy city and exposure values on phones without requerying on typing', async t => {
  const page = await start(t, '?perf=1#/overview?sample=1&country=Japan', { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await total(page, '418');
  await button(page, 'Show filters').waitFor();
  const dialog = page.getByRole('dialog', { name: 'Search filters', exact: true });
  const search = dialog.getByRole('searchbox', { name: 'Search all filters', exact: true });
  const tokyo = button(dialog, 'Tokyo');
  const iso = button(dialog, '1000–1600');
  const optionQueries = () => page.evaluate(() => window.__lrstatPerf.getReport().queries
    .map(query => query.name).filter(name => name === 'filterSearch:cities' || name === 'filterOpts:exposure'));
  assert.deepEqual(await optionQueries(), []);

  await button(page, 'Search filters').tap();
  await search.fill('Tokyo');
  await tokyo.tap();
  await search.fill('ISO 1000-1600');
  await iso.tap();
  const initialQueries = (await optionQueries()).sort();
  assert.deepEqual(initialQueries, ['filterOpts:exposure', 'filterSearch:cities']);

  await search.fill('Tok');
  assert.equal(await tokyo.getAttribute('aria-pressed'), 'true');
  await search.fill('1000–1600');
  assert.equal(await iso.getAttribute('aria-pressed'), 'true');
  assert.deepEqual((await optionQueries()).sort(), initialQueries);
  await button(dialog, 'Clear search').tap();
  assert.equal(await search.inputValue(), '');

  await button(dialog, 'Apply').tap();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('city') === 'Tokyo');
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.get('country'), 'Japan');
  assert.equal(params.get('iso'), '1000–1600');
});

const canonSample = '#/overview?sample=1&cam=Canon+EOS+5D+Mark+IV';
const exposureGroup = (picker, name) => picker.getByRole('group', { name, exact: true });


test('Exposure loads on demand and reuses one distribution for drafts and reopening', async t => {
  const page = await start(t, '?perf=1#/overview?sample=1');
  const queries = () => page.evaluate(() => window.__lrstatPerf.getReport().queries
    .map(q => q.name).filter(name => name === 'filterOpts:exposure' || name === 'filterCount'));
  const result = page.locator('.filter-summary-count');
  const trigger = button(page, 'Exposure: All exposures');
  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  await result.filter({ hasText: /^3,415 of / }).waitFor();
  await page.evaluate(() => { location.hash = '#/overview?sample=1&iso=1000%E2%80%931600'; });
  await button(page, 'Reset exposure filter').click();
  await result.filter({ hasText: /^3,415 of / }).waitFor();
  await page.evaluate(url => { location.hash = url; }, canonSample + '&country=Japan&y=2023');
  await result.filter({ hasText: /^6 of / }).waitFor();
  assert.deepEqual(await queries(), []);

  await trigger.click();
  await picker.getByText('6 matching', { exact: true }).waitFor();
  await countedCheckbox(exposureGroup(picker, 'ISO'), '1000–1600').check();
  await picker.getByText('2 matching', { exact: true }).waitFor();
  await button(picker, 'Apply').click();
  await result.filter({ hasText: /^2 of / }).waitFor();
  await button(page, 'Exposure: ISO 1000–1600').click();
  await picker.getByText('2 matching', { exact: true }).waitFor();
  await button(picker, 'Cancel').click();
  await button(page, 'Reset all filters').click();
  await result.filter({ hasText: /^3,415 of / }).waitFor();
  assert.deepEqual(await queries(), ['filterOpts:exposure']);

  await trigger.click();
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
  assert.deepEqual(await queries(), ['filterOpts:exposure', 'filterOpts:exposure']);
});

test('Exposure retries on reopening and ignores a late result from a cancelled load', async t => {
  const page = await start(t, '#/overview?sample=1&iso=1000%E2%80%931600');
  const trigger = button(page, 'Exposure: ISO 1000–1600');
  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  await trigger.waitFor();
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const query = db.queryExposureDistribution.bind(db);
    let attempts = 0;
    db.queryExposureDistribution = async filters => {
      attempts++;
      if (attempts === 1) return new Promise(resolve => { window.release = () => resolve([]); });
      if (attempts === 2) throw new Error('Simulated exposure query failure');
      return query(filters);
    };
  });
  await trigger.click();
  await picker.getByText('Loading exposure options…').waitFor();
  assert.equal(await picker.getByRole('checkbox').count(), 0);
  assert.equal(await button(picker, 'Apply').isDisabled(), true);
  await button(picker, 'Cancel').click();
  await trigger.click();
  await picker.getByText('Could not load exposure options. Reopen the filter to try again.').waitFor();
  assert.equal(await button(picker, 'Apply').isDisabled(), true);
  assert.equal(await button(picker, 'Clear filter').isDisabled(), true);
  await button(picker, 'Cancel').click();
  await trigger.click();
  const selected = countedCheckbox(exposureGroup(picker, 'ISO'), '1000–1600');
  assert.equal(await selected.isChecked(), true);
  await page.evaluate(() => window.release());
  await button(picker, 'Clear filter').click();
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
});

test('Exposure edits a chart selection using the existing link and focal-length filter', async t => {
  const page = await start(t, '#/gear?sample=1&fl35=50%E2%80%9369+mm');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1320, height: 850 });
  const chartHost = page.locator('section.card')
    .filter({ has: page.getByRole('heading', { name: 'ISO Sensitivity Distribution' }) })
    .locator('.chart-host');
  await chartHost.scrollIntoViewIfNeeded();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const hit = await page.waitForFunction(({ host, core: { echarts } }) => {
    const chart = echarts.getInstanceByDom(host);
    const option = chart?.getOption();
    const labels = option?.xAxis?.[0]?.data;
    const value = option?.series[0]?.data[0];
    if (!labels?.length || !value || !chart.getZr().animation.isFinished()) return false;
    const [x, y] = chart.convertToPixel({ gridIndex: 0 }, [0, value / 2]);
    const rect = host.getBoundingClientRect();
    return { x: rect.left + x, y: rect.top + y, label: labels[0] };
  }, { host: await chartHost.elementHandle(), core });
  const { x, y, label } = await hit.jsonValue();
  await hit.dispose();
  await core.dispose();
  await page.mouse.click(x, y);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  const trigger = page.getByRole('button', { name: /^Exposure: ISO / });
  await trigger.waitFor();
  const chartHash = hash(page);
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params().get('iso'), label);
  assert.equal(params().get('fl35'), '50–69 mm');
  assert.equal(await page.getByRole('button', { name: /^Remove ISO:/ }).count(), 0);
  await button(page, 'Lens Specs: 50–69 mm equiv.').waitFor();

  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  const iso = exposureGroup(picker, 'ISO');
  const aperture = exposureGroup(picker, 'Shot Aperture');
  const shutter = exposureGroup(picker, 'Shutter Speed');
  const apply = button(picker, 'Apply');
  const count = async option => Number((await option.locator('.sfd-count').textContent()).replaceAll(',', ''));
  const labelFor = bucket => bucket.locator('..').locator('.sfd-option-label').textContent();
  const firstAvailable = group => group.getByRole('checkbox', {
    name: / [1-9][\d,]*$/, checked: false,
  }).first();
  await trigger.click();
  const chartBucket = countedCheckbox(iso, label);
  assert.equal(await chartBucket.isChecked(), true);
  const allApertures = aperture.getByRole('button', { name: /^All shot apertures / });
  const allShutters = shutter.getByRole('button', { name: /^All shutter speeds / });
  const initialCount = await count(chartBucket.locator('..'));
  assert.equal(await count(allApertures), initialCount);
  assert.equal(await count(allShutters), initialCount);
  const nextIso = firstAvailable(iso);
  const isoValue = await labelFor(nextIso);
  const combinedCount = initialCount + await count(nextIso.locator('..'));
  await nextIso.check();
  assert.equal(await count(allApertures), combinedCount);
  assert.equal(await count(allShutters), combinedCount);
  await picker.getByText(combinedCount.toLocaleString() + ' matching', { exact: true }).waitFor();

  const nextAperture = firstAvailable(aperture);
  const apertureValue = await labelFor(nextAperture);
  const apertureCount = await count(nextAperture.locator('..'));
  await nextAperture.check();
  assert.equal(await count(allShutters), apertureCount);
  const nextShutter = firstAvailable(shutter);
  const shutterValue = await labelFor(nextShutter);
  const shutterCount = await count(nextShutter.locator('..'));
  await nextShutter.check();
  await picker.getByText(shutterCount.toLocaleString() + ' matching', { exact: true }).waitFor();
  assert.equal(hash(page), chartHash);
  await apply.click();
  const appliedHash = hash(page);
  const isoList = [label, isoValue].sort().join(',');
  assert.equal(params().get('iso'), isoList);
  assert.equal(params().get('ap'), apertureValue);
  assert.equal(params().get('shutter'), shutterValue);
  assert.equal(params().get('fl35'), '50–69 mm');
  await page.goBack();
  assert.equal(hash(page), chartHash);
  await page.goForward();
  assert.equal(hash(page), appliedHash);
  await page.reload();
  await trigger.click();
  assert.equal(await countedCheckbox(iso, label).isChecked(), true);
  assert.equal(await countedCheckbox(iso, isoValue).isChecked(), true);
  assert.equal(await countedCheckbox(aperture, apertureValue).isChecked(), true);
  assert.equal(await countedCheckbox(shutter, shutterValue).isChecked(), true);
  await allApertures.click();
  assert.equal(await allApertures.getAttribute('aria-pressed'), 'true');
  await apply.click();
  assert.equal(params().has('ap'), false);
  assert.equal(params().get('iso'), isoList);
  assert.equal(params().get('shutter'), shutterValue);
  await button(page, 'Reset exposure filter').click();
  await button(page, 'Exposure: All exposures').waitFor();
  assert.equal(params().has('iso'), false);
  assert.equal(params().has('shutter'), false);
  assert.equal(params().get('fl35'), '50–69 mm');
});

test('Exposure distinguishes an unavailable linked range, no ranges, and all ranges', async t => {
  const page = await start(t, '#/overview?sample=1&none=iso');
  await page.setViewportSize({ width: 1320, height: 850 });
  await page.getByText('No matching items', { exact: true }).waitFor();
  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  const iso = exposureGroup(picker, 'ISO');
  const all = iso.getByRole('button', { name: /^All ISO values / });
  const apply = button(picker, 'Apply');
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  await button(page, 'Exposure: No ISO values (0)').press('Enter');
  assert.equal(await all.getAttribute('aria-pressed'), 'false');
  await picker.getByText('0 matching', { exact: true }).waitFor();
  await all.click();
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
  assert.equal(params().get('none'), 'iso');
  await apply.click();
  await total(page, '3,415');
  assert.equal(params().has('none'), false);

  await page.goto(app.origin + '/#/overview?sample=1&iso=Unavailable%2C+range');
  await button(page, 'Exposure: ISO Unavailable, range').press('Enter');
  const unavailable = iso.getByRole('checkbox', { name: 'Unavailable, range (unavailable) 0', exact: true });
  assert.equal(await unavailable.isChecked(), true);
  assert.equal(await all.getAttribute('aria-pressed'), 'false');
  await picker.getByText('0 matching', { exact: true }).waitFor();
  await unavailable.uncheck();
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  await apply.click();
  await total(page, '3,415');
  assert.equal(hash(page), '#/overview?sample=1');
});

test('selecting only one country and unchecking it restores all locations', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const locations = button(page, 'Locations: All locations');
  const picker = page.getByRole('dialog', { name: 'Locations filter' });
  const japan = countedCheckbox(picker, 'Japan');
  const all = button(picker, 'All countries');
  const apply = button(picker, 'Apply');
  await locations.click();
  await button(picker, 'Countries').click();
  await japan.hover();
  await button(picker, 'Select only Japan').click();
  await apply.click();
  await total(page, '418');
  await button(page, 'Locations: Japan').click();
  await button(picker, 'Countries').click();
  await japan.uncheck();
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
  assert.equal(hash(page), '#/overview?sample=1&country=Japan');
  await apply.click();
  await total(page, '3,415');
  assert.equal(hash(page), '#/overview?sample=1');
});

test('active filter groups keep their accent and selection summaries when collapsed', async t => {
  const url = '#/overview?sample=1&country=Japan';
  const page = await start(t, url);
  const picker = page.getByRole('dialog', { name: 'Locations filter' });
  const group = name => picker.getByRole('group', { name, exact: true });
  const header = name => group(name).locator('.sfd-section-header').first();
  const hasAccent = name => header(name).evaluate(el => el.classList.contains('is-active'));
  const countries = button(group('Countries'), 'Countries');
  await button(page, 'Locations: Japan').click();
  assert.equal(await countries.getAttribute('aria-expanded'), 'false');
  assert.equal(await countries.locator('.sfd-count').innerText(), 'Japan');
  assert.equal(await hasAccent('Countries'), true);
  const gps = 'GPS Coordinates';
  for (const name of [gps, 'Offline Lookup']) assert.equal(await hasAccent(name), false);
  const colors = name => header(name).locator('.sfd-section-disclosure').evaluate(el => ({
    title: getComputedStyle(el.querySelector('.sfd-section-title')).color,
    icon: getComputedStyle(el.querySelector('svg')).color,
  }));
  const neutral = await colors(gps);
  const selected = await colors('Countries');
  assert.notEqual(selected.title, neutral.title);
  assert.equal(selected.icon, selected.title);
  await countries.click();
  await countedCheckbox(group('Countries'), 'Japan').uncheck();
  await countries.click();
  assert.equal(await hasAccent('Countries'), false);
  await group(gps).getByRole('radio', { name: /^No GPS/ }).check();
  await button(group(gps), gps).click();
  assert.equal(await hasAccent(gps), true);
  await group('Offline Lookup').getByRole('checkbox').uncheck();
  assert.equal(await hasAccent('Offline Lookup'), true);
  assert.equal(hash(page), url);
  await button(picker, 'Cancel').click();

  await button(page, 'Dates: All dates').click();
  const dates = page.getByRole('dialog', { name: 'Dates filter' });
  const dateGroup = name => dates.getByRole('group', { name, exact: true });
  const dateAccent = name => dateGroup(name).locator('.sfd-section-header.is-active');
  assert.equal(await dates.locator('.sfd-section-header.is-active').count(), 0);
  await button(dateGroup('Quick ranges'), 'This year').click();
  await button(dateGroup('Quick ranges'), 'Quick ranges').click();
  assert.equal(await dateAccent('Quick ranges').locator('.sfd-count').innerText(), 'This year');
  assert.equal(await dateAccent('Years').count(), 0);
  await button(dateGroup('Decades'), '2020s').click();
  for (const name of ['Years', 'Decades', 'Date Range']) assert.equal(await dateAccent(name).count(), 1);
  assert.equal(await dateAccent('Quick ranges').count(), 0);
});

test('checkbox search applies bulk actions only to the shown ranges or formats', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 1320, height: 850 });
  await total(page, '3,415');
  const cases = [
    {
      trigger: 'Exposure: All exposures', pickerName: 'Exposure filter', groupName: 'ISO',
      allName: /^All ISO values(?: |$)/, kept: '500–800', shown: '250–400',
    },
    {
      trigger: 'Media: Photos only', pickerName: 'Media filter', groupName: 'File Formats',
      allName: /^All file formats(?: |$)/, kept: 'RAF', shown: 'DNG',
    },
  ];
  for (const { trigger, pickerName, groupName, allName, kept, shown } of cases) {
    const picker = page.getByRole('dialog', { name: pickerName });
    const group = picker.getByRole('group', { name: groupName, exact: true });
    const search = picker.getByRole('textbox', { name: /^Search / });
    const all = group.getByRole('button', { name: allName });
    const keptOption = countedCheckbox(group, kept);
    const shownOption = countedCheckbox(group, shown);
    await button(page, trigger).press('Enter');
    await all.waitFor();
    assert.equal(await button(picker, 'Select none').count(), 0);
    assert.equal(await all.getAttribute('aria-pressed'), 'true');
    await keptOption.check();
    await search.fill(shown);
    await all.waitFor({ state: 'hidden' });
    await keptOption.waitFor({ state: 'hidden' });
    await button(group, 'Select shown').click();
    assert.equal(await shownOption.isChecked(), true);

    await button(picker, 'Clear search').click();
    await all.waitFor();
    assert.equal(await all.getAttribute('aria-pressed'), 'false');
    assert.equal(await keptOption.isChecked(), true);
    assert.equal(await shownOption.isChecked(), true);

    await search.fill(shown);
    await button(group, 'Deselect shown').click();
    assert.equal(await shownOption.isChecked(), false);
    await button(picker, 'Clear search').click();
    await all.waitFor();
    assert.equal(await keptOption.isChecked(), true);
    assert.equal(await shownOption.isChecked(), false);
    await keptOption.uncheck();
    assert.equal(await all.getAttribute('aria-pressed'), 'true');
    await button(picker, 'Cancel').click();
    await picker.waitFor({ state: 'hidden' });
    // Cancel restores focus on the next frame, before Enter opens the next picker.
    await button(page, trigger).and(page.locator(':focus')).waitFor();
    assert.equal(hash(page), '#/overview?sample=1');
  }
});

test('a Media draft exposes formats that the applied video counts would hide', async t => {
  const url = '#/overview?sample=1&media=v';
  const page = await start(t, url);
  await total(page, '132');
  await button(page, 'Media: Videos only').click();
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const clock = picker.getByRole('checkbox', { name: /^Include videos with possible clock resets/ });
  const formats = picker.getByRole('group', { name: 'File Formats' });
  const show = button(formats, 'Show 6 with 0 matches');
  await show.waitFor();
  assert.equal(await formats.getByRole('checkbox').count(), 1);
  await picker.getByRole('radio', { name: /^Photos only/ }).check();
  await clock.waitFor({ state: 'hidden' });
  await formats.getByRole('checkbox', { name: 'MP4 0', exact: true }).waitFor();
  assert.equal(await show.count(), 0);
  assert.equal(await formats.getByRole('checkbox').count(), 7);
  await picker.getByRole('radio', { name: /^Videos only/ }).check();
  await clock.waitFor();
  assert.equal(await clock.isChecked(), false);
  await show.waitFor();
  assert.equal(hash(page), url);
});

test('a saved VIDEO selection can be narrowed to a recorded video extension', async t => {
  const page = await start(t, '#/overview?sample=1&media=p,v&file=VIDEO');
  await total(page, '132');
  await button(page, 'Media: Photos + Videos · All video formats').click();
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const legacy = picker.getByRole('checkbox', { name: 'All video formats 132', exact: true });
  await legacy.uncheck();
  await picker.getByText('3,547 matching', { exact: true }).waitFor();
  assert.equal(await legacy.isChecked(), false);
  await picker.getByRole('checkbox', { name: 'MP4 132', exact: true }).check();
  await button(picker, 'Apply').click();
  await button(page, 'Media: Photos + Videos · MP4').waitFor();
  assert.equal(new URLSearchParams(hash(page).split('?')[1]).get('file'), 'MP4');
  await total(page, '132');
});

test('Media pages and searches shoots, combines them with a video format and clears just the shoots', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const shoots = picker.getByRole('group', { name: 'Shoots / Folders', exact: true });
  const disclosure = button(picker, 'Shoots / Folders');
  await button(bar, 'Media: Photos only').click();
  await picker.getByRole('radio', { name: /^Videos only/ }).check();
  await picker.getByRole('checkbox', { name: 'MP4 132', exact: true }).check();
  await picker.getByText('132 matching', { exact: true }).waitFor();
  await disclosure.and(page.locator('[aria-expanded="false"]')).waitFor();
  const more = button(shoots, 'Show more shoots / folders');
  assert.equal(await more.count(), 0);
  await disclosure.press('Enter');
  await more.waitFor();
  const shown = await shoots.getByRole('checkbox').count();
  assert.equal(shown, 20);
  const firstRow = shoots.locator('.sfd-option-row').filter({ has: page.getByRole('checkbox') }).first();
  const firstName = await firstRow.locator('.sfd-option-label').innerText();
  const firstCount = await firstRow.locator('.sfd-count').innerText();
  await firstRow.getByRole('checkbox').check();
  await picker.getByText(firstCount + ' matching', { exact: true }).waitFor();
  await more.click();
  assert.ok(await shoots.getByRole('checkbox').count() > shown);
  const choice = shoots.getByRole('checkbox', { name: '2026.12 Munich 1', exact: true });
  assert.equal(await choice.count(), 0);
  await disclosure.press('Space');
  await disclosure.and(page.locator(':focus[aria-expanded="false"]')).waitFor();
  await more.waitFor({ state: 'hidden' });
  await picker.getByRole('textbox').fill('2026.12 Munich');
  await choice.check();
  const unionCount = (Number(firstCount.replaceAll(',', '')) + 1).toLocaleString('en-US');
  await picker.getByText(unionCount + ' matching', { exact: true }).waitFor();
  await button(picker, 'Clear search').click();
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
  await choice.waitFor({ state: 'hidden' });
  await button(picker, 'Apply').click();
  await total(page, unionCount);
  const parameters = () => new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(parameters().get('file'), 'MP4');
  const selectedNames = [firstName, '2026.12 Munich'].sort();
  assert.deepEqual(parameters().getAll('shoot'), selectedNames);
  assert.equal(await bar.locator('.chip').count(), 0);
  await page.reload();
  await total(page, unionCount);
  await button(bar, `Media: Videos only · MP4 · 2 shoots: ${selectedNames[0]}`).click();
  await disclosure.and(page.locator('[aria-expanded="false"]')).waitFor();
  await disclosure.press('Enter');
  assert.ok(await choice.isChecked());
  assert.ok(await countedCheckbox(shoots, firstName).isChecked());
  assert.equal(await shoots.getByRole('checkbox').count(), shown + 1);
  await button(shoots, 'All shoots / folders').click();
  await button(picker, 'Apply').click();
  await total(page, '132');
  await button(bar, 'Media: Videos only · MP4').waitFor();
  assert.equal(parameters().has('shoot'), false);
});

test('Ratings & Tags combines several keywords with a collection and restores a missing value', async t => {
  const page = await start(t, '?perf=1#/overview?sample=1&kw=MissingKeyword');
  await total(page, '0');
  const tagQueries = () => page.evaluate(() => window.__lrstatPerf.getReport().queries
    .map(q => q.name).filter(name => name === 'filterOpts:keywords' || name === 'filterOpts:collections'));
  assert.deepEqual(await tagQueries(), []);
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const picker = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  await button(bar, 'Ratings & Tags: Keyword: MissingKeyword').click();
  const missing = picker.getByRole('checkbox', { name: 'MissingKeyword (unavailable) 0', exact: true, checked: true });
  await missing.waitFor();
  const search = picker.getByRole('textbox');
  await search.fill('golden hour');
  await picker.getByRole('checkbox', { name: 'golden hour 342', exact: true }).check();
  await search.fill('Travel Highlights');
  await picker.getByRole('radio', { name: 'Travel Highlights', exact: true }).check();
  await picker.getByText('12 matching', { exact: true }).waitFor();
  await button(picker, 'Apply').click();
  await total(page, '12');
  assert.deepEqual((await tagQueries()).sort(), ['filterOpts:collections', 'filterOpts:keywords']);
  const applied = button(bar, 'Ratings & Tags: 2 keywords: MissingKeyword · Collection: Travel Highlights');
  await applied.waitFor();
  assert.equal(await bar.locator('.chip').count(), 0);
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.deepEqual(params.getAll('kw'), ['MissingKeyword', 'golden hour']);
  assert.equal(params.get('col'), 'Travel Highlights');
  await applied.click();
  await missing.waitFor();
  await button(picker, 'All keywords').click();
  await button(picker, 'Apply').click();
  await total(page, '132');
  await button(bar, 'Ratings & Tags: Collection: Travel Highlights').waitFor();
  await page.goBack();
  await applied.waitFor();
  await button(bar, 'Reset ratings & tags filter').click();
  await total(page, '3,415');
  assert.equal(hash(page), '#/overview?sample=1');
});

test('a failed tag lookup keeps ratings and the current keywords editable and retries on reopen', async t => {
  const page = await start(t, '#/overview?sample=1&kw=MissingKeyword&kw=golden+hour');
  await total(page, '342');
  await page.evaluate(async () => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const query = db.queryTagOptions.bind(db);
    db.queryTagOptions = async () => {
      db.queryTagOptions = query;
      throw new Error('Simulated tag query failure');
    };
  });
  const picker = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  await button(page, 'Ratings & Tags: 2 keywords: MissingKeyword').click();
  await picker.getByText('Could not load keywords and collections.', { exact: false }).waitFor();
  await picker.getByRole('checkbox', { name: 'golden hour', exact: true, checked: true }).waitFor();
  await picker.getByRole('checkbox', { name: 'MissingKeyword', exact: true, checked: true }).waitFor();
  await picker.getByRole('checkbox', { name: /^5 ★/ }).check();
  await button(picker, 'Apply').click();
  const trigger = button(page, 'Ratings & Tags: 5 ★ · 2 keywords: MissingKeyword');
  await trigger.click();
  await picker.getByRole('radiogroup', { name: 'Collections' }).waitFor();
  await button(picker, 'All keywords').click();
  await button(picker, 'Apply').click();
  await button(page, 'Ratings & Tags: 5 ★').waitFor();
  assert.equal(hash(page), '#/overview?sample=1&r=5');
});

test('global filter search expands every Sony GM lens beyond both original page sizes', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const names = Array.from({ length: 18 }, (_, i) => `FE ${20 + i}mm F1.4 GM`);
  await page.evaluate(async models => {
    const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
    const query = db.queryFilterOptions.bind(db);
    db.queryFilterOptions = async filters => ({
      ...await query(filters),
      lenses: [
        ...models.map(value => ({ value, brands: ['Sony'], count: 1 })),
        { value: 'FE 35mm F1.4 ZA', brands: ['Sony'], count: 1 },
        { value: 'Other GM', brands: ['Other'], count: 1 },
      ],
    });
    location.hash = '#/overview?sample=1&pick=picked';
  }, names);
  await button(page, 'Search filters').click();
  const dialog = page.getByRole('dialog', { name: 'Search filters' });
  const search = dialog.getByRole('searchbox');
  const rows = dialog.locator('[data-choice]');
  await search.fill('Sony GM');
  await button(dialog, names.at(-1)).waitFor();
  await dialog.getByText('Loading filter options…').waitFor({ state: 'hidden' });
  assert.deepEqual(await rows.allTextContents(), names);
  assert.equal(await dialog.getByRole('button', { name: /^Show more/ }).count(), 0);
  await search.press('Enter');
  assert.deepEqual(await dialog.locator('[data-choice][aria-pressed=true]').allTextContents(), names);
  await search.press('Escape');
  await button(dialog, 'Lenses').click();
  await dialog.getByRole('button', { name: /^Show more/ }).waitFor();
  await search.fill('GM Sony');
  assert.deepEqual(await rows.allTextContents(), names);
  await dialog.getByRole('alert').getByText('0 matching', { exact: true }).waitFor();
  await button(dialog, 'Apply').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).has('lens'));
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.deepEqual(params.get('lens').split(','), names);
  assert.equal(params.has('lbrand'), false);
});

test('global and inline search find Sony GM models without selecting the entire brand', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const names = ['FE 16-35mm F2.8 GM', 'FE 24-70mm F2.8 GM', 'FE 70-200mm F2.8 GM OSS'];
  await button(page, 'Search filters').click();
  const dialog = page.getByRole('dialog', { name: 'Search filters' });
  const global = dialog.getByRole('searchbox');
  await global.fill('Sony GM');
  await dialog.getByText('Loading filter options…').waitFor({ state: 'hidden' });
  const results = dialog.locator('[data-choice]');
  assert.deepEqual((await results.allTextContents()).sort(), names);
  await global.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await results.nth(1).and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Tab');
  await button(dialog, 'Exclude ' + (await results.nth(1).textContent())).and(page.locator(':focus')).waitFor();
  await global.press('Enter');
  assert.deepEqual((await dialog.locator('[data-choice][aria-pressed="true"]').allTextContents()).sort(), names);
  await global.fill('GM Sony 70-200');
  assert.deepEqual(await results.allTextContents(), [names[2]]);
  await global.press('Enter');
  assert.equal(await button(dialog, names[2]).getAttribute('aria-pressed'), 'true');
  await button(dialog, 'Cancel').click();
  await dialog.waitFor({ state: 'hidden' });

  await button(page, 'Lenses: All lenses').click();
  const picker = page.getByRole('dialog', { name: 'Lenses filter' });
  const search = picker.getByRole('textbox');
  await search.fill('gm  SONY');
  assert.equal(await picker.getByRole('checkbox').count(), 3);
  for (const name of names) await countedCheckbox(picker, name).waitFor();
  await search.press('Enter');
  await total(page, '342');
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.deepEqual(params.get('lens').split(',').sort(), names);
  assert.equal(params.has('lbrand'), false);
});

test('lens search includes zero counts and restores the preceding disclosure state', async t => {
  const page = await start(t, canonSample);
  await total(page, '683');
  const trigger = button(page, 'Lenses: All lenses');
  const picker = page.getByRole('dialog', { name: 'Lenses filter' });
  const search = picker.getByRole('textbox', { name: 'Search lenses options' });
  const brands = picker.getByRole('group', { name: 'Brands', exact: true });
  const models = picker.getByRole('group', { name: 'Lens Models', exact: true });
  const show = button(models, 'Show 14 with 0 matches');
  const hide = button(models, 'Hide 14 with 0 matches');
  const nikkor = models.getByRole('checkbox', { name: /^Nikkor .* 0$/ });
  const searchForNikkor = async () => {
    await search.fill('Nikkor');
    await nikkor.first().waitFor();
    assert.equal(await nikkor.count(), 3);
    assert.equal(await models.getByRole('button', { name: /with 0 matches$/ }).count(), 0);
    await button(models, 'Select shown').waitFor();
    await button(picker, 'Clear search').click();
  };

  await trigger.click();
  assert.equal(await show.getAttribute('aria-expanded'), 'false');
  assert.equal(await models.getByRole('checkbox').count(), 5);
  await searchForNikkor();
  await show.waitFor();
  assert.equal(await nikkor.count(), 0);
  await show.press('Enter');
  assert.equal(await hide.getAttribute('aria-expanded'), 'true');
  assert.equal(await models.getByRole('checkbox').count(), 19);
  assert.equal(await button(brands, 'Show 7 with 0 matches').getAttribute('aria-expanded'), 'false');
  await searchForNikkor();
  await hide.waitFor();
  assert.equal(await nikkor.count(), 3);

  await button(picker, 'Cancel').click();
  await trigger.click();
  await show.waitFor();
  assert.equal(await nikkor.count(), 0);
  assert.equal(hash(page), canonSample);
});

test('collapsing lenses keeps checked, excluded and brand-covered zero counts visible', async t => {
  const page = await start(t, canonSample);
  await total(page, '683');
  const picker = page.getByRole('dialog', { name: 'Lenses filter' });
  const brands = picker.getByRole('group', { name: 'Brands', exact: true });
  const models = picker.getByRole('group', { name: 'Lens Models', exact: true });
  const selected = countedCheckbox(models, 'Nikkor Z 14-30mm f/4 S');
  const excluded = 'Nikkor Z 24-70mm f/4 S';
  const covered = 'Nikkor Z 85mm f/1.8 S';
  const undoExclusion = button(models, 'Undo exclusion of ' + excluded);

  await button(page, 'Lenses: All lenses').click();
  await button(models, 'Show 14 with 0 matches').click();
  await button(models, 'Exclude ' + excluded).click();
  await button(models, 'Lens Models').click();
  const activeHeader = models.locator('.sfd-section-header.is-active');
  assert.equal(await activeHeader.locator('.sfd-count').innerText(), '1 excluded');
  await button(models, 'Lens Models').click();
  await selected.check();
  await button(models, 'Hide 12 with 0 matches').click();
  assert.equal(await selected.isChecked(), true);
  await undoExclusion.waitFor();
  assert.equal(await countedCheckbox(models, covered).count(), 0);

  await button(brands, 'Show 7 with 0 matches').click();
  assert.equal(await brands.getByRole('checkbox').count(), 9);
  const nikon = countedCheckbox(brands, 'Nikon');
  await nikon.check();
  await button(brands, 'Hide 6 with 0 matches').click();
  assert.equal(await nikon.isChecked(), true);
  await button(models, 'Show 11 with 0 matches').waitFor();
  const viaBrand = models.getByRole('checkbox', { name: covered + ' via brand 0', exact: true });
  assert.equal(await viaBrand.isChecked(), true);
  assert.equal(await viaBrand.isDisabled(), true);
  await undoExclusion.waitFor();
});

test('the phone Exposure sheet reveals ISO ranges in numerical order', async t => {
  const page = await start(t, canonSample + '&country=Japan&y=2023&iso=1000%E2%80%931600,2000%E2%80%933200',
    { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const trigger = button(page, 'Exposure: ISO 1000–1600, 2000–3200');
  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  const iso = picker.getByRole('group', { name: 'ISO', exact: true });
  const checkedZero = countedCheckbox(iso, '2000–3200');
  const show = button(iso, 'Show 2 with 0 matches');
  const hide = button(iso, 'Hide 2 with 0 matches');
  await trigger.tap();
  await show.waitFor();
  assert.equal(await checkedZero.isChecked(), true);
  assert.equal(await countedCheckbox(iso, '500–800').count(), 0);

  await show.tap();
  await hide.waitFor();
  const ranges = ['<=100 1', '125–200 1', '250–400 1', '500–800 0',
    '1000–1600 2', '2000–3200 0', '4000–6400 0', '8000+ 1'];
  const checkboxes = iso.getByRole('checkbox');
  assert.equal(await checkboxes.count(), ranges.length);
  for (const [index, name] of ranges.entries()) {
    const range = iso.getByRole('checkbox', { name, exact: true });
    assert.equal(await range.and(checkboxes.nth(index)).count(), 1, name);
  }

  await hide.tap();
  await show.waitFor();
  assert.equal(await checkedZero.isChecked(), true);
  assert.equal(await countedCheckbox(iso, '500–800').count(), 0);

  await checkedZero.press('Space');
  await button(iso, 'Show 3 with 0 matches').and(page.locator(':focus')).waitFor();
  assert.equal(await checkedZero.count(), 0);
});

test('camera cleanup names find one selectable and excludable camera model', async t => {
  const sample = '#/overview?sample=1';
  const page = await start(t, sample);
  await total(page, '3,415');
  const trigger = button(page, 'Camera Models: All cameras');
  const picker = page.getByRole('dialog', { name: 'Camera Models filter' });
  const search = picker.getByRole('textbox', { name: 'Search camera models options' });
  const models = picker.getByRole('group', { name: 'Camera Models', exact: true });
  const name = 'Sony α7R III';
  const sony = countedCheckbox(models, name);
  const parameters = () => new URLSearchParams(hash(page).split('?')[1]);

  await trigger.click();
  for (const term of ['ILCE-7RM3', 'Sony Alpha 7R III', 'Sony a7R III', name]) {
    await search.fill(term);
    await sony.waitFor();
    assert.equal(await models.getByRole('checkbox').count(), 1, term);
  }
  await search.fill('ILCE-7RM3');
  await button(models, 'Select shown').click();
  assert.ok(await sony.isChecked());
  await button(picker, 'Cancel').click();
  assert.equal(hash(page), sample);

  await trigger.click();
  await search.fill('Sony a7R III');
  await sony.waitFor();
  await search.press('Enter');
  await total(page, '603');
  assert.deepEqual(parameters().getAll('cam'), [name]);
  assert.equal(parameters().has('cbrand'), false);

  await button(page, 'Reset camera models filter').click();
  await trigger.click();
  await search.fill('Sony Alpha 7R III');
  await button(models, 'Exclude ' + name).click();
  await button(picker, 'Apply').click();
  await total(page, '2,812');
  assert.equal(parameters().has('cam'), false);
  assert.deepEqual(parameters().getAll('cam.exclude'), [name]);
});

test('clearing camera inclusions preserves explicit model exclusions', async t => {
  const page = await start(t, '#/overview?sample=1&cbrand=Canon&cam.exclude=Canon+EOS+5D+Mark+IV');
  const buttonForCamera = page.getByRole('button', { name: /^Camera Models: Canon/ });
  await buttonForCamera.click();
  const picker = page.getByRole('dialog', { name: 'Camera Models filter' });
  const all = button(picker, 'All except excluded');
  await all.waitFor();
  assert.equal(await button(picker, 'Select none').count(), 0);
  assert.equal(await all.getAttribute('aria-pressed'), 'false');
  const canon = countedCheckbox(picker, 'Canon');
  await canon.uncheck();
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  await canon.check();
  await all.click();
  await picker.getByText('2,732 matching', { exact: true }).waitFor();
  await button(picker, 'Apply').click();
  await total(page, '2,732');
  await button(page, 'Camera Models: All cameras · 1 excluded').waitFor();
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.has('cbrand'), false);
  assert.equal(params.get('cam.exclude'), 'Canon EOS 5D Mark IV');
});

test('desktop filters summarize the applied selection against the eligible media and reset together', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const summary = bar.locator('.filter-summary');
  const result = summary.locator('.filter-summary-count');
  const select = async filters => {
    await page.evaluate(filters => {
      location.hash = '#/overview?' + new URLSearchParams({ sample: '1', ...filters });
    }, filters);
  };
  const expectResult = async (n, description, count) => {
    const label = n ? n + ' active ' + (n === 1 ? 'filter' : 'filters') : 'No active filters';
    await summary.getByText(label, { exact: true }).waitFor();
    await result.filter({ hasText: count }).waitFor();
    assert.equal(await result.textContent(), count);
    const values = summary.locator('.filter-summary-values');
    assert.equal((await values.locator('.filter-summary-value').allTextContents()).join(''), description);
    assert.equal(await values.getAttribute('title'), description);
    const artwork = icons => icons.map(icon => icon.innerHTML);
    const icons = await values.locator('svg[aria-hidden="true"]').evaluateAll(artwork);
    assert.equal(icons.length, n);
    // Independent chart filters follow the active pickers in the summary.
    const pickers = await bar.locator('.sfd-box.is-active .sfd-field-icon').evaluateAll(artwork);
    assert.deepEqual(icons.slice(0, pickers.length), pickers);
  };
  const reset = button(summary, 'Reset all filters');
  const full = () => expectResult(0, '', '3,415 of 3,415 photos (100%)');
  await full();
  assert.ok(await reset.isDisabled());
  const initialHeight = (await bar.boundingBox()).height;
  const resetPosition = await reset.boundingBox();
  const exposure = { iso: '250–400', ap: 'f/4.5–5.6', shutter: '>1/500–1/125s' };
  const exposureDescription = 'ISO 250–400 · f/4.5–5.6 · >1/500–1/125s';
  await select(exposure);
  await expectResult(1, exposureDescription, '36 of 3,415 photos (1.1%)');
  await page.getByRole('button', { name: /^Exposure: ISO/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Exposure filter' });
  await button(dialog, 'Clear filter').click();
  await dialog.getByText('3,415 matching').waitFor();
  assert.equal(await result.textContent(), '36 of 3,415 photos (1.1%)');
  await page.keyboard.press('Escape');
  await select({ pick: 'picked', media: 'p,v' });
  await expectResult(2, 'Picked / Photos + Videos', '846 of 3,547 items (23.9%)');
  await select({ media: 'p,v' });
  const allMedia = () => expectResult(1, 'Photos + Videos', '3,547 of 3,547 items (100%)');
  await allMedia();
  const media = page.getByRole('dialog', { name: 'Media filter' });
  const copies = media.getByRole('checkbox', { name: /^Include virtual copies/ });
  const clock = media.getByRole('checkbox', { name: /^Include videos with possible clock resets/ });
  const allMediaTrigger = button(bar, 'Media: Photos + Videos');
  await allMediaTrigger.click();
  await copies.waitFor();
  await clock.waitFor();
  assert.equal(await copies.isChecked(), false);
  assert.equal(await clock.isChecked(), false);
  await copies.check();
  await clock.check();
  await button(media, 'Cancel').click();
  assert.equal(hash(page), '#/overview?sample=1&media=p,v');
  await allMediaTrigger.press('Enter');
  await copies.waitFor();
  await clock.waitFor();
  assert.equal(await copies.isChecked(), false);
  assert.equal(await clock.isChecked(), false);
  await copies.check();
  await clock.check();
  await button(media, 'Apply').click();
  const included = 'Photos + Videos · Virtual copies · Clock resets';
  const includedTrigger = button(bar, 'Media: ' + included);
  await includedTrigger.and(page.locator(':focus')).waitFor();
  const allIncluded = () => expectResult(1, included, '3,600 of 3,600 items (100%)');
  await allIncluded();
  assert.equal(hash(page), '#/overview?sample=1&media=all&resets=1');
  assert.equal(await bar.locator('.chip').count(), 0);
  assert.equal((await bar.boundingBox()).height, initialHeight);
  assert.deepEqual(await reset.boundingBox(), resetPosition);
  await page.goBack();
  await allMedia();
  await page.goForward();
  await allIncluded();
  await page.reload();
  await allIncluded();
  await reset.click();
  await full();
  assert.equal(hash(page), '#/overview?sample=1');
  assert.equal((await bar.boundingBox()).height, initialHeight);
  assert.deepEqual(await reset.boundingBox(), resetPosition);
  await button(bar, 'Media: Photos only').click();
  await copies.waitFor();
  assert.equal(await copies.isChecked(), false);
  await media.getByRole('radio', { name: /^Photos \+ Videos/ }).check();
  await clock.waitFor();
  assert.equal(await clock.isChecked(), false);
  await button(media, 'Cancel').click();
  await select({ ...exposure, kw: 'MissingKeyword' });
  await expectResult(2, exposureDescription + ' / Keyword: MissingKeyword', '0 of 3,415 photos (0%)');
  await select({ kw: 'MissingKeyword' });
  await expectResult(1, 'Keyword: MissingKeyword', '0 of 3,415 photos (0%)');
  await reset.press('Enter');
  await total(page, '3,415');
  await full();
  await reset.and(page.locator(':focus')).waitFor();
  assert.ok(await reset.isDisabled());
  await reset.press('Enter');
  assert.equal(hash(page), '#/overview?sample=1');
  await page.goBack();
  await expectResult(1, 'Keyword: MissingKeyword', '0 of 3,415 photos (0%)');
  await page.setViewportSize({ width: 390, height: 844 });
  await summary.getByText('1 active', { exact: true }).waitFor();
  assert.equal(await summary.locator('.filter-summary-values').isVisible(), false);
  assert.equal(await result.isVisible(), true);
  await button(bar, 'Reset all filters').click();
  await total(page, '3,415');
});

test('filter summary indicates extra groups and wheel scrolling stays inside a picker', async t => {
  const page = await start(t, '#/overview?sample=1&y=2023&cam=Gone,Fujifilm+X100F&country=Japan' +
    '&lens=Fujinon+23mm+f%2F2&iso=%3C%3D100&r=5&pick=picked&edit=1');
  await page.setViewportSize({ width: 1040, height: 840 });
  const summary = page.locator('.filter-summary-values');
  const extra = summary.locator('.filter-summary-more:not([data-measure])');
  await extra.waitFor();
  // The result count can resize the summary between separate reads.
  const { label, concealed } = await extra.evaluate(node => ({
    label: node.innerText,
    concealed: node.parentElement.querySelectorAll('.filter-summary-value[data-clipped="true"]').length,
  }));
  assert.equal(label, `+${concealed} more`);
  assert.match(await summary.getAttribute('title'), /5 ★ · Picked/);
  assert.match(await summary.getAttribute('title'), /Japan/);
  await page.evaluate(() => {
    const observe = ResizeObserver.prototype.observe;
    window.summaryObservations = 0;
    ResizeObserver.prototype.observe = function (element, options) {
      if (element.matches('.filter-summary-values')) window.summaryObservations += 1;
      observe.call(this, element, options);
    };
  });
  await button(page, 'Saved filters').click();
  const saved = page.getByRole('dialog', { name: 'Saved filters' });
  await saved.waitFor();
  await page.keyboard.press('Escape');
  await saved.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.summaryObservations), 0);

  await button(page, 'Locations: Japan').click();
  const picker = page.getByRole('dialog', { name: 'Locations filter' });
  await picker.waitFor();
  for (const region of ['.sfd-search-wrap', '.sfd-footer']) {
    await picker.locator(region).hover();
    const before = await page.evaluate(() => window.scrollY);
    await page.mouse.wheel(0, 700);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(() => window.scrollY), before);
    assert.equal(await picker.isVisible(), true);
  }

  const search = picker.locator('.sfd-search-input');
  await search.fill('Japan');
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  assert.equal(await picker.isVisible(), true);
  await search.press('Escape');
  await picker.waitFor({ state: 'hidden' });
});

test('touch scrolling from fixed picker controls stays off the underlying page', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 1024, height: 800 });
  await total(page, '3,415');
  await page.evaluate(() => { window.scrollTo(0, 800); });
  await button(page, 'Show filters').tap();
  await button(page, 'Media: Photos only').tap();
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const cdp = await page.context().newCDPSession(page);
  for (const selector of ['.sfd-search-wrap', '.sfd-footer']) {
    const { x, y, width, height } = await picker.locator(selector).boundingBox();
    const touch = (type, delta) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + width / 2, y: y + height / 2 - delta }],
    });
    const before = await page.evaluate(() => scrollY);
    await touch('touchStart', 0);
    for (let offset = 30; offset <= 180; offset += 30) await touch('touchMove', offset);
    await touch('touchEnd', 0);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(() => scrollY), before, selector);
  }
});

test('desktop filters collapse to the applied summary and keep their own disclosure state', async t => {
  const page = await start(t,
    '#/overview?sample=1&media=p,v&resets=1&kw=MissingKeyword&cam.exclude=MissingCamera');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const summary = bar.locator('.filter-summary');
  const values = summary.locator('.filter-summary-values');
  const result = summary.locator('.filter-summary-count');
  const controls = bar.locator('.filter-controls');
  const disclosure = bar.locator('.filter-disclosure');
  const reset = button(bar, 'Reset all filters');
  const keyword = button(bar, 'Ratings & Tags: Keyword: MissingKeyword');
  const warning = bar.getByText(/These camera exclusions have no effect/);
  const media = button(controls, 'Media: Photos + Videos · Clock resets');
  const focus = page.locator(':focus');
  await result.filter({ hasText: /^0 of [\d,]+ items \(0%\)$/ }).waitFor();
  await media.waitFor();
  await keyword.waitFor();
  await warning.waitFor();
  const applied = hash(page);
  assert.equal(new URLSearchParams(applied.split('?')[1]).get('resets'), '1');
  const description = await values.getAttribute('title');
  const count = await result.innerText();
  assert.match(description, /Keyword: MissingKeyword/);
  assert.equal(await disclosure.getAttribute('aria-controls'), await controls.getAttribute('id'));

  await button(bar, 'Hide filters').press('Enter');
  const show = bar.getByRole('button', { name: 'Show filters', exact: true, expanded: false });
  const hide = bar.getByRole('button', { name: 'Hide filters', exact: true, expanded: true });
  await show.and(focus).waitFor();
  await controls.waitFor({ state: 'hidden' });
  await keyword.waitFor({ state: 'hidden' });
  await warning.waitFor();
  assert.equal(await values.getAttribute('title'), description);
  assert.equal(await result.innerText(), count);
  assert.equal(hash(page), applied);

  await page.setViewportSize({ width: 390, height: 844 });
  await show.and(focus).waitFor();
  await media.waitFor();
  await keyword.waitFor();
  await show.press('Enter');
  await hide.and(focus).waitFor();
  await media.focus();
  await page.setViewportSize({ width: 1024, height: 844 });
  await show.and(focus).waitFor();
  await controls.waitFor({ state: 'hidden' });

  await page.setViewportSize({ width: 390, height: 844 });
  await hide.and(focus).waitFor();
  await button(controls, 'Dates: All dates').waitFor();
  await page.setViewportSize({ width: 1024, height: 844 });
  await show.and(focus).waitFor();
  await show.press('Enter');
  await page.keyboard.press('Tab');
  await button(controls, 'Dates: All dates').and(focus).waitFor();
  await media.waitFor();
  await keyword.waitFor();
  await media.press('Enter');
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  await picker.getByRole('checkbox', {
    name: /^Include videos with possible clock resets/, checked: true,
  }).waitFor();
  await page.keyboard.press('Escape');
  await media.and(focus).waitFor();
  assert.equal(hash(page), applied);

  await button(bar, 'Hide filters').press('Enter');
  await reset.press('Enter');
  await total(page, '3,415');
  await summary.getByText('No active filters', { exact: true }).waitFor();
  await reset.and(focus).waitFor();
  await show.waitFor();
  await controls.waitFor({ state: 'hidden' });
  assert.ok(await reset.isDisabled());
  assert.equal(hash(page), '#/overview?sample=1');
});

test('phone filter summaries show an unclipped match count inline and when pinned', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  const row = page.locator('.filter-summary');
  const count = row.getByRole('status');
  await count.filter({ hasText: /^3,415 of 3,415 photos/ }).waitFor();
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine.queryFilterOptions.bind(duckdbEngine);
    duckdbEngine.queryFilterOptions = async filters => {
      const options = await query(filters);
      return {
        ...options,
        mediaCounts: { ...options.mediaCounts, photos: 123_456 },
        mediaTotals: { ...options.mediaTotals, photos: 234_567 },
      };
    };
    location.hash = '#/overview?sample=1&pick=picked';
  });
  await count.filter({ hasText: /^123,456 of 234,567 photos/ }).waitFor();
  // Exercise a 15px classic scrollbar on hosts with overlay scrollbars too.
  await page.addStyleTag({ content: '@media (max-width: 320px) { body { max-inline-size: 305px; } }' });
  for (const width of [440, 390, 384, 320]) {
    await page.setViewportSize({ width, height: 700 });
    for (const docked of [false, true]) {
      await page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), docked ? 800 : 0);
      await row.and(page.locator(`[data-docked="${docked}"]`)).waitFor();
      assert.ok(await count.isVisible());
      assert.ok(await count.evaluate(el => el.scrollWidth <= el.clientWidth));
      const fit = await row.evaluate(el => ({
        available: el.clientWidth,
        used: el.scrollWidth,
        children: [...el.children].map(child => [child.className, child.getBoundingClientRect().width]),
      }));
      assert.ok(fit.used <= fit.available + 1, JSON.stringify({ width, docked, ...fit }));
      await button(row, 'Compare selections').waitFor();
    }
  }
});

for (const width of [320, 1440]) {
  test(`filter summary pins on scroll and opens the pickers in place at ${width}px`, async t => {
    const page = await start(t, '#/overview?sample=1&pick=picked', { hasTouch: width === 320 });
    await page.setViewportSize({ width, height: 700 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const bar = page.getByRole('search', { name: 'Catalog filters' });
    const controls = bar.locator('.filter-controls');
    const summary = bar.locator('.filter-summary');
    const actions = summary.locator('.filter-bar-actions');
    const reset = button(actions, 'Reset all filters');
    const pin = button(actions, 'Pin filter summary');
    const show = button(actions, 'Show filters');
    const hide = button(actions, 'Hide filters');
    const disclosure = width === 320 ? show : hide;
    await button(controls, 'Ratings & Tags: Picked').waitFor();
    await disclosure.waitFor();
    assert.equal(await pin.getAttribute('aria-pressed'), 'true');
    const [resetBox, pinBox, disclosureBox] = await Promise.all(
      [reset, pin, disclosure].map(action => action.boundingBox())
    );
    const panel = await bar.boundingBox();
    const inlineGrid = await controls.boundingBox();
    assert.ok(resetBox.x < pinBox.x && pinBox.x < disclosureBox.x);
    assert.equal((await summary.boundingBox()).height, 32);
    assert.deepEqual([resetBox.height, pinBox.height, disclosureBox.height], [32, 32, 32]);
    assert.equal(pinBox.width, 32);
    if (width === 320) {
      assert.equal(resetBox.width, 32);
      assert.equal(disclosureBox.width, 32);
      assert.equal(await show.innerText(), '');
    }
    const applied = hash(page);

    const scrollPastFilters = () => bar.evaluate(el => {
      window.scrollBy({ top: el.getBoundingClientRect().bottom + 120, behavior: 'instant' });
    });
    const waitForSummaryToScrollAway = () => page.waitForFunction(() =>
      document.querySelector('.filter-summary').getBoundingClientRect().bottom < 0
    );
    const naturalPinTop = await pin.evaluate(el => el.getBoundingClientRect().top + window.scrollY);

    await scrollPastFilters();
    await page.waitForFunction(() => {
      const row = document.querySelector('.filter-summary').getBoundingClientRect();
      const editor = document.querySelector('.filter-editor');
      return editor.inert && row.top > 0 && row.bottom < innerHeight / 4 &&
        row.left >= -1 && row.right <= innerWidth + 1;
    });

    await show.waitFor();
    const surface = bar.locator('.filter-surface');
    const floating = await surface.evaluate(el => {
      const { top, bottom, left, width } = el.getBoundingClientRect();
      const { backdropFilter, backgroundColor } = getComputedStyle(el);
      const above = document.elementFromPoint(left + width / 2, top / 2);
      return { top, bottom, left, width, gapClear: !el.contains(above), backdropFilter, backgroundColor };
    });
    const overhang = width === 320 ? 4 : 8;
    assert.equal(floating.left, panel.x - overhang);
    assert.equal(floating.width, panel.width + 2 * overhang);
    assert.equal(floating.bottom - floating.top, 54);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.ok(floating.gapClear, 'the gap above the panel leaves the page exposed');
    const alpha = Number(floating.backgroundColor.match(/(?:\/|rgba\([^)]*,)\s*([\d.]+)\)$/)?.[1]);
    assert.ok(alpha > 0 && alpha < 1, floating.backgroundColor);
    assert.ok(Number.parseFloat(floating.backdropFilter.match(/blur\(([^)]+)\)/)?.[1]) > 0);
    const [floatingResetBox, floatingPinBox, showBox] = await Promise.all(
      [reset, pin, show].map(action => action.boundingBox())
    );
    assert.deepEqual([floatingResetBox.height, floatingPinBox.height, showBox.height], [32, 32, 32]);
    assert.equal(floatingPinBox.width, 32);
    assert.equal(showBox.x + showBox.width, disclosureBox.x + disclosureBox.width);
    assert.ok(showBox.y >= floating.top && showBox.y + showBox.height <= floating.bottom);
    await summary.locator('.filter-summary-values').getByText('Picked', { exact: true }).waitFor();
    assert.ok(await summary.evaluate(el => el.scrollWidth <= el.clientWidth));
    if (width === 320) {
      assert.deepEqual([floatingResetBox.width, showBox.width], [32, 32]);
    }

    // Near the changeover the pin follows the page until it reaches its floating position.
    const floatingPinTop = floatingPinBox.y;
    const changeover = naturalPinTop - floatingPinTop;
    const pinElement = await pin.elementHandle();
    for (const offset of [-4, 4]) {
      await page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), changeover + offset);
      await page.waitForFunction(({ pin, expected }) =>
        Math.abs(pin.getBoundingClientRect().top - expected) <= 1,
      { pin: pinElement, expected: floatingPinTop + Math.max(0, -offset) });
    }
    await scrollPastFilters();
    await show.waitFor();
    const scrollY = await page.evaluate(() => window.scrollY);
    const chartTop = () => page.locator('.kpi-value').first().evaluate(el => el.getBoundingClientRect().top);
    const before = await chartTop();
    if (width === 320) await show.tap();
    else await show.press('Enter');
    await hide.waitFor();
    const dates = button(controls, 'Dates: All dates');
    await dates.waitFor();
    assert.equal(await controls.locator('.sfd-box:visible').count(), 10);
    const grid = await controls.boundingBox();
    const openSurface = await surface.boundingBox();
    assert.deepEqual([openSurface.x, openSurface.y, openSurface.width], [floating.left, floating.top, floating.width]);
    assert.ok(openSurface.height > floating.bottom - floating.top);
    assert.deepEqual([grid.x, grid.width], [inlineGrid.x, inlineGrid.width]);
    assert.ok(grid.y >= floating.bottom - 1 && grid.y + grid.height <= 700);
    assert.equal((await pin.boundingBox()).y, floatingPinTop);
    assert.equal(await chartTop(), before);
    assert.equal(await page.evaluate(() => window.scrollY), scrollY);
    assert.equal(hash(page), applied);

    if (width === 320) {
      await button(controls, 'Ratings & Tags: Picked').tap();
      const picker = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
      await button(picker, 'Clear filter').tap();
      await button(picker, 'Apply').tap();
      await total(page, '3,415');
      await button(controls, 'Ratings & Tags: All ratings & tags').and(page.locator(':focus')).waitFor();
      assert.equal(hash(page), '#/overview?sample=1');
      await hide.tap();
    } else {
      await page.keyboard.press('Tab');
      await dates.and(page.locator(':focus')).waitFor();
      await page.keyboard.press('Escape');
      await show.and(page.locator(':focus')).waitFor();
    }
    await show.waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), scrollY);
    await pin.click();
    assert.equal(await pin.getAttribute('aria-pressed'), 'false');
    await waitForSummaryToScrollAway();
    assert.equal(await page.evaluate(() => window.scrollY), scrollY);

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await scrollPastFilters();
    await waitForSummaryToScrollAway();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await pin.click();
    await page.mouse.move(1, 1);
    assert.equal(await pin.getAttribute('aria-pressed'), 'true');
    await scrollPastFilters();
    await bar.locator('.filter-summary[data-docked="true"]').waitFor();
  });
}

test('pinned filters animate a shared surface and cancel closing when the pointer returns', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 1440, height: 800 });
  await total(page, '3,415');
  const surface = page.locator('.filter-surface[data-docked="true"]');
  const row = surface.locator('.filter-summary');
  const disclosure = row.locator('.filter-disclosure');
  await page.mouse.move(1, 1);
  await page.evaluate(() => window.scrollTo({ top: 800, behavior: 'instant' }));
  await button(row, 'Show filters').waitFor();
  await page.clock.install();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));

  const probe = await surface.evaluateHandle(el => {
    const bounds = selector => {
      const { top, height } = el.querySelector(selector).getBoundingClientRect();
      return { top, height };
    };
    const layout = () => ({
      height: el.getBoundingClientRect().height,
      summary: {
        row: bounds('.filter-summary'),
        pin: bounds('.filter-pin'),
        disclosure: bounds('.filter-disclosure'),
      },
    });
    const resize = () => el.getAnimations({ subtree: true })
      .find(animation => animation.transitionProperty === 'grid-template-rows');
    // Pause at the first frame so test runner timing cannot skip a short transition.
    el.addEventListener('transitionrun', event => {
      if (event.propertyName === 'grid-template-rows') resize()?.pause();
    });
    return { layout, resize };
  });
  const readLayout = () => probe.evaluate(({ layout }) => layout());
  const measure = () => probe.evaluate(async ({ layout, resize }) => {
    const transition = resize();
    if (!transition) throw new Error('The pinned editor did not animate its height');
    transition.pause();
    await transition.ready;
    const duration = transition.effect.getTiming().duration;
    const frames = [0, 0.25, 0.5, 0.9].map(progress => {
      transition.currentTime = duration * progress;
      return layout();
    });
    transition.finish();
    return { frames, end: layout() };
  });
  const closed = await readLayout();
  const checkSummary = ({ frames, end }, phase) => {
    for (const layout of [...frames, end]) {
      assert.deepEqual(layout.summary, closed.summary, `the summary stays fixed while ${phase}`);
    }
  };
  await row.hover();
  await page.clock.fastForward(400);
  await button(row, 'Hide filters').waitFor();
  const opening = await measure();
  checkSummary(opening, 'opening');
  const openingHeight = opening.frames[2].height;
  assert.ok(closed.height < openingHeight && openingHeight < opening.end.height, 'the editor opens through a partial height');
  const [shadow, ...joins] = await surface.evaluate(el => [
    getComputedStyle(el).boxShadow,
    ...['.filter-summary', '.filter-editor-slot', '.filter-editor'].map(selector => {
      const style = getComputedStyle(el.querySelector(selector));
      return [style.backgroundColor, style.backdropFilter, style.boxShadow, style.borderBlockStartWidth, style.borderBlockEndWidth];
    }),
  ]);
  assert.notEqual(shadow, 'none');
  for (const join of joins) assert.deepEqual(join, ['rgba(0, 0, 0, 0)', 'none', 'none', '0px', '0px']);

  const closeDelay = 600;
  const leave = async () => {
    await page.mouse.move(1, 1);
    await page.clock.fastForward(closeDelay - 1);
    assert.equal(await disclosure.getAttribute('aria-expanded'), 'true', 'the editor stays open through the leave delay');
    assert.deepEqual(await readLayout(), opening.end);
  };
  await leave();
  await row.hover();
  await page.clock.fastForward(closeDelay);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true', 'returning cancels the pending close');
  assert.deepEqual(await readLayout(), opening.end);
  await leave();
  await page.clock.fastForward(1);
  await button(row, 'Show filters').waitFor();
  const closing = await measure();
  checkSummary(closing, 'closing');
  const closingHeight = closing.frames[2].height;
  assert.ok(closing.end.height < closingHeight && closingHeight < opening.end.height, 'the editor closes through a partial height');
  assert.deepEqual(closing.end, closed);

  await disclosure.press('Enter');
  assert.deepEqual(await measure(), opening, 'Show uses the hover opening animation');
  await disclosure.press('Enter');
  assert.deepEqual(await measure(), closing, 'Hide uses the hover closing animation');
  await disclosure.and(page.locator(':focus')).waitFor();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await row.hover();
  await page.clock.fastForward(400);
  await button(row, 'Hide filters').waitFor();
  assert.equal(await surface.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  assert.deepEqual(await readLayout(), opening.end);
  await page.mouse.move(1, 1);
  await page.clock.fastForward(closeDelay);
  await button(row, 'Show filters').waitFor();
  assert.equal(await surface.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  assert.deepEqual(await readLayout(), closed);
});

for (const width of [1440, 390]) {
  test(`inline filter disclosure animates both ways at ${width}px`, async t => {
    const page = await start(t, '#/overview?sample=1&cam.exclude=MissingCamera', { hasTouch: width === 390 });
    await page.setViewportSize({ width, height: 800 });
    const bar = page.getByRole('search', { name: 'Catalog filters' });
    await bar.getByText(/These camera exclusions have no effect/).waitFor();
    const toggle = () => bar.evaluate(async el => {
      const disclosure = el.querySelector('.filter-disclosure');
      const summary = el.querySelector('.filter-summary');
      const surface = el.querySelector('.filter-surface');
      const slot = el.querySelector('.filter-editor-slot');
      const editor = el.querySelector('.filter-editor');
      const controls = el.querySelector('.filter-controls');
      const read = () => ({
        height: el.getBoundingClientRect().height,
        summaryTop: summary.getBoundingClientRect().top,
      });
      const start = read();
      disclosure.focus({ preventScroll: true });
      disclosure.click();
      await Promise.resolve();
      const available = !controls.inert && getComputedStyle(controls).visibility === 'visible';
      await new Promise(requestAnimationFrame);
      const animations = surface.getAnimations({ subtree: true });
      const slide = animations.find(animation => animation.effect.target === slot ||
        (animation.effect.target === editor && animation.transitionProperty === 'grid-template-rows'));
      let middle;
      if (slide) {
        for (const animation of animations) animation.pause();
        await Promise.all(animations.map(animation => animation.ready));
        for (const animation of animations) animation.currentTime = animation.effect.getTiming().duration / 2;
        middle = read();
        for (const animation of animations) animation.finish();
        await new Promise(requestAnimationFrame);
      }
      return {
        start,
        middle,
        end: read(),
        available,
        expanded: disclosure.getAttribute('aria-expanded') === 'true',
        focused: document.activeElement === disclosure,
        visible: [...controls.querySelectorAll('.sfd-field')].filter(field =>
          field.getClientRects().length && getComputedStyle(field).visibility === 'visible'
        ).length,
        scrollY: window.scrollY,
      };
    });
    const initialExpanded = width !== 390;
    for (const expanded of [!initialExpanded, initialExpanded]) {
      const { start, middle, end, visible, scrollY, ...state } = await toggle();
      assert.ok(middle, 'the inline picker track animates');
      for (const key of ['height', 'summaryTop']) {
        assert.ok(expanded ? start[key] < middle[key] && middle[key] < end[key]
          : end[key] < middle[key] && middle[key] < start[key], JSON.stringify({ key, start, middle, end }));
      }
      assert.deepEqual(state, { expanded, focused: true, available: expanded || width === 390 });
      assert.equal(visible, expanded ? 10 : width === 390 ? 1 : 0);
      assert.equal(scrollY, 0);
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const expanded of [!initialExpanded, initialExpanded]) {
      const result = await toggle();
      assert.equal(result.middle, undefined);
      assert.equal(result.expanded, expanded);
      assert.equal(result.focused, true);
      assert.equal(result.visible, expanded ? 10 : width === 390 ? 1 : 0);
    }
    await bar.getByText(/These camera exclusions have no effect/).waitFor();
  });
}

test('pinned filters open on hover and let the pointer reach the picker without losing the chart', async t => {
  const page = await start(t, '#/overview?sample=1&fl35=50%E2%80%9369+mm&pick=picked');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  await button(bar, 'Lens Specs: 50–69 mm equiv.').waitFor();
  const row = bar.locator('.filter-summary');
  const pin = button(bar, 'Pin filter summary');
  const naturalPinTop = (await pin.boundingBox()).y;
  const rating = button(bar, 'Ratings & Tags: All ratings & tags');
  const pickedRating = button(bar, 'Ratings & Tags: Picked');
  const picker = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  const show = button(bar, 'Show filters');
  await page.mouse.move(1, 1);
  await page.evaluate(() => window.scrollTo(0, 800));
  await show.waitFor();
  const scrollY = await page.evaluate(() => window.scrollY);
  const cardTop = () => page.locator('main .card').first().evaluate(el => el.getBoundingClientRect().top);
  const before = await cardTop();
  await row.hover();
  await pickedRating.waitFor();
  await page.mouse.move(1, 1);
  await show.waitFor();
  await pickedRating.waitFor({ state: 'hidden' });
  await row.hover();
  await button(bar, 'Reset ratings & tags filter').click();
  await rating.waitFor();
  assert.doesNotMatch(hash(page), /pick=/);
  await page.mouse.move(1, 1);
  await show.waitFor();
  await rating.waitFor({ state: 'hidden' });
  await row.hover();
  await button(bar, 'Reset lens specs filter').click();
  await total(page, '3,415');
  assert.equal(hash(page), '#/overview?sample=1');
  assert.equal(await cardTop(), before, 'clearing the final filter keeps the chart in place');
  await row.hover();
  await rating.click();
  const picked = picker.getByRole('checkbox', { name: /^Picked/ });
  await picker.waitFor();
  // Cross the gap between the bar and the picker before choosing a value.
  await page.mouse.move(1, 1);
  await picked.check();
  assert.doesNotMatch(hash(page), /pick=/);
  const apply = button(picker, 'Apply');
  await apply.hover();
  assert.equal(await bar.evaluate(el => el.matches(':hover')), false);
  await apply.click();
  await row.locator('.filter-summary-values').getByText('Picked', { exact: true }).waitFor();
  assert.match(hash(page), /pick=picked/);
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);

  await show.waitFor();
  await pickedRating.waitFor({ state: 'hidden' });
  assert.equal(await cardTop(), before);
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  // On the way back, the shorter grid must not pin the summary a second time.
  const floatingPinTop = (await pin.boundingBox()).y;
  await page.evaluate(top => window.scrollTo(0, top), naturalPinTop - floatingPinTop - 4);
  await button(bar, 'Hide filters').waitFor();
  assert.ok(Math.abs((await pin.boundingBox()).y - floatingPinTop - 4) <= 1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await button(bar, 'Hide filters').waitFor();
  await button(bar, 'Ratings & Tags: Picked').waitFor();
});

test('hidden pinned filters ignore hover and open on demand without changing the inline layout', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const show = button(bar, 'Show filters');
  const hide = button(bar, 'Hide filters');
  const rating = button(bar, 'Ratings & Tags: All ratings & tags');
  await hide.click();
  await page.evaluate(() => window.scrollTo(0, 800));
  const row = bar.locator('.filter-summary[data-docked="true"]');
  await row.waitFor();
  // Wait past hover intent, even on a fast browser.
  await page.clock.install();
  await row.hover();
  await page.clock.fastForward(500);
  assert.equal(await show.getAttribute('aria-expanded'), 'false');
  assert.ok(await rating.isHidden());
  const scrollY = await page.evaluate(() => window.scrollY);
  await show.click();
  await rating.click();
  const picker = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  await picker.waitFor();
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  await rating.and(page.locator(':focus')).waitFor();
  await hide.click();
  await show.waitFor();
  // An explicit Show filters stays open when the mouse moves away.
  await show.click();
  await page.mouse.move(1, 1);
  await hide.waitFor();
  await page.mouse.click(1, 1);
  await show.waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  await page.evaluate(() => window.scrollTo(0, 0));
  await row.waitFor({ state: 'hidden' });
  assert.equal(await show.getAttribute('aria-expanded'), 'false');
  assert.ok(await rating.isHidden());
});

test('an explicit Hide keeps pinned filters closed until the mouse leaves the summary', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await total(page, '3,415');
  const row = page.locator('.filter-summary[data-docked="true"]');
  const disclosure = row.locator('.filter-disclosure');
  await page.evaluate(() => window.scrollTo({ top: 800, behavior: 'instant' }));
  await button(row, 'Show filters').waitFor();
  await page.clock.install();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));

  // Show by clicking the control, with the default expanded desktop layout.
  await disclosure.click();
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  await disclosure.click();
  await row.hover();
  await page.clock.fastForward(180);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');

  // The user can still use Show without leaving the summary first.
  await disclosure.click();
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  await disclosure.click();
  await page.mouse.move(1, 1);
  await row.hover();
  await page.clock.fastForward(180);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  await page.mouse.move(1, 1);
  await page.clock.fastForward(600);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
});

test('tabbing out of pinned filters leaves the next chart control unobscured', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 1024, height: 700 });
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  await page.mouse.move(1, 1);
  await page.evaluate(() => window.scrollTo(0, 500));
  const show = button(bar, 'Show filters');
  await show.press('Enter');
  await button(bar, 'Media: Photos only').focus();
  await page.keyboard.press('Tab');
  await show.waitFor();
  const next = page.locator('main :focus');
  assert.ok(await next.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return !el.closest('search') && el.contains(document.elementFromPoint(
      rect.left + rect.width / 2, rect.top + rect.height / 2
    ));
  }), 'the editor must yield focus and leave the chart control visible');
});

test('keyboard unpin continues at the visible chart without scrolling back to the filters', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.setViewportSize({ width: 1024, height: 700 });
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const pin = button(bar, 'Pin filter summary');
  const activity = page.getByRole('heading', { name: 'Shooting Activity: Year × Month' });
  await pin.focus();
  await activity.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await bar.locator('.filter-summary[data-docked="true"]').waitFor();
  const scrollY = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('Enter');
  await bar.locator('.filter-summary[data-docked="false"]').waitFor();
  const focused = page.locator('main .card :focus');
  await focused.waitFor();
  for (const step of ['unpin', 'Tab']) {
    if (step === 'Tab') await page.keyboard.press('Tab');
    const box = await focused.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 700, step);
    assert.equal(await page.evaluate(() => window.scrollY), scrollY, step);
  }
  assert.equal(await pin.getAttribute('aria-pressed'), 'false');

  // At high zoom only the plot fits. Its panel is a temporary focus target.
  await page.setViewportSize({ width: 1024, height: 240 });
  await pin.press('Enter');
  const card = page.locator('section.card').filter({ has: activity });
  await card.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top + 120));
  await bar.locator('.filter-summary[data-docked="true"]').waitFor();
  const plotY = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('Space');
  await card.and(page.locator(':focus')).waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), plotY);
  await page.keyboard.press('Tab');
  assert.equal(await card.getAttribute('tabindex'), null);
});

test('pinned filters follow jumps past a grid taller than the viewport', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 256 });
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  await button(bar, 'Show filters').tap();
  await page.evaluate(() => window.scrollTo(0, 800));
  await bar.locator('.filter-summary[data-docked="true"]').waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await bar.locator('.filter-summary[data-docked="false"]').waitFor();
  assert.ok((await bar.locator('.filter-summary').boundingBox()).y > 256);
  await page.evaluate(() => window.scrollTo(0, 800));
  await bar.locator('.filter-summary[data-docked="true"]').waitFor();
});

test('pinning preserves an open draft on scroll and supports reset with the grid hidden', async t => {
  const page = await start(t, '#/overview?sample=1&pick=picked');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const pin = button(bar, 'Pin filter summary');
  const show = button(bar, 'Show filters');
  const scrollPastPanel = () => bar.evaluate(el =>
    window.scrollBy(0, el.getBoundingClientRect().bottom + 80)
  );
  await button(bar, 'Media: Photos only').click();
  const dng = picker.getByRole('checkbox', { name: /^DNG / });
  await dng.check();
  await scrollPastPanel();
  await show.waitFor();
  await picker.waitFor({ state: 'hidden' });
  await show.and(page.locator(':focus')).waitFor();
  const scrollY = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('Enter');
  await picker.waitFor();
  assert.ok(await dng.isChecked());
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  await page.evaluate(() => window.scrollTo(0, 0));
  await bar.locator('.filter-summary[data-docked="false"]').waitFor();
  await picker.waitFor();
  assert.ok(await dng.isChecked());
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });

  await button(bar, 'Hide filters').click();
  await scrollPastPanel();
  const summary = bar.locator('.filter-summary');
  await page.waitForFunction(el => {
    const { top, bottom } = el.getBoundingClientRect();
    return top > 0 && bottom < innerHeight / 4;
  }, await summary.elementHandle());
  await button(bar, 'Reset all filters').click();
  await bar.getByText('No active filters', { exact: true }).waitFor();
  assert.equal(await pin.getAttribute('aria-pressed'), 'true');
  const rowBox = await summary.boundingBox();
  const showBox = await show.boundingBox();
  assert.ok(showBox.y >= rowBox.y && showBox.y + showBox.height <= rowBox.y + rowBox.height);
  assert.equal(hash(page), '#/overview?sample=1');
});

test('pinned filters keep a Media draft through a short phone viewport', async t => {
  const page = await start(t, '#/overview?sample=1&pick=picked&media=p,v', { hasTouch: true });
  const desktop = { width: 1280, height: 840 };
  const phone = { width: 390, height: 360 };
  await page.setViewportSize(desktop);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const row = bar.locator('.filter-summary[data-docked="true"]');
  const editor = bar.locator('.filter-editor[data-location="docked"]');
  const media = button(editor, 'Media: Photos + Videos');
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  const sheet = picker.and(page.locator('[aria-modal="true"]'));
  const copies = picker.getByRole('checkbox', { name: /^Include virtual copies/ });
  const clock = picker.getByRole('checkbox', { name: /^Include videos with possible clock resets/ });
  const dng = picker.getByRole('checkbox', { name: /^DNG / });
  const app = page.locator('#root');
  await button(bar, 'Media: Photos + Videos').waitFor();
  await page.mouse.move(1, 1);
  await page.evaluate(() => window.scrollTo({ top: 800, behavior: 'instant' }));
  await button(row, 'Show filters').press('Enter');
  await media.press('Enter');
  await copies.check();
  await clock.check();
  await dng.check();
  const applied = hash(page);
  const historyLength = await page.evaluate(() => history.length);

  await page.setViewportSize(phone);
  // On a touch screen the sheet itself takes focus to keep the keyboard closed.
  await sheet.and(page.locator(':focus')).waitFor();
  assert.ok(await app.evaluate(el => el.inert));
  assert.ok(await copies.isChecked());
  assert.ok(await clock.isChecked());
  assert.ok(await dng.isChecked());

  await page.setViewportSize(desktop);
  await picker.and(page.locator('.sfd-placement-bottom')).waitFor();
  await picker.locator(':focus').waitFor();
  assert.equal(await app.evaluate(el => el.inert), false);
  assert.ok(await copies.isChecked());
  assert.ok(await clock.isChecked());
  assert.ok(await dng.isChecked());
  const trigger = await media.boundingBox();
  const dialog = await picker.boundingBox();
  const gap = dialog.y - (trigger.y + trigger.height);
  assert.ok(gap >= 0 && gap <= 12 && dialog.x <= trigger.x && dialog.x + dialog.width > trigger.x,
    'the desktop picker returns to the Media trigger in the floating grid');
  await button(picker, 'Cancel').click();
  await picker.waitFor({ state: 'hidden' });

  await page.setViewportSize(phone);
  const scrollY = await page.evaluate(() => window.scrollY);
  assert.ok(await editor.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop > 0;
  }), 'the last row is reachable by scrolling the floating editor');
  await media.tap();
  await sheet.waitFor();
  await page.touchscreen.tap(2, 2);
  await sheet.waitFor({ state: 'hidden' });
  await media.and(page.locator(':focus')).waitFor();
  await button(row, 'Hide filters').waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  assert.equal(hash(page), applied);
  assert.equal(await page.evaluate(() => history.length), historyLength);
});

test('phone filters keep a draft anchored when resizing to a collapsed desktop', async t => {
  const page = await start(t, '#/overview?sample=1&pick=picked&media=p,v');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const media = button(bar, 'Media: Photos + Videos');
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  await media.waitFor();
  const applied = hash(page);
  await button(bar, 'Hide filters').click();
  await page.setViewportSize({ width: 390, height: 844 });
  // The desktop controls may still be fading out while the phone layout loads.
  await bar.locator('.filter-controls[data-mode="compact"]').waitFor();
  await button(bar, 'Show filters').waitFor();
  await media.press('Enter');
  await picker.locator(':focus').waitFor();
  const dng = picker.getByRole('checkbox', { name: /^DNG / });
  await dng.check();

  await page.setViewportSize({ width: 1024, height: 844 });
  await button(bar, 'Hide filters').waitFor();
  await picker.locator(':focus').waitFor();
  assert.ok(await dng.isChecked());
  const trigger = await media.boundingBox();
  const dialog = await picker.boundingBox();
  assert.ok(dialog.y >= trigger.y + trigger.height && dialog.x + dialog.width >= trigger.x,
    'the picker follows Media to the last column of the second row');

  // Keyboard activation outside the picker must dismiss the draft like a pointer click.
  await button(bar, 'Hide filters').press('Enter');
  await picker.waitFor({ state: 'hidden' });
  const show = button(bar, 'Show filters');
  await show.and(page.locator(':focus')).waitFor();
  assert.equal(hash(page), applied);
  await show.press('Enter');
  await media.press('Enter');
  await picker.locator(':focus').waitFor();
  assert.equal(await dng.isChecked(), false);
});

test('phone filters preserve the draft, active order, focus and history', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  const phone = { width: 390, height: 844 };
  await page.setViewportSize(phone);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const disclosure = bar.locator('.filter-disclosure');
  const focus = page.locator(':focus');
  const reset = button(bar, 'Reset all filters');
  const visibleGroups = () => bar.locator('.sfd-box:visible').evaluateAll(
    boxes => boxes.map(box => box.dataset.filterId)
  );
  await disclosure.waitFor();
  assert.deepEqual(await visibleGroups(), ['years', 'camera']);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
  assert.equal(await reset.getAttribute('aria-disabled'), 'true');
  const initialResetBox = await reset.boundingBox();

  await disclosure.press('Enter');
  const allGroups = await visibleGroups();
  assert.deepEqual(allGroups, [
    'years', 'camera-specs', 'camera', 'lens-specs', 'lens',
    'exposure', 'location', 'rating', 'edits', 'media',
  ]);
  const hide = bar.getByRole('button', { name: 'Hide filters', exact: true, expanded: true });
  for (const [width, visibleLabel] of [[440, 'Hide'], [320, '']]) {
    await page.setViewportSize({ ...phone, width });
    await hide.and(focus).waitFor();
    assert.equal(await hide.innerText(), visibleLabel, String(width));
    assert.ok(await hide.locator('svg[aria-hidden="true"]').isVisible(), String(width));
    const target = await hide.boundingBox();
    assert.ok(target.width >= 32 && target.height >= 32, String(width));
  }
  await page.setViewportSize(phone);
  await hide.and(focus).waitFor();
  assert.equal(await bar.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  const ratings = page.getByRole('dialog', { name: 'Ratings & Tags filter' });
  const rating = summary => button(bar, 'Ratings & Tags: ' + summary);
  await rating('All ratings & tags').tap();
  await ratings.getByRole('checkbox', { name: /^Picked/ }).check();
  assert.equal(await bar.locator('.filter-bar-count').count(), 0);
  assert.doesNotMatch(hash(page), /pick=/);
  await button(ratings, 'Apply').tap();
  await rating('Picked').and(focus).waitFor();
  assert.match(hash(page), /pick=picked/);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await visibleGroups(), allGroups);
  assert.equal(await bar.locator('.filter-bar-count').textContent(), '1 active');

  await disclosure.press('Enter');
  assert.deepEqual(await visibleGroups(), ['rating']);
  assert.deepEqual(await reset.boundingBox(), initialResetBox);
  await rating('Picked').press('Enter');
  await button(ratings, 'Clear filter').click();
  await button(ratings, 'Apply').press('Enter');
  await disclosure.and(focus).waitFor();
  assert.deepEqual(await visibleGroups(), ['years', 'camera']);

  await page.goBack();
  await rating('Picked').focus();
  assert.deepEqual(await visibleGroups(), ['rating']);
  await page.goForward();
  await button(bar, 'Dates: All dates').waitFor();
  await disclosure.and(focus).waitFor();
  assert.deepEqual(await visibleGroups(), ['years', 'camera']);
  await page.goBack();
  await rating('Picked').waitFor();

  await disclosure.tap();
  const expandedResetBox = await reset.boundingBox();
  await reset.press('Enter');
  await reset.and(focus).waitFor();
  assert.equal(await reset.getAttribute('aria-disabled'), 'true');
  assert.deepEqual(await reset.boundingBox(), expandedResetBox);
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await visibleGroups(), allGroups);
  await disclosure.press('Enter');
  assert.deepEqual(await visibleGroups(), ['years', 'camera']);
});

test('phone filters count multiple ranges across Exposure as one group', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const disclosure = bar.locator('.filter-disclosure');
  const picker = page.getByRole('dialog', { name: 'Exposure filter' });
  const facets = [
    { name: 'ISO', param: 'iso', ranges: [['250–400', 101], ['500–800', 45]] },
    { name: 'Shot Aperture', param: 'ap', ranges: [['f/4.5–5.6', 74], ['f/6.3–8.0', 72]] },
    { name: 'Shutter Speed', param: 'shutter', ranges: [['>1/500–1/125s', 88], ['>1/125–1/30s', 58]] },
  ];
  await disclosure.tap();
  await button(bar, 'Exposure: All exposures').tap();
  for (const { name, ranges } of facets) {
    const group = exposureGroup(picker, name);
    for (const [range] of ranges) await countedCheckbox(group, range).check();
  }
  for (const { name, ranges } of facets) {
    const group = exposureGroup(picker, name);
    for (const [range, count] of ranges) {
      await group.getByRole('checkbox', {
        name: range + ' ' + count, exact: true, checked: true,
      }).waitFor();
    }
  }
  await picker.getByText('146 matching', { exact: true }).waitFor();
  assert.equal(hash(page), '#/overview?sample=1');
  await button(picker, 'Apply').tap();
  await total(page, '146');
  const params = new URLSearchParams(hash(page).split('?')[1]);
  for (const { param, ranges } of facets) {
    assert.equal(params.get(param), ranges.map(([range]) => range).sort().join(','));
  }
  assert.equal(await disclosure.getAttribute('aria-expanded'), 'true');
  await disclosure.tap();
  assert.equal(await bar.locator('.filter-bar-count').textContent(), '1 active');
  assert.equal(await bar.locator('.sfd-box:visible').getAttribute('data-filter-id'), 'exposure');
  assert.equal(await bar.locator('.chip').count(), 0);
  await button(bar,
    'Exposure: ISO 250–400, 500–800 · f/4.5–5.6, f/6.3–8.0 · >1/500–1/125s, >1/125–1/30s'
  ).tap();
  await button(picker, 'Clear filter').tap();
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
  await button(picker, 'Apply').tap();
  await total(page, '3,415');
  await disclosure.and(page.locator(':focus')).waitFor();
  await button(bar, 'Camera Models: All cameras').waitFor();
});

test('phone filters keep exclusions, empty matches and chart selections visible', async t => {
  const keyword = 'LongKeyword'.repeat(15);
  const camera = 'LongCameraModel'.repeat(10);
  const query = new URLSearchParams({
    sample: '1',
    'cam.exclude': camera,
    none: 'ltype',
    pick: 'picked',
    media: 'all',
    resets: '1',
    kw: keyword,
  });
  const page = await start(t, '#/overview?' + query.toString());
  await page.setViewportSize({ width: 320, height: 844 });
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const labels = () => bar.locator('.sfd-box:visible').evaluateAll(boxes => boxes.map(box => box.dataset.filterId));
  await bar.getByText('4 active', { exact: true }).waitFor();
  assert.deepEqual(await labels(), ['camera', 'lens-specs', 'rating', 'media']);
  await button(bar, 'Camera Models: All cameras · 1 excluded').waitFor();
  await button(bar, 'Lens Specs: No specs (0)').waitFor();
  await button(bar, 'Ratings & Tags: Picked · Keyword: ' + keyword).waitFor();
  const media = button(bar, 'Media: Photos + Videos · Virtual copies · Clock resets');
  await media.waitFor();
  assert.match(await media.getAttribute('title'), /Photos \+ Videos · Virtual copies · Clock resets/);
  assert.equal(await bar.locator('.chip').count(), 0);
  await button(bar, 'Camera Models: All cameras · 1 excluded').press('Enter');
  const gear = page.getByRole('dialog', { name: 'Camera Models filter' });
  await button(gear, 'Undo exclusion of ' + camera + ' (unavailable)').waitFor();
  await page.keyboard.press('Escape');
  await bar.getByText(/These camera exclusions have no effect/).waitFor();
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth), `Filter bar overflows at ${width}px`);
    assert.ok(await media.locator('.sfd-trigger-label').evaluate(
      el => el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).textOverflow === 'ellipsis'
    ), 'Overflowing Media selection has no ellipsis at ' + width);
  }

  await page.evaluate(() => { location.hash = '#/overview?sample=1&media=p,v'; });
  const originals = button(bar, 'Media: Photos + Videos');
  await originals.waitFor();
  assert.ok(await originals.locator('.sfd-trigger-label').evaluate(
    el => el.scrollWidth <= el.clientWidth + 1
  ), 'The default Photos + Videos label should fit at 320px');

  await page.evaluate(model => {
    location.hash = '#/overview?' + new URLSearchParams({ sample: '1', cam: model });
  }, camera);
  const longTrigger = button(bar, 'Camera Models: ' + camera);
  await longTrigger.waitFor();
  assert.equal(await longTrigger.locator('.sfd-trigger-label').evaluate(
    el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'
  ), true);
  await longTrigger.press('Enter');
  await page.getByRole('dialog', { name: 'Camera Models filter' }).getByText(camera).waitFor();
  await page.keyboard.press('Escape');
  await longTrigger.and(page.locator(':focus')).waitFor();

  await page.evaluate(() => { location.hash = '#/overview?sample=1&media=p,vc&invdate=1'; });
  const photosWithCopies = button(bar, 'Media: Photos only · Virtual copies · Invalid dates');
  await photosWithCopies.waitFor();
  assert.deepEqual(await labels(), ['media']);
  assert.equal(await button(bar, 'Reset all filters').getAttribute('aria-disabled'), 'false');
  await photosWithCopies.press('Enter');
  const picker = page.getByRole('dialog', { name: 'Media filter' });
  await picker.getByRole('checkbox', { name: /^Include virtual copies/, checked: true }).uncheck();
  await button(picker, 'Apply').press('Enter');
  const withInvalidDates = button(bar, 'Media: Invalid dates');
  await withInvalidDates.and(page.locator(':focus')).waitFor();
  assert.deepEqual(await labels(), ['media']);
  assert.equal(hash(page), '#/overview?sample=1&invdate=1');
  await withInvalidDates.press('Enter');
  await picker.getByRole('checkbox', { name: /^Include invalid dates/, checked: true }).uncheck();
  await button(picker, 'Apply').press('Enter');
  await button(bar, 'Show filters').and(page.locator(':focus')).waitFor();
  assert.deepEqual(await labels(), ['years', 'camera']);
  assert.equal(hash(page), '#/overview?sample=1');
});

test('a lens class and a covered band have different labels, totals and links', async t => {
  const band = 'Wide (24–<35mm)';
  for (const [param, prefix, count] of [['lfocal', 'Class', '329'], ['lcov', 'Covers', '1,256']]) {
    const page = await start(t, '#/overview?sample=1&' + param + '=' + encodeURIComponent(band));
    await page.setViewportSize({ width: 390, height: 850 });
    await total(page, count);
    const trigger = button(page, 'Lens Specs: ' + prefix + ' ' + band);
    assert.equal(await trigger.locator('.sfd-field-label').innerText(), 'Lens Specs');
    assert.equal(await trigger.locator('.sfd-trigger-label').innerText(), prefix + ' ' + band);
    await trigger.press('Enter');
    await page.getByText('Primary Focal Class (35mm equiv.)', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await button(page, 'Reset lens specs filter').click();
    await total(page, '3,415');
    assert.doesNotMatch(hash(page), /lfocal=|lcov=/);
  }
});

test('Lens Specs edits 35mm ranges and clears an actual focal length independently', async t => {
  const range = '50–69 mm';
  const params = new URLSearchParams({ sample: '1', fl: range, fl35: range });
  const page = await start(t, '#/overview?' + params);
  const picker = page.getByRole('dialog', { name: 'Lens Specs filter' });
  const ranges = picker.getByRole('group', { name: 'Primary Focal Class (35mm equiv.)' });
  const actual = picker.getByRole('group', { name: 'Actual Focal Length' });
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  await button(bar, 'Lens Specs: 50–69 mm equiv. · Actual 50–69 mm').click();
  await countedCheckbox(ranges, range).waitFor();
  assert.equal(await countedCheckbox(ranges, range).isChecked(), true);
  await actual.getByRole('checkbox', { name: range, exact: true }).uncheck();
  await countedCheckbox(ranges, '35–49 mm').check();
  await button(picker, 'Apply').click();
  await button(bar, 'Lens Specs: 2 equiv. ranges').waitFor();
  const applied = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(applied.get('fl'), null);
  assert.equal(applied.get('fl35'), '35–49 mm,50–69 mm');
  assert.equal(await bar.locator('.chip').count(), 0);
  await button(bar, 'Lens Specs: 2 equiv. ranges').click();
  await ranges.waitFor();
  assert.equal(await actual.count(), 0);
});

for (const [name, heading, heatmap] of [
  ['focal length chart', /by Focal Length \(35mm\)$/, false],
  ['focal length heatmap', /^Focal Length \(35mm\) × Aperture Heatmap$/, true],
]) {
  test(`Gear ${name} applies its 35mm range in Lens Specs`, async t => {
    const page = await start(t, '#/gear?sample=1');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 920 });
    const plot = page.locator('section.card')
      .filter({ has: page.getByRole('heading', { name: heading }) })
      .locator('.chart-host');
    await plot.scrollIntoViewIfNeeded();
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    const host = await plot.elementHandle();
    const hit = await page.waitForFunction(({ host, core: { echarts }, heatmap }) => {
      const chart = echarts.getInstanceByDom(host);
      const option = chart?.getOption();
      const data = option?.series?.[0]?.data;
      if (!data?.length || host.style.opacity !== '1' || !chart.getZr().animation.isFinished()) return false;

      let column, row, count;
      if (heatmap) {
        const cells = data.map(item => item.value ?? item);
        [column, row, count] = cells.reduce((largest, cell) => cell[2] > largest[2] ? cell : largest);
      } else {
        count = Math.max(...data);
        column = data.indexOf(count);
        row = count / 2;
      }
      if (!(count > 0)) return false;
      const [x, y] = chart.convertToPixel({ gridIndex: 0 }, [column, row]);
      return {
        x, y, count,
        focalLength: option.xAxis[0].data[column],
        aperture: heatmap ? option.yAxis[0].data[row] : null,
      };
    }, { host, core, heatmap });
    const { x, y, count, focalLength, aperture } = await hit.jsonValue();
    await hit.dispose();
    await host.dispose();
    await core.dispose();

    await plot.click({ position: { x, y } });
    const filters = urlHash => new URLSearchParams(urlHash.split('?')[1]);
    await page.waitForURL(url => filters(url.hash).get('fl35') === focalLength);
    assert.equal(filters(hash(page)).get('ap'), aperture);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    const bar = page.getByRole('search', { name: 'Catalog filters' });
    const countLabel = count.toLocaleString('en-US');
    await bar.locator('.filter-summary-count').getByText(new RegExp(`^${countLabel} of `)).waitFor();
    await button(bar, `Lens Specs: ${focalLength} equiv.`).click();
    const lens = page.getByRole('dialog', { name: 'Lens Specs filter' });
    await lens.getByRole('checkbox', {
      name: `${focalLength} ${countLabel}`, exact: true, checked: true,
    }).waitFor();
    await button(lens, 'Cancel').click();

    if (heatmap) {
      const exposure = page.getByRole('dialog', { name: 'Exposure filter' });
      await button(bar, `Exposure: ${aperture}`).click();
      const selected = countedCheckbox(exposureGroup(exposure, 'Shot Aperture'), aperture);
      await selected.waitFor();
      assert.equal(await selected.isChecked(), true);
      await button(exposure, 'Cancel').click();

      await button(bar, 'Reset lens specs filter').click();
      await page.waitForURL(url => !filters(url.hash).has('fl35'));
      assert.equal(filters(hash(page)).get('ap'), aperture);
    }
  });
}

test('an open Edits picker keeps its count across unrelated renders', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const picker = page.getByRole('dialog', { name: 'Edits filter' });
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine.queryFilterCount.bind(duckdbEngine);
    window.editsDraftReads = 0;
    duckdbEngine.queryFilterCount = (...args) => {
      window.editsDraftReads++;
      return query(...args);
    };
  });
  await button(bar, 'Edits: All edits').click();
  await picker.getByText('3,415 matching', { exact: true }).waitFor();
  await page.evaluate(() => {
    const key = 'lrstat.workspace.v1';
    const oldValue = localStorage.getItem(key);
    const newValue = JSON.stringify({ ...JSON.parse(oldValue), theme: 'dark' });
    localStorage.setItem(key, newValue);
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue }));
  });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.locator('html').evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const reads = () => page.evaluate(() => window.editsDraftReads);
  assert.equal(await reads(), 1, 'a theme update keeps the existing count for the open draft');

  const hdr = picker.getByRole('checkbox', { name: /^HDR Edit/ });
  const count = (await hdr.locator('..').locator('.sfd-count').innerText()).trim();
  await hdr.check();
  await picker.getByText(count + ' matching', { exact: true }).waitFor();
  assert.equal(await reads(), 2, 'a different draft runs a fresh count');
});

test('Edit style keeps legacy single selections editable and intersects styles', async t => {
  const url = '#/overview?sample=1&feat=hdr_edit';
  const page = await start(t, url);
  const bar = page.getByRole('search', { name: 'Catalog filters' });
  const picker = page.getByRole('dialog', { name: 'Edits filter' });
  const style = picker.getByRole('group', { name: 'Edit style' });
  const hdr = style.getByRole('checkbox', { name: /^HDR Edit/ });
  const bw = style.getByRole('checkbox', { name: /^B&W/ });
  const trigger = button(bar, 'Edits: HDR Edit');
  await trigger.click();
  assert.equal(await picker.getByRole('checkbox', { name: /^HDR Edit/ }).count(), 1);
  assert.equal(await hdr.isChecked(), true);
  await button(picker, 'Apply').click();
  assert.equal(hash(page), url);

  await trigger.click();
  await countedCheckbox(style, 'B&W').waitFor();
  const count = (await bw.locator('..').locator('.sfd-count').innerText()).trim();
  await bw.check();
  await picker.getByText(count + ' matching', { exact: true }).waitFor();
  await button(picker, 'Apply').click();
  const applied = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(applied.get('feat'), 'hdr_edit');
  assert.equal(applied.get('bw'), '1');
  await total(page, count);
  assert.equal(await bar.locator('.chip').count(), 0);

  await button(bar, 'Edits: HDR Edit · B&W').click();
  await hdr.uncheck();
  await button(picker, 'Apply').click();
  await button(bar, 'Edits: B&W').waitFor();
  assert.equal(hash(page), '#/overview?sample=1&bw=1');
});

for (const width of [320, 1440]) {
  test(`Edit Types groups preserve shared selections and search at ${width}px`, async t => {
    const page = await start(t, '#/overview?sample=1', { hasTouch: width === 320 });
    await page.setViewportSize({ width, height: 840 });
    await total(page, '3,415');
    if (width === 320) await button(page, 'Show filters').tap();
    await button(page, 'Edits: All edits').click();
    const picker = page.getByRole('dialog', { name: 'Edits filter' });
    const types = picker.getByRole('group', { name: 'Edit Types', exact: true });
    const basic = types.getByRole('group', { name: 'Basic (Global)', exact: true });
    const local = types.getByRole('group', { name: 'Local Adjustments', exact: true });
    const basicDisclosure = button(basic, 'Basic (Global)');
    const localDisclosure = button(local, 'Local Adjustments');
    const globalExposure = basic.getByRole('checkbox', { name: /^Global Exposure(?: |$)/ });
    const localExposure = local.getByRole('checkbox', { name: /^Local Exposure(?: |$)/ });
    const search = picker.getByRole('textbox', { name: 'Search edits options' });
    assert.equal(await basicDisclosure.getAttribute('aria-expanded'), 'true');
    assert.equal(await localDisclosure.getAttribute('aria-expanded'), 'false');
    assert.equal(await localExposure.count(), 0);
    await globalExposure.check();
    await basicDisclosure.click();
    assert.equal(await basicDisclosure.locator('.sfd-count').innerText(), 'Exposure');

    await search.fill('exposure');
    await localExposure.waitFor();
    assert.equal(await local.getByText('Exposure', { exact: true }).isVisible(), true);
    assert.equal(await globalExposure.isChecked(), true);
    await button(types, 'Select shown').click();
    assert.equal(await localExposure.isChecked(), true);
    await search.fill('Local Exposure');
    assert.equal(await globalExposure.count(), 0);
    await button(types, 'Deselect shown').click();
    assert.equal(await localExposure.isChecked(), false);
    await localExposure.check();
    await button(picker, 'Clear search').click();
    for (const disclosure of [basicDisclosure, localDisclosure]) {
      assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
      assert.equal(await disclosure.locator('.sfd-count').innerText(), 'Exposure');
      assert.equal(await disclosure.locator('..').evaluate(el => el.classList.contains('is-active')), true);
    }
    assert.ok(await picker.locator('.sfd-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await button(picker, 'Apply').click();
    const applied = new URLSearchParams(hash(page).split('?')[1]);
    assert.equal(applied.get('feat'), 'global_exposure,local_exposure');

    await button(page, 'Edits: 2 edit types').click();
    await button(types, 'All edit types').click();
    await button(picker, 'Apply').click();
    await button(page, 'Edits: All edits').waitFor();
    assert.equal(hash(page), '#/overview?sample=1');
  });

  test(`Masks and AI Masks keep saved edit types independently editable at ${width}px`, async t => {
    const hasTouch = width === 320;
    const url = '#/overview?sample=1&feat=mask_brush,mask_sky';
    const page = await start(t, url, { hasTouch });
    await page.setViewportSize({ width, height: 840 });
    if (hasTouch) await button(page, 'Show filters').tap();
    const trigger = button(page, 'Edits: 2 edit types');
    if (hasTouch) await trigger.tap();
    else await trigger.click();

    const picker = page.getByRole('dialog', { name: 'Edits filter' });
    const masks = picker.getByRole('group', { name: 'Masks', exact: true });
    const aiMasks = picker.getByRole('group', { name: 'AI Masks', exact: true });
    const maskDisclosure = button(masks, 'Masks');
    const aiDisclosure = button(aiMasks, 'AI Masks');
    const brush = countedCheckbox(masks, 'Brush Mask');
    const sky = countedCheckbox(aiMasks, 'Sky Mask');
    assert.equal(await maskDisclosure.locator('.sfd-count').innerText(), 'Brush Mask');
    assert.equal(await aiDisclosure.locator('.sfd-count').innerText(), 'Sky Mask');
    await maskDisclosure.click();
    await aiDisclosure.click();
    await brush.waitFor();
    await sky.waitFor();
    assert.equal(await brush.isChecked(), true);
    assert.equal(await sky.isChecked(), true);
    assert.deepEqual(await masks.locator('.sfd-option-label').allTextContents(), [
      'Masks', 'Brush Mask', 'Linear Gradient Mask', 'Radial Gradient Mask', 'Color Range Mask',
      'Luminance Range Mask', 'Unknown Mask Type',
    ]);
    assert.deepEqual(await aiMasks.locator('.sfd-option-label').allTextContents(), [
      'AI Masks', 'Subject Mask', 'Sky Mask', 'Background Mask', 'Landscape Mask', 'People Mask', 'Objects Mask',
    ]);
    const brushCount = await brush.locator('..').locator('.sfd-count').innerText();
    const matching = picker.locator('.sfd-footer-meta');
    await matching.filter({ hasText: /\d matching/ }).waitFor();
    const eitherMaskCount = (await matching.innerText()).split(' ')[0];
    assert.ok(Number(eitherMaskCount.replaceAll(',', '')) > Number(brushCount.replaceAll(',', '')));
    await button(picker, 'Apply').click();
    assert.equal(hash(page), url);
    await total(page, eitherMaskCount);

    await trigger.click();
    const search = picker.getByRole('textbox', { name: 'Search edits options' });
    await search.fill('Sky Mask');
    assert.equal(await brush.count(), 0);
    await sky.uncheck();
    await picker.getByText(`${brushCount} matching`, { exact: true }).waitFor();
    await button(picker, 'Apply').click();
    await page.waitForURL('**/#/overview?sample=1&feat=mask_brush');
    await total(page, brushCount);
  });
}

test('phone Edits bulk disclosures collapse and expand nested groups without changing the draft', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 840 });
  await total(page, '3,415');
  await button(page, 'Show filters').tap();
  const trigger = button(page, 'Edits: All edits');
  await trigger.tap();
  const picker = page.getByRole('dialog', { name: 'Edits filter' });
  const types = picker.getByRole('group', { name: 'Edit Types', exact: true });
  const local = types.getByRole('group', { name: 'Local Adjustments', exact: true });
  const localDisclosure = button(local, 'Local Adjustments');
  const basic = types.getByRole('group', { name: 'Basic (Global)', exact: true });
  const exposure = basic.getByRole('checkbox', { name: /^Global Exposure(?: |$)/ });
  const body = picker.locator('.sfd-body');
  const bodySelector = '[role="dialog"][aria-label="Edits filter"]:not([hidden]) .sfd-body';
  const waitForScrollPosition = async position => {
    try {
      await page.waitForFunction(({ selector, position }) => {
        const body = document.querySelector(selector);
        const actions = body?.querySelector('.sfd-group-actions');
        if (!actions?.offsetHeight) return false;
        if (position === 'top') return body.scrollTop === 0;
        // A short, collapsed list can clamp the scroll that hides the action row.
        const offset = position === 'collapsed options'
          ? Math.min(actions.offsetHeight, body.scrollHeight - body.clientHeight) : actions.offsetHeight;
        return Math.abs(body.scrollTop - offset) <= 1;
      }, { selector: bodySelector, position });
    } catch (error) {
      const scroll = await page.evaluate(selector => {
        const body = document.querySelector(selector);
        return body && {
          top: body.scrollTop,
          toolbarHeight: body.querySelector('.sfd-group-actions')?.offsetHeight ?? null,
          maxScroll: body.scrollHeight - body.clientHeight,
        };
      }, bodySelector);
      throw new Error(`Edits filter did not scroll to ${position}: ${JSON.stringify(scroll)}`, { cause: error });
    }
  };
  await waitForScrollPosition('options');
  assert.equal(await localDisclosure.getAttribute('aria-expanded'), 'false');
  // Keep the checkbox near the bottom so one swipe reaches the actions even if Chrome combines touch moves.
  await exposure.evaluate(el => el.closest('label').scrollIntoView({ block: 'nearest', behavior: 'instant' }));
  await exposure.check();
  const count = picker.locator('.sfd-footer-meta');
  await count.filter({ hasText: /\d matching/ }).waitFor();
  const matching = await count.innerText();

  // Swipe the length of the sheet without leaving its scrollable body.
  const { x, y, width, height } = await body.boundingBox();
  const offset = await body.evaluate(element => element.scrollTop);
  const inset = 12;
  const distance = height - inset * 2;
  assert.ok(offset > 0 && offset + 32 <= distance, 'The hidden actions can be reached by dragging within the sheet');
  const client = await page.context().newCDPSession(page);
  const touch = (type, delta) => client.send('Input.dispatchTouchEvent', {
    type, touchPoints: delta === undefined ? [] : [{ x: x + width / 2, y: y + inset + delta }],
  });
  try {
    await touch('touchStart', 0);
    for (const fraction of [0.2, 0.4, 0.6, 0.8, 1]) await touch('touchMove', distance * fraction);
    await touch('touchEnd');
    await waitForScrollPosition('top');
  } finally {
    await client.detach();
  }
  const collapse = picker.getByRole('button', { name: /^Collapse all \d+ groups$/ });
  const expand = picker.getByRole('button', { name: /^Expand all \d+ groups$/ });
  await collapse.tap();
  const typesDisclosure = button(types, 'Edit Types');
  assert.equal(await typesDisclosure.getAttribute('aria-expanded'), 'false');
  assert.equal(await typesDisclosure.locator('.sfd-count').innerText(), 'Exposure');
  assert.equal(await count.innerText(), matching);
  assert.ok(await body.evaluate(el => el.scrollHeight === el.clientHeight));
  const collapsedBounds = await body.boundingBox();
  const lastHeading = await typesDisclosure.boundingBox();
  assert.ok(lastHeading.y + lastHeading.height <= collapsedBounds.y + collapsedBounds.height);
  await expand.tap();
  const disclosures = picker.locator('.sfd-section-disclosure');
  assert.equal(await disclosures.count(), Number((await expand.innerText()).match(/\d+/)[0]));
  assert.equal(await disclosures.and(page.locator('[aria-expanded="false"]')).count(), 0);
  assert.equal(await localDisclosure.getAttribute('aria-expanded'), 'true');
  assert.equal(await exposure.isChecked(), true);

  await collapse.tap();
  await picker.getByRole('textbox', { name: 'Search edits options' }).fill('exposure');
  await exposure.waitFor();
  assert.equal(await expand.count(), 0);
  assert.equal(await exposure.isChecked(), true);
  const clear = button(picker, 'Clear search');
  await clear.tap();
  await clear.waitFor({ state: 'hidden' });
  await waitForScrollPosition('collapsed options');
  assert.equal(await typesDisclosure.getAttribute('aria-expanded'), 'false');
  await button(picker, 'Cancel').tap();
  await picker.waitFor({ state: 'hidden' });
  await trigger.tap();
  await waitForScrollPosition('options');
  assert.equal(await typesDisclosure.getAttribute('aria-expanded'), 'true');
  assert.equal(await exposure.isChecked(), false);
  assert.equal(await localDisclosure.getAttribute('aria-expanded'), 'false');
});

test('Explorer keeps views aligned as scale, rate and action controls change', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar&e.x=camera&e.by=lens&e.xtop=3' +
    '&e.view=1&e.n=4&e.label1=Cameras&e.label2=Picks&e.label3=ISO&e.label4=Years' +
    '&e.alt.type=bar&e.alt.x=lens&e.alt.m=pick_rate&e.alt2.type=area&e.alt2.x=iso_bucket&e.alt2.by=none');
  const preview = page.locator('.explorer-preview');
  const group = name => preview.getByRole('group', { name, exact: true });
  const views = chartViews(preview);
  const scale = group('Stack scale');
  const rate = group('Culling rate');
  const settleHeader = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await button(scale, '100%').click();
  await page.evaluate(() => document.fonts.ready);

  for (const width of [1440, 1200, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await settleHeader();
    await preview.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 120));
    const widths = new Map();
    const positions = new Map();
    for (const [label, control] of [['Cameras', scale], ['Picks', rate], ['ISO', null], ['Cameras', scale]]) {
      if (!await selectedChartView(preview, label).isVisible()) await chooseChartView(preview, label);
      await selectedChartView(preview, label).waitFor();
      const context = `${label} at ${width}px`;
      // A new title can change the action strip. Measure both controls in the same layout.
      await settleHeader();
      const layout = await views.evaluate(el => {
        const header = el.closest('.card-header');
        const toolbar = el.closest('.card-toolbar');
        const bounds = el.getBoundingClientRect();
        const below = header.hasAttribute('data-tools-below');
        const actionWidth = header.querySelector('.card-actions').getBoundingClientRect().width;
        const alignment = (below ? header : toolbar).getBoundingClientRect();
        return {
          box: bounds.toJSON(),
          mode: toolbar.querySelector('.explorer-mode')?.getBoundingClientRect().toJSON(),
          picker: el.matches('.chart-view-picker'),
          below,
          actionWidth,
          gap: alignment.right - bounds.right,
          fits: header.scrollWidth <= header.clientWidth + 1,
        };
      });
      const { box, mode } = layout;
      assert.ok(layout.fits && Math.abs(layout.gap) <= 1, `Views align to the right of their row at ${context}`);
      if (!widths.has(layout.picker)) widths.set(layout.picker, box.width);
      assert.ok(Math.abs(box.width - widths.get(layout.picker)) <= 1, `View control width stays stable at ${context}`);
      const arrangement = [layout.picker, layout.below, layout.actionWidth].join('/');
      if (!positions.has(arrangement)) positions.set(arrangement, box.x);
      assert.ok(Math.abs(box.x - positions.get(arrangement)) <= 1,
        `The view control stays anchored at ${context} when the row and actions are unchanged`);
      if (control) {
        assert.ok(mode && (mode.right <= box.left + 1 || mode.bottom <= box.top + 1),
          `Chart options precede the views at ${context}`);
        assert.ok(await control.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      } else {
        assert.equal(await scale.count() + await rate.count(), 0);
      }
    }
    await scale.getByRole('button', { name: '100%', pressed: true }).waitFor();
  }
});

test('a custom dashboard reuses counts across scales and series order until a query limit changes', async t => {
  const page = await start(t, '#/explorer?sample=1&e.view=1&e.n=3&e.alt.type=stacked_bar' +
    '&e.alt.series=dim_desc&e.alt2.xtop=1');
  const title = 'Counts by camera';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const shares = card.getByText(/^% within year · \d+ years, stacked with /);
  await shares.waitFor();
  const queryCount = await trackExplorerQueries(page);
  await chooseChartView(card, 'View 2');
  await card.getByText(/^Photo Count · \d+ years, stacked with /).waitFor();
  await chooseChartView(card, 'View 1');
  await shares.waitFor();
  assert.equal(await queryCount(), 0);
  await chooseChartView(card, 'View 3');
  await card.getByText(/^% within year · 1 year, stacked with /).waitFor();
  assert.equal(await queryCount(), 1);
});

test('custom chart views keep independent edits, labels and the active view on a saved card', async t => {
  const page = await start(t, '#/explorer?sample=1&y=2025-2026');
  const group = (scope, name) => scope.getByRole('group', { name, exact: true });
  const pressed = (scope, name) => scope.getByRole('button', { name, pressed: true, exact: true }).waitFor();
  const editor = page.getByRole('tablist', { name: 'Edit view', exact: true });
  const tab = (name, selected) => editor.getByRole('tab', { name, selected, exact: true });
  const previewCard = page.locator('.explorer-preview');
  const chartView = chartViews(previewCard);
  const scale = group(page, 'Stack scale');
  const rate = group(page, 'Culling rate');
  const viewName = page.getByRole('textbox', { name: 'View name', exact: true });
  const saveTitle = page.locator('#exp-save-title');
  const saveWidth = button(page, 'Saved card width');
  const saveHeight = button(page, 'Saved card height');
  const first = 'Camera mix';
  const second = 'Lens ratings';
  const title = 'Camera and lens views';
  const checkDefaultName = async name => {
    assert.equal(await viewName.getAttribute('placeholder'), name);
    assert.equal(await viewName.inputValue(), '');
  };
  const checkSaveSettings = async () => {
    assert.equal(await saveTitle.inputValue(), title);
    assert.equal(await saveWidth.innerText(), '2/3 Width');
    assert.equal(await saveHeight.innerText(), 'Full Height');
  };

  await pressed(scale, '100%');
  await tab('View 1', true).waitFor();
  await checkDefaultName('View 1');
  await viewName.and(page.locator(':disabled')).waitFor();
  await button(page, 'Add view').press('Enter');
  await viewName.and(page.locator(':focus')).waitFor();
  await tab('View 2', true).waitFor();
  await selectedChartView(previewCard, 'View 2').waitFor();
  await pressed(scale, '100%');

  await checkDefaultName('View 2');
  assert.equal(await viewName.evaluate(el => getComputedStyle(el, '::placeholder').opacity), '0');
  const defaultNameHash = hash(page);
  await viewName.press('Enter');
  assert.equal(hash(page), defaultNameHash);
  assert.equal(await page.getByText(/previous label was kept/).count(), 0);
  await viewName.fill('Discarded name');
  await viewName.press('Escape');
  await checkDefaultName('View 2');
  assert.equal(hash(page), defaultNameHash);
  await viewName.fill(second);
  assert.equal(await viewName.evaluate(el =>
    getComputedStyle(el).color === getComputedStyle(el.closest('.card').querySelector('h3')).color), true);
  await viewName.press('Enter');
  await tab('View 1').click();
  await checkDefaultName('View 1');
  await viewName.fill(first);
  await viewName.press('Tab');
  await button(page, 'Chart Type').and(page.locator(':focus')).waitFor();
  await selectedChartView(previewCard, first).waitFor();
  const settings = page.getByRole('region', { name: 'Chart Settings' });
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await settings.getByRole('tabpanel', { name: first, exact: true }).waitFor();
  await tab(second).click();
  await selectedChartView(previewCard, second).waitFor();
  await settings.getByRole('tabpanel', { name: second, exact: true }).waitFor();
  await save.getByText('Both views share this title and size.').waitFor();
  const choose = async (control, option) => {
    await button(settings, control).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  await choose('Chart Type', 'Bar (Horizontal)');
  await choose('Breakdown', 'None (Single Series)');
  await choose('Primary Dimension', 'Lens');
  await choose('Metric', 'Pick Rate (%)');
  await choose('Sort Order', 'Metric Descending');
  await button(settings.getByRole('group', { name: 'Category limit mode' }), 'Top N').click();
  await pressed(rate, 'Picks');
  await button(rate, '3★+').click();
  await pressed(rate, '3★+');
  const threshold = settings.getByRole('combobox', { name: 'Threshold', exact: true });
  assert.equal(await threshold.inputValue(), '50');
  await page.locator('.explorer-preview .card-subtitle')
    .filter({ hasText: /At least 50 observations per group/ }).waitFor();
  await threshold.selectOption({ label: 'None' });
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('e.min') === '1');

  await saveTitle.fill(title);
  const preview = page.locator('.explorer-preview .chart-host');
  const height = await preview.evaluate(el => el.clientHeight);
  await saveWidth.click();
  await page.getByRole('option', { name: '2/3 Width', exact: true }).click();
  await saveHeight.click();
  await page.getByRole('option', { name: 'Full Height', exact: true }).click();
  assert.equal(await preview.evaluate(el => el.clientHeight), height, 'the board size must not move Save');
  await tab(first).click();
  await selectedChartView(previewCard, first).waitFor();
  await pressed(scale, '100%');
  await checkSaveSettings();
  await chooseChartView(previewCard, second);
  await tab(second, true).waitFor();
  await pressed(rate, '3★+');
  await checkSaveSettings();

  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({
    has: page.getByRole('heading', { name: title, exact: true }),
  });
  await selectedChartView(card, second).waitFor();
  await card.getByText('Rated 3★ or Higher (%) · 10 lenses · Top 10', { exact: true }).waitFor();
  await chooseChartView(card, first);
  await selectedChartView(card, first).waitFor();
  await card.getByText(/^% within year · 2 years, stacked with /).waitFor();
  await page.reload();
  await selectedChartView(card, first).waitFor();
  await card.getByText(/^% within year · 2 years, stacked with /).waitFor();

  await clickChartAction(card, `Open ${title} in Chart Explorer`);
  await tab(first, true).waitFor();
  await pressed(scale, '100%');
  await chooseChartView(previewCard, second);
  await pressed(rate, '3★+');
  await page.reload();
  await tab(second, true).waitFor();
  await pressed(rate, '3★+');
  assert.equal(await threshold.inputValue(), '1');

  await tab(first).click();
  await button(page, 'Remove view').press('Enter');
  await tab(second, true).waitFor();
  assert.equal(await editor.getByRole('tab').count(), 1);
  assert.equal(await viewName.inputValue(), second);
  await viewName.and(page.locator(':disabled')).waitFor();
  await chartView.waitFor({ state: 'hidden' });
  await pressed(rate, '3★+');
  assert.equal(new URLSearchParams(hash(page).split('?')[1]).get('y'), '2025-2026');

  await page.reload();
  await tab(second, true).waitFor();
  await viewName.and(page.locator(':disabled')).waitFor();
  assert.equal(await viewName.inputValue(), second);
  await button(page, 'Add view').press('Enter');
  await viewName.and(page.locator(':focus')).waitFor();
  await tab(second).click();
  await tab(second, true).waitFor();
  await viewName.and(page.locator(':enabled')).waitFor();
  assert.equal(await viewName.inputValue(), second);
});

test('custom chart views keep keyboard focus, history and two limits across a table switch', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar&e.x=camera&e.by=lens&e.top=4&e.xtop=3' +
    '&e.view=1&e.label1=Kit&e.label2=Places&e.alt.type=table&e.alt.x=city&e.alt.by=none');
  await page.setViewportSize({ width: 320, height: 740 });
  const views = chartViews(page);
  // The old button can still have focus while a queued save is pending.
  const focus = name => selectedChartView(page, name)
    .and(page.locator(':focus')).waitFor();
  const checkLimits = async () => {
    assert.equal(await page.locator('#exp-x-topn').inputValue(), '3');
    assert.equal(await page.locator('#exp-topn').inputValue(), '4');
  };
  await checkLimits();
  await clickChartAction(page.locator('.explorer-preview'), 'Show underlying data table');
  await page.locator('.explorer-layout table tbody tr').first().waitFor();
  assert.equal(await views.count(), 1);
  await clickChartAction(page.locator('.explorer-preview'), 'Hide underlying data table');
  const viewName = page.getByRole('textbox', { name: 'View name', exact: true });
  await viewName.fill('places');
  await viewName.press('Enter');
  await page.getByText(/previous label was kept/).waitFor();
  assert.equal(await viewName.inputValue(), 'Kit');
  await chooseChartView(page, 'Places', { keyboard: true });
  await focus('Places');
  await page.locator('.explorer-layout table tbody tr').first().waitFor();
  await page.goBack();
  await checkLimits();
  await page.goForward();
  await selectedChartView(page, 'Places').waitFor();
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  const preview = page.getByRole('textbox', { name: /View link/ });
  assert.doesNotMatch(await preview.inputValue(), /Kit|Places/);
  assert.match(await preview.inputValue(), /e.alt.xtop=3/);
  await page.getByRole('checkbox', { name: /custom view names/ }).check();
  assert.match(await preview.inputValue(), /e.label1=Kit&e.label2=Places/);
  await page.keyboard.press('Escape');
  await saveFirstChart(page, 'Kit / Places');
  await openDashboard(page, 'My charts');
  const card = page.locator('.custom-board-slot').filter({
    has: page.getByRole('heading', { name: 'Kit / Places', exact: true }),
  });
  const selected = name => selectedChartView(card, name);
  const cardFocus = name => selected(name).and(page.locator(':focus')).waitFor();
  await button(card, 'View Kit / Places full screen').click();
  await button(card, 'Exit full screen for Kit / Places').and(page.locator(':focus')).waitFor();
  // A different tab may hold the lock beyond the next animation frame.
  // Keep the table mounted until the original keypress has been painted.
  await holdWorkspaceLock(page, async () => {
    await chooseChartView(card, 'Kit', { keyboard: true });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    if (await card.locator('.card-toolbar .chart-view-picker:visible').count()) {
      await cardFocus('Places');
    } else {
      await chartViews(card).getByRole('button', { name: 'Kit', pressed: false }).and(page.locator(':focus')).waitFor();
    }
    await selected('Places').waitFor();
  });
  await cardFocus('Kit');
  await card.locator('.is-fullscreen .chart-host canvas').first().waitFor();
  await page.keyboard.press('Escape');
  await card.locator('.is-fullscreen').waitFor({ state: 'hidden' });
  await button(card, 'View Kit / Places full screen').and(page.locator(':focus')).waitFor();
  // ResizeObserver can replace the fullscreen view control while the card
  // settles. Measure the live toolbar once it survives a full frame.
  const { header, control } = await card.evaluate(async slot => {
    let previous = null;
    const deadline = performance.now() + 3000;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      const header = slot.querySelector('.card-header');
      const control = header?.querySelector('.chart-view-switch, .chart-view-picker');
      if (!control?.isConnected || !control.getClientRects().length || getComputedStyle(control).visibility !== 'visible') {
        previous = null;
        continue;
      }
      const headerWidth = header.clientWidth;
      const controlWidth = control.clientWidth;
      if (previous?.control === control && previous.headerWidth === headerWidth && previous.controlWidth === controlWidth) {
        return { header: [header.scrollWidth, headerWidth], control: [control.scrollWidth, controlWidth] };
      }
      previous = { control, headerWidth, controlWidth };
    }
    throw new Error('Chart view control did not settle after exiting fullscreen');
  });
  assert.ok(header[0] <= header[1] && control[0] <= control[1], JSON.stringify({ header, control }));
  await chooseChartView(card, 'Places', { keyboard: true });
  await cardFocus('Places');

  // A delayed switch must not steal focus back after the user moves on.
  const elsewhere = link(page, 'Chart Explorer');
  await holdWorkspaceLock(page, async () => {
    await chooseChartView(card, 'Kit', { keyboard: true });
    await elsewhere.focus();
  });
  await selected('Kit').waitFor();
  await elsewhere.and(page.locator(':focus')).waitFor();
});

test('a queued Board view switch keeps focus from a scatter data table', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=scatter&e.x=lens&e.by=none' +
    '&e.m=crop_rate&e.ym=avg_frame_retained_pct&e.min=10&e.view=1&e.label1=Plot&e.label2=Kit' +
    '&e.alt.type=bar&e.alt.x=camera&e.alt.by=none');
  const title = 'Crop and kit';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const selected = name => card.getByRole('button', { name, exact: true, pressed: true });
  const focused = page.locator(':focus');
  const row = card.locator('tbody tr').first();
  await selected('Plot').waitFor();
  await button(card, 'Show underlying data table').click();
  await row.waitFor();
  await button(card, 'Hide underlying data table').and(focused).waitFor();

  const kit = button(card, 'Kit');
  await holdWorkspaceLock(page, async () => {
    await kit.press('Enter');
    await page.waitForFunction(async () => (await navigator.locks.query()).pending
      .some(lock => lock.name === 'lrstat.workspace.v1'));
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await selected('Plot').count(), 1);
    assert.equal(await kit.and(focused).count(), 1, 'the queued view button keeps keyboard focus');
    assert.ok(await row.isVisible(), 'the scatter table stays open until the new view is saved');
  });
  await selected('Kit').and(focused).waitFor();
  await row.waitFor({ state: 'hidden' });

  await button(card, 'Plot').press('Enter');
  await selected('Plot').and(focused).waitFor();
  await button(card, 'Show underlying data table').waitFor();
  await card.locator('.chart-host canvas').first().waitFor();
});

test('a completed keyboard switch does not refocus another view on Back', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table&e.x=city&e.view=1&e.n=3' +
    '&e.label1=Places&e.label2=Bodies&e.label3=Lenses&e.alt.type=bar&e.alt.x=camera' +
    '&e.alt2.type=bar&e.alt2.x=lens');
  const views = page.getByRole('group', { name: 'Chart view', exact: true });
  const selected = name => views.getByRole('button', { name, exact: true, pressed: true });
  await selected('Places').waitFor();
  await button(views, 'Bodies').click();
  await selected('Bodies').waitFor();
  // Both plots use the same controls. This keypress is complete before Back.
  await button(views, 'Lenses').press('Enter');
  await selected('Lenses').and(page.locator(':focus')).waitFor();
  await page.goBack();
  await selected('Bodies').waitFor();
  await page.goBack();
  await selected('Places').waitFor();
  assert.equal(await views.locator(':focus').count(), 0);
});

test('a custom chart view with an invalid alternate cannot be saved until repaired or removed', async t => {
  const page = await start(t, '#/explorer?sample=1&e.view=1&e.alt.type=heatmap&e.alt.x=hour&e.alt.y=hour');
  const save = button(page, 'Save');
  await page.getByText(/Check View 2 before saving/).waitFor();
  await save.and(page.locator(':disabled')).waitFor();
  const views = page.getByRole('group', { name: 'Chart view', exact: true });
  await button(views, 'View 2').click();
  await page.getByText(/Choose different dimensions for the two heatmap axes/).waitFor();
  await button(page, 'Remove view').click();
  await page.getByRole('tab', { name: 'View 1', selected: true, exact: true }).waitFor();
  await save.and(page.locator(':enabled')).waitFor();
});

test('switching custom chart views preserves cards added or deleted in another tab', async t => {
  const page = await start(t, '#/explorer?sample=1&e.view=1&e.alt.type=line');
  await saveFirstChart(page, 'View 1 / View 2');
  await openDashboard(page, 'My charts');
  const views = page.getByRole('group', { name: 'Chart view', exact: true });
  await views.waitFor();
  const other = await page.context().newPage();
  await other.goto(app.origin + '/#/explorer?sample=1');
  await other.locator('#exp-save-title').fill('Another card');
  await button(other, 'Save').click();
  await other.getByText('Saved "Another card" to My charts').waitFor();
  await openDashboard(other, 'My charts');
  await other.getByRole('heading', { name: 'Another card' }).waitFor();
  await button(views, 'View 2').click();
  await views.getByRole('button', { name: 'View 2', pressed: true }).waitFor();
  await page.getByRole('heading', { name: 'Another card' }).waitFor();
  await button(other, 'Edit layout').click();
  const remove = button(other, 'Delete View 1 / View 2');
  const waitForQueuedWrites = count => page.waitForFunction(async count =>
    (await navigator.locks.query()).pending.filter(lock => lock.name === 'lrstat.workspace.v1').length === count, count);
  await holdWorkspaceLock(page, async () => {
    await remove.click();
    await waitForQueuedWrites(1);
    await button(views, 'View 1').click();
    await waitForQueuedWrites(2);
  });
  await remove.waitFor({ state: 'hidden' });
  await views.waitFor({ state: 'hidden' });
  await page.reload();
  await page.getByRole('heading', { name: 'Another card' }).waitFor();
  assert.equal(await views.count(), 0);
});

test('Explorer sidebar groups category and series controls and fits at phone, tablet and desktop widths', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar&e.x=camera&e.by=lens&e.top=4&e.xtop=3');
  const sidebar = page.getByRole('complementary', { name: 'Chart configuration' });
  const region = name => sidebar.getByRole('region', { name, exact: true });
  const subject = region('Explore by');
  const presets = region('Quick Presets');
  const settings = region('Chart Settings');
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  const primary = settings.locator('.explorer-primary');
  const breakdown = settings.locator('.explorer-breakdown');
  const chartFields = settings.locator('.explorer-chart-fields');

  const toggle = button(presets, 'Quick Presets');
  const list = presets.locator('.preset-list');
  await list.waitFor();
  assert.ok(await presets.evaluate(panel =>
    panel === panel.parentElement.firstElementChild &&
    panel.nextElementSibling?.matches('.explorer-subject')));
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await toggle.press('Enter');
  await list.waitFor({ state: 'hidden' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await page.keyboard.press('Tab');
  await button(subject, 'Captures').and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Shift+Tab');
  await toggle.and(page.locator(':focus')).waitFor();
  await toggle.press('Enter');
  await list.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Tab');
  await presets.getByRole('searchbox', { name: 'Search presets' }).and(page.locator(':focus')).waitFor();

  await primary.locator('#exp-x-dim').waitFor();
  await primary.locator('#exp-sort').waitFor();
  await breakdown.locator('#exp-breakdown').waitFor();
  await chartFields.locator('.explorer-chart-type + .explorer-metric #exp-metric').waitFor();
  await save.locator('#exp-save-title').waitFor();
  assert.equal(await primary.locator('#exp-x-topn').inputValue(), '3');
  assert.equal(await breakdown.locator('#exp-topn').inputValue(), '4');

  const checkFit = async width => {
    for (const panel of [sidebar, presets, settings, save]) {
      assert.ok(await panel.evaluate(el => {
        const { left, right } = el.getBoundingClientRect();
        return el.scrollWidth <= el.clientWidth + 1 && left >= 0 && right <= document.documentElement.clientWidth + 1;
      }), `${panel} overflows at ${width}px`);
    }
  };
  for (const width of [1440, 1021, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await checkFit(width);
    assert.ok(await presets.evaluate(panel => {
      const bounds = panel.getBoundingClientRect();
      const subject = panel.nextElementSibling.getBoundingClientRect();
      return bounds.bottom <= subject.top && Math.abs(bounds.left - subject.left) <= 1 &&
        Math.abs(bounds.width - subject.width) <= 1;
    }), `Quick Presets sits above Explore by in the same column at ${width}px`);
    if (width === 320) assert.ok(await presets.locator('button, input[type="search"]').evaluateAll(controls =>
      controls.every(control => {
        const { width, height } = control.getBoundingClientRect();
        return width >= 32 && height >= 32;
      })));
    // Both rectangles must come from the same frame while presets reflow.
    const [x, series] = await settings.evaluate(el => ['.explorer-primary', '.explorer-breakdown']
      .map(selector => el.querySelector(selector).getBoundingClientRect().toJSON()));
    if (width === 768) assert.ok(x.x + x.width < series.x, 'the tablet layout has two columns');
    else assert.ok(x.y + x.height <= series.y, `the primary controls precede the breakdown at ${width}px`);
  }

  const choose = async (id, name) => {
    await settings.locator('#' + id).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  await choose('exp-breakdown', 'None (Single Series)');
  assert.equal(await primary.locator('#exp-topn').inputValue(), '3');
  assert.equal(await settings.locator('#exp-x-topn').count(), 0);
  assert.equal(await breakdown.locator('#exp-topn').count(), 0);
  await checkFit(320);

  await choose('exp-chart-type', '2D Heatmap');
  await settings.locator('#exp-y-dim').waitFor();
  assert.equal(await settings.locator('#exp-breakdown, #exp-topn, #exp-x-topn').count(), 0);
  await checkFit(320);

  // A pointer user can go straight from typing a name to adding a tab.
  const viewName = settings.getByRole('textbox', { name: 'View name' });
  const add = button(settings, 'Add view');
  const tabs = settings.getByRole('tab');
  const tab = name => settings.getByRole('tab', { name, exact: true });
  const focusedTab = settings.getByRole('tab', { selected: true }).and(page.locator(':focus'));
  const names = ['Cameras', 'Lenses', 'ISO', 'By year'];
  await add.click();
  await focusedTab.waitFor();
  // A rename commits on blur. If the label wraps, the tabs move between pointerdown and click.
  const subjectHeight = (await subject.boundingBox()).height;
  const longName = 'W'.repeat(24);
  await viewName.fill(longName);
  await viewName.press('Enter');
  await tab(longName).waitFor();
  assert.equal((await subject.boundingBox()).height, subjectHeight);
  await checkFit(320);
  await tab('View 1').click();
  await viewName.fill(names[0]);
  await tab(longName).click();
  for (const name of names.slice(1, -1)) {
    await viewName.fill(name);
    await add.click();
    await focusedTab.waitFor();
  }
  await viewName.fill(names[3]);
  await viewName.press('Enter');
  assert.deepEqual(await tabs.allTextContents(), names);
  assert.ok(await tabs.evaluateAll(items => items.every(el => el.scrollWidth <= el.clientWidth + 1)));
  await checkFit(320);
  await button(settings, 'Remove view').click();
  await button(settings, 'Add view').waitFor();
});

test('Explorer places each subject metric beside Chart Type', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=bar&e.by=none', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 820 });
  const subjects = page.getByRole('group', { name: 'Explore by', exact: true });
  const settings = page.getByRole('region', { name: 'Chart Settings', exact: true });
  const adjacentMetric = settings.locator('.explorer-chart-type + .explorer-metric');
  const metric = button(adjacentMetric, 'Metric');
  assert.equal(await metric.innerText(), 'Photo Count');
  await metric.tap();
  await page.getByRole('option', { name: 'Pick Rate (%)', exact: true }).tap();
  const options = settings.getByRole('group', { name: 'Chart options' });
  await options.getByText('Threshold', { exact: true }).waitFor();

  await button(subjects, 'Develop').tap();
  assert.equal(await metric.innerText(), 'Develop Actions');
  await metric.tap();
  await page.getByRole('option', { name: 'Total Edit Time', exact: true }).tap();
  assert.equal(await metric.innerText(), 'Total Edit Time');

  await button(subjects, 'Exports').tap();
  assert.equal(await adjacentMetric.locator('dt').innerText(), 'Metric');
  assert.equal(await adjacentMetric.locator('dd').innerText(), 'Exports');
  await button(subjects, 'Captures').tap();
  assert.equal(await metric.innerText(), 'Pick Rate (%)');
  await button(settings, 'Chart Type').tap();
  await page.getByRole('option', { name: 'Scatter Plot', exact: true }).tap();
  const scatter = settings.locator('.explorer-chart-type + .explorer-scatter');
  await button(scatter, 'X metric').waitFor();
  await button(scatter, 'Y metric').waitFor();
  await button(settings, 'Group by').waitFor();

  await button(settings, 'Chart Type').tap();
  await page.getByRole('option', { name: 'Calendar', exact: true }).tap();
  await settings.getByLabel('Open at', { exact: true }).waitFor();
  assert.equal(await adjacentMetric.count(), 0);
  assert.equal(await scatter.count(), 0);
});

test('Explorer edits, orders and restores custom table columns', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table&e.x=lens&e.by=none', { hasTouch: true });
  await page.setViewportSize({ width: 1260, height: 900 });
  const settings = page.getByRole('region', { name: 'Chart Settings', exact: true });
  const columns = settings.getByRole('group', { name: 'Table columns', exact: true });
  const preview = page.locator('.explorer-preview > section.card').first();
  const headers = () => preview.locator('thead th').allTextContents();
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  const option = name => page.getByRole('option', { name });
  const focus = page.locator(':focus');
  const add = button(columns, 'Add column');
  const sortColumn = button(settings, 'Sort column');

  await button(settings, 'Metric').click();
  await option(/^First Use Earliest valid/).click();
  await preview.getByRole('columnheader', { name: /First Use/ }).waitFor();
  await button(columns, 'Customize columns').click();
  await add.and(focus).waitFor();
  assert.equal(await button(columns, 'Reorder First Use').isDisabled(), true);
  const remove = button(columns, 'Remove First Use');
  assert.equal(await remove.isDisabled(), true);
  assert.equal(await remove.locator('svg.lucide-trash-2').count(), 1);
  await preview.getByRole('columnheader', { name: /Dated photos/i }).waitFor({ state: 'hidden' });
  await add.click();
  await option(/^Most Recent Use Latest valid/).click();
  await preview.getByRole('columnheader', { name: /Most Recent Use/ }).waitFor();
  const expected = await headers();
  assert.equal(expected.length, 3);
  assert.match(expected[1], /First Use/);
  assert.match(expected[2], /Most Recent Use/);
  assert.match(await preview.getByRole('heading').innerText(), /^First Use and Most Recent Use by Lens/);

  await sortColumn.click();
  await option(/^Most Recent Use$/).click();
  assert.equal(params().get('e.m'), 'most_recent_use');
  assert.equal(params().get('e.sort'), 'metric_desc');
  assert.deepEqual(await headers(), expected);

  await page.setViewportSize({ width: 320, height: 844 });
  assert.ok(await columns.evaluate(group => {
    const { left, right } = group.getBoundingClientRect();
    return left >= 0 && right <= document.documentElement.clientWidth && group.scrollWidth <= group.clientWidth + 1
      && Array.from(group.querySelectorAll('button')).every(button => button.getBoundingClientRect().height >= 32);
  }));
  const grip = button(columns, 'Reorder Most Recent Use');
  const positions = page.getByRole('listbox', { name: 'Reorder Most Recent Use', exact: true });
  await grip.press('Space');
  await positions.and(focus).waitFor();
  await page.keyboard.press('ArrowUp');
  assert.equal(await positions.getAttribute('aria-activedescendant'),
    await positions.getByRole('option', { name: 'Position 1', exact: true }).getAttribute('id'));
  await page.keyboard.press('Enter');
  await grip.and(focus).waitFor();
  assert.equal(params().get('e.cols'), 'most_recent_use,first_use');
  await columns.getByRole('status').getByText('Moved Most Recent Use to position 1 of 2.').waitFor();
  assert.equal(params().get('e.m'), 'most_recent_use');
  assert.equal(params().get('e.sort'), 'metric_desc');
  await grip.tap();
  await positions.getByRole('option', { name: 'Position 2', exact: true }).tap();
  await grip.and(focus).waitFor();
  assert.equal(params().get('e.cols'), 'first_use,most_recent_use');

  await add.tap();
  await option(/^Distinct Shooting Days$/).tap();
  await add.tap();
  await option(/^Photo Count$/).tap();
  await add.tap();
  await option(/^Average ISO$/).tap();
  assert.equal(await add.isDisabled(), true);
  assert.equal(await add.innerText(), 'Column limit reached');
  await columns.getByRole('status').getByText('5 of 5 columns').waitFor();
  await button(settings, 'Breakdown').tap();
  const blocked = option(/^Camera Model Remove a metric column/);
  await blocked.waitFor();
  assert.equal(await blocked.isDisabled(), true);
  await page.keyboard.press('Escape');
  await button(columns, 'Remove Average ISO').tap();
  await button(columns, 'Metric column 4').and(focus).waitFor();
  assert.equal(await add.isEnabled(), true);
  await button(settings, 'Breakdown').tap();
  await option(/^Camera Model$/).tap();
  await columns.getByText('Grouped by Camera Model').waitFor();
  await columns.getByRole('status').getByText('5 of 5 columns').waitFor();
  assert.equal(await add.isDisabled(), true);
  await button(settings, 'Breakdown').tap();
  await option(/^None \(Single Series\)$/).tap();
  await columns.getByRole('status').getByText('4 of 5 columns').waitFor();
  await button(columns, 'Remove Photo Count').tap();
  await button(columns, 'Remove Distinct Shooting Days').tap();
  await columns.getByRole('status').getByText('2 of 5 columns').waitFor();

  await page.setViewportSize({ width: 1260, height: 900 });
  const title = 'Editable Gear History';
  await page.getByRole('textbox', { name: 'Card title', exact: true }).fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  await page.reload();
  const saved = page.locator('.custom-board-slot').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await saved.getByRole('columnheader', { name: /Most Recent Use/ }).waitFor();
  await clickChartAction(saved, `Open ${title} in Chart Explorer`);
  await sortColumn.waitFor();
  assert.equal(params().get('e.cols'), 'first_use,most_recent_use');
  assert.equal(await sortColumn.innerText(), 'Most Recent Use');
  await button(columns, 'Use default columns').click();
  await button(settings, 'Metric').and(focus).waitFor();
  assert.equal(params().get('e.cols'), null);
  assert.equal(params().get('e.m'), 'most_recent_use');
});

test('Explorer previews column dragging and commits only on drop with mouse or touch', async t => {
  const route = '#/explorer?sample=1&e.type=table&e.x=lens&e.by=none&e.m=most_recent_use&e.sort=metric_desc' +
    '&e.cols=first_use,most_recent_use,count';
  const page = await start(t, route, { hasTouch: true });
  await page.setViewportSize({ width: 1260, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const columns = page.getByRole('group', { name: 'Table columns', exact: true });
  const grip = button(columns, 'Reorder First Use');
  const rows = columns.getByRole('listitem');
  const copy = page.locator('.list-reorder-copy');
  const table = page.getByRole('table', { name: 'Underlying data', exact: true });
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  const center = box => ({ x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) });

  await table.getByRole('columnheader', { name: /First Use/ }).waitFor();
  await columns.evaluate(element => element.scrollIntoView({ block: 'center' }));
  await grip.focus();
  const startPoint = center(await grip.boundingBox());
  const lastRow = await rows.nth(2).boundingBox();
  const target = { x: startPoint.x, y: Math.floor(lastRow.y + lastRow.height - 3) };
  const initialScroll = await page.evaluate(() => window.scrollY);
  const initialHistory = await page.evaluate(() => history.length);
  const queries = await trackExplorerQueries(page, 'queryExplorerPage');
  for (const cancel of [true, false]) {
    await page.mouse.move(startPoint.x, startPoint.y);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y);
    await copy.waitFor();
    assert.equal(await copy.getAttribute('aria-hidden'), 'true');
    assert.equal(await copy.locator('[id]').count(), 0);
    assert.ok(await columns.locator('li').nth(1).evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m42 < 0));
    assert.equal(params().get('e.cols'), 'first_use,most_recent_use,count');
    if (cancel) {
      await page.keyboard.press('Escape');
      await copy.waitFor({ state: 'detached' });
    } else {
      // A stationary pointer at the last slot must not scroll a fully visible list.
      await page.waitForTimeout(500);
      assert.equal(await page.evaluate(() => window.scrollY), initialScroll);
    }
    await page.mouse.up();
    await copy.waitFor({ state: 'detached' });
    await grip.and(page.locator(':focus')).waitFor();
    assert.equal(await grip.getAttribute('aria-expanded'), 'false');
    assert.equal(params().get('e.cols'), cancel ? 'first_use,most_recent_use,count' : 'most_recent_use,count,first_use');
    assert.equal(await page.evaluate(() => history.length), initialHistory + Number(!cancel));
  }
  assert.match(await table.getByRole('columnheader').last().innerText(), /First Use/);
  assert.equal(params().get('e.m'), 'most_recent_use');
  assert.equal(params().get('e.sort'), 'metric_desc');
  assert.equal(await queries(), 0, 'Reordering the same metrics does not rerun the aggregate query');

  await page.setViewportSize({ width: 320, height: 844 });
  await columns.evaluate(async element => {
    element.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const touchStart = center(await grip.boundingBox());
  const firstRow = await rows.first().boundingBox();
  const client = await page.context().newCDPSession(page);
  const touch = (type, point) => client.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  await touch('touchStart', touchStart);
  await touch('touchMove', { x: touchStart.x, y: Math.ceil(firstRow.y + 3) });
  await copy.waitFor();
  assert.equal(await copy.locator('[data-reorder-grip] button').getAttribute('aria-label'), 'Reorder First Use');
  assert.equal(params().get('e.cols'), 'most_recent_use,count,first_use');
  await touch('touchEnd');
  await copy.waitFor({ state: 'detached' });
  assert.equal(params().get('e.cols'), 'first_use,most_recent_use,count');
  assert.equal(params().get('e.m'), 'most_recent_use');
  assert.equal(params().get('e.sort'), 'metric_desc');
  assert.match(await table.getByRole('columnheader').nth(1).innerText(), /First Use/);

  await page.setViewportSize({ width: 1280, height: 400 });
  const pin = button(page, 'Pin filter summary');
  if (await pin.getAttribute('aria-pressed') !== 'true') await pin.click();
  const hideFilters = button(page, 'Hide filters');
  if (await hideFilters.isVisible()) await hideFilters.click();
  const docked = page.locator('.filter-surface[data-docked="true"]');
  await docked.waitFor();
  const list = columns.getByRole('list');
  const edge = await docked.evaluate(el => el.getBoundingClientRect().bottom);
  await list.evaluate((el, top) => window.scrollBy(0, el.getBoundingClientRect().top - top + 65), edge);
  assert.ok(edge - (await list.boundingBox()).y >= 64);
  const lastGrip = center(await button(columns, 'Reorder Photo Count').boundingBox());
  await page.mouse.move(lastGrip.x, lastGrip.y);
  await page.mouse.down();
  await page.mouse.move(lastGrip.x, Math.ceil(edge + 4));
  await copy.waitFor();
  await page.waitForFunction(top =>
    document.querySelector('.explorer-table-column-list').getBoundingClientRect().top >= top - 1, edge);
  const revealedTop = await list.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return el.getBoundingClientRect().top;
  });
  assert.ok(Math.abs(revealedTop - edge) <= 1);
  await page.mouse.up();
  await copy.waitFor({ state: 'detached' });
  assert.equal(params().get('e.cols'), 'count,first_use,most_recent_use');
});

test('Explorer builds and saves yearly exposure columns and rounding from scratch', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=bar&e.x=year&e.by=none&e.sort=dim_asc', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 844 });
  const settings = page.getByRole('region', { name: 'Chart Settings', exact: true });
  const columns = settings.getByRole('group', { name: 'Table columns', exact: true });
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  const add = button(columns, 'Add column');
  const rounding = columns.getByRole('checkbox', { name: 'Round exposure averages' });
  const options = name => page.getByRole('option', { name });

  await button(settings, 'Chart Type').tap();
  await options(/^Data Table$/).tap();
  await button(columns, 'Customize columns').tap();
  assert.equal(await rounding.count(), 0);
  for (const label of [/^Average Aperture \(f\/\)$/, /^Average ISO$/, /^Average Focal Length \(35mm\)$/, /^35mm sources .*Sort and filter by their total\.$/]) {
    await add.tap();
    await options(label).tap();
  }
  const expected = 'count,avg_aperture,avg_iso,avg_focal_length_35mm,focal_length_35mm_sources';
  assert.equal(params().get('e.cols'), expected);
  assert.equal(await rounding.isChecked(), false);
  assert.equal(await rounding.getAttribute('aria-describedby'), 'exp-round-exposure-help');
  await columns.getByText('Whole ISO and one decimal place for aperture', { exact: true }).waitFor();
  await rounding.press('Space');
  assert.equal(params().get('e.round'), '1');
  assert.ok(await columns.evaluate(group => group.scrollWidth <= group.clientWidth + 1));
  await page.reload();
  await rounding.waitFor();
  assert.equal(await rounding.isChecked(), true);
  assert.equal(params().get('e.cols'), expected);

  await page.setViewportSize({ width: 1260, height: 900 });
  const title = 'Rounded Yearly Exposure';
  await page.getByRole('textbox', { name: 'Card title', exact: true }).fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  await page.reload();
  const saved = page.locator('.custom-board-slot').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await saved.getByRole('columnheader', { name: /EXIF \/ Database \/ Override/i }).waitFor();
  await clickChartAction(saved, `Open ${title} in Chart Explorer`);
  await rounding.waitFor();
  assert.equal(await rounding.isChecked(), true);
  assert.equal(params().get('e.cols'), expected);
  await button(columns, 'Use default columns').click();
  await button(settings, 'Metric').and(page.locator(':focus')).waitFor();
  assert.equal(params().get('e.cols'), null);
  assert.equal(params().get('e.round'), null);
  assert.equal(await rounding.count(), 0);
});

test('Explorer converts the default ISO range into editable columns without adding a breakdown', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table&e.x=lens&e.by=none&e.m=iso_percentile_range');
  const settings = page.getByRole('region', { name: 'Chart Settings', exact: true });
  const columns = settings.getByRole('group', { name: 'Table columns', exact: true });
  await button(settings, 'Breakdown').click();
  const blocked = page.getByRole('option', { name: /^Camera Model Choose a single ISO metric/ });
  await blocked.waitFor();
  assert.equal(await blocked.isDisabled(), true);
  await page.keyboard.press('Escape');
  await button(columns, 'Customize ISO columns').click();
  await columns.getByRole('status').getByText('3 of 5 columns').waitFor();
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.get('e.by'), 'none');
  assert.equal(params.get('e.m'), 'median_iso');
  assert.equal(params.get('e.cols'), 'median_iso,iso_p10,iso_p90');
});

test('Explorer keeps a standalone table visible while editing on desktop', async t => {
  const route = '#/explorer?sample=1&e.type=table&e.x=lens&e.by=none&e.m=most_recent_use&e.cols=first_use,most_recent_use&e.sort=metric_desc';
  const page = await start(t, route);
  await page.setViewportSize({ width: 1420, height: 768 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const pin = button(page, 'Pin filter summary');
  if (await pin.getAttribute('aria-pressed') !== 'true') await pin.click();
  const settings = page.getByRole('region', { name: 'Chart Settings', exact: true });
  const columns = settings.getByRole('group', { name: 'Table columns', exact: true });
  const preview = page.locator('.explorer-preview');
  const position = () => preview.evaluate(el => getComputedStyle(el).position);
  const useDefault = button(columns, 'Use default columns');
  const save = page.getByRole('region', { name: 'Save to Dashboard', exact: true });

  const checkPinnedTable = async () => {
    await columns.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForFunction(() => {
      const pane = document.querySelector('.explorer-preview');
      const filter = document.querySelector('.filter-surface[data-docked="true"]');
      const heading = pane?.querySelector('.card-title');
      const header = pane?.querySelector('thead');
      if (!pane || !filter || !heading || !header) return false;
      const position = getComputedStyle(pane);
      const bounds = pane.getBoundingClientRect();
      const bottom = pane.parentElement.getBoundingClientRect().bottom;
      const top = Math.min(parseFloat(position.insetBlockStart), bottom - bounds.height);
      return position.position === 'sticky' && Math.abs(bounds.top - top) <= 1
        && heading.getBoundingClientRect().top >= filter.getBoundingClientRect().bottom
        && header.getBoundingClientRect().bottom < window.innerHeight;
    });
  };

  await useDefault.waitFor();
  await checkPinnedTable();
  await page.setViewportSize({ width: 1024, height: 720 });
  await checkPinnedTable();
  await useDefault.click();
  await button(columns, 'Customize columns').waitFor();
  await checkPinnedTable();
  await button(columns, 'Customize columns').click();
  await checkPinnedTable();

  const saveButton = button(save, 'Save');
  await saveButton.click();
  const manager = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await manager.waitFor();
  await button(manager, 'Close dialog').click();
  await manager.waitFor({ state: 'hidden' });

  await preview.getByRole('button', { name: /^View .* full screen$/ }).click();
  await preview.getByRole('dialog').waitFor();
  assert.equal(await position(), 'static');
  await preview.getByRole('button', { name: /^Exit full screen for / }).click();
  assert.equal(await position(), 'sticky');

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await position(), 'static');
  await page.setViewportSize({ width: 1420, height: 700 });
  assert.equal(await position(), 'static');

  await page.setViewportSize({ width: 1420, height: 768 });
  await button(settings, 'Chart Type').click();
  await page.getByRole('option', { name: 'Bar (Vertical)', exact: true }).click();
  assert.equal(await position(), 'sticky');
  await clickChartAction(preview, 'Show underlying data table');
  await preview.getByRole('region', { name: 'Underlying data', exact: true }).waitFor();
  assert.equal(await position(), 'static');
});

test('Explorer keeps long table headers readable and expanded card filters reachable', async t => {
  const route = '#/explorer?sample=1&e.type=table&e.x=lens&e.by=none&e.m=median_first_export_days' +
    '&e.cols=median_first_export_days,median_edit_seconds_120,photos_per_shooting_day';
  const page = await start(t, route, { hasTouch: true });
  const preview = page.locator('.explorer-preview');
  const table = preview.getByRole('table', { name: 'Underlying data', exact: true });
  const save = page.getByRole('region', { name: 'Save to Dashboard', exact: true });
  const cardFilters = save.locator('.card-filter-settings > summary');
  const position = () => preview.evaluate(el => getComputedStyle(el).position);
  await page.setViewportSize({ width: 1024, height: 720 });
  await table.locator('tbody tr').nth(2).waitFor();
  const actions = table.locator('.chart-table-header-actions');
  const stacked = () => actions.evaluateAll(elements =>
    elements.every(element => getComputedStyle(element).position === 'absolute'));
  assert.equal(await stacked(), true);

  await cardFilters.click();
  assert.equal(await position(), 'static');
  assert.ok(await table.evaluate(element => {
    const wrap = element.closest('.chart-table');
    const header = element.tHead.getBoundingClientRect().height;
    const row = element.tBodies[0].rows[0].getBoundingClientRect().height;
    return wrap.clientHeight >= header + 2 * row;
  }), 'expanded filters leave more than one visible row');
  const saveButton = button(save, 'Save');
  await saveButton.scrollIntoViewIfNeeded();
  assert.ok(await saveButton.evaluate(el => {
    const { top, bottom } = el.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight;
  }));
  await cardFilters.click();
  assert.equal(await position(), 'sticky');

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await position(), 'static');
  assert.equal(await stacked(), true);
  for (const word of ['Estimated', 'Shooting']) {
    const label = table.locator('.chart-table-label').filter({ hasText: word });
    assert.ok(await label.evaluate((element, word) => {
      const text = element.firstChild;
      const index = text.textContent.indexOf(word);
      if (index < 0) return false;
      const range = document.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + word.length);
      return range.getClientRects().length === 1;
    }, word), word + ' fits on one line at 390px');
  }
});

test('Back discards a pending view name without losing Forward on blur', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const name = page.getByRole('textbox', { name: 'View name', exact: true });
  const scale = page.getByRole('group', { name: 'Stack scale' });
  const checkDraft = async (changeTo, expected) => {
    const original = hash(page);
    await button(scale, changeTo).click();
    const changed = hash(page);
    assert.notEqual(changed, original);
    await name.fill('Uncommitted');
    await page.goBack();
    await page.waitForFunction(value => document.getElementById('exp-view-name')?.value === value, expected);
    await name.press('Tab');
    assert.equal(hash(page), original);
    await page.goForward();
    assert.equal(hash(page), changed);
  };

  await button(page, 'Add view').press('Enter');
  await name.and(page.locator(':focus')).waitFor();
  await checkDraft('Count', '');
  assert.equal(await name.getAttribute('placeholder'), 'View 2');
  await name.fill('My kit');
  await name.press('Enter');
  await page.getByRole('tab', { name: 'My kit', selected: true }).waitFor();
  await checkDraft('100%', 'My kit');
  await page.reload();
  await page.getByRole('tab', { name: 'My kit', selected: true }).waitFor();
  assert.equal(await name.inputValue(), 'My kit');
});

test('the final generated tab name stays a placeholder when saving a single chart', async t => {
  const page = await start(t, '#/explorer?sample=1&e.view=1');
  await button(page, 'Remove view').click();
  await page.getByRole('tab', { name: 'View 2', selected: true }).waitFor();
  await page.locator('#exp-view-name:disabled').waitFor();
  const title = await page.locator('.explorer-preview .card-title').first().textContent();
  assert.equal(await page.locator('#exp-save-title').getAttribute('placeholder'), title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  await page.getByRole('heading', { name: title, exact: true }).first().waitFor();
});

test('four custom views keep their limits, fit a half-width card, and save after removing a middle view', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar&e.x=camera&e.by=lens&e.top=4&e.xtop=3');
  await page.setViewportSize({ width: 1101, height: 900 });
  const editor = page.getByRole('tablist', { name: 'Edit view', exact: true });
  const tab = (name, selected) => editor.getByRole('tab', { name, selected, exact: true });
  const add = button(page, 'Add view');
  const viewName = page.getByRole('textbox', { name: 'View name', exact: true });
  const primaryLimit = page.locator('#exp-x-topn');
  const seriesLimit = page.locator('#exp-topn');
  const names = ['Bodies by lens option', 'Lens use by camera', 'Camera and lens counts', 'Most used camera kits'];
  const checkLimits = async index => {
    assert.equal(await primaryLimit.inputValue(), String(3 + index));
    assert.equal(await seriesLimit.inputValue(), String(4 + index));
  };

  await add.press('Enter');
  await viewName.and(page.locator(':focus')).waitFor();
  await tab('View 1').click();
  for (const [index, name] of names.entries()) {
    if (index === 1) await tab('View 2').click();
    else if (index > 1) {
      await add.press('Enter');
      await viewName.and(page.locator(':focus')).waitFor();
    }
    if (index > 0) {
      await primaryLimit.press('ArrowRight');
      await seriesLimit.press('ArrowRight');
    }
    await checkLimits(index);
    await viewName.fill(name);
    await viewName.press('Enter');
    await tab(name, true).waitFor();
  }
  assert.deepEqual(await editor.getByRole('tab').allTextContents(), names);
  await add.and(page.locator(':disabled')).waitFor();

  await tab(names[3]).press('ArrowLeft');
  await tab(names[2], true).and(page.locator(':focus')).waitFor();
  await checkLimits(2);
  await tab(names[2]).press('ArrowRight');
  await tab(names[3], true).and(page.locator(':focus')).waitFor();
  await checkLimits(3);

  const openSavedCard = async title => {
    await openDashboard(page, 'My charts');
    return page.locator('section.card').filter({
      has: page.getByRole('heading', { name: title, exact: true }),
    });
  };
  const title = 'Four kit views';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  const card = await openSavedCard(title);
  await button(page, 'Edit layout').click();
  await page.getByRole('group', { name: `Layout for ${title}` }).getByText('W: ½', { exact: true }).waitFor();
  await button(page, 'Done editing').click();
  const fourViews = chartViews(card);
  await selectedChartView(card, names[3]).waitFor();
  assert.deepEqual(await chartViewLabels(card), names);
  for (const width of [1101, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await fourViews.evaluate(el => {
      const header = el.closest('.card-header');
      return el.scrollWidth <= el.clientWidth + 1 && header.scrollWidth <= header.clientWidth + 1;
    }), `the four-view toolbar overflows at ${width}px`);
  }
  await chooseChartView(card, names[1]);
  await selectedChartView(card, names[1]).waitFor();
  await page.reload();
  await selectedChartView(card, names[1]).waitFor();

  await clickChartAction(card, `Open ${title} in Chart Explorer`);
  await tab(names[1], true).waitFor();
  await checkLimits(1);
  await button(page, 'Remove view').click();
  await tab(names[0], true).waitFor();
  await checkLimits(0);
  const survivors = [0, 2, 3];
  const remaining = survivors.map(index => names[index]);
  assert.deepEqual(await editor.getByRole('tab').allTextContents(), remaining);
  await add.and(page.locator(':enabled')).waitFor();

  const revised = 'Three kit views';
  await page.locator('#exp-save-title').fill(revised);
  await button(page, 'Save as new').click();
  await page.getByText(`Saved "${revised}" to My charts`, { exact: true }).waitFor();
  const revisedCard = await openSavedCard(revised);
  await selectedChartView(revisedCard, names[0]).waitFor();
  await page.reload();
  await selectedChartView(revisedCard, names[0]).waitFor();
  assert.deepEqual(await chartViewLabels(revisedCard), remaining);
  await clickChartAction(revisedCard, `Open ${revised} in Chart Explorer`);
  for (const index of survivors) {
    await tab(names[index]).click();
    await tab(names[index], true).waitFor();
    await checkLimits(index);
  }
});

test('Develop crop opens Plot first, shares rows with Table and restores the selected view', async t => {
  const page = await start(t, '#/develop?sample=1');
  const title = 'Crop Aggressiveness by Lens';
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const plot = (pressed = true) => card.getByRole('button', { name: 'Plot', exact: true, pressed });
  const table = (pressed = true) => card.getByRole('button', { name: 'Table', exact: true, pressed });
  await plot().waitFor();
  assert.deepEqual(await card.locator('.chart-view-switch button').allTextContents(), ['Plot', 'Table']);
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params().get('v.crop'), null);
  await table(false).click();
  await table().waitFor();
  assert.equal(params().get('v.crop'), 'table');
  await card.locator('tbody tr').nth(14).waitFor();
  for (const [full, short, sortName = full] of [
    ['Total Photos', 'Total'], ['Cropped Photos', 'Cropped'],
    ['Average Frame Retained (%)', 'Avg Frame Retained (%)', 'Avg Frame Retained (%)'],
  ]) {
    const header = card.getByRole('columnheader', { name: full, exact: true });
    const sort = button(header, `Sort by ${sortName}`);
    assert.equal(await header.locator('.chart-table-label').innerText(), short);
    assert.equal(await sort.getAttribute('title'), `Sort ${full} ascending`);
  }
  const expected = await card.getByRole('table').evaluate(el => {
    const headers = [...el.tHead.rows[0].cells].map(cell => cell.getAttribute('aria-label'));
    const xIndex = headers.indexOf('Crop Rate (%)');
    const yIndex = headers.indexOf('Average Frame Retained (%)');
    const countIndex = headers.indexOf('Total Photos');
    return [...el.tBodies[0].rows].map(row => ({
      name: row.cells[0].textContent.trim(),
      value: [Number.parseFloat(row.cells[xIndex].textContent), Number.parseFloat(row.cells[yIndex].textContent)],
      count: Number(row.cells[countIndex].textContent.replaceAll(',', '')),
    }));
  });
  const queries = await trackExplorerQueries(page);
  await plot(false).press('Enter');
  await plot().and(page.locator(':focus')).waitFor();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const host = card.locator('.chart-host');
  const result = await page.waitForFunction(({ el, core: { echarts } }) => {
    const option = echarts.getInstanceByDom(el)?.getOption();
    return option?.series[0]?.data.length && {
      x: option.xAxis[0].name, y: option.yAxis[0].name,
      data: option.series[0].data.map(({ name, value, symbolSize }) => ({ name, value, symbolSize })),
    };
  }, { el: await host.elementHandle(), core });
  const option = await result.jsonValue();
  assert.match(option.x, /Crop Rate/i);
  assert.match(option.y, /Frame Retained/i);
  assert.deepEqual(option.data.map(({ name, value }) => ({ name, value })), expected.map(({ name, value }) => ({ name, value })));
  const largest = Math.max(...expected.map(row => row.count));
  const maxSize = Math.max(...option.data.map(point => point.symbolSize));
  for (const [index, point] of option.data.entries()) {
    const expectedSize = Math.max(13, maxSize * Math.sqrt(expected[index].count / largest));
    assert.ok(Math.abs(point.symbolSize - expectedSize) < 0.001);
  }
  assert.ok(new Set(option.data.map(point => point.symbolSize)).size > 2);
  assert.equal(await queries(), 0);
  assert.equal(params().get('v.crop'), null);

  await page.goBack();
  await table().waitFor();
  await page.goForward();
  await plot().waitFor();
  await page.reload();
  await plot().waitFor();
  await page.setViewportSize({ width: 320, height: 750 });
  assert.ok(await card.locator('.card-header').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  const resizedCore = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const chartInsets = await page.waitForFunction(({ el, core: { echarts } }) => {
    const chart = echarts.getInstanceByDom(el);
    if (!chart || chart.getWidth() !== el.clientWidth) return false;
    const data = chart.getModel().getSeriesByIndex(0).getData();
    if (data.count() !== 15) return false;
    function fits(element) {
      const bounds = element.getBoundingRect().clone();
      const transform = element.getComputedTransform();
      if (transform) bounds.applyTransform(transform);
      return bounds.x >= 0 && bounds.y >= 0
        && bounds.x + bounds.width <= chart.getWidth() && bounds.y + bounds.height <= chart.getHeight();
    }
    return {
      width: chart.getWidth(), height: chart.getHeight(),
      bubbles: Array.from({ length: data.count() }, (_, i) => fits(data.getItemGraphicEl(i).getSymbolPath())),
      labels: Array.from({ length: data.count() }, (_, i) => data.getItemGraphicEl(i).getSymbolPath().getTextContent())
        .filter(label => label && !label.ignore)
        .map(label => ({ name: label.style.text, fits: fits(label) })),
    };
  }, { el: await host.elementHandle(), core: resizedCore });
  const insets = await chartInsets.jsonValue();
  assert.ok(insets.width < 320 && insets.bubbles.every(Boolean));
  assert.deepEqual(insets.labels.map(label => label.name).sort(), ['↑ Nikkor Z 14-30mm f/4 S', '↓ FE 35mm F1.4 ZA']);
  assert.ok(insets.labels.every(label => label.fits), 'extreme labels fit in the mobile canvas');
  const [download] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(card, `Save ${title} screenshot as PNG`),
  ]);
  const png = await readFile(await download.path());
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 2 * insets.width);
  assert.equal(png.readUInt32BE(20), 2 * insets.height);
  await button(card, `View ${title} full screen`).click();
  await card.and(page.locator('.is-fullscreen')).locator('.chart-host canvas').first().waitFor();
  await page.keyboard.press('Escape');
  await button(card, `View ${title} full screen`).waitFor();
});

test('Develop bounds a plot of cropped photos and keeps edge bubbles clickable', async t => {
  const page = await start(t, '#/develop?sample=1&develop=cropped,ai_masks&v.crop=plot');
  await page.setViewportSize({ width: 320, height: 800 });
  const title = 'Crop Aggressiveness by Lens';
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const host = card.locator('.chart-host');
  const charts = await page.evaluateHandle(async () => (await import('/src/lib/echartsCore.ts')).echarts);

  async function readEdge(single = false) {
    await waitForChartPng(card);
    await host.scrollIntoViewIfNeeded();
    const result = await page.waitForFunction(({ el, charts, single }) => {
      const chart = charts.getInstanceByDom(el);
      const plotted = chart?.getOption()?.series?.[0]?.data;
      if (!plotted?.length || (single ? plotted.length !== 1 : plotted.length < 2)) return false;
      const axis = chart.getModel().getComponent('xAxis').axis;
      const [point] = plotted.filter(point => point.name).sort((a, b) => a.value[1] - b.value[1]);
      const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, point.value);
      const bounds = el.getBoundingClientRect();
      return {
        extent: axis.scale.getExtent(),
        ticks: axis.scale.getTicks().map(tick => tick.value),
        showsMaximum: chart.getZr().storage.getDisplayList().some(item => item.style?.text === '100%'),
        rates: plotted.map(point => point.value[0]),
        fits: x + point.symbolSize / 2 < chart.getWidth(),
        name: point.name, x: x + bounds.left, y: y + bounds.top,
      };
    }, { el: await host.elementHandle(), charts, single });
    const edge = await result.jsonValue();
    assert.deepEqual(edge.extent, [90, 100]);
    assert.ok(edge.ticks.every(tick => tick >= 90 && tick <= 100));
    assert.ok(edge.showsMaximum, '100% is drawn at the right axis edge');
    assert.ok(edge.rates.every(rate => rate === 100));
    assert.ok(edge.fits, 'A complete bubble fits at the 100% edge');
    return edge;
  }

  const point = await readEdge();
  await page.mouse.click(point.x, point.y);
  const params = url => new URLSearchParams(url.hash.split('?')[1]);
  await page.waitForURL(url => params(url).get('lens') === point.name);
  const selected = await readEdge(true);
  assert.equal(selected.name, point.name);
  await page.mouse.click(selected.x, selected.y);
  await page.waitForURL(url => !params(url).has('lens'));
  await readEdge();
});

test('Develop opens the selected crop scatter with both views and saves it to a custom dashboard', async t => {
  const page = await start(t, '#/develop?sample=1&v.crop=plot');
  const cropTitle = 'Crop Aggressiveness by Lens';
  const source = page.locator('section.card').filter({ has: page.getByRole('heading', { name: cropTitle, exact: true }) });
  await clickChartAction(source, `Open ${cropTitle} in Chart Explorer`);
  await active(page, 'Chart Explorer');
  const editor = page.getByRole('tablist', { name: 'Edit view', exact: true });
  const tab = (name, selected) => editor.getByRole('tab', { name, selected, exact: true });
  await tab('Plot', true).waitFor();
  assert.deepEqual(await editor.getByRole('tab').allTextContents(), ['Plot', 'Table']);
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.get('e.type'), 'scatter');
  assert.equal(params.get('e.m'), 'crop_rate');
  assert.equal(params.get('e.ym'), 'avg_frame_retained_pct');
  assert.equal(params.get('e.rank'), 'cropped');
  assert.equal(params.get('e.min'), '10');
  assert.equal(await page.locator('#exp-save-title').getAttribute('placeholder'), cropTitle);
  const preview = page.locator('.explorer-preview');
  await preview.locator('.chart-host canvas').first().waitFor();
  await preview.getByText(/Size = matching photos/).waitFor();
  await tab('Table').click();
  await preview.locator('tbody tr').nth(14).waitFor();
  assert.equal(await preview.getByText(/Size = matching photos/).count(), 0);
  await tab('Plot').click();
  await tab('Plot', true).waitFor();
  const title = 'Lens crop comparison';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const selected = name => card.getByRole('button', { name, exact: true, pressed: true });
  await selected('Plot').waitFor();
  await page.reload();
  await selected('Plot').waitFor();
  await card.getByText(/Size = matching photos/).waitFor();
  await button(card, 'Table').click();
  await selected('Table').waitFor();
  await card.locator('tbody tr').nth(14).waitFor();
});

test('Explorer limits edits by UTC dates independently of capture dates and saves the window', async t => {
  const page = await start(t, '#/explorer?sample=1&y=2020&e.type=bar&e.by=none&e.m=develop_actions&e.tool=exposure');
  const params = () => new URLSearchParams(hash(page).split('?')[1]);
  const exposure = async () => (await readExplorerYearSeries(page, 1)).series[0].data;
  assert.deepEqual(await exposure(), [204, 8, 18, 21, 12]);
  await page.setViewportSize({ width: 320, height: 640 });
  await button(page, 'Edit dates, All dates').click();
  const dialog = page.getByRole('dialog', { name: 'Edit dates (UTC)' });
  await dialog.getByRole('grid').waitFor();
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  await button(dialog, 'Type a date or range').click();
  const entry = dialog.getByRole('textbox', { name: 'Date or range' });
  await entry.fill('2025-01-01..2020-12-31');
  assert.ok(await button(dialog, 'Apply').isDisabled());
  await entry.fill('2025-01-01..2025-12-31');
  await button(dialog, 'Apply').click();
  assert.equal(params().get('y'), '2020');
  assert.equal(params().get('e.from'), '2025-01-01');
  assert.equal(params().get('e.to'), '2025-12-31');
  assert.deepEqual(await exposure(), [21]);
  const [file] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(page.locator('.explorer-preview'), 'Download underlying data as CSV'),
  ]);
  assert.match(await readFile(await file.path(), 'utf8'), /exposure,2025-01-01,2025-12-31$/);
  await page.reload();
  await button(page, 'Edit dates, 2025').waitFor();
  assert.deepEqual(await exposure(), [21]);
  await saveFirstChart(page, 'Exposure Actions by Edit Year (UTC)');
  await openDashboard(page, 'My charts');
  const saved = page.locator('.custom-board-slot').filter({ hasText: 'Exposure Actions by Edit Year' });
  await saved.getByText(/Edit dates: 2025 · Capture dates: 2020/).waitFor();
  await page.goBack();
  await button(page, 'Edit dates, 2025').click();
  await button(dialog, 'Clear').click();
  assert.equal(params().get('y'), '2020');
  assert.equal(params().has('e.from'), false);
  assert.deepEqual(await exposure(), [204, 8, 18, 21, 12]);
});

test('Explorer Calendar limits both the visible days and the export to the activity range', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=calendar&e.activity=develop&e.period=2019-06&e.from=2019-06-26&e.to=2019-06-26');
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  await card.getByRole('button', { name: /June 26, 2019, 11 Develop actions/ }).waitFor();
  assert.equal(await card.locator('.activity-calendar-days button:enabled').count(), 1);
  const [file] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(card, 'Download calendar totals as CSV'),
  ]);
  const csv = (await readFile(await file.path(), 'utf8')).trim().split(/\r?\n/);
  assert.deepEqual(csv, [
    'Period,Measure,Count,Granularity,Clock,activity_from_utc,activity_to_utc',
    '2019-06-26,Develop Actions,11,day,UTC,2019-06-26,2019-06-26',
  ]);
  await button(card, 'Exports').click();
  await button(page, 'Export dates, 26 Jun 2019').waitFor();
  await button(card, 'Captures').click();
  assert.doesNotMatch(hash(page), /e\.(from|to)=/);
  await button(card, 'Edits').click();
  await button(page, 'Edit dates, All dates').waitFor();
});

test('Explorer remembers Develop tools per view when switching subjects', async t => {
  const page = await start(t, '#/explorer?sample=1&y=2026');
  const subjects = page.getByRole('group', { name: 'Explore by' });
  const viewTabs = page.getByRole('tablist', { name: 'Edit view' });
  await button(subjects, 'Develop').click();
  await selectPreset(page, 'Compare Develop Tools');
  await chooseTools(page, 'Contrast', 'Crop');
  await button(page, 'Add view').click();
  await viewTabs.getByRole('tab', { name: 'View 2', selected: true }).waitFor();
  const developHash = hash(page);
  await button(subjects, 'Exports').click();
  await button(subjects, 'Develop').click();
  assert.equal(hash(page), developHash);
  await viewTabs.getByRole('tab', { name: 'View 1', exact: true }).click();
  await viewTabs.getByRole('tab', { name: 'View 1', selected: true }).waitFor();
  await page.getByText('Contrast, Crop', { exact: true }).waitFor();
});

test('Explorer Calendar names the export clock and explains an empty video selection', async t => {
  const route = '#/explorer?sample=1&e.type=calendar&e.activity=exports&e.period=2025-11-22';
  const page = await start(t, route);
  const card = page.getByRole('region', { name: 'Activity Calendar', exact: true });
  const [file] = await Promise.all([page.waitForEvent('download'), clickChartAction(card, 'Download calendar totals as CSV')]);
  const lines = (await readFile(await file.path(), 'utf8')).trim().split(/\r?\n/);
  assert.equal(lines[0], 'Period,Measure,Count,Granularity,Clock');
  const occupied = lines.slice(1).filter(line => !line.includes(',0,hour,UTC'));
  assert.deepEqual(occupied, [
    '2025-11-22T18:00:00Z,Exports,1,hour,UTC',
    '2025-11-22T20:00:00Z,Exports,1,hour,UTC',
    '2025-11-22T23:00:00Z,Exports,22,hour,UTC',
  ]);
  await page.evaluate(hash => { location.hash = hash; }, `${route}&media=v`);
  await card.getByText(/The Export Calendar counts recorded still-photo exports/).waitFor();
  assert.equal(await card.getByRole('button', { name: /Filter to/ }).count(), 0);
});

for (const width of [320, 390]) {
  test(`welcome chart focus clears the pinned filters at ${width}px and Back keeps the slide`, async t => {
    const page = await start(t, '', { hasTouch: true });
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const pause = button(page, 'Pause auto-advance');
    await pause.click();
    const markers = page.getByRole('navigation', { name: 'Choose a chart slide' });
    const activeMarker = markers.locator('button[aria-current="true"]');
    await activeMarker.focus();
    assert.equal(await markers.locator('button[tabindex="0"]').count(), 1);
    await page.keyboard.press('Tab');
    await button(page, 'Next chart').and(page.locator(':focus')).waitFor();
    await activeMarker.focus();
    await page.keyboard.press('ArrowRight');
    await activeMarker.and(page.getByRole('button', { name: /ISO after 18:00/ })).and(page.locator(':focus')).waitFor();
    await page.getByRole('link', { name: /Explore this example.*ISO after 18:00/ }).click();

    const result = page.locator('.explorer-preview .card-title');
    await result.and(page.locator(':focus')).waitFor();
    await page.waitForFunction(() => {
      const title = document.querySelector('.explorer-preview .card-title');
      const pin = document.querySelector('.filter-surface[data-docked="true"]');
      if (!title || !pin || document.activeElement !== title) return false;
      const rect = title.getBoundingClientRect();
      return rect.top >= pin.getBoundingClientRect().bottom && rect.bottom < innerHeight * 0.65;
    }, undefined, { timeout: 3000 }).catch(async error => {
      const geometry = await page.evaluate(() => {
        const title = document.querySelector('.explorer-preview .card-title');
        const pin = document.querySelector('.filter-surface');
        return { title: title?.getBoundingClientRect().toJSON(), pin: pin?.getBoundingClientRect().toJSON(),
          docked: pin?.dataset.docked, scroll: scrollY, focused: document.activeElement === title };
      });
      throw new Error(JSON.stringify(geometry), { cause: error });
    });
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest(
      '.explorer-preview .card-header :is(.card-toolbar, .card-actions)'
    ))), true);
    await page.goBack();
    await activeMarker.and(page.getByRole('button', { name: /ISO after 18:00/ })).waitFor();
    await button(page, 'Resume auto-advance').waitFor();
    await page.getByRole('link', { name: /Explore this example.*ISO after 18:00/ }).and(page.locator(':focus')).waitFor();
    await page.waitForFunction(() => {
      const rect = document.querySelector('.carousel-marker[aria-current="true"]').getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight;
    });
  });
}

test('View chart jumps from a mobile preset to its result without changing the link', async t => {
  const page = await start(t, '#/explorer?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.clock.setFixedTime(new Date('2030-03-20T16:00:00Z'));
  await selectPreset(page, 'Activity Calendar');
  await page.getByRole('region', { name: 'Activity Calendar', exact: true })
    .getByRole('heading', { name: 'Decades', exact: true }).waitFor();
  const selected = hash(page);
  const presets = page.getByRole('region', { name: 'Quick Presets' });
  await button(presets, 'View chart').tap();
  const result = page.locator('.explorer-preview .card-title');
  await result.and(page.locator(':focus')).waitFor();
  await page.waitForFunction(() => {
    const title = document.activeElement;
    const pin = document.querySelector('.filter-surface[data-docked="true"]');
    return pin && title.getBoundingClientRect().top >= pin.getBoundingClientRect().bottom;
  });
  assert.equal(hash(page), selected);
});
