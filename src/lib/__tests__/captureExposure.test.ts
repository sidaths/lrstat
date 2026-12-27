import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compensationViews } from '../../components/dashboards/gearStats';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { dashboardViews } from '../chartViews';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const filters = createDefaultFilters();
const year = dashboardViews(compensationViews());
const program = dashboardViews(compensationViews(), 1);
const metering = dashboardViews(compensationViews(), 2);

function catalog() {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  [
    [-1 / 3, 3, 5], [0, 1, 2], [1 / 2, 0, 255], [null, 4, 3],
    [0, 58655, 0], [null, null, null], [1, 1, 6],
  ].forEach(([bias, mode, meter], index) => encoder.append({
    ...photo, id: index + 1, is_virtual_copy: index === 6, xmp_exposure_bias_ev: bias,
    xmp_exposure_program: mode, xmp_metering_mode: meter,
  }));
  return encoder.finish();
}

describe('capture compensation', () => {
  let catalogDb: Awaited<ReturnType<typeof openAnalyticsCatalog>>;
  beforeAll(async () => { catalogDb = await openAnalyticsCatalog(catalog()); });
  afterAll(() => catalogDb.close());

  it('keeps genuine zero separate from missing EV, in natural order', async () => {
    const { engine } = catalogDb;
    const counts = await engine.queryExplorer({
      ...year, chartType: 'bar', xDim: 'exposure_compensation', breakdownDim: 'none', hideUnknown: false,
    }, filters);
    expect(counts.map(row => [row.x_val, row.row_count])).toEqual([
      ['Negative EV', 1], ['0 EV', 2], ['Positive EV', 1], ['Unknown', 2],
    ]);
    const yearly = await engine.queryExplorer(year, filters);
    expect(yearly.reduce((n, r) => n + r.row_count, 0)).toBe(4);
    const copies = await engine.queryExplorer(year, { ...filters, excludeVirtualCopies: false });
    expect(copies.find(r => r.series_val === 'Positive EV')?.row_count).toBe(2);
  });

  it('requires both readings and keeps undefined program and other metering explicit', async () => {
    const { engine } = catalogDb;
    for (const [view, labels] of [
      [program, ['Aperture priority', 'Manual', 'Undefined']],
      [metering, ['Center-weighted average', 'Other metering', 'Pattern']],
    ] as const) {
      const rows = await engine.queryExplorer(view, filters);
      expect(rows.map(row => row.x_val).sort()).toEqual(labels);
      expect(rows.every(row => row.row_count === 1)).toBe(true);
    }
    const withUnknown = await engine.queryExplorer({ ...program, hideUnknown: false }, filters);
    expect(withUnknown.some(r => r.x_val === 'Unknown' && r.series_val === '0 EV')).toBe(true);
  });
});

it('keeps pre-XMP snapshots usable with no invented compensation readings', async () => {
  const table = tableFromIPC(catalog());
  const columns = table.schema.fields.map(f => f.name).filter(name => !name.startsWith('xmp_'));
  const { engine, close } = await openAnalyticsCatalog(tableToIPC(table.select(columns), 'stream'));
  try {
    for (const view of [year, program, metering]) expect(await engine.queryExplorer(view, filters)).toEqual([]);
  } finally {
    close();
  }
});
