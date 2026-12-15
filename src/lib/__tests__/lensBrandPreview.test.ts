import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { projectLensBrands } from '../lensBrandPreview';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

it('previews a global lens brand without overwriting a scoped decision or losing its siblings', async () => {
  const encoder = createPhotoArrowAccumulator();
  const photo = createAnalyticsCatalog()[0];
  const raw = 'Studio 35mm F2';
  for (const [index, serial] of ['A', 'B', 'B'].entries()) {
    encoder.append({ ...photo, id: index + 1, camera_raw: 'DSLR', lens_raw: raw, camera_sn: serial });
  }
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const rules = createDefaultCleanupRules();
    const decisions = [{ id: 'brand', enabled: true, lensRaw: raw, cameraRaw: 'DSLR', body: 'A', brand: 'Personal' }];
    rules.lensBrand.regexes.unshift(
      { id: 'off', enabled: false, pattern: '^Studio', replacement: 'Disabled' },
      { id: 'example', enabled: true, pattern: '^Studio[[:space:]]', replacement: 'Pattern' },
    );
    await engine.applyCleanupRules(rules, decisions);
    const inputs = await engine.queryLensBrandInputs(rules);
    const before = projectLensBrands(inputs, rules, decisions);
    expect(before.map(row => row.brand)).toEqual(['Pattern', 'Personal']);
    expect(before[0].evidence).toMatchObject({ winner: 'pattern', patternId: 'example', pattern: 'Pattern' });
    const draft = structuredClone(rules);
    draft.lensBrand.aliases.unshift({ id: 'exact', from: raw, to: "O'Neill", enabled: true });
    const after = projectLensBrands(inputs, draft, decisions);
    expect(after.map(row => [row.brand, row.input.count])).toEqual([["O'Neill", 2], ['Personal', 1]]);
    expect(after[0].evidence).toMatchObject({ winner: 'alias', aliasId: 'exact', patternId: 'example' });
    expect(after[1].evidence).toMatchObject({ winner: 'decision', aliasId: 'exact', patternId: 'example' });
    expect(await engine.queryLensBrandInputs(rules)).toEqual(inputs);
    await engine.applyCleanupRules(draft, decisions);
    const audit = await engine.queryRawValueAudit('lensBrand');
    for (const { brand, input } of after) {
      expect(audit).toContainEqual(expect.objectContaining({ cleaned_value: brand, photo_count: input.count }));
    }
  } finally {
    close();
  }
});

it('explains the assigned model lookup even when the original mapping gives the same brand', () => {
  const rules = createDefaultCleanupRules();
  const lensRaw = 'Sigma 85mm F1.4 DG HSM Art';
  const model = 'Nikkor Z 35mm f/1.8 S';
  const decision = { id: 'choice', enabled: true, lensRaw, cameraRaw: 'DSLR', model };
  const input = { cameraRaw: 'DSLR', lensRaw, model: lensRaw, decisionId: 'choice', count: 1, patternIndex: 3 };
  rules.lensBrand.aliases.unshift({ id: 'original', enabled: true, from: lensRaw, to: 'Nikon' });
  const [assigned] = projectLensBrands([input], rules, [decision]);
  expect(assigned.evidence).toMatchObject({ key: model, winner: 'pattern', patternId: 'lens-brand-rx-6', pattern: 'Nikon' });
  expect(assigned.evidence.aliasId).toBeUndefined();
  rules.lensBrand.aliases.unshift({ id: 'assigned', enabled: true, from: model, to: 'Studio' });
  const [mapped] = projectLensBrands([input], rules, [decision]);
  expect(mapped).toMatchObject({ brand: 'Studio', evidence: {
    key: model, winner: 'alias', aliasId: 'assigned', pattern: 'Nikon',
  } });
  const [unknown] = projectLensBrands([input], rules, [{ ...decision, model: 'Unidentified 35mm' }]);
  expect(unknown.evidence.winner).toBe('unknown');
});

it('retains the prefix rule that identified a lens after normalizing its model', () => {
  const rules = createDefaultCleanupRules();
  const lensRaw = 'Leica 28mm f/1.7';
  const model = '28mm f/1.7';
  const input = { cameraRaw: 'Leica Q', lensRaw, model, decisionId: null, count: 1, patternIndex: null };
  expect(projectLensBrands([input], rules, [])[0].evidence).toMatchObject({
    key: model, winner: 'pattern', patternId: 'lens-brand-rx-3', pattern: 'Leica',
  });
  rules.lensBrand.aliases.unshift({ id: 'raw', enabled: true, from: lensRaw, to: 'Studio' });
  expect(projectLensBrands([input], rules, [])[0].evidence).toMatchObject({
    key: lensRaw, winner: 'alias', aliasId: 'raw', pattern: 'Leica',
  });
});

it('distinguishes identified lenses from explicit and unresolved decisions', () => {
  const rules = createDefaultCleanupRules();
  const lensRaw = '28-100mm F1.8-4.9';
  const cameraRaw = 'DSC-RX100';
  const input = { cameraRaw, lensRaw, model: lensRaw, decisionId: null, count: 1, patternIndex: null };
  const [builtIn] = projectLensBrands([input], rules, []);
  expect(builtIn.evidence).toMatchObject({ key: builtIn.model, winner: 'evidence', fallback: 'Zeiss' });
  rules.lensBrand.aliases.unshift({ id: 'canonical', enabled: true, from: builtIn.model, to: 'Studio' });
  const decision = { id: 'choice', enabled: true, lensRaw, cameraRaw };
  for (const choice of [{ model: builtIn.model }, { brand: 'Studio' }, { unresolved: true }]) {
    const [row] = projectLensBrands([{ ...input, decisionId: 'choice' }], rules, [{ ...decision, ...choice }]);
    expect(row.evidence).toMatchObject({
      winner: 'model' in choice ? 'alias' : 'decision', aliasId: 'canonical', fallback: 'Zeiss',
    });
  }
});

it('formats brands inside cleanup while an editor preview waits for publication', async () => {
  const encoder = createPhotoArrowAccumulator();
  const model = 'RF50mm F1.8 STM';
  encoder.append({ ...createAnalyticsCatalog()[0], lens_raw: model });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const rules = createDefaultCleanupRules();
    rules.lensBrand.postRegexes = [
      { id: 'format', enabled: true, pattern: '^Canon$', replacement: 'Canon Optics' },
    ];
    expect(engine.gearBrands.lenses.get(model)).toEqual(['Canon']);

    // Start a separate editor read just after BEGIN, without racing a timer.
    // Both paths run the same formatting SQL. Only the save can bypass the queue.
    const conn = engine['session']!.conn;
    const query = conn.query.bind(conn);
    let preview: Promise<unknown> | undefined;
    conn.query = async sql => {
      const result = await query(sql);
      if (sql === 'BEGIN TRANSACTION') {
        preview = engine.labelLenses([{ model, brand: 'Canon' }], rules)
          .then(([row]) => ({ label: row.brand, published: engine.gearBrands.lenses.get(model) }));
      }
      return result;
    };

    await engine.applyCleanupRules(rules);
    expect(await preview).toEqual({ label: 'Canon Optics', published: ['Canon Optics'] });
  } finally { close(); }
});
