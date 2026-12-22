import { expect, it } from 'vitest';
import {
  addChartView, removeChartView, renameChartView, selectChartView, validViewLabels,
} from '../chartViews';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';

const original = { ...DEFAULT_EXPLORER_CONFIG, xTopN: 3, showUnknownBreakdown: true };

it('copies the active chart and swaps whole views without leaking optional settings', () => {
  const pair = addChartView(original);
  expect(pair.viewSwitch?.active).toBe(1);
  expect(pair.viewSwitch?.alternates).toEqual([original]);
  expect(selectChartView(pair, 1)).toBe(pair);

  const table = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'table' as const };
  const edited = { ...table, viewSwitch: pair.viewSwitch };
  const first = selectChartView(edited, 0);
  expect(first.viewSwitch?.alternates).toEqual([table]);
  expect(selectChartView(first, 1)).toEqual(edited);
  expect(removeChartView(edited)).toEqual(original);
  expect(selectChartView(original, 1)).toBe(original);
});

it('preserves tab order when copying an earlier chart or deleting a middle view', () => {
  const second = { ...addChartView(original), xTopN: 8 };
  const third = addChartView(selectChartView(second, 0));
  expect(third.xTopN).toBe(3);
  const fourth = addChartView({ ...third, xTopN: 11 });
  expect(fourth.xTopN).toBe(11);
  expect(addChartView(fourth)).toBe(fourth);
  for (const i of [-1, 0.5, 4, NaN]) expect(selectChartView(fourth, i)).toBe(fourth);
  const remaining = removeChartView(selectChartView({ ...fourth, xTopN: 2 }, 1));
  expect(remaining.viewSwitch?.labels).toEqual(['View 1', 'View 3', 'View 4']);
  expect(remaining.viewSwitch?.active).toBe(0);
  expect([0, 1, 2].map(index => selectChartView(remaining, index).xTopN)).toEqual([3, 11, 2]);
  expect(addChartView(remaining).viewSwitch?.labels).toEqual(['View 1', 'View 3', 'View 4', 'View 2']);
});

it('keeps a single custom name, finds an unused default and never removes the last view', () => {
  const single = renameChartView(original, 'VIEW 2');
  expect(single.viewSwitch?.labels).toEqual(['VIEW 2']);
  expect(removeChartView(single)).toBe(single);
  expect(renameChartView(single, 'View 1')).toEqual(original);
  const pair = addChartView(single);
  expect(pair.viewSwitch?.labels).toEqual(['VIEW 2', 'View 1']);
  expect(renameChartView(pair, 'view 2')).toBe(pair);
  expect(removeChartView(selectChartView(pair, 0))).toEqual(original);
});

it('requires one to four distinct printable names', () => {
  expect(validViewLabels(['Lens'])).toBe(true);
  expect(validViewLabels(['Lenses', 'Cameras', 'ISO', 'Aperture'])).toBe(true);
  for (const value of [
    new Array(2), [], ['a', 'b', 'c', 'd', 'e'], ['a', 'A'], ['a', ''], ['a', ' b'],
    ['a', 'b'.repeat(25)], ['a', 'b\nc'], ['a', '\ud800'], [1, 'b'], null,
  ]) expect(validViewLabels(value)).toBe(false);
});
