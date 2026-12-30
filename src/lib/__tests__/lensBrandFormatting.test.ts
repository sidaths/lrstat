import { beforeAll, expect, it } from 'vitest';
import type { LensDecision } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { previewReview, queryReviewValues } from '../cleanupReview';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import type { DuckDbEngine } from '../duckdbEngine';
import { lensOptions, lensShortcut } from '../lensSuggestions';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const camera = 'NIKON D800';
const studio = 'Studio 35mm F2';
const travel = 'Travel Lens';
const compact = '28-100mm F1.8-4.9';
const canon = 'Canon 50mm';
const zoom = '24.0-70.0 mm f/2.8';
const tamron = 'TAMRON SP 24-70mm F2.8 Di VC USD A007N';
let engine: DuckDbEngine;
let rawValueAudit: Awaited<ReturnType<typeof openAnalyticsCatalog>>['rawValueAudit'];

beforeAll(async () => {
  const encoder = createPhotoArrowAccumulator();
  const base = createAnalyticsCatalog()[0];
  const entries = [
    [camera, 'A', studio, '2022-06-01'],
    [camera, 'A', studio, '2023-06-01'],
    [camera, 'B', studio, '2022-06-01'],
    [camera, 'C', studio, '2022-06-01'],
    [camera, 'A', travel, '2022-06-01'],
    [camera, 'B', travel, '2022-06-01'],
    ['DSC-RX100', '', compact, '2022-06-01'],
    ['Canon EOS R5', 'D', canon, '2022-06-01'],
    [camera, 'E', zoom, '2022-06-01'],
    [camera, 'E', tamron, '2022-06-01'],
  ];
  entries.forEach(([camera_raw, camera_sn, lens_raw, capture_time], i) => {
    encoder.append({ ...base, id: i + 1, camera_raw, camera_sn, lens_raw, capture_time });
  });
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  rawValueAudit = catalog.rawValueAudit;
  return catalog.close;
});

it('formats derived brands in order with DuckDB captures and preserves scoped brands and unresolved choices', async () => {
  const rules = createDefaultCleanupRules();
  rules.lensBrand.regexes.unshift({ id: 'studio', enabled: true, pattern: '^Studio', replacement: 'Workshop' });
  rules.lensBrand.postRegexes = [
    { id: 'off', enabled: false, pattern: '^Workshop$', replacement: 'Disabled' },
    { id: 'capture', enabled: true, pattern: '(?i)^(workshop)$', replacement: '\\1 Optics' },
    { id: 'suffix', enabled: true, pattern: '^Workshop Optics$', replacement: 'Workshop Co.' },
    { id: 'derived', enabled: true, pattern: '^(Nikon|Zeiss)$', replacement: '\\1 Optics' },
    { id: 'unknown', enabled: true, pattern: '^Unknown$', replacement: 'Invented brand' },
  ];
  const scope = { enabled: true, cameraRaw: camera, lensRaw: studio };
  const decisions: LensDecision[] = [
    { ...scope, id: 'brand', body: 'A', to: '2022-12-31', brand: 'Workshop' },
    { ...scope, id: 'model', body: 'B', model: 'Nikkor Z 35mm f/1.8 S' },
    { ...scope, id: 'unresolved', body: 'C', unresolved: true },
  ];
  await engine.applyCleanupRules(rules, decisions);
  const rows = await queryReviewValues(engine, 'lensBrand', rules, decisions);
  const studioRows = rows.filter(row => row.raw === studio);
  expect(studioRows.map(row => ({ id: row.lens?.choice?.id, name: row.name, count: row.count,
    before: row.lens?.beforeFormatting }))).toEqual(expect.arrayContaining([
    { id: undefined, name: 'Workshop Co.', count: 1, before: 'Workshop' },
    { id: 'brand', name: 'Workshop', count: 1, before: 'Workshop' },
    { id: 'model', name: 'Nikon Optics', count: 1, before: 'Nikon' },
    { id: 'unresolved', name: 'Unknown', count: 1, before: 'Unknown' },
  ]));
  expect(rows.find(row => row.raw === compact)?.lens).toMatchObject({
    beforeFormatting: 'Zeiss', brand: 'Zeiss Optics', brandSource: 'inferred', evidence: { winner: 'evidence' },
  });
  const facets = await engine.queryFilterOptions(createDefaultFilters());
  expect(facets.lensBrands).toEqual(expect.arrayContaining([
    { value: 'Workshop Co.', count: 1 }, { value: 'Workshop', count: 1 },
    { value: 'Nikon Optics', count: 1 }, { value: 'Zeiss Optics', count: 1 },
  ]));
  expect(facets.lensBrands.some(brand => brand.value === 'Invented brand')).toBe(false);
  expect(engine.filterSearchTerms.lensBrands.has('Unknown')).toBe(false);
});

