import { expect, it } from 'vitest';
import { selectChartView } from '../chartViews';
import { WORLD_PHOTO_COVERAGE } from '../mapConfig';
import { createNavigation, formatViewLinkHash, formatHash, parseUrlState } from '../urlState';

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

it('keeps the map seed out of every link and drops private labels and filters in both modes', () => {
  const nav = createNavigation();
  nav.tab = 'explorer';
  nav.explorerCamera = { minLat: 12.3456, maxLat: 14, minLon: 71, maxLon: 72 };
  nav.filters.locationBounds = { minLat: -5, maxLat: 15, minLon: 170, maxLon: -170 };
  for (const index of [0, 1]) {
    const view = selectChartView(WORLD_PHOTO_COVERAGE, index);
    nav.explorer = { ...view, viewSwitch: { ...view.viewSwitch!, labels: ['Private 1', 'Private 2'] } };
    const link = formatViewLinkHash(nav);
    expect(link).not.toMatch(/bbox|12\.3456|Private/);
    const { state, warning } = parseUrlState(link);
    expect(warning).toBe(false);
    expect(state.explorer.viewSwitch?.active).toBe(index);
    expect(selectChartView(state.explorer, 1).chartType).toBe('gps_clusters');
    const detailed = formatViewLinkHash(nav, true);
    expect(detailed).toContain('bbox=-5,15,170,-170');
    expect(detailed).not.toContain('12.3456');
  }
});
