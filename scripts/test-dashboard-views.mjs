import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';
import { chartMinimum, chartViewLabels, chartViewPicker, chartViews, chooseChartView, clickChartAction, directChartViews, selectedChartView, waitForChartPng } from './browser/chart-toolbar.mjs';

let browser, server, origin;
before(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-tests/dashboard-views',
    server: { host: '127.0.0.1', port: 5189, hmr: false },
  });
  await server.listen();
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
});

after(async () => {
  await browser?.close();
  await server?.close();
});

async function openSample(t, path, { perf = false, ...options } = {}) {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block', reducedMotion: 'reduce', ...options });
  t.after(() => context.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  if (perf) await page.addInitScript(() => localStorage.setItem('lrstat.perf', '1'));
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${origin}/#/${path}${path.includes('?') ? '&' : '?'}sample=1`);
  return page;
}

const card = (page, title) => page.locator('section.card').filter({
  has: page.getByRole('heading', { name: title, exact: true }),
});
const button = (parent, name) => parent.getByRole('button', { name, exact: true });
const viewButton = selectedChartView;
const hashParams = page => new URLSearchParams(new URL(page.url()).hash.split('?')[1]);

async function waitForChart(page, title) {
  await waitForChartPng(card(page, title));
}

async function waitForPressed(choice) {
  await choice.and(choice.page().locator('[aria-pressed="true"]')).waitFor();
}

async function resizeCharts(page, width, height) {
  await page.setViewportSize({ width, height });
  // Let the card's ResizeObserver and the resulting React layout finish
  // before comparing heights or reading the positions of individual controls.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function checkHeader(owner, { placement = 'auto', scale = false } = {}) {
  await chartViews(owner).waitFor();
  const layout = await owner.locator('.card-header').evaluate(header => {
    const visible = el => !!el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
    const rect = selector => [...header.querySelectorAll(selector)].find(visible)?.getBoundingClientRect();
    return {
      bounds: header.getBoundingClientRect(),
      title: rect('.card-title'),
      views: rect('.chart-view-switch, .chart-view-picker'),
      subtitle: rect('.card-subtitle'),
      actions: rect('.card-actions'),
      edge: rect('.chart-actions-trigger, .card-actions [data-fullscreen-toggle]'),
      caret: rect('.chart-actions-trigger'),
      mode: rect('.explorer-mode'),
      toolbar: rect('.card-toolbar'),
      fits: [header, ...header.querySelectorAll('.card-toolbar, .chart-view-switch, .chart-view-picker')]
        .filter(visible).every(el => el.scrollWidth <= el.clientWidth + 1),
    };
  });
  const { bounds, title, views, subtitle, actions, edge, caret, toolbar, mode, fits } = layout;
  assert.ok(fits);
  assert.ok(Math.abs((caret ?? edge).right - bounds.right) <= 1);
  assert.ok(Math.abs(actions.right - bounds.right) <= 1);
  assert.ok(actions.top < title.bottom && title.right <= actions.left + 1);
  const inline = views.top < subtitle.top;
  if (placement !== 'auto') assert.equal(inline, placement === 'inline', JSON.stringify(layout));
  if (inline) {
    assert.ok(title.right <= views.left + 1 && views.right <= actions.left + 1);
    assert.ok(views.bottom <= subtitle.top + 1);
  } else {
    assert.ok(views.top >= subtitle.bottom - 1);
    assert.ok(Math.abs(toolbar.right - bounds.right) <= 1);
  }
  if (scale) assert.ok(
    mode.right <= views.left + 1 && mode.bottom > views.top && mode.top < views.bottom,
    'The scale switch and views share one row',
  );
}

async function waitForExplorerView(page, labels, selected) {
  const tablist = page.getByRole('tablist', { name: 'Edit view' });
  await tablist.getByRole('tab', { name: selected, exact: true, selected: true }).waitFor();
  assert.deepEqual(await tablist.getByRole('tab').allTextContents(), labels);
}

async function clickFirstStackedBar(page, owner) {
  const plot = owner.locator('.chart-host');
  await plot.scrollIntoViewIfNeeded();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const host = await plot.elementHandle();
  try {
    const point = await page.waitForFunction(({ host, core: { echarts } }) => {
      const chart = echarts.getInstanceByDom(host);
      const option = chart?.getOption();
      const labels = option?.yAxis?.[0]?.data;
      if (!labels?.length || !chart.getZr().animation.isFinished()) return false;
      // Horizontal charts reverse their category arrays to place the leader first.
      const index = labels.length - 1;
      const value = option.series.map(series => series.data[index]).find(amount => Number(amount) > 0);
      if (!value) return false;
      const [x, y] = chart.convertToPixel({ gridIndex: 0 }, [value / 2, index]);
      const rect = host.getBoundingClientRect();
      return { x: rect.left + x, y: rect.top + y, category: labels[index] };
    }, { core, host });
    const { x, y, category } = await point.jsonValue();
    await point.dispose();
    await page.mouse.click(x, y);
    return category;
  } finally {
    await core.dispose();
    await host.dispose();
  }
}

async function recordQueries(page) {
  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const explorer = duckdbEngine.queryExplorer.bind(duckdbEngine);
    const heatmap = duckdbEngine.queryExplorerHeatmap.bind(duckdbEngine);
    const table = duckdbEngine.queryExplorerPage.bind(duckdbEngine);
    const calendar = duckdbEngine.queryActivityCalendar.bind(duckdbEngine);
    const toolUse = duckdbEngine.queryDevelopToolUse.bind(duckdbEngine);
    window.viewQueries = [];
    duckdbEngine.queryExplorer = (config, ...args) => {
      window.viewQueries.push([`explorer:${config.xDim}`, config.breakdownDim, config.metric]);
      return explorer(config, ...args);
    };
    duckdbEngine.queryExplorerHeatmap = (config, ...args) => {
      window.viewQueries.push([`heatmap:${config.xDim}`, config.yDim, config.metric]);
      return heatmap(config, ...args);
    };
    duckdbEngine.queryExplorerPage = (config, ...args) => {
      window.viewQueries.push([`table:${config.xDim}`, config.breakdownDim, config.metric]);
      return table(config, ...args);
    };
    duckdbEngine.queryActivityCalendar = (activity, ...args) => {
      window.viewQueries.push([`calendar:${activity}`]);
      return calendar(activity, ...args);
    };
    duckdbEngine.queryDevelopToolUse = (filters, dimension, hideUnknown) => {
      window.viewQueries.push([`tool-use:${dimension}`]);
      return toolUse(filters, dimension, hideUnknown);
    };
  });
  return () => page.evaluate(() => window.viewQueries.splice(0));
}

test('Overview loads just the selected heatmap and breakdown, then restores each with Back and reload', async t => {
  const page = await openSample(t, 'overview');
  const activity = 'Shooting Activity: Year × Month';
  const models = 'Shots per Year by Camera Model';
  const brands = 'Shots per Year by Camera Brand';
  await waitForChart(page, activity);
  await waitForChart(page, models);
  await card(page, models).getByText(/^Top 20 camera models by volume/).waitFor();
  await checkHeader(card(page, models), { scale: true });
  const queries = await recordQueries(page);

  const days = viewButton(card(page, activity), 'Days');
  await chooseChartView(card(page, activity), 'Days');
  await days.waitFor();
  await waitForChart(page, activity);
  assert.deepEqual(await queries(), [['heatmap:year', 'month', 'distinct_days']]);

  await chooseChartView(card(page, models), 'Brands');
  await waitForChart(page, brands);
  assert.deepEqual(await queries(), [['explorer:year', 'camera_brand', 'count']]);
  const chartScale = card(page, brands).getByRole('group', { name: 'Chart scale', exact: true });
  await button(chartScale, '100%').click();
  await waitForChart(page, brands);
  assert.deepEqual(await queries(), []);

  await clickChartAction(card(page, brands), `Open ${brands} in Chart Explorer`);
  await waitForExplorerView(page, ['Models', 'Brands', 'Sensor'], 'Brands');
  // The default chart type is left out of a compact Explorer URL.
  await waitForPressed(button(page.getByRole('group', { name: 'Stack scale' }), '100%'));
  assert.equal(hashParams(page).get('e.by'), 'camera_brand');
  await page.getByRole('tab', { name: 'Models', exact: true }).click();
  assert.equal(hashParams(page).get('e.top'), '20');
  await page.goBack();
  await waitForExplorerView(page, ['Models', 'Brands', 'Sensor'], 'Brands');
  await page.goBack();
  await viewButton(card(page, brands), 'Brands').waitFor();
  await days.waitFor();
  await page.reload();
  await viewButton(card(page, brands), 'Brands').waitFor();
  await days.waitFor();

  await clickChartAction(card(page, activity), `Open ${activity} in Chart Explorer`);
  await waitForExplorerView(page, ['Photos', 'Days', 'Calendar'], 'Days');
  assert.equal(hashParams(page).get('e.m'), 'distinct_days');
});

