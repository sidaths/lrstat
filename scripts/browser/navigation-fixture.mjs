import assert from 'node:assert/strict';
import { registerBrowserFixture } from './fixture.mjs';

export function registerNavigationFixture(entry) {
  const app = registerBrowserFixture(entry, { 'import.meta.env.VITE_GOOGLE_CLIENT_ID': '""' });

  async function start(t, path, { hasTouch = false } = {}) {
    const context = await app.newContext({ locale: 'en-US', serviceWorkers: 'block', hasTouch });
    t.after(() => context.close());
    const errors = [];
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, []));
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== app.origin) return route.abort();
      if (url.pathname.includes('PRIVATE') || url.search.includes('PRIVATE')) errors.push('Label in request');
      return route.continue();
    });
    await page.goto(app.origin + '/' + path);
    return page;
  }

  return { app, start };
}

export const hash = page => new URL(page.url()).hash;
export const link = (page, name) => page.getByRole('link', { name, exact: true });
export const button = (page, name) => page.getByRole('button', { name, exact: true });
export const active = (page, name) => link(page.getByRole('banner'), name).and(page.locator('[aria-current="page"]')).waitFor();
export const total = (page, n) => page.locator('.kpi-value').first().filter({ hasText: new RegExp('^' + n + '$') }).waitFor();

export async function trackExplorerQueries(page, method = 'queryExplorer') {
  await page.evaluate(async method => {
    const { duckdbEngine } = await import('/src/lib/duckdbEngine.ts');
    const query = duckdbEngine[method].bind(duckdbEngine);
    window.explorerQueries = 0;
    duckdbEngine[method] = (...args) => { window.explorerQueries++; return query(...args); };
  }, method);
  return () => page.evaluate(() => window.explorerQueries);
}

export const countedCheckbox = (group, value) => group.getByRole('checkbox', {
  name: new RegExp('^' + RegExp.escape(value) + ' [\\d,]+$'),
});

export async function readExplorerYearSeries(page, seriesCount, type = 'bar') {
  const core = await page.evaluateHandle(() => import('/src/lib/echartsCore.ts'));
  try {
    const result = await page.waitForFunction(({ core: { echarts }, seriesCount, type }) => {
      const host = document.querySelector('.explorer-preview .chart-host');
      const option = host && echarts.getInstanceByDom(host)?.getOption();
      const series = option?.series?.filter(entry => !entry.id?.startsWith('__lrstat_median__:'));
      if (host?.style.opacity !== '1' || series?.length !== seriesCount) return false;
      if (!option.xAxis?.[0]?.data?.length || !series.every(entry => entry.type === type)) return false;
      return {
        years: option.xAxis[0].data,
        series: series.map(({ name, data }) => ({ name, data })),
      };
    }, { core, seriesCount, type });
    const bars = await result.jsonValue();
    await result.dispose();
    return bars;
  } finally {
    await core.dispose();
  }
}

export const toolPicker = page => page.getByRole('button', { name: /^Develop tools:/ });

export async function chooseTools(page, ...names) {
  await toolPicker(page).click();
  const dialog = page.getByRole('dialog', { name: 'Develop tools', exact: true });
  if (names.length === 0) await button(dialog, 'All tools').click();
  for (const name of names) await dialog.getByRole('checkbox', { name, exact: true }).check();
  await button(dialog, 'Apply').click();
  await dialog.waitFor({ state: 'hidden' });
}
