import { chartCard, chartViews, chooseChartView, clickChartAction, getChartAction, previewChart, selectedChartView } from './browser/chart-toolbar.mjs';
import { holdWorkspaceLock } from './workspace-lock.mjs';
import { selectPreset } from './explorer-preset.mjs';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEmptyDashboard, openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';
import { registerNavigationFixture, active, button, countedCheckbox, hash, link, total, trackExplorerQueries } from './browser/navigation-fixture.mjs';

const { app, start } = registerNavigationFixture(import.meta.url);

async function failNextFilterUrl(page, fragment) {
  await page.evaluate(fragment => {
    const original = history.replaceState;
    history.replaceState = function (...args) {
      if (String(args[2]).includes(fragment)) {
        history.replaceState = original;
        throw new DOMException('Could not update the selected history entry', 'SecurityError');
      }
      return original.apply(this, args);
    };
  }, fragment);
}

test('Gear lens spec links keep unknown secondary values visible', async t => {
  const page = await start(t, '#/gear?sample=1');
  for (const [title, category, breakdown] of [
    ['Prime vs. Zoom', 'lens_type', 'lens_speed_class'],
    ['Lens Speed Class', 'lens_speed_class', 'lens_type'],
  ]) {
    await clickChartAction(chartCard(page, `${title}`), `Open ${title} in Chart Explorer`);
    await active(page, 'Chart Explorer');
    const params = new URLSearchParams(hash(page).split('?')[1]);
    assert.equal(params.get('e.x'), category);
    assert.equal(params.get('e.by'), breakdown);
    assert.equal(params.get('e.bunk'), '1');
    assert.equal(await page.getByRole('checkbox', { name: 'Keep Unknown in the breakdown' }).isChecked(), true);
    await page.goBack();
    await active(page, 'Gear & Optics');
  }
});

async function readHeatmap(plot) {
  const page = plot.page();
  const host = await plot.elementHandle();
  const charts = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  try {
    const reading = await page.waitForFunction(({ host, charts: { echarts } }) => {
      const option = echarts.getInstanceByDom(host)?.getOption();
      const values = option?.series?.[0]?.data;
      if (!values?.length || option.series[0].type !== 'heatmap') return false;
      const xs = option.xAxis[0].data;
      const ys = option.yAxis[0].data;
      return { xs, ys, cells: values.map(([x, y, metric]) => [xs[x], ys[y], metric]) };
    }, { host, charts });
    return await reading.jsonValue();
  } finally {
    await charts.dispose();
    await host.dispose();
  }
}

for (const [tab, title, fixedX, fixedY] of [
  ['overview', 'Shooting Activity: Year × Month', 1, 12],
  ['gear', 'Focal Length (35mm) × Aperture Heatmap', 11, 9],
]) {
  test(`${tab} heatmap keeps empty buckets in Explorer links and saved cards`, async t => {
    const page = await start(t, `#/${tab}?sample=1&d=2023-12-31..2024-01-01`);
    const dashboard = page.locator('section.card').filter({
      has: page.getByRole('heading', { name: title, exact: true }),
    });
    const source = await readHeatmap(dashboard.locator('.chart-host'));
    assert.equal(source.xs.length, fixedX);
    assert.equal(source.ys.length, fixedY);
    assert.ok(source.cells.length < fixedX * fixedY);

    await clickChartAction(chartCard(page, `${title}`), `Open ${title} in Chart Explorer`);
    const explorer = page.locator('.explorer-layout .chart-host');
    assert.deepEqual(await readHeatmap(explorer), source);
    await page.reload();
    assert.deepEqual(await readHeatmap(explorer), source);

    const [file] = await Promise.all([
      page.waitForEvent('download'), clickChartAction(previewChart(page), 'Download underlying data as CSV'),
    ]);
    const csv = (await readFile(await file.path(), 'utf8')).trim().split('\n').slice(1);
    assert.deepEqual(csv.map(row => row.split(',').slice(0, 4).join(',')),
      source.cells.map(([x, y, count]) => `"${x}","${y}",${count},${count}`));

    await page.locator('#exp-save-title').fill('Saved heatmap');
    await saveFirstChart(page, 'Saved heatmap');
    await openDashboard(page, 'My charts');
    const card = page.locator('section.card').filter({
      has: page.getByRole('heading', { name: 'Saved heatmap', exact: true }),
    });
    assert.deepEqual(await readHeatmap(card.locator('.chart-host')), source);
  });
}

for (const title of ['File Formats', 'Pick Rate by Camera Model']) {
  test(`Culling ${title} can switch to a heatmap immediately after opening Explorer`, async t => {
    const page = await start(t, '#/culling?sample=1');
    await clickChartAction(chartCard(page, `${title}`), `Open ${title} in Chart Explorer`);
    await page.locator('#exp-chart-type').click();
    await page.getByRole('option', { name: '2D Heatmap', exact: true }).click();
    assert.match(await page.locator('#exp-y-dim').innerText(), /Month of Year/);
    const plot = page.locator('.explorer-layout .chart-host');
    const result = await readHeatmap(plot);
    assert.equal(result.ys.length, 12);
    await page.reload();
    assert.deepEqual(await readHeatmap(plot), result);
  });
}

test('Quick Presets finds a lens scatter by its axes and exports the days and pick rates', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const presets = page.getByRole('region', { name: 'Quick Presets' });
  await presets.getByRole('searchbox').fill('shooting days pick rate');
  await button(presets, 'Lens Use vs Pick Rate').click();
  const chart = previewChart(page);
  await chart.getByText('Distinct Shooting Days × Pick Rate (%) by Lens', { exact: true }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(chart, 'Download underlying data as CSV'),
  ]);
  const [header, ...rows] = (await readFile(await download.path(), 'utf8')).trim().split('\n');
  assert.match(header, /^lens,distinct_days,pick_rate,row_count,/);
  assert.equal(rows.length, 19);
  assert.match(rows[0], /^"[^"]+",512,24\.74,582,/);
});

test('Top Shooting Days ranks each flag independently and saves all three views', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const title = 'Top Shooting Days';
  await button(page, title).click();
  const chart = previewChart(page);
  const checkBars = async (scope, date, value) => {
    const host = await scope.locator('.chart-host').elementHandle();
    const charts = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    try {
      // Horizontal category axes run from the bottom up.
      await page.waitForFunction(({ host, charts: { echarts }, date, value }) => {
        const option = echarts.getInstanceByDom(host)?.getOption();
        const bars = option?.series?.[0];
        return bars?.type === 'bar' && bars.data.length === 10 && bars.data.at(-1) === value &&
          option.yAxis[0].data.at(-1) === date && bars.data.every((n, i, a) => !i || n >= a[i - 1]);
      }, { host, charts, date, value });
    } finally {
      await charts.dispose();
      await host.dispose();
    }
  };
  await checkBars(chart, '2024-01-05', 7);
  await chooseChartView(chart, 'Rejects');
  await checkBars(chart, '2023-12-25', 3);
  await chooseChartView(chart, 'Picks');
  await checkBars(chart, '2024-02-01', 4);
  await page.reload();
  await selectedChartView(chart, 'Picks').waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(chart, 'Download underlying data as CSV'),
  ]);
  const lines = (await readFile(await download.path(), 'utf8')).trim().split('\n');
  assert.equal(lines.length, 11);
  assert.match(lines[1], /^"2024-02-01","Total",4,4,photos,/);
  assert.match(lines[2], /^"2026-12-19","Total",4,4,photos,/);
  assert.match(lines[3], /^"2022-02-07","Total",3,4,photos,/);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = chartCard(page, title);
  await checkBars(card, '2024-02-01', 4);
  await chooseChartView(card, 'Total');
  await checkBars(card, '2024-01-05', 7);
});

async function readTableHeadingLayout(table) {
  return table.evaluate(el => {
    const textBounds = node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect();
    };
    return [...el.querySelectorAll('thead th')].map((head, index) => {
      const label = textBounds(head.querySelector('.chart-table-label'));
      const cell = textBounds(el.tBodies[0].rows[0].cells[index]);
      const buttons = [...head.querySelectorAll('.chart-table-header-actions button')]
        .map(button => button.getBoundingClientRect());
      const numeric = head.classList.contains('num');
      const bounds = head.getBoundingClientRect();
      return {
        alignment: Math.abs(numeric ? label.right - cell.right : label.left - cell.left),
        controlsAlignment: Math.abs(numeric ? label.right - buttons[1].right : label.left - buttons[0].left),
        labelTop: label.top, labelBottom: label.bottom, controlsTop: buttons[0].top,
        controlsShareRow: buttons[0].top === buttons[1].top,
        overlappingControls: buttons[0].left < bounds.left || buttons[1].right > bounds.right,
      };
    });
  });
}

for (const [subject, dimension, count] of [['Lens', 'Lens', 19], ['Camera', 'Camera Model', 7]]) {
  test(`Explorer ${subject} History compares use dates, active days and pick rate`, async t => {
    const page = await start(t, '#/explorer?sample=1', { hasTouch: true });
    await selectPreset(page, `${subject} History`);
    const chart = previewChart(page);
    const table = chart.getByRole('table', { name: 'Underlying data' });
    const headings = async expected => {
      await table.getByRole('columnheader', { name: expected.at(-1), exact: true }).waitFor();
      await table.locator('tbody tr').nth(count - 1).waitFor();
      assert.deepEqual(await table.getByRole('columnheader').evaluateAll(cells =>
        cells.map(cell => cell.getAttribute('aria-label'))), expected);
    };
    const verifyAlignment = async width => {
      await page.setViewportSize({ width, height: 900 });
      await chart.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const layout = await readTableHeadingLayout(table);
      assert.ok(layout.every(column => column.alignment < 1), JSON.stringify({ width, layout }));
      assert.ok(layout.every(column => column.controlsAlignment < 1 && column.controlsShareRow &&
        column.labelTop === layout[0].labelTop && column.controlsTop === layout[0].controlsTop &&
        column.controlsTop >= column.labelBottom && !column.overlappingControls), JSON.stringify({ width, layout }));
    };

    await selectedChartView(chart, 'Use Dates').waitFor();
    await headings([dimension, 'First Use', 'Most Recent Use']);
    await table.locator('tbody tr').first().getByText('2026-12-27', { exact: true }).waitFor();
    for (const width of [1440, 390]) await verifyAlignment(width);
    const firstUse = table.getByRole('columnheader', { name: 'First Use', exact: true });
    await firstUse.locator('.chart-table-label').click();
    await firstUse.and(page.locator('[aria-sort="ascending"]')).waitFor();
    await firstUse.getByRole('button', { name: 'Sort by First Use', exact: true }).click();
    await firstUse.and(page.locator('[aria-sort="descending"]')).waitFor();
    await firstUse.getByRole('button', { name: 'Filter First Use', exact: true }).click();
    const filter = chart.getByRole('searchbox', { name: 'Filter First Use' });
    await filter.fill('2027');
    await filter.press('Enter');
    await table.getByText('No rows match the column filters.').waitFor();
    await button(chart, 'Reset table').click();
    const [download] = await Promise.all([
      page.waitForEvent('download'), clickChartAction(chart, 'Download underlying data as CSV'),
    ]);
    const [header, first] = (await readFile(await download.path(), 'utf8')).split(/\r?\n/);
    assert.equal(header, `${subject.toLowerCase()},first_use,most_recent_use`);
    assert.match(first, /,20\d\d-\d\d-\d\d,2026-12-27$/);

    await chooseChartView(chart, 'Active Days');
    await headings([dimension, 'Distinct Shooting Days', 'Photos per Shooting Day']);
    for (const width of [1440, 390]) await verifyAlignment(width);
    await chooseChartView(chart, 'Pick Rate');
    await table.getByRole('columnheader', { name: 'Pick Rate (%)', exact: true }).waitFor();
  });
}

test('Overview table aligns its sortable year label and numeric values with their headings', async t => {
  const name = 'Parameter Averages by Year';
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  const table = chartCard(page, name).getByRole('table', { name, exact: true });
  await table.getByRole('row').nth(1).waitFor();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await readTableHeadingLayout(table);
    assert.ok(layout.every(column => column.alignment < 1), JSON.stringify({ width, layout }));
  }
});

test('Overview opens the full annual parameter table in Explorer and preserves it through CSV and saving', async t => {
  const title = 'Parameter Averages by Year';
  const sourceLabel = '35mm sources (EXIF / Database / Override)';
  const metrics = 'count,avg_aperture,avg_iso,avg_focal_length_35mm,focal_length_35mm_sources';
  const page = await start(t, '#/overview?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = chartCard(page, title);
  const preview = previewChart(page);
  const table = preview.getByRole('table', { name: 'Underlying data' });
  const rows = async table => {
    await table.locator('tbody tr td:not(.chart-table-empty)').first().waitFor();
    return table.locator('tbody tr').evaluateAll(rows => rows.map(row => Array.from(row.cells, cell => cell.innerText)));
  };
  const overview = await rows(card.getByRole('table', { name: title }));
  assert.ok(overview.every(row => row.length === 6));
  assert.deepEqual(overview.map(row => row[0]), overview.map(row => row[0]).sort());
  await clickChartAction(card, `Open ${title} in Chart Explorer`);
  await active(page, 'Chart Explorer');
  await preview.getByRole('heading', { name: title, exact: true }).waitFor();
  assert.deepEqual(await rows(table), overview);
  const explorerHash = hash(page);
  const params = new URLSearchParams(explorerHash.split('?')[1]);
  assert.equal(params.get('e.type'), 'table');
  assert.equal(params.get('e.by'), 'none');
  assert.equal(params.get('e.cols'), metrics);
  assert.equal(params.get('e.round'), '1');

  for (const [width, height] of [[1440, 900], [1440, 1800], [1024, 900], [390, 900], [320, 640]]) {
    await page.setViewportSize({ width, height });
    const layout = await readTableHeadingLayout(table);
    assert.ok(layout.every(column => column.alignment < 1 && column.controlsShareRow && !column.overlappingControls),
      JSON.stringify({ width, layout }));
    const labelLines = await table.locator('.chart-table-label').evaluateAll(labels => labels.map(label => {
      const range = document.createRange();
      range.selectNodeContents(label);
      return range.getClientRects().length;
    }));
    assert.deepEqual(labelLines.slice(0, 2), [1, 1], `Year and Photos stay on one line at ${width}px`);
    const containment = await table.evaluate(table => {
      const root = document.documentElement;
      const scroller = table.closest('.chart-table');
      const preview = table.closest('.explorer-preview').getBoundingClientRect();
      const wrapper = scroller.getBoundingClientRect();
      // A stable scrollbar gutter can make the layout narrower than the client width.
      const available = Math.min(root.clientWidth, root.offsetWidth);
      const position = scroller.scrollLeft;
      const pagePosition = window.scrollX;
      scroller.scrollLeft = scroller.scrollWidth;
      const scrolledInside = scroller.scrollLeft > 0 && window.scrollX === pagePosition;
      scroller.scrollLeft = position;
      return {
        noPageOverflow: root.scrollWidth <= available && preview.left >= 0 && preview.right <= available + 1,
        tableContained: wrapper.left >= preview.left && wrapper.right <= preview.right,
        scrolledInside,
      };
    });
    assert.ok(containment.noPageOverflow && containment.tableContained,
      `Annual table escapes its panel at ${width}×${height}px: ${JSON.stringify(containment)}`);
    if (width <= 390) assert.ok(containment.scrolledInside, `Annual table should scroll inside its panel at ${width}px`);
  }
  await page.setViewportSize({ width: 390, height: 900 });

  const source = table.getByRole('columnheader', { name: sourceLabel });
  await source.locator('.chart-table-label').click();
  await source.and(page.locator('[aria-sort="ascending"]')).waitFor();
  const totalOf = row => row.at(-1).split(' / ').reduce((total, n) => total + Number(n.replaceAll(',', '')), 0);
  const ascending = overview.map(totalOf).sort((a, b) => a - b);
  await table.locator('tbody tr').first().getByText(
    overview.find(row => totalOf(row) === ascending[0]).at(-1), { exact: true },
  ).waitFor();
  assert.deepEqual((await rows(table)).map(totalOf), ascending);
  await source.getByRole('button', { name: `Filter ${sourceLabel}` }).click();
  const filter = preview.getByRole('searchbox', { name: `Filter ${sourceLabel}` });
  assert.equal(await filter.getAttribute('title'), 'Compare the total across EXIF, Database and Override.');
  const threshold = ascending[Math.floor(ascending.length / 2)];
  await filter.fill(`>= ${threshold}`);
  await filter.press('Enter');
  const filtered = ascending.filter(value => value >= threshold);
  await preview.getByText(`${filtered.length} of ${overview.length} rows`, { exact: true }).waitFor();
  assert.deepEqual((await rows(table)).map(totalOf), filtered);
  const reset = button(preview.locator('.card-header:not([data-tools-below])'), 'Reset table');
  await reset.click();

  await page.goBack();
  await active(page, 'Overview');
  await page.goForward();
  await active(page, 'Chart Explorer');
  assert.equal(hash(page), explorerHash);
  assert.deepEqual(await rows(table), overview);

  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  const shared = await page.getByRole('textbox', { name: /View link/ }).inputValue();
  assert.equal(new URL(shared).hash, explorerHash);
  await page.keyboard.press('Escape');
  await page.goto(shared);
  assert.deepEqual(await rows(table), overview);

  const [download] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(preview, 'Download underlying data as CSV'),
  ]);
  const [header, ...csvRows] = (await readFile(await download.path(), 'utf8')).trim().split(/\r?\n/);
  assert.equal(header, 'year,count,avg_aperture,avg_iso,avg_focal_length_35mm,focal_length_35mm_sources_exif_database_override');
  const csvValue = value => value === '—' ? '' : value.replaceAll(',', '').replace(/^f\//, '').replace(/ mm$/, '');
  assert.deepEqual(csvRows.map(row => row.split(',')), overview.map(row => [
    `"${row[0]}"`, ...row.slice(1, 5).map(value => value === '—' ? '' : String(Number(csvValue(value)))), csvValue(row[5]),
  ]));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  assert.deepEqual(await rows(card.getByRole('table', { name: title })), overview);
  await clickChartAction(card, `Open ${title} in Chart Explorer`);
  await active(page, 'Chart Explorer');
  assert.equal(hash(page), explorerHash);
  assert.deepEqual(await rows(table), overview);
});