test('Overview Calendar fits the active captures and keeps the panel, export and Explorer handoff', async t => {
  const page = await openSample(t, 'overview', { timezoneId: 'America/Los_Angeles' });
  await page.clock.setFixedTime(new Date('2030-03-01T00:30:00Z'));
  const heatmapTitle = 'Shooting Activity: Year × Month';
  const title = 'Activity Calendar';
  const heatmap = card(page, heatmapTitle);
  const activity = card(page, title);
  await waitForChart(page, heatmapTitle);
  const heatmapHeight = (await heatmap.locator('.chart-host').boundingBox()).height;
  const queries = await recordQueries(page);
  const calendar = viewButton(activity, 'Calendar');
  await chooseChartView(heatmap, 'Calendar', { keyboard: true });
  await calendar.and(page.locator(':focus')).waitFor();
  assert.equal(hashParams(page).get('v.activity'), 'calendar');
  const period = activity.locator('.activity-calendar-path [aria-current="true"]');
  await period.and(page.getByRole('heading', { name: 'Decades' })).waitFor();
  const decades = activity.locator('.activity-calendar-decades button');
  await decades.first().waitFor();
  assert.deepEqual(new Set((await queries()).flat()), new Set(['calendar:captures']));
  assert.equal(await decades.count(), 2);

  await decades.last().click();
  await period.and(page.getByRole('heading', { name: '2020s' })).waitFor();
  await button(activity, 'Previous calendar period').click();
  await period.and(page.getByRole('heading', { name: '2010s' })).waitFor();
  await button(activity, 'Next calendar period').click();
  await period.and(page.getByRole('heading', { name: '2020s' })).waitFor();
  await page.goBack();
  await viewButton(heatmap, 'Photos').waitFor();
  await page.goForward();
  await calendar.waitFor();
  await page.reload();
  await period.and(page.getByRole('heading', { name: 'Decades' })).waitFor();
  await activity.locator('.activity-calendar-plot').waitFor();

  const cadence = card(page, 'Shooting Cadence by Hour of Day');
  for (const width of [1540, 1280, 615, 320]) {
    await resizeCharts(page, width, 844);
    await page.waitForFunction(() => {
      const panel = document.querySelector('.activity-calendar-card');
      const header = panel?.querySelector('.card-header');
      const plot = panel?.querySelector('.activity-calendar-plot');
      return header && plot && document.documentElement.scrollWidth <= window.innerWidth &&
        [panel, header, plot].every(el => el.scrollWidth <= el.clientWidth + 1);
    });
    assert.equal((await activity.locator('.activity-calendar-body').boundingBox()).height, heatmapHeight);
    if (width >= 1280) {
      const calendarBox = await activity.boundingBox();
      const cadenceBox = await cadence.boundingBox();
      assert.ok(calendarBox.x < cadenceBox.x);
      assert.equal(calendarBox.y, cadenceBox.y);
      assert.equal(calendarBox.height, cadenceBox.height, `Side-by-side card heights at ${width}px`);
    }
    const group = activity.getByRole('group', { name: 'Activity', exact: true });
    assert.deepEqual(await group.getByRole('button').allTextContents(), ['Captures', 'Edits', 'Exports']);
    const measureBounds = await group.boundingBox();
    const viewsBounds = await chartViews(activity).boundingBox();
    assert.ok(
      measureBounds.y + measureBounds.height <= viewsBounds.y
      || (measureBounds.x + measureBounds.width <= viewsBounds.x && viewsBounds.y < measureBounds.y + measureBounds.height),
      `Activity measures come before the panel views at ${width}px`,
    );
  }

  await button(activity, 'Latest').click();
  await activity.locator('.activity-calendar-days button strong').first().waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(activity, 'Download calendar totals as CSV'),
  ]);
  const selectedMonth = download.suggestedFilename().match(/^lrstat-calendar-captures-(\d{4}-\d{2})\.csv$/)?.[1];
  assert.ok(selectedMonth);
  assert.match(await readFile(await download.path(), 'utf8'), /,Captures,\d+,day,camera-local/);
  const [png] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(activity, `Save ${title} screenshot as PNG`),
  ]);
  assert.equal(png.suggestedFilename(), `lrstat-calendar-captures-${selectedMonth}.png`);
  assert.equal((await readFile(await png.path())).subarray(1, 4).toString(), 'PNG');

  await clickChartAction(activity, `Open ${title} in Chart Explorer`);
  await waitForExplorerView(page, ['Photos', 'Days', 'Calendar'], 'Calendar');
  assert.equal(hashParams(page).get('e.type'), 'calendar');
  assert.equal(hashParams(page).get('e.period'), selectedMonth);
  const preview = card(page, 'Activity Calendar');
  await preview.locator('.activity-calendar-days button strong').first().waitFor();
  await page.getByRole('region', { name: 'Save to Dashboard' }).getByLabel('Card title').fill(title);
  await saveFirstChart(page, 'Activity Calendar');
  await openDashboard(page, 'My charts');
  const saved = card(page, title);
  await viewButton(saved, 'Calendar').waitFor();
  await saved.locator('.activity-calendar-days button strong').first().waitFor();
  const savedBody = saved.locator('.activity-calendar-body');
  const panelHeight = (await saved.boundingBox()).height;
  await saved.getByRole('button', { name: /, No recorded activity$/ }).first().click();
  await saved.getByText('No recorded activity in this selection on this day.').waitFor();
  assert.equal((await saved.boundingBox()).height, panelHeight);
  const dayHeight = (await savedBody.boundingBox()).height;
  await chooseChartView(saved, 'Photos');
  await viewButton(saved, 'Photos').waitFor();
  await waitForChart(page, title);
  assert.equal((await saved.locator('.chart-host').boundingBox()).height, dayHeight);
});

test('Overview Calendar fills the panel and keeps day sizes and the lower-right key across month lengths', async t => {
  const page = await openSample(t, 'overview?v.activity=calendar');
  const calendar = card(page, 'Activity Calendar');
  const path = calendar.getByRole('navigation', { name: 'Calendar periods' });
  const body = calendar.locator('.activity-calendar-body');
  const plot = body.locator('.activity-calendar-plot');
  const days = plot.locator('.activity-calendar-days button');
  const key = calendar.getByRole('group', { name: /^Colour scale from zero to / });
  const ramp = key.locator('.activity-calendar-ramp');
  const choose = name => plot.getByRole('button', { name: new RegExp(`^${name},`) }).click();

  await plot.waitFor();
  const decades = button(path, 'Decades');
  if (await decades.count()) await decades.click();
  await choose('2020s');

  const widths = [1540, 1280, 320];
  const panelHeights = new Map();
  for (const width of widths) {
    await resizeCharts(page, width, 844);
    panelHeights.set(width, (await calendar.boundingBox()).height);
  }
  const sizes = new Map();
  const checkMonth = async ({ weeks, dayCount, hasKey = true } = {}) => {
    await days.first().waitFor();
    await page.mouse.move(0, 0);
    if (dayCount) assert.equal(await days.count(), dayCount);
    for (const width of widths) {
      await resizeCharts(page, width, 844);
      const layout = await body.evaluate(body => {
        const panel = body.closest('section.card').getBoundingClientRect();
        const bounds = body.getBoundingClientRect();
        const grid = body.querySelector('.activity-calendar-days').getBoundingClientRect();
        const cells = [...body.querySelectorAll('.activity-calendar-days button')].map(day => day.getBoundingClientRect());
        const [first] = cells;
        const last = cells.at(-1);
        const key = body.querySelector('.activity-calendar-key');
        const ramp = key?.querySelector('.activity-calendar-ramp').getBoundingClientRect();
        const keyParts = key && Array.from(key.children, part => part.getBoundingClientRect());
        const inside = rect => rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
          && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
        const sharesRow = (a, b) => a.top < b.bottom && b.top < a.bottom;
        return {
          panelHeight: panel.height,
          gridBottomGap: panel.bottom - grid.bottom,
          lastDayBottomGap: panel.bottom - last.bottom,
          keyBottomGap: ramp && panel.bottom - ramp.bottom,
          rows: new Set(cells.map(cell => cell.top)).size,
          size: [first.width, first.height],
          daysFit: cells.every(cell => inside(cell) && Math.abs(cell.width - first.width) < 1
            && Math.abs(cell.height - first.height) < 1),
          viewportFits: document.documentElement.scrollWidth <= innerWidth,
          keyFits: keyParts?.every(part => part.width > 0 && inside(part)),
          keyAtLowerRight: ramp && keyParts.at(-1).right >= grid.right - first.width / 2
            && ramp.bottom > grid.bottom - first.height && ramp.bottom <= grid.bottom + 1,
          keySharesLastRow: ramp && sharesRow(ramp, last),
          keyOverlapsDay: keyParts?.some(part => cells.some(cell =>
            part.left < cell.right && cell.left < part.right && sharesRow(part, cell))),
        };
      });
      const context = `${weeks ? `${weeks} weeks` : 'Empty month'} at ${width}px`;
      assert.equal(layout.panelHeight, panelHeights.get(width), context);
      const bottomGap = width === 320 ? 17 : 12;
      assert.ok(layout.gridBottomGap >= 0 && layout.gridBottomGap <= bottomGap,
        `The grid leaves ${layout.gridBottomGap}px below it at ${context}`);
      if (weeks === 6) assert.ok(layout.lastDayBottomGap <= bottomGap + 2,
        `The sixth week leaves ${layout.lastDayBottomGap}px below it at ${context}`);
      if (weeks) assert.equal(layout.rows, weeks, context);
      assert.ok(layout.daysFit && layout.viewportFits, `All days fit at ${context}`);
      if (!sizes.has(width)) sizes.set(width, layout.size);
      assert.ok(layout.size.every((size, i) => Math.abs(size - sizes.get(width)[i]) < 1),
        `Day size is consistent at ${context}`);
      if (hasKey) {
        assert.ok(layout.keyFits && layout.keyAtLowerRight, `The whole key fits at the lower right at ${context}`);
        assert.ok(layout.keyBottomGap <= 32, `The key leaves ${layout.keyBottomGap}px below it at ${context}`);
        assert.equal(layout.keyOverlapsDay, false, context);
        if (weeks === 6) assert.ok(layout.keySharesLastRow, `The key shares the last row at ${width}px`);
      }
    }
  };

  await choose('2021');
  await choose('February 2021');
  await checkMonth({ weeks: 4, dayCount: 28 });
  await button(path, '2020s').click();
  await choose('2024');
  await choose('January 2024');
  await checkMonth({ weeks: 5, dayCount: 31 });
  await button(path, '2024').click();
  await choose('December 2024');
  await checkMonth({ weeks: 6, dayCount: 31 });

  const lastDate = 'Tuesday, December 31, 2024';
  const lastDay = days.last();
  assert.ok((await lastDay.getAttribute('aria-label')).startsWith(`${lastDate},`));
  await lastDay.hover();
  const tooltip = page.getByRole('tooltip');
  await tooltip.getByText(lastDate, { exact: true }).waitFor();
  const peak = (await key.innerText()).trim().split(/\s+/).at(-1);
  const rampSize = await ramp.boundingBox();
  await ramp.hover({ position: { x: rampSize.width - 1, y: rampSize.height / 2 } });
  await tooltip.waitFor({ state: 'hidden' });
  const highlighted = calendar.locator('.activity-calendar-days [data-highlighted="true"] strong');
  await highlighted.first().waitFor();
  assert.ok((await highlighted.allTextContents()).includes(peak), 'Hovering the high end highlights a peak day');

  await button(calendar, 'Latest').click();
  await button(calendar, 'Next calendar period').click();
  await calendar.locator('.activity-calendar-summary').getByText('0 photos', { exact: true }).waitFor();
  await key.waitFor({ state: 'hidden' });
  await checkMonth({ hasKey: false });
});

