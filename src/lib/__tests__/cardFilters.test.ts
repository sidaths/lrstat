import { expect, it } from 'vitest';
import {
  activeCardFilterGroups, canCrossFilterCard, CARD_FILTER_GROUPS, changeFixedFilterGroup, readCardFilters,
  fixedFilterGroupKey, resolveCardFilters,
} from '../cardFilters';
import { createDefaultFilters } from '../catalogFilters';
import { applyDashboardAction } from '../dashboards';
import { assertDashboardsReadable, createDefaultWorkspace, parseWorkspaceImport, restoreWorkspace } from '../workspaceStore';
import { workspaceWithLegacyDashboard } from './fixtures/legacyWorkspace';

it('assigns each global filter field to exactly one card scope', () => {
  expect(Object.values(CARD_FILTER_GROUPS).flat().sort()).toEqual(Object.keys(createDefaultFilters()).sort());
});

it('fixes complete camera selections while inheriting dates and other groups', () => {
  const global = {
    ...createDefaultFilters(), cameraBrands: ['Sony'], excludedCameras: ['Sony α7R III'],
    cameras: ['Panasonic DC-G90'], years: [2024], countries: ['Japan'],
  };
  const fixed = readCardFilters(changeFixedFilterGroup(null, 'camera', {
    ...global, cameras: [], cameraBrands: ['Canon'], excludedCameras: [],
  }))!;
  expect(activeCardFilterGroups(fixed)).toEqual(['camera']);
  expect(resolveCardFilters(global, fixed)).toEqual({
    ...global, cameraBrands: ['Canon'], excludedCameras: [], cameras: [],
  });
  expect(canCrossFilterCard(fixed, { cameraBrands: ['Sony'] })).toBe(false);
  expect(canCrossFilterCard(fixed, { years: [2025] })).toBe(true);
  expect(changeFixedFilterGroup(fixed, 'camera')).toBeUndefined();
});

it('preserves explicit empty scopes and switches back to live filters when cleared', () => {
  const global = { ...createDefaultFilters(), lenses: ['Sample lens'], countries: ['Japan'] };
  const fixed = readCardFilters('none=lens&country=Australia')!;
  expect(resolveCardFilters(global, fixed)).toEqual({
    ...global, lenses: [], lensesMatchNone: true, countries: ['Australia'],
  });
  const cleared = readCardFilters(changeFixedFilterGroup(fixed, 'lens'));
  expect(resolveCardFilters(global, cleared)).toEqual({ ...global, countries: ['Australia'] });
  expect(resolveCardFilters(global, null)).toBe(global);
});

it('keeps a fixed Dates preset relative while replacing the global Dates group', () => {
  const global = { ...createDefaultFilters(), yearFrom: 2024, yearTo: 2024, countries: ['Japan'] };
  const fixed = readCardFilters(changeFixedFilterGroup(null, 'dates', {
    ...createDefaultFilters(), datePreset: 'this_year',
  }));
  expect(fixedFilterGroupKey('dates', fixed!)).toBe('d.preset=this_year');
  expect(resolveCardFilters(global, fixed)).toMatchObject({
    datePreset: 'this_year', yearFrom: null, yearTo: null, countries: ['Japan'],
  });
  expect(canCrossFilterCard(fixed, { datePreset: 'last_year' })).toBe(false);
});

it('preserves a complete fixed Edits group with Develop tile constraints', () => {
  const global = {
    ...createDefaultFilters(), cities: ['Tokyo'], developKpis: ['cropped' as const], onlyHdr: true,
  };
  const fixed = readCardFilters('city=Paris&feat=masks&develop=ai_masks');
  expect(resolveCardFilters(global, fixed)).toMatchObject({
    cities: ['Paris'], editFeatures: ['masks'], developKpis: ['ai_masks'], onlyHdr: false,
  });
  expect(canCrossFilterCard(fixed, { developKpis: [] })).toBe(false);
});

it('restores fixed and live cards without widening invalid selections', () => {
  const board = workspaceWithLegacyDashboard();
  const [fixed] = board.dashboards[0].charts;
  fixed.fixedFilterKey = 'cbrand=Canon&bbox=-5,12,178,-176&kw=Night%2C+Sky&kw=Travel&shoot=Home&shoot=Work';
  const fresh = createDefaultWorkspace();
  expect(parseWorkspaceImport(JSON.stringify(board), fresh)).toEqual(board);
  expect(restoreWorkspace(board)).toEqual(board);
  const scope = readCardFilters(fixed.fixedFilterKey);
  expect(resolveCardFilters({ ...createDefaultFilters(), keywords: ['Street'], shootNames: ['Beach'] }, scope))
    .toMatchObject({ keywords: ['Night, Sky', 'Travel'], shootNames: ['Home', 'Work'] });
  expect(canCrossFilterCard(scope, { keywords: ['Street'] })).toBe(false);
  expect(canCrossFilterCard(scope, { shootNames: ['Beach'] })).toBe(false);

  for (const key of ['cbrand=Canon&future=Sony', '', null]) {
    const broken = JSON.parse(JSON.stringify(board));
    broken.dashboards[0].charts[0].fixedFilterKey = key;
    expect(() => parseWorkspaceImport(JSON.stringify(broken), fresh)).toThrow(/invalid.*chart/i);
    expect(restoreWorkspace(broken).dashboards[0].charts.some(card => card.id === fixed.id)).toBe(false);
    expect(() => assertDashboardsReadable(broken, restoreWorkspace(broken))).toThrow(/unreadable/);
  }
});

it('preserves fixed filters when moving a card and detects conflicting filter edits', () => {
  const base = workspaceWithLegacyDashboard();
  const [board] = base.dashboards;
  const [original] = board.charts;
  const canon = { ...original, fixedFilterKey: 'cbrand=Canon' };
  const current = { ...base, dashboards: [{ ...board, charts: [canon, ...board.charts.slice(1)] }] };
  expect(() => applyDashboardAction({
    type: 'edit-cards', boardId: board.id, targetId: original.id, update: cards => cards,
  }, base, current)).toThrow(/changed/);

  const patch = applyDashboardAction({
    type: 'transfer-card', boardId: board.id, destinationId: board.id, targetId: canon.id, copyId: 'copy',
  }, current, current);
  expect(patch.dashboards?.[0].charts.at(-1)).toMatchObject({ id: 'copy', fixedFilterKey: canon.fixedFilterKey });
});