test('Explorer filters unrounded aperture and focal length by their displayed readings', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table&e.by=none&e.cols=avg_aperture,avg_focal_length_35mm&e.m=avg_aperture');
  const preview = previewChart(page);
  const table = preview.getByRole('table', { name: 'Underlying data' });
  await table.locator('tbody tr').nth(7).waitFor();
  for (const [index, name, numeric] of [
    [1, 'Average Aperture (f/)', /^f\/(\d+\.\d{2})$/],
    [2, 'Average Focal Length (35mm)', /^(\d+\.\d) mm$/],
  ]) {
    const cells = table.locator('tbody tr').getByRole('cell');
    const displays = await table.locator(`tbody tr td:nth-child(${index + 1})`).allTextContents();
    const display = displays.find(text => numeric.test(text));
    assert.ok(display, `no measured ${name} at the expected precision`);
    const [, number] = numeric.exec(display);
    await button(table, `Filter ${name}`).click();
    const filter = preview.getByRole('searchbox', { name: `Filter ${name}` });
    await filter.fill(number);
    await filter.press('Enter');
    await preview.getByText(`${displays.filter(text => text === display).length} of ${displays.length} rows`, { exact: true }).waitFor();
    const filtered = await table.locator(`tbody tr td:nth-child(${index + 1})`).allTextContents();
    assert.deepEqual(filtered, displays.filter(text => text === display));
    await button(preview, 'Reset table').click();
    await cells.nth(23).waitFor();
  }
});

test('Develop table reset stays beside the view switcher on desktop and touch screens', async t => {
  const toolTitle = 'Recorded Develop Tool Use by Capture Year';
  for (const width of [1440, 320]) {
    const touch = width === 320;
    const page = await start(t, '#/develop?sample=1&d=2014-01-01..', { hasTouch: touch });
    await page.setViewportSize({ width, height: 850 });
    const card = chartCard(page, toolTitle);
    const table = card.getByRole('table', { name: toolTitle });
    const reset = button(card, 'Reset table');
    const region = card.getByRole('region', { name: toolTitle });
    await chooseChartView(card, 'Table', { touch });
    await card.getByRole('checkbox', { name: 'Include likely batches' }).check();
    await table.getByRole('rowheader').first().waitFor();
    const source = table.locator('tbody tr');
    const originals = await source.allTextContents();
    const sort = button(table, 'Sort by Capture year');
    const layout = () => card.evaluate(async element => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const reset = element.querySelector('.chart-table-reset');
      const view = element.querySelector('.chart-view-control');
      const bounds = node => node.getBoundingClientRect();
      const panelBounds = bounds(element);
      const resetBounds = bounds(reset);
      const views = bounds(view);
      return {
        height: panelBounds.height,
        inHeader: element.querySelector('.card-toolbar').contains(reset),
        besideViews: resetBounds.x >= panelBounds.x && resetBounds.right <= views.left &&
          resetBounds.top < views.bottom && resetBounds.bottom > views.top,
        labelVisible: Boolean(reset.querySelector('.chart-table-reset-label').getClientRects().length),
        switcherFits: views.right <= panelBounds.right,
      };
    });
    const idle = await layout();
    assert.equal(await reset.count(), 0);
    if (touch) await sort.tap();
    else await sort.press('Enter');
    await table.locator('th[aria-sort="ascending"]').waitFor();
    await reset.waitFor();
    const sorted = await layout();
    assert.equal(sorted.height, idle.height, `height after sorting at ${width}px`);
    assert.ok(sorted.inHeader && sorted.besideViews && sorted.switcherFits, JSON.stringify({ width, sorted }));
    if (!touch) assert.ok(sorted.labelVisible, JSON.stringify({ width, sorted }));
    assert.equal(await card.locator('.chart-table-footer').count(), 0);

    await button(table, 'Filter Capture year').press('Enter');
    const filter = card.getByRole('searchbox', { name: 'Filter Capture year' });
    await filter.fill('>= 2000');
    await filter.press('Enter');
    const matching = card.getByText(`${originals.length} of ${originals.length} rows`, { exact: true });
    await card.getByRole('status').and(matching).waitFor();
    assert.equal((await layout()).height, idle.height, `height after filtering at ${width}px`);
    if (touch) await reset.tap();
    else await reset.press('Enter');
    assert.equal(await reset.count(), 0);
    assert.equal(await region.evaluate(element => element.ownerDocument.activeElement === element), true);
    assert.deepEqual(await source.allTextContents(), originals);
  }
});

test('Explorer places the underlying table reset in its own panel and fullscreen chart header', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=line&e.x=year&e.by=none');
  const chart = previewChart(page);
  await clickChartAction(chart, 'Show underlying data table');
  const panel = chartCard(page, 'Photo Count by Year — Underlying Data');
  const table = panel.getByRole('table', { name: 'Underlying data' });
  const sort = owner => button(owner, 'Sort by Photos');
  await table.locator('tbody td.num').first().waitFor();
  await sort(table).click();
  await button(panel.locator('.card-header'), 'Reset table').waitFor();
  assert.equal(await button(chart, 'Reset table').count(), 0);
  await clickChartAction(chart, 'View Photo Count by Year full screen');
  const dialog = page.getByRole('dialog', { name: 'Photo Count by Year', exact: true });
  const inlineTable = dialog.getByRole('table', { name: 'Underlying data' });
  await sort(inlineTable).click();
  await button(dialog.locator('.card-header'), 'Reset table').press('Enter');
  assert.equal(await dialog.locator(':focus').getAttribute('aria-label'), 'Underlying data');
  assert.equal(await inlineTable.locator('th[aria-sort]').count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await table.waitFor();
});

test('Default Data Tables stay within four columns and retain specialized detail', async t => {
  const route = '#/explorer?sample=1&e.type=table';
  const page = await start(t, route);
  for (const [fields, expected, size] of [
    ['x=camera&e.by=none&e.m=first_use', 'First Use', 2],
    ['x=camera&e.by=file_extension&e.m=most_recent_use', 'Most Recent Use', 3],
    ['x=year&e.by=camera&e.m=photos_per_shooting_day', 'Shooting Days', 4],
    ['x=year&e.by=camera&e.m=median_first_export_days', 'Items with export before capture', 4],
  ]) {
    await page.evaluate(fragment => { location.hash = fragment; }, `${route}&e.${fields}`);
    const table = previewChart(page).getByRole('table', { name: 'Underlying data' });
    await table.getByRole('columnheader', { name: expected, exact: true }).waitFor();
    await table.locator('tbody tr td:not(.chart-table-empty)').first().waitFor();
    assert.equal(await table.getByRole('columnheader').count(), size);
  }
});

test('Custom tables keep photos visible when video duration has no value', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table&e.x=camera&e.by=none&e.m=total_video_minutes' +
    '&e.cols=count,total_video_minutes');
  const preview = previewChart(page);
  const table = preview.getByRole('table', { name: 'Underlying data' });
  await table.getByRole('columnheader', { name: 'Photo Count', exact: true }).waitFor();
  await table.getByRole('columnheader', { name: 'Total Video Duration (min)', exact: true }).waitFor();
  await table.locator('tbody tr').nth(6).waitFor();
  const cells = await table.locator('tbody tr').first().getByRole('cell').allTextContents();
  assert.match(cells[1], /^\d[\d,]*$/);
  assert.equal(cells[2], '—');
  assert.equal(await preview.getByRole('button', { name: 'Use videos for this card', exact: true }).count(), 0);
  await preview.getByText(/Video duration is blank in Photos only/).waitFor();
  const title = 'Photo counts and video duration';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = chartCard(page, title);
  await card.getByText(/Photo Count · Total Video Duration \(min\)/).waitFor();
  await card.getByRole('table', { name: title }).locator('tbody tr').nth(6).waitFor();
});

test('Explorer matches displayed video minutes in underlying and standalone tables', async t => {
  const view = '#/explorer?sample=1&media=v&e.x=camera&e.by=none&e.m=total_video_minutes';
  const page = await start(t, view + '&e.type=bar');
  const chart = previewChart(page);
  const underlying = page.getByRole('table', { name: 'Underlying data', exact: true });
  const durationLabel = 'Total Video Duration (min)';

  await clickChartAction(chart, 'Show underlying data table');
  await underlying.locator('tbody td.num').first().waitFor();
  const rawDurations = new Map(await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const { parseUrlState } = await import('/src/lib/urlState.ts');
    const { state } = parseUrlState(location.hash);
    return (await duckdbEngine.queryExplorer(state.explorer, state.filters)).map(row => [row.x_val, row.metric_val]);
  }));
  async function displayedRows(table) {
    const column = await table.getByRole('columnheader', { name: durationLabel, exact: true }).evaluate(cell => cell.cellIndex);
    return table.locator('tbody tr').evaluateAll((rows, column) => rows.map(row =>
      [row.cells[0].textContent, row.cells[column].textContent]), column);
  }
  const readings = await displayedRows(underlying);
  const target = readings.find(([group, shown]) => /^\d[\d,]*\.\d+$/.test(shown)
    && rawDurations.has(group) && rawDurations.get(group) !== Number(shown.replaceAll(',', ''))
    && readings.filter(([, value]) => value === shown).length === 1);
  assert.ok(target, 'the sample should have a unique, rounded value with a fractional part');

  async function checkDuration(table, prefix = '') {
    const [group, shown] = target;
    await table.getByRole('row').filter({ hasText: group }).getByRole('cell', { name: shown, exact: true }).waitFor();
    const totalRows = await table.locator('tbody tr').count();
    await button(table, `Filter ${durationLabel}`).click();
    const input = page.getByRole('searchbox', { name: `Filter ${durationLabel}`, exact: true });
    await input.fill(prefix + shown);
    await input.press('Enter');
    await page.getByText(`1 of ${totalRows} rows`, { exact: true }).waitFor();
    assert.deepEqual(await displayedRows(table), [target]);
  }
  await checkDuration(underlying);
  await page.evaluate(fragment => { location.hash = fragment; }, view + '&e.type=table');
  await checkDuration(chart.getByRole('table', { name: 'Underlying data', exact: true }), '=');
});

test('Video Duration fixes Media for both views without changing the global selection', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const title = 'Video Duration';
  await selectPreset(page, title);
  const chart = previewChart(page);
  const useVideos = button(chart, 'Use videos for this card');
  await useVideos.waitFor();
  const before = hash(page);
  await useVideos.click();
  const checkVideos = async scope => {
    await scope.getByText(/Fixed · Media: Videos only/).first().waitFor();
    const [download] = await Promise.all([
      page.waitForEvent('download'), clickChartAction(scope, 'Download underlying data as CSV'),
    ]);
    const [, ...rows] = (await readFile(await download.path(), 'utf8')).trim().split('\n');
    const values = rows.map(row => {
      assert.match(row, /,videos,\d+,,,total_video_minutes$/);
      return row.split(',').map(Number);
    });
    assert.equal(values.reduce((total, row) => total + row[3], 0), 132);
    assert.ok(Math.abs(values.reduce((total, row) => total + row[2], 0) - 61.425) < 1e-8);
    return rows.length;
  };
  assert.equal(await checkVideos(chart), 46);
  assert.equal(hash(page), before);
  await chooseChartView(chart, 'By Camera');
  assert.equal(await checkVideos(chart), 7);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = chartCard(page, title);
  await selectedChartView(card, 'By Camera').waitFor();
  await page.reload();
  await selectedChartView(card, 'By Camera').waitFor();
  await card.getByText(/Fixed · Media: Videos only/).waitFor();
  await card.getByText(/7 camera models · Based on videos with recorded durations/).waitFor();
  await card.locator('.chart-host canvas').first().waitFor();
  assert.equal(new URLSearchParams(hash(page).split('?')[1]).has('media'), false);
});

test('changing the metric on a daily photo ranking selects new days and keeps Top N', async t => {
  const page = await start(t, '#/explorer?sample=1&e.x=capture_date&e.type=bar&e.by=none&e.top=2&e.sort=metric_desc');
  const chart = previewChart(page);
  await clickChartAction(chart, 'Show underlying data table');
  const table = page.getByRole('region', { name: 'Underlying data' });
  for (const [metric, expected] of [
    ['Pick Count', ['2024-02-01', 'Total', '4', '4', '2026-12-19', 'Total', '4', '4']],
    ['Reject Count', ['2023-12-25', 'Total', '3', '3', '2024-10-04', 'Total', '2', '2']],
  ]) {
    await button(page, 'Metric').click();
    await page.getByRole('option', { name: metric, exact: true }).click();
    await table.getByText(expected[0], { exact: true }).waitFor();
    assert.deepEqual(await table.locator('tbody td').allTextContents(), expected);
  }
});

