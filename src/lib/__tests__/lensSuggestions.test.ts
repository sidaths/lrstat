import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { groupLensReview, type LensBodyGroup, type LensReviewRow } from '../lensReview';
import { lensOptions, lensShortcut, searchLenses, type LensReference } from '../lensSuggestions';

const row = (changes: Partial<LensReviewRow> = {}): LensReviewRow => ({
  lensRaw: '35mm F1.4', model: '35mm F1.4', cameraRaw: 'ILCE-7', bodies: new Map([['S1', 45]]),
  brand: 'Unknown', modelSource: 'unresolved', brandSource: 'unresolved',
  mount: 'Sony E', count: 45, firstDate: null, lastDate: null,
  reason: '', suggestions: [], decisionId: null, ...changes,
});
const sigma = row({
  model: 'Sigma 35/1.4 EX HSM', lensRaw: 'Sigma 35/1.4 EX HSM', brand: 'Sigma',
  brandSource: 'confirmed', modelSource: 'confirmed', cameraRaw: 'ILCE-7R', bodies: new Map([['S2', 45]]),
});
const canon = { brand: 'Canon', model: 'Canon EF 35mm f/1.4L USM', mounts: ['Canon EF'] };
const multi = { brand: 'Zeiss', model: 'Zeiss 35mm f/1.4', mounts: ['Leica L', 'Sony E'] };
function candidates(target: LensReviewRow, rows: LensReviewRow[] = [], db: LensReference[] = []) {
  return lensOptions([target, ...rows], db).potential.get(target) ?? [];
}

it('keeps catalog evidence, native alternatives and other mounts in order', () => {
  const target = row();
  const options = candidates(target, [sigma], [canon, multi]);
  expect(options.map(r => r.model)).toEqual([sigma.model, multi.model, canon.model]);
  expect(options[0].seen).toBe(sigma);
  expect(options[1].mounts).toEqual(multi.mounts);
  expect(options.map(r => r.otherMount)).toEqual([false, false, true]);
  expect(target.suggestions).toEqual([]);
  expect(target.brand).toBe('Unknown');
});

it('distinguishes the same body from a named lens elsewhere and suppresses duplicates', () => {
  const target = row({ suggestions: [{ model: canon.model, brand: canon.brand, body: 'S1',
    firstDate: null, lastDate: null, count: 1 }] });
  expect(candidates(target, [row({ ...sigma, model: canon.model, brand: canon.brand })], [canon, multi]))
    .toMatchObject([{ model: multi.model }]);
});

it('keeps a documented EF lens under other mounts even when seen on another Sony E camera', () => {
  const seen = row({ ...sigma, model: 'EF35mm f/1.4L USM', brand: 'Canon' });
  expect(candidates(row(), [seen], [canon, multi])).toMatchObject([
    { model: multi.model, otherMount: false },
    { model: seen.model, otherMount: true, seen, mounts: ['Canon EF'] },
  ]);
});

it('keeps focal-only alternatives available but separate from full range matches', () => {
  const target = row({ lensRaw: '35mm' });
  const slower = { ...multi, model: 'Zeiss 35mm F2.8' };
  expect(candidates(target, [], [slower, multi])).toMatchObject([
    { model: slower.model, basis: 'focal' }, { model: multi.model, basis: 'focal' },
  ]);
  expect(candidates(row(), [], [slower])).toEqual([]);
});

it('warns about slower focal-only candidates without suppressing them or treating a shot as a rating', () => {
  const slower = { ...multi, model: 'Zeiss 35mm F2.8' };
  const target = row({ lensRaw: '35mm', widest: 1.4 });
  expect(candidates(target, [], [slower, multi])).toMatchObject([
    { model: multi.model, slower: false }, { model: slower.model, slower: true },
  ]);
  // Encoded EXIF values can differ slightly from nominal f-numbers.
  expect(candidates(row({ ...target, widest: 1.35 }), [], [multi])[0].slower).toBe(false);
  expect(candidates(row({ ...target, widest: null }), [], [slower])[0].slower).toBe(false);
});

