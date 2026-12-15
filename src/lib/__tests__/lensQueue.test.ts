import { expect, it } from 'vitest';
import { groupLensReview, type LensBodyGroup } from '../lensReview';
import { bodyOptions, canDecideNow, competingModels, pendingLenses } from '../lensQueue';

const row: LensBodyGroup = {
  cameraRaw: 'NIKON D800', lensRaw: '35mm F2', mount: 'Nikon F', body: 'B1', count: 4,
  brand: 'Unknown', model: '35mm F2', brandSource: 'unresolved', modelSource: 'unresolved',
  firstDate: null, lastDate: null, reason: '', decisionId: null,
};

it('uses all dates and includes missing serials in all-body counts', () => {
  const groups = groupLensReview([row, { ...row, body: '', count: 1 },
    { ...row, decisionId: 'assignment', count: 2 }, { ...row, cameraRaw: 'Other camera' }]);
  const options = bodyOptions(row, groups);
  expect(options.total).toBe(7);
  expect(options.known).toEqual([['B1', 6]]);
  expect(options.single).toBeUndefined();
  expect(bodyOptions(row, groupLensReview([row])).single).toBe('B1');
  expect(canDecideNow(groups.find(r => r.count === 5)!, [
    { ...row, id: 'assignment', enabled: true, from: '2020-01-01' },
  ])).toBe(false);
});

it('keeps a single fixed lens report out of the queue but surfaces competing reports', () => {
  const fixed = { ...row, mount: 'Fixed Lens' };
  expect(pendingLenses(groupLensReview([fixed, { ...fixed, lensRaw: 'Unknown' }]))).toHaveLength(0);
  const groups = groupLensReview([fixed, { ...fixed, lensRaw: 'Other' },
    { ...row, cameraRaw: 'No lens', lensRaw: '0.0 mm f/0.0' }, { ...row, cameraRaw: 'Decided', decisionId: '1' }]);
  expect(pendingLenses(groups).map(r => r.lensRaw).sort()).toEqual(['35mm F2', 'Other']);
});

it('never shortcuts a competing suggestion and keeps disabled decisions out of the way', () => {
  const [group] = groupLensReview([row]);
  expect(canDecideNow(group, [{ ...row, id: 'off', enabled: false }])).toBe(true);
  const first = { ...row, model: 'A', brand: 'Nikon' };
  expect(canDecideNow({ ...group, suggestions: [first, { ...first, model: 'B' }] }, [])).toBe(false);
});

it('retains competing evidence for editing without prompting on resolved groups', () => {
  const named = { ...row, modelSource: 'confirmed', brandSource: 'confirmed' } as const;
  const groups = groupLensReview([
    { ...row, decisionId: 'deferred' },
    { ...named, model: 'Sigma 35mm F2 DG DN', lensRaw: 'Sigma 35mm F2 DG DN', brand: 'Sigma' },
    { ...named, model: 'Canon EF 35mm f/2 IS USM', lensRaw: 'Canon EF 35mm f/2 IS USM', brand: 'Canon' },
  ]);
  const decided = groups.find(g => g.decisionId)!;
  expect(decided.suggestions).toEqual([]);
  expect(pendingLenses(groups)).toEqual([]);
  expect(competingModels(decided, 'B1')).toBe(true);
  expect(competingModels(decided, 'B2')).toBe(false);
});
