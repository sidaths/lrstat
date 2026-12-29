import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import type { LensDecision } from '../../types/photo';
import { resolveLenses } from '../lensReview';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const defaults = createDefaultFilters();
const raw = '24.0-70.0 mm f/2.8';
const named = 'TAMRON SP 24-70mm F2.8 Di VC USD A007N';
const decision: LensDecision = {
  id: 'choice', cameraRaw: 'NIKON D800', lensRaw: raw, enabled: true, brand: 'Brand A',
};

it('does not turn a manufacturer and bare focal length into a confirmed model', () => {
  const [lens] = resolveLenses([{
    cameraRaw: 'Body', lensRaw: 'Sony 50mm', model: 'Sony 50mm', brand: 'Sony', decisionId: null,
  }], createDefaultCleanupRules(), []);
  expect(lens).toMatchObject({ brandSource: 'confirmed', modelSource: 'unresolved' });
});

it('applies a global brand mapping entered against the displayed built-in model', () => {
  const context = { cameraRaw: 'DSC-RX100', lensRaw: '28-100mm F1.8-4.9', model: '28-100mm F1.8-4.9',
    brand: null, decisionId: null };
  const rules = createDefaultCleanupRules();
  const [original] = resolveLenses([context], rules, []);
  rules.lensBrand.aliases.push({ id: 'brand', from: original.model, to: 'My brand', enabled: true });
  expect(resolveLenses([context], rules, [])[0]).toMatchObject({
    brand: 'My brand', brandSource: 'saved', modelSource: 'inferred',
  });
  // An earlier rule keyed by the original text takes precedence over
  // speculative changes to that text, including a new fixed-camera lookup.
  expect(resolveLenses([{ ...context, brand: 'Sony' }], rules, [])[0]).toMatchObject({
    model: context.lensRaw, modelSource: 'unresolved', brand: 'Sony', brandSource: 'saved',
  });
});

// Keep camera serials synthetic. The date interval includes both endpoints.
async function fixture() {
  const encoder = createPhotoArrowAccumulator();
  const base = createAnalyticsCatalog()[0];
  const entries = [
    ['NIKON D800', 'B1', raw, '2022-01-01'],
    ['NIKON D800', 'B1', raw, '2022-12-31'],
    ['NIKON D800', 'B1', raw, '2023-01-01'],
    ['NIKON D800', 'B2', raw, '2022-01-01'],
    ['NIKON D800', 'B1', raw, null],
    ['NIKON D700', 'B3', raw, '2022-01-02'],
    ['NIKON D800', 'B1', named, '2022-03-01'],
    ['NIKON D800', 'B4', 'Sigma 24-70mm F2.8 DG DN', '2022-04-01'],
    ['ILCE-7RM2', 'B5', 'EF100-400mm f/4.5-5.6L IS II USM', '2022-01-01'],
    ['NIKON D800', 'B1', '0.0 mm f/0.0', '2022-04-01'],
    ['DSC-RX100', '', '28-100mm F1.8-4.9', '2022-02-01'],
    ['DSC-RX100', '', '10.4-37.1 mm f/1.8-4.9', '2022-02-01'],
    ['ILCE-7RM2', 'B5', '28-100mm F1.8-4.9', '2022-02-01'],
    ['ILCE-7RM2', 'B5', 'E 150-500mm F5-6.7 A057', '2022-02-01'],
  ] as const;
  entries.forEach(([camera_raw, camera_sn, lens_raw, capture_time], i) => {
    encoder.append({ ...base, id: i + 1, camera_raw, camera_sn, lens_raw, capture_time });
  });
  return openAnalyticsCatalog(encoder.finish());
}