test('dashboard controls move below the subtitle before a title is squeezed', async t => {
  const page = await openSample(t, 'overview');
  const title = 'Shots per Year by Camera Model';
  await waitForChart(page, title);
  const years = card(page, title);
  // At 768px the title and toolbar can fit on either one or two rows depending on the system font.
  for (const [width, placement] of [[840, 'inline'], [768, 'auto'], [615, 'auto'], [390, 'below'], [320, 'below']]) {
    await resizeCharts(page, width, 840);
    await checkHeader(years, { placement, scale: true });
    await checkHeader(card(page, 'Shooting Activity: Year × Month'), { placement });
  }
});

test('heatmap axes keep their own rank and cap in the chart, saved card and CSV', async t => {
  const page = await openSample(t, 'explorer?e.type=heatmap&e.x=year&e.y=month&e.m=pct');
  const preview = page.locator('.explorer-preview').first();
  await waitForChartPng(preview);
  await button(page.getByRole('group', { name: 'X axis limit' }), 'Top N').click();
  const x = page.getByRole('slider', { name: 'Top categories on X axis' });
  await x.press('Home');
  await x.press('ArrowRight');
  await page.locator('#exp-heatmap-sort-x').click();
  await page.getByRole('option', { name: 'Newest first' }).click();
  await button(page.getByRole('group', { name: 'Y axis limit' }), 'Top N').click();
  const y = page.getByRole('slider', { name: 'Top categories on Y axis' });
  await y.press('Home');
  await y.press('ArrowRight');
  await y.press('ArrowRight');
  await page.locator('#exp-heatmap-sort-y').click();
  await page.getByRole('option', { name: 'Most frequent first' }).click();
  assert.equal(hashParams(page).get('e.hx'), '2');
  assert.equal(hashParams(page).get('e.hy'), '3');
  assert.equal(hashParams(page).get('e.hxs'), 'dim_desc');
  assert.equal(hashParams(page).get('e.hys'), 'metric_desc');
  await page.reload();
  await waitForChartPng(preview);
  assert.equal(await x.inputValue(), '2');
  assert.equal(await y.inputValue(), '3');
  const downloadCsv = async () => {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      clickChartAction(preview, 'Download underlying data as CSV'),
    ]);
    return readFile(await file.path(), 'utf8');
  };
  const expected = await downloadCsv();
  const lines = expected.trim().split('\n').slice(1);
  assert.ok(lines.length > 0 && lines.length <= 6);
  assert.ok(lines.every(line => line.endsWith(',all_cells')));
  await page.locator('#exp-save-title').fill('Recent captures by month');
  await saveFirstChart(page, 'Recent captures by month');
  await openDashboard(page, 'My charts');
  await page.reload();
  const saved = card(page, 'Recent captures by month');
  await waitForChart(page, 'Recent captures by month');
  await clickChartAction(saved, 'Open Recent captures by month in Chart Explorer');
  await waitForChartPng(preview);
  assert.equal(await downloadCsv(), expected);
});

test('Gear uses actual focal range for lens usage and an equivalent-focal pick rate line', async t => {
  const page = await openSample(t, 'gear');
  const lenses = card(page, 'Top Lenses');
  await waitForChart(page, 'Top Lenses');
  await checkHeader(lenses, { scale: true });
  assert.equal(await button(lenses, 'Review lens reports').count(), 0);
  await waitForChart(page, 'Photos by Focal Length (35mm)');
  const queries = await recordQueries(page);
  await chooseChartView(lenses, 'Focal range');
  await waitForChart(page, 'Top Lenses');
  assert.deepEqual(await queries(), [['explorer:lens', 'focal_length_bucket', 'count']]);
  assert.equal(await lenses.getByText(/Top 15 lenses by actual focal range/).count(), 1);

  await chooseChartView(card(page, 'Photos by Focal Length (35mm)'), 'Pick %');
  await waitForChart(page, 'Pick Rate by Focal Length (35mm)');
  assert.deepEqual(await queries(), [['explorer:focal_length_35mm_bucket', 'none', 'pick_rate']]);
  await clickChartAction(lenses, 'Open Top Lenses in Chart Explorer');
  await waitForExplorerView(page, ['Camera', 'Focal range', 'Year'], 'Focal range');
  assert.equal(hashParams(page).get('e.by'), 'focal_length_bucket');
  assert.equal(hashParams(page).get('e.bunk'), '1');

  await page.goBack();
  await clickChartAction(card(page, 'Pick Rate by Focal Length (35mm)'),
    'Open Pick Rate by Focal Length (35mm) in Chart Explorer');
  await waitForExplorerView(page, ['Total', 'Lens type', 'Pick %'], 'Pick %');
  assert.equal(hashParams(page).get('e.type'), 'line');
  assert.equal(hashParams(page).get('e.x'), 'focal_length_35mm_bucket');
  assert.equal(hashParams(page).get('e.m'), 'pick_rate');
});