test('Explorer remembers median choices in history and saved cards', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=line&e.x=year_month&e.by=none');
  // Check the live ECharts option after each asynchronous query as well
  // as the checkbox. An old secondary axis must not survive a change.
  const expectLine = async (axis, savedCard = false) => {
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    try {
      await page.waitForFunction(({ axis, savedCard, core: { echarts } }) => {
        const plot = [...document.querySelectorAll('.chart-host')].find(el =>
          !savedCard || el.closest('.card')?.textContent.includes('Monthly exposure'));
        if (!plot) return false;
        const option = echarts.getInstanceByDom(plot)?.getOption();
        if (option?.series?.[0]?.data?.length !== 96) return false;
        const line = option.series.find(s => s.markLine)?.markLine.data[0];
        if (axis === 'x') return option.xAxis.length === 2 && Number.isFinite(line?.xAxis);
        if (option.xAxis.length !== 1) return false;
        return axis === 'y'
          ? line?.yAxis === 400 && line.lineStyle.opacity === 1 && line.label.show &&
            line.label.formatter === 'Median photo ISO: 400'
          : !line;
      }, { axis, savedCard, core });
    } finally {
      await core.dispose();
    }
  };
  const chooseMetric = async metric => {
    await page.locator('#exp-metric').click();
    await page.locator(`[role=option][id$="-opt-${metric}"]`).click();
  };
  const dates = page.getByRole('checkbox', { name: /Median Capture Date/ });
  const iso = page.getByRole('checkbox', { name: 'Median photo ISO · horizontal line', exact: true });
  assert.equal(await dates.isChecked(), true);
  await expectLine('x');
  await dates.uncheck();
  await expectLine('off');
  assert.match(hash(page), /e\.median=off/);
  await page.goBack();
  await page.waitForSelector('#exp-median:checked');
  await chooseMetric('avg_iso');
  assert.equal(await iso.isChecked(), false);
  await expectLine('off');
  await iso.check();
  await expectLine('y');
  const saved = hash(page);
  assert.match(saved, /e\.median=y/);
  await page.reload();
  assert.equal(await iso.isChecked(), true);
  await page.locator('#exp-save-title').fill('Monthly exposure');
  await saveFirstChart(page, 'Monthly exposure');
  await chooseMetric('pick_rate');
  assert.equal(await page.locator('#exp-median').count(), 0);
  assert.doesNotMatch(hash(page), /e\.median/);
  await openDashboard(page, 'My charts');
  await expectLine('y', true);
  await clickChartAction(chartCard(page, 'Monthly exposure'), 'Open Monthly exposure in Chart Explorer');
  assert.equal(await iso.isChecked(), true);
  assert.equal(hash(page), saved);
  await selectPreset(page, 'Pick Rate by Lens');
  await button(page.getByRole('dialog', { name: 'Use this preset?' }), 'Apply to card').click();
  await button(page, 'Update card').waitFor();
  assert.equal(await page.locator('#exp-median').count(), 0);
  assert.doesNotMatch(hash(page), /e\.median/);
});

test('Explorer keeps a single median label visible and reveals breakdown labels on hover', async t => {
  const route = '#/explorer?sample=1&e.type=area&e.x=year_month&e.m=avg_iso&e.median=y';
  const page = await start(t, `${route}&e.by=none`);
  const plot = page.locator('.chart-host').first();

  for (const breakdown of ['none', 'camera']) {
    const multiple = breakdown === 'camera';
    if (multiple) await page.goto(`${app.origin}/${route}&e.by=${breakdown}`);
    await plot.scrollIntoViewIfNeeded();
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    try {
      const expectMedian = visible => page.waitForFunction(({ multiple, visible, core: { echarts } }) => {
        const chart = echarts.getInstanceByDom(document.querySelector('.chart-host'));
        if (!chart?.getZr().animation.isFinished()) return false;
        const markers = chart.getOption().series?.flatMap(s => s.markLine?.data ?? []) ?? [];
        if (multiple ? markers.length < 2 : markers.length !== 1) return false;
        const visibleLines = markers.filter(m => Number.isFinite(m.yAxis) && m.lineStyle.opacity === 1);
        if (visibleLines.length !== 1 || (!multiple && visibleLines[0].yAxis !== 400)) return false;
        if (visibleLines[0].label.show !== visible) return false;
        // Check the painted text too. A merged option can leave a stale label on the canvas.
        const labels = chart.getZr().storage.getDisplayList()
          .filter(el => el.type === 'tspan' && el.style.text?.startsWith('Median photo ISO:'));
        if (!visible) return labels.length === 0;
        return labels.length === 1 && visibleLines[0].label.fontWeight === 'normal' &&
          (multiple ? /^Median photo ISO: [\d,.]+$/.test(labels[0].style.text)
            : labels[0].style.text === 'Median photo ISO: 400');
      }, { multiple, visible, core });

      await expectMedian(!multiple);
      const { x, y, top } = await plot.evaluate(async host => {
        const { echarts } = await import('/src/lib/echartsCore.ts');
        const chart = echarts.getInstanceByDom(host);
        const [series] = chart.getOption().series;
        const readings = series.data.flatMap((value, index) => Number.isFinite(value) ? [[index, value]] : []);
        const [px, py] = chart.convertToPixel({ seriesIndex: 0 }, readings[Math.floor(readings.length / 2)]);
        const rect = host.getBoundingClientRect();
        return { x: rect.left + px, y: rect.top + py, top: rect.top };
      });
      await page.mouse.move(x, y);
      await expectMedian(true);
      await page.mouse.move(x, top + 7);
      await expectMedian(!multiple);
      await page.mouse.move(0, 0);
    } finally {
      await core.dispose();
    }
  }
});

test('Cleanup fragments keep new rule drafts local to their field and open view', async t => {
  const page = await start(t, '#/cleanup?sample=1&v.field=country');
  const countries = page.getByRole('region', { name: 'Countries', exact: true });
  const search = countries.getByRole('searchbox', { name: 'Search countries', exact: true });
  const lensRules = button(page.getByRole('region', { name: 'Lenses', exact: true }), 'Lens rules');
  const draft = 'unfinished-lens-rule';
  const assertPrivate = async () => assert.equal(await page.evaluate(draft => [
    location.href, JSON.stringify(history.state), ...Object.values(localStorage), ...Object.values(sessionStorage),
  ].some(value => value.includes(draft)), draft), false);
  await search.waitFor();
  await page.evaluate(() => { location.hash = '#/cleanup?sample=1&v.field=lens'; });
  await lensRules.click();
  const pattern = page.getByPlaceholder(/^Regex pattern/).first();
  await pattern.fill(draft);
  await assertPrivate();
  await page.goBack();
  await search.waitFor();
  await button(countries, 'Country rules').click();
  assert.equal(await pattern.inputValue(), '');
  await assertPrivate();
  await page.goForward();
  await lensRules.click();
  assert.equal(await pattern.inputValue(), draft);
  await assertPrivate();
  await page.reload();
  await lensRules.click();
  assert.equal(await pattern.inputValue(), '');
  await assertPrivate();
});

test('gear links restore an explicit brand plus a model minus an exclusion', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const lenses = page.locator('[data-filter-id="lens"] .sfd-trigger');
  const picker = page.getByRole('dialog', { name: 'Lenses filter' });
  await lenses.click();
  // Sony (465) plus the Canon (178), excluding one Sony model (123).
  await picker.getByRole('checkbox', { name: /^Sony / }).check();
  await picker.getByRole('checkbox', { name: /^EF 50mm/ }).check();
  await button(page, 'Exclude FE 35mm F1.4 ZA').click();
  await picker.getByText('520 matching').waitFor();
  await button(page, 'Apply').click();
  await total(page, '520');
  const mixed = hash(page);
  assert.equal(mixed, '#/overview?sample=1&lens=EF+50mm+f%2F1.2L+USM&lbrand=Sony&lens.exclude=FE+35mm+F1.4+ZA');
  await page.reload();
  await total(page, '520');
  await lenses.click();
  await button(page, 'Undo exclusion of FE 35mm F1.4 ZA').click();
  await picker.getByText('643 matching').waitFor();
  await button(page, 'Apply').click();
  await total(page, '643');
  await page.goBack();
  await total(page, '520');
  assert.equal(hash(page), mixed);
});


test('a map link preserves the applied date-line rectangle independently of the live view', async t => {
  const area = 'bbox=-15.1234567890123,30,170,-170';
  const startHash = '#/travel?sample=1&' + area + '&v.view=-25,40,165,-165';
  const page = await start(t, startHash);
  const map = page.locator('.gps-map-stage canvas').first();
  const locationNames = pressed => page.getByRole('button', { name: 'Location Names', exact: true, pressed });
  await map.waitFor();
  await button(page, 'Location Names').click();
  await locationNames(true).waitFor();
  assert.equal(hash(page), startHash + '&v.by=source');
  await link(page, 'Gear & Optics').click();
  assert.equal(hash(page), '#/gear?sample=1&' + area);
  await page.goBack();
  await locationNames(true).waitFor();
  await map.waitFor();
  await page.goBack();
  await locationNames(false).waitFor();
  assert.equal(hash(page), startHash);
  await page.goForward();
  await page.goForward();
  await active(page, 'Gear & Optics');
  assert.equal(hash(page), '#/gear?sample=1&' + area);
});

test('copying a link omits private filters and viewport by default without changing history', async t => {
  const path = '#/travel?sample=1&bbox=-15,30,170,-170&kw=PRIVATE+label&v.view=-25,40,165,-165&v.by=source';
  const page = await start(t, '?perf=1' + path, { hasTouch: true });
  await active(page, 'Travel & Map');
  await page.getByRole('region', { name: 'Sample catalog notice' }).waitFor();
  await page.setViewportSize({ width: 375, height: 720 });
  const toast = page.locator('.info-toast');
  assert.equal(await toast.count(), 0);
  const originalLength = await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async value => { window.copied = value; } },
    });
    return history.length;
  });
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  const dialog = page.getByRole('dialog', { name: 'Copy view link' });
  const preview = dialog.getByRole('textbox', { name: /View link/ });
  const clean = app.origin + '/#/travel?sample=1&v.by=source';
  assert.equal(await preview.inputValue(), clean);
  await dialog.getByText(/^The link shares settings only and opens the sample catalog\./).waitFor();
  assert.equal(await toast.count(), 0);
  assert.equal(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth), true);

  await dialog.getByText('This link excludes filters and map area.', { exact: true }).waitFor();
  await button(dialog, 'Copy link').tap();
  await dialog.getByText('Link copied').waitFor();
  assert.equal(await toast.count(), 0);
  const copied = await page.evaluate(() => window.copied);
  assert.equal(copied, clean);
  await dialog.getByRole('checkbox', { name: 'Include filters and map area' }).check();
  assert.equal(await preview.inputValue(), app.origin + '/' + path);
  assert.equal(await preview.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await button(dialog, 'Copy link').click();
  await dialog.getByText('Link copied').waitFor();
  assert.equal(await toast.count(), 0);
  assert.equal(await page.evaluate(() => window.copied), app.origin + '/' + path);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => history.length), originalLength);
  assert.equal(page.url(), app.origin + '/?perf=1' + path);

  await page.goto(copied);
  await active(page, 'Travel & Map');
  await page.getByRole('region', { name: 'Sample catalog notice' }).waitFor();
  assert.equal(await toast.count(), 0);
});

