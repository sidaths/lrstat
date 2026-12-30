import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { selectFile } from './browser/catalog-actions.mjs';
import { chooseChartView, getChartPng, selectedChartView, waitForChartPng } from './browser/chart-toolbar.mjs';

const card = (page, name) => page.locator('section.card').filter({
  has: page.getByRole('heading', { name, exact: true }),
});

// Read the painted shapes, including rotation and the renderer's own padding.
// A snapshot of our input options would miss changes to ECharts defaults.
async function painted(plot) {
  const page = plot.page();
  const host = await plot.elementHandle();
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const result = await page.waitForFunction(({ el, core: { echarts } }) => {
    const chart = echarts.getInstanceByDom(el);
    const zr = chart?.getZr();
    if (!chart?.getOption()?.series?.[0]?.data?.length || !zr?.animation.isFinished()
        || chart.getWidth() !== el.clientWidth) return false;
    zr.flush();

    const items = zr.storage.getDisplayList(true).filter(item =>
      !item.invisible && item.style.opacity !== 0);
    const box = item => {
      const rect = item.getBoundingRect().clone();
      rect.applyTransform(item.getComputedTransform());
      const { x, y, width, height } = rect;
      return { x, y, right: x + width, bottom: y + height };
    };
    const labels = items.filter(item => item.type === 'tspan')
      .map(item => ({ ...box(item), text: item.style.text, color: item.style.fill }));
    const scale = items.find(item => item.style.fill?.type === 'linear');
    return {
      width: chart.getWidth(), height: chart.getHeight(), labels,
      scale: scale && box(scale),
      slices: items.filter(item => item.type === 'sector').length,
    };
  }, { el: host, core });
  return result.jsonValue();
}

function inside(frame, labels) {
  assert.ok(labels.length, 'no labels were painted');
  for (const label of labels) {
    assert.ok(label.x >= -1 && label.y >= -1 && label.right <= frame.width + 1 &&
      label.bottom <= frame.height + 1, 'clipped ' + JSON.stringify(label));
  }
}

function clearScale(frame, pattern) {
  const ticks = frame.labels.filter(label => pattern.test(label.text));
  inside(frame, ticks);
  assert.ok(frame.scale, 'missing colour scale');
  const gap = frame.scale.y - Math.max(...ticks.map(label => label.bottom));
  assert.ok(gap >= 3, `only ${gap.toFixed(1)} px between ticks and scale`);
  assert.ok(frame.scale.bottom <= frame.height, 'clipped colour scale');
  return ticks;
}

async function heatmapColumns(plot) {
  const frame = await painted(plot);
  const expected = await plot.evaluate(async el => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    const [axis] = echarts.getInstanceByDom(el).getOption().xAxis;
    return axis.data.map(label => axis.axisLabel.formatter?.(label) ?? label);
  });
  const ticks = frame.labels.filter(label => expected.includes(label.text)).sort((a, b) => a.x - b.x);
  inside(frame, ticks);
  assert.ok(frame.scale.y - Math.max(...ticks.map(tick => tick.bottom)) >= 3);
  assert.ok(ticks.every((tick, index) => index === 0 || tick.x >= ticks[index - 1].right - 1), JSON.stringify(ticks));
  return ticks.map(tick => tick.text);
}

async function scrollSeriesList(list, input) {
  // Chrome can report the final scrollTop before it finishes the gesture.
  const completion = await list.evaluateHandle(el => {
    const state = { ended: false };
    el.addEventListener('scrollend', () => { state.ended = true; }, { once: true });
    return state;
  });
  try {
    await input();
    await list.page().waitForFunction(state => state.ended, completion, { timeout: 2000 });
    return await list.evaluate(el => el.scrollTop);
  } finally {
    await completion.dispose();
  }
}

async function decodePng(page, png) {
  return page.evaluateHandle(async data => {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return ctx;
  }, png.toString('base64'));
}

