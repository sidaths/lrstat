import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { button, registerNavigationFixture } from './browser/navigation-fixture.mjs';
import { openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';
import { holdWorkspaceLock } from './workspace-lock.mjs';
import {
  chartCard as card, chartMinimum, chartViewLabels, chartViewPicker, chooseChartView, clickChartAction,
  directChartViews, previewChart, selectedChartView, waitForChartPng,
} from './browser/chart-toolbar.mjs';

const { start } = registerNavigationFixture(import.meta.url);
const frames = page => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(resolve))));
const actions = scope => button(scope, 'Chart actions');
const menu = scope => scope.getByRole('menu', { name: /^Chart actions for / });
const focused = page => page.locator(':focus');

function measureTitleRow(owner) {
  return owner.locator('.card-header').evaluate(header => {
    const width = selector => header.querySelector(selector)?.getBoundingClientRect().width ?? 0;
    const gap = element => parseFloat(getComputedStyle(element).columnGap);
    const actions = header.querySelector('.chart-actions');
    const toolbar = header.querySelector('.card-toolbar');
    const actionWidth = width('[data-fullscreen-toggle]');
    const actionCount = actions.querySelectorAll('.chart-action-direct').length;
    const title = width('.chart-header-title-size');
    const options = header.querySelector('.chart-header-options');
    const optionsWidth = Math.max(width('.chart-header-options'), options?.scrollWidth ?? 0);
    const withOptions = view => view + optionsWidth + (optionsWidth ? gap(toolbar) : 0);
    const titleWithMenu = title + 2 * gap(header) + 2 * actionWidth + gap(actions);
    return {
      available: header.getBoundingClientRect().width,
      tabsInline: titleWithMenu + withOptions(width('.chart-view-tabs-size')),
      pickerInline: titleWithMenu + withOptions(width('.chart-view-picker-size')),
      allActionsOnly: title + gap(header) + actionWidth + actionCount * (actionWidth + gap(actions)),
    };
  });
}

async function assertToolbarGeometry(owner, { below, collapsed }) {
  const layout = await owner.locator('.card-header').evaluate(el => {
    const box = node => node?.getBoundingClientRect().toJSON();
    const find = selector => box(el.querySelector(selector));
    return {
      header: box(el),
      title: find('.card-title'),
      subtitle: find('.card-subtitle'),
      toolbar: find('.card-toolbar'),
      fullscreen: find('[data-fullscreen-toggle]'),
      caret: find('.chart-actions-trigger'),
      fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 &&
        [el, ...el.querySelectorAll('.card-toolbar, .chart-view-switch, .chart-view-picker, .card-actions')]
          .filter(node => node.getClientRects().length > 0).every(node => node.scrollWidth <= node.clientWidth + 1),
    };
  });
  const { header, title, subtitle, toolbar, fullscreen, caret, fits } = layout;
  assert.ok(fits, 'Header and viewport contain the controls');
  assert.ok(title.top < fullscreen.bottom && title.bottom > fullscreen.top, 'Fullscreen stays on the title row');
  assert.ok(title.bottom <= subtitle.top + 1, 'Subtitle follows the title');
  assert.equal(toolbar.top >= subtitle.bottom - 1, below, JSON.stringify(layout));
  if (below) assert.ok(Math.abs(toolbar.right - header.right) <= 1, 'Second row aligns with the right card edge');
  if (collapsed) {
    assert.ok(Math.abs(caret.right - header.right) <= 1, 'Caret takes the rightmost slot');
    assert.ok(fullscreen.right <= caret.left && caret.left - fullscreen.right <= 8, 'Fullscreen is directly left of the caret');
  } else {
    assert.ok(!caret || caret.width === 0, 'No reserved space for a hidden caret');
    assert.ok(Math.abs(fullscreen.right - header.right) <= 1, 'Fullscreen takes the rightmost slot');
  }
}