test('the bundled sample shows capture settings and usable Develop controls on phones', async t => {
  const page = await openSample(t, 'gear');
  const title = 'Exposure Compensation at Capture';
  const compensation = card(page, title);
  const scale = compensation.getByRole('group', { name: 'Exposure compensation scale' });
  await waitForPressed(button(scale, '100%'));
  const queries = await recordQueries(page);
  for (const [mode, group] of [
    ['Year', 'capture year'], ['Program', 'exposure program'], ['Metering', 'metering mode'],
  ]) {
    await chooseChartView(compensation, mode);
    await compensation.locator('.card-subtitle').filter({
      hasText: new RegExp(`within each ${group} · [1-9][0-9,]* of [1-9][0-9,]* entries with both readings`),
    }).waitFor();
    await waitForChart(page, title);
    await queries();
    await button(scale, 'Count').click();
    await compensation.locator('.card-subtitle').filter({ hasText: `Count by ${group}` }).waitFor();
    await waitForChart(page, title);
    assert.equal(hashParams(page).get('v.comp.scale'), 'count');
    assert.deepEqual(await queries(), []);
    await button(scale, '100%').click();
    await waitForPressed(button(scale, '100%'));
  }

  await button(scale, 'Count').click();
  await page.reload();
  await waitForPressed(button(scale, 'Count'));
  await viewButton(compensation, 'Metering').waitFor();
  await clickChartAction(compensation, `Open ${title} in Chart Explorer`);
  await waitForExplorerView(page, ['Year', 'Program', 'Metering'], 'Metering');
  assert.equal(hashParams(page).get('e.type'), 'stacked_hbar');
  assert.equal(hashParams(page).get('e.by'), 'exposure_compensation');

  await page.getByRole('link', { name: 'Develop & AI' }).click();
  const tools = card(page, 'Recorded Develop Tool Use by Capture Year');
  const time = card(page, 'Estimated Edit Time');
  await page.setViewportSize({ width: 320, height: 830 });
  await tools.getByRole('checkbox', { name: 'Include likely batches' }).check();
  await chartViews(tools).waitFor();
  await chartViews(time).waitFor();
  const directToolsFit = await tools.locator('.card-header').evaluate(header => {
    const width = selector => header.querySelector(selector).getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(header).getPropertyValue('--chart-toolbar-gap'));
    return width('.chart-header-options') + gap + width('.chart-view-tabs-size') <= header.clientWidth + 1;
  });
  assert.equal(await directChartViews(tools).isVisible(), directToolsFit);
  assert.equal(await chartViewPicker(tools).isVisible(), !directToolsFit);
  assert.deepEqual(await chartViewLabels(tools), ['Chart', 'Table']);
  assert.deepEqual(await chartViewLabels(time), ['Edit year', 'Capture year', 'Table']);
  await selectedChartView(time, 'Edit year').waitFor();
  await time.getByText('Total by edit year (UTC).', { exact: true }).waitFor();
  await time.getByText(/Date filters apply to capture dates/).waitFor();
  await time.locator('.chart-host canvas').first().waitFor();
  await chooseChartView(time, 'Capture year', { keyboard: true });
  await selectedChartView(time, 'Capture year').waitFor();
  await time.getByText('Total by capture year.').waitFor();
  for (const owner of [tools, time]) {
    await owner.locator('.chart-host canvas').first().waitFor();
    await checkHeader(owner, { placement: 'below' });
    assert.ok(await owner.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
});

test('Develop opens the annual edit time charts in Explorer with their capture-date filters', async t => {
  const date = '2023-01-01..2024-12-31';
  const page = await openSample(t, `develop?d=${date}`);
  const time = card(page, 'Estimated Edit Time');
  for (const [view, dimension, label] of [
    ['Edit year', 'edit_year', 'Edit Year (UTC)'], ['Capture year', 'year', 'Capture Year'],
  ]) {
    await chooseChartView(time, view);
    await clickChartAction(time, `Open edit time by ${view.toLowerCase()} in Chart Explorer`);
    await page.waitForURL(url => url.hash.startsWith('#/explorer'));
    assert.equal(hashParams(page).get('e.type'), 'bar');
    assert.equal(hashParams(page).get('e.x') ?? 'year', dimension);
    assert.equal(hashParams(page).get('e.m'), 'total_edit_seconds');
    assert.equal(hashParams(page).get('e.by'), 'none');
    assert.equal(hashParams(page).get('d'), date);
    const title = `Total Edit Time by ${label}`;
    await waitForChart(page, title);
    await page.reload();
    await waitForChart(page, title);
    if (view === 'Edit year') await page.goBack();
  }
});

test('Develop keeps both tables half width and opens the annual edit time table in Explorer', async t => {
  const date = '2014-01-01..';
  const page = await openSample(t, `develop?d=${date}`, { viewport: { width: 1440, height: 900 } });
  const time = card(page, 'Estimated Edit Time');
  const tools = card(page, 'Recorded Develop Tool Use by Capture Year');
  const action = 'Open edit time by capture year in Chart Explorer';
  const position = owner => owner.evaluate(el => ({ width: el.offsetWidth, top: el.offsetTop, left: el.offsetLeft }));
  await chooseChartView(time, 'Capture year');
  await button(time, action).waitFor();
  const start = await Promise.all([position(tools), position(time)]);
  assert.equal(start[0].top, start[1].top);
  assert.ok(start[0].left < start[1].left);
  assert.equal(start[0].width, start[1].width);
  await chooseChartView(time, 'Table', { keyboard: true });
  await selectedChartView(time, 'Table').waitFor();
  const yearly = time.getByRole('table', { name: 'Edit time by capture year', exact: true });
  await yearly.waitFor();
  assert.equal(await yearly.locator('caption').count(), 0);
  await time.locator('.card-subtitle strong').filter({ hasText: /median per measured photo/ }).waitFor();
  await time.getByText(/Gaps up to 120 s can include idle time/).waitFor();
  assert.deepEqual(await Promise.all([position(tools), position(time)]), start);
  await chooseChartView(tools, 'Table', { keyboard: true });
  const toolTable = tools.getByRole('table', { name: 'Recorded Develop Tool Use by Capture Year' });
  await toolTable.waitFor();
  assert.deepEqual(await Promise.all([position(tools), position(time)]), start);
  for (const owner of [tools, time]) await checkHeader(owner);
  assert.deepEqual(await yearly.getByRole('columnheader').evaluateAll(columns =>
    columns.map(column => column.getAttribute('aria-label'))),
  ['Capture year', 'Median per measured photo', 'Total edit time', 'Photos with an estimate']);

  const readRows = table => table.locator('tbody tr').evaluateAll(rows =>
    rows.map(row => [...row.cells].map(cell => cell.textContent.trim())));
  const expected = (await readRows(yearly)).map(([year, median, total, coverage]) =>
    [year, median, total, coverage.replace(' / ', ' of ')]);
  assert.ok(expected.length > 0);
  const headerBackground = async table => {
    const columns = await table.getByRole('columnheader').evaluateAll(headers => headers.map(header => {
      const style = getComputedStyle(header);
      return { background: style.backgroundColor, border: style.borderInlineEndWidth };
    }));
    assert.ok(columns.every(column => column.background === columns[0].background));
    assert.deepEqual(columns.map(column => column.border), columns.map((_, index) => index < columns.length - 1 ? '1px' : '0px'));
    return columns[0].background;
  };
  for (const table of [yearly, toolTable]) {
    await page.emulateMedia({ colorScheme: 'light' });
    const light = await headerBackground(table);
    await page.emulateMedia({ colorScheme: 'dark' });
    assert.notEqual(await headerBackground(table), light);
  }
  await resizeCharts(page, 320, 830);
  await checkHeader(time, { placement: 'below' });
  await yearly.getByText('Total edit time', { exact: true }).waitFor();
  assert.ok(await time.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  assert.ok(await yearly.evaluate(table => {
    const wrap = table.closest('.chart-table');
    const header = table.tHead.rows[0].cells[0];
    const rowHeader = table.tBodies[0].rows[0].cells[0];
    const initialLeft = header.getBoundingClientRect().left;
    wrap.scrollLeft = wrap.scrollWidth;
    const sticky = wrap.scrollLeft > 0 && header.getBoundingClientRect().left === initialLeft &&
      rowHeader.getBoundingClientRect().left === initialLeft;
    wrap.scrollLeft = 0;
    return sticky;
  }), 'the capture year column stays in view when the table scrolls');
  const fullscreenButton = button(time, 'View Estimated Edit Time full screen');
  await fullscreenButton.press('Enter');
  const fullscreen = page.getByRole('dialog', { name: 'Estimated Edit Time' });
  const fullTable = fullscreen.getByRole('table', { name: 'Edit time by capture year' });
  await fullTable.waitFor();
  const sortByTotal = button(fullTable, 'Sort by Total edit time');
  await sortByTotal.press('Enter');
  await sortByTotal.and(page.locator(':focus')).waitFor();
  assert.equal(await fullTable.getByRole('columnheader', { name: 'Total edit time' }).getAttribute('aria-sort'), 'ascending');
  await page.keyboard.press('Escape');
  await fullscreen.waitFor({ state: 'hidden' });
  await fullscreenButton.and(page.locator(':focus')).waitFor();

  await clickChartAction(time, action);
  await page.waitForURL(url => url.hash.startsWith('#/explorer'));
  assert.equal(hashParams(page).get('e.type'), 'table');
  assert.equal(hashParams(page).get('e.m'), 'median_edit_seconds_120');
  assert.equal(hashParams(page).get('e.cols'), 'median_edit_seconds_120,total_edit_seconds,edit_estimate_count');
  assert.equal(hashParams(page).get('e.x') ?? 'year', 'year');
  assert.equal(hashParams(page).get('d'), date);
  assert.equal(hashParams(page).get('media'), null);
  const underlying = page.getByRole('table', { name: 'Underlying data', exact: true });
  await underlying.locator('tbody tr').first().waitFor();
  assert.deepEqual(await readRows(underlying), expected);
  await page.reload();
  await underlying.locator('tbody tr').first().waitFor();
  assert.deepEqual(await readRows(underlying), expected);
});

test('Overview keeps the edit time cutoff comparison in Data completeness across navigation and fullscreen', async t => {
  const page = await openSample(t, 'overview?d=2014-01-01..', { perf: true, viewport: { width: 320, height: 830 } });
  const panel = card(page, 'Data completeness');
  const table = panel.getByRole('table', { name: 'Estimated Edit Time', exact: true });
  const queryNames = () => page.evaluate(() => window.__lrstatPerf.getReport().queries.map(query => query.name));
  await panel.getByText('Capture day and time', { exact: true }).waitFor();
  await page.waitForFunction(() => window.__lrstatPerf.getReport().bootDone);
  await viewButton(panel, 'Completeness').waitFor();
  assert.deepEqual(await chartViewLabels(panel), ['Completeness', 'Edit Time']);
  assert.equal(await table.count(), 0);
  assert.ok(!(await queryNames()).includes('editTimeCutoffs'));

  await chooseChartView(panel, 'Edit Time', { keyboard: true });
  await viewButton(panel, 'Edit Time').and(page.locator(':focus')).waitFor();
  await table.waitFor();
  const note = panel.getByText('Each photo’s estimate sums gaps between eligible Develop actions up to the maximum shown. ' +
    'LRStat uses 120 s by default. Gaps can include idle time.', { exact: true });
  await note.waitFor();
  assert.equal(await table.getAttribute('aria-describedby'), await note.getAttribute('id'));
  assert.ok(await note.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { left, right } = el.closest('.card').getBoundingClientRect();
    return !el.closest('.table-wrap') && [...range.getClientRects()].every(rect => rect.left >= left && rect.right <= right);
  }), 'the full cutoff explanation is visible outside the scrolling table');
  assert.equal(hashParams(page).get('v.completeness'), 'edit-time');
  assert.equal(hashParams(page).get('d'), '2014-01-01..');
  const relevantQueries = (await queryNames()).filter(name => name === 'editTimeCutoffs' || name.startsWith('developHistory:'));
  assert.deepEqual(relevantQueries, ['editTimeCutoffs']);
  assert.deepEqual(await table.getByRole('rowheader').allTextContents(), ['60 s', '120 s', '300 s']);
  assert.equal(await panel.getByText('Capture day and time', { exact: true }).count(), 0);
  assert.equal(await button(panel, 'Chart actions').count(), 0);
  await checkHeader(panel, { placement: 'below' });
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));

  await button(panel, 'View Data completeness full screen').press('Enter');
  const fullscreen = page.getByRole('dialog', { name: 'Data completeness' });
  await fullscreen.getByRole('table', { name: 'Estimated Edit Time' }).waitFor();
  await button(fullscreen, 'Catalog Info').press('Enter');
  const info = page.getByRole('dialog', { name: 'Catalog & Snapshot Info' });
  await info.waitFor();
  await page.keyboard.press('Escape');
  await info.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await fullscreen.waitFor({ state: 'hidden' });
  await button(panel, 'View Data completeness full screen').and(page.locator(':focus')).waitFor();

  await page.goBack();
  await viewButton(panel, 'Completeness').waitFor();
  await page.goForward();
  await table.waitFor();
  await page.reload();
  await table.waitFor();
  const photoRows = await table.locator('tbody tr').allTextContents();
  const photoSubtitle = panel.locator('.card-header .card-subtitle').filter({ hasText: /selected photos/ });
  await photoSubtitle.waitFor();
  const photoScope = await photoSubtitle.textContent();
  const route = media => `${origin}/#/overview?d=2014-01-01..&v.completeness=edit-time&media=${media}&sample=1`;
  await page.goto(route('p,v'));
  await page.getByText('Total Items', { exact: true }).waitFor();
  await photoSubtitle.filter({ hasText: photoScope }).waitFor();
  await table.waitFor();
  assert.deepEqual(await table.locator('tbody tr').allTextContents(), photoRows);
  await page.goto(route('v'));
  await panel.getByText('Edit time estimates cover still photos.', { exact: true }).waitFor();
  assert.equal(await table.count(), 0);
});

