import { describe, expect, it } from 'vitest';
import {
  canMoveChart,
  computeRowPlacements,
  cycleChartWidth,
  cycleChartWidthInBoard,
  flattenRows,
  formatHeightButtonLabel,
  formatWidthButtonLabel,
  moveChartInBoard,
  packChartsIntoRows,
  reorderChartInBoard,
  widthToCols,
} from '../customBoardLayout';
import type { SavedChart, SavedChartWidth } from '../../types/photo';

function makeChart(
  id: string,
  width: SavedChartWidth,
  row?: number,
  height: 'half' | 'full' = 'half'
): SavedChart {
  return {
    id,
    title: id,
    width,
    height,
    ...(row !== undefined ? { row } : {}),
    createdAt: '2026-12-13T00:00:00.000Z',
    config: {
      chartType: 'bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  };
}

describe('customBoardLayout', () => {
  it('places a dragged card beside the anchor and splits any overflow', () => {
    const original = [
      makeChart('first', 'half', 0), makeChart('anchor', 'half', 0),
      makeChart('source', 'half', 1, 'full'), makeChart('later', 'third', 1),
    ];
    const reordered = reorderChartInBoard(original, 'source', 'anchor', 'before');
    expect(reordered.map(card => [card.id, card.row])).toEqual([
      ['first', 0], ['source', 0], ['anchor', 1], ['later', 2],
    ]);
    expect(reordered[1]).toMatchObject({ ...original[2], row: 0 });
    expect(reorderChartInBoard(original, 'first', 'missing', 'after')).toEqual(original);
    expect(reorderChartInBoard(original, 'first', 'anchor', 'after').map(card => card.id))
      .toEqual(['anchor', 'first', 'source', 'later']);
  });

  it('maps widths, cycles cleanly, and formats single-char labels', () => {
    expect(widthToCols('third')).toBe(4);
    expect(widthToCols('half')).toBe(6);
    expect(widthToCols('two_thirds')).toBe(8);
    expect(widthToCols('full')).toBe(12);

    expect(cycleChartWidth('third')).toBe('half');
    expect(cycleChartWidth('half')).toBe('two_thirds');
    expect(cycleChartWidth('two_thirds')).toBe('full');
    expect(cycleChartWidth('full')).toBe('third');

    expect(formatWidthButtonLabel('third')).toBe('W: ⅓');
    expect(formatWidthButtonLabel('half')).toBe('W: ½');
    expect(formatWidthButtonLabel('two_thirds')).toBe('W: ⅔');
    expect(formatWidthButtonLabel('full')).toBe('W: 1');

    expect(formatHeightButtonLabel('half')).toBe('H: ½');
    expect(formatHeightButtonLabel('full')).toBe('H: 1');
    expect(formatHeightButtonLabel(undefined)).toBe('H: ½');
  });

  it('greedily packs legacy charts and preserves explicit row grouping', () => {
    const legacy = [
      makeChart('a', 'half'),
      makeChart('b', 'half'),
      makeChart('c', 'third'),
      makeChart('d', 'two_thirds'),
      makeChart('e', 'half'),
    ];
    expect(packChartsIntoRows(legacy).map((r) => r.map((c) => c.id))).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e'],
    ]);

    const explicit = [
      makeChart('a', 'third', 0),
      makeChart('b', 'third', 1),
      makeChart('c', 'third', 1),
    ];
    expect(packChartsIntoRows(explicit).map((r) => r.map((c) => c.id))).toEqual([
      ['a'],
      ['b', 'c'],
    ]);
  });

  it('centers partial rows cleanly on a 12-column grid', () => {
    const placeIds = (charts: SavedChart[]) =>
      computeRowPlacements(charts).map((p) => ({
        id: p.chart.id,
        colStart: p.colStart,
        colSpan: p.colSpan,
      }));

    expect(placeIds([makeChart('solo3', 'third')])).toEqual([
      { id: 'solo3', colStart: 5, colSpan: 4 },
    ]);
    expect(placeIds([makeChart('solo2', 'half')])).toEqual([
      { id: 'solo2', colStart: 4, colSpan: 6 },
    ]);
    expect(placeIds([makeChart('solo23', 'two_thirds')])).toEqual([
      { id: 'solo23', colStart: 3, colSpan: 8 },
    ]);
    expect(placeIds([makeChart('a', 'third'), makeChart('b', 'third')])).toEqual([
      { id: 'a', colStart: 3, colSpan: 4 },
      { id: 'b', colStart: 7, colSpan: 4 },
    ]);
    expect(placeIds([makeChart('a', 'third'), makeChart('b', 'half')])).toEqual([
      { id: 'a', colStart: 2, colSpan: 4 },
      { id: 'b', colStart: 6, colSpan: 6 },
    ]);
    expect(placeIds([makeChart('a', 'third'), makeChart('b', 'two_thirds')])).toEqual([
      { id: 'a', colStart: 1, colSpan: 4 },
      { id: 'b', colStart: 5, colSpan: 8 },
    ]);
    expect(placeIds([makeChart('full', 'full')])).toEqual([
      { id: 'full', colStart: 1, colSpan: 12 },
    ]);
  });

  it('supports 2D movement including left/right swaps, solo row isolation, and joining neighbor rows', () => {
    const start = flattenRows([
      [makeChart('a', 'half'), makeChart('b', 'half')],
      [makeChart('c', 'full')],
      [makeChart('d', 'third')],
    ]);

    const rows = packChartsIntoRows(start);
    expect(canMoveChart(rows, 0, 0, 'left')).toBe(false);
    expect(canMoveChart(rows, 0, 0, 'right')).toBe(true);
    expect(canMoveChart(rows, 0, 0, 'up')).toBe(true); // can isolate onto solo row above
    expect(canMoveChart(rows, 2, 0, 'up')).toBe(true);
    expect(canMoveChart(rows, 2, 0, 'down')).toBe(false); // already solo on last row

    // Swap right within row 0: [b, a], [c], [d]
    const swapped = moveChartInBoard(start, 'a', 'right');
    expect(packChartsIntoRows(swapped).map((r) => r.map((c) => c.id))).toEqual([
      ['b', 'a'],
      ['c'],
      ['d'],
    ]);

    // Move 'b' up from top shared row -> isolates [b] as solo row 0: [b], [a], [c], [d]
    const isolatedTop = moveChartInBoard(swapped, 'b', 'up');
    expect(packChartsIntoRows(isolatedTop).map((r) => r.map((c) => c.id))).toEqual([
      ['b'],
      ['a'],
      ['c'],
      ['d'],
    ]);

    // Move 'a' down over full row [c] -> jumps below [c] as solo row: [b], [c], [a], [d]
    const jumpedFull = moveChartInBoard(isolatedTop, 'a', 'down');
    expect(packChartsIntoRows(jumpedFull).map((r) => r.map((c) => c.id))).toEqual([
      ['b'],
      ['c'],
      ['a'],
      ['d'],
    ]);

    // Move 'd' (third) up into row containing 'a' (half) -> 4 + 6 <= 12 -> joins row: [b], [c], [a, d]
    const joined = moveChartInBoard(jumpedFull, 'd', 'up');
    expect(packChartsIntoRows(joined).map((r) => r.map((c) => c.id))).toEqual([
      ['b'],
      ['c'],
      ['a', 'd'],
    ]);

    // Move 'd' down from last shared row -> isolates as solo last row: [b], [c], [a], [d]
    const isolatedBottom = moveChartInBoard(joined, 'd', 'down');
    expect(packChartsIntoRows(isolatedBottom).map((r) => r.map((c) => c.id))).toEqual([
      ['b'],
      ['c'],
      ['a'],
      ['d'],
    ]);
  });

  it('splits overflowing rows automatically when cycling a card width', () => {
    const start = flattenRows([
      [makeChart('a', 'half'), makeChart('b', 'half')],
    ]);
    // Cycling 'a' from half (6) -> two_thirds (8) overflows 8+6 > 12 -> [a], [b]
    const next = cycleChartWidthInBoard(start, 'a');
    expect(next.find((c) => c.id === 'a')?.width).toBe('two_thirds');
    expect(packChartsIntoRows(next).map((r) => r.map((c) => c.id))).toEqual([
      ['a'],
      ['b'],
    ]);
  });
});
