import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseChartView, previewChart, selectedChartView } from './browser/chart-toolbar.mjs';
import { active, registerNavigationFixture } from './browser/navigation-fixture.mjs';

const { start } = registerNavigationFixture(import.meta.url);
const slide = id => `[data-slide="${id}"][data-active=true]`;
const plot = id => `${slide(id)} .chart-host`;
const live = '.explorer-preview .chart-host';

async function openExample(t, step, width = 390) {
  const page = await start(t, '');
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const track = page.getByRole('group', { name: 'Chart slides' });
  const direction = step < 0 ? 'ArrowLeft' : 'ArrowRight';
  for (let i = 0; i < Math.abs(step); i++) await track.press(direction);
  return page;
}

async function readChart(page, selector, { type, value } = {}) {
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  try {
    const result = await page.waitForFunction(({ core: { echarts }, selector, type, value }) => {
      const host = document.querySelector(selector);
      const chart = host && echarts.getInstanceByDom(host);
      const option = chart?.getOption();
      const series = option?.series?.find(entry => entry.data?.length);
      const zr = chart?.getZr();
      if (!series || (type && series.type !== type) || !zr?.animation.isFinished()
          || chart.getWidth() !== host.clientWidth) return false;
      const values = series.data.map(entry => entry?.value ?? entry);
      if (value !== undefined && !values.includes(value)) return false;
      zr.flush();
      const labels = zr.storage.getDisplayList(true)
        .filter(item => item.type === 'tspan' && !item.invisible && item.style.opacity !== 0)
        .map(item => {
          const rect = item.getBoundingRect().clone();
          rect.applyTransform(item.getComputedTransform());
          return { text: item.style.text, left: rect.x, right: rect.x + rect.width, top: rect.y, bottom: rect.y + rect.height };
        });
      return { values, labels, width: host.clientWidth };
    }, { core, selector, type, value });
    try {
      return await result.jsonValue();
    } finally {
      await result.dispose();
    }
  } finally {
    await core.dispose();
  }
}

function checkLabels(chart, names) {
  for (const name of names) {
    const label = chart.labels.find(label => label.text === name);
    assert.ok(label && label.left >= -1 && label.right <= chart.width + 1,
      `Missing or clipped ${name} at chart width ${chart.width}`);
  }
}

const explore = page => page.getByRole('link', { name: /^Explore this example/ });
const years = Array.from({ length: 8 }, (_, index) => String(2019 + index));

test('welcome camera export rate opens the same measure and camera values', async t => {
  const page = await openExample(t, 3, 320);
  const exports = await readChart(page, plot('exports'), { value: 377 });
  assert.deepEqual(exports.values, [302, 377]);
  checkLabels(exports, ['Canon 5D IV', 'Sony α7R III']);
  const rate = page.getByRole('group', { name: 'Camera export measure' }).getByRole('button', { name: 'Export rate' });
  await rate.press('Enter');
  assert.equal(await rate.getAttribute('aria-pressed'), 'true');
  const preview = await readChart(page, plot('exports'), { value: 39.3 });
  assert.deepEqual(preview.values, [35.72, 39.3]);
  await explore(page).click();
  await active(page, 'Chart Explorer');
  await selectedChartView(previewChart(page), 'Export rate').waitFor();
  assert.deepEqual((await readChart(page, live, { value: 39.3 })).values, preview.values);
});

test('welcome Develop activity opens the selected Photos or Exports view', async t => {
  const page = await openExample(t, -3, 320);
  const controls = page.getByRole('group', { name: 'Annual activity measure' });
  const edits = await readChart(page, plot('edits'), { value: 3209 });
  checkLabels(edits, years);
  await controls.getByRole('button', { name: 'Photos', exact: true }).click();
  const photos = await readChart(page, plot('edits'), { value: 589 });
  checkLabels(photos, years);
  await controls.getByRole('button', { name: 'Exports (UTC)', exact: true }).click();
  const exports = await readChart(page, plot('edits'), { value: 288 });
  checkLabels(exports, years);
  await explore(page).click();
  await active(page, 'Chart Explorer');
  await selectedChartView(previewChart(page), 'Exports (UTC)').waitFor();
  assert.deepEqual((await readChart(page, live, { value: 288 })).values, exports.values);
});