test('Develop supports Edit Year in mixed media and guides Capture Year to Photos only', async t => {
  const page = await openSample(t, 'develop?media=p,v');
  const time = card(page, 'Estimated Edit Time');
  await selectedChartView(time, 'Edit year').waitFor();
  await clickChartAction(time, 'Open edit time by edit year in Chart Explorer');
  await page.waitForURL(url => url.hash.startsWith('#/explorer'));
  await waitForChart(page, 'Total Edit Time by Edit Year (UTC)');
  assert.equal(hashParams(page).get('media'), 'p,v');
  await page.goBack();
  const action = button(time, 'Open edit time by capture year in Chart Explorer');
  const hint = 'Choose Photos only in Media to explore edit time by capture year.';
  for (const view of ['Capture year', 'Table']) {
    await chooseChartView(time, view);
    assert.ok(await action.isDisabled());
    assert.equal(await action.getAttribute('title'), hint);
    await time.locator('.card-subtitle').filter({ hasText: hint }).waitFor();
  }
  assert.equal(hashParams(page).get('media'), 'p,v');
});

test('Develop tool use table opens with the same photo counts and saves its Explorer grouping and batch choice', async t => {
  const date = '2014-01-01..';
  const toolTitle = 'Recorded Develop Tool Use by Capture Year';
  const page = await openSample(t, `develop?d=${date}&media=p,v`);
  const builtIn = card(page, toolTitle);
  const tableOf = (owner, name) => owner.getByRole('table', { name, exact: true });
  const batches = owner => owner.getByRole('checkbox', { name: 'Include likely batches', exact: true });
  const readTable = async table => {
    await table.getByRole('rowheader').first().waitFor();
    return table.evaluate(element => ({
      columns: [...element.tHead.rows[0].cells].map(cell => cell.getAttribute('aria-label')),
      rows: [...element.tBodies[0].rows].map(row => [...row.cells].map(cell => cell.textContent.trim())),
    }));
  };
  const action = `Open ${toolTitle} in Chart Explorer`;
  await viewButton(builtIn, 'Chart').waitFor();
  assert.equal(await button(builtIn, action).count(), 0);
  await chooseChartView(builtIn, 'Table');
  await batches(builtIn).check();
  const yearly = await readTable(tableOf(builtIn, toolTitle));
  assert.equal(yearly.columns[0], 'Capture year');
  assert.equal(yearly.columns[1], 'Photos with summaries');
  assert.ok(yearly.columns.length > 2);

  await clickChartAction(builtIn, action);
  await page.waitForURL(url => url.hash.startsWith('#/explorer'));
  assert.equal(hashParams(page).get('e.type'), 'develop-tool-table');
  assert.equal(hashParams(page).get('e.batch'), '1');
  assert.equal(hashParams(page).get('d'), date);
  assert.equal(hashParams(page).get('media'), 'p,v');
  const yearlyPreview = card(page, toolTitle);
  assert.deepEqual(await readTable(tableOf(yearlyPreview, toolTitle)), yearly);
  assert.ok(await batches(yearlyPreview).isChecked());
  const chartType = button(page, 'Chart Type');
  assert.equal((await chartType.innerText()).trim(), 'Recorded Develop Tool Use Table');
  await button(page, 'Primary Dimension').click();
  const options = page.getByRole('listbox', { name: 'Primary Dimension' }).getByRole('option');
  for (const name of ['Capture Year', 'Camera Model', 'Lens', 'ISO Bucket', 'Shoot / Trip Folder']) {
    await options.filter({ has: page.getByText(name, { exact: true }) }).waitFor();
  }
  await options.filter({ has: page.getByText('Camera Model', { exact: true }) }).click();
  const cameraTitle = 'Recorded Develop Tool Use by Camera Model';
  const cameraPreview = card(page, cameraTitle);
  const cameraTable = tableOf(cameraPreview, cameraTitle);
  const cameras = await readTable(cameraTable);
  assert.equal(cameras.columns[0], 'Camera Model');
  assert.ok(!/^[0-9]{4}$/.test(cameras.rows[0][0]));
  assert.equal(hashParams(page).get('e.x'), 'camera');
  assert.ok(await batches(cameraPreview).isChecked());
  const reads = await recordQueries(page);
  await batches(cameraPreview).uncheck();
  await cameraPreview.locator('.chart-table[aria-busy="false"]').waitFor();
  assert.notDeepEqual(await readTable(cameraTable), cameras);
  assert.equal(hashParams(page).get('e.batch'), null);
  await batches(cameraPreview).check();
  await cameraPreview.locator('.chart-table[aria-busy="false"]').waitFor();
  assert.deepEqual(await readTable(cameraTable), cameras);
  assert.deepEqual(await reads(), []);
  const [download] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(cameraPreview, 'Download underlying data as CSV'),
  ]);
  const [header, first] = (await readFile(await download.path(), 'utf8')).trim().split(/\r?\n/);
  assert.match(header, /^camera,photos_with_summaries,matching_photos,.+_count,.+_percent/);
  assert.ok(first.startsWith(`"${cameras.rows[0][0].replaceAll('"', '""')}",`));

  await page.reload();
  assert.deepEqual(await readTable(cameraTable), cameras);
  assert.ok(await batches(cameraPreview).isChecked());
  await saveFirstChart(page, cameraTitle);
  await openDashboard(page, 'My charts');
  assert.deepEqual(await readTable(cameraTable), cameras);
  assert.ok(await batches(cameraPreview).isChecked());
  await page.reload();
  assert.deepEqual(await readTable(cameraTable), cameras);
  assert.ok(await batches(cameraPreview).isChecked());
});

test('Culling opens recorded file size and the latest export month in Explorer', async t => {
  const page = await openSample(t, 'culling');
  for (const [title, dimension, metric] of [
    ['Recorded Size by Extension', 'file_extension', 'total_file_size_mb'],
    ['Last Export by Month', 'last_export_month', 'count'],
  ]) {
    await waitForChart(page, title);
    const owner = card(page, title);
    // The chart and its coverage counts finish separate queries.
    await owner.locator('.card-subtitle').filter({ hasText: /[\d,]+ of [\d,]+/ }).waitFor();
    await clickChartAction(owner, `Open ${title} in Chart Explorer`);
    await page.waitForURL(url => url.hash.startsWith('#/explorer'));
    assert.equal(hashParams(page).get('e.x'), dimension);
    // Count is the default and is omitted from the canonical URL.
    assert.equal(hashParams(page).get('e.m') ?? 'count', metric);
    await page.goBack();
  }
});

test('Culling keeps the keyword and collection view selections independent', async t => {
  const page = await openSample(t, 'culling');
  const keywords = card(page, 'Top Keywords');
  const collections = card(page, 'Top Collections');
  await waitForChart(page, 'Top Keywords');
  await waitForChart(page, 'Top Collections');
  const queries = await recordQueries(page);

  await chooseChartView(keywords, 'Flag');
  await waitForChart(page, 'Top Keywords');
  await viewButton(collections, 'Year').waitFor();
  assert.deepEqual(await queries(), [['explorer:keyword', 'pick_label', 'count']]);
  await chooseChartView(collections, 'Flag');
  await waitForChart(page, 'Top Collections');
  assert.deepEqual(await queries(), [['explorer:collection', 'pick_label', 'count']]);
  await clickChartAction(collections, 'Open Top Collections in Chart Explorer');
  await waitForExplorerView(page, ['Year', 'Flag'], 'Flag');
  assert.equal(hashParams(page).get('e.by'), 'pick_label');
  assert.equal(hashParams(page).get('e.xtop'), '18');
  assert.equal(hashParams(page).get('e.bunk'), '1');

  await page.goBack();
  await waitForChart(page, 'Top Keywords');
  const category = await clickFirstStackedBar(page, keywords);
  await page.waitForFunction(value => new URLSearchParams(location.hash.split('?')[1]).get('kw') === value, category);
  await clickChartAction(keywords, 'Open Top Keywords in Chart Explorer');
  await waitForExplorerView(page, ['Year', 'Flag'], 'Flag');
  assert.equal(hashParams(page).get('e.x'), 'keyword');
  assert.equal(hashParams(page).get('kw'), category);
});

