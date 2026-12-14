import { openSnapshot } from '../lib/__tests__/analyticsHarness';
import { createDefaultCleanupRules } from '../lib/defaultCleanupRules';
import { createDefaultFilters } from '../lib/sqlQueryBuilder';
import type { ExplorerChartConfig } from '../types/photo';

async function measure(
  name: string, run: () => Promise<unknown>, prepare?: () => Promise<unknown>
) {
  await run();
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    await prepare?.();
    const start = performance.now();
    await run();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const [min, , median, , max] = times.map(ms => ms.toFixed(2));
  console.log(`${name.padEnd(20)} ${median} ms median (${min}–${max} ms)`);
}

const filters = createDefaultFilters();
const rules = createDefaultCleanupRules();
const monthly: ExplorerChartConfig = {
  chartType: 'line', xDim: 'year_month', yDim: 'month', breakdownDim: 'camera',
  metric: 'count', topN: 10, sortOrder: 'dim_asc', hideUnknown: false,
};
const tags = (dim: 'keyword' | 'collection'): ExplorerChartConfig => ({
  ...monthly, chartType: 'hbar', xDim: dim, yDim: dim, breakdownDim: 'none',
  topN: 18, sortOrder: 'metric_desc', hideUnknown: true,
});

const { engine, close } = await openSnapshot(process.argv[2]);
try {
  const catalog = await engine.queryFilterCount({
    ...filters, media: 'all', excludeInvalidDates: false, excludeVirtualCopies: false,
  });
  const summary = await engine.querySummaryKpis(filters);
  const develop = await engine.queryDevelopStats(filters);
  const timeline = await engine.queryExplorer(monthly, filters);
  const months = new Set(timeline.map(row => row.x_val)).size;
  const represented = timeline.reduce((sum, row) => sum + row.row_count, 0);
  console.log(`Node ${process.version} · ${catalog} entries · ${summary.totalShots} default photos`);
  console.log(`${summary.pickedCount} picked · ${summary.rated3PlusCount} rated 3★ or higher · ${develop.virtualCopies} virtual copies`);
  console.log(`Camera model timeline · ${months} months · ${represented} photos represented`);
  console.log('One warm-up and five timed runs per operation');
  await measure('Reapply cleanup', () => engine.applyCleanupRules(rules));
  await measure('Overview KPIs', () => engine.querySummaryKpis(filters));
  // Change the population outside each timed run to invalidate every
  // option query. Keep repeated reads separate from a full refresh.
  const options = () => engine.queryFilterOptions(filters);
  await measure('Filter options', options, () =>
    engine.queryFilterOptions({ ...filters, excludeVirtualCopies: false }));
  await measure('Filter options (hit)', options);
  await measure('Culling cards', () => engine.queryCullingKpis(filters));
  await measure('Keywords/collections', () => Promise.all([
    engine.queryExplorer(tags('keyword'), filters),
    engine.queryExplorer(tags('collection'), filters),
  ]));
  await measure('Develop statistics', () => engine.queryDevelopStats(filters));
  await measure('Monthly by model', () => engine.queryExplorer(monthly, filters));
} finally {
  close();
}
