import { expect, it } from 'vitest';
import type { FilterOptionItem } from '../filterDropdownState';
import { createFilterMatcher, indexFilterOptions, searchFilterOptions } from '../filterSearch';

function options(...labels: string[]): FilterOptionItem[] {
  return labels.map(label => ({ label, value: label }));
}

it('ranks exact aliases and labels before prefixes and substrings, with stable ties', () => {
  const [substring, prefix, exact] = options('Classic Sony Alpha 1', 'Sony Alpha 1 Mark II', 'Sony Alpha 1');
  const alias = { value: 'Sony α1', label: 'Sony α1', keywords: ['Sony Alpha 1'] };
  const index = indexFilterOptions([substring, prefix, alias, exact]);

  expect(searchFilterOptions(index, '  SONY  Alpha 1 ', 3, 'Camera Models')).toEqual({
    options: [alias, exact, prefix], total: 4, rank: 0,
  });
  expect(searchFilterOptions(index, 'Sony Alpha 1', 4, 'Camera Models').options).toEqual([
    alias, exact, prefix, substring,
  ]);
});

it('matches stored values, accessible labels and model brands while keeping the source item', () => {
  const item: FilterOptionItem = {
    value: 'ILCE-7M4', label: 'α7 IV', accessibleLabel: 'Alpha 7 Mark IV', brands: ['Sony'],
  };
  const index = indexFilterOptions([item]);
  for (const query of ['ilce-7m4', 'alpha 7 mark iv', 'sony']) {
    const result = searchFilterOptions(index, query, 10, 'Camera Models');
    expect(result.rank).toBe(0);
    expect(result.options[0]).toBe(item);
  }
});

it('requires every word on one option, combining brands, model names and earlier spellings', () => {
  const [zoom, prime, sigma, otherMaker, brand] = options(
    'FE 24-70mm F2.8 GM II', 'Studio Prime', 'Sigma Art', 'Other GM', 'Sony',
  );
  for (const lens of [zoom, prime, sigma]) lens.brands = ['Sony'];
  prime.keywords = ['FE 50mm F1.2 GM', 'Sony 50mm GM'];
  const lenses = [zoom, prime, sigma, otherMaker, brand];
  const index = indexFilterOptions(lenses);
  for (const [query, expected] of [
    ['Sony GM', [zoom, prime]], [' gm   SONY ', [zoom, prime]],
    ['Sony 2.8 gm', [zoom]], ['GM 24–70', [zoom]], ['50mm GM Sony', [prime]],
    ['Sony GM Art', []], ['Sony GM 2.0', []],
  ] as const) {
    const matcher = createFilterMatcher(query);
    expect(lenses.filter(matcher.test), query).toEqual(expected);
    expect(matcher.filter(index), query).toEqual(expected);
    const result = searchFilterOptions(index, query, 10, 'Lenses Lens Models');
    expect(result.options, query).toEqual(expected);
    expect(result.total, query).toBe(expected.length);
  }
  expect(searchFilterOptions(index, 'Lens Sony GM', 1, 'Lenses Lens Models')).toMatchObject({
    options: [zoom], total: 2,
  });
});

it('ranks contiguous matches first, then includes separated words even when a phrase matches', () => {
  const [loose, inside, exact, prefix, reverse] = options(
    'Summer in the Garden', 'Our Summer Garden', 'Summer Garden', 'Summer Garden Tour', 'Garden of Summer',
  );
  const index = indexFilterOptions([loose, inside, exact, prefix, reverse]);
  expect(searchFilterOptions(index, 'summer garden', 4, 'Keywords')).toEqual({
    options: [exact, prefix, inside, loose], total: 5, rank: 0,
  });
});

it('combines picker or section names with a value phrase and normalizes dash variants', () => {
  const [range, other] = options('1000–1600', '2000–3200');
  const exposure = indexFilterOptions([range, other]);
  expect(searchFilterOptions(exposure, 'ISO 1600', 10, 'Exposure ISO')).toEqual({
    options: [range], total: 1, rank: 2,
  });
  expect(searchFilterOptions(exposure, 'Exposure ISO 1000-1600', 10, 'Exposure ISO')).toEqual({
    options: [range], total: 1, rank: 0,
  });

  const [keyword, nonMatch] = options('Summer Getaway', 'Summer Garden');
  const tags = indexFilterOptions([keyword, nonMatch]);
  for (const query of ['keyword summer getaway', 'Summer Getaway keywords']) {
    expect(searchFilterOptions(tags, query, 10, 'Ratings & Tags Keywords')).toEqual({
      options: [keyword], total: 1, rank: 0,
    });
  }
});

it('ranks scope-only options last and preserves their input order', () => {
  const [videos, all, photos] = options('Videos only', 'Photos + Videos', 'Photos only');
  const index = indexFilterOptions([videos, all, photos]);
  expect(searchFilterOptions(index, 'photos', 10, 'Media Photos')).toEqual({
    options: [all, photos, videos], total: 3, rank: 1,
  });
  expect(searchFilterOptions(index, 'media', 2, 'Media Photos')).toEqual({
    options: [videos, all], total: 3, rank: 4,
  });
});

it('reports the full result count for empty searches and smaller pages', () => {
  const choices = options('Blue', 'Red', 'Green');
  const index = indexFilterOptions(choices);
  expect(searchFilterOptions(index, ' ', 2, 'Color Labels')).toEqual({
    options: choices.slice(0, 2), total: 3, rank: 0,
  });
  expect(searchFilterOptions(index, 'e', 0, 'Color Labels')).toEqual({
    options: [], total: 3, rank: 2,
  });
  expect(searchFilterOptions(index, 'pink', 2, 'Color Labels')).toEqual({
    options: [], total: 0, rank: Infinity,
  });
});