test('Built-in chart save notices restart, pause for hover and focus, and respect reduced motion', async t => {
  const page = await start(t, '#/overview?sample=1');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const title = 'Shots per Year by Camera Model';
  const boardName = 'Analysis and charts for our complete travel photo archive';
  const add = () => clickChartAction(chartCard(page, title), `Add ${title} to dashboard`);
  const dialog = page.getByRole('dialog', { name: 'Add to dashboard' });
  const toast = page.locator('.info-toast');
  const message = toast.getByRole('status').filter({ hasText: `Saved to ${boardName}.` });
  const destination = toast.getByRole('link', { name: boardName, exact: true });
  const dismiss = button(toast, 'Dismiss notification');
  const ring = toast.locator('.info-toast-progress');
  const footerLink = page.getByRole('contentinfo').getByRole('link').last();
  const save = async () => {
    await add();
    await button(dialog, 'Add card').click();
    await dialog.waitFor({ state: 'hidden' });
    await message.waitFor();
  };

  await add();
  await button(dialog, 'Create dashboard…').click();
  const manager = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await manager.getByLabel('Dashboard name').fill(boardName);
  await button(manager, 'Create dashboard and save chart').click();
  await dialog.waitFor({ state: 'hidden' });
  await message.waitFor();
  const countdown = await ring.evaluateHandle(el => el.getAnimations()[0]);
  assert.equal(await countdown.evaluate(animation => animation.effect.getTiming().duration), 10_000);

  const readCountdown = () => countdown.evaluate(async animation => {
    const cssState = getComputedStyle(animation.effect.target).animationPlayState;
    await animation.ready;
    return { time: animation.currentTime, state: animation.playState, cssState };
  });
  const hoveredToast = toast.and(page.locator('[data-hovered]'));
  const focusedToast = toast.and(page.locator(':focus-within'));
  // Seek the actual countdown so the test needn't wait for it to drain.
  await countdown.evaluate(animation => { animation.currentTime = 4000; });
  const closeIcon = dismiss.locator('.info-toast-close-icon');
  const buttonSize = () => dismiss.evaluate(el => ({ width: el.offsetWidth, height: el.offsetHeight }));
  const normalSize = await buttonSize();
  await dismiss.hover();
  await closeIcon.waitFor();
  assert.deepEqual(await buttonSize(), normalSize);
  await message.hover();
  await hoveredToast.waitFor();
  assert.equal(await focusedToast.count(), 0);
  const paused = await readCountdown();
  assert.equal(paused.state, 'paused');
  assert.equal(paused.cssState, 'paused');
  const drain = await ring.evaluate(el => parseFloat(getComputedStyle(el).strokeDashoffset));
  assert.ok(drain > 0 && drain < 1, 'the circle should be partially drained');

  await closeIcon.waitFor({ state: 'hidden' });
  // Scrolling to the footer docks the filters and moves the toast out from
  // under the pointer. Preserve the hover when moving focus to the footer.
  await footerLink.evaluate(link => link.focus({ preventScroll: true }));
  await page.keyboard.press('Tab');
  assert.equal(await destination.evaluate(el => el.matches(':focus-visible')), true);
  await page.keyboard.press('Tab');
  assert.equal(await dismiss.evaluate(el => el.matches(':focus-visible')), true);
  assert.ok(await closeIcon.isVisible());
  assert.deepEqual(await buttonSize(), normalSize);
  await hoveredToast.and(focusedToast).waitFor();
  await page.mouse.move(1, 1);
  await hoveredToast.waitFor({ state: 'hidden' });
  assert.ok(await focusedToast.isVisible());
  assert.deepEqual(await readCountdown(), paused);

  await message.hover();
  await hoveredToast.and(focusedToast).waitFor();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await destination.evaluate(el => el.matches(':focus-visible')), true);
  await footerLink.evaluate(link => link.focus({ preventScroll: true }));
  await focusedToast.waitFor({ state: 'hidden' });
  assert.ok(await hoveredToast.isVisible());
  assert.deepEqual(await readCountdown(), paused);
  await page.mouse.move(1, 1);
  await hoveredToast.waitFor({ state: 'hidden' });
  const resumed = await readCountdown();
  assert.equal(resumed.state, 'running');
  assert.ok(resumed.time >= paused.time && resumed.time < paused.time + 1000);

  const exit = await toast.evaluate((el, animation) => {
    const top = el.getBoundingClientRect().top;
    return new Promise(resolve => {
      const timeout = setTimeout(() => resolve(null), 2000);
      el.addEventListener('animationstart', event => {
        if (event.target !== el) return;
        const [leaving] = el.getAnimations();
        leaving.pause();
        leaving.currentTime = 100;
        clearTimeout(timeout);
        resolve({
          duration: leaving.effect.getTiming().duration,
          opacity: Number(getComputedStyle(el).opacity),
          offset: el.getBoundingClientRect().top - top,
        });
        leaving.finish();
      });
      animation.finish();
    });
  }, countdown);
  assert.ok(exit, 'the notice should animate its exit');
  assert.equal(exit.duration, 200);
  assert.ok(exit.opacity > 0 && exit.opacity < 1);
  assert.ok(exit.offset < 0 && exit.offset >= -6);
  await toast.waitFor({ state: 'detached' });

  await save();
  const restartedAt = await ring.evaluate(async el => {
    const [animation] = el.getAnimations();
    await animation.ready;
    return animation.currentTime;
  });
  assert.ok(restartedAt >= 0 && restartedAt < paused.time);
  await dismiss.click();
  await toast.waitFor({ state: 'detached' });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await save();
  const exitAnimations = await toast.evaluateHandle(el => {
    let started = 0;
    el.addEventListener('animationstart', event => { if (event.target === el) started++; });
    el.querySelector('.info-toast-progress').getAnimations()[0].finish();
    return () => started;
  });
  await toast.waitFor({ state: 'detached' });
  assert.equal(await exitAnimations.evaluate(count => count()), 0);

  await page.setViewportSize({ width: 320, height: 760 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const pageTops = () => page.evaluate(() =>
    ['.brand-title', 'main'].map(selector => document.querySelector(selector).getBoundingClientRect().top + scrollY));
  const beforeSave = await pageTops();
  await save();
  assert.ok(await toast.evaluate(el => {
    const { top, left, right, bottom } = el.getBoundingClientRect();
    return getComputedStyle(el).position === 'fixed' &&
      top >= 0 && left >= 0 && right <= innerWidth && bottom <= innerHeight;
  }), 'the notice stays fixed and fits the phone viewport');
  assert.deepEqual(await pageTops(), beforeSave);

  await button(page, 'More actions').click();
  assert.ok(await message.isVisible());
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  const sharing = page.getByRole('dialog', { name: 'Copy view link' });
  await sharing.waitFor();
  assert.equal(await toast.count(), 0);
  await page.keyboard.press('Escape');
  await sharing.waitFor({ state: 'hidden' });
  assert.equal(await toast.count(), 0);
  assert.deepEqual(await pageTops(), beforeSave);
});

test('a chart save at a docked filter summary keeps the summary clear and links to its board', async t => {
  const page = await start(t, '#/overview?sample=1&y=2023');
  const pin = button(page, 'Pin filter summary');
  if (await pin.getAttribute('aria-pressed') !== 'true') await pin.click();
  const add = await getChartAction(chartCard(page, 'Shots per Year by Camera Model'), 'Add Shots per Year by Camera Model to dashboard');
  await add.scrollIntoViewIfNeeded();
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Add to dashboard' });
  await button(dialog, 'Create dashboard…').click();
  const manager = page.getByRole('dialog', { name: 'Dashboard Manager' });
  await manager.getByLabel('Dashboard name').fill('Filter review');
  await button(manager, 'Create dashboard and save chart').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.scrollTo(0, 800));
  const surface = page.locator('.filter-surface[data-docked="true"]');
  await surface.waitFor();
  const toast = page.locator('.info-toast');
  await toast.waitFor();
  const [summary, notice] = await Promise.all([surface.locator('.filter-summary').boundingBox(), toast.boundingBox()]);
  assert.ok(notice.y >= summary.y + summary.height);
  await toast.getByRole('link', { name: 'Filter review', exact: true }).click();
  await page.getByRole('heading', { name: 'Filter review', exact: true }).waitFor();
  assert.match(new URL(page.url()).hash, /y=2023/);
});

test('long links remain selectable even when clipboard access is blocked', async t => {
  const path = '#/gear?sample=1&lens=' + 'A'.repeat(2100);
  const page = await start(t, path);
  await active(page, 'Gear & Optics');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  await page.getByRole('checkbox', { name: 'Include filters and map area' }).check();
  await page.getByText(/Some apps may shorten long links/).waitFor();
  await button(page, 'Copy link').click();
  await page.getByText('Copy the selected link manually.').waitFor();
  assert.equal(await page.evaluate(() => {
    const el = document.activeElement;
    return el.value.slice(el.selectionStart, el.selectionEnd);
  }), app.origin + '/' + path);
});

test('an explicit camera brand absorbs covered bodies in the picker and on history traversal', async t => {
  const path = '#/overview?sample=1&cam=Canon+EOS+5D+Mark+IV,Nikon+Z+7';
  const compact = '#/overview?sample=1&cam=Nikon+Z+7&cbrand=Canon';
  const page = await start(t, path);
  await total(page, '1,129');
  const trigger = page.locator('[data-filter-id="camera"] .sfd-trigger');
  const picker = page.getByRole('dialog', { name: 'Camera Models filter' });
  await trigger.click();
  const canon = picker.getByRole('checkbox', { name: /^Canon \d/ });
  const body = picker.getByRole('checkbox', { name: /^Canon EOS 5D/ });
  await canon.check();
  await picker.getByRole('checkbox', { name: /^Canon EOS 5D/, disabled: true }).waitFor();
  assert.equal(await body.isChecked(), true);
  await button(page, 'Apply').click();
  assert.equal(hash(page), compact);
  await trigger.click();
  await canon.uncheck();
  assert.equal(await body.isChecked(), false);
  await button(page, 'Apply').click();
  await total(page, '446');
  assert.equal(hash(page), '#/overview?sample=1&cam=Nikon+Z+7');
  await page.goBack();
  await total(page, '1,129');
  assert.equal(hash(page), compact);
  await page.goBack();
  assert.equal(hash(page), path);
  await page.goForward();
  assert.equal(hash(page), compact);
});

test('pasted links compact both kinds of gear without adding history or losing missing names', async t => {
  const raw = 'cam=Canon+EOS+5D+Mark+IV,Canon+Missing&cbrand=Canon&lens=EF+50mm+f%2F1.2L+USM,FE+35mm+F1.4+ZA&lbrand=Sony&lens.exclude=FE+35mm+F1.4+ZA';
  const compact = 'cam=Canon+Missing&cbrand=Canon&lens=EF+50mm+f%2F1.2L+USM&lbrand=Sony&lens.exclude=FE+35mm+F1.4+ZA';
  const page = await start(t, '#/cleanup?sample=1&' + raw);
  await active(page, 'Cleanup Rules');
  assert.equal(hash(page), '#/cleanup?sample=1&' + compact);
  await page.evaluate(query => { location.hash = '#/gear?sample=1&' + query; }, raw);
  await active(page, 'Gear & Optics');
  assert.equal(hash(page), '#/gear?sample=1&' + compact);
  await page.goBack();
  await active(page, 'Cleanup Rules');
  await page.goForward();
  await active(page, 'Gear & Optics');
  assert.equal(hash(page), '#/gear?sample=1&' + compact);
});

test('renaming an excluded camera reveals the stale exclusion without changing the link', async t => {
  const url = '#/overview?sample=1&cam.exclude=Sony+%CE%B17R+III';
  const page = await start(t, url);
  await total(page, '2,812');
  const remove = button(page, 'Remove missing camera filters');
  assert.equal(await remove.count(), 0);
  await link(page, 'Cleanup Rules').click();
  await button(page, 'Rename ILCE-7RM3').click();
  await page.getByLabel('Display name', { exact: true }).fill('My Sony');
  await page.getByText('Current filters include excluded camera Sony α7R III.', { exact: true }).waitFor();
  await button(page, 'Check filter matches').click();
  await page.getByText('2,812 before · 3,415 after rename · 2,812 with repair', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Update current filters').isChecked(), false);
  await button(page, 'Save global rename').click();
  await button(page, 'Undo').waitFor();
  await page.goBack();
  await total(page, '3,415');
  assert.equal(hash(page), url);
  await remove.waitFor({ timeout: 2000 });
  await page.reload();
  await remove.click();
  assert.equal(hash(page), '#/overview?sample=1');
  await page.goBack();
  await remove.waitFor();
  assert.equal(hash(page), url);
});

test('a Sony rename repairs the current and saved scope with separate consent and restores them on Undo', async t => {
  const page = await start(t, '#/overview?sample=1&cam=Sony+%CE%B17R+III');
  await total(page, '603');
  const saved = page.getByRole('dialog', { name: 'Saved filters' });
  await button(page, 'Saved filters').click();
  await saved.getByLabel('Name for current filters').fill('Sony photos');
  await button(saved, 'Save current filters').click();
  await saved.getByText('Saved Sony photos.', { exact: true }).waitFor();
  await page.keyboard.press('Escape');

  const other = await page.context().newPage();
  await other.goto(page.url());
  await total(other, '603');

  await link(page, 'Cleanup Rules').click();
  await button(page, 'Rename ILCE-7RM3').click();
  await page.getByLabel('Display name', { exact: true }).fill('My Sony');
  await button(page, 'Check filter matches').click();
  await page.getByLabel('Update current filters').waitFor();
  assert.equal(await page.getByText('603 before · 0 after rename · 603 with repair', { exact: true }).count(), 2);
  const preset = page.getByLabel('Update saved filters for “Sony photos”', { exact: true });
  assert.equal(await preset.isChecked(), false);
  await page.getByLabel('Update current filters', { exact: true }).check();
  assert.equal(await preset.isChecked(), false);
  await preset.check();

  const save = button(page, 'Save global rename');
  await page.evaluate(() => {
    const key = 'lrstat.workspace.v1';
    const original = localStorage.getItem(key);
    const competing = JSON.parse(original);
    competing.savedSelections[0].filterKey += '&y=2019';
    localStorage.setItem(key, JSON.stringify(competing));
    window.restoreSelection = () => localStorage.setItem(key, original);
  });
  await save.click();
  await page.getByText('Saved filters for “Sony photos” changed.', { exact: false }).waitFor();
  assert.match(hash(page), /cam=Sony\+%CE%B17R\+III/);
  await page.evaluate(() => window.restoreSelection());

  const workspaceBeforeFailure = await page.evaluate(() => localStorage.getItem('lrstat.workspace.v1'));
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lrstat.workspace.v1') throw new Error('out of storage');
      original.call(this, key, value);
    };
    window.restoreWrites = () => { Storage.prototype.setItem = original; };
  });
  await save.click();
  await page.getByText('Could not save the workspace. Check available browser storage.', { exact: true }).waitFor();
  assert.match(hash(page), /cam=Sony\+%CE%B17R\+III/);
  assert.equal(await page.evaluate(() => localStorage.getItem('lrstat.workspace.v1')), workspaceBeforeFailure);
  assert.equal(await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const { createDefaultFilters } = await import('/src/lib/sqlQueryBuilder.ts');
    return duckdbEngine.queryFilterCount({ ...createDefaultFilters(), cameras: ['Sony α7R III'] });
  }), 603);
  await page.evaluate(() => window.restoreWrites());
  await save.click();
  const undo = button(page, 'Undo');
  await undo.waitFor();
  assert.match(hash(page), /cam=My\+Sony/);
  await other.getByText('Another tab updated Cleanup and saved filters.', { exact: false }).waitFor();

  await page.goBack();
  await active(page, 'Overview');
  assert.match(hash(page), /cam=Sony\+%CE%B17R\+III/);
  await total(page, '0');
  await page.goForward();
  await active(page, 'Cleanup Rules');
  assert.match(hash(page), /cam=My\+Sony/);

  await page.evaluate(() => { location.hash += '&y=2020'; });
  await link(page, 'Overview').and(page.locator('a[href*="y=2020"]')).waitFor();
  await undo.click();
  await page.waitForFunction(() => new URLSearchParams(location.hash.split('?')[1]).get('cam') === 'Sony α7R III');
  assert.match(hash(page), /cam=Sony\+%CE%B17R\+III/);
  assert.match(hash(page), /y=2020/);
  await button(page, 'Redo').click();
  await page.waitForFunction(() => new URLSearchParams(location.hash.split('?')[1]).get('cam') === 'My Sony');
  assert.match(hash(page), /cam=My\+Sony/);
  assert.match(hash(page), /y=2020/);

  await other.reload();
  await button(other, 'Saved filters').click();
  await button(other.getByRole('dialog', { name: 'Saved filters' }), 'Apply filters').click();
  await total(other, '603');
  assert.match(hash(other), /cam=My\+Sony/);
  await other.reload();
  await total(other, '603');

  for (const change of ['edited', 'removed']) {
    const { original, competing } = await other.evaluate(change => {
      const key = 'lrstat.workspace.v1';
      const original = localStorage.getItem(key);
      const next = JSON.parse(original);
      if (change === 'removed') next.savedSelections.pop();
      else next.savedSelections[0].filterKey = 'y=2019&cam=My+Sony';
      const competing = JSON.stringify(next);
      localStorage.setItem(key, competing);
      return { original, competing };
    }, change);
    await undo.click();
    const expected = change === 'removed' ? 'were removed' : 'changed';
    const alert = page.getByRole('alert').filter({ hasText: `Saved filters for “Sony photos” ${expected}.` });
    await alert.waitFor();
    assert.match(await alert.innerText(), /Review Saved filters on a dashboard before using Rename/);
    assert.equal(await page.evaluate(() => localStorage.getItem('lrstat.workspace.v1')), competing);
    assert.match(hash(page), /cam=My\+Sony/);
    await other.evaluate(value => localStorage.setItem('lrstat.workspace.v1', value), original);
  }

  await page.evaluate(() => { location.hash = '#/cleanup?sample=1&y=2020'; });
  await link(page, 'Overview').and(page.locator('a:not([href*="cam="])')).waitFor();
  await undo.click();
  await page.getByText('Your later filter choices were kept.', { exact: false }).waitFor();
  assert.equal(hash(page), '#/cleanup?sample=1&y=2020');
});

