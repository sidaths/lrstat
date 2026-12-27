import { beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { previewReview, queryReviewValues, reviewChanged } from '../cleanupReview';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

let engine: DuckDbEngine;
let rawValueAudit: Awaited<ReturnType<typeof openAnalyticsCatalog>>['rawValueAudit'];
const canon = 'Canon EOS R5';
const nikon = 'NIKON Z 6';
const shared = 'Studio camera';
const lens = 'Sigma 85mm F1.4 DG HSM Art';

beforeAll(async () => {
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  const countries = ['JP/Japan', 'Japan', 'England', 'United Kingdom', ''];
  countries.forEach((country_raw, i) => encoder.append({
    ...photos[i], country_raw, camera_raw: i < 3 ? canon : nikon,
    camera_sn: i === 0 ? 'A' : 'B', lens_raw: i < 3 ? lens : 'NIKKOR Z 35mm f/1.8 S',
  }));
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  rawValueAudit = catalog.rawValueAudit;
  return catalog.close;
});

function mergedCameras() {
  const rules = createDefaultCleanupRules();
  rules.camera.aliases.push(...[canon, nikon].map(from => ({ id: from, from, to: shared, enabled: true })));
  return rules;
}

// Both cameras are full frame. A 1× override changes the source alone.
it.each([1.5, 1])('applies a %s× override to both recorded models by display name', async factor => {
  const rules = mergedCameras();
  await engine.applyCleanupRules(rules);
  const rows = await queryReviewValues(engine, 'cropFactor', rules, []);
  expect(rows.map(r => [r.key, r.name, r.count])).toEqual([[canon, '1', 3], [nikon, '1', 2]]);
  const preview = await previewReview(engine, 'cropFactor', rules, rows, [], shared, `${factor}×`);
  expect(preview).toMatchObject({ matched: 5, changed: 5, willMerge: false });
  for (const { before, after } of preview.changes) {
    expect(before.camera?.source).toBe('database');
    expect(after.camera).toMatchObject({ crop: factor, cropKey: shared, source: 'override' });
    expect(reviewChanged('cropFactor', before, after)).toBe(true);
  }
  expect(await queryReviewValues(engine, 'cropFactor', rules, [])).toEqual(rows);
  await engine.applyCleanupRules(preview.rules);
  expect(await queryReviewValues(engine, 'cropFactor', preview.rules, [])).toEqual(preview.changes.map(c => c.after));
});

it('counts a matching display override separately from items protected by an earlier recorded override', async () => {
  const rules = mergedCameras();
  rules.cropFactor.aliases = [
    { id: 'first', from: canon, to: '1.2', enabled: true },
    { id: 'second', from: shared, to: '1.4', enabled: true },
  ];
  await engine.applyCleanupRules(rules);
  const rows = await queryReviewValues(engine, 'cropFactor', rules, []);
  const preview = await previewReview(engine, 'cropFactor', rules, rows, [], shared, '1.5');
  expect(preview).toMatchObject({ matched: 5, changed: 2, changes: [
    { after: { id: canon, name: '1.2', camera: { cropAliasId: 'first' } } },
    { after: { id: nikon, name: '1.5', camera: { cropAliasId: 'second' } } },
  ] });
  expect(reviewChanged('cropFactor', rows[0], preview.changes[0].after)).toBe(false);
  await engine.applyCleanupRules(preview.rules);
  expect(await queryReviewValues(engine, 'cropFactor', preview.rules, [])).toEqual(preview.changes.map(c => c.after));
});

it('updates the effective brand mapping in place without activating a disabled duplicate', async () => {
  const rules = mergedCameras();
  const off = { id: 'off', from: shared, to: 'Disabled', enabled: false };
  const active = { id: 'active', from: shared, to: 'Original', enabled: true };
  rules.cameraBrand.aliases = [off, active];
  const original = structuredClone(rules.cameraBrand.aliases);
  await engine.applyCleanupRules(rules);
  const rows = await queryReviewValues(engine, 'cameraBrand', rules, []);
  expect(rows.map(r => [r.id, r.key, r.name])).toEqual([[canon, shared, 'Original'], [nikon, shared, 'Original']]);
  const preview = await previewReview(engine, 'cameraBrand', rules, rows, [], shared, '  New brand ');
  expect(preview).toMatchObject({ matched: 5, changed: 5, willMerge: false });
  expect(rules.cameraBrand.aliases).toEqual(original);
  expect(preview.rules.cameraBrand.aliases).toEqual([off, { ...active, to: 'New brand' }]);
  await engine.applyCleanupRules(preview.rules);
  expect(await queryReviewValues(engine, 'cameraBrand', preview.rules, [])).toEqual(preview.changes.map(c => c.after));
});

it('counts the new chart label of a personal decision even when its assigned brand stays the same', async () => {
  const rules = createDefaultCleanupRules();
  const decisions = [{ id: 'personal', enabled: true, cameraRaw: canon, lensRaw: lens, body: 'A', brand: 'Sigma' }];
  await engine.applyCleanupRules(rules, decisions);
  const rows = await queryReviewValues(engine, 'lensBrand', rules, decisions);
  const preview = await previewReview(engine, 'lensBrand', rules, rows, decisions, lens, 'Studio');
  expect(preview).toMatchObject({ matched: 3, changed: 3, willMerge: false });
  expect(new Set(preview.changes.map(c => c.after.id)).size).toBe(2);
  const personal = preview.changes.find(c => c.before.lens?.choice)!;
  expect(personal.before).toMatchObject({ count: 1, name: 'Sigma', lens: { chartName: lens } });
  expect(personal.after).toMatchObject({ name: 'Sigma', lens: { chartName: lens + ' · Sigma', brandSource: 'assigned' } });
  expect(reviewChanged('lensBrand', personal.before, personal.after)).toBe(true);
  await engine.applyCleanupRules(preview.rules, decisions);
  const options = await engine.queryFilterOptions(createDefaultFilters());
  expect(options.lenses).toContainEqual(expect.objectContaining({ value: lens + ' · Sigma', count: 1 }));
  expect(options.lenses).toContainEqual(expect.objectContaining({ value: lens + ' · Studio', count: 2 }));
});

it('requires approval for all existing country spellings outside the selected key', async () => {
  const rules = createDefaultCleanupRules();
  rules.country.regexes.push({ id: 'prefix', pattern: '^JP/(.*)$', replacement: '\\1', enabled: true });
  await engine.applyCleanupRules(rules);
  const rows = await queryReviewValues(engine, 'country', rules, []);
  const preview = await previewReview(engine, 'country', rules, rows, [], 'Japan', 'United Kingdom');
  expect(preview).toMatchObject({ matched: 2, changed: 2, willMerge: true });
  expect(preview.changes.map(c => c.before.raw).sort()).toEqual(['JP/Japan', 'Japan']);
  expect(preview.merged.map(r => r.raw).sort()).toEqual(['England', 'United Kingdom']);
  expect(rawValueAudit('country').filter(r => r.cleaned_value === 'Japan')).toHaveLength(2);
  const fresh = await previewReview(engine, 'country', rules, rows, [], 'Japan', 'Nippon');
  expect(fresh).toMatchObject({ changed: 2, willMerge: false, merged: [] });
});