test('chart widths collapse actions before views and use the second row for direct views that fit', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: false });
  const title = 'Shots per Year by Camera Model';
  const owner = card(page, title);
  await page.setViewportSize({ width: 1440, height: 860 });
  await waitForChartPng(owner);
  await directChartViews(owner).waitFor();
  await assertToolbarGeometry(owner, { below: false, collapsed: false });
  assert.deepEqual(await chartViewLabels(owner), ['Models', 'Brands', 'Sensor']);
  const explorer = button(owner, `Open ${title} in Chart Explorer`);
  await explorer.focus();

  await page.setViewportSize({ width: 704, height: 840 });
  await actions(owner).and(focused(page)).waitFor();
  const medium = await measureTitleRow(owner);
  const tabShortfall = medium.tabsInline - medium.available;
  if (tabShortfall > 0) {
    await chartViewPicker(owner).waitFor();
    await assertToolbarGeometry(owner, { below: false, collapsed: true });
    // Check the intermediate layout as soon as the measured tabs fit beside
    // the menu, even if the font or scrollbar leaves less room at 704px.
    await page.setViewportSize({ width: 704 + Math.ceil(tabShortfall) + 1, height: 840 });
  }
  await directChartViews(owner).waitFor();
  await assertToolbarGeometry(owner, { below: false, collapsed: true });

  await page.setViewportSize({ width: 620, height: 840 });
  await frames(page);
  const narrow = await measureTitleRow(owner);
  const below = narrow.pickerInline > narrow.available;
  await (below ? directChartViews(owner) : chartViewPicker(owner)).waitFor();
  await selectedChartView(owner, 'Models').waitFor();
  await assertToolbarGeometry(owner, { below, collapsed: !below || narrow.allActionsOnly > narrow.available });

  await page.setViewportSize({ width: 390, height: 840 });
  await directChartViews(owner).waitFor();
  await frames(page);
  assert.deepEqual(await chartViewLabels(owner), ['Models', 'Brands', 'Sensor']);
  await assertToolbarGeometry(owner, { below: true, collapsed: true });
  await directChartViews(owner).getByRole('button', { name: 'Models', exact: true }).focus();

  await page.setViewportSize({ width: 320, height: 840 });
  await selectedChartView(owner, 'Models').and(focused(page)).waitFor();
  await chartViewPicker(owner).waitFor();
  await assertToolbarGeometry(owner, { below: true, collapsed: true });
  const scale = await owner.getByRole('button', { name: 'Count', exact: true }).boundingBox();
  const picker = await chartViewPicker(owner).boundingBox();
  assert.ok(scale.y < picker.y + picker.height && scale.y + scale.height > picker.y &&
    scale.x + scale.width <= picker.x, 'The scale and compact view share one row at 320px');
  assert.deepEqual(await chartViewLabels(owner), ['Models', 'Brands', 'Sensor']);
  await chooseChartView(owner, 'Brands', { keyboard: true });
  const brands = card(page, 'Shots per Year by Camera Brand');
  await selectedChartView(brands, 'Brands').and(focused(page)).waitFor();
  await waitForChartPng(brands);
  await clickChartAction(brands, 'Open Shots per Year by Camera Brand in Chart Explorer');
  await page.getByRole('tab', { name: 'Brands', exact: true, selected: true }).waitFor();
});

test('Ratings Distribution restores direct actions when only its options need a second row', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: false });
  const title = 'Ratings Distribution';
  const owner = card(page, title);
  const explore = button(owner, `Open ${title} in Chart Explorer`);
  await waitForChartPng(owner);

  for (const [width, below, collapsed] of [
    [1280, false, true], [1130, true, false], [320, true, true], [1130, true, false],
  ]) {
    await page.setViewportSize({ width, height: 840 });
    await frames(page);
    await assertToolbarGeometry(owner, { below, collapsed });
    assert.equal(await explore.isVisible(), !collapsed, `Direct action at ${width}px`);
    assert.equal(await actions(owner).isVisible(), collapsed, `Actions menu at ${width}px`);
  }
});

test('compact actions keep fullscreen reachable and restore focus after download or dialog', async t => {
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 540 });
  const title = 'Shots per Year by Camera Model';
  const owner = card(page, title);
  await waitForChartPng(owner);
  const expand = button(owner, `View ${title} full screen`);
  const leave = button(owner, `Exit full screen for ${title}`);
  const caret = actions(owner);
  const list = menu(owner);
  await caret.press('Enter');
  await list.waitFor();
  await expand.click();
  await list.waitFor({ state: 'hidden' });
  await leave.and(focused(page)).waitFor();
  await caret.press('Enter');
  const explorer = list.getByRole('menuitem', { name: `Open ${title} in Chart Explorer`, exact: true });
  const add = list.getByRole('menuitem', { name: `Add ${title} to dashboard`, exact: true });
  const png = list.getByRole('menuitem', { name: `Save ${title} screenshot as PNG`, exact: true });
  await explorer.and(focused(page)).waitFor();
  assert.equal(await caret.getAttribute('aria-expanded'), 'true');
  assert.equal(await caret.getAttribute('aria-controls'), await list.getAttribute('id'));
  await page.keyboard.press('End');
  await png.and(focused(page)).waitFor();

  // When export pauses to re-render the plot, keep focus on a visible
  // action rather than dropping it to the background of the dialog.
  await page.setViewportSize({ width: 1440, height: 840 });
  await list.waitFor({ state: 'hidden' });
  await frames(page);
  await waitForChartPng(owner);
  await owner.locator('.chart-actions button:enabled:visible:focus').waitFor();
  await page.setViewportSize({ width: 320, height: 540 });
  await caret.waitFor();
  await frames(page);
  await waitForChartPng(owner);
  await caret.press('ArrowUp');
  await png.and(focused(page)).waitFor();
  await page.keyboard.press('Escape');
  await caret.and(focused(page)).waitFor();
  await list.waitFor({ state: 'hidden' });
  await leave.waitFor();
  await page.keyboard.press('Escape');
  await expand.and(focused(page)).waitFor();

  await caret.press('Enter');
  await page.keyboard.press('ArrowDown');
  await add.and(focused(page)).waitFor();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add to dashboard', exact: true });
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await caret.and(focused(page)).waitFor();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    clickChartAction(owner, `Save ${title} screenshot as PNG`),
  ]);
  assert.equal((await readFile(await download.path())).subarray(1, 4).toString(), 'PNG');
  await caret.and(focused(page)).waitFor();
});