it('previews and saves chart labels using the final brand across all groups', async () => {
  const rules = createDefaultCleanupRules();
  rules.lensBrand.aliases.push(
    { id: 'travel', enabled: true, from: travel, to: 'Legacy Optics' },
    { id: 'renamed', enabled: true, from: 'Travel Prime', to: 'Unified Optics' },
  );
  rules.lensBrand.postRegexes = [
    { id: 'unify', enabled: true, pattern: '^Unified (Optics)$', replacement: '\\1' },
  ];
  const decisions: LensDecision[] = [{
    id: 'personal', enabled: true, cameraRaw: camera, lensRaw: travel, body: 'B', brand: 'Optics',
  }];
  await engine.applyCleanupRules(rules, decisions);
  const rows = await queryReviewValues(engine, 'lensBrand', rules, decisions);
  expect(rows.filter(row => row.raw === travel).map(row => row.lens?.chartName).sort()).toEqual([
    `${travel} · Legacy Optics`, `${travel} · Optics`,
  ]);
  const draft = await previewReview(engine, 'lensBrand', rules, rows, decisions, travel, 'Unified Optics');
  expect(draft.changed).toBe(2);
  expect(draft.changes.filter(({ before }) => before.raw === travel).map(({ after }) => after.lens?.chartName))
    .toEqual([travel, travel]);
  await engine.applyCleanupRules(draft.rules, decisions);
  const saved = await queryReviewValues(engine, 'lensBrand', draft.rules, decisions);
  expect(saved.filter(row => row.raw === travel)).toEqual(draft.changes.map(({ after }) => after));
  expect(engine.filterSearchTerms.lensBrands.get('Optics')).toContain('Unified Optics');
  expect(await engine.queryFilterCount({ ...createDefaultFilters(), lenses: [travel], lensBrands: ['Optics'] })).toBe(2);

  const names = await queryReviewValues(engine, 'lens', draft.rules, decisions);
  const rename = await previewReview(engine, 'lens', draft.rules, names, decisions, travel, 'Travel Prime');
  expect(rename.changes.map(({ after }) => [after.name, after.lens?.brand])).toEqual([
    ['Travel Prime', 'Optics'], ['Travel Prime', 'Optics'],
  ]);
});

it('validates an enabled Lens Brands formatting rule even when no brand would match', async () => {
  const rules = createDefaultCleanupRules();
  const invalid = { id: 'future', enabled: false, pattern: '(?=FutureBrand)', replacement: 'Other' };
  rules.lensBrand.postRegexes = [invalid];
  await engine.applyCleanupRules(rules);
  const current = rawValueAudit('lensBrand');
  invalid.enabled = true;
  await expect(engine.applyCleanupRules(rules)).rejects.toThrow(/lens brand.*pattern.*FutureBrand/i);
  expect(rawValueAudit('lensBrand')).toEqual(current);
});

it('keeps reference suggestions when the observed maker has a different display label', async () => {
  const rules = createDefaultCleanupRules();
  rules.lensBrand.postRegexes = [{ id: 'canon', enabled: true, pattern: '^Canon$', replacement: 'Canon Inc.' }];
  await engine.applyCleanupRules(rules);
  const values = await queryReviewValues(engine, 'lensBrand', rules, []);
  expect(values.find(row => row.raw === canon)).toMatchObject({ name: 'Canon Inc.' });
  const rows = await engine.queryLensReview();
  const report = rows.find(row => row.lensRaw === canon)!;
  expect(report).toMatchObject({ brandSource: 'confirmed', modelSource: 'unresolved' });
  const reference = { brand: 'Canon', model: 'Canon EF 50mm f/1.8 STM', mounts: ['Canon EF'] };
  expect(lensOptions(rows, [reference]).potential.get(report)).toEqual([
    expect.objectContaining({ model: reference.model, mounts: ['Canon EF'] }),
  ]);
});

it('keeps the same-body shortcut assignable when final formatting hides the maker', async () => {
  const rules = createDefaultCleanupRules();
  rules.lensBrand.postRegexes = [{ id: 'hide', enabled: true, pattern: '^Tamron$', replacement: '' }];
  await engine.applyCleanupRules(rules);
  const values = await queryReviewValues(engine, 'lensBrand', rules, []);
  expect(values.find(row => row.raw === tamron)).toMatchObject({ name: 'Unknown' });
  const rows = await engine.queryLensReview();
  const report = rows.find(row => row.lensRaw === zoom)!;
  expect(lensShortcut(report, lensOptions(rows, []))).toMatchObject({ model: tamron, brand: 'Tamron' });
});