it('rejects mismatched ranges, inverted ranges, conflicting codes, converters and unsupported suffixes', () => {
  for (const model of ['24 – 35mm F1.4', '35-70mm f/1.4', '35mm F1.4-2', '35mm F1.4 + 1.4x']) {
    expect(candidates(row(), [], [{ ...multi, model }])).toEqual([]);
  }
  expect(candidates(row({ lensRaw: '70-24mm F2.8' }), [], [{ ...multi, model: 'Tamron 70-24mm F2.8' }])).toEqual([]);
  expect(candidates(row({ lensRaw: '70-300mm F5.6-4.0' }), [],
    [{ ...multi, model: 'Tamron 70-300mm F5.6-4.0' }])).toEqual([]);
  expect(candidates(row({ lensRaw: '35mm F1.4 A057' }), [], [multi])).toEqual([]);
  expect(candidates(row({ lensRaw: '35mm F1.4 G SSM' }), [], [multi])).toEqual([]);
  expect(candidates(row({ lensRaw: '70-200mm F4 OSS' }), [],
    [{ ...multi, model: 'FE 70-200mm F4 G OSS' }, { ...multi, model: '70-200mm F4' }]))
    .toMatchObject([{ model: 'FE 70-200mm F4 G OSS' }]);
});

it('marks EF-S lenses as another mount on EF bodies and accepts EF lenses on EF-S bodies', () => {
  const label = '35mm f/1.4';
  expect(candidates(row({ lensRaw: label, mount: 'Canon EF-S' }), [], [canon]))
    .toMatchObject([{ model: canon.model, otherMount: false }]);
  const efS = { ...canon, mounts: ['Canon EF-S'] };
  expect(candidates(row({ lensRaw: label, mount: 'Canon EF' }), [], [efS]))
    .toMatchObject([{ model: efS.model, otherMount: true }]);
});

it('keeps the full Lensfun catalog independent of OSS evidence and saved decisions', () => {
  const target = row({ lensRaw: '70-200mm F4 OSS' });
  const sony = { brand: 'Sony', model: 'FE 70-200mm F4 G OSS', mounts: ['Sony E'] };
  const ef = { brand: 'Canon', model: 'Canon EF 70-200mm f/4L IS USM', mounts: ['Canon EF'] };
  const adapter = { ...ef, model: ef.model + ' + 1.4x extender' };
  const saved = row({ model: 'My zoom', modelSource: 'assigned', decisionId: 'one' });
  const { potential, catalog } = lensOptions([target, saved], [sony, ef, adapter]);
  expect(potential.get(target)).toMatchObject([sony]);
  expect(catalog).toHaveLength(3);
  expect(catalog).toEqual(expect.arrayContaining([
    expect.objectContaining(sony), expect.objectContaining(ef), expect.objectContaining(adapter),
  ]));
  expect(lensOptions([target], []).catalog).toEqual([]);
});

it('combines identical manual choices and retains searchable names and mounts', () => {
  const model = 'Sigma 30mm f/2.8 EX DN';
  const { catalog } = lensOptions([], [
    { brand: 'Sigma', model: 'E 30mm f/2.8', english: model, mounts: ['Sony E'] },
    { brand: 'Sigma', model, mounts: ['Micro 4/3'] },
    { brand: 'Other', model, mounts: ['Canon EF'] },
  ]);
  expect(catalog).toHaveLength(2);
  expect(catalog.find(lens => lens.brand === 'Sigma')).toMatchObject({
    model, aliases: ['E 30mm f/2.8'], mounts: expect.arrayContaining(['Micro 4/3', 'Sony E']),
  });
});

it('does not seed matches from decisions, inferred lenses or global mappings', () => {
  for (const source of ['assigned', 'saved', 'inferred'] as const) {
    expect(candidates(row(), [row({ ...sigma, brandSource: source })])).toEqual([]);
  }
  expect(candidates(row(), [row({ ...sigma, decisionId: 'chosen' })])).toEqual([]);
  expect(candidates(row({ decisionId: 'leave' }), [sigma], [canon])).toEqual([]);
  expect(candidates(row({ mount: 'Fixed Lens' }), [sigma], [canon])).toEqual([]);
  expect(candidates(row({ lensRaw: '0.0 mm' }), [sigma], [canon])).toEqual([]);
  expect(candidates(row({ brand: 'Sigma', brandSource: 'confirmed' }), [sigma], [canon]))
    .toMatchObject([{ brand: 'Sigma' }]);
  expect(candidates(row({ modelSource: 'saved', brandSource: 'saved', brand: 'Old' }), [sigma]))
    .toMatchObject([{ brand: 'Sigma' }]);
});

it('retains custom completions without inferring a brand for a shared label', () => {
  const local = row({ model: 'Custom glass', modelSource: 'assigned', brand: 'Mine',
    brandSource: 'assigned', decisionId: 'one' });
  const options = lensOptions([row(), sigma, local, { ...sigma, brand: 'Another' }], [canon, multi]);
  expect(options.brands).toEqual(expect.arrayContaining(['Mine', 'Sigma', 'Canon', 'Zeiss']));
  expect(options.brands).not.toContain('Unknown');
  expect(options.models).not.toContain('35mm F1.4');
  expect(options.brandsByModel.get(local.model)).toBe('Mine');
  expect(options.brandsByModel.get(sigma.model)).toBeNull();
  expect(options.brandsByModel.get(canon.model)).toBe('Canon');
});

