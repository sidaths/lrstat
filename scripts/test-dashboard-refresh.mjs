import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let browser, server, origin;

before(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-tests/dashboard-refresh',
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  await server.listen();
  origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: 'chrome' });
});

after(async () => {
  await browser?.close();
  await server?.close();
});

const dashboards = [
  {
    route: 'overview', method: 'querySummaryKpis', label: 'Total Shots', videoLabel: 'Total Videos',
    chart: 'Ratings Distribution', dimension: 'rating', independent: 'Pick / Reject Flags',
  },
  {
    route: 'gear', method: 'queryGearKpis', label: 'Camera Models',
    chart: 'Top Camera Models', dimension: 'camera', independent: 'Top Lenses',
  },
  {
    route: 'travel', method: 'queryLocationStats', label: 'Catalog Locations',
    chart: 'World Photo Coverage', dimension: 'country', chartType: 'world_map',
    independent: 'GPS & Location Breakdown',
  },
  {
    route: 'culling', method: 'queryCullingKpis', label: 'Total Photos', videoLabel: 'Total Videos',
    chart: 'File Formats', dimension: 'file_format', independent: 'Orientation Mix',
  },
  {
    route: 'develop', method: 'queryDevelopStats', label: 'Adjusted',
    chart: 'White Balance & Lens Corrections', dimension: 'white_balance',
  },
];

