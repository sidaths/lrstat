import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { atlasCountry, mapCountrySelection } from '../atlasCountry';
import { buildCountryMapData, buildCountryMapOption } from '../chartOptions';
import { queryReviewValues } from '../cleanupReview';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { WORLD_PHOTO_MAP } from '../mapConfig';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { countryColors } from '../worldMapStyle';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';
import { auditedCountryNames } from './fixtures/auditedCountryNames';

it('lists every audited spelling in Countries without a finding or a rename', async () => {
  const reviewedNames = auditedCountryNames.flatMap(([, names]) => names);
  const unmappedNames = [
    'Antarctica', 'Caribbean Netherlands', 'Bouvet Island', 'Cocos (Keeling) Islands',
    'Christmas Island', 'French Guiana', 'Guadeloupe', 'Martinique', 'Réunion',
    'Svalbard & Jan Mayen', 'Tokelau', 'Mayotte', 'Virgin Islands', 'Frnce',
  ];
  const countries = [...reviewedNames, ...unmappedNames, 'Unknown'];
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  countries.forEach((country_raw, i) => encoder.append({
    ...photo, id: i + 1, country_raw, source_file_id: BigInt(i + 1),
  }));
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const rules = createDefaultCleanupRules();
    const review = await queryReviewValues(engine, 'country', rules, []);
    expect(new Map(review.map(row => [row.raw, row.name]))).toEqual(new Map(countries.map(name => [name, name])));
    expect(engine.cleanupNeeds.country).toEqual(new Set(unmappedNames));

    const config = { ...WORLD_PHOTO_MAP, topMode: 'all' } as const;
    const filters = { ...createDefaultFilters(), countries: reviewedNames };
    const rankings = await engine.queryExplorer(config, filters);
    expect(new Map(rankings.map(row => [row.x_val, row.metric_val]))).toEqual(new Map(reviewedNames.map(name => [name, 1])));
    expect(await engine.queryFilterCount({ ...filters, countries: ['Palestinian territories'] })).toBe(1);

    const regions = await engine.queryExplorer({ ...config, metric: 'median_iso' }, filters);
    expect(regions).toHaveLength(auditedCountryNames.length);
    expect(new Map(regions.map(row => [atlasCountry(row.x_val), row.row_count]))).toEqual(
      new Map(auditedCountryNames.map(([, names]) => [atlasCountry(names[0]), names.length])),
    );
  } finally { close(); }
});

it('shades both atlas regions while preserving catalog names in filters and rankings', async () => {
  const countries = ['Türkiye', 'Turkey', 'Türkiye', 'Vatican City'];
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  countries.forEach((country_raw, i) => encoder.append({
    ...photos[i], country_raw, source_file_id: BigInt(i === 1 ? 1 : i + 1), file_size_bytes: BigInt(i + 1) * 1_000_000n,
  }));
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const filters = createDefaultFilters();
    expect(engine.cleanupNeeds.country.size).toBe(0);
    const rows = await engine.queryExplorer(WORLD_PHOTO_MAP, filters);
    const data = buildCountryMapData(WORLD_PHOTO_MAP, rows, 'light');
    expect(rows.map(row => [row.x_val, row.metric_val])).toEqual([['Türkiye', 2], ['Turkey', 1], ['Vatican City', 1]]);
    expect(data.entries.map(row => [row.name, row.rawValue])).toEqual([['Turkey', 3], ['Vatican', 1]]);
    expect(countryColors(['Turkey', 'Vatican', 'Italy'], data, [0, 1]).size).toBe(2);
    const option = buildCountryMapOption(data, 'light') as {
      tooltip: { formatter: (params: unknown) => string };
    };
    expect(option.tooltip.formatter({ name: 'Vatican', data: data.entries[1] })).toBe('Vatican City: <b>1</b>');
    const names = engine.catalogCountries;
    const both = mapCountrySelection('Turkey', [], names);
    expect(new Set(both)).toEqual(new Set(['Türkiye', 'Turkey']));
    expect(await engine.queryFilterCount({ ...filters, countries: both })).toBe(3);
    expect(mapCountrySelection('Turkey', both, names)).toEqual([]);
    expect(mapCountrySelection('Vatican', both, names)).toEqual(['Vatican City']);
    const single = { ...filters, countries: ['Türkiye'] };
    expect(await engine.queryFilterCount(single)).toBe(2);
    const selected = await engine.queryExplorer(WORLD_PHOTO_MAP, single);
    expect(buildCountryMapData(WORLD_PHOTO_MAP, selected, 'dark').labelByCountry.get('Turkey')).toBe('Türkiye');

    // Combine the source readings, including distinct file IDs, before aggregation.
    for (const [metric, value] of [['median_iso', 300], ['pick_rate', 66.67], ['total_file_size_mb', 5]] as const) {
      const config = { ...WORLD_PHOTO_MAP, metric };
      const result = await engine.queryExplorer(config, filters);
      expect(result).toHaveLength(2);
      expect(result.find(row => row.x_val === 'Vatican City')?.row_count).toBe(1);
      expect(result.find(row => atlasCountry(row.x_val) === 'Turkey')).toMatchObject({ metric_val: value, row_count: 3 });
    }
  } finally { close(); }
});
