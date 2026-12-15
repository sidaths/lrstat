import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog, openSnapshot } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

it('previews a merge without moving any items until the workspace save succeeds', async () => {
  const { engine, close } = await openSnapshot();
  try {
    const rules = createDefaultCleanupRules();
    const target = 'Fujifilm X100F';
    const filter = {
      ...createDefaultFilters(), media: 'all' as const, excludeInvalidDates: false,
      excludeVirtualCopies: false, cameras: [target],
    };
    // The override follows the display name. Renaming the Sony releases it.
    rules.cropFactor.aliases.push({ id: 'crop', from: 'Sony α7R III', to: '1.2', enabled: true });
    await engine.applyCleanupRules(rules);
    expect(await engine.queryFilterCount(filter)).toBe(618);
    const values = await engine.queryCameraValues();
    const original = structuredClone({ rules, values });
    const preview = await engine.previewCameraRename(rules, values, 'ILCE-7RM3', target);
    expect(preview).toMatchObject({
      matched: 643, changed: 643,
      changes: [{
        before: {
          raw: 'ILCE-7RM3', nameSource: 'database', mid: 'Sony Alpha 7R III', name: 'Sony α7R III',
          databaseName: 'Sony Alpha 7R III', crop: 1.2, source: 'override', count: 643,
        },
        after: {
          raw: 'ILCE-7RM3', nameSource: 'alias', mid: target, name: target,
          databaseName: 'Sony Alpha 7R III', brand: 'Sony', crop: 1, source: 'database', count: 643,
        },
      }],
      merged: [{ raw: target, name: target, crop: 1.528, source: 'database', count: 618 }],
    });
    expect({ rules, values }).toEqual(original);
    expect(await engine.queryFilterCount(filter)).toBe(618);

    await expect(engine.applyCleanupRules(preview.rules, [], () => {
      throw new Error('No storage available');
    })).rejects.toThrow('No storage available');
    expect(await engine.queryCameraValues()).toEqual(original.values);
    expect(await engine.queryFilterCount(filter)).toBe(618);

    await engine.applyCleanupRules(preview.rules);
    const committed = await engine.queryCameraValues();
    expect(committed).toContainEqual(preview.changes[0].after);
    expect(committed).toContainEqual(preview.merged[0]);
    expect(await engine.queryFilterCount(filter)).toBe(1261);
  } finally {
    close();
  }
});

it('counts every item sharing the SQL key and compares final names and brands', async () => {
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  ['A/Compact', 'B/Compact', 'B/Compact'].forEach((camera_raw, i) => {
    encoder.append({ ...photos[i], camera_raw });
  });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const rules = createDefaultCleanupRules();
    // A DuckDB capture has different replacement syntax from String.replace.
    rules.camera.regexes.push({ id: 'site', pattern: '^./(.+)$', replacement: '\\1', enabled: true });
    rules.camera.aliases = [{ id: 'kit', from: 'Compact', to: 'Desk 1', enabled: true }];
    rules.camera.postRegexes = [{ id: 'format', pattern: '^Draft (.+)$', replacement: '\\1', enabled: true }];
    rules.cameraBrand.aliases.push({ id: 'brand', from: 'Desk 2', to: 'Lab', enabled: true });
    rules.cropFactor.aliases.push({ id: 'override', from: 'Desk 2', to: '1.7', enabled: true });
    await engine.applyCleanupRules(rules);
    const values = await engine.queryCameraValues();
    expect(values.map(v => v.key)).toEqual(['Compact', 'Compact']);

    const unchanged = await engine.previewCameraRename(rules, values, 'Compact', 'Draft Desk 1');
    expect(unchanged).toMatchObject({ matched: 3, changed: 0, merged: [] });
    expect(unchanged.changes).toHaveLength(2);

    const preview = await engine.previewCameraRename(rules, values, 'Compact', 'Draft Desk 2');
    expect(preview.changes[0].after).toMatchObject({ crop: 1.7, source: 'override' });
    expect(preview).toMatchObject({ matched: 3, changed: 3, merged: [], willMerge: false });
    expect(preview.rules.camera.aliases).toMatchObject([{ from: 'Compact', to: 'Draft Desk 2' }]);
    await engine.applyCleanupRules(preview.rules);
    const committed = await engine.queryCameraValues();
    expect(preview.changes).toHaveLength(2);
    for (const { before, after } of preview.changes) {
      expect(before.name).toBe('Desk 1');
      expect(after).toMatchObject({ raw: before.raw, key: 'Compact', name: 'Desk 2', brand: 'Lab' });
      expect(committed).toContainEqual(after);
    }
  } finally {
    close();
  }
});

