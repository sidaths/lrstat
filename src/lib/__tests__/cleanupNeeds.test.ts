import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { queryReviewValues } from '../cleanupReview';
import { createDefaultCleanupRules, withExactMapping } from '../defaultCleanupRules';
import { DuckDbEngine } from '../duckdbEngine';
import { lensGroupId, pendingLenses } from '../lensQueue';
import { openAnalyticsCatalog, openSnapshot } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const raw = '50mm';
const canon = 'Canon EOS R5';
const nikon = 'NIKON Z 6';
const unfamiliar = 'A camera outside the database';
const choice = { cameraRaw: canon, lensRaw: raw, enabled: true, id: 'keep', model: raw };

async function fixture() {
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  const groups = [
    [canon, 'B1', raw, 'England'],
    [canon, 'B2', raw, 'Türkiye'],
    [nikon, 'B3', raw, 'Vatican City'],
    [nikon, 'B3', 'Nikon 35mm', 'United States of America'],
    [unfamiliar, '', 'Unknown', '  '],
    ['Fujifilm X100F', '', '23mm', 'United Kingdom'],
    ['Unknown', '', raw, 'Unknown'],
    ['', '', '0 mm', ''],
    ['Unknown', '', ' N/A ', 'Frnce'],
    ['Unknown', '', 'None', 'Spaiin'],
    ['Unknown', '', 'Unknown Lens', 'Unknown'],
  ];
  groups.forEach(([camera_raw, camera_sn, lens_raw, country_raw], i) => {
    encoder.append({ ...photos[i], camera_raw, camera_sn, lens_raw, country_raw });
  });
  return openAnalyticsCatalog(encoder.finish());
}

it('uses actionable review IDs across the snapshot, independent of filters and report counts', async () => {
  const { engine, close } = await fixture();
  try {
    const rules = createDefaultCleanupRules();
    const needs = engine.cleanupNeeds;
    expect(needs.camera.size).toBe(0);
    expect(needs.cameraBrand).toEqual(new Set([unfamiliar]));
    expect(needs.cropFactor).toEqual(new Set([unfamiliar]));
    expect(needs.country).toEqual(new Set(['Frnce', 'Spaiin']));
    const countries = await queryReviewValues(engine, 'country', rules, []);
    expect(countries.filter(row => needs.country.has(row.id)).map(row => row.raw).sort()).toEqual(['Frnce', 'Spaiin']);
    for (const name of ['Türkiye', 'Vatican City']) {
      expect(countries.find(row => row.raw === name)?.name).toEqual(name);
    }
    const pending = pendingLenses(await engine.queryLensReview());
    expect(needs.lens).toEqual(new Set(pending.map(lensGroupId)));
    // The fixed camera's 23mm report lacks its rated aperture. It needs
    // identification before that specification can be shared safely.
    expect(needs.lens.size).toBe(4);
    expect(needs.lensBrand.size).toBe(4);
    for (const field of ['lens', 'lensBrand'] as const) {
      const rows = await queryReviewValues(engine, field, rules, []);
      const marked = rows.filter(r => needs[field].has(r.id));
      expect(marked.map(r => r.raw).sort()).toEqual(field === 'lens' ? ['23mm', raw, raw, 'Nikon 35mm'] : ['23mm', raw, raw, raw]);
    }

    // The remaining body still needs review. The new personal decision
    // must not prompt for its unknown brand, even if the label is the same.
    await engine.applyCleanupRules(rules, [{ ...choice, body: 'B1' }]);
    expect(engine.cleanupNeeds.lens).toEqual(needs.lens);
    expect(engine.cleanupNeeds.lensBrand).toEqual(needs.lensBrand);
    expect(engine.gearBrands.lenses.get(raw)).toEqual(['Unknown']);
  } finally { close(); }
});