test('URL write failures keep a committed rename or Undo and its saved filter repairs', async t => {
  const oldKey = 'cam=Sony+%CE%B17R+III';
  const repairedKey = 'cam=My+Sony';
  const page = await start(t, '#/overview?sample=1&' + oldKey);
  await total(page, '603');
  const saved = page.getByRole('dialog', { name: 'Saved filters' });
  await button(page, 'Saved filters').click();
  await saved.getByLabel('Name for current filters').fill('Sony photos');
  await button(saved, 'Save current filters').click();
  await saved.getByText('Saved Sony photos.', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await link(page, 'Cleanup Rules').click();

  const urlIssue = page.getByText('The browser could not update the current filter URL.', { exact: false });
  const rename = async () => {
    await button(page, 'Rename ILCE-7RM3').click();
    await page.getByLabel('Display name', { exact: true }).fill('My Sony');
    await button(page, 'Check filter matches').click();
    await page.getByLabel('Update current filters', { exact: true }).check();
    await page.getByLabel('Update saved filters for “Sony photos”', { exact: true }).check();
  };
  const readPublication = () => page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const { createDefaultFilters } = await import('/src/lib/sqlQueryBuilder.ts');
    const workspace = JSON.parse(localStorage.getItem('lrstat.workspace.v1'));
    const populations = await Promise.all(['Sony α7R III', 'My Sony'].map(camera =>
      duckdbEngine.queryFilterCount({ ...createDefaultFilters(), cameras: [camera] })));
    return {
      savedKey: workspace.savedSelections[0].filterKey,
      alias: workspace.cleanupRules.camera.aliases.find(a => a.from === 'ILCE-7RM3')?.to,
      populations,
    };
  });
  const original = await readPublication();
  const repaired = { savedKey: repairedKey, alias: 'My Sony', populations: [0, 603] };
  const undo = button(page, 'Undo');
  const redo = button(page, 'Redo');
  const ready = page.locator('button:enabled');

  await rename();
  await failNextFilterUrl(page, repairedKey);
  await button(page, 'Save global rename').click();
  await urlIssue.waitFor();
  assert.equal(hash(page), '#/cleanup?sample=1&' + oldKey);
  assert.deepEqual(await readPublication(), repaired);
  assert.equal(await page.getByText('Your later filter choices were kept.', { exact: false }).count(), 0);
  await undo.click();
  await redo.and(ready).waitFor();
  await urlIssue.waitFor({ state: 'hidden' });
  assert.deepEqual(await readPublication(), original);

  await rename();
  await button(page, 'Save global rename').click();
  await undo.and(ready).waitFor();
  assert.equal(hash(page), '#/cleanup?sample=1&' + repairedKey);
  await failNextFilterUrl(page, oldKey);
  await undo.click();
  await urlIssue.waitFor();
  assert.equal(hash(page), '#/cleanup?sample=1&' + repairedKey);
  assert.deepEqual(await readPublication(), original);
  await redo.click();
  await undo.and(ready).waitFor();
  await urlIssue.waitFor({ state: 'hidden' });
  assert.deepEqual(await readPublication(), repaired);
});

test('a URL compaction failure keeps a committed brand mapping available to Undo', async t => {
  const page = await start(t, '#/cleanup?sample=1&v.field=cbrand&cam=Sony+%CE%B17R+III&cbrand=Studio+equipment');
  await button(page, 'Set brand ILCE-7RM3').click();
  await page.getByLabel('Brand', { exact: true }).fill('Studio equipment');
  const before = hash(page);
  await failNextFilterUrl(page, 'v.field=cbrand');
  await button(page, 'Save global mapping').click();
  const issue = page.getByText('The browser could not update the current filter URL.', { exact: false });
  await issue.waitFor();
  assert.equal(hash(page), before);
  const readBrand = () => page.evaluate(() => {
    const workspace = JSON.parse(localStorage.getItem('lrstat.workspace.v1'));
    return workspace.cleanupRules.cameraBrand.aliases.find(a => a.from === 'Sony α7R III')?.to;
  });
  assert.equal(await readBrand(), 'Studio equipment');
  await button(page, 'Undo').click();
  await issue.waitFor({ state: 'hidden' });
  assert.equal(await readBrand(), undefined);
});

for (const phase of ['before', 'after']) {
  test(`Back ${phase} a rename commit keeps the earlier history entry with the same filters`, async t => {
    const url = '#/overview?sample=1&cam=Sony+%CE%B17R+III';
    const page = await start(t, url);
    await total(page, '603');
    const workspace = () => page.evaluate(() => localStorage.getItem('lrstat.workspace.v1'));
    const before = await workspace();
    await link(page, 'Cleanup Rules').click();
    await button(page, 'Rename ILCE-7RM3').click();
    await page.getByLabel('Display name', { exact: true }).fill('My Sony');
    await button(page, 'Check filter matches').click();
    await page.getByLabel('Update current filters', { exact: true }).check();
    await page.evaluate(async phase => {
      const { duckdbEngine: db } = await import('/src/lib/duckdbEngine.ts');
      const apply = db.applyCleanupRules.bind(db);
      db.applyCleanupRules = async (...args) => {
        if (phase === 'after') await apply(...args);
        await new Promise(resolve => { window.continueRename = resolve; });
        db.applyCleanupRules = apply;
        if (phase === 'before') await apply(...args);
      };
    }, phase);
    await button(page, 'Save global rename').click();
    await page.waitForFunction(() => !!window.continueRename);
    await page.goBack();
    assert.equal(hash(page), url);
    await active(page, 'Overview');
    await page.evaluate(() => window.continueRename());
    await page.locator('main:not([inert])').waitFor();
    await total(page, phase === 'before' ? '603' : '0');
    assert.equal(hash(page), url);
    if (phase === 'before') {
      assert.equal(await workspace(), before);
    } else {
      assert.notEqual(await workspace(), before);
      await page.goForward();
      await page.getByText('Your later filter choices were kept.', { exact: false }).waitFor();
      assert.equal(hash(page), '#/cleanup?sample=1&cam=Sony+%CE%B17R+III');
    }
  });
}

test('renaming a country warns about current and saved selections and lets them be repaired', async t => {
  const url = '#/overview?sample=1&country=Japan';
  const page = await start(t, url);
  await total(page, '418');
  const openSaved = button(page, 'Saved filters');
  const saved = page.getByRole('dialog', { name: 'Saved filters' });
  await openSaved.click();
  await saved.getByLabel('Name for current filters').fill('Japan trip');
  await button(saved, 'Save current filters').click();
  await saved.getByText('Saved Japan trip.', { exact: true }).waitFor();
  await page.keyboard.press('Escape');

  await link(page, 'Cleanup Rules').click();
  await button(page.getByRole('group', { name: 'Rule category' }), 'Countries').click();
  const panel = page.getByRole('region', { name: 'Countries', exact: true });
  await button(panel, 'Rename Japan').click();
  await panel.getByLabel('Display name', { exact: true }).fill('Nippon');
  await panel.getByText('Current filters include country Japan.', { exact: true }).waitFor();
  await panel.getByText('Saved selections affected include Japan trip.', { exact: true }).waitFor();
  await button(panel, 'Save global rename').click();
  await button(panel, 'Undo').waitFor();
  await link(page, 'Overview').click();
  await total(page, '0');
  const remove = button(page, 'Remove missing country filters');
  await remove.waitFor();
  assert.equal(hash(page), url);

  await button(page, 'Locations: Japan').click();
  const picker = page.getByRole('dialog', { name: 'Locations filter' });
  await button(picker, 'Countries').click();
  await picker.getByRole('checkbox', { name: 'Japan (unavailable) 0', exact: true }).uncheck();
  await countedCheckbox(picker, 'Nippon').check();
  await button(picker, 'Apply').click();
  await total(page, '418');
  assert.equal(hash(page), '#/overview?sample=1&country=Nippon');
  await remove.waitFor({ state: 'hidden' });

  await openSaved.click();
  await saved.getByLabel('Load saved filters').selectOption({ label: 'Japan trip' });
  await button(saved, 'Apply filters').click();
  await total(page, '0');
  assert.equal(hash(page), url);
  await remove.waitFor();

  await link(page, 'Cleanup Rules').click();
  await button(panel, 'Undo').click();
  await button(panel, 'Redo').waitFor();
  await link(page, 'Overview').click();
  await total(page, '418');
  await remove.waitFor({ state: 'hidden' });
  assert.equal(hash(page), url);
});

test('clearing missing camera selections retains valid models, exclusions and dates', async t => {
  const page = await start(t, '#/overview?sample=1&y=2023&cam=Gone,Fujifilm+X100F' +
    '&cbrand=Missing&cam.exclude=Leica+Q2,Absent');
  const remove = button(page, 'Remove missing camera filters');
  await remove.click({ timeout: 6000 });
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.get('cam'), 'Fujifilm X100F');
  assert.equal(params.get('cam.exclude'), 'Leica Q2');
  assert.equal(params.get('y'), '2023');
  assert.equal(params.has('cbrand'), false);
  assert.equal(await remove.count(), 0);
});

test('removing missing lens filters preserves valid gear, dates and browser history', async t => {
  const base = '#/overview?sample=1&y=2023&cam=Nikon+Z+7&cam.exclude=Missing+Camera';
  const clean = base + '&lens=EF+50mm+f%2F1.2L+USM&lbrand=Sony&lens.exclude=FE+35mm+F1.4+ZA';
  const stale = base + '&lens=EF+50mm+f%2F1.2L+USM,Missing+Lens&lbrand=Missing+Brand,Sony' +
    '&lens.exclude=FE+35mm+F1.4+ZA,Missing+Exclusion';
  const page = await start(t, stale);
  const remove = button(page, 'Remove missing lens filters');
  const cameraRemove = button(page, 'Remove missing camera filters');
  const notice = page.getByRole('status').filter({ has: remove });
  await notice.waitFor();
  assert.match(await notice.innerText(), /Selected lenses or brands missing from this catalog — Missing Brand, Missing Lens\./);
  assert.match(await notice.innerText(), /These lens exclusions have no effect — Missing Exclusion\./);
  assert.equal(hash(page), stale);

  await remove.click();
  assert.equal(hash(page), clean);
  await remove.waitFor({ state: 'hidden' });
  assert.equal(await cameraRemove.isVisible(), true);
  await page.goBack();
  await notice.waitFor();
  assert.equal(hash(page), stale);
  await page.goForward();
  await remove.waitFor({ state: 'hidden' });
  assert.equal(hash(page), clean);
});

test('renaming an excluded lens reveals the stale exclusion without changing the link', async t => {
  const url = '#/overview?sample=1&lens.exclude=FE+35mm+F1.4+ZA';
  const page = await start(t, url);
  await total(page, '3,292');
  const remove = button(page, 'Remove missing lens filters');
  assert.equal(await remove.count(), 0);
  await link(page, 'Cleanup Rules').click();
  await button(page.getByRole('group', { name: 'Rule category' }), 'Lenses').click();
  const lenses = page.getByRole('region', { name: 'Lenses', exact: true });
  await lenses.getByRole('button', { name: /^All groups \(/ }).click();
  await lenses.getByRole('button', { name: /^Rename FE 35mm F1\.4 ZA ·/ }).click();
  await lenses.getByLabel('Display name', { exact: true }).fill('My 35 mm');
  await button(lenses, 'Save global rename').click();
  await button(lenses, 'Undo').waitFor();
  await link(page, 'Overview').click();

  await total(page, '3,415');
  const notice = page.getByRole('status').filter({ has: remove });
  await notice.waitFor();
  assert.match(await notice.innerText(), /These lens exclusions have no effect — FE 35mm F1\.4 ZA\./);
  assert.equal(hash(page), url);
  await page.reload();
  await remove.click();
  assert.equal(hash(page), '#/overview?sample=1');
});

test('Explorer and Cleanup shortcuts share the Dashboards action styling', async t => {
  const page = await start(t, '#/overview?sample=1');
  await total(page, '3,415');
  const header = page.getByRole('banner');
  const manage = button(header, 'Dashboards');
  const explorer = link(header, 'Chart Explorer');
  const cleanup = link(header, 'Cleanup Rules');
  const iconStyle = control => control.locator('svg').evaluate(icon => {
    const { stroke, strokeWidth } = getComputedStyle(icon);
    return { stroke, strokeWidth };
  });
  const buttonStyle = control => control.evaluate(async element => {
    await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
    const { backgroundColor, borderColor } = getComputedStyle(element);
    return { backgroundColor, borderColor };
  });

  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 844 });
    const actionIcon = await iconStyle(manage);
    await manage.hover();
    const actionHover = await buttonStyle(manage);
    assert.notEqual(actionHover.backgroundColor, 'rgba(0, 0, 0, 0)');
    for (const shortcut of [explorer, cleanup]) {
      assert.deepEqual(await iconStyle(shortcut), actionIcon);
      await shortcut.hover();
      assert.deepEqual(await buttonStyle(shortcut), actionHover);
    }

    await page.mouse.move(1, 1);
    await page.setViewportSize({ width: 320, height: 844 });
    const overview = link(header, 'Overview');
    const current = await buttonStyle(overview);
    await explorer.focus();
    await page.keyboard.press('Tab');
    await cleanup.and(page.locator(':focus-visible')).waitFor();
    assert.equal((await buttonStyle(cleanup)).backgroundColor, actionHover.backgroundColor);
    await page.keyboard.press('Shift+Tab');
    await explorer.and(page.locator(':focus-visible')).waitFor();
    await page.keyboard.press('Enter');
    await active(page, 'Chart Explorer');
    assert.deepEqual(await buttonStyle(explorer), current);
    await cleanup.click();
    await active(page, 'Cleanup Rules');
    assert.deepEqual(await buttonStyle(cleanup), current);
    await overview.click();
    await active(page, 'Overview');
    await page.mouse.move(1, 1);
  }
});

