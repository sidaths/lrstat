import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { beforeAll, expect, it } from 'vitest';
import type { GlobalFilters } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { selectChartTableRows, type ChartColumn } from '../chartTable';
import type { DuckDbEngine, ExplorerRow } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { formatEditTimeValue } from '../metricPresentation';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const filters = createDefaultFilters();
const view = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'shoot_name', breakdownDim: 'none',
  metric: 'total_edit_seconds', sortOrder: 'metric_desc', topMode: 'all',
} as const;

let engine: DuckDbEngine;

beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const still = { ...photo, develop_history_steps: 2 };
  const coast = { ...still, shoot_name: 'Coast' };
  encoder.append({ ...still, shoot_name: 'Alpine', develop_history_seconds_120: 89.28125 });
  encoder.append({ ...coast, id: 2, develop_history_seconds_120: 59.5, activity_hours: [
    { epoch_hour: 457000, develop_actions: 2, export_events: 0 },
    { epoch_hour: 457001, develop_actions: 3, export_events: 0 },
  ] });
  encoder.append({ ...coast, id: 3, develop_history_seconds_120: 29.8125, capture_time: '2022-02-05T10:00:00' });
  encoder.append({ ...coast, id: 4, develop_history_seconds_120: null });
  encoder.append({ ...coast, id: 5, develop_history_seconds_120: 10, is_virtual_copy: true });
  encoder.append({ ...coast, id: 6, develop_history_seconds_120: 1000, is_video: true });
  encoder.append({ ...still, id: 7, shoot_name: 'Estuary', develop_history_seconds_120: 0 });
  encoder.append({ ...still, id: 8, shoot_name: 'Foothills', develop_history_seconds_120: null });
  encoder.append({ ...still, id: 9, shoot_name: 'Foothills', develop_history_seconds_120: -1 });
  encoder.append({ ...still, id: 10, shoot_name: 'Foothills', develop_history_seconds_120: Infinity });
  encoder.append({ ...still, id: 11, shoot_name: 'Harbour', develop_history_seconds_120: 0.06 });
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('ranks Shoots by unrounded total seconds and distinguishes zero from no estimate', async () => {
  const rows = await engine.queryExplorer(view, filters);
  expect(rows).toMatchObject([
    { x_val: 'Coast', metric_val: 89.3125, eligible_count: 2, row_count: 3 },
    { x_val: 'Alpine', metric_val: 89.28125, eligible_count: 1, row_count: 1 },
    { x_val: 'Harbour', metric_val: 0.06, eligible_count: 1, row_count: 1 },
    { x_val: 'Estuary', metric_val: 0, eligible_count: 1, row_count: 1 },
    { x_val: 'Foothills', metric_val: null, eligible_count: 0, row_count: 3 },
  ]);
  expect(await engine.queryExplorer({ ...view, topMode: 'count', topN: 1 }, filters)).toEqual([rows[0]]);
  const [header, coast, , , estuary, foothills] = explorerCsv(view, rows, filters.media).split('\n');
  expect(header.split(',')).toEqual([
    'x_value', 'series', 'metric_value', 'row_count', 'count_unit',
    'eligible_count', 'denominator_count', 'denominator_scope', 'metric',
  ]);
  expect(coast).toBe('"Coast","Total",89.3125,3,photos,2,,,total_edit_seconds');
  expect(estuary).toBe('"Estuary","Total",0,1,photos,1,,,total_edit_seconds');
  expect(foothills).toBe('"Foothills","Total",,3,photos,0,,,total_edit_seconds');
});

it('divides only by measured stills for average time and respects the capture selection', async () => {
  const average = { ...view, metric: 'avg_edit_seconds' } as const;
  const rows = await engine.queryExplorer(average, filters);
  expect(rows).toMatchObject([
    { x_val: 'Alpine', metric_val: 89.28125, eligible_count: 1 },
    { x_val: 'Coast', metric_val: 44.65625, eligible_count: 2, row_count: 3 },
    { x_val: 'Harbour', metric_val: 0.06, eligible_count: 1 },
    { x_val: 'Estuary', metric_val: 0, eligible_count: 1 },
    { x_val: 'Foothills', metric_val: null, eligible_count: 0 },
  ]);

  const selected: GlobalFilters = { ...filters, shootNames: ['Coast'], media: 'all', excludeVirtualCopies: false };
  expect(await engine.queryExplorer(view, selected)).toMatchObject([
    { x_val: 'Coast', metric_val: 99.3125, eligible_count: 3, row_count: 5 },
  ]);
  const page = await engine.queryExplorerPage({ ...average, chartType: 'table' }, {
    ...selected, dateTo: '2022-01-31',
  }, 0);
  expect(page.rows).toMatchObject([
    { x_val: 'Coast', metric_val: 34.75, eligible_count: 2, row_count: 4 },
  ]);
});

it('matches edit time filters in the chart table and paginated table', async () => {
  const rows = await engine.queryExplorer(view, filters);
  const columns: ChartColumn<ExplorerRow>[] = [{
    id: 'metric', label: 'Edit Time', numeric: true, unit: 's', value: row => row.metric_val,
  }];
  const displayed = formatEditTimeValue(89.3125);
  expect(formatEditTimeValue(89.28125)).toBe(displayed);
  for (const [metric, expected] of [
    ['89.3', ['Alpine', 'Coast']], [displayed, ['Alpine', 'Coast']],
    ['> 89.3', ['Coast']], ['= 0', ['Estuary']], ['0.1s', []],
  ] as const) {
    const query = { filters: { metric }, sort: { column: 'metric', direction: 'ascending' } } as const;
    const local = selectChartTableRows(rows, columns, query);
    expect(local.map(row => row.x_val)).toEqual(expected);
    const page = await engine.queryExplorerPage({ ...view, chartType: 'table' }, filters, 0, query);
    expect(page).toEqual({ rows: local, totalRows: local.length });
  }
});

it('ranks by the full Shoot duration before plotting a capture-month breakdown', async () => {
  const rows = await engine.queryExplorer({
    ...view, breakdownDim: 'month', topMode: 'count', topN: 2, xTopN: 1,
  }, filters);
  expect(rows).toMatchObject([
    { x_val: 'Coast', series_val: 'Jan', metric_val: 59.5, eligible_count: 1, row_count: 2 },
    { x_val: 'Coast', series_val: 'Feb', metric_val: 29.8125, eligible_count: 1, row_count: 1 },
  ]);
});

it('leaves edit times unavailable when an older snapshot has no timing columns', async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  encoder.append({ ...photo, shoot_name: 'Alpine' });
  const current = tableFromIPC(encoder.finish());
  const fields = current.schema.fields.map(field => field.name);
  const legacy = tableToIPC(current.select(fields.filter(name => !name.startsWith('develop_history_'))));
  const catalog = await openAnalyticsCatalog(legacy);
  try {
    for (const metric of ['total_edit_seconds', 'avg_edit_seconds', 'median_edit_seconds_120'] as const) {
      expect(await catalog.engine.queryExplorer({ ...view, metric }, filters)).toMatchObject([
        { x_val: 'Alpine', metric_val: null, eligible_count: 0, row_count: 1 },
      ]);
    }
  } finally {
    catalog.close();
  }
});
