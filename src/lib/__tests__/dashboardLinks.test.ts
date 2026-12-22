import { expect, it } from 'vitest';
import { formatHash, parseUrlState } from '../urlState';

it.each([
  ['overview', 'v.years=sensor&v.activity=days'],
  ['gear', 'v.lenses=focal&v.focal=pick'],
  ['travel', 'v.countries=all&v.gps=source'],
  ['culling', 'v.tags=flag&v.collections=flag'],
])('restores only the selected dashboard views on %s', (tab, query) => {
  const hash = `#/${tab}?${query}`;
  const { state, warning } = parseUrlState(hash);
  expect(warning).toBe(false);
  expect(formatHash(state)).toBe(hash);
  expect(formatHash({ ...state, tab: 'custom' })).toBe('#/custom');
  expect(parseUrlState(hash + '-bad').warning).toBe(true);
});