test('Travel has independent location views and an exact country table with keyboard filtering', async t => {
  const page = await openSample(t, 'travel');
  await page.setViewportSize({ width: 1320, height: 900 });
  const countries = card(page, 'Top Countries');
  const breakdown = card(page, 'GPS & Location Breakdown');
  const coverage = card(page, 'GPS Coverage by Year');
  for (const title of ['Top Countries', 'GPS & Location Breakdown', 'GPS Coverage by Year']) {
    await waitForChart(page, title);
  }
  const queries = await recordQueries(page);

  await checkHeader(coverage, { scale: true });
  await checkHeader(countries);
  await chooseChartView(breakdown, 'Location Names');
  await waitForChart(page, 'GPS & Location Breakdown');
  assert.deepEqual(await queries(), [['explorer:location_source', 'none', 'count']]);
  await clickChartAction(breakdown, 'Open GPS & Location Breakdown in Chart Explorer');
  await waitForExplorerView(page, ['GPS Data', 'Location Names'], 'Location Names');
  assert.equal(hashParams(page).get('e.x'), 'location_source');
  await page.goBack();
  await viewButton(breakdown, 'Location Names').waitFor();

  await waitForChart(page, 'GPS Coverage by Year');
  await queries();
  await chooseChartView(coverage, 'Place names');
  await waitForChart(page, 'GPS Coverage by Year');
  assert.deepEqual(await queries(), [['explorer:year', 'location_source', 'count']]);

  await chooseChartView(countries, 'Shooting days');
  await waitForChart(page, 'Top Countries');
  assert.deepEqual(await queries(), [['explorer:country', 'none', 'distinct_days']]);
  await chooseChartView(countries, 'All countries', { keyboard: true });
  const table = countries.getByRole('table');
  await table.waitFor();
  await checkHeader(countries);
  assert.equal(await table.getByRole('row').count(), 23);
  assert.deepEqual(await queries(), [['table:country', 'none', 'count']]);
  assert.equal(await viewButton(countries, 'All countries').evaluate(el => el === document.activeElement), true);
  const lastCountry = table.getByRole('button').last();
  const name = await lastCountry.innerText();
  await lastCountry.press('Enter');
  const selected = button(table, name);
  await waitForPressed(selected);
  assert.equal(await table.getByRole('row').count(), 2);
  await selected.press('Enter');
  await table.getByRole('row').nth(22).waitFor();

  await clickChartAction(countries, 'Open Top Countries in Chart Explorer');
  await waitForExplorerView(page, ['Photos', 'Shooting days', 'All countries'], 'All countries');
  assert.equal(hashParams(page).get('e.type'), 'table');
  assert.equal(hashParams(page).get('e.x'), 'country');

  await page.goBack();
  await clickChartAction(breakdown, 'Open GPS & Location Breakdown in Chart Explorer');
  await waitForExplorerView(page, ['GPS Data', 'Location Names'], 'Location Names');
  await page.locator('#exp-save-title').fill('Travel location coverage');
  await saveFirstChart(page, 'Travel location coverage');
  await openDashboard(page, 'My charts');
  await page.reload();
  const saved = card(page, 'Travel location coverage');
  await viewButton(saved, 'Location Names').waitFor();
  await chooseChartView(saved, 'GPS Data');
  await viewButton(saved, 'GPS Data').waitFor();
  await page.reload();
  await viewButton(saved, 'GPS Data').waitFor();
  await clickChartAction(saved, 'Open Travel location coverage in Chart Explorer');
  await waitForExplorerView(page, ['GPS Data', 'Location Names'], 'GPS Data');
  assert.equal(hashParams(page).get('e.x'), 'gps_status');
});

test('lens crop labels leave nearby scatter bubbles visible and available to inspect', async t => {
  const page = await openSample(t, 'overview');
  const rows = [
    ['Study Lens A with a long name', 27, 55, 150],
    ['Study Lens B', 16, 61, 290],
    ['Study Lens C', 100, 75, 500],
    ['Study Lens D', 10, 95, 80],
  ].map(([x_val, metric_val, metric_y_val, row_count]) => ({
    x_val, series_val: 'Total', metric_val, metric_y_val, row_count,
    cropped_count: Math.round(row_count * metric_val / 100),
  }));
  const route = '#/explorer?sample=1&e.type=scatter&e.ym=avg_frame_retained_pct&e.x=lens&e.m=crop_rate&e.top=15';
  await page.evaluate(async ({ rows, route }) => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine.queryExplorer.bind(duckdbEngine);
    const edgeRates = [20, 24, 100, 30];
    const edgeRows = rows.map((row, index) => ({
      ...row, metric_val: edgeRates[index], cropped_count: Math.round(row.row_count * edgeRates[index] / 100),
    }));
    duckdbEngine.queryExplorer = (config, ...args) =>
      config.xDim === 'lens' && config.metric === 'crop_rate' && config.yMetric === 'avg_frame_retained_pct'
        ? Promise.resolve(config.minGroupSize === 60 ? edgeRows : rows) : query(config, ...args);
    location.hash = route;
  }, { rows, route });

  const preview = page.locator('.explorer-preview');
  const plot = preview.locator('.chart-host');
  await plot.locator('canvas').first().waitFor();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const host = await plot.elementHandle();
  try {
    const viewports = [[1280, 'light'], [1024, 'dark'], [390, 'light'], [320, 'dark'], [320, 'light', true]];
    for (const [width, colorScheme, leftEdge] of viewports) {
      if (leftEdge) await page.evaluate(hash => { location.hash = hash; }, route + '&e.min=60');
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 850 });
      await plot.scrollIntoViewIfNeeded();
      const active = await page.waitForFunction(({ host, core: { echarts }, leftEdge }) => {
        const chart = echarts.getInstanceByDom(host);
        if (chart?.getWidth() !== host.clientWidth) return false;
        const series = chart.getModel().getSeriesByIndex(0);
        const data = series.getData();
        const isAtLeftEdge = data.getItemModel(0).option.value[0] === chart.getOption().xAxis[0].min;
        if (Boolean(leftEdge) !== isAtLeftEdge) return false;
        const point = index => data.getItemGraphicEl(index)?.getSymbolPath();
        const marker = point(0)?.getTextContent();
        const highMarker = point(2)?.getTextContent();
        const nearby = point(1);
        const surface = getComputedStyle(host).getPropertyValue('--bg-surface').trim();
        if (!marker || !highMarker || !nearby) return false;
        if (marker.style.stroke && marker.style.stroke !== surface) return false;
        const bounds = element => {
          const box = element.getBoundingRect().clone();
          box.applyTransform(element.getComputedTransform());
          return box;
        };
        const collision = bounds(marker).intersect(bounds(nearby)) ||
          bounds(marker).intersect(bounds(point(0)));
        const labels = [marker, highMarker].map(label => ({
          text: label.style.text,
          fill: label.style.fill,
          outline: label.style.stroke,
          background: label.childrenRef().some(part => part.type === 'rect'),
          visible: !label.ignore && bounds(label).width > 0,
          silent: label.silent,
          inChart: bounds(label).x >= 0 && bounds(label).x + bounds(label).width <= chart.getWidth(),
        }));
        const box = host.getBoundingClientRect();
        const [x, y] = chart.convertToPixel({ gridIndex: 0 }, data.getItemModel(1).option.value);
        return { labels, collision, x: x + box.left, y: y + box.top };
      }, { host, core, leftEdge });
      const { labels, collision, x, y } = await active.jsonValue();
      await active.dispose();
      assert.equal(collision, false, `The marker must leave both bubbles visible at ${width}px`);
      assert.deepEqual(labels.map(label => label.text[0]), ['↓', '↑']);
      assert.ok(labels.every(label => label.visible && label.silent && label.inChart && !label.background &&
        label.outline && label.outline !== label.fill), `Both outlined labels must fit the chart at ${width}px: ${JSON.stringify(labels)}`);
      await page.mouse.move(x, y);
      await preview.getByText('Study Lens B', { exact: true }).waitFor();
      await page.mouse.move(1, 1);
    }
  } finally {
    await core.dispose();
    await host.dispose();
  }
});

