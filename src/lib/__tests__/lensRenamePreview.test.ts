import { beforeAll, expect, it } from 'vitest';
import type { LensDecision } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { previewReview, queryReviewValues, reviewChanged } from '../cleanupReview';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const first = 'NIKON D800';
const second = 'NIKON D700';
const raw = 'EXIF: zoom';
const target = "Studio O'Neil";
const compact = '28-100mm F1.8-4.9';
let engine: DuckDbEngine;

beforeAll(async () => {
  const encoder = createPhotoArrowAccumulator();
  const base = createAnalyticsCatalog()[0];
  const entries = [
    [first, 'A', raw, '2022-01-01'],
    [first, 'A', raw, '2022-12-31'],
    [first, 'A', raw, '2023-01-01'],
    [first, 'B', raw, '2022-01-01'],
    [second, 'C', 'zoom', '2022-01-01'],
    [second, 'D', 'zoom', '2022-01-01'],
    [second, 'C', target, '2022-01-01'],
    [second, 'D', target, '2022-01-01'],
    ['DSC-RX100', '', compact, '2022-01-01'],
    [first, 'A', compact, '2022-01-01'],
    [first, 'A', 'Leica 28mm f/1.7', '2022-01-01'],
  ] as const;
  entries.forEach(([camera_raw, camera_sn, lens_raw, capture_time], i) => {
    encoder.append({ ...base, id: i + 1, camera_raw, camera_sn, lens_raw, capture_time });
  });
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

// DuckDB replacement captures and POSIX character classes cannot be
// replayed by JavaScript. Check both sides of the alias against real SQL.
function makeRules() {
  const rules = createDefaultCleanupRules();
  rules.lens.regexes.push({ id: 'pre', enabled: true, pattern: '^EXIF: (.*)$', replacement: '\\1' });
  rules.lens.postRegexes = [{ id: 'post', enabled: true, pattern: '^(Studio): (.*)$', replacement: '\\1 \\2' }];
  rules.lensBrand.regexes.unshift({ id: 'brand', enabled: true, pattern: '^Studio[[:space:]]', replacement: 'Studio' });
  return rules;
}

async function exercise(decisions: LensDecision[], key: string, value: string, rules = makeRules()) {
  await engine.applyCleanupRules(rules, decisions);
  const rows = await queryReviewValues(engine, 'lens', rules, decisions);
  const original = structuredClone({ rules, decisions, rows });
  const preview = await previewReview(engine, 'lens', rules, rows, decisions, key, value);
  expect({ rules, decisions, rows }).toEqual(original);
  expect(await queryReviewValues(engine, 'lens', rules, decisions)).toEqual(rows);
  await engine.applyCleanupRules(preview.rules, decisions);
  const updated = new Map(preview.changes.map(c => [c.before.id, c.after]));
  const saved = await queryReviewValues(engine, 'lens', preview.rules, decisions);
  expect(saved).toEqual(rows.map(r => updated.get(r.id) ?? r));
  return preview;
}

it('renames six matches across two cameras while protecting the assigned body and dates', async () => {
  const rules = makeRules();
  rules.lens.aliases = [
    { id: 'disabled', from: 'zoom', to: 'Inactive', enabled: false },
    { id: 'existing', from: 'zoom', to: 'Old', enabled: true },
  ];
  const preview = await exercise([{
    id: 'assigned', enabled: true, cameraRaw: first, lensRaw: raw, body: 'A',
    from: '2022-01-01', to: '2022-12-31', model: 'Personal model', brand: 'Personal brand',
  }], 'zoom', "Studio: O'Neil", rules);
  expect(preview).toMatchObject({
    matched: 6, changed: 4, willMerge: true, merged: [{ raw: target, count: 2 }],
    rules: { lens: { aliases: [rules.lens.aliases[0], { id: 'existing', to: "Studio: O'Neil" }] } },
  });
  expect(preview.changes).toHaveLength(3);
  const protectedGroup = preview.changes.find(c => c.before.lens?.choice)!;
  expect(protectedGroup.before).toMatchObject({
    raw, key: 'zoom', count: 2, name: 'Personal model', lensName: { key: 'zoom', mid: 'Old', model: 'Old' },
  });
  expect(protectedGroup.after).toMatchObject({
    name: 'Personal model', lensName: { key: 'zoom', mid: "Studio: O'Neil", model: target },
  });
  expect(reviewChanged('lens', protectedGroup.before, protectedGroup.after)).toBe(false);
  const filters = await engine.queryFilterOptions(createDefaultFilters());
  expect(filters.lenses).toContainEqual(expect.objectContaining({ value: target, brands: ['Studio'], count: 6 }));
});

it('keeps a brand-only decision while renaming its model and preserves a deliberately unresolved lens', async () => {
  const base = { cameraRaw: second, lensRaw: 'zoom', enabled: true };
  const preview = await exercise([
    { ...base, id: 'brand', body: 'C', brand: 'Personal' },
    { ...base, id: 'unresolved', body: 'D', unresolved: true },
  ], 'zoom', 'Studio Prime');
  // The unresolved item keeps the model and brand but its chart label
  // loses the qualifier once the competing brand leaves the group.
  expect(preview).toMatchObject({ matched: 6, changed: 6, willMerge: false });
  const unresolved = preview.changes.find(c => c.before.lens?.choice?.id === 'unresolved')!;
  expect(unresolved.before).toMatchObject({ name: 'zoom · Unknown', lens: { model: 'zoom', brand: 'Unknown' } });
  const saved = (id: string) => preview.changes.find(c => c.after.lens?.choice?.id === id)?.after;
  expect(saved('brand')).toMatchObject({ name: 'Studio Prime · Personal', lens: { brand: 'Personal' } });
  expect(saved('unresolved')).toMatchObject({ name: 'zoom', lens: { brand: 'Unknown' } });
});

it('counts a qualified chart label outside the match without claiming a merge', async () => {
  const preview = await exercise([
    { id: 'one', enabled: true, cameraRaw: first, lensRaw: raw, brand: 'Different' },
    { id: 'two', enabled: true, cameraRaw: second, lensRaw: 'zoom', brand: 'Different' },
  ], 'zoom', target);
  expect(preview).toMatchObject({ matched: 6, changed: 8, willMerge: false, merged: [] });
  const indirect = preview.changes.find(c => c.before.name === target)!;
  expect(indirect.after.name).toBe(target + ' · Studio');
  expect(reviewChanged('lens', indirect.before, indirect.after)).toBe(true);
});

it('warns when two previously distinct chart groups converge on a brand new name', async () => {
  const preview = await exercise([], compact, 'One lens');
  expect(preview).toMatchObject({ matched: 2, changed: 2, willMerge: true, merged: [] });
  expect(new Set(preview.changes.map(c => c.before.name)).size).toBe(2);
  expect(preview.changes.every(c => c.after.name === 'One lens')).toBe(true);
});

it('reports a changed brand even if the assigned model and chart label stay the same', async () => {
  const model = '28mm f/1.7';
  const preview = await exercise([
    { id: 'model', enabled: true, cameraRaw: first, lensRaw: 'Leica ' + model, model },
  ], model, 'Different lens');
  expect(preview).toMatchObject({ matched: 1, changed: 1, changes: [{
    before: { name: model, lens: { brand: 'Leica' } },
    after: { name: model, lens: { brand: 'Unknown' } },
  }] });
});
