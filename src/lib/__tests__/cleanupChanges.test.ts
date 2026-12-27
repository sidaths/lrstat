import { beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { resolveCameras } from '../cameraMetadata';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import type { DuckDbEngine } from '../duckdbEngine';
import { buildSensorFormatSql, createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

let engine: DuckDbEngine;
let rawValueAudit: Awaited<ReturnType<typeof openAnalyticsCatalog>>['rawValueAudit'];
const filters = createDefaultFilters();

beforeAll(async () => {
  const encoder = createPhotoArrowAccumulator();
  for (const photo of createAnalyticsCatalog()) encoder.append(photo);
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  rawValueAudit = catalog.rawValueAudit;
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
  expect(rawValueAudit('country')[0].cleaned_value).toBe('Unspecified');
  expect(rawValueAudit('lens').map(r => r.cleaned_value)).toContain('Prime');
  expect(await engine.queryCameraValues()).toContainEqual(
    expect.objectContaining({ raw: 'Canon EOS R5', key: 'Kit EOS R5', name: 'Lab EOS R5', brand: 'Test' })
  );
  expect(await engine.queryCameraValues()).toContainEqual(
    expect.objectContaining({ name: 'Lab EOS R5', crop: 1.5, source: 'override' })
  );
  await engine.applyCleanupRules(createDefaultCleanupRules());
});

it('keeps each crop factor with its own source when camera names merge', async () => {
  const rules = createDefaultCleanupRules();
  rules.camera.aliases.push({ id: 'merge', from: 'NIKON Z 6', to: 'Canon EOS R5', enabled: true });
  rules.cropFactor.aliases.push({ id: 'crop', from: 'NIKON Z 6', to: '0.833', enabled: true });
  await engine.applyCleanupRules(rules);
  try {
    expect(await engine.queryCameraValues()).toMatchObject([
      { raw: 'Canon EOS R5', name: 'Canon EOS R5', count: 9, crop: 1, source: 'database' },
      { raw: 'NIKON Z 6', name: 'Canon EOS R5', count: 8, crop: 0.833, source: 'override' },
    ]);
  } finally {
    await engine.applyCleanupRules(createDefaultCleanupRules());
  }
});

it('classifies sensor formats at the cleanup SQL boundaries', async () => {
  const samples: [number | null, string][] = [
    [null, 'Unknown'], [-1, 'Unknown'], [0, 'Unknown'],
    [0.79, 'Medium Format'], [0.8999, 'Medium Format'], [0.9, 'Full Frame'],
    [1, 'Full Frame'], [1.005, 'Full Frame'], [1.15, 'Full Frame'], [1.1501, 'APS-H'],
    [1.3, 'APS-H'], [1.4, 'APS-H'], [1.4001, 'APS-C'], [1.53, 'APS-C'], [1.62, 'APS-C'],
    [1.75, 'APS-C'], [1.7501, 'Micro Four Thirds'], [2, 'Micro Four Thirds'],
    [2.2, 'Micro Four Thirds'], [2.2001, '1-inch'], [2.73, '1-inch'], [3.1, '1-inch'],
    [3.1001, 'Compact / Small'], [4.6, 'Compact / Small'], [5.64, 'Compact / Small'],
  ];
  const values = samples.map(([factor], index) => `(${index}, ${factor ?? 'NULL'}::DOUBLE)`).join(', ');
  const rows = await engine['runRows']<{ format: string }>(`
    SELECT ${buildSensorFormatSql('factor')} AS format
    FROM (VALUES ${values}) AS samples(idx, factor) ORDER BY idx
  `);
  expect(rows.map(row => row.format)).toEqual(samples.map(([, expected]) => expected));
});

it('resolves crop overrides from raw and display aliases before patterns', async () => {
  const rules = createDefaultCleanupRules();
  rules.camera.aliases.unshift(
    { id: 'display', from: 'RAW-CAM', to: 'Custom Body', enabled: true },
    { id: 'recorded', from: 'Custom Body', to: 'Renamed Body', enabled: true },
    { id: 'sony', from: 'ILCE-7RM4', to: 'Sony a7R Mark 4', enabled: true },
  );
  rules.cropFactor = {
    aliases: [
      { id: 'exact', from: 'Custom Body', to: '1.3', enabled: true },
      { id: 'disabled', from: 'ILCE-7RM4', to: '1.2', enabled: false },
      { id: 'invalid', from: 'Bad Value', to: 'not-a-number', enabled: true },
    ],
    regexes: [
      { id: 'overridden', pattern: '^Custom', replacement: '1.8', enabled: true },
      { id: 'phone', pattern: '^iPhone\\s+15', replacement: '4.5', enabled: true },
      { id: 'disabled-pattern', pattern: '^Disabled', replacement: '2.0', enabled: false },
    ],
  };
  const recorded = ['RAW-CAM', 'Custom Body', 'ILCE-7RM4', 'Bad Value', 'iPhone 15 Pro Max', 'Disabled Cam'];
  const rows = await resolveCameras(rules, Promise.resolve(null), engine['runRows'].bind(engine),
    recorded.map(raw => ({ raw, key: raw, count: 1 })));
  expect(rows.map(({ name, crop, source }) => [name, crop, source])).toEqual([
    ['Custom Body', 1.3, 'override'],
    ['Renamed Body', 1.3, 'override'],
    ['Sony a7R Mark 4', null, 'unmatched'],
    ['Bad Value', null, 'unmatched'],
    ['iPhone 15 Pro Max', 4.5, 'override'],
    ['Disabled Cam', null, 'unmatched'],
  ]);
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