test('Explorer builds a two-metric scatter, reuses its rows, exports and saves the exact grouping', async t => {
  const page = await openSample(t, 'explorer');
  const preview = page.locator('.explorer-preview');
  async function choose(id, name) {
    await page.locator('#' + id).click();
    await page.getByRole('option', { name, exact: true }).click();
  }
  await choose('exp-chart-type', 'Scatter Plot');
  assert.equal(await page.locator('#exp-breakdown').count(), 0);
  assert.equal(await button(page, 'Percentile').count(), 0);
  await choose('exp-x-dim', 'Camera Model');
  await choose('exp-metric', 'Average ISO');
  await choose('exp-y-metric', 'Average Aperture (f/)');
  await choose('exp-sort', 'Highest X first');
  await page.locator('#exp-min-group').fill('30');
  await page.locator('#exp-min-group').press('Enter');
  const settings = hashParams(page);
  assert.equal(settings.get('e.ym'), 'avg_aperture');
  assert.equal(settings.get('e.min'), '30');
  assert.equal(settings.get('e.sort'), 'metric_desc');
  await page.reload();
  await preview.locator('.chart-host canvas').first().waitFor();
  assert.equal(await page.locator('#exp-min-group').inputValue(), '30');

  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine.queryExplorer.bind(duckdbEngine);
    window.scatterReads = 0;
    duckdbEngine.queryExplorer = (...args) => { window.scatterReads++; return query(...args); };
  });
  const modes = page.getByRole('group', { name: 'Scatter display' });
  await button(modes, 'Table').click();
  const table = preview.locator('table');
  await table.locator('tbody tr').first().waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(preview, 'Download underlying data as CSV'),
  ]);
  const [header, ...lines] = (await readFile(await download.path(), 'utf8')).trim().split('\n');
  assert.match(header, /^camera,avg_iso,avg_aperture,row_count,count_unit,eligible_count,denominator_count,eligible_y_count,/);
  assert.equal(lines.length, await table.locator('tbody tr').count());
  const values = lines.map(line => line.split('",')[1].split(',').map(Number));
  assert.ok(values.every(([iso, aperture, count]) => iso > 0 && aperture > 0 && count >= 30));
  assert.deepEqual(values.map(([iso]) => iso), values.map(([iso]) => iso).sort((a, b) => b - a));
  const isoHeader = table.getByRole('columnheader', { name: 'Average ISO', exact: true });
  assert.equal(await isoHeader.locator('.chart-table-label').innerText(), 'Avg ISO');
  const sortIso = button(isoHeader, 'Sort by Avg ISO');
  await sortIso.press('Enter');
  await table.locator('th[aria-sort="ascending"]').waitFor();
  const isoCells = table.locator('tbody td:nth-child(3)');
  const ascending = (await isoCells.allTextContents()).map(value => Number(value.replaceAll(',', '')));
  assert.deepEqual(ascending, ascending.toSorted((a, b) => a - b));
  await applyColumnFilter(preview, 'Average ISO', '> 999999');
  await preview.getByText('No rows match the column filters.', { exact: true }).waitFor();
  await button(preview, 'Reset table').press('Enter');
  await table.locator('tbody tr').nth(lines.length - 1).waitFor();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 850 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    assert.ok(await table.locator('th button').evaluateAll(buttons =>
      buttons.every(button => button.scrollWidth <= button.clientWidth + 1),
    ));
    await captureTable(preview.locator('section.card:has(.chart-table)'), `scatter-table-${width}`);
  }
  await button(modes, 'Plot').click();
  await preview.locator('.chart-host canvas').first().waitFor();
  assert.equal(await page.evaluate(() => window.scatterReads), 0);
  for (const width of [768, 320]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.locator('.explorer-settings').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.getByRole('checkbox', { name: 'Show Threshold on chart' }).check();
  assert.equal(await page.locator('#exp-min-group').count(), 0);
  const minimum = chartMinimum(preview);
  await minimum.waitFor();
  assert.equal(await minimum.getAttribute('aria-label'), 'Minimum group size, 30+');
  await minimum.press('Enter');
  const minimumChoices = preview.getByRole('listbox');
  assert.deepEqual(await minimumChoices.getByRole('option').allTextContents(), ['None', '30+', '50+', '100+']);
  await minimumChoices.locator(':focus').press('Escape');
  await minimum.and(page.locator(':focus')).waitFor();
  assert.equal(await page.evaluate(() => window.scatterReads), 0);
  await page.locator('#exp-save-title').fill('Exposure comparison');
  await saveFirstChart(page, 'Exposure comparison');
  await openDashboard(page, 'My charts');
  await page.reload();
  const saved = card(page, 'Exposure comparison');
  await chartMinimum(saved).waitFor();
  assert.equal(await chartMinimum(saved).getAttribute('aria-label'), 'Minimum group size, 30+');
  await clickChartAction(saved, 'Show underlying data table');
  await saved.locator('tbody tr').first().waitFor();
  assert.equal(await saved.locator('tbody tr').count(), lines.length);
  await applyColumnFilter(saved, 'Average ISO', '> 999999');
  await saved.getByText('No rows match the column filters.', { exact: true }).waitFor();
  await clickChartAction(saved, 'Hide underlying data table');
  await saved.locator('.chart-host canvas').first().waitFor();
});


async function applyColumnFilter(owner, label, value) {
  const filter = owner.getByRole('button', { name: new RegExp(`^Filter ${RegExp.escape(label)}(?:, applied .*)?$`) });
  await filter.press('Enter');
  const input = owner.getByRole('searchbox', { name: `Filter ${label}`, exact: true });
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  await input.fill(value);
  await input.press('Enter');
  assert.equal(await filter.evaluate(el => el === document.activeElement), true);
}

async function captureTable(owner, name) {
  const folder = process.env.LRSTAT_TABLE_SCREENSHOTS;
  if (folder) await owner.screenshot({ path: join(folder, name + '.png') });
}

test('Explorer filters a stack by share of picks and restores the absolute flag count', async t => {
  const page = await openSample(t, 'explorer?e.m=pick_count');
  const preview = page.locator('.explorer-preview');
  await clickChartAction(preview, 'Show underlying data table');
  const rows = preview.getByRole('table', { name: 'Underlying data' }).locator('tbody > tr');
  await rows.first().locator('td.num').first().waitFor();
  const total = await rows.count();
  await applyColumnFilter(preview, 'Share of Picks (%)', '>=15%');
  const shares = await rows.locator('td:nth-child(3)').allTextContents();
  assert.ok(shares.length > 0 && shares.length < total);
  assert.ok(shares.every(value => Number(value) >= 15));
  await button(preview.getByRole('group', { name: 'Stack scale' }), 'Count').click();
  await preview.getByRole('columnheader', { name: 'Photo Count', exact: true }).waitFor();
  assert.equal(await rows.count(), total);
  const picks = await rows.locator('td:nth-child(3)').allTextContents();
  assert.equal(picks.reduce((sum, n) => sum + Number(n), 0), 817);
});

test('Explorer table combines column filters, resets on chart changes and exports chart results', async t => {
  const page = await openSample(t, 'explorer?e.type=table&e.x=year&e.by=none');
  const preview = page.locator('.explorer-preview');
  const table = preview.getByRole('table', { name: 'Underlying data' });
  const data = table.locator('tbody > tr');
  const sort = button(table, 'Sort by Photos');
  await sort.waitFor();
  const photos = table.getByRole('columnheader', { name: 'Photo Count', exact: true });
  assert.equal(await photos.locator('.chart-table-label').innerText(), 'Photos');
  await table.locator('tbody td.num').first().waitFor();
  const original = await data.allTextContents();
  assert.ok(original.length > 3);

  await sort.press('Enter');
  await table.locator('th[aria-sort="ascending"]').waitFor();
  await preview.locator('.chart-table[aria-busy="false"]').waitFor();
  const counts = (await table.locator('tbody td.num').allTextContents()).map(value => Number(value.replaceAll(',', '')));
  assert.deepEqual(counts, counts.toSorted((a, b) => a - b));
  const newest = await data.last().locator('td').first().textContent();
  await applyColumnFilter(preview, 'Year', newest);
  await preview.getByText(`1 of ${original.length} rows`, { exact: true }).waitFor();
  await applyColumnFilter(preview, 'Photo Count', '> 999999999');
  await preview.getByText('No rows match the column filters.', { exact: true }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'), clickChartAction(preview, 'Download underlying data as CSV'),
  ]);
  const [, ...csvRows] = (await readFile(await download.path(), 'utf8')).trim().split('\n');
  assert.equal(csvRows.length, original.length);
  await button(preview, 'Reset table').click();
  await preview.locator('.chart-table[aria-busy="false"]').waitFor();
  assert.deepEqual(await data.allTextContents(), original);
  await applyColumnFilter(preview, 'Year', newest);
  await preview.getByText(`1 of ${original.length} rows`, { exact: true }).waitFor();
  await captureTable(preview, 'explorer-table-desktop');

  await page.locator('#exp-x-dim').click();
  await page.getByRole('option', { name: 'Camera Model', exact: true }).click();
  await button(table, 'Sort by Camera Model').waitFor();
  await preview.locator('.chart-table[aria-busy="false"]').waitFor();
  assert.equal(await button(preview, 'Reset table').count(), 0);
});

test('Explorer CSV keeps chart order while a one-page table resets', async t => {
  const page = await openSample(t, 'explorer?e.type=table&e.x=year&e.by=none');
  const preview = page.locator('.explorer-preview');
  const data = preview.getByRole('table', { name: 'Underlying data' }).locator('tbody td:first-child');
  const tableReady = preview.locator('.chart-table[aria-busy="false"]');
  const exportCsv = async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'), clickChartAction(preview, 'Download underlying data as CSV'),
    ]);
    return readFile(await download.path(), 'utf8');
  };

  await tableReady.waitFor();
  const original = await data.allTextContents();
  const expected = await exportCsv();
  await button(preview, 'Sort by Photos').click();
  await tableReady.waitFor();
  const sorted = await data.allTextContents();
  assert.notDeepEqual(sorted, original);

  await page.evaluate(async () => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine.queryExplorerPage.bind(duckdbEngine);
    const pause = new Promise(resolve => { window.releaseTablePage = resolve; });
    duckdbEngine.queryExplorerPage = async (...args) => {
      await pause;
      return query(...args);
    };
  });
  try {
    await button(preview, 'Reset table').click();
    await preview.locator('.chart-table[aria-busy="true"]').waitFor();
    assert.deepEqual(await data.allTextContents(), sorted);
    assert.equal(await exportCsv(), expected);
  } finally {
    await page.evaluate(() => window.releaseTablePage());
  }
  await tableReady.waitFor();
  assert.deepEqual(await data.allTextContents(), original);
});