test('compact headers keep the menu, navigation and catalog actions reachable', async t => {
  const page = await start(t, '');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 740 });
  const header = page.getByRole('banner');
  const actions = header.locator('.header-actions');
  const more = button(actions, 'More actions');
  const menu = page.getByRole('menu', { name: 'Catalog and workspace actions' });
  const headerShortcuts = actions.getByRole('button', { name: /^(?:Theme:|Download \.lrstat)/ });
  await button(page, 'Import .lrcat or Open .lrstat').waitFor();
  assert.equal(await headerShortcuts.count(), 0);
  await more.click();
  const menuBox = await menu.boundingBox();
  assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= 320);
  await menu.getByRole('menuitemradio', { name: 'Dark', exact: true }).waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: /^Download \.lrstat/ }).count(), 0);
  await page.keyboard.press('Escape');
  await button(page, 'Try Sample Catalog').click();
  await total(page, '3,415');
  assert.equal(await headerShortcuts.count(), 0);

  const nav = page.locator('.main-nav');
  const links = nav.locator('a.nav-tab');
  const manage = button(nav, 'Dashboards');
  const navControls = nav.locator('a.nav-tab, button.dashboard-manager-trigger');
  const overview = link(nav, 'Overview');
  const overflow = button(nav, 'More dashboards');
  const utilities = [link(actions, 'Chart Explorer'), link(actions, 'Cleanup Rules')];
  const settled = () => nav.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const resize = async (width, height = 844) => {
    if (width === page.viewportSize().width) {
      await page.setViewportSize({ width, height });
    } else {
      // DashboardNav writes data-nav-wrapped on every measurement, even when
      // the wrapped state stays the same. Wait for the requested width's write.
      const measurement = await header.evaluateHandle((element, targetWidth) => {
        const observer = new MutationObserver(() => {
          if (window.innerWidth !== targetWidth) return;
          result.done = true;
          observer.disconnect();
        });
        const result = { done: false, disconnect: () => observer.disconnect() };
        observer.observe(element, { attributeFilter: ['data-nav-wrapped'] });
        return result;
      }, width);
      try {
        await page.setViewportSize({ width, height });
        await page.waitForFunction(result => result.done, measurement);
      } finally {
        await measurement.evaluate(result => result.disconnect());
        await measurement.dispose();
      }
    }
    await settled();
  };
  const geometry = () => nav.evaluate(element => {
    const neighbors = ['.brand', '.header-actions'].map(selector =>
      element.parentElement.querySelector(selector).getBoundingClientRect());
    const box = element.getBoundingClientRect();
    const tabs = [...element.querySelectorAll('a.nav-tab, button.dashboard-manager-trigger, button.dashboard-overflow-trigger')];
    const stripLeft = tabs[0].getBoundingClientRect().left;
    const stripRight = tabs.at(-1).getBoundingClientRect().right;
    const header = element.parentElement.getBoundingClientRect();
    if (Math.abs((stripLeft + stripRight - header.left - header.right) / 2) > 1) {
      throw new Error('Dashboard strip is off center at ' + window.innerWidth + 'px');
    }
    for (const tab of tabs) {
      const { left, top, right, bottom } = tab.getBoundingClientRect();
      const overlapsNeighbor = neighbors.some(other =>
        left < other.right && right > other.left && top < other.bottom && bottom > other.top);
      if (left < box.left - 1 || right > box.right + 1 || overlapsNeighbor) {
        throw new Error('Navigation overlaps at ' + window.innerWidth + 'px: ' + tab.getAttribute('aria-label'));
      }
    }
  });
  const expandsInline = tab => tab.evaluate(el => {
    const label = el.querySelector('.nav-tab-label');
    const icon = el.querySelector('.nav-tab-icon').getBoundingClientRect();
    const tabBox = el.getBoundingClientRect();
    const labelBox = label.getBoundingClientRect();
    return getComputedStyle(label).visibility === 'visible' && labelBox.width > 1 &&
      labelBox.left >= icon.right - 1 && labelBox.right <= tabBox.right + 1 &&
      labelBox.top >= tabBox.top - 1 && labelBox.bottom <= tabBox.bottom + 1;
  });
  const selection = () => overview.evaluate(el => {
    const style = getComputedStyle(el);
    return { current: el.getAttribute('aria-current'), color: style.color, fill: style.backgroundColor };
  });
  const selected = await selection();
  assert.equal(selected.current, 'page');

  for (const width of [320, 380, 390, 414, 470, 520, 600, 768, 900, 1024]) {
    await resize(width);
    for (const utility of utilities) await utility.waitFor();
    await page.mouse.move(1, 1);
    assert.ok(await expandsInline(overview), `The selected dashboard stays expanded at ${width}px`);
    await geometry();
    const inactive = navControls.and(page.locator(':not([aria-current="page"])'));
    for (const tab of await inactive.all()) {
      await page.mouse.move(1, 1);
      const name = await tab.getAttribute('aria-label');
      const restingWidth = (await tab.boundingBox()).width;
      assert.equal(await expandsInline(tab), false);
      await tab.hover();
      assert.ok(await expandsInline(tab), `Hover expands ${name} at ${width}px`);
      const caption = await tab.locator('.nav-tab-label').textContent();
      assert.ok(caption && name.includes(caption), `The inline label identifies ${name}`);
      assert.ok((await tab.boundingBox()).width > restingWidth + 1, 'The hovered control grows to fit the label');
      assert.ok(await tab.evaluate(el => el.matches(':hover')), 'The hovered control stays under the pointer');
      assert.equal(await expandsInline(overview), false, 'Hover collapses the selected label');
      assert.deepEqual(await selection(), selected, 'The selected dashboard keeps its accent fill');
      await geometry();
    }
    await page.mouse.move(1, 1);
    assert.ok(await expandsInline(overview), 'The selected label returns when the pointer leaves');
  }

  await page.mouse.move(1, 1);
  await resize(1280);
  assert.deepEqual(await links.evaluateAll(tabs => tabs.map(tab => tab.getAttribute('aria-label'))), [
    'Overview', 'Gear & Optics', 'Travel & Map', 'Culling & Tags', 'Develop & AI',
  ]);
  assert.equal(await navControls.last().getAttribute('aria-label'), 'Dashboards');
  assert.equal(await overflow.count(), 0);
  const develop = link(nav, 'Develop & AI');
  await develop.locator('.nav-tab-icon').hover();
  assert.ok(await expandsInline(develop));
  const icon = await manage.locator('.nav-tab-icon').boundingBox();
  const point = { x: icon.x + icon.width / 2, y: icon.y + icon.height / 2 };
  await page.mouse.move(point.x, point.y);
  await settled();
  assert.ok(await manage.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), point),
    'Dashboards stays under the pointer when leaving the expanded Develop dashboard');
  assert.ok(await expandsInline(manage));
  assert.equal(await expandsInline(develop), false);
  assert.equal(await expandsInline(overview), false);
  await geometry();
  const checkHoverFill = async (control, token, percent) => {
    const [actual, expected] = await control.evaluate((el, fill) => {
      const reference = document.createElement('span');
      reference.style.display = 'none';
      reference.style.backgroundColor = fill;
      el.append(reference);
      const colors = [getComputedStyle(el).backgroundColor, getComputedStyle(reference).backgroundColor];
      reference.remove();
      return colors;
    }, `color-mix(in srgb, var(${token}) ${percent}%, transparent)`);
    assert.equal(actual, expected, `${await control.getAttribute('aria-label')} hover fill`);
  };
  await checkHoverFill(manage, '--accent', 9);
  await page.mouse.move(1, 1);
  await develop.locator('.nav-tab-icon').hover();
  await checkHoverFill(develop, '--text-primary', 7);

  await page.mouse.move(1, 1);
  assert.equal(await expandsInline(manage), false);
  assert.ok(await expandsInline(overview));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const reveal = develop.locator('.nav-tab-label');
  // Slow this transition so the test can seek to its middle without racing the animation clock.
  await reveal.evaluate(el => { el.style.transitionDuration = '3000ms'; });
  await develop.locator('.nav-tab-icon').hover();
  const halfway = await reveal.evaluate(async el => {
    const transition = el.getAnimations().find(animation => ['inline-size', 'width'].includes(animation.transitionProperty));
    if (!transition) throw new Error('The inline label did not start expanding');
    transition.pause();
    await transition.ready;
    transition.currentTime = transition.effect.getTiming().duration / 2;
    const text = el.querySelector('.nav-tab-label-text');
    return {
      partlyRevealed: el.clientWidth > 1 && el.clientWidth < text.clientWidth,
      textFits: text.scrollWidth <= text.clientWidth + 1,
    };
  });
  assert.deepEqual(halfway, { partlyRevealed: true, textFits: true });
  await geometry();
  assert.deepEqual(await selection(), selected);
  await reveal.evaluate(el => { el.style.removeProperty('transition-duration'); });
  await page.emulateMedia({ reducedMotion: 'reduce' });

  await page.mouse.move(1, 1);
  await resize(1440);
  assert.ok(await page.locator('.brand-catalog-name').evaluate(name => name.scrollWidth <= name.clientWidth));

  const resizeWarnings = await page.evaluateHandle(() => {
    const messages = [];
    const listener = new AbortController();
    window.addEventListener('error', event => {
      if (event.message?.includes('ResizeObserver loop')) messages.push(event.message);
    }, { signal: listener.signal });
    return () => {
      listener.abort();
      return messages;
    };
  });
  await resize(320);
  // A reserved scrollbar gutter can leave less usable width than clientWidth.
  assert.ok(await page.locator('html').evaluate(el => el.scrollWidth <= Math.min(el.clientWidth, el.offsetWidth)));
  assert.deepEqual(await resizeWarnings.evaluate(read => read()), []);
  await resizeWarnings.dispose();

  await resize(390);
  const tabs = await navControls.all();
  assert.ok(await overview.evaluate(el => {
    const swatch = document.createElement('span');
    swatch.style.color = 'var(--accent)';
    el.append(swatch);
    const accented = getComputedStyle(el).color === getComputedStyle(swatch).color;
    swatch.remove();
    return accented;
  }));
  await overview.focus();
  for (const tab of tabs.slice(1)) {
    await page.keyboard.press('Tab');
    if (await overflow.and(page.locator(':focus-visible')).count()) {
      await page.keyboard.press('Tab');
    }
    await tab.and(page.locator(':focus-visible')).waitFor();
    assert.ok(await expandsInline(tab), `Focus expands ${await tab.getAttribute('aria-label')}`);
    assert.equal(await expandsInline(overview), false, 'Keyboard focus uses the same label slot');
    assert.deepEqual(await selection(), selected);
    await geometry();
  }

  const focusedTab = tabs.at(-1);
  const mouseTab = tabs[1];
  await mouseTab.locator('.nav-tab-icon').hover();
  await focusedTab.and(page.locator(':focus')).waitFor();
  assert.ok(await expandsInline(mouseTab), 'Hover takes over without moving keyboard focus');
  assert.equal(await expandsInline(focusedTab), false);
  assert.equal(await expandsInline(overview), false);
  await page.mouse.move(1, 1);
  assert.equal(await expandsInline(mouseTab), false);
  assert.ok(await expandsInline(focusedTab), 'The keyboard label returns when the pointer leaves');
  await geometry();

  await utilities[0].focus();
  assert.ok(await expandsInline(overview), 'The selected label returns when focus leaves the strip');
  await utilities[0].press('Enter');
  await active(page, 'Chart Explorer');
  await utilities[1].press('Enter');
  await active(page, 'Cleanup Rules');

  await resize(375, 740);
  await page.getByRole('button', { name: /^Catalog info for / }).click();
  const dialog = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  await dialog.getByRole('button', { name: 'Exit Sample Catalog' }).scrollIntoViewIfNeeded();
  const clipped = await dialog.evaluate(el => {
    const { left, right } = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll('button')).filter(button => {
      const rect = button.getBoundingClientRect();
      return rect.left < left || rect.right > right;
    }).map(button => button.innerText);
  });
  assert.deepEqual(clipped, []);
});

test('Cleanup distinguishes hover, keyboard focus and both kinds of selection', async t => {
  const page = await start(t, '#/cleanup?sample=1');
  const categories = page.getByRole('group', { name: 'Rule category' });
  const views = page.locator('.camera-views');
  const style = button => button.evaluate(el => {
    const css = getComputedStyle(el);
    return { fill: css.backgroundColor, shadow: css.boxShadow, outline: css.outlineStyle };
  });
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await page.mouse.move(1, 1);
    const raised = await style(categories.locator('[aria-pressed="true"]'));
    const accent = await style(views.locator('[aria-pressed="true"]'));
    assert.notEqual(raised.shadow, 'none');
    assert.notEqual(accent.fill, raised.fill);
    for (const group of [categories, views]) {
      const selected = group.locator('[aria-pressed="true"]');
      const target = group.locator('[aria-pressed="false"]').first();
      const before = await style(selected);
      await target.hover();
      const [current, hovered] = await Promise.all([selected.boundingBox(), target.boundingBox()]);
      assert.ok(hovered.x - current.x - current.width >= 4, 'leave space between highlights');
      if (group === categories) {
        // A transparent border must reserve the same pixel as the selected border.
        assert.equal(await target.evaluate(el => getComputedStyle(el).backgroundClip), 'padding-box');
      }
      assert.equal((await style(target)).fill, raised.fill);
      assert.equal((await style(target)).shadow, 'none');
      await selected.hover();
      assert.deepEqual(await style(selected), before);
      await selected.press('Tab');
      await target.and(page.locator(':focus-visible')).waitFor();
      const focused = await style(target);
      assert.equal(focused.fill, raised.fill);
      assert.equal(focused.outline, 'solid');
    }
  }
});

test('keyword shares carry the same population to Explorer, CSV and the Board', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table&e.x=year&e.by=keyword&e.m=pct&e.top=2');
  const row = page.locator('tbody tr').first();
  await row.waitFor();
  const headers = () => page.locator('thead th').allTextContents();
  const expected = await headers();
  assert.deepEqual(expected.slice(-2), ['% within year', 'Keyword assignments']);
  const values = await row.locator('td').allTextContents();
  const [file] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(previewChart(page), 'Download underlying data as CSV'),
  ]);
  const [header, first] = (await readFile(await file.path(), 'utf8')).trim().split(/\r?\n/);
  const fields = header.split(',');
  const value = name => first.split(',')[fields.indexOf(name)];
  assert.equal(value('count_unit'), 'keyword assignments');
  assert.equal(value('denominator_scope'), 'within_year');
  assert.equal(values.at(-1), value('row_count') + ' of ' + value('denominator_count'));
  const title = 'Tag shares';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const savedRow = card.locator('tbody tr').first();
  await savedRow.waitFor();
  assert.deepEqual(await card.locator('thead th').allTextContents(), expected);
  assert.deepEqual(await savedRow.locator('td').allTextContents(), values);
});

test('Explorer metadata survives a share link, CSV export and a saved Board card', async t => {
  const page = await start(t, '#/explorer?sample=1&media=p,vc&e.type=table&e.by=none');
  const preview = page.locator('.explorer-preview');
  const choose = async (control, search, text, option) => {
    await button(page, control).click();
    await page.getByPlaceholder(search).fill(text);
    await page.getByRole('listbox', { name: control }).getByRole('option', { name: option }).click();
  };
  await choose('Primary Dimension', 'Search dimensions...', 'lens brand source', /^Lens Brand Source/);
  await preview.getByRole('cell', { name: 'Confirmed', exact: true }).waitFor();
  await choose('Primary Dimension', 'Search dimensions...', 'virtual copy', /^Copy Status/);
  await choose('Metric', 'Search metrics...', 'edited rate', /^Edited Rate/);
  await preview.getByRole('columnheader', { name: 'Edited Rate (%)', exact: true }).waitFor();
  const copyRow = preview.getByRole('row').filter({ hasText: 'Virtual Copy' });
  await copyRow.waitFor();
  const values = await copyRow.getByRole('cell').allTextContents();
  assert.equal(values.at(-1), '53');
  const [file] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(previewChart(page), 'Download underlying data as CSV'),
  ]);
  const csv = await readFile(await file.path(), 'utf8');
  assert.ok(csv.split('\n').includes(`"Virtual Copy","Total",${values.at(-2)},53,photos,,53,group`));

  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Copy view link' }).click();
  await page.getByRole('checkbox', { name: 'Include filters and map area' }).check();
  const shared = await page.getByRole('textbox', { name: /View link/ }).inputValue();
  const params = new URLSearchParams(new URL(shared).hash.split('?')[1]);
  assert.equal(params.get('e.x'), 'is_virtual_copy');
  assert.equal(params.get('e.m'), 'edited_rate');
  assert.equal(params.get('media'), 'p,vc');
  await page.goto(shared);
  await copyRow.waitFor();
  assert.deepEqual(await copyRow.getByRole('cell').allTextContents(), values);

  const title = 'Edited rate by copy status';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  await page.reload();
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const restored = card.getByRole('row').filter({ hasText: 'Virtual Copy' });
  await restored.waitFor();
  assert.deepEqual(await restored.getByRole('cell').allTextContents(), values);
});

