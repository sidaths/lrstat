import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { queryReviewValues } from '../cleanupReview';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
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
    expect(needs.country).toEqual(new Set(['Türkiye', 'Vatican City']));
    const pending = pendingLenses(await engine.queryLensReview());
    expect(needs.lens).toEqual(new Set(pending.map(lensGroupId)));
    // The fixed camera's 23mm report lacks its rated aperture. It needs
    // identification before that specification can be shared safely.
    expect(needs.lens.size).toBe(4);
    expect(needs.lensBrand.size).toBe(3);
    for (const field of ['lens', 'lensBrand'] as const) {
      const rows = await queryReviewValues(engine, field, rules, []);
      const marked = rows.filter(r => needs[field].has(r.id));
      expect(marked.map(r => r.raw).sort()).toEqual(field === 'lens' ? ['23mm', raw, raw, 'Nikon 35mm'] : ['23mm', raw, raw]);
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
    rules.country.aliases.push({ id: 'tr', from: 'Türkiye', to: 'Turkey', enabled: true });
    rules.country.regexes.push({ id: 'va', pattern: '(?i)^vatican city$', replacement: 'Vatican', enabled: true });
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
    expect(next.lensBrand.size).toBe(2);
    engine.clear();
    expect(engine.cleanupNeeds).toEqual(empty);
  } finally { close(); }
});

it('leaves the built-in sample clear, including fixed lenses and missing countries', async () => {
  const { engine, close } = await openSnapshot();
  try {
    expect(Object.values(engine.cleanupNeeds).every(ids => !ids.size)).toBe(true);
  } finally { close(); }
});