test('Travel column filters fit and accept touch input on phones', async t => {
  for (const width of [320, 390]) {
    const page = await openSample(t, 'travel', { viewport: { width, height: 850 }, isMobile: true, hasTouch: true });
    const countries = card(page, 'Top Countries');
    await chooseChartView(countries, 'All countries', { touch: true });
    const table = countries.getByRole('table', { name: 'Top Countries' });
    const firstCountry = table.locator('tbody button').first();
    await firstCountry.waitFor();
    const name = await firstCountry.textContent();
    await button(table, 'Filter Country').tap();
    const input = countries.getByRole('searchbox', { name: 'Filter Country', exact: true });
    await input.fill(name);
    await button(countries, 'Apply').tap();
    await countries.getByText('1 of 22 rows', { exact: true }).waitFor();
    await button(table, 'Sort by Photos').tap();
    await table.locator('th[aria-sort="ascending"]').waitFor();
    await countries.locator('.chart-table[aria-busy="false"]').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    assert.ok(await table.locator('th').evaluateAll(headers =>
      headers.every(header => header.scrollWidth <= header.clientWidth + 1),
    ));
    await table.getByRole('button', { name: /^Filter Country/ }).tap();
    await captureTable(countries, `travel-table-${width}`);
    await button(countries, 'Close filter').tap();
    await button(countries, 'Reset table').tap();
    await table.locator('tbody tr').nth(21).waitFor();
    await firstCountry.tap();
    await waitForPressed(button(table, name));
  }
});

async function setCaptureDates(page, range) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('[data-filter-id="years"] .sfd-trigger').click();
  const dates = page.getByRole('dialog', { name: 'Dates filter' });
  await button(dates, 'Type a date or range').click();
  await dates.getByRole('textbox', { name: 'Date or range' }).fill(range);
  await button(dates, 'Apply').click();
  await dates.waitFor({ state: 'hidden' });
}

test('Overview Calendar refits after Latest when the capture dates change', async t => {
  const page = await openSample(t, 'overview?v.activity=calendar&country=Italy&y=2024');
  const calendar = card(page, 'Activity Calendar');
  await calendar.getByRole('heading', { name: '2024', exact: true }).waitFor();
  await button(calendar, 'Latest').click();
  await calendar.getByRole('heading', { name: 'December 2024', exact: true }).waitFor();
  await setCaptureDates(page, '2024-02-06');
  await calendar.getByRole('heading', { name: 'Tuesday, February 6, 2024', exact: true }).waitFor();
  await calendar.getByRole('table', { name: 'Activity by hour' }).waitFor({ state: 'attached' });
});

test('A saved Calendar preserves pinned capture dates and refits after a country change', async t => {
  const title = 'Activity Calendar';
  const page = await openSample(t,
    'explorer?e.type=calendar&e.period=2024-01-05&country=Italy&d=2024-01-01..2024-01-31');
  const calendar = card(page, title);
  const day = calendar.getByRole('heading', { name: 'Friday, January 5, 2024', exact: true });
  await day.waitFor();
  const save = page.getByRole('region', { name: 'Save to Dashboard' });
  await save.locator('summary').click();
  await save.getByRole('checkbox', { name: /^Dates · / }).check();
  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  await setCaptureDates(page, '2024-02-06');
  await day.waitFor();
  assert.equal(hashParams(page).get('d'), '2024-02-06');

  await clickChartAction(calendar, `Open ${title} in Chart Explorer`);
  await day.waitFor();
  await setCaptureDates(page, '2024-02-07');
  assert.equal(hashParams(page).get('e.period'), '2024-01-05');
  await page.goBack();
  await page.goBack();
  await day.waitFor();

  await page.evaluate(() => window.scrollTo(0, 0));
  await button(page, 'Locations: Italy').click();
  const locations = page.getByRole('dialog', { name: 'Locations filter' });
  await button(locations, 'Clear filter').click();
  await button(locations, 'Apply').click();
  await calendar.getByRole('heading', { name: 'January 2024', exact: true }).waitFor();
  assert.equal(hashParams(page).has('country'), false);
  assert.equal(hashParams(page).get('d'), '2024-02-06');
  await page.reload();
  await day.waitFor();
});

test('Calendar opening follows the selected dates in Explorer and on a saved dashboard', async t => {
  const page = await openSample(t, 'explorer?e.type=calendar&country=Italy&d=2023-12-30..2024-01-31');
  const title = 'Activity Calendar';
  const calendar = card(page, title);
  const opening = page.getByRole('combobox', { name: 'Open at', exact: true });
  const period = name => calendar.getByRole('navigation', { name: 'Calendar periods' })
    .getByRole('heading', { name, exact: true }).and(page.locator('[aria-current="true"]'));
  const setDates = range => setCaptureDates(page, range);

  // The filter crosses a year boundary, but the matching captures are all in January.
  await period('January 2024').waitFor();
  assert.equal(await opening.inputValue(), 'auto');
  await setDates('2024-01-01..2024-12-31');
  await period('2024').waitFor();
  assert.equal(hashParams(page).has('e.period'), false);

  await opening.selectOption({ label: 'Month' });
  await period('December 2024').waitFor();
  assert.equal(hashParams(page).get('e.open'), 'month');
  assert.equal(hashParams(page).has('e.period'), false);
  await page.reload();
  await period('December 2024').waitFor();
  assert.equal(await opening.inputValue(), 'month');

  await saveFirstChart(page, title);
  await openDashboard(page, 'My charts');
  await period('December 2024').waitFor();
  await calendar.locator('.activity-calendar-days button').filter({ has: page.locator('strong') }).first().click();
  await calendar.getByRole('table', { name: 'Activity by hour' }).waitFor({ state: 'attached' });
  await setDates('2024-02-01..2024-02-10');
  await period('February 2024').waitFor();
  await page.reload();
  await period('February 2024').waitFor();
  await clickChartAction(calendar, `Open ${title} in Chart Explorer`);
  await period('February 2024').waitFor();
  assert.equal(await opening.inputValue(), 'month');
  assert.equal(hashParams(page).has('e.period'), false);

  await calendar.getByRole('button', { name: /February 6, 2024, .*photo/ }).click();
  await period('Tuesday, February 6, 2024').waitFor();
  assert.equal(hashParams(page).get('e.period'), '2024-02-06');
  assert.equal(hashParams(page).get('e.open'), 'month');
  await page.reload();
  await period('Tuesday, February 6, 2024').waitFor();
  assert.equal(await opening.locator('option:checked').textContent(), 'February 6, 2024');
  await setDates('2024-01-05');
  await period('January 2024').waitFor();
  assert.equal(hashParams(page).has('e.period'), false);
  assert.equal(await opening.inputValue(), 'month');
  await page.goBack();
  await period('Tuesday, February 6, 2024').waitFor();
  await page.goForward();
  await period('January 2024').waitFor();
  await opening.selectOption({ label: 'Auto' });
  assert.equal(hashParams(page).has('e.period'), false);
  assert.equal(hashParams(page).has('e.open'), false);
});

test('Changing a UTC date filter refits a drilled Edits Calendar to matching activity', async t => {
  const page = await openSample(t, 'explorer?e.type=calendar&e.activity=develop&e.period=2024-01&d=2019-06-20');
  const calendar = card(page, 'Activity Calendar');
  await calendar.getByRole('heading', { name: 'January 2024', exact: true }).waitFor();
  await button(page, 'Edit dates, All dates').click();
  const dates = page.getByRole('dialog', { name: 'Edit dates (UTC)' });
  await button(dates, 'Type a date or range').click();
  await dates.getByRole('textbox', { name: 'Date or range' }).fill('2019-06-01..2019-06-30');
  await button(dates, 'Apply').click();
  await calendar.getByRole('heading', { name: 'Saturday, June 22, 2019', exact: true }).waitFor();
  assert.equal(hashParams(page).get('d'), '2019-06-20');
  assert.equal(hashParams(page).has('e.period'), false);
});

test('Calendar Auto opens the selected Edits day on the UTC clock', async t => {
  const page = await openSample(t,
    'explorer?e.type=calendar&e.activity=develop&d=2019-06-20&e.from=2019-05-01&e.to=2019-07-01');
  const calendar = card(page, 'Activity Calendar');
  await calendar.getByRole('heading', { name: 'Saturday, June 22, 2019', exact: true }).waitFor();
  await waitForPressed(button(calendar, 'Edits'));
  const colorScaling = page.getByRole('group', { name: 'Color scaling mode', exact: true });
  await colorScaling.waitFor({ state: 'hidden' });
  const [file] = await Promise.all([
    page.waitForEvent('download'), button(calendar, 'Download calendar totals as CSV').click(),
  ]);
  assert.match(await readFile(await file.path(), 'utf8'),
    /^2019-06-22T05:00:00Z,Develop Actions,2,hour,UTC,2019-05-01,2019-07-01$/m);
  await button(calendar, 'Captures').click();
  await calendar.getByRole('heading', { name: 'Thursday, June 20, 2019', exact: true }).waitFor();
  assert.equal(hashParams(page).has('e.period'), false);
  await page.getByRole('combobox', { name: 'Open at', exact: true }).selectOption({ label: 'Month' });
  await calendar.getByRole('heading', { name: 'June 2019', exact: true }).waitFor();
  await colorScaling.waitFor({ state: 'visible' });
});