for (const dashboard of dashboards) {
  const { route, method, label, videoLabel = label, chart, dimension, chartType, independent } = dashboard;
  test(`${route} distinguishes pending reads, failures, and empty results`, async t => {
    const context = await browser.newContext({
      locale: 'en-US', serviceWorkers: 'block', reducedMotion: 'reduce',
    });
    t.after(() => context.close());
    await context.route('**/*', request => new URL(request.request().url()).origin === origin
      ? request.continue() : request.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    const select = query => page.evaluate(hash => { location.hash = hash; }, `/${route}?sample=1${query}`);
    const kpi = name => page.locator('.kpi-card').filter({ has: page.getByText(name, { exact: true }) });
    const value = node => node.locator('.kpi-value');
    const screenshot = title => page.getByRole('button', { name: `Save ${title} screenshot as PNG`, exact: true });
    const chartCard = page.locator('section.card').filter({
      has: page.getByRole('heading', { name: chart, exact: true }),
    });

    await page.goto(`${origin}/#/${route}?sample=1`);
    await screenshot(chart).and(page.locator(':enabled')).waitFor();
    await kpi(label).locator('.kpi-sub').filter({ hasNotText: 'Loading…' }).waitFor();
    const baseline = await value(kpi(label)).innerText();
    assert.notEqual(baseline.trim(), '—');

    if (route === 'travel') {
      await chartCard.locator('.gps-map-stage').evaluate(el => { el.dataset.testRefresh = 'retained'; });
    }

    await page.evaluate(async ({ method, dimension, chartType }) => {
      const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
      const pending = new Map();
      window.dashboardReads = pending;
      window.dashboardCountryQueries = [];
      function hold(key, query) {
        const actual = query().then(
          data => ({ data }),
          error => ({ error }),
        );
        return new Promise((resolve, reject) => {
          pending.set(key, async fail => {
            pending.delete(key);
            const { data, error } = await actual;
            if (error || fail) reject(error ?? new Error('Injected dashboard read failure'));
            else resolve(data);
          });
        });
      }
      const summary = duckdbEngine[method].bind(duckdbEngine);
      duckdbEngine[method] = filters => {
        if (filters.media === 'videos' || window.holdNextDashboardSummary) {
          window.holdNextDashboardSummary = false;
          return hold('summary', () => summary(filters));
        }
        return summary(filters);
      };
      const explorer = duckdbEngine.queryExplorer.bind(duckdbEngine);
      duckdbEngine.queryExplorer = (config, filters) => {
        if (config.xDim === 'country' && config.metric === 'count') {
          window.dashboardCountryQueries.push(config.chartType);
        }
        return filters.media === 'videos' && config.xDim === dimension && (!chartType || config.chartType === chartType)
          ? hold('chart', () => explorer(config, filters))
          : explorer(config, filters);
      };
    }, { method, dimension, chartType });
    const waitingForReads = () => page.waitForFunction(() => window.dashboardReads.size === 2);
    const release = fail => page.evaluate(async fail => {
      await Promise.all([...window.dashboardReads.values()].map(settle => settle(fail)));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, fail);

    await select('&media=v');
    await waitingForReads();
    await kpi(videoLabel).getByText('Loading…', { exact: true }).waitFor();
    assert.equal(await value(kpi(videoLabel)).innerText(), '—');
    assert.ok(await screenshot(chart).isDisabled());
    assert.equal(await chartCard.getByText(/No matching/).count(), 0);
    if (independent) await screenshot(independent).and(page.locator(':enabled')).waitFor();

    await release(true);
    await kpi(videoLabel).getByText('Unavailable', { exact: true }).waitFor();
    await chartCard.getByText('Unable to load chart data', { exact: true }).waitFor();
    assert.equal(await page.getByText('Injected dashboard read failure').count(), 0);
    assert.ok(await screenshot(chart).isDisabled());
    assert.equal(await value(kpi(videoLabel)).innerText(), '—');

    await select('');
    await screenshot(chart).and(page.locator(':enabled')).waitFor();
    await kpi(label).getByText(baseline.split('\n')[0], { exact: true }).waitFor();

    await select('&media=v');
    await waitingForReads();
    await select('&y=1901');
    await value(kpi(label)).filter({ hasText: /^0$/ }).waitFor();
    assert.ok(await screenshot(chart).isDisabled());
    if (route === 'gear') {
      await page.getByText('No photos match the current filters', { exact: true }).waitFor();
    }
    await release(false);
    assert.equal(await value(kpi(label)).innerText(), '0');
    assert.ok(await screenshot(chart).isDisabled());

    if (route === 'travel') {
      assert.equal(await chartCard.locator('.gps-map-stage[data-test-refresh="retained"]').count(), 1);
    }

    // A successful chart response can arrive before the summary for the
    // same filters. Hold the summary through chart readiness to exercise it.
    await page.evaluate(() => { window.holdNextDashboardSummary = true; });
    await select('');
    await page.waitForFunction(() => window.dashboardReads.has('summary'));
    await screenshot(chart).and(page.locator(':enabled')).waitFor();
    await kpi(label).getByText('Loading…', { exact: true }).waitFor();
    assert.equal(await value(kpi(label)).innerText(), '—');
    await page.evaluate(() => window.dashboardReads.get('summary')(false));
    await kpi(label).locator('.kpi-sub').filter({ hasNotText: 'Loading…' }).waitFor();
    assert.equal(await value(kpi(label)).innerText(), baseline);

    if (route === 'overview') {
      await page.evaluate(async () => {
        const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
        const load = duckdbEngine.querySourceSizeCoverage.bind(duckdbEngine);
        window.sizeReads = 0;
        duckdbEngine.querySourceSizeCoverage = filters => {
          window.sizeReads++;
          const reading = load(filters);
          return new Promise(resolve => {
            window.releaseSize = async () => resolve(await reading);
          });
        };
      });
      await select('&y=2023');
      const size = page.locator('.completeness-item').filter({
        has: page.getByRole('link', { name: 'Recorded source size', exact: true }),
      });
      const sizeValue = size.locator('.catalog-info-value');
      await size.waitFor({ state: 'attached' });
      await screenshot(chart).and(page.locator(':enabled')).waitFor();
      assert.equal(await page.evaluate(() => window.sizeReads), 0);
      await sizeValue.filter({ hasText: /^Calculated when visible$/ }).waitFor({ state: 'attached' });
      await size.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => window.sizeReads === 1);
      await page.evaluate(async () => {
        window.scrollTo(0, 0);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await window.releaseSize();
      });
      await size.scrollIntoViewIfNeeded();
      await sizeValue.filter({ hasNotText: /Loading…|Calculated when visible/ }).waitFor();
      assert.equal(await page.evaluate(() => window.sizeReads), 1);
    }
    if (route === 'gear') {
      await page.evaluate(async () => {
        const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
        const explorer = duckdbEngine.queryExplorer.bind(duckdbEngine);
        duckdbEngine.queryExplorer = (config, filters) => config.breakdownDim === 'exposure_compensation'
          ? Promise.resolve([])
          : explorer(config, filters);
      });
      await select('&y=2023');
      await page.getByText('No matching items with both exposure compensation and capture year readings', {
        exact: true,
      }).waitFor();
    }
    if (route === 'culling') {
      await select('&media=v');
      await waitingForReads();
      await release(false);
      await kpi(videoLabel).getByText('132', { exact: true }).waitFor();
      await screenshot(chart).and(page.locator(':enabled')).waitFor();
    }
    if (route === 'travel') {
      await page.evaluate(() => { window.dashboardCountryQueries.length = 0; });
      await page.getByRole('button', { name: 'Clusters', exact: true }).click();
      await screenshot('Top Countries').and(page.locator(':enabled')).waitFor();
      assert.deepEqual(await page.evaluate(() => window.dashboardCountryQueries), []);
      await select('&y=2023&v.map=gps');
      await page.waitForFunction(() => window.dashboardCountryQueries.length > 0);
      await screenshot('Top Countries').and(page.locator(':enabled')).waitFor();
      assert.deepEqual(await page.evaluate(() => window.dashboardCountryQueries), ['world_map']);
    }
    if (route === 'develop') {
      await page.evaluate(async () => {
        const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
        const stats = duckdbEngine.queryDevelopStats.bind(duckdbEngine);
        duckdbEngine.queryDevelopStats = async filters => ({
          ...await stats(filters), adjusted: 2, untouched: 3, reset: 4, total: 9,
        });
      });
      await select('&y=2023');
      await kpi(label).getByText('3 untouched · 4 reset', { exact: true }).waitFor();
      await kpi(label).getByText('22.2%', { exact: true }).waitFor();
    }
    assert.deepEqual(pageErrors, []);
  });
}