// Baseline samples from the ECharts 5.6 rendering, at the centres of four
// cells. Sample the screenshot so an empty or obscured canvas fails too.
async function checkHeatmapPixels(plot, theme) {
  const image = await decodePng(plot.page(), await plot.screenshot());
  const actual = await plot.evaluate(async (el, ctx) => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    const chart = echarts.getInstanceByDom(el);
    return [['2019', 'Jan'], ['2022', 'Jun'], ['2024', 'Nov'], ['2026', 'Dec']].map(cell => {
      const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, cell);
      return [...ctx.getImageData(x, y, 1, 1).data];
    });
  }, image);
  const baseline = theme === 'dark'
    ? [[33, 110, 112], [218, 133, 36], [244, 63, 63], [169, 147, 54]]
    : [[196, 216, 173], [235, 156, 74], [189, 42, 62], [233, 199, 113]];
  for (const [i, rgb] of baseline.entries()) {
    assert.ok(rgb.every((v, c) => Math.abs(v - actual[i][c]) <= 2),
      `heatmap cell ${i} expected ${rgb}, got ${actual[i]}`);
  }
}

// Inspect the downloaded image independently of the live display list. Count
// the centre pixels of the dashed line, avoiding fonts and antialiased edges.
async function checkExport(page, panel, frame, dark) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    (await getChartPng(panel)).click(),
  ]);
  const ctx = await decodePng(page, await readFile(await file.path()));
  const image = await panel.locator('.chart-host').evaluate(async (host, { ctx, dark }) => {
    const { echarts } = await import('/src/lib/echartsCore.ts');
    const chart = echarts.getInstanceByDom(host);
    const tick = hour => chart.convertToPixel({ xAxisIndex: 0 }, hour);
    // The sample median is 16:06:22. Use the real category positions so a
    // line snapped to a whole hour will fail even on a phone.
    const x = tick('16:00') + (tick('17:00') - tick('16:00')) * 382 / 3600;
    const { width, height } = ctx.canvas;
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const columns = new Uint32Array(width);
    const [r, g, b] = dark ? [251, 113, 133] : [194, 65, 12];
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === r && pixels[i + 1] === g && pixels[i + 2] === b) columns[i / 4 % width]++;
    }
    const count = columns.reduce((a, b) => a + b, 0);
    const centre = columns.reduce((sum, n, col) => sum + n * (col + 0.5), 0) / count;
    return { width, height, corner: [...pixels.slice(0, 4)], count, centre, target: x * 2 };
  }, { ctx, dark });
  assert.deepEqual([image.width, image.height], [frame.width * 2, frame.height * 2]);
  assert.deepEqual(image.corner, dark ? [21, 25, 34, 255] : [255, 255, 255, 255]);
  assert.ok(image.count > image.height / 3, 'missing median stroke in PNG');
  // ZRender aligns strokes to the pixel grid before the 2x export.
  assert.ok(Math.abs(image.centre - image.target) < 2, JSON.stringify(image));
}