test('saved four-view card keeps a compact Min label, selection and one popup at a time', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=hbar&e.x=camera&e.by=none&e.m=pick_rate&e.min=10&e.showmin=1' +
    '&e.view=1&e.n=4&e.label1=Pick+rate+by+camera&e.label2=Rating+mix+by+model&e.label3=Equivalent+focal+length&e.label4=Most+used+camera+kits' +
    '&e.alt.x=rating&e.alt.m=count&e.alt2.x=focal_length_35mm_bucket&e.alt2.m=count&e.alt3.x=lens&e.alt3.m=count',
  { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 860 });
  const explorer = previewChart(page);
  const rate = explorer.getByRole('group', { name: 'Culling rate', exact: true });
  await rate.waitFor();
  await chartMinimum(explorer).waitFor();
  await chartViewPicker(explorer).waitFor();
  await frames(page);
  const [rateBox, minBox, viewBox] = await Promise.all([
    rate.boundingBox(), chartMinimum(explorer).boundingBox(), chartViewPicker(explorer).boundingBox(),
  ]);
  assert.ok(rateBox.y < minBox.y + minBox.height && minBox.y < rateBox.y + rateBox.height,
    'Explorer rate and minimum controls share a row');
  assert.ok(viewBox.y >= Math.max(rateBox.y + rateBox.height, minBox.y + minBox.height) - 1,
    'Long Explorer views use a separate row from the rate and minimum controls');
  assert.ok(await chartViewPicker(explorer).locator('.chart-picker-label > [aria-hidden=false]')
    .evaluate(label => label.scrollWidth <= label.clientWidth + 1), 'Explorer selected view label fits at 320px');
  await page.setViewportSize({ width: 1280, height: 860 });

  const title = 'Camera Model Pick Rates Across the Catalog';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const owner = card(page, title);
  const minimum = chartMinimum(owner);
  const picker = chartViewPicker(owner);
  const minLabel = minimum.locator('.chart-picker-label > [aria-hidden=false]');
  const choose = owner.getByRole('listbox', { name: 'Minimum group size', exact: true });
  const viewOptions = owner.getByRole('listbox', { name: 'Chart view', exact: true });
  const labels = ['Pick rate by camera', 'Rating mix by model', 'Equivalent focal length', 'Most used camera kits'];

  for (const width of [1101, 390, 320]) {
    await page.setViewportSize({ width, height: 860 });
    await picker.waitFor();
    await frames(page);
    const { available, allActionsOnly } = await measureTitleRow(owner);
    await assertToolbarGeometry(owner, { below: true, collapsed: allActionsOnly > available });
    assert.equal(await minimum.getAttribute('aria-label'), 'Minimum group size, 10+');
    assert.equal(await minLabel.innerText(), 'Min: 10+');
    assert.deepEqual(await chartViewLabels(owner), labels);
  }
  const phoneFit = await owner.locator('.card-header').evaluate(header => {
    const min = header.querySelector('.chart-minimum');
    const picker = header.querySelector('.chart-view-picker');
    const left = min.getBoundingClientRect();
    const right = picker.getBoundingClientRect();
    const toolbar = header.querySelector('.card-toolbar');
    const options = header.querySelector('.chart-header-options').getBoundingClientRect().width;
    const reservedPicker = header.querySelector('.chart-view-picker-size').getBoundingClientRect().width;
    const needed = options + reservedPicker + parseFloat(getComputedStyle(toolbar).columnGap);
    return {
      fitsOneRow: needed <= toolbar.getBoundingClientRect().width,
      sideBySide: left.right <= right.left + 1 && left.top < right.bottom && right.top < left.bottom,
      pickerBelow: right.top >= left.bottom - 1,
      labelsFit: [min, picker].every(control => {
        const label = control.querySelector('.chart-picker-label > [aria-hidden=false]');
        return label.scrollWidth <= label.clientWidth + 1;
      }),
    };
  });
  assert.equal(phoneFit.sideBySide, phoneFit.fitsOneRow, 'Share a row when both controls fit at 320px');
  assert.ok(phoneFit.fitsOneRow || phoneFit.pickerBelow, 'Wrap the view picker below Minimum when it needs room');
  assert.ok(phoneFit.labelsFit, 'Selected labels are fully visible at 320px');
  await minimum.press('Enter');
  await choose.getByRole('option', { name: '10+', exact: true, selected: true }).and(focused(page)).waitFor();
  assert.deepEqual(await choose.getByRole('option').allTextContents(), ['None', '10+', '50+', '100+']);
  await page.keyboard.press('ArrowDown');
  await choose.getByRole('option', { name: '50+', exact: true }).and(focused(page)).waitFor();
  await holdWorkspaceLock(page, async () => {
    await page.keyboard.press('Enter');
    await choose.waitFor({ state: 'hidden' });
    await minimum.and(page.locator(':disabled')).waitFor();
  });
  await minimum.and(focused(page)).waitFor();
  await owner.getByText(/At least 50 observations per group/).waitFor();
  assert.equal(await minLabel.innerText(), 'Min: 50+');

  await minimum.click();
  await choose.waitFor();
  await picker.click();
  await choose.waitFor({ state: 'hidden' });
  await viewOptions.getByRole('option', { name: labels[0], selected: true }).and(focused(page)).waitFor();
  await minimum.click();
  await viewOptions.waitFor({ state: 'hidden' });
  await choose.getByRole('option', { name: '50+', exact: true, selected: true }).and(focused(page)).waitFor();
  await page.keyboard.press('Escape');
  await minimum.and(focused(page)).waitFor();
  await chooseChartView(owner, labels[1], { keyboard: true });
  await selectedChartView(owner, labels[1]).and(focused(page)).waitFor();
  await minimum.waitFor({ state: 'hidden' });
  await chooseChartView(owner, labels[0], { keyboard: true });
  await selectedChartView(owner, labels[0]).and(focused(page)).waitFor();
  assert.equal(await minLabel.innerText(), 'Min: 50+');

  await minimum.press('Enter');
  await holdWorkspaceLock(page, async () => {
    await choose.getByRole('option', { name: '100+', exact: true }).press('Enter');
    await minimum.and(page.locator(':disabled')).waitFor();
    await picker.focus();
    await picker.and(focused(page)).waitFor();
  });
  await owner.getByText(/At least 100 observations per group/).waitFor();
  await picker.and(focused(page)).waitFor();
  await page.reload();
  await minimum.waitFor();
  await owner.getByText(/At least 100 observations per group/).waitFor();
  assert.equal(await minLabel.innerText(), 'Min: 100+');
  await frames(page);
  await assertToolbarGeometry(owner, { below: true, collapsed: true });
});