it('isolates one brand per selection even for identical model labels in different scopes', async () => {
  const { engine, rawValueAudit, close } = await fixture();
  try {
    const other = { ...decision, id: 'other', cameraRaw: 'NIKON D700', brand: 'Brand B' };
    const rules = createDefaultCleanupRules();
    rules.lens.regexes.push({
      id: 'reported', enabled: true, pattern: '^24\\.0-(70)\\.0 mm f/2\\.8$', replacement: 'Reported zoom \\1',
    });
    rules.lens.aliases.push({ id: 'reviewed', enabled: true, from: 'Reported zoom 70', to: 'Reviewed zoom' });
    rules.lens.postRegexes!.push({
      id: 'display', enabled: true, pattern: '^Reviewed zoom$', replacement: 'Current zoom',
    });
    await engine.applyCleanupRules(rules, [decision, other]);
    const facets = await engine.queryFilterOptions(defaults);
    const a = facets.lenses.find(l => l.brands.includes('Brand A'))!;
    const b = facets.lenses.find(l => l.brands.includes('Brand B'))!;
    const model = 'Current zoom';
    expect(a).toMatchObject({ value: model + ' · Brand A', count: 4 });
    expect(b).toMatchObject({ value: model + ' · Brand B', count: 1 });
    for (const { value } of [a, b]) {
      expect(engine.filterSearchTerms.lenses.get(value)).toEqual(expect.arrayContaining([
        raw, 'Reported zoom 70', 'Reviewed zoom',
      ]));
    }
    expect(await engine.queryFilterCount({ ...defaults, lenses: [a.value] })).toBe(4);
    expect(await engine.queryFilterCount({ ...defaults, lenses: [b.value] })).toBe(1);
    const mixed = { ...defaults, lenses: [a.value], lensBrands: ['Brand B'] };
    expect(await engine.querySummaryKpis(mixed)).toMatchObject({
      camerasCount: 2, cameraBrandsCount: 1, lensesCount: 2, lensBrandsCount: 2,
    });
    expect(await engine.querySummaryKpis({ ...mixed, excludedLenses: [a.value] }))
      .toMatchObject({ lensBrandsCount: 1 });
    expect(await engine.queryFilterCount(mixed)).toBe(5);
    expect(await engine.queryFilterCount({ ...mixed, excludedLenses: [b.value] })).toBe(4);
    expect(await engine.queryFilterCount({ ...mixed, excludedLenses: [a.value] })).toBe(1);
    expect(await engine.queryFilterCount({ ...mixed, lensesMatchNone: true })).toBe(0);
    const d700 = facets.cameras.find(c => c.value.includes('D700'))!;
    const d800 = facets.cameras.find(c => c.value.includes('D800'))!;
    const restricted = {
      ...mixed, cameraBrands: d800.brands, excludedCameras: [d800.value],
    };
    expect(await engine.queryFilterCount(restricted)).toBe(1);
    expect(await engine.queryFilterCount({ ...defaults, excludedLenses: [a.value] })).toBe(9);
    // A facet must still offer its own excluded options, with the other gear
    // predicate applied. This lets the picker restore individual exclusions.
    const options = await engine.queryFilterOptions({ ...restricted, excludedLenses: [b.value] });
    expect(options.cameras.find(c => c.value === d800.value)?.count).toBe(4);
    expect(options.cameras.find(c => c.value === d700.value)?.count).toBe(0);
    expect(options.lenses.find(l => l.value === b.value)?.count).toBe(1);
    expect(await engine.queryFilterCount(defaults)).toBe(13);
    const audit = rawValueAudit('lensBrand');
    expect(audit.filter(r => r.raw_value === model).map(r => r.cleaned_value).sort()).toEqual(['Brand A', 'Brand B']);
    const chart = await engine.queryExplorer({
      chartType: 'table', xDim: 'lens', yDim: 'month', breakdownDim: 'lens_brand',
      metric: 'count', topN: 20, sortOrder: 'metric_desc', hideUnknown: false,
    }, defaults);
    expect(chart).toContainEqual({ x_val: a.value, series_val: 'Brand A', row_count: 4, metric_val: 4 });
    expect(chart.reduce((n, r) => n + r.row_count, 0)).toBe(13);
  } finally { close(); }
});

