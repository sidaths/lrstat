import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { LensDecision } from '../../types/photo';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { lensGroupId, missingLensSpecs, pendingLenses } from '../lensQueue';
import { classifyLensSpeed } from '../lensSpecsParser';
import type { LensSpecOverride } from '../lensSpecOverrides';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const model = 'Studio Series 7';
const specs: LensSpecOverride = { maker: 'Acme', model, focal: [20, 35], maxAp: [3.2, 4.5] };
const cameraRaw = 'Canon EOS R5';
const lensRaw = 'Manual';
const decisions: LensDecision[] = [
  { enabled: true, id: 'one', cameraRaw, lensRaw, body: 'A', model, brand: 'Acme' },
  { enabled: true, id: 'two', cameraRaw, lensRaw, body: 'B', model, brand: 'Other Optics' },
  { enabled: true, id: 'three', cameraRaw: 'Canon EOS R6', lensRaw: 'Manual B', model, brand: 'Acme' },
  { enabled: true, id: 'left', cameraRaw, lensRaw, body: 'D', unresolved: true },
];

async function openCatalog() {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  for (const [index, d] of decisions.entries()) {
    encoder.append({ ...photo, id: index + 1, camera_raw: d.cameraRaw, camera_sn: d.body ?? 'C',
      lens_raw: d.lensRaw, focal_length: 28, aperture: 8, capture_time: '2024-01-01T00:00:00' });
  }
  return openAnalyticsCatalog(encoder.finish());
}

it('applies one model definition across reports and cameras without changing other identities or EXIF', async () => {
  const { engine, countMatching, close } = await openCatalog();
  const rules = createDefaultCleanupRules();
  const filters = createDefaultFilters();
  const variable = { ...filters, lensTraits: ['Variable aperture'] };
  const groups = async () => pendingLenses(await engine.queryLensReview());
  try {
    await engine.applyCleanupRules(rules, decisions);
    const pending = await groups();
    expect(pending.map(g => g.decisionId).sort()).toEqual(['one', 'three', 'two']);
    expect(engine.cleanupNeeds.lens).toEqual(new Set(pending.map(lensGroupId)));
    expect(engine.cleanupNeeds.lensBrand.size).toBe(0);
    expect(pending.map(missingLensSpecs)).toEqual(Array(3).fill(['focal length', 'maximum aperture']));

    await engine.applyCleanupRules(rules, decisions, undefined, [{ ...specs, maxAp: undefined }]);
    expect((await groups()).find(g => g.decisionId === 'one')?.specs?.lensType).toBe('Zoom');
    expect(missingLensSpecs((await groups()).find(g => g.decisionId === 'one')!)).toEqual(['maximum aperture']);
    expect(await engine.queryFilterCount({ ...filters, lensTypes: ['Zoom'] })).toBe(2);
    expect(await engine.queryFilterCount(variable)).toBe(0);

    await engine.applyCleanupRules(rules, decisions, undefined, [specs]);
    expect((await groups()).map(g => g.decisionId)).toEqual(['two']);
    expect(engine.cleanupNeeds.lens.size).toBe(1);
    const resolved = (await engine.queryLensReview()).filter(row => row.specs?.specSource === 'user');
    expect(resolved.map(row => row.decisionId).sort()).toEqual(['one', 'three']);
    expect(resolved.reduce((total, row) => total + row.count, 0)).toBe(2);
    for (const row of resolved) {
      expect(row.specs).toMatchObject({ focalMin: 20, focalMax: 35, maxApWide: 3.2, maxApTele: 4.5 });
    }
    expect(countMatching(filters, 'focal_length = 28 AND aperture = 8')).toBe(4);
    const speed = classifyLensSpeed(3.2);
    expect(await engine.queryFilterCount({ ...filters, lensSpeedClasses: [speed], lensApertureTypes: ['Variable'] })).toBe(2);
    expect(await engine.queryFilterCount(variable)).toBe(2);
    const traits = await engine.queryExplorer({
      chartType: 'bar', xDim: 'lens_trait', breakdownDim: 'none',
      yDim: 'month', metric: 'count', sortOrder: 'dim_asc', topN: 10, hideUnknown: true,
    }, filters);
    expect(traits).toMatchObject([{ x_val: 'Variable aperture', row_count: 2 }]);
    const chart = await engine.queryExplorer({
      chartType: 'stacked_hbar', xDim: 'lens_type', breakdownDim: 'lens_speed_class',
      yDim: 'month', metric: 'count', sortOrder: 'metric_desc', topN: 10, hideUnknown: true,
    }, filters);
    expect(chart).toMatchObject([{ x_val: 'Zoom', series_val: speed, row_count: 2 }]);

    await expect(engine.applyCleanupRules(rules, decisions, () => { throw new Error('storage full'); }, []))
      .rejects.toThrow('storage full');
    expect((await groups()).map(g => g.decisionId)).toEqual(['two']);
    expect(engine.cleanupNeeds.lens.size).toBe(1);
    expect(await engine.queryFilterCount({ ...filters, lensSpeedClasses: [speed] })).toBe(2);
    expect(await engine.queryFilterCount(variable)).toBe(2);
    await engine.applyCleanupRules(rules, decisions, undefined, []);
    expect(await engine.queryFilterCount(variable)).toBe(0);
    expect(await groups()).toEqual(pending);
    expect(await engine.queryFilterCount({ ...filters, lensTypes: ['Zoom'] })).toBe(0);
  } finally { close(); }
});