test('Overview action spacing follows the pointer across the dashboard column breakpoint', async t => {
  const titles = ['Color Labels', 'Shooting Cadence by Hour of Day'];
  for (const hasTouch of [false, true]) {
    const page = await start(t, '#/overview?sample=1', { hasTouch });
    const panels = titles.map(title => card(page, title));
    for (const panel of panels) await panel.locator('[data-fullscreen-toggle]').waitFor();

    // Compare the third-width and half-width panels before and after they stack.
    for (const width of hasTouch ? [1130, 390] : [1130, 1100, 1101]) {
      await page.setViewportSize({ width, height: 844 });
      await frames(page);
      const [third, half] = await Promise.all(panels.map(panel => panel.boundingBox()));
      assert.equal(third.width < half.width, width > 1100, `Overview columns at ${width}px`);

      for (const [index, panel] of panels.entries()) {
        const buttons = await panel.locator('.chart-actions > button:visible').evaluateAll(nodes =>
          nodes.map(node => node.getBoundingClientRect().toJSON()));
        const context = `${titles[index]} at ${width}px with ${hasTouch ? 'touch' : 'mouse'}`;
        const size = hasTouch ? 44 : 30;
        assert.ok(hasTouch ? buttons.length >= 2 : buttons.length === 4, context);
        for (const [i, rect] of buttons.entries()) {
          assert.equal(rect.width, size, context);
          assert.equal(rect.height, size, context);
          assert.equal(rect.top, buttons[0].top, context);
          if (i) assert.equal(rect.left - buttons[i - 1].right, 4, context);
        }
      }
    }
  }
});
