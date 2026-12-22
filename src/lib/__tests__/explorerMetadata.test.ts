import { afterAll, beforeAll, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { explorerCsv } from '../explorerCsv';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

let catalog: Awaited<ReturnType<typeof openAnalyticsCatalog>>;
const filters = createDefaultFilters();
const table: ExplorerChartConfig = {
  ...DEFAULT_EXPLORER_CONFIG,
  chartType: 'table',
  breakdownDim: 'none',
};

beforeAll(async () => {
  const [canon, nikon, , otherNikon] = createAnalyticsCatalog();
  const photos = createPhotoArrowAccumulator();
  photos.append(canon);
  photos.append(nikon);
  photos.append(otherNikon);
  photos.append({ ...canon, id: 20, lens_raw: '', focal_length: null });
  photos.append({ ...canon, id: 21, lens_raw: '20-40mm F4' });
  photos.append({ ...canon, id: 22, lens_raw: 'Assigned 50mm' });
  photos.append({ ...canon, id: 23, camera_raw: 'DSC-RX100', lens_raw: '28-100mm F1.8-4.9' });
  photos.append({ ...canon, id: 24, lens_raw: 'Vintage 40mm' });
  catalog = await openAnalyticsCatalog(photos.finish());
  const rules = createDefaultCleanupRules();
  rules.cropFactor.aliases.push({ id: 'crop', from: 'Nikon Z 6', to: '2', enabled: true });
  rules.lensBrand.aliases.push({ id: 'brand', from: 'Vintage 40mm', to: 'Saved Optics', enabled: true });
  await catalog.engine.applyCleanupRules(rules, [
    { id: 'lens', cameraRaw: canon.camera_raw, lensRaw: 'Assigned 50mm', brand: 'Fixture Optics', enabled: true },
  ]);
});

afterAll(() => catalog?.close());

it('shows all 35mm sources and hides missing readings on request', async () => {
  const config = { ...table, xDim: 'focal_length_35mm_source' } as const;
  const rows = await catalog.engine.queryExplorer(config, filters);
  expect(rows.map(row => [row.x_val, row.row_count])).toEqual([
    ['Camera Database', 5], ['Crop Factor Override', 1], ['Native EXIF', 1],
  ]);
  expect(await catalog.engine.queryExplorerPage(config, filters, 0)).toEqual({ rows, totalRows: 3 });

  const showAll = { ...config, hideUnknown: false };
  const all = await catalog.engine.queryExplorer(showAll, filters);
  expect(all.at(-1)).toMatchObject({ x_val: 'Unknown', row_count: 1 });
  expect(explorerCsv(showAll, all, 'photos').split('\n').slice(1)).toEqual([
    '"Camera Database","Total",5,5,photos,,,',
    '"Crop Factor Override","Total",1,1,photos,,,',
    '"Native EXIF","Total",1,1,photos,,,',
    '"Unknown","Total",1,1,photos,,,',
  ]);
});

it('keeps distinct lens resolution outcomes in a breakdown', async () => {
  const config: ExplorerChartConfig = {
    ...table, chartType: 'bar', breakdownDim: 'lens_brand_source',
  };
  const rows = await catalog.engine.queryExplorer(config, filters);
  expect(rows.map(row => [row.series_val, row.row_count])).toEqual([
    ['Confirmed', 3], ['Inferred', 1], ['Missing Lens Description', 1],
    ['Saved Rule', 1], ['Snapshot Decision', 1], ['Unresolved', 1],
  ]);
});

it('keeps missing focal length as its own breakdown when requested', async () => {
  const config = {
    ...table, chartType: 'bar', breakdownDim: 'focal_length_35mm_source',
    showUnknownBreakdown: true, topN: 2,
  } as const;
  const rows = await catalog.engine.queryExplorer(config, filters);
  expect(rows.map(row => [row.series_val, row.row_count])).toEqual([
    ['Camera Database', 5], ['Crop Factor Override', 1], ['Other', 1], ['Unknown', 1],
  ]);
});
