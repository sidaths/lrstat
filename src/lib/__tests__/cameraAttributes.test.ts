import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { projectCameraAttributes } from '../cameraPreview';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { openAnalyticsCatalog, openSnapshot } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

it('previews exact brand and crop edits per recording when two cameras share a label', async () => {
  const { engine, close } = await openSnapshot();
  try {
    const rules = createDefaultCleanupRules();
    const raw = 'ILCE-7RM3';
    const name = 'Fujifilm X100F';
    rules.camera.aliases.push({ id: 'sony', from: raw, to: name, enabled: true });
    rules.cameraBrand.regexes = [
      { id: 'skip', pattern: '.', replacement: 'Disabled', enabled: false },
      // DuckDB supports POSIX character classes that JS RegExp does not.
      { id: 'match', pattern: '^fuji[[:alpha:]]+ x100f$', replacement: ' Lab ', enabled: true },
      { id: 'later', pattern: 'X100F', replacement: 'Later', enabled: true },
    ];
    rules.cropFactor.regexes = [
      { id: 'disabled', pattern: 'X100F', replacement: '0', enabled: false },
      { id: 'recorded', pattern: '^ilce-', replacement: '1.275×', enabled: true },
    ];
    await engine.applyCleanupRules(rules);
    const values = await engine.queryCameraValues();
    const original = structuredClone(values);
    expect(values.filter(row => row.name === name)).toMatchObject([
      { raw, count: 643, brand: 'Lab', databaseBrand: 'Sony', brandPatternId: 'match',
        cropPatternId: 'recorded', cropPattern: 1.275, crop: 1.275, databaseCrop: 1, cropKey: null },
      { raw: name, count: 618, brand: 'Lab', databaseBrand: 'Fujifilm', brandPattern: 'Lab',
        cropPatternId: null, cropPattern: null, crop: 1.528, source: 'database', databaseCrop: 1.528 },
    ]);

    const draft = structuredClone(rules);
    draft.cameraBrand.aliases = [
      { id: 'off', from: name, to: 'Ignored', enabled: false },
      { id: 'first', from: name, to: "Owner's brand", enabled: true },
      { id: 'second', from: name, to: 'Ignored', enabled: true },
    ];
    draft.cropFactor.aliases = [
      { id: 'raw', from: raw, to: '1.2', enabled: true },
      { id: 'both', from: name, to: '1.5', enabled: true },
    ];
    const preview = projectCameraAttributes(draft, values);
    expect(preview.filter(row => row.name === name)).toMatchObject([
      { raw, brand: "Owner's brand", brandAliasId: 'first', brandPattern: 'Lab',
        cropKey: raw, cropAliasId: 'raw', crop: 1.2, source: 'override', cropPattern: 1.275 },
      { raw: name, brand: "Owner's brand", brandAliasId: 'first', brandPatternId: 'match',
        cropKey: name, cropAliasId: 'both', crop: 1.5, source: 'override', databaseCrop: 1.528 },
    ]);
    expect(values).toEqual(original);
    expect(await engine.queryCameraValues()).toEqual(original);
    await engine.applyCleanupRules(draft);
    expect(await engine.queryCameraValues()).toEqual(preview);

    // Raw and final name matches have the same priority. List order wins.
    draft.cropFactor.aliases.reverse();
    const reordered = projectCameraAttributes(draft, preview);
    expect(reordered.find(row => row.raw === raw)).toMatchObject({ cropKey: name, crop: 1.5 });
    await engine.applyCleanupRules(draft);
    expect(await engine.queryCameraValues()).toEqual(reordered);
    expect(projectCameraAttributes(rules, reordered)).toEqual(original);
  } finally {
    close();
  }
});

it('keeps unknown names unbranded and missing recordings free of crop overrides', async () => {
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  for (const [i, camera_raw] of ['', 'Unknown', 'ILCE-7RM3'].entries()) {
    encoder.append({ ...photos[i], camera_raw });
  }
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const rules = createDefaultCleanupRules();
    rules.cameraBrand.regexes = [
      { id: 'missing', pattern: '^Unknown$', replacement: 'Fake', enabled: true },
      { id: 'unknown', pattern: '^Sony', replacement: 'Unknown', enabled: true },
    ];
    rules.cropFactor.regexes = [{ id: 'missing', pattern: '^Unknown$', replacement: '2', enabled: true }];
    await engine.applyCleanupRules(rules);
    const values = await engine.queryCameraValues();
    rules.cameraBrand.aliases.push({ id: 'fake', from: 'Unknown', to: 'Fake', enabled: true });
    rules.cropFactor.aliases.push({ id: 'fake', from: 'Unknown', to: '2', enabled: true });
    const preview = projectCameraAttributes(rules, values);
    for (const row of preview.filter(row => row.name === 'Unknown')) {
      expect(row).toMatchObject({ brand: 'Unknown', brandAliasId: null, brandPatternId: null,
        crop: null, cropPatternId: null, cropAliasId: null, source: 'unmatched' });
    }
    expect(preview.find(row => row.raw === 'ILCE-7RM3')).toMatchObject({
      brand: 'Sony', databaseBrand: 'Sony', brandAliasId: null, brandPattern: null,
    });
    await engine.applyCleanupRules(rules);
    expect(await engine.queryCameraValues()).toEqual(preview);
  } finally {
    close();
  }
});