test('a late-page preset follows its link across tabs, return visits and reshuffles', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const pager = page.getByRole('navigation', { name: 'Preset pages' });
  const next = button(page, 'Next preset page');
  const prev = button(page, 'Previous preset page');
  await pager.waitFor();
  const [initialPage, pageCount] = (await pager.locator('.preset-pager-label').innerText()).split('/').map(Number);
  const latePage = Math.min(initialPage + 3, pageCount);
  const waitForPage = number => pager.getByText(`${number} / ${pageCount}`, { exact: true }).waitFor();
  for (let i = initialPage + 1; i <= latePage; i++) {
    await next.click();
    await waitForPage(i);
  }
  const late = await page.locator('.preset-chip:not(.is-active)').first().locator('span').first().innerText();
  for (let i = latePage - 1; i >= Math.max(1, latePage - 3); i--) {
    await prev.click();
    await waitForPage(i);
  }
  assert.equal(await button(page, late).count(), 0);
  await selectPreset(page, late);
  const selected = p => p.locator('.preset-list').getByRole('button', {
    name: late, pressed: true, exact: true,
  }).waitFor();
  await selected(page);
  const route = hash(page);
  await prev.click();
  await waitForPage(latePage - 1);
  assert.equal(await button(page, late).count(), 0, 'manual paging stays possible');
  await link(page, 'Overview').click();
  await active(page, 'Overview');
  await link(page, 'Chart Explorer').click();
  await selected(page);
  assert.equal((await pager.innerText()).trim(), `${latePage} / ${pageCount}`);
  await page.reload();
  await selected(page);
  await selected(await start(t, route));
});

test('Quick Presets search finds off-page views and restores paging when cleared at phone width', async t => {
  const page = await start(t, '#/explorer?sample=1', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 820 });
  const presets = page.getByRole('region', { name: 'Quick Presets' });
  const search = presets.getByRole('searchbox', { name: 'Search presets' });
  const clear = button(presets, 'Clear preset search');
  const pager = presets.getByRole('navigation', { name: 'Preset pages' });
  const next = button(pager, 'Next preset page');
  const previous = button(pager, 'Previous preset page');
  const locations = button(presets, 'Photo Locations');
  const chips = presets.locator('.preset-chip');
  const status = presets.getByRole('status');
  await pager.waitFor();
  while (await next.isEnabled()) await next.click();
  if (await locations.count()) await previous.click();
  assert.equal(await locations.count(), 0);
  const browsePage = await pager.innerText();
  const browseChips = await chips.allTextContents();
  const original = hash(page);

  await search.fill('by');
  await next.tap();
  assert.match(await pager.innerText(), /^2 \/ /);
  await search.fill('year');
  await pager.waitFor();
  assert.match(await pager.innerText(), /^1 \/ /);
  await search.fill('no-such-preset');
  assert.equal(await status.innerText(), 'No presets match your search.');
  assert.equal(await chips.count(), 0);
  await pager.waitFor({ state: 'hidden' });
  assert.equal(hash(page), original);
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  assert.equal(await pager.innerText(), browsePage);
  assert.deepEqual(await chips.allTextContents(), browseChips);

  await search.fill('  cOuNtRy    TabLE  ');
  await locations.waitFor();
  assert.equal(await status.innerText(), '1 preset found');
  assert.ok(await presets.evaluate(panel => {
    const search = panel.querySelector('input[type="search"]').getBoundingClientRect();
    const clear = panel.querySelector('.preset-search-clear').getBoundingClientRect();
    return panel.scrollWidth <= panel.clientWidth + 1 &&
      search.left >= 0 && search.right <= document.documentElement.clientWidth &&
      clear.left >= search.left && clear.right <= search.right;
  }), 'search and clear control fit at 320px');
  await search.press('Enter');
  assert.equal(hash(page), original);
  await page.keyboard.press('Tab');
  assert.equal(await clear.and(page.locator(':focus')).count(), 1);
  await page.keyboard.press('Tab');
  assert.equal(await locations.and(page.locator(':focus')).count(), 1);
  await page.keyboard.press('Enter');
  await presets.getByRole('button', { name: 'Photo Locations', pressed: true, exact: true }).waitFor();
  await clear.tap();
  assert.equal(await search.and(page.locator(':focus')).count(), 1);
  assert.equal(await pager.innerText(), browsePage);
  assert.deepEqual(await chips.allTextContents(), browseChips);
});

test('editing and reapplying a multi-view preset restores its original views', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const tabs = page.getByRole('tablist', { name: 'Edit view' });
  const tab = name => tabs.getByRole('tab', { name, exact: true });
  const selectedTab = name => tabs.getByRole('tab', { name, selected: true, exact: true });
  const preset = page.locator('.preset-list').getByRole('button', { name: 'Photo Locations', exact: true });
  const limit = page.getByRole('slider', { name: 'Top categories', exact: true });
  const name = page.getByRole('textbox', { name: 'View name' });

  await selectPreset(page, 'Photo Locations');
  await selectedTab('World Map').waitFor();
  const original = hash(page);

  await tab('City Treemap').click();
  assert.equal(await limit.inputValue(), '25');
  await limit.press('ArrowLeft');
  await name.fill('Fewer cities');
  await name.press('Enter');
  await selectedTab('Fewer cities').waitFor();
  assert.equal(await limit.inputValue(), '24');
  await button(page, 'Add view').click();
  await selectedTab('View 4').waitFor();
  await tab('Country Table').click();
  await selectedTab('Country Table').waitFor();
  assert.equal(await preset.getAttribute('aria-pressed'), 'false');

  await preset.click();
  await button(page.getByRole('dialog', { name: 'Replace unsaved chart?' }), 'Load preset').click();
  await selectedTab('World Map').waitFor();
  assert.equal(hash(page), original);
  assert.equal(await preset.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await tabs.getByRole('tab').allTextContents(), ['World Map', 'Country Table', 'City Treemap']);
  await tab('City Treemap').click();
  assert.equal(await limit.inputValue(), '25');
});

test('a Quick Preset replaces the whole chart only after confirmation', async t => {
  const page = await start(t, '#/explorer?sample=1&y=2025-2026&e.view=1&e.label1=Camera+mix&e.label2=Lens+picks' +
    '&e.alt.type=hbar&e.alt.x=lens&e.alt.by=none&e.alt.m=pick_rate&e.alt.sort=metric_desc&e.alt.top=15');
  const editor = page.getByRole('tablist', { name: 'Edit view' });
  const tabs = editor.getByRole('tab');
  const selectedTab = name => editor.getByRole('tab', { name, selected: true, exact: true });
  const viewName = page.getByRole('textbox', { name: 'View name' });
  const title = page.getByRole('textbox', { name: 'Card title' });
  const width = button(page, 'Saved card width');
  const height = button(page, 'Saved card height');
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  const chart = previewChart(page);
  const data = page.getByRole('table', { name: 'Underlying data', exact: true });
  const rate = page.getByRole('group', { name: 'Culling rate' });

  await editor.getByRole('tab', { name: 'Lens picks' }).click();
  await button(rate, '3★+').click();
  await viewName.fill('Lens ratings');
  await viewName.press('Enter');
  await title.fill('My camera and lens chart');
  await width.click();
  await page.getByRole('option', { name: '2/3 Width', exact: true }).click();
  await height.click();
  await page.getByRole('option', { name: 'Full Height', exact: true }).click();
  await clickChartAction(chart, 'Show underlying data table');
  const previous = hash(page);
  const checkDraft = async () => {
    assert.equal(hash(page), previous);
    await selectedTab('Lens ratings').waitFor();
    assert.deepEqual(await tabs.allTextContents(), ['Camera mix', 'Lens ratings']);
    await rate.getByRole('button', { name: '3★+', pressed: true, exact: true }).waitFor();
    assert.equal(await title.inputValue(), 'My camera and lens chart');
    assert.equal(await width.innerText(), '2/3 Width');
    assert.equal(await height.innerText(), 'Full Height');
    await data.waitFor();
  };

  await selectPreset(page, 'Photo Locations');
  await button(dialog, 'Keep editing').click();
  await dialog.waitFor({ state: 'hidden' });
  await checkDraft();
  await selectPreset(page, 'Photo Locations');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await checkDraft();
  await selectPreset(page, 'Photo Locations');
  await button(dialog, 'Load preset').click();

  await selectedTab('World Map').waitFor();
  assert.deepEqual(await tabs.allTextContents(), ['World Map', 'Country Table', 'City Treemap']);
  assert.equal(await viewName.inputValue(), 'World Map');
  assert.equal(await button(page, 'Chart Type').innerText(), 'World Map');
  assert.equal(await title.inputValue(), '');
  assert.equal(await width.innerText(), '1/2 Width');
  assert.equal(await height.innerText(), '1/2 Height');
  await data.waitFor({ state: 'hidden' });
  const params = new URLSearchParams(hash(page).split('?')[1]);
  assert.equal(params.get('y'), '2025-2026');
  assert.equal(params.get('e.view'), '1');
});

test('a delayed Explorer save leaves a replacement preset and its new title alone', async t => {
  const page = await start(t, '#/explorer?sample=1');
  await createEmptyDashboard(page);
  const title = page.getByRole('textbox', { name: 'Card title' });
  const width = button(page, 'Saved card width');
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  const save = button(page, 'Save');
  await title.fill('My comparison');
  await width.click();
  await page.getByRole('option', { name: '2/3 Width', exact: true }).click();

  await holdWorkspaceLock(page, async () => {
    await save.click();
    await save.and(page.locator(':disabled')).waitFor();
    await selectPreset(page, 'Pick Rate by Lens');
    await button(dialog, 'Load preset').click();
    await page.getByRole('group', { name: 'Culling rate' }).waitFor();
    assert.equal(await title.inputValue(), '');
    // The same text now belongs to a different draft.
    await title.fill('My comparison');
  });
  await save.and(page.locator(':enabled')).waitFor();
  const card = await page.evaluate(() => JSON.parse(localStorage.getItem('lrstat.workspace.v1')).dashboards[0].charts.at(-1));
  assert.equal(card.title, 'My comparison');
  assert.equal(card.width, 'two_thirds');
  assert.equal(await title.inputValue(), 'My comparison');
  assert.equal(await width.innerText(), '1/2 Width');

  // Clearing the new title leaves the untouched preset at its default size.
  await title.clear();
  await selectPreset(page, 'Photo Locations');
  await dialog.or(selectedChartView(previewChart(page), 'World Map')).waitFor();
  assert.equal(await dialog.count(), 0);
});

test('switching a preset view and saving edits both allow loading a preset without a warning', async t => {
  const page = await start(t, '#/explorer?sample=1&e.view=1&e.type=stacked_hbar&e.x=lens&e.top=4');
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  const editor = page.getByRole('tablist', { name: 'Edit view' });
  const selectedTab = name => editor.getByRole('tab', { name, selected: true, exact: true }).waitFor();
  const chart = previewChart(page);
  const preview = chartViews(chart);
  const rate = page.getByRole('group', { name: 'Culling rate' });
  const selectedPreset = page.locator('.preset-list').getByRole('button', {
    name: 'Photo Locations', pressed: true, exact: true,
  });

  await selectPreset(page, 'Photo Locations');
  await selectedTab('World Map');
  await chooseChartView(chart, 'Country Table');
  await selectedTab('Country Table');
  await page.getByRole('columnheader', { name: 'Country', exact: true }).waitFor();
  await selectedPreset.waitFor();
  await chooseChartView(chart, 'City Treemap');
  await selectedTab('City Treemap');
  assert.equal(await button(page, 'Chart Type').innerText(), 'Treemap');
  await selectPreset(page, 'Pick Rate by Lens');
  await selectedTab('View 1');
  await preview.waitFor({ state: 'hidden' });
  assert.equal(await dialog.count(), 0);
  await rate.getByRole('button', { name: 'Picks', pressed: true, exact: true }).waitFor();

  await button(rate, '3★+').click();
  await button(page, 'Add view').click();
  await selectedTab('View 2');
  await chooseChartView(chart, 'View 1');
  await selectedTab('View 1');
  const title = 'Saved lens ratings';
  await page.getByRole('textbox', { name: 'Card title' }).fill(title);
  await button(page, 'Saved card width').click();
  await page.getByRole('option', { name: '2/3 Width', exact: true }).click();
  await saveFirstChart(page, title);
  await page.goBack();
  await selectedTab('View 2');
  await selectPreset(page, 'Photo Locations');
  await selectedTab('World Map');
  assert.equal(await dialog.count(), 0);
  await openDashboard(page, 'My charts');
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
});

test('Back restores the preset warning only for entries with unsaved changes', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const draft = page.getByRole('group', { name: 'Stack scale' });
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  await button(draft, 'Count').click();
  const edited = hash(page);
  await link(page, 'Overview').click();
  await link(page, 'Chart Explorer').click();
  await selectPreset(page, 'Photo Locations');
  await button(dialog, 'Load preset').click();
  await selectedChartView(previewChart(page), 'World Map').waitFor();
  await page.goBack();
  await draft.waitFor();
  assert.equal(hash(page), edited);
  await selectPreset(page, 'Photo Locations');
  await dialog.waitFor();
  assert.equal(await button(dialog, 'Keep editing').and(page.locator(':focus')).count(), 1);
  await page.goForward();
  await dialog.waitFor({ state: 'hidden' });
  await selectedChartView(previewChart(page), 'World Map').waitFor();
  await selectPreset(page, 'Shooting Rhythm');
  await selectedChartView(previewChart(page), 'Day × Hour').waitFor();
  await page.goBack();
  await selectedChartView(previewChart(page), 'World Map').waitFor();
  await selectPreset(page, 'Pick Rate by Lens');
  await page.getByRole('group', { name: 'Culling rate' }).waitFor();
});

test('Forward to a saved panel stays clean after visiting an earlier draft', async t => {
  const page = await start(t, '#/explorer?sample=1');
  const editor = page.getByRole('tablist', { name: 'Edit view' });
  const selectedTab = name => editor.getByRole('tab', { name, selected: true, exact: true });
  await button(page.getByRole('group', { name: 'Stack scale' }), 'Count').click();
  const earlierDraft = hash(page);
  await button(page, 'Add view').click();
  await selectedTab('View 2').waitFor();
  const savedPanel = hash(page);
  await editor.getByRole('tab', { name: 'View 1', exact: true }).click();
  await saveFirstChart(page);
  await page.getByText(/Saved .* to My charts/).waitFor();

  // Saved tabs remain clean across a reload, even if an older entry
  // still carries the draft comparison from before the save.
  await page.reload();
  await selectedTab('View 1').waitFor();
  await page.goBack();
  await selectedTab('View 2').waitFor();
  assert.equal(hash(page), savedPanel);
  await page.goBack();
  await selectedTab('View 1').waitFor();
  assert.equal(hash(page), earlierDraft);
  await selectPreset(page, 'Photo Locations');
  const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
  await button(dialog, 'Keep editing').click();
  // Native close hides the dialog before React clears the pending preset.
  await page.locator('dialog.preset-confirm').waitFor({ state: 'detached' });
  await page.goForward();
  await selectedTab('View 2').waitFor();
  assert.equal(hash(page), savedPanel);

  await selectPreset(page, 'Photo Locations');
  const worldMap = selectedTab('World Map');
  await worldMap.or(dialog).waitFor();
  assert.equal(await dialog.count(), 0, 'Forward treated a saved panel as an unsaved draft');
  assert.ok(await worldMap.isVisible(), 'Photo Locations selects the World Map view');
});

for (const [description, edit] of [
  ['a chart setting', page => button(page.getByRole('group', { name: 'Stack scale' }), 'Count').click()],
  ['a view name', page => page.getByRole('textbox', { name: 'View name' }).fill('Renamed view')],
  ['the card title', page => page.getByRole('textbox', { name: 'Card title' }).fill('My draft')],
  ['the saved card size', async page => {
    await button(page, 'Saved card width').click();
    await page.getByRole('option', { name: '2/3 Width', exact: true }).click();
  }],
]) {
  test(`a Quick Preset warns when only ${description} has changed`, async t => {
    const page = await start(t, '#/explorer?sample=1&e.view=1');
    await edit(page);
    await selectPreset(page, 'Photo Locations');
    const dialog = page.getByRole('dialog', { name: 'Replace unsaved chart?' });
    await dialog.waitFor();
    await button(dialog, 'Keep editing').click();
    await dialog.waitFor({ state: 'hidden' });
  });
}