it('publishes new needs with the committed rules and discards failed and retired results', async () => {
  const empty = new DuckDbEngine().cleanupNeeds;
  expect(Object.values(empty).every(ids => !ids.size)).toBe(true);
  const { engine, close } = await fixture();
  try {
    const before = engine.cleanupNeeds;
    const rules = createDefaultCleanupRules();
    rules.country.aliases.push({ id: 'fr', from: 'Frnce', to: 'France', enabled: true });
    rules.country.regexes.push({ id: 'es', pattern: '(?i)^spaiin$', replacement: 'Spain', enabled: true });
    rules.cameraBrand.aliases.push({ id: 'brand', from: unfamiliar, to: 'Unknown', enabled: true });
    rules.cropFactor.aliases.push({ id: 'crop', from: unfamiliar, to: '1.5', enabled: true });
    rules.camera.aliases.push({ id: 'merge', from: nikon, to: canon, enabled: true });
    await expect(engine.applyCleanupRules(rules, [choice], () => {
      expect(engine.cleanupNeeds).toBe(before);
      throw new Error('Storage full');
    })).rejects.toThrow('Storage full');
    expect(engine.cleanupNeeds).toBe(before);
    await engine.applyCleanupRules(rules, [choice]);
    const next = engine.cleanupNeeds;
    expect(next.camera).toEqual(new Set([canon, nikon]));
    expect(next.cameraBrand.size).toBe(0);
    expect(next.cropFactor.size).toBe(0);
    expect(next.country.size).toBe(0);
    expect(next.lens.size).toBe(3);
    expect(next.lensBrand.size).toBe(3);
    engine.clear();
    expect(engine.cleanupNeeds).toEqual(empty);
  } finally { close(); }
});

it('reviews a recorded fixed lens brand independently of identification and specification gaps', async () => {
  const lensRaw = '6.7 mm f/1.7';
  const cameraRaw = 'iPhone11,2';
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  const reports = [lensRaw, lensRaw, '', ' Unknown ', '----', '0.0 mm f/0.0'];
  reports.forEach((lens_raw, i) => {
    encoder.append({ ...photos[i], camera_raw: cameraRaw, lens_raw, camera_sn: i === 0 ? 'B1' : 'B2' });
  });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  const rules = createDefaultCleanupRules();
  const reportId = lensGroupId({ cameraRaw, lensRaw, decisionId: null });
  try {
    const reports = await engine.queryLensReview();
    expect(reports.find(row => row.lensRaw === lensRaw)).toMatchObject({
      count: 2, mount: 'Fixed Lens', brand: 'Unknown', specs: { focalMin: 6.7, maxApWide: 1.7 },
    });
    expect(pendingLenses(reports)).toEqual([]);
    expect(engine.cleanupNeeds.lens.size).toBe(0);
    expect(engine.cleanupNeeds.lensBrand).toEqual(new Set([reportId]));

    const decisions = [{ id: 'defer', cameraRaw, lensRaw, body: 'B1', enabled: true, unresolved: true }];
    await engine.applyCleanupRules(rules, decisions);
    const brandRows = await queryReviewValues(engine, 'lensBrand', rules, decisions);
    expect(brandRows.filter(row => engine.cleanupNeeds.lensBrand.has(row.id))).toMatchObject([
      { id: reportId, name: 'Unknown', count: 1, raw: lensRaw },
    ]);
    expect(engine.cleanupNeeds.lens.size).toBe(0);

    const mapped = withExactMapping(rules, 'lensBrand', lensRaw, 'Apple');
    await engine.applyCleanupRules(mapped, decisions);
    expect(engine.cleanupNeeds.lensBrand.size).toBe(0);
    expect((await queryReviewValues(engine, 'lensBrand', mapped, decisions)).filter(row => row.raw === lensRaw)
      .map(row => [row.id, row.name, row.count])).toEqual(expect.arrayContaining([
      [reportId, 'Apple', 1], [lensGroupId({ cameraRaw, lensRaw, decisionId: 'defer' }), 'Unknown', 1],
    ]));

    // An explicit mapping to Unknown also defers the global brand question.
    await engine.applyCleanupRules(withExactMapping(mapped, 'lensBrand', lensRaw, 'Unknown'), decisions);
    expect(engine.cleanupNeeds.lensBrand.size).toBe(0);

    await engine.applyCleanupRules(rules, decisions);
    expect(engine.cleanupNeeds.lensBrand).toEqual(new Set([reportId]));
  } finally { close(); }
});

it('leaves the built-in sample clear, including fixed lenses and missing countries', async () => {
  const { engine, close } = await openSnapshot();
  try {
    expect(Object.values(engine.cleanupNeeds).every(ids => !ids.size)).toBe(true);
  } finally { close(); }
});