it('detects two differently displayed cameras joining under a brand new name', async () => {
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  for (const [i, raw] of ['ILCE-7RM3', 'Old ILCE-7RM3'].entries()) {
    encoder.append({ ...photos[i], camera_raw: raw });
  }
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const rules = createDefaultCleanupRules();
    rules.camera.regexes = [{ id: 'old', pattern: '^Old ', replacement: '', enabled: true }];
    rules.camera.aliases = [{ id: 'disabled', from: 'ILCE-7RM3', to: 'Desk 1', enabled: false }];
    await engine.applyCleanupRules(rules);
    const values = await engine.queryCameraValues();
    // The second spelling gets sensor data only through its replacement.
    expect(values).toMatchObject([
      { name: 'Sony α7R III', nameSource: 'database', mid: 'Sony Alpha 7R III', databaseName: 'Sony Alpha 7R III' },
      { name: 'ILCE-7RM3', nameSource: 'normalized', mid: 'ILCE-7RM3', databaseName: null, source: 'database' },
    ]);
    const result = await engine.previewCameraRename(rules, values, 'ILCE-7RM3', 'Desk 2');
    expect(result).toMatchObject({ matched: 2, changed: 2, willMerge: true, merged: [] });
    expect(result.rules.camera.aliases).toEqual([
      { id: 'disabled', from: 'ILCE-7RM3', to: 'Desk 2', enabled: true },
    ]);
    expect(rules.camera.aliases[0].enabled).toBe(false);
    await engine.applyCleanupRules(result.rules);
    const committed = await engine.queryCameraValues();
    expect(committed).toEqual(result.changes.map(change => change.after));
    for (const row of committed) {
      expect(row).toMatchObject({ name: 'Desk 2', nameSource: 'alias', mid: 'Desk 2' });
    }
  } finally {
    close();
  }
});

it('keeps the recorded database name separate from sensor matches through a replacement or alias', async () => {
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  for (const [i, raw] of ['ILCE-7RM3', 'Studio body'].entries()) {
    encoder.append({ ...photos[i], camera_raw: raw });
  }
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const rules = createDefaultCleanupRules();
    rules.camera.regexes = [{ id: 'sony', pattern: '^ILCE-7RM3$', replacement: 'Main body', enabled: true }];
    await engine.applyCleanupRules(rules);
    const values = await engine.queryCameraValues();
    expect(values).toMatchObject([
      { raw: 'ILCE-7RM3', nameSource: 'normalized', name: 'Main body', databaseName: 'Sony Alpha 7R III' },
      { raw: 'Studio body', nameSource: 'recorded', databaseName: null, source: 'unmatched' },
    ]);

    const preview = await engine.previewCameraRename(rules, values, 'Studio body', 'ILCE-7RM3');
    const { after } = preview.changes[0];
    expect(after).toMatchObject({
      nameSource: 'alias', name: 'ILCE-7RM3', databaseName: null, brand: 'Sony', crop: 1, source: 'database',
    });
    await engine.applyCleanupRules(preview.rules);
    expect(await engine.queryCameraValues()).toEqual([values[0], after]);
  } finally {
    close();
  }
});

it('tracks the winning name source even when the final camera values stay identical', async () => {
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  const recorded = "O'Brien's compact";
  for (const [i, raw] of ['ILCE-7RM3', recorded, '', 'Unknown'].entries()) {
    encoder.append({ ...photos[i], camera_raw: raw });
  }
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const rules = createDefaultCleanupRules();
    const values = await engine.queryCameraValues();
    expect(values.find(v => v.raw === recorded)).toMatchObject({
      nameSource: 'recorded', mid: recorded, name: recorded,
    });
    for (const raw of ['', 'Unknown']) {
      expect(values.find(v => v.raw === raw)).toMatchObject({
        nameSource: 'missing', mid: 'Unknown', name: 'Unknown', databaseName: null,
      });
    }

    // An exact alias can supply the very same text as the database.
    const preview = await engine.previewCameraRename(rules, values, 'ILCE-7RM3', 'Sony Alpha 7R III');
    expect(preview).toMatchObject({ matched: 1, changed: 0, willMerge: false });
    const { before, after } = preview.changes[0];
    expect(before).toMatchObject({ nameSource: 'database', mid: 'Sony Alpha 7R III', name: 'Sony α7R III' });
    expect(after).toEqual({ ...before, nameSource: 'alias' });
    expect(await engine.queryCameraValues()).toEqual(values);
    await engine.applyCleanupRules(preview.rules);
    expect(await engine.queryCameraValues()).toEqual(values.map(v => v.raw === before.raw ? after : v));
  } finally {
    close();
  }
});
