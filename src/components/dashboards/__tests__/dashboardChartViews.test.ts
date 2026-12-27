import { beforeAll, describe, expect, it } from 'vitest';
import { dashboardViews, selectChartView } from '../../../lib/chartViews';
import { buildHeatmapEChartOption } from '../../../lib/chartOptions';
import type { DuckDbEngine, ExplorerRow } from '../../../lib/duckdbEngine';
import { chartIssue } from '../../../lib/explorerRules';
import { populationDetail } from '../../../lib/metricPresentation';
import { createDefaultFilters } from '../../../lib/sqlQueryBuilder';
import { openSnapshot } from '../../../lib/__tests__/analyticsHarness';
import { activityViews, countryViews, gpsYearViews, LOCATION_BREAKDOWN_VIEWS, tagViews, yearViews } from '../dashboardChartViews';
import { FOCAL_LENGTH_VIEWS, topLensViews } from '../gearStats';

const filters = createDefaultFilters();

function categoryCounts(rows: ExplorerRow[]) {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.x_val, (counts.get(row.x_val) ?? 0) + row.row_count);
  return [...counts];
}

describe('dashboard chart views', () => {
  let engine: DuckDbEngine;

  beforeAll(async () => {
    const catalog = await openSnapshot();
    engine = catalog.engine;
    return catalog.close;
  });

  it('packs every label and preserves a selected stack scale on every view', () => {
    const definitions = [
      yearViews('stacked_bar_100'),
      activityViews('photos'),
      topLensViews('stacked_hbar_100'),
      FOCAL_LENGTH_VIEWS,
      countryViews('photos'),
      gpsYearViews('stacked_bar_100'),
      LOCATION_BREAKDOWN_VIEWS,
      tagViews('keyword'),
      tagViews('collection'),
    ];
    for (const views of definitions) {
      const pack = dashboardViews(views, 1);
      expect(pack.viewSwitch).toMatchObject({ active: 1, labels: views.map(view => view.label) });
      views.forEach(({ config }, index) => {
        const view = selectChartView(pack, index);
        expect(chartIssue(view)).toBeNull();
        expect(view).toMatchObject({
          chartType: config.chartType, metric: config.metric, xDim: config.xDim, breakdownDim: config.breakdownDim,
        });
      });
    }
  });

  it('keeps the same categories and counts across compatible breakdown views', async () => {
    const definitions = [
      yearViews('stacked_bar'),
      topLensViews('stacked_hbar'),
      gpsYearViews('stacked_bar'),
      tagViews('keyword'),
      tagViews('collection'),
      FOCAL_LENGTH_VIEWS.slice(0, 2),
    ];
    for (const [base, ...alternates] of definitions) {
      const rows = await engine.queryExplorer(base.config, filters);
      const counts = categoryCounts(rows);
      expect(counts.length, base.label).toBeGreaterThan(0);
      for (const { label, config } of alternates) {
        expect(categoryCounts(await engine.queryExplorer(config, filters)), label).toEqual(counts);
      }
    }
  });

  it('uses the same focal buckets for rates and exposes each group size', async () => {
    const [total, lensType, pickRate] = FOCAL_LENGTH_VIEWS;
    expect(lensType.config.showUnknownBreakdown).toBe(true);
    const [counts, rates] = await Promise.all(
      [total, pickRate].map(({ config }) => engine.queryExplorer(config, filters))
    );
    expect(categoryCounts(rates)).toEqual(categoryCounts(counts));
    expect(rates.every(row => row.metric_val! >= 0 && row.metric_val! <= 100)).toBe(true);
    expect(populationDetail(pickRate.config, rates[0])).toContain(rates[0].row_count.toLocaleString());
  });

  it('counts unique local dates inside the same heatmap cells', async () => {
    const [photos, daysView, calendar] = activityViews('photos');
    expect(calendar).toMatchObject({ label: 'Calendar', config: { chartType: 'calendar' } });
    const cells = await Promise.all([photos, daysView].map(({ config }) => engine.queryHeatmap(
      config.xDim, config.yDim, config.metric, filters, config.hideUnknown
    )));
    expect(cells[1].map(cell => [cell.x_val, cell.y_val, cell.row_count]))
      .toEqual(cells[0].map(cell => [cell.x_val, cell.y_val, cell.row_count]));
    const november2024 = cells.map(view => view.find(cell => cell.x_val === '2024' && cell.y_val === 'Nov'));
    expect(november2024.map(cell => cell?.metric_val)).toEqual([60, 26]);
    const days = buildHeatmapEChartOption(cells[1], 'light', undefined, undefined, undefined, 'adaptive', 'distinct_days');
    expect(days.visualMap).toMatchObject({ text: ['27 days', '0 days'] });
  });

  it('independently ranks countries by days and includes every named country in the table', async () => {
    const [photos, days, table] = countryViews('photos');
    const [photoRows, dayRows, allCountries] = await Promise.all([
      engine.queryExplorer(photos.config, filters),
      engine.queryExplorer(days.config, filters),
      engine.queryExplorerPage(table.config, filters, 0),
    ]);
    expect(photoRows).toHaveLength(18);
    expect(dayRows).toHaveLength(18);
    expect(dayRows.map(row => row.x_val)).not.toEqual(photoRows.map(row => row.x_val));
    expect(allCountries.totalRows).toBe(22);
    expect(allCountries.rows).toHaveLength(22);
    expect(allCountries.rows.slice(0, 18)).toEqual(photoRows);
    expect(allCountries.rows.some(row => row.x_val === 'Unknown')).toBe(false);
  });
});