for (const includeBatches of [true, false]) {
  test(`welcome batch table opens Explorer with likely batches ${includeBatches ? 'included' : 'excluded'}`, async t => {
    const page = await openExample(t, -1, 320);
    const card = page.locator(slide('batch'));
    const table = card.getByRole('table', { name: 'Recorded Sharpening by capture year' });
    const row = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: '2024', exact: true }) });
    const toggle = page.getByRole('checkbox', { name: 'Include likely batches' });
    assert.equal(await toggle.isChecked(), true);
    const previewCell = row.getByRole('cell').nth(1);
    const countWithBatches = Number((await previewCell.innerText()).split(' ')[0]);
    if (!includeBatches) {
      await toggle.press('Space');
      assert.equal(await toggle.isChecked(), false);
    }
    const counts = /^(\d+) \((\d+\.\d)%\)$/.exec(await previewCell.innerText());
    assert.ok(counts);
    const [, count, percent] = counts;
    assert.ok(includeBatches || Number(count) < countWithBatches);
    const space = await table.evaluate(element => {
      const excerpt = element.parentElement;
      const clip = excerpt.closest('.carousel-chart-wrap');
      return {
        width: excerpt.clientWidth - element.scrollWidth,
        bottom: clip.getBoundingClientRect().bottom - excerpt.getBoundingClientRect().bottom,
      };
    });
    assert.ok(space.width >= -1 && space.bottom >= 6, JSON.stringify(space));
    await explore(page).click();
    await active(page, 'Chart Explorer');
    const explorer = previewChart(page);
    const liveToggle = explorer.getByRole('checkbox', { name: 'Include likely batches' });
    await liveToggle.waitFor();
    assert.equal(await liveToggle.isChecked(), includeBatches);
    const liveRow = explorer.getByRole('row').filter({ has: page.getByRole('rowheader', { name: '2024', exact: true }) });
    await liveRow.getByRole('cell', { name: '589 / 589', exact: true }).waitFor();
    await liveRow.getByRole('cell', { name: `${percent}% (${count} / 589)`, exact: true }).waitFor();
  });
}

test('welcome first export opens the same annual data and exposes the featured projects', async t => {
  const page = await openExample(t, -2);
  const chart = await readChart(page, plot('first'), { value: 5 });
  checkLabels(chart, years);
  await explore(page).click();
  await active(page, 'Chart Explorer');
  await selectedChartView(previewChart(page), 'By Capture Year').waitFor();
  assert.deepEqual((await readChart(page, live, { value: 5 })).values, chart.values);
  await chooseChartView(previewChart(page), 'By Shoot');
  const featured = ['London Event Delivery', 'Tokyo Street Series', 'Vík Coastal Prints'];
  const rows = previewChart(page).locator('tbody tr');
  await rows.filter({ hasText: featured[2] }).waitFor();
  const top = (await rows.allTextContents()).slice(0, 3);
  for (const name of featured) assert.ok(top.some(text => text.includes(name)), name);
});

for (const [width, kind] of [[320, 'bar'], [1280, 'treemap']]) {
  test(`welcome keyword and scatter labels fit at ${width} px`, async t => {
    const page = await openExample(t, 6, width);
    const keywords = await readChart(page, plot('keywords'), { type: kind, value: 88 });
    checkLabels(keywords, ['golden hour', 'architecture', 'mountains']);
    const track = page.getByRole('group', { name: 'Chart slides' });
    await track.press('ArrowRight');
    await track.press('ArrowRight');
    const lenses = await readChart(page, plot('lenses'), { type: 'scatter' });
    checkLabels(lenses, ['Fujinon 23 mm', 'Sigma 85 mm']);
  });
}


for (const width of [320, 390]) {
  test(`welcome lens names and stacked chart legends clear the axes at ${width} px`, async t => {
    const page = await openExample(t, 1, width);
    const picks = await readChart(page, plot('picks'), { value: 33.15 });
    checkLabels(picks, ['24–70 zoom', '50 mm prime']);
    const track = page.getByRole('group', { name: 'Chart slides' });
    await track.press('ArrowRight');
    const denoise = await readChart(page, plot('denoise'), { type: 'bar' });
    const clearOfTicks = (chart, isLegend, isTick) => {
      const legend = chart.labels.filter(isLegend);
      const ticks = chart.labels.filter(isTick);
      assert.ok(legend.length && ticks.length, JSON.stringify(chart.labels));
      const gap = Math.min(...legend.map(label => label.top)) - Math.max(...ticks.map(label => label.bottom));
      assert.ok(gap >= 6, `Only ${gap}px between the legend and ticks at ${width}px`);
    };
    clearOfTicks(denoise, label => ['None', 'Raw Details', 'Super Resolution', 'AI Denoise'].includes(label.text),
      label => /^(?:<=100|\d+–\d+|8000\+)$/.test(label.text));
    for (let i = 0; i < 7; i++) await track.press('ArrowRight');
    const focal = await readChart(page, plot('focal'), { type: 'line' });
    clearOfTicks(focal, label => ['Canon EOS 5D Mark IV', 'Sony α7R III'].includes(label.text),
      label => /mm$/.test(label.text));
  });
}
