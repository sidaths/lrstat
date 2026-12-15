import assert from 'node:assert/strict';
import { test } from 'node:test';

async function clickCanadaBar(page, count) {
  const plot = page.locator('section.card').filter({
    has: page.getByRole('heading', { name: 'Top Countries', exact: true }),
  }).locator('.chart-host');
  await plot.scrollIntoViewIfNeeded();
  // Filtering reorders and resizes the bars. Click the rendered bar centre each time.
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  const position = await page.waitForFunction(({ host, core: { echarts }, count }) => {
    const chart = echarts.getInstanceByDom(host);
    const option = chart?.getOption();
    const labels = option?.yAxis?.[0]?.data ?? [];
    const index = labels.findIndex(item => (item.value ?? item) === 'Canada');
    if (labels.length !== count || index < 0 || !chart.getZr().animation.isFinished()) return false;
    const item = option.series[0].data[index];
    const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, [(item.value ?? item) / 2, index]);
    return { x, y };
  }, { host: await plot.elementHandle(), core, count });
  await plot.click({ position: await position.jsonValue() });
}

export function registerTravelCountryCases(openMap) {
  for (const renderer of ['MapLibre', 'ECharts']) {
    test(`${renderer} and Top Countries toggle only the country filter`, async t => {
      // The sample area includes Canada and the US. The map centre lies inland in the US.
      const area = '30,60,-131,-65';
      const view = '30,47,-110,-90';
      const route = `/#/travel?sample=1&gps=yes&bbox=${area}&v.view=${view}&country=Canada,United%20States`;
      const canvas = renderer === 'ECharts';
      const { page, errors, clickMapCentre, subtitle } = await openMap(t, canvas, route);
      const checkCountry = async country => {
        const single = country && !country.includes(',');
        await subtitle.filter({ hasText: single ? /^1 country .*click again/ : /^2 countries .*click a country/ }).waitFor();
        const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
        assert.equal(params.get('country'), country);
        assert.equal(params.get('bbox'), area);
        assert.equal(params.get('gps'), 'yes');
        assert.equal(params.get('v.view'), view);
      };

      await checkCountry('Canada,United States');
      await clickMapCentre('United States:');
      await checkCountry('United States');
      await clickMapCentre('United States:');
      await checkCountry(null);

      await clickCanadaBar(page, 2);
      await checkCountry('Canada');
      await clickCanadaBar(page, 1);
      await checkCountry(null);
      assert.deepEqual(errors, []);
    });
  }
}
