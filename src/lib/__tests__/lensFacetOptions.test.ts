import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { LENS_FOCAL_CLASS_ORDER, LENS_SPEED_ORDER } from '../lensSpecsParser';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const facets = [
  'lensTypes', 'lensSpeedClasses', 'lensApertureTypes',
  'focalLength35mmBuckets', 'lensFocalClasses', 'lensFocalCoverages', 'lensTraits',
] as const;

it('counts equivalent ranges per capture, including multiple ranges on one zoom', async () => {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  [28, 50, 52, null, 101].forEach((equivalent, index) => encoder.append({
    ...photo, id: index + 1, lens_raw: index === 4 ? '100mm f/2' : '24-85mm f/2.8-4',
    focal_length_35mm_raw: equivalent, focal_length: equivalent === null ? null : 35,
  }));
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const zooms = { ...createDefaultFilters(), lensTypes: ['Zoom'] };
    const selected = { ...zooms, focalLength35mmBuckets: ['25–34 mm', '50–69 mm'] };
    const options = await engine.queryFilterOptions(selected);
    expect(options.focalLength35mmBuckets).toEqual([
      { value: '25–34 mm', count: 1 }, { value: '50–69 mm', count: 2 },
      { value: '100–150 mm', count: 0 }, { value: 'Unknown', count: 1 },
    ]);
    expect(await engine.queryFilterCount(selected)).toBe(3);
    expect(options.lensTypes).toContainEqual({ value: 'Zoom', count: 3 });
    expect(await engine.queryFilterCount({ ...zooms, focalLength35mmBuckets: ['Unknown'] })).toBe(1);
    const none = { ...zooms, focalLength35mmBucketsMatchNone: true };
    expect(await engine.queryFilterCount(none)).toBe(0);
    expect((await engine.queryFilterOptions(none)).focalLength35mmBuckets).toEqual(options.focalLength35mmBuckets);
  } finally {
    close();
  }
});

it('counts each optical facet with its own selection removed and refreshes the same filter after Cleanup', async () => {
  const encoder = createPhotoArrowAccumulator();
  const photo = createAnalyticsCatalog()[0];
  const rawZoom = 'Custom 24-85mm f/2.8-4 Macro IS';
  const lensRaws = [
    rawZoom, rawZoom,
    'Custom 50mm f/1.4', 'Custom 200mm f/4 Mirror',
    'Custom 12mm f/5.6 Fisheye', 'Manual lens', 'Custom 350mm f/4',
  ];
  lensRaws.forEach((lens_raw, index) => encoder.append({
    ...photo, id: index + 1, lens_raw,
    capture_time: index === 0 ? '2022-01-01' : '2023-01-01',
    is_virtual_copy: index === lensRaws.length - 1,
  }));

  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const defaults = createDefaultFilters();
    const [, bright] = LENS_SPEED_ORDER;
    const [, wide, medium, portrait, telephoto, superTelephoto] = LENS_FOCAL_CLASS_ORDER;
    const combined = {
      ...defaults,
      yearFrom: 2023,
      lensTypes: ['Zoom'],
      lensSpeedClasses: [bright],
      lensApertureTypes: ['Variable'],
      lensFocalClasses: [medium],
      lensFocalCoverages: [wide],
      lensTraits: ['Macro'],
    };
    const coverageNone = { ...combined, lensFocalCoveragesMatchNone: true };
    const [before, none, same] = await Promise.all([
      engine.queryFilterOptions(combined),
      engine.queryFilterOptions(coverageNone),
      engine.queryFilterOptions(combined),
    ]);
    expect(same).toEqual(before);
    expect(before.lensTypes).toEqual([
      { value: 'Prime', count: 0 }, { value: 'Zoom', count: 1 }, { value: 'Unknown', count: 0 },
    ]);
    expect(before.lensFocalCoverages.filter(option => option.count > 0)).toEqual(
      [wide, medium, portrait].map(value => ({ value, count: 1 })),
    );
    expect(before.lensFocalCoverages).toContainEqual({ value: telephoto, count: 0 });
    expect(before.lensFocalCoverages.map(row => row.value)).not.toContain(superTelephoto);
    expect(before.lensTraits.filter(option => option.count > 0)).toEqual([
      { value: 'Macro', count: 1 }, { value: 'Stabilized', count: 1 },
      { value: 'Variable aperture', count: 1 },
    ]);
    // A photo with both traits still counts once in a combined filter.
    expect(await engine.queryFilterCount({
      ...defaults, lensTraits: ['Macro', 'Variable aperture'],
    })).toBe(2);

    for (const [filters, options] of [[combined, before], [coverageNone, none]] as const) {
      for (const facet of facets) {
        const counts = await Promise.all(options[facet].map(async row => ({
          value: row.value,
          count: await engine.queryFilterCount({
            ...filters, [facet]: [row.value], [facet + 'MatchNone']: false,
          }),
        })));
        expect(options[facet]).toEqual(counts);
      }
    }
    expect(none.lensFocalCoverages).toEqual(before.lensFocalCoverages);
    expect(none.lensTraits.every(row => row.count === 0)).toBe(true);
    expect((await engine.queryFilterOptions({ ...defaults, excludeVirtualCopies: false })).lensFocalClasses)
      .toContainEqual({ value: superTelephoto, count: 1 });

    await engine.applyCleanupRules(createDefaultCleanupRules(), [
      { id: 'chosen', enabled: true, cameraRaw: photo.camera_raw, lensRaw: rawZoom, model: 'Assigned 24mm f/2.8' },
    ]);
    const changed = await engine.queryFilterOptions(combined);
    expect(changed.lensTypes.every(row => row.count === 0)).toBe(true);
    await engine.applyCleanupRules(createDefaultCleanupRules());
    expect(await engine.queryFilterOptions(combined)).toEqual(before);
  } finally {
    close();
  }
});