it('previews whole scopes, rejects overlap and restores saved rules on undo', async () => {
  const { engine, close } = await fixture();
  try {
    const rules = createDefaultCleanupRules();
    rules.lens.aliases.push({ from: raw, to: 'My lens', enabled: true, id: 'legacy' });
    rules.lensBrand.aliases.push({ from: 'My lens', to: 'Old', enabled: true, id: 'legacy-brand' });
    const choice = { ...decision, model: 'New', body: 'B1', from: '2022-01-01', to: '2022-12-31' };
    expect(await engine.previewLensDecisions([choice, decision])).toEqual([2, 5]);
    await engine.applyCleanupRules(rules, [choice]);
    expect(engine.filterSearchTerms.lenses.get('New')).toContain('My lens');
    expect(engine.filterSearchTerms.lensBrands.get('Brand A')).toContain('Old');
    const review = (await engine.queryLensReview()).filter(r => r.lensRaw === raw);
    expect(review).toContainEqual(expect.objectContaining({
      decisionId: 'choice', model: 'New', brand: 'Brand A', count: 2,
      modelSource: 'assigned', brandSource: 'assigned',
    }));
    expect(review).toContainEqual(expect.objectContaining({
      cameraRaw: 'NIKON D800', model: 'My lens', brand: 'Old', count: 3,
      modelSource: 'saved', brandSource: 'saved',
    }));
    await expect(engine.applyCleanupRules(rules, [choice, { ...decision, id: 'conflict' }])).rejects.toThrow(/overlap/i);
    expect(await engine.queryGearKpis({ ...defaults, lensBrands: ['Brand A'] })).toMatchObject({
      totalShots: 2, unknownLensBrands: 0, inferredLensBrands: 0,
    });
    await engine.applyCleanupRules(rules, [{ ...choice, enabled: false }]);
    expect(engine.filterSearchTerms.lenses.has('New')).toBe(false);
    expect(await engine.queryFilterCount({ ...defaults, lensBrands: ['Old'] })).toBe(5);
    await engine.applyCleanupRules(rules, [{ ...choice, model: undefined, brand: undefined, unresolved: true }]);
    expect(await engine.queryFilterCount({ ...defaults, lensBrands: ['Old'] })).toBe(3);
    expect((await engine.queryLensReview()).find(r => r.decisionId)).toMatchObject({
      model: raw, brand: 'Unknown', suggestions: [],
    });
  } finally { close(); }
});

it('uses evidence without promoting guesses or rejecting adapted lenses', async () => {
  const { engine, close } = await fixture();
  try {
    const rows = await engine.queryLensReview();
    expect(rows.reduce((n, r) => n + r.count, 0)).toBe(14);
    expect(rows.find(r => r.lensRaw === raw && r.cameraRaw === 'NIKON D800')).toMatchObject({
      brandSource: 'unresolved', modelSource: 'unresolved',
      suggestions: [{
        model: named, brand: 'Tamron', count: 1, body: 'B1',
        firstDate: '2022-03-01', lastDate: '2022-03-01',
      }],
    });
    expect(rows.find(r => r.cameraRaw === 'NIKON D700')?.suggestions).toEqual([]);
    expect(rows.find(r => r.lensRaw.startsWith('EF100'))).toMatchObject({ brand: 'Canon', mount: 'Sony E' });
    expect(rows.find(r => r.lensRaw.startsWith('0.0'))).toMatchObject({ model: 'Unknown', modelSource: 'missing' });
    expect(rows.find(r => r.lensRaw.endsWith('A057'))).toMatchObject({ brand: 'Tamron', brandSource: 'confirmed' });
    const builtIn = rows.filter(r => r.cameraRaw === 'DSC-RX100');
    expect(new Set(builtIn.map(r => r.model)).size).toBe(1);
    expect(builtIn.every(r => r.brandSource === 'inferred' && r.brand === 'Zeiss')).toBe(true);
    expect(rows.find(r => r.cameraRaw === 'ILCE-7RM2' && r.lensRaw.startsWith('28-'))?.brand).toBe('Unknown');
    expect(await engine.queryGearKpis(defaults)).toMatchObject({
      totalShots: 13, unknownLensBrands: 7, inferredLensBrands: 2,
    });
  } finally { close(); }
});

it('never changes filter values for an assignment without any matching photos', async () => {
  const { engine, close } = await fixture();
  try {
    const future = { ...decision, from: '2099-01-01' };
    const before = (await engine.queryFilterOptions(defaults)).lenses;
    expect(await engine.previewLensDecisions([future])).toEqual([0]);
    await engine.applyCleanupRules(createDefaultCleanupRules(), [future]);
    expect((await engine.queryFilterOptions(defaults)).lenses).toEqual(before);
  } finally { close(); }
});

it('keeps direct evidence for the other field when only the model or brand is assigned', async () => {
  const { engine, close } = await fixture();
  try {
    const rules = createDefaultCleanupRules();
    rules.lensBrand.aliases.push({ from: named, to: 'Studio', enabled: true, id: 'studio' });
    const signature = 'E 150-500mm F5-6.7 A057';
    await engine.applyCleanupRules(rules, [{
      id: 'same', cameraRaw: 'ILCE-7RM2', lensRaw: signature, model: signature, enabled: true,
    }]);
    const rows = await engine.queryLensReview();
    expect(rows.find(r => r.lensRaw === signature)).toMatchObject({
      modelSource: 'assigned', brand: 'Tamron', brandSource: 'confirmed',
    });
    expect(rows.find(r => r.lensRaw === named)).toMatchObject({
      modelSource: 'confirmed', brand: 'Studio', brandSource: 'saved',
    });
  } finally { close(); }
});