it('keeps verified months distinct by generation and mount and leaves gaps blank', () => {
  const { lenses } = JSON.parse(readFileSync('public/lensfun.json', 'utf8'));
  const { catalog } = lensOptions([], lenses);
  const month = (model: string) => {
    const entry = catalog.find(lens => lens.model === model);
    expect(entry).toBeDefined();
    return entry?.marketed;
  };
  expect(month('Canon EF 50mm f/1.8')).toBe('1987-03');
  expect(month('Canon EF 50mm f/1.8 MkII')).toBe('1990-12');
  expect(month('Canon EF 50mm f/1.8 STM')).toBe('2015-05');
  expect(month('Canon EF 70-200mm f/4L IS USM')).toBe('2006-11');
  expect(month('Canon RF 70-200mm F4L IS USM')).toBe('2021-03');
  expect(month('Canon EF 70-200mm f/4L USM + EF 1.4x extender')).toBeUndefined();

  // A confirmed example on another body can win over the reference row.
  const seen = row({ ...sigma, model: 'EF70-200mm f/4L IS USM', brand: 'Canon' });
  const matches = candidates(row({ lensRaw: '70-200mm f/4' }), [seen], lenses);
  expect(matches.find(m => m.seen === seen)).toMatchObject({ marketed: '2006-11', otherMount: true });
  expect(matches.some(m => m.brand === 'Sony')).toBe(true);
  expect(matches.filter(m => m.brand === 'Sony').every(m => !m.marketed)).toBe(true);
});

it('omits a release month when a reference alias spans multiple variants', () => {
  const dated = { ...canon, marketed: '2020-04', english: 'Shared name' };
  const other = { ...canon, model: 'Another lens', english: 'Shared name' };
  for (const reference of [[dated, other], [other, dated]]) {
    const { marketedFor } = lensOptions([], reference);
    expect(marketedFor(canon)).toBe('2020-04');
    expect(marketedFor({ brand: 'Canon', model: 'Shared name' })).toBeUndefined();
  }
});

it('includes only documented single-mount matches in the generated date index', () => {
  const db: { lenses: LensReference[] } = JSON.parse(readFileSync('public/lensfun.json', 'utf8'));
  const releases = JSON.parse(readFileSync('scripts/canon-marketed.json', 'utf8'));
  expect(db.lenses.filter(lens => lens.marketed)).toHaveLength(releases.length);
  for (const { model, mount, month, product } of releases) {
    expect(product).toMatch(/^(ef|rf)\d+$/);
    expect(month).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
    expect(db.lenses.find(lens => lens.brand === 'Canon' && lens.model === model))
      .toMatchObject({ mounts: [mount], marketed: month });
  }
});

it('reads the offline reference, keeps E and FE labels distinct and includes other mounts', () => {
  const db = JSON.parse(readFileSync('public/lensfun.json', 'utf8'));
  expect(db.license).toContain('by-sa/3.0');
  expect(db.lenses.length).toBeGreaterThan(1000);
  const options = candidates(row({ lensRaw: 'E 21mm F2.8' }), [], db.lenses);
  expect(options[0]).toMatchObject({ model: expect.stringContaining('Loxia'), basis: 'label', brand: 'Zeiss' });
  expect(options.some(r => r.model.includes('SEL075'))).toBe(false);
  const bare = candidates(row({ lensRaw: '35mm', mount: 'Canon EF-S' }), [], db.lenses);
  expect(bare.some(r => r.mounts.includes('Canon EF') && !r.otherMount)).toBe(true);
  expect(bare.some(r => r.otherMount)).toBe(true);
});

it('keeps prior decisions separate from evidence and records their original cameras', () => {
  const target = row();
  const first = { id: 'one', lensRaw: target.lensRaw, cameraRaw: 'A', enabled: true, model: 'My prime', brand: 'Sigma' };
  const options = lensOptions([target], [], [
    first, { ...first, cameraRaw: 'B', id: 'two', brand: 'Mandler' },
    { ...first, id: 'three', body: '1' },
    { ...first, id: 'four', enabled: false, model: 'Inactive' },
    { ...first, id: 'five', lensRaw: 'other', model: 'Another' },
    { id: 'six', lensRaw: target.lensRaw, cameraRaw: 'C', enabled: true, unresolved: true },
  ]);
  expect(options.used.get(target.lensRaw)?.map(r => r.cameraRaw)).toEqual(['A', 'B']);
  expect(options.potential.get(target)).toBeUndefined();
  expect(options.brandsByModel.get('My prime')).toBeNull();
  expect(options.models).toEqual(['My prime', 'Another']);
  expect(lensShortcut(target, options)).toMatchObject({ strongCount: 0, possibleCount: 0, usedCount: 2 });
  expect(lensShortcut(target, options)?.model).toBeUndefined();
});

