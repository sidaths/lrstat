import { beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

let engine: DuckDbEngine;
const filters = createDefaultFilters();

beforeAll(async () => {
  const encoder = createPhotoArrowAccumulator();
  for (const photo of createAnalyticsCatalog()) encoder.append(photo);
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('checks enabled patterns in DuckDB even when no current camera needs them', async () => {
  const rules = createDefaultCleanupRules();
  // A lookahead compiles in JavaScript but cannot be evaluated by DuckDB.
  const rx = { id: 'future', pattern: '(?=Future)', replacement: 'X', enabled: false };
  rules.camera.regexes.push(rx);
  await engine.applyCleanupRules(rules);
  rx.enabled = true;
  await expect(engine.applyCleanupRules(rules)).rejects.toThrow(/camera.*pattern/i);
  expect(await engine.queryFilterCount(filters)).toBe(11);
});

it('accepts patterns specific to the engine that actually applies the rule', async () => {
  const rules = createDefaultCleanupRules();
  rules.camera.regexes.push({ id: 'body', pattern: '(?i)^canon ', replacement: 'Kit ', enabled: true });
  rules.camera.postRegexes!.push({ id: 'finish', pattern: '(?i)^kit ', replacement: 'Lab ', enabled: true });
  rules.cameraBrand.regexes.unshift({ id: 'brand', pattern: '(?i)^lab ', replacement: 'Test', enabled: true });
  rules.country.regexes.push({ id: 'sql', pattern: '(?i)^unknown$', replacement: 'Unspecified', enabled: true });
  rules.lens.postRegexes!.push({ id: 'post', pattern: '(?i)^rf50.*', replacement: 'Prime', enabled: true });
  rules.cropFactor.regexes.push({ id: 'js', pattern: '^Canon(?= EOS)', replacement: '1.5', enabled: true });
  await engine.applyCleanupRules(rules);
  expect((await engine.queryRawValueAudit('country'))[0].cleaned_value).toBe('Unspecified');
  expect((await engine.queryRawValueAudit('lens')).map(r => r.cleaned_value)).toContain('Prime');
  expect(await engine.queryCameraValues()).toContainEqual(
    expect.objectContaining({ raw: 'Canon EOS R5', key: 'Kit EOS R5', name: 'Lab EOS R5', brand: 'Test' })
  );
  expect(await engine.queryRawValueAudit('cropFactor')).toContainEqual(
    expect.objectContaining({ raw_value: 'Lab EOS R5', crop_factor: 1.5, source: 'override' })
  );
  await engine.applyCleanupRules(createDefaultCleanupRules());
});

it('keeps each crop factor with its own source when camera names merge', async () => {
  const rules = createDefaultCleanupRules();
  rules.camera.aliases.push({ id: 'merge', from: 'NIKON Z 6', to: 'Canon EOS R5', enabled: true });
  rules.cropFactor.aliases.push({ id: 'crop', from: 'NIKON Z 6', to: '0.833', enabled: true });
  await engine.applyCleanupRules(rules);
  try {
    expect(await engine.queryRawValueAudit('cropFactor')).toEqual([
      {
        camera_raw: 'Canon EOS R5', raw_value: 'Canon EOS R5', photo_count: 9,
        cleaned_value: '1×', crop_factor: 1, source: 'database',
      },
      {
        camera_raw: 'NIKON Z 6', raw_value: 'Canon EOS R5', photo_count: 8,
        cleaned_value: '0.833×', crop_factor: 0.833, source: 'override',
      },
    ]);
  } finally {
    await engine.applyCleanupRules(createDefaultCleanupRules());
  }
});

it('rejects invalid crop factors and malformed lists before publishing', async () => {
  const rules = createDefaultCleanupRules();
  rules.cropFactor.aliases.push({ id: 'bad', from: 'Future', to: '0', enabled: true });
  await expect(engine.applyCleanupRules(rules)).rejects.toThrow(/crop factor/i);
  const malformed = { ...rules, camera: { ...rules.camera, aliases: {} } } as typeof rules;
  await expect(engine.applyCleanupRules(malformed)).rejects.toThrow(/camera.*aliases/i);
});

it('identifies the field and exact rule when a post-cleanup pattern fails', async () => {
  const rules = createDefaultCleanupRules();
  rules.camera.postRegexes!.push({ id: 'typo', pattern: '[', replacement: '', enabled: true });
  await expect(engine.applyCleanupRules(rules)).rejects.toThrow(/camera.*pattern.*\[/i);
});

it('rolls back materialized rows and lens decisions on a failed workspace save', async () => {
  const before = await engine.queryFilterOptions(filters);
  const gearBefore = engine.gearBrands;
  const lenses = await engine.queryLensReview();
  const next = createDefaultCleanupRules();
  next.camera.aliases.push({ id: 'alias', from: 'Canon EOS R5', to: 'New camera', enabled: true });
  const decision = {
    id: 'rule', enabled: true, cameraRaw: 'Canon EOS R5', lensRaw: 'RF50mm F1.8 STM', model: 'New lens',
  };
  await expect(engine.applyCleanupRules(next, [decision], () => {
    throw new Error('Storage full');
  })).rejects.toThrow('Storage full');
  expect(await engine.queryFilterOptions(filters)).toEqual(before);
  expect(engine.gearBrands).toBe(gearBefore);
  expect(await engine.queryLensReview()).toEqual(lenses);

  // A subsequent valid edit must still work on this connection.
  await engine.applyCleanupRules(next, [decision]);
  expect(engine.gearBrands.cameras.has('New camera')).toBe(true);
  expect((await engine.queryFilterOptions(filters)).cameras.map(c => c.value)).toContain('New camera');
  expect((await engine.queryLensReview()).some(row => row.model === 'New lens')).toBe(true);
});