export function registerChartVisualTests(openApp, snapshot) {
  const sample = '#/overview?sample=1';
  test('chart visuals · twelve city labels fit on desktop and stay readable on a phone', async t => {
    const route = '#/explorer?sample=1&e.type=heatmap&e.x=city&e.y=year&e.hx=12&e.hy=6&e.hxs=frequency_desc&e.hys=dim_desc';
    const page = await openApp(t, route, { viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const plot = page.locator('.explorer-layout .chart-host');
    assert.equal((await heatmapColumns(plot)).length, 12);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok((await heatmapColumns(plot)).length < 12);
    await page.setViewportSize({ width: 1280, height: 900 });
    assert.equal((await heatmapColumns(plot)).length, 12);
  });

  test('chart visuals · similar lens names retain distinguishing text without overlapping', async t => {
    const route = '#/explorer?e.type=heatmap&e.x=lens&e.y=camera';
    const page = await openApp(t, route, { viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const lenses = Array.from({ length: 10 }, (_, i) => `North Optics ${i + 30}mm Prime Professional Edition`);
    await selectFile(page, snapshot('Similar lens names.lrstat', lenses.length, {
      capture_time: lenses.map(() => '2024-06-01T12:00:00'),
      lens_raw: lenses,
      camera_raw: lenses.map((_, i) => i % 2 ? 'Camera A' : 'Camera B'),
      is_video: lenses.map(() => false),
      is_virtual_copy: lenses.map(() => false),
    }));
    const plot = page.locator('.explorer-layout .chart-host');
    const check = async (minimum, maximum = minimum) => {
      const labels = await heatmapColumns(plot);
      assert.ok(labels.length >= minimum && labels.length <= maximum, JSON.stringify(labels));
      assert.equal(new Set(labels).size, labels.length);
      assert.ok(labels.every(label => /3[0-9]mm/.test(label)), JSON.stringify(labels));
    };
    await check(10);
    await page.setViewportSize({ width: 390, height: 844 });
    await check(4, 9);
    await page.setViewportSize({ width: 1280, height: 900 });
    await check(10);
  });
  for (const [width, theme] of [[390, 'dark'], [1320, 'light']]) {
    const options = {
      viewport: { width, height: 900 }, colorScheme: theme, locale: 'en-US', reducedMotion: 'reduce',
    };
    const visual = (name, run) => test(`chart visuals · ${width}px ${theme} · ${name}`, run);

    visual('Overview heatmap separates the year ticks from the colour scale', async t => {
      const page = await openApp(t, sample, options);
      const plot = card(page, 'Shooting Activity: Year × Month').locator('.chart-host');
      const frame = await painted(plot);
      const ticks = clearScale(frame, /^20\d\d$/);
      assert.ok(ticks.length >= 3);
      assert.equal(ticks[0].color, theme === 'dark' ? '#cbd5e1' : '#334155');
      assert.equal(frame.labels.filter(l => /^(Jan|Dec)$/.test(l.text)).length, 2);
      await checkHeatmapPixels(plot, theme);
      const cell = await plot.evaluate(async el => {
        const { echarts } = await import('/src/lib/echartsCore.ts');
        const chart = echarts.getInstanceByDom(el);
        const [column, row, count] = chart.getOption().series[0].data.find(([, , count]) => count > 0);
        const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, [column, row]);
        return { x, y, label: count.toLocaleString('en-US') };
      });
      await plot.hover({ position: { x: cell.x, y: cell.y } });
      const hovered = await painted(plot);
      const indicator = hovered.labels.find(label => label.text === cell.label);
      assert.ok(indicator && indicator.y >= Math.max(...ticks.map(tick => tick.bottom)), JSON.stringify(indicator));
    });

    visual('Explorer rotates month labels clear of the heatmap scale', async t => {
      const page = await openApp(t, '#/explorer?sample=1&e.type=heatmap&e.x=year_month&e.y=camera', options);
      const frame = await painted(page.locator('.explorer-layout .chart-host'));
      const ticks = clearScale(frame, /^20\d\d-\d\d$/);
      assert.ok(ticks.length >= 2 && ticks[0].bottom - ticks[0].y > 20, 'expected rotated months');
    });

    visual('welcome heatmap retains the hours compared in the caption', async t => {
      const page = await openApp(t, '', options);
      await page.getByRole('combobox', { name: 'Choose a chart question' }).selectOption('isoByHour');
      const frame = await painted(page.locator('[data-slide="isoByHour"][data-active=true] .chart-host'));
      const ticks = clearScale(frame, /^\d\d:00$/);
      for (const hour of ['18:00', '19:00']) assert.ok(ticks.some(l => l.text === hour), hour);
    });

    for (const [id, years, series] of [
      ['yearCamera', ['2019', '2024'], [
        'Canon EOS 5D Mark IV', 'Fujifilm X100F', 'Hasselblad DJI Mavic 2 Pro',
        'iPhone XS', 'Leica Q2', 'Nikon Z 7', 'Sony α7R III',
      ]],
      ['develop', ['2022', '2023', '2024'], [
        'AI Masks', 'Generative Remove', 'HDR Edit Mode', 'HDR Merge', 'Panorama', 'AI Denoise', 'Cropped',
      ]],
    ]) {
      visual(`welcome ${id} shows the caption years and exposes every series`, async t => {
        const page = await openApp(t, '', options);
        await page.getByRole('combobox', { name: 'Choose a chart question' }).selectOption(id);
        const slide = page.locator(`[data-slide="${id}"][data-active=true]`);
        const next = slide.getByRole('button', { name: 'Next legend page' });
        const names = [];
        while (true) {
          const frame = await painted(slide.locator('.chart-host'));
          const ticks = frame.labels.filter(l => /^20\d\d$/.test(l.text));
          const key = frame.labels.filter(l => /[A-Za-z]/.test(l.text));
          inside(frame, ticks);
          inside(frame, key);
          for (const year of years) assert.ok(ticks.some(l => l.text === year), year);
          assert.ok(Math.max(...ticks.map(l => l.bottom)) < Math.min(...key.map(l => l.y)));
          names.push(...key.map(l => l.text));
          assert.ok(names.length <= series.length, 'duplicate series after page change');
          if (!await next.isVisible() || !await next.isEnabled()) break;
          await next.click();
        }
        assert.deepEqual(names.sort(), series.sort());
      });
    }

    visual('welcome map keeps its scale and range labels below the world', async t => {
      const page = await openApp(t, '', options);
      await page.getByRole('combobox', { name: 'Choose a chart question' }).selectOption('countries');
      const plot = page.locator('[data-slide="countries"][data-active=true] .chart-host');
      const frame = await painted(plot);
      inside(frame, frame.labels);
      assert.deepEqual(frame.labels.map(l => l.text).sort(), ['0', '496', 'High', 'Low']);
      assert.ok(frame.scale.y > frame.height * 0.9 && frame.scale.bottom <= frame.height);
      const low = frame.labels.find(l => l.text === 'Low');
      const high = frame.labels.find(l => l.text === 'High');
      assert.ok(low.right < frame.scale.x && high.x > frame.scale.right);
      // Exclude the key. The ocean and countries without photos have
      // neutral fills, while the US and other high counts are warm.
      const image = await decodePng(page, await plot.screenshot());
      const warmPixels = await image.evaluate(ctx => {
        const { width, height } = ctx.canvas;
        const pixels = ctx.getImageData(0, 0, width, height * 0.8).data;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] - pixels[i + 2] > 70) count++;
        }
        return count;
      });
      assert.ok(warmPixels > 100, 'missing highlighted countries');
    });

    visual('welcome focal medians reveal one badge at a time above the plot', async t => {
      const page = await openApp(t, '', options);
      await page.getByRole('combobox', { name: 'Choose a chart question' }).selectOption('focal');
      const plot = page.locator('[data-slide="focal"][data-active=true] .chart-host');
      const badges = frame => frame.labels.filter(l => l.text.startsWith('Median:'));
      assert.equal(badges(await painted(plot)).length, 0);
      const readings = [];
      for (let i = 0; i < 2; i++) {
        await plot.press('ArrowDown');
        const frame = await painted(plot);
        const visible = badges(frame);
        assert.equal(visible.length, 1);
        inside(frame, visible);
        assert.ok(visible[0].bottom < 30, 'badge intrudes into plot');
        readings.push(visible[0].text);
      }
      assert.deepEqual(readings.sort(), ['Median: 35 mm', 'Median: 50 mm']);
    });

    visual('hourly median badge and exported stroke match the sample', async t => {
      const page = await openApp(t, sample, options);
      const panel = card(page, 'Shooting Cadence by Hour of Day');
      const frame = await painted(panel.locator('.chart-host'));
      inside(frame, frame.labels.filter(l => l.text === 'Median: 16:06'));
      await checkExport(page, panel, frame, theme === 'dark');
    });

    visual('flag doughnut has three readable percentages and a separate key', async t => {
      const page = await openApp(t, sample, options);
      const frame = await painted(card(page, 'Pick / Reject Flags').locator('.chart-host'));
      const values = frame.labels.filter(l => /\d%$/.test(l.text));
      const key = frame.labels.filter(l => /^(Unflagged|Picked|Rejected)$/.test(l.text));
      assert.equal(frame.slices, 3);
      assert.equal(values.length, 3, JSON.stringify(frame.labels.map(l => l.text)));
      assert.equal(key.length, 3);
      inside(frame, [...values, ...key]);
      assert.ok(Math.max(...values.map(l => l.bottom)) < Math.min(...key.map(l => l.y)));
    });
  }

  test('chart visuals · colour follows a camera and its median through rank changes', async t => {
    const page = await openApp(t, 'scripts/axis-chart.html');
    const plot = page.locator('.chart-host');
    async function colours(reverse) {
      await page.evaluate(reverse => window.renderChart('line', 3, reverse), reverse);
      await page.waitForFunction(name => window.chart?.getOption()?.series[0].name === name,
        reverse ? 'Camera 3' : 'Camera 1');
      await painted(plot);
      return page.evaluate(() => {
        const series = window.chart.getModel().getSeries();
        return Object.fromEntries(series.filter(s => !s.option.silent).map(s => {
          const reference = series.find(m => m.option.silent && m.name === s.name);
          return [s.name, [s.getData().getVisual('style').fill, reference.option.markLine.data[0].lineStyle.color]];
        }));
      });
    }
    const initial = await colours(false);
    assert.equal(new Set(Object.values(initial).map(row => row[0])).size, 3);
    assert.deepEqual(await colours(true), initial);
  });

  for (const [kind, touch] of [
    ['stacked_bar', false], ['line', false], ['area', false],
    ['stacked_bar', true], ['line', true], ['area', true],
  ]) {
    test(`chart visuals · ${kind} legend focus and visibility with ${touch ? 'touch' : 'a mouse'}`, async t => {
      const page = await openApp(t, 'scripts/axis-chart.html', {
        viewport: { width: 390, height: 844 }, hasTouch: touch,
      });
      await page.evaluate(type => window.renderChart(type, 20, false, true), kind);
      const plot = page.locator('.chart-host');
      await painted(plot);
      const first = 'Camera 1';
      const second = 'Camera 2';
      const point = (name, swatch = false) => plot.evaluate((host, { name, swatch }) => {
        const label = window.chart.getZr().storage.getDisplayList()
          .find(item => item.type === 'tspan' && item.style.text === name);
        const element = swatch ? label.parent.parent.childAt(0) : label;
        const bounds = element.getBoundingRect().clone();
        bounds.applyTransform(element.getComputedTransform());
        const { left, top } = host.getBoundingClientRect();
        return [left + bounds.x + bounds.width / 2, top + bounds.y + bounds.height / 2];
      }, { name, swatch });
      const expectFocus = (active = null, hidden = null) => page.waitForFunction(({ active, hidden, kind }) => {
        const chart = window.chart;
        const model = chart.getModel();
        const types = kind === 'stacked_bar' ? ['rect'] : kind === 'line'
          ? ['ec-polyline'] : ['ec-polyline', 'ec-polygon'];
        const series = model.getSeries().filter(s => !s.option.silent);
        if (!chart.getZr().animation.isFinished()) return false;
        const labelled = chart.getOption().series.filter(s => s.markLine?.data[0].label.show).map(s => s.name);
        const expectedLabels = active && kind !== 'stacked_bar' ? [active] : [];
        if (labelled.length !== expectedLabels.length || labelled[0] !== expectedLabels[0]) return false;
        return series.every(s => {
          if (model.isSeriesFiltered(s) !== (s.name === hidden)) return false;
          if (s.name === hidden) return true;
          const shapes = [];
          chart.getViewOfSeriesModel(s).group.traverse(shape => {
            if (types.includes(shape.type)) shapes.push(shape);
          });
          const emphasis = active === s.name;
          const blur = active !== null && !emphasis;
          return shapes.length >= types.length && shapes.every(shape => {
            const opacity = (shape.type === 'ec-polygon' ? 0.22 : 1) * (blur ? 0.1 : 1);
            return Math.abs(shape.style.opacity - opacity) < 0.001 &&
              shape.currentStates.includes('emphasis') === emphasis &&
              (shape.type !== 'ec-polyline' || shape.style.lineWidth === (emphasis ? 3 : 2));
          });
        });
      }, { active, hidden, kind }, { timeout: 3000 });
      const toggle = async (name, swatch) => {
        const [x, y] = await point(name, swatch);
        if (touch) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
      };

      await expectFocus();
      if (!touch) {
        // Move straight from the plot to the legend, then within the same key.
        const [x, y] = await plot.evaluate(host => {
          const chart = window.chart;
          const { left, top } = host.getBoundingClientRect();
          const bar = chart.getModel().getSeriesByIndex(0).getData().getItemLayout(1);
          const [x, y] = bar?.width ? [bar.x + bar.width / 2, bar.y + bar.height / 2]
            : chart.convertToPixel({ seriesIndex: 0 }, [1, 50]);
          return [left + x, top + y];
        });
        await page.mouse.move(x, y);
        await expectFocus(first);
        await page.mouse.move(...await point(second, true));
        await expectFocus(second);
        await page.mouse.move(...await point(second));
        await expectFocus(second);
      }
      await toggle(first, true);
      await expectFocus(null, first);
      if (!touch) {
        // A hidden series must leave the other series readable on re-entry.
        await page.mouse.move(...await point(second));
        await expectFocus(second, first);
        await page.mouse.move(...await point(first));
        await expectFocus(null, first);
      }
      await toggle(first);
      await expectFocus(first);
      if (!touch) {
        await page.mouse.move(2, 2);
        await expectFocus();
        await page.mouse.move(...await point(first));
        await expectFocus(first);
      }
      const next = page.getByRole('button', { name: 'Next legend page' });
      if (touch) await next.tap();
      else await next.press('Enter');
      await expectFocus();
    });
  }

  for (const [kind, count, touch] of [
    ['stacked_bar', 3, false], ['line', 3, false], ['stacked_bar', 3, true],
    ['bar', 20, false], ['line', 20, false], ['stacked_bar', 20, true],
  ]) {
    const action = touch ? 'tap' : 'move';
    test(`chart visuals · one ${action} updates the ${kind} tooltip across ${count} series`, async t => {
      const page = await openApp(t, 'scripts/axis-chart.html', { hasTouch: touch });
      await page.evaluate(([type, n]) => window.renderChart(type, n), [kind, count]);
      const plot = page.locator('.chart-host');
      const pager = page.getByRole('button', { name: 'Next legend page' });
      await painted(plot);
      const tip = plot.locator('.chart-axis-tooltip');
      // Move left across grouped bars so the enterable tooltip beside
      // the pointer doesn't cover the next bar we're trying to inspect.
      const indices = count === 20 ? [10, 0, count - 1] : [0, 2, 1];
      if (count === 20) {
        await page.evaluate(() => {
          document.body.style.paddingBlock = '400px 800px';
          window.scrollTo(0, 280);
        });
      }
      const startY = await page.evaluate(() => window.scrollY);
      for (const i of indices) {
        if (count === 20 && i === count - 1) {
          await pager.waitFor();
          while (await pager.isEnabled()) await pager.click();
        }
        const expected = 'Camera ' + (i + 1);
        const [x, y] = await plot.evaluate((host, index) => {
          const { left, top } = host.getBoundingClientRect();
          const data = window.chart.getModel().getSeriesByIndex(index).getData();
          const rect = data.getItemLayout(1);
          const [x, y] = rect?.width
            ? [rect.x + rect.width / 2, rect.y + rect.height / 2]
            : window.chart.convertToPixel({ seriesIndex: index }, [1, 50 - index]);
          return [left + x, top + y];
        }, i);
        if (touch) await page.touchscreen.tap(x, y);
        else await page.mouse.move(x, y);
        const row = tip.locator('[data-active-series]').filter({ hasText: expected }).locator('..');
        await row.waitFor({ timeout: 2000 });
        assert.deepEqual(await row.locator(':scope > span').allTextContents(), [expected, String(50 - i)]);
        // An off-page series still has a tooltip but no visible legend key.
        const legend = await page.evaluate(() => window.chart.getOption().legend
          .flatMap(l => l.data).map(d => ({ name: d.name, active: d.itemStyle?.opacity === 1 })));
        assert.deepEqual(legend.filter(d => d.active).map(d => d.name),
          legend.some(d => d.name === expected) ? [expected] : []);
        const bounds = await tip.boundingBox();
        const active = await row.boundingBox();
        assert.ok(active.y >= bounds.y && active.y + active.height <= bounds.y + bounds.height);
        if (count === 20) {
          assert.equal(await tip.evaluate(el => getComputedStyle(el).pointerEvents), 'auto');
          const list = tip.getByRole('region', { name: 'Series values' });
          assert.deepEqual(await list.locator(':scope > div > span:first-child').allTextContents(),
            Array.from({ length: count }, (_, index) => 'Camera ' + (index + 1)));
          const visible = await list.evaluate(el => {
            const rect = el.getBoundingClientRect();
            const row = el.querySelector('[data-active-series]').parentElement.getBoundingClientRect();
            return { top: row.top - rect.top, bottom: rect.bottom - row.bottom, scroll: el.scrollTop };
          });
          assert.ok(visible.top >= -1 && visible.bottom >= -1, JSON.stringify(visible));
          if (i === 10) assert.ok(visible.top > 0 && visible.bottom > 0 && visible.scroll > 0);
          if (i === 0) assert.equal(visible.scroll, 0);
          assert.equal(await page.evaluate(() => window.scrollY), startY);
          if (kind === 'stacked_bar') {
            assert.equal(await tip.getByText('Total', { exact: true }).count(), 1);
            assert.equal(await list.getByText('Total', { exact: true }).count(), 0);
            assert.equal(await tip.evaluate(el => el.scrollHeight <= el.clientHeight + 1), true);
          }
          if (i !== count - 1 || touch) continue;
          // Scrolling away from the last row must remain possible after reveal.
          await list.hover();
          assert.ok(await scrollSeriesList(list, () => page.mouse.wheel(0, -120)) < visible.scroll);
          assert.equal(await scrollSeriesList(list, () => list.press('Home')), 0);
          assert.ok(await scrollSeriesList(list, () => list.press('ArrowDown')) > 0);
        }
      }
    });
  }

  test('chart visuals · switching to Cleanup during a heatmap paint releases the chart safely', async t => {
    const page = await openApp(t, sample);
    const plot = card(page, 'Shooting Activity: Year × Month').locator('.chart-host');
    await painted(plot);
    const cleanup = await page.getByRole('link', { name: 'Cleanup Rules', exact: true }).elementHandle();
    const chart = await plot.evaluateHandle(async (host, link) => {
      const { echarts } = await import('/src/lib/echartsCore.ts');
      const chart = echarts.getInstanceByDom(host);
      // Exceed ZRender's 15 ms paint budget without slowing the browser.
      let now = Date.now();
      echarts.setPlatformAPI({ getTime: () => (now += 20) });
      try {
        chart.setOption({ animation: false });
      } finally {
        echarts.setPlatformAPI({ getTime: Date.now });
      }
      // Navigate in the same task, before the deferred paint can finish.
      link.click();
      return chart;
    }, cleanup);
    await page.waitForFunction(chart => chart.isDisposed(), chart);
    // Let any stale paint reach the suite's pageerror handler.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    await page.getByRole('group', { name: 'Rule category' }).waitFor();
  });

  test('chart visuals · paged camera keys fit below the bars and rejoin after resize', async t => {
    const page = await openApp(t, sample, { viewport: { width: 390, height: 844 } });
    const panel = card(page, 'Shots per Year by Camera Model');
    const plot = panel.locator('.chart-host');
    const next = panel.getByRole('button', { name: 'Next legend page' });
    const entries = async () => {
      const frame = await painted(plot);
      const years = frame.labels.filter(l => /^20\d\d$/.test(l.text));
      const names = frame.labels.filter(l => /[A-Za-z]/.test(l.text));
      inside(frame, names);
      assert.ok(years.length && Math.max(...years.map(l => l.bottom)) + 3 < Math.min(...names.map(l => l.y)));
      return names.map(l => l.text);
    };
    await next.waitFor();
    const labels = await entries();
    while (await next.isEnabled()) {
      await next.click();
      labels.push(...await entries());
      assert.ok(labels.length <= 7, 'duplicate cameras after page change');
    }
    assert.equal(new Set(labels).size, 7);
    await page.setViewportSize({ width: 1320, height: 900 });
    await next.waitFor({ state: 'hidden' });
    assert.deepEqual((await entries()).sort(), labels.sort());
  });

  test('chart visuals · Top Lenses keys stay within the plot in both breakdowns', async t => {
    const page = await openApp(t, '#/gear?sample=1', { viewport: { width: 390, height: 844 } });
    const panel = card(page, 'Top Lenses');
    const plot = panel.locator('.chart-host');
    for (const width of [390, 1320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const mode of ['Camera', 'Focal range']) {
        await chooseChartView(panel, mode);
        await selectedChartView(panel, mode).waitFor();
        await waitForChartPng(panel);
        const frame = await painted(plot);
        const legend = await plot.evaluate(async el => {
          const { echarts } = await import('/src/lib/echartsCore.ts');
          return echarts.getInstanceByDom(el).getOption().legend.flatMap(row => row.data);
        });
        const labels = frame.labels.filter(({ text }) => legend.includes(text));
        assert.equal(labels.length, legend.length);
        inside(frame, labels);
      }
    }
  });

  test('chart visuals · mobile PNGs identify all series and preserve visibility across legend pages', async t => {
    const page = await openApp(t, sample, { viewport: { width: 390, height: 844 } });
    const panel = card(page, 'Shots per Year by Camera Model');
    const plot = panel.locator('.chart-host');
    const next = panel.getByRole('button', { name: 'Next legend page' });
    const previous = panel.getByRole('button', { name: 'Previous legend page' });
    const capture = async () => {
      // Record text actually painted during the download. The live chart has
      // a different canvas, and does not paint inside the export call.
      const capture = await page.evaluateHandle(() => {
        const paints = [];
        const canvas = CanvasRenderingContext2D.prototype;
        const fill = canvas.fillText;
        canvas.fillText = function (text, x, y, ...rest) {
          const transform = this.getTransform();
          const point = transform.transformPoint({ x, y });
          paints.push({ text, x: point.x, y: point.y, canvasHeight: this.canvas.height,
            right: point.x + this.measureText(text).width * transform.a });
          fill.call(this, text, x, y, ...rest);
        };
        return { paints, restore: () => { canvas.fillText = fill; } };
      });
      try {
        const [file] = await Promise.all([
          page.waitForEvent('download'),
          (await getChartPng(panel)).click(),
        ]);
        const png = await readFile(await file.path());
        const labels = await capture.evaluate(({ paints }, height) =>
          paints.filter(item => item.canvasHeight >= height / 2), png.readUInt32BE(20));
        return { png, labels };
      } finally {
        await capture.evaluate(({ restore }) => restore());
        await capture.dispose();
      }
    };

    const liveFrame = await painted(plot);
    await next.waitFor();
    const first = await capture();
    assert.equal(await previous.isEnabled(), false);
    await next.click();
    const secondFrame = await painted(plot);
    const second = await capture();
    assert.equal(await previous.isEnabled(), true);
    assert.deepEqual(first.png, second.png);
    const names = new Set([...liveFrame.labels, ...secondFrame.labels].map(({ text }) => text).filter(text => /[A-Za-z]/.test(text)));
    const key = second.labels.filter(({ text }) => names.has(text));
    assert.deepEqual(new Set(key.map(({ text }) => text)), names);
    assert.equal(names.size, 7);
    const width = second.png.readUInt32BE(16);
    const height = second.png.readUInt32BE(20);
    assert.ok(height > liveFrame.height * 2);
    for (const item of key) {
      assert.ok(item.x >= 0 && item.right <= width && item.y >= 0 && item.y < height, JSON.stringify(item));
    }

    const hidden = liveFrame.labels.find(({ text }) => names.has(text)).text;
    await previous.click();
    await plot.evaluate(async (el, name) => {
      const { echarts } = await import('/src/lib/echartsCore.ts');
      echarts.getInstanceByDom(el).dispatchAction({ type: 'legendToggleSelect', name });
    }, hidden);
    const hiddenFirst = await capture();
    await next.click();
    const hiddenSecond = await capture();
    assert.notDeepEqual(hiddenFirst.png, first.png);
    assert.deepEqual(hiddenFirst.png, hiddenSecond.png);
    assert.equal(await previous.isEnabled(), true);
    const visibleImage = await decodePng(page, first.png);
    const hiddenImage = await decodePng(page, hiddenSecond.png);
    const plotChanged = await visibleImage.evaluate((visible, { hidden, width, plotHeight }) => {
      const a = visible.getImageData(0, 0, width, plotHeight).data;
      const b = hidden.getImageData(0, 0, width, plotHeight).data;
      return a.some((value, index) => value !== b[index]);
    }, { hidden: hiddenImage, width, plotHeight: (liveFrame.height - 100) * 2 });
    assert.ok(plotChanged, 'hiding a series must change the bars as well as the legend');
    await visibleImage.dispose();
    await hiddenImage.dispose();
  });
}
