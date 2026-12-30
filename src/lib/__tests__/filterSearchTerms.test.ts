import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { matchesSearch } from '../filterDropdownState';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

function openCatalog() {
  const encoder = createPhotoArrowAccumulator();
  const [sony, legacy, phone] = createAnalyticsCatalog();
  encoder.append({ ...sony, camera_raw: 'ILCE-1', country_raw: 'England' });
  encoder.append({ ...legacy, camera_raw: 'Legacy body', country_raw: 'Legacy country' });
  encoder.append({ ...phone, camera_raw: 'iPhone11,2', country_raw: 'France' });
  return openAnalyticsCatalog(encoder.finish());
}

function matchingValues(
  options: readonly { value: string; brands?: string[] }[],
  terms: ReadonlyMap<string, readonly string[]>, query: string,
) {
  return options.filter(option => matchesSearch({
    ...option, label: option.value, keywords: terms.get(option.value),
  }, query)).map(option => option.value);
}

it('finds default EXIF, database and common spellings under the displayed camera and country names', async () => {
  const { engine, close } = await openCatalog();
  try {
    const options = await engine.queryFilterOptions();
    const terms = engine.filterSearchTerms;
    for (const query of ['ILCE-1', 'Sony Alpha 1', 'Sony a1', 'Sony α1']) {
      expect(matchingValues(options.cameras, terms.cameras, query)).toEqual(['Sony α1']);
    }
    expect(matchingValues(options.cameras, terms.cameras, 'iphone11,2')).toEqual(['iPhone XS']);
    expect(matchingValues(options.cameraBrands, terms.cameraBrands, 'ILCE-1')).toEqual([]);
    expect(matchingValues(options.countries, terms.countries, 'England')).toEqual(['United Kingdom']);
  } finally {
    close();
  }
});

it('refreshes search terms for merged cleanup options only after a successful save', async () => {
  const { engine, close } = await openCatalog();
  try {
    const rules = createDefaultCleanupRules();
    rules.camera.regexes.push({ id: 'initial', pattern: '^Legacy[[:space:]]+body$', replacement: 'Indexed body', enabled: true });
    rules.camera.aliases.push(
      { id: 'legacy', from: 'Indexed body', to: 'Alias body', enabled: true },
      { id: 'sony', from: 'ILCE-1', to: 'Studio Body', enabled: true },
    );
    rules.camera.postRegexes = [{ id: 'format', pattern: '^Alias body$', replacement: 'Studio Body', enabled: true }];
    rules.cameraBrand.regexes.push({ id: 'brand-pattern', pattern: '^Studio Body$', replacement: 'Lab', enabled: true });
    rules.cameraBrand.aliases.push({ id: 'brand-alias', from: 'Studio Body', to: 'Studio Gear', enabled: true });
    rules.country.regexes.push({ id: 'country-key', pattern: '^Legacy[[:space:]]+country$', replacement: 'Country key', enabled: true });
    rules.country.aliases.push({ id: 'country-alias', from: 'Country key', to: 'France', enabled: true });

    const committedTerms = structuredClone(engine.filterSearchTerms);
    await expect(engine.applyCleanupRules(rules, [], () => {
      throw new Error('Save failed');
    })).rejects.toThrow('Save failed');
    expect(engine.filterSearchTerms).toEqual(committedTerms);
    expect((await engine.queryFilterOptions()).cameras).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'Sony α1', count: 1 }),
    ]));

    await engine.applyCleanupRules(rules);
    const options = await engine.queryFilterOptions();
    const terms = engine.filterSearchTerms;
    expect(terms.cameras.has('Sony α1')).toBe(false);
    expect(options.cameras.filter(option => option.value === 'Studio Body')).toEqual([
      expect.objectContaining({ value: 'Studio Body', count: 2, brands: ['Studio Gear'] }),
    ]);
    for (const query of ['Legacy body', 'Indexed body', 'Alias body', 'ILCE-1', 'Sony Alpha 1', 'Sony a1', 'Lab']) {
      expect(matchingValues(options.cameras, terms.cameras, query)).toEqual(['Studio Body']);
    }
    for (const query of ['Lab', 'Sony']) {
      expect(matchingValues(options.cameraBrands, terms.cameraBrands, query)).toEqual(['Studio Gear']);
    }
    expect(matchingValues(options.cameraBrands, terms.cameraBrands, 'Legacy body')).toEqual([]);
    for (const query of ['Legacy country', 'Country key']) {
      expect(matchingValues(options.countries, terms.countries, query)).toEqual(['France']);
    }
    expect(options.countries.find(option => option.value === 'France')?.count).toBe(2);
  } finally {
    close();
  }
});