it('only exposes an unambiguous same-body match as a decision shortcut', () => {
  const target = row();
  const possible = lensOptions([target], [multi]);
  expect(lensShortcut(target, possible)?.possibleCount).toBe(1);
  expect(lensShortcut(target, possible)?.model).toBeUndefined();
  const evidence = { model: canon.model, brand: canon.brand, body: 'S1',
    firstDate: null, lastDate: null, count: 1 };
  const strong = row({ suggestions: [evidence] });
  expect(lensShortcut(strong, lensOptions([strong], [multi])))
    .toMatchObject({ model: canon.model, brand: canon.brand, possibleCount: 1, strongCount: 1 });
  const competing = row({ suggestions: [evidence, { ...evidence, model: multi.model, brand: multi.brand }] });
  expect(lensShortcut(competing, lensOptions([competing], []))?.model).toBeUndefined();
});

it('requires matching evidence for every item covered by Decide now', () => {
  const report: LensBodyGroup = { ...row(), body: 'S1', count: 1 };
  const named: LensBodyGroup = { ...sigma, body: 'S1', cameraRaw: report.cameraRaw };
  const check = (...items: LensBodyGroup[]) => {
    const groups = groupLensReview([report, named, ...items]);
    const target = groups.find(g => g.lensRaw === report.lensRaw)!;
    return lensShortcut(target, lensOptions(groups, []));
  };
  const second = { ...report, body: 'S2', count: 100 };
  const evidence = { ...named, body: 'S2' };
  expect(check()?.model).toBe(sigma.model);
  expect(check(second)?.model).toBeUndefined();
  expect(check(second, evidence)?.model).toBe(sigma.model);
  for (const body of ['Unknown', '', '  ']) {
    const missing = { ...report, body, count: 50 };
    expect(check(second, missing)).toMatchObject({ strongCount: 1 });
    expect(check(second, missing)?.model).toBeUndefined();
    expect(check(second, missing, evidence, { ...named, body })?.model).toBeUndefined();
  }
});

it('uses English optics only for reference suggestions and respects exclusions in both labels', () => {
  const target = row({ lensRaw: '50mm F1.8', mount: 'Leica L' });
  const lens = { brand: 'Panasonic', model: 'LUMIX S 50/F1.8', english: 'Lumix S 50mm f/1.8', mounts: ['Leica L'] };
  expect(candidates(target, [], [lens])).toMatchObject([{ model: lens.model, basis: 'optics' }]);
  expect(lensShortcut(target, lensOptions([target], [lens]))?.model).toBeUndefined();
  for (const model of ['50/F1.8 + 2x', '50mm F5.6-4', '40mm', '40mm F2']) {
    expect(candidates(target, [], [{ ...lens, model }])).toEqual([]);
  }
  expect(candidates(target, [], [{ ...lens, model: '50mm F1.8', english: '50mm F1.8 + 2x' }])).toEqual([]);
  const mamiya = { brand: 'Mamiya', model: '120mm f/32.0-4.0',
    english: 'Mamiya 120mm f/32.0-4.0', mounts: ['Mamiya 645'] };
  const { catalog, potential } = lensOptions([row({ lensRaw: '120mm' })], [mamiya]);
  expect(catalog[0].model).toBe(mamiya.english);
  expect(potential.size).toBe(0);
});

it('always finds the adapted Canon using the full catalog with optional filters', () => {
  const { lenses } = JSON.parse(readFileSync('public/lensfun.json', 'utf8'));
  const { catalog } = lensOptions([], lenses);
  const results = searchLenses(catalog, 'Canon 70–200 f/4 IS');
  expect(results.map(l => l.model)).toContain('Canon EF 70-200mm f/4L IS USM');
  expect(results.map(l => l.model)).toContain('Canon RF 70-200mm F4L IS USM');
  const ef = searchLenses(catalog, '70-200 F4 IS', 'Canon', 'Canon EF');
  expect(ef.map(l => l.model)).toContain('Canon EF 70-200mm f/4L IS USM');
  expect(ef.every(l => l.brand === 'Canon' && l.mounts.includes('Canon EF'))).toBe(true);
});
