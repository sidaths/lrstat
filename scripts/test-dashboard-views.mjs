import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { openDashboard, saveFirstChart } from './browser/dashboard-navigation.mjs';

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

async function openSample(t, path, options = {}) {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block', reducedMotion: 'reduce', ...options });
  t.after(() => context.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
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
const viewButton = (parent, name) => button(parent.locator('.chart-view-switch'), name);
const hashParams = page => new URLSearchParams(new URL(page.url()).hash.split('?')[1]);

async function waitForChart(page, title) {
  // PNG becomes available only when the option for the current view has rendered.
  await card(page, title).locator(`button[aria-label="Save ${title} screenshot as PNG"]:enabled`).waitFor();
}

async function waitForPressed(choice) {
  await choice.and(choice.page().locator('[aria-pressed="true"]')).waitFor();
}

// Built-in labels can fit beside the title in a half-width panel. The
// compass belongs with the corner actions even when a table replaces a plot.
async function checkHeader(owner, { inline = true, scale = false } = {}) {
  const layout = await owner.locator('.card-header').evaluate(header => {
    const rect = selector => header.querySelector(selector).getBoundingClientRect();
    const mode = header.querySelector('.explorer-mode');
    return {
      title: rect('.card-title'),
      views: rect('.chart-view-switch'),
      subtitle: rect('.card-subtitle'),
      compass: rect('.card-actions [title="Open in Chart Explorer"]'),
      mode: mode?.getBoundingClientRect(),
      fits: [header, ...header.querySelectorAll('.card-toolbar, .chart-view-switch')]
        .every(el => el.scrollWidth <= el.clientWidth + 1),
    };
  });
  const { title, views, subtitle, compass, mode, fits } = layout;
  assert.ok(fits && views.bottom <= subtitle.top);
  assert.ok(compass.top < title.bottom && title.right <= compass.left);
  if (inline) {
    assert.ok(title.right <= views.left && views.right <= compass.left);
    assert.ok(views.top < compass.bottom && views.bottom > compass.top);
  } else {
    assert.ok(views.top >= title.bottom && views.top >= compass.bottom);
  }
  if (scale) assert.ok(mode.right <= views.left && mode.bottom > views.top);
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
  await checkHeader(card(page, models), { scale: true });
  const queries = await recordQueries(page);

  const days = viewButton(card(page, activity), 'Shooting days');
  await days.click();
  await waitForChart(page, activity);
  assert.deepEqual(await queries(), [['heatmap:year', 'month', 'distinct_days']]);

  await viewButton(card(page, models), 'Brands').click();
  await waitForChart(page, brands);
  assert.deepEqual(await queries(), [['explorer:year', 'camera_brand', 'count']]);
  const chartScale = card(page, brands).getByRole('group', { name: 'Chart scale', exact: true });
  await button(chartScale, '100%').click();
  await waitForChart(page, brands);
  assert.deepEqual(await queries(), []);

  await button(card(page, brands), `Open ${brands} in Chart Explorer`).click();
  await waitForExplorerView(page, ['Models', 'Brands', 'Sensor'], 'Brands');
  // The default chart type is left out of a compact Explorer URL.
  await waitForPressed(button(page.getByRole('group', { name: 'Stack scale' }), '100%'));
  assert.equal(hashParams(page).get('e.by'), 'camera_brand');
  await page.goBack();
  await waitForPressed(viewButton(card(page, brands), 'Brands'));
  await waitForPressed(days);
  await page.reload();
  await waitForPressed(viewButton(card(page, brands), 'Brands'));
  await waitForPressed(days);

  await button(card(page, activity), `Open ${activity} in Chart Explorer`).click();
  await waitForExplorerView(page, ['Photos', 'Shooting days'], 'Shooting days');
  assert.equal(hashParams(page).get('e.m'), 'distinct_days');
});

test('dashboard controls wrap before a title is squeezed and stay above the subtitle', async t => {
  const page = await openSample(t, 'overview');
  const title = 'Shots per Year by Camera Model';
  await waitForChart(page, title);
  const years = card(page, title);
  for (const width of [768, 615, 390, 320]) {
    await page.setViewportSize({ width, height: 840 });
    await checkHeader(years, { inline: width === 768, scale: width >= 390 });
    if (width === 615) {
      // The shorter activity controls still fit beside their title at this width.
      await checkHeader(card(page, 'Shooting Activity: Year × Month'));
    }
  }
});

test('heatmap axes keep their own rank and cap in the chart, saved card and CSV', async t => {
  const page = await openSample(t, 'explorer?e.type=heatmap&e.x=year&e.y=month&e.m=pct');
  const preview = page.locator('.explorer-preview').first();
  const png = preview.getByTitle('Save chart screenshot (PNG)').and(page.locator(':enabled'));
  await png.waitFor();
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
  await png.waitFor();
  assert.equal(await x.inputValue(), '2');
  assert.equal(await y.inputValue(), '3');
  const downloadCsv = async () => {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      button(preview, 'Download underlying data as CSV').click(),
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
  await button(saved, 'Open Recent captures by month in Chart Explorer').click();
  await png.waitFor();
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
  await viewButton(lenses, 'Focal range').click();
  await waitForChart(page, 'Top Lenses');
  assert.deepEqual(await queries(), [['explorer:lens', 'focal_length_bucket', 'count']]);
  assert.equal(await lenses.getByText(/Top 15 lenses by actual focal range/).count(), 1);

  await viewButton(card(page, 'Photos by Focal Length (35mm)'), 'Pick rate').click();
  await waitForChart(page, 'Pick Rate by Focal Length (35mm)');
  assert.deepEqual(await queries(), [['explorer:focal_length_35mm_bucket', 'none', 'pick_rate']]);
  await button(lenses, 'Open Top Lenses in Chart Explorer').click();
  await waitForExplorerView(page, ['Camera', 'Focal range', 'Year'], 'Focal range');
  assert.equal(hashParams(page).get('e.by'), 'focal_length_bucket');
  assert.equal(hashParams(page).get('e.bunk'), '1');

  await page.goBack();
  await button(card(page, 'Pick Rate by Focal Length (35mm)'),
    'Open Pick Rate by Focal Length (35mm) in Chart Explorer').click();
  await waitForExplorerView(page, ['Total', 'Lens type', 'Pick rate'], 'Pick rate');
  assert.equal(hashParams(page).get('e.type'), 'line');
  assert.equal(hashParams(page).get('e.x'), 'focal_length_35mm_bucket');
  assert.equal(hashParams(page).get('e.m'), 'pick_rate');
});

test('the bundled sample shows capture settings and usable Develop controls on phones', async t => {
  const page = await openSample(t, 'gear');
  const title = 'Exposure Compensation at Capture';
  const compensation = card(page, title);
  for (const [mode, group] of [
    ['Year', 'capture year'], ['Program', 'exposure program'], ['Metering', 'metering mode'],
  ]) {
    await viewButton(compensation, mode).click();
    await compensation.locator('.card-subtitle').filter({
      hasText: new RegExp(`within each ${group} · [1-9][0-9,]* of [1-9][0-9,]* entries with both readings`),
    }).waitFor();
    await waitForChart(page, title);
  }

  await page.getByRole('link', { name: 'Develop & AI' }).click();
  const tools = card(page, 'Recorded Develop Tool Use by Capture Year');
  const time = card(page, 'Estimated Edit Time');
  await page.setViewportSize({ width: 320, height: 830 });
  await tools.getByRole('checkbox', { name: 'Include likely batches' }).check();
  await button(time, 'By year').click();
  await time.getByText(/median per measured photo/).first().waitFor();
  for (const owner of [tools, time]) {
    await owner.locator('.chart-host canvas').first().waitFor();
    assert.ok(await owner.evaluate(el =>
      [el, ...el.querySelectorAll('.card-toolbar, .segmented')].every(node =>
        node.scrollWidth <= node.clientWidth + 1)));
  }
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
    await button(owner, `Open ${title} in Chart Explorer`).click();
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

  await viewButton(keywords, 'Flag').click();
  await waitForChart(page, 'Top Keywords');
  await waitForPressed(viewButton(collections, 'Year'));
  assert.deepEqual(await queries(), [['explorer:keyword', 'pick_label', 'count']]);
  await viewButton(collections, 'Flag').click();
  await waitForChart(page, 'Top Collections');
  assert.deepEqual(await queries(), [['explorer:collection', 'pick_label', 'count']]);
  await button(collections, 'Open Top Collections in Chart Explorer').click();
  await waitForExplorerView(page, ['Year', 'Flag'], 'Flag');
  assert.equal(hashParams(page).get('e.by'), 'pick_label');
  assert.equal(hashParams(page).get('e.xtop'), '18');
  assert.equal(hashParams(page).get('e.bunk'), '1');

  await page.goBack();
  await waitForChart(page, 'Top Keywords');
  const category = await clickFirstStackedBar(page, keywords);
  await page.waitForFunction(value => new URLSearchParams(location.hash.split('?')[1]).get('kw') === value, category);
  await button(keywords, 'Open Top Keywords in Chart Explorer').click();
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
  await viewButton(breakdown, 'Location Names').click();
  await waitForChart(page, 'GPS & Location Breakdown');
  assert.deepEqual(await queries(), [['explorer:location_source', 'none', 'count']]);
  await button(breakdown, 'Open GPS & Location Breakdown in Chart Explorer').click();
  await waitForExplorerView(page, ['GPS Data', 'Location Names'], 'Location Names');
  assert.equal(hashParams(page).get('e.x'), 'location_source');
  await page.goBack();
  await waitForPressed(viewButton(breakdown, 'Location Names'));

  await waitForChart(page, 'GPS Coverage by Year');
  await queries();
  await viewButton(coverage, 'Place names').click();
  await waitForChart(page, 'GPS Coverage by Year');
  assert.deepEqual(await queries(), [['explorer:year', 'location_source', 'count']]);

  await viewButton(countries, 'Shooting days').click();
  await waitForChart(page, 'Top Countries');
  assert.deepEqual(await queries(), [['explorer:country', 'none', 'distinct_days']]);
  await viewButton(countries, 'All countries').press('Enter');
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

  await button(countries, 'Open Top Countries in Chart Explorer').click();
  await waitForExplorerView(page, ['Photos', 'Shooting days', 'All countries'], 'All countries');
  assert.equal(hashParams(page).get('e.type'), 'table');
  assert.equal(hashParams(page).get('e.x'), 'country');

  await page.goBack();
  await button(breakdown, 'Open GPS & Location Breakdown in Chart Explorer').click();
  await waitForExplorerView(page, ['GPS Data', 'Location Names'], 'Location Names');
  await page.locator('#exp-save-title').fill('Travel location coverage');
  await saveFirstChart(page, 'Travel location coverage');
  await openDashboard(page, 'My charts');
  await page.reload();
  const saved = card(page, 'Travel location coverage');
  await waitForPressed(viewButton(saved, 'Location Names'));
  await viewButton(saved, 'GPS Data').click();
  await waitForPressed(viewButton(saved, 'GPS Data'));
  await page.reload();
  await waitForPressed(viewButton(saved, 'GPS Data'));
  await button(saved, 'Open Travel location coverage in Chart Explorer').click();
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
    page.waitForEvent('download'), button(preview, 'Download underlying data as CSV').click(),
  ]);
  const [header, ...lines] = (await readFile(await download.path(), 'utf8')).trim().split('\n');
  assert.match(header, /^camera,avg_iso,avg_aperture,row_count,count_unit,eligible_count,denominator_count,eligible_y_count,/);
  assert.equal(lines.length, await table.locator('tbody tr').count());
  const values = lines.map(line => line.split('",')[1].split(',').map(Number));
  assert.ok(values.every(([iso, aperture, count]) => iso > 0 && aperture > 0 && count >= 30));
  assert.deepEqual(values.map(([iso]) => iso), values.map(([iso]) => iso).sort((a, b) => b - a));
  const sortIso = button(table, 'Sort by Avg ISO');
  assert.equal(await sortIso.innerText(), 'Avg ISO');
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
  const threshold = scope => scope.getByRole('combobox', { name: 'Threshold', exact: true });
  assert.equal(await page.locator('#exp-min-group').count(), 0);
  assert.equal(await threshold(preview).inputValue(), '30');
  assert.deepEqual(await threshold(preview).locator('option').allTextContents(), ['None', '30+', '50+', '100+']);
  assert.equal(await page.evaluate(() => window.scatterReads), 0);
  await page.locator('#exp-save-title').fill('Exposure comparison');
  await saveFirstChart(page, 'Exposure comparison');
  await openDashboard(page, 'My charts');
  await page.reload();
  const saved = card(page, 'Exposure comparison');
  assert.equal(await threshold(saved).inputValue(), '30');
  await button(saved, 'Show underlying data table').click();
  await saved.locator('tbody tr').first().waitFor();
  assert.equal(await saved.locator('tbody tr').count(), lines.length);
  await applyColumnFilter(saved, 'Average ISO', '> 999999');
  await saved.getByText('No rows match the column filters.', { exact: true }).waitFor();
  await button(saved, 'Hide underlying data table').click();
  await saved.locator('.chart-host canvas').first().waitFor();
});


async function applyColumnFilter(owner, label, value) {
  const filter = owner.getByRole('button', { name: new RegExp(`^Filter ${label}(?:, applied .*)?$`) });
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

test('Explorer table combines column filters, resets on chart changes and exports chart results', async t => {
  const page = await openSample(t, 'explorer?e.type=table&e.x=year&e.by=none');
  const preview = page.locator('.explorer-preview');
  const table = preview.getByRole('table', { name: 'Underlying data' });
  const data = table.locator('tbody > tr');
  const sort = button(table, 'Sort by Photos');
  await sort.waitFor();
  assert.equal(await sort.innerText(), 'Photos');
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
    page.waitForEvent('download'), button(preview, 'Download underlying data as CSV').click(),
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
      page.waitForEvent('download'), button(preview, 'Download underlying data as CSV').click(),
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
    await viewButton(countries, 'All countries').tap();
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