test('Most frequent first ranks cameras by volume and leaves focal ranges in ascending order', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar_100&e.x=camera' +
    '&e.by=focal_length_35mm_bucket&e.m=pct&e.top=8&e.xtop=10&e.view=1&e.n=1&e.label1=Line');
  const order = button(page, 'Sort Order');
  const series = button(page, 'Series Order');
  await order.waitFor();
  assert.equal(await order.innerText(), 'Alphabetic A–Z');
  await order.click();
  await page.getByRole('option', { name: 'Most frequent first', exact: true }).click();
  assert.match(hash(page), /e\.sort=metric_desc/);
  // This sample has seven camera models. Select three to check which
  // ones make the cutoff, even though every stack adds up to 100%.
  const limit = page.getByRole('slider', { name: 'Top categories' });
  await limit.press('Home');
  await limit.press('ArrowRight');
  await limit.press('ArrowRight');
  await page.reload();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const result = await page.waitForFunction(({ echarts }) => {
    const host = document.querySelector('.explorer-preview .chart-host');
    const opt = host && echarts.getInstanceByDom(host)?.getOption();
    if (opt?.yAxis?.[0]?.data?.length !== 3 || !opt.series?.length) return false;
    // Horizontal bar labels run bottom to top in ECharts' option.
    return { cameras: [...opt.yAxis[0].data].reverse(), bands: opt.series.map(s => s.name) };
  }, core);
  const { cameras, bands } = await result.jsonValue();
  assert.deepEqual(cameras, ['Canon EOS 5D Mark IV', 'Sony α7R III', 'Fujifilm X100F']);
  assert.equal(await order.innerText(), 'Most frequent first');
  assert.equal(await series.innerText(), 'Ascending');
  assert.deepEqual(bands, [...bands].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)));
  await series.click();
  await page.getByRole('option', { name: 'Descending', exact: true }).click();
  assert.equal(await order.innerText(), 'Most frequent first');
  await order.click();
  await page.getByRole('option', { name: 'Alphabetic Z–A', exact: true }).click();
  assert.equal(await series.innerText(), 'Descending');
  await core.dispose();
});

test('Changing Metric keeps the most frequent cameras until the sort changes', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=hbar&e.x=camera&e.by=none&e.top=3&e.sort=metric_desc');
  const choose = async (control, option) => {
    await button(page, control).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  await clickChartAction(previewChart(page), 'Show underlying data table');
  const table = page.getByRole('region', { name: 'Underlying data' });
  const cameras = table.locator('tbody td:first-child');
  await cameras.first().waitFor();
  const frequent = await cameras.allTextContents();
  assert.deepEqual(frequent, ['Canon EOS 5D Mark IV', 'Sony α7R III', 'Fujifilm X100F']);
  await choose('Metric', 'Pick Rate (%)');
  assert.equal(await button(page, 'Sort Order').innerText(), 'Most frequent first');
  assert.match(hash(page), /e\.sort=frequency_desc/);
  await table.getByRole('columnheader', { name: 'Pick Rate (%)', exact: true }).waitFor();
  await cameras.first().waitFor();
  assert.deepEqual(await cameras.allTextContents(), frequent);
  await choose('Sort Order', 'Metric Descending');
  await cameras.first().waitFor();
  assert.notDeepEqual(await cameras.allTextContents(), frequent);
});

test('Series Order rearranges focal ranges without changing cameras, percentages or queries', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=stacked_hbar_100&e.x=camera' +
    '&e.by=focal_length_35mm_bucket&e.m=pct&e.top=8&e.xtop=25&e.view=1&e.n=1&e.label1=Line');
  const order = button(page, 'Series Order');
  const choose = async label => {
    await order.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  };
  const stack = async (host, first) => {
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    const chart = await page.waitForFunction(({ el, first, core: { echarts } }) => {
      const option = echarts.getInstanceByDom(el)?.getOption();
      if (option?.series?.[0]?.name !== first) return false;
      return {
        cameras: option.yAxis[0].data,
        bands: option.series.map(s => s.name),
        values: Object.fromEntries(option.series.map(s => [s.name, s.data])),
      };
    }, { el: await host.elementHandle(), first, core });
    await core.dispose();
    return chart.jsonValue();
  };
  const plot = page.locator('.explorer-preview .chart-host').first();
  const original = await stack(plot, '0–14 mm');
  assert.deepEqual(original.bands, [
    '0–14 mm', '15–24 mm', '25–34 mm', '35–49 mm', '50–69 mm', '70–99 mm', '100–150 mm', '151–200 mm',
  ]);
  assert.equal(await order.innerText(), 'Ascending');
  const queryCount = await trackExplorerQueries(page);
  await choose('Most frequent first');
  const frequent = await stack(plot, '25–34 mm');
  assert.deepEqual(frequent.cameras, original.cameras);
  assert.deepEqual(frequent.values, original.values);
  await choose('Descending');
  const reversed = await stack(plot, '151–200 mm');
  assert.deepEqual(reversed.bands, [...original.bands].reverse());
  assert.deepEqual(reversed.cameras, original.cameras);
  assert.deepEqual(reversed.values, original.values);
  assert.equal(await queryCount(), 0);
  assert.match(hash(page), /e\.series=dim_desc/);
  await page.reload();
  assert.deepEqual(await stack(plot, '151–200 mm'), reversed);
  await page.locator('#exp-save-title').fill('Focal ranges');
  await saveFirstChart(page, 'Focal ranges');
  await openDashboard(page, 'My charts');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'Focal ranges' }) });
  assert.deepEqual(await stack(card.locator('.chart-host'), '151–200 mm'), reversed);
  await clickChartAction(card, 'Open Focal ranges in Chart Explorer');
  await choose('Ascending');
  assert.deepEqual(await stack(plot, '0–14 mm'), original);
  assert.doesNotMatch(hash(page), /e\.series=/);
});

test('focal coverage names the overlapping unit in the chart, table and CSV', async t => {
  const page = await start(t, '#/explorer?sample=1');
  await selectPreset(page, 'Focal Coverage by Camera');
  await page.getByText(/Each bar shows the share of focal band memberships/).waitFor();
  await clickChartAction(previewChart(page), 'Show underlying data table');
  await page.getByRole('columnheader', { name: 'Focal band memberships' }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(previewChart(page), 'Download underlying data as CSV'),
  ]);
  const [, ...lines] = (await readFile(await download.path(), 'utf8')).trim().split(/\r?\n/);
  const cameras = new Map();
  for (const line of lines) {
    const [camera, , metric, count, unit, , denominator, scope] = line.split(',');
    assert.equal(unit, 'focal band memberships');
    assert.equal(scope, 'within_camera');
    assert.ok(Math.abs(Number(metric) - 100 * Number(count) / Number(denominator)) < 0.006);
    const current = cameras.get(camera) ?? { total: 0, denominator: Number(denominator) };
    current.total += Number(count);
    cameras.set(camera, current);
  }
  assert.ok(cameras.size > 1);
  for (const { total, denominator } of cameras.values()) assert.equal(total, denominator);
  assert.ok([...cameras.values()].reduce((sum, c) => sum + c.total, 0) > 3415);
});

test('Explorer renders and saves both ISO percentile band views', async t => {
  const route = '#/explorer?sample=1&e.type=line&e.by=none&e.m=iso_percentile_range&e.view=1' +
    '&e.label1=By+Year&e.label2=By+Camera&e.alt.type=line&e.alt.x=camera&e.alt.by=none&e.alt.m=iso_percentile_range';
  const page = await start(t, route);
  const readBand = async (card, firstLabel) => {
    const plot = card.locator('.chart-host');
    await plot.waitFor();
    const host = await plot.elementHandle();
    const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
    try {
      const rendered = await page.waitForFunction(({ host, core: { echarts }, firstLabel }) => {
        const chart = echarts.getInstanceByDom(host);
        const option = chart?.getOption();
        if (option?.xAxis?.[0]?.data?.[0] !== firstLabel || !chart.getZr().animation.isFinished()) return false;
        const base = option.series.find(item => item.id === 'iso-p10-base');
        const fillIndex = option.series.findIndex(item => item.id === 'iso-p90-fill');
        if (!base || fillIndex === -1) return false;
        const polygon = chart.getZr().storage.getDisplayList().find(item => item.type === 'ec-polygon');
        if (!polygon) return false;
        const lower = base.data[0];
        const upper = lower + option.series[fillIndex].data[0];
        const median = option.series[0].data[0];
        const [px, py] = chart.convertToPixel({ seriesIndex: 0 }, [0, median]);
        const { left, top } = host.getBoundingClientRect();
        const band = [polygon.shape.stackedOnPoints[1], polygon.shape.points[1]];
        const expected = [lower, upper].map(value => chart.convertToPixel({ seriesIndex: 0 }, [0, value])[1]);
        return { lower, median, upper, band, expected, x: left + px, y: top + py };
      }, { host, core, firstLabel });
      const band = await rendered.jsonValue();
      await rendered.dispose();
      assert.ok(band.lower <= band.median && band.median <= band.upper);
      assert.ok(band.band.every((value, i) => Math.abs(value - band.expected[i]) < 1));
      return band;
    } finally {
      await core.dispose();
      await host.dispose();
    }
  };
  const card = previewChart(page);
  await card.getByRole('heading', { name: 'Median ISO (P10–P90 band) by Year', exact: true }).waitFor();
  await card.locator('.chart-host').scrollIntoViewIfNeeded();
  const band = await readBand(card, '2019');
  await page.mouse.move(band.x, band.y);
  const tip = card.locator('.chart-axis-tooltip');
  await tip.getByText('Median ISO', { exact: true }).waitFor();
  await tip.getByText(/P10–P90 /).waitFor();
  await clickChartAction(card, 'Show underlying data table');
  const table = page.getByRole('table', { name: 'Underlying data', exact: true });
  for (const name of ['Median ISO', 'ISO P10', 'ISO P90']) {
    await table.getByRole('columnheader', { name, exact: true }).waitFor();
  }
  assert.equal(await table.getByRole('columnheader', { name: 'Series', exact: true }).count(), 0);
  const [download] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(card, 'Download underlying data as CSV'),
  ]);
  const [header, first] = (await readFile(await download.path(), 'utf8')).split(/\r?\n/);
  assert.match(header, /^x_value,series,metric_value,row_count,/);
  assert.match(header, /,iso_p10,iso_p90,metric$/);
  const fields = first.split(',');
  const row = Object.fromEntries(header.split(',').map((column, index) => [column, fields[index]]));
  assert.equal(row.series, '"Total"');
  assert.equal(row.metric, 'iso_percentile_range');
  assert.deepEqual([row.metric_value, row.iso_p10, row.iso_p90].map(Number), [band.median, band.lower, band.upper]);

  const title = 'ISO range across my sample';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const saved = chartCard(page, title);
  await readBand(saved, '2019');
  await chooseChartView(saved, 'By Camera');
  await readBand(saved, 'Canon EOS 5D Mark IV');
  await page.reload();
  await selectedChartView(saved, 'By Camera').waitFor();
  await readBand(saved, 'Canon EOS 5D Mark IV');
  await chooseChartView(saved, 'By Year');
  await readBand(saved, '2019');
});

test('ISO percentile tables show all three readings together on phones', async t => {
  const page = await start(t, '#/explorer?sample=1&e.type=table&e.x=camera&e.by=none&e.m=iso_percentile_range',
    { hasTouch: true });
  const checkTable = async (table, width) => {
    await page.setViewportSize({ width, height: 844 });
    await table.getByRole('row').nth(1).waitFor();
    const headings = await table.getByRole('columnheader').evaluateAll(cells =>
      cells.map(cell => cell.getAttribute('aria-label')));
    assert.deepEqual(headings, ['Camera Model', 'Median ISO', 'ISO P10', 'ISO P90']);
    const layout = await table.evaluate(table => {
      const scroller = table.closest('.chart-table');
      const limit = scroller.getBoundingClientRect().left + scroller.clientLeft + scroller.clientWidth;
      const headers = [...table.querySelectorAll('thead th')].slice(1, 4);
      const cells = [...table.querySelectorAll('tbody tr:first-child td')].slice(1, 4);
      const buttons = [...table.querySelectorAll('thead button')].map(button => button.getBoundingClientRect());
      const readings = [...headers, ...cells].map(cell => cell.getBoundingClientRect());
      return {
        right: Math.max(...[...readings, ...buttons].map(rect => rect.right)),
        limit,
        readingsPresent: headers.length === 3 && cells.length === 3 &&
          readings.every(rect => rect.width > 0 && rect.height > 0),
        controlsUsable: buttons.length === 8 && buttons.every(button => button.width >= 28 && button.height >= 36),
      };
    });
    assert.ok(layout.readingsPresent, `Missing percentile headings or values at ${width}px`);
    assert.ok(layout.right <= layout.limit + 1, `Percentiles clipped at ${width}px: ${JSON.stringify(layout)}`);
    assert.ok(layout.controlsUsable, `Sort or filter target too small at ${width}px`);
  };
  const preview = previewChart(page);
  await preview.getByRole('heading', { name: 'Median ISO (P10–P90) by Camera Model — Underlying Data' }).waitFor();
  const previewTable = preview.getByRole('table', { name: 'Underlying data' });
  await checkTable(previewTable, 390);
  await checkTable(previewTable, 320);

  const title = 'Camera ISO percentiles';
  await page.locator('#exp-save-title').fill(title);
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  const saved = chartCard(page, title);
  const savedTable = saved.getByRole('table', { name: title });
  await checkTable(savedTable, 390);
  await checkTable(savedTable, 320);
});

test('ISO percentile range falls back only for local chart and breakdown edits', async t => {
  const route = '#/explorer?sample=1&e.type=line&e.by=none&e.m=iso_percentile_range';
  const page = await start(t, route);
  const title = name => previewChart(page).getByRole('heading', { name, exact: true });
  const choose = async (control, option) => {
    await button(page, control).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  const reset = async () => {
    await page.goto(app.origin + '/' + route);
    await title('Median ISO (P10–P90 band) by Year').waitFor();
  };
  await choose('Chart Type', 'Area');
  await title('Median ISO by Year').waitFor();
  assert.match(hash(page), /e\.m=median_iso/);

  await reset();
  await choose('Chart Type', 'Donut / Pie');
  await title('Photo Count by Year').waitFor();
  assert.doesNotMatch(hash(page), /e\.m=/);

  await reset();
  await choose('Breakdown', 'Camera Model');
  await title('Median ISO by Year (Camera Model)').waitFor();
  assert.match(hash(page), /e\.m=median_iso/);
  await previewChart(page).locator('canvas').first().waitFor();

  const queryCount = await trackExplorerQueries(page);
  await page.evaluate(route => { location.hash = route.replace('e.type=line', 'e.type=area'); }, route);
  await page.getByText('Choose Line or Data Table to show the ISO percentile range.', { exact: true }).first().waitFor();
  assert.match(hash(page), /e\.m=iso_percentile_range/);
  assert.equal(await queryCount(), 0);
});
