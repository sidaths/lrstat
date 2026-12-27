import type {
  SavedChart,
  SavedChartHeight,
  SavedChartWidth,
} from '../types/photo';

export type BoardMoveDirection = 'left' | 'right' | 'up' | 'down';

export interface RowCardPlacement {
  chart: SavedChart;
  colStart: number;
  colSpan: 4 | 6 | 8 | 12;
}

const WIDTH_CYCLE: readonly SavedChartWidth[] = [
  'third',
  'half',
  'two_thirds',
  'full',
];

/**
 * Maps a saved chart width preset to its 12-column grid span.
 */
export function widthToCols(width: SavedChartWidth): 4 | 6 | 8 | 12 {
  switch (width) {
    case 'third':
      return 4;
    case 'half':
      return 6;
    case 'two_thirds':
      return 8;
    case 'full':
      return 12;
  }
}

/**
 * Cycles through the four supported panel widths:
 * `third` -> `half` -> `two_thirds` -> `full` -> `third`.
 */
export function cycleChartWidth(width: SavedChartWidth): SavedChartWidth {
  const idx = WIDTH_CYCLE.indexOf(width);
  return WIDTH_CYCLE[(idx + 1) % WIDTH_CYCLE.length];
}

/**
 * Formats the compact width button label using single-char fractions (`⅓`, `½`, `⅔`, `1`).
 */
export function formatWidthButtonLabel(width: SavedChartWidth): string {
  switch (width) {
    case 'third':
      return 'W: ⅓';
    case 'half':
      return 'W: ½';
    case 'two_thirds':
      return 'W: ⅔';
    case 'full':
      return 'W: 1';
  }
}

/**
 * Formats the compact height button label (`½` or `1`).
 */
export function formatHeightButtonLabel(height?: SavedChartHeight): string {
  return height === 'full' ? 'H: 1' : 'H: ½';
}

function sumRowCols(row: readonly SavedChart[]): number {
  let total = 0;
  for (const chart of row) {
    total += widthToCols(chart.width);
  }
  return total;
}

function splitOverflowRow(row: readonly SavedChart[]): SavedChart[][] {
  const result: SavedChart[][] = [];
  let current: SavedChart[] = [];
  let currentCols = 0;

  for (const chart of row) {
    const cols = widthToCols(chart.width);
    if (current.length > 0 && currentCols + cols > 12) {
      result.push(current);
      current = [chart];
      currentCols = cols;
    } else {
      current.push(chart);
      currentCols += cols;
    }
  }
  if (current.length > 0) {
    result.push(current);
  }
  return result;
}

/**
 * Groups saved charts into visual rows bounded to 12 columns each. Charts with
 * explicit non-negative integer `row` indices preserve their row grouping (splitting
 * any row that exceeds 12 columns); charts without `row` pack greedily afterward.
 */
export function packChartsIntoRows(charts: readonly SavedChart[]): SavedChart[][] {
  if (charts.length === 0) return [];

  const explicitBuckets = new Map<number, SavedChart[]>();
  const unpinned: SavedChart[] = [];

  for (const chart of charts) {
    if (typeof chart.row === 'number' && Number.isInteger(chart.row) && chart.row >= 0) {
      const bucket = explicitBuckets.get(chart.row);
      if (bucket) {
        bucket.push(chart);
      } else {
        explicitBuckets.set(chart.row, [chart]);
      }
    } else {
      unpinned.push(chart);
    }
  }

  const rows: SavedChart[][] = [];
  const sortedRowKeys = Array.from(explicitBuckets.keys()).sort((a, b) => a - b);
  for (const key of sortedRowKeys) {
    const bucket = explicitBuckets.get(key)!;
    rows.push(...splitOverflowRow(bucket));
  }

  if (unpinned.length > 0) {
    rows.push(...splitOverflowRow(unpinned));
  }

  return rows;
}

/**
 * Flattens row arrays back into a `SavedChart[]` list with normalized sequential
 * `row` indices (`0, 1, 2, ...`).
 */
export function flattenRows(rows: readonly (readonly SavedChart[])[]): SavedChart[] {
  const flat: SavedChart[] = [];
  rows.forEach((row, rowIndex) => {
    for (const chart of row) {
      flat.push({ ...chart, row: rowIndex });
    }
  });
  return flat;
}

/**
 * Computes centered 12-column CSS grid placements (`colStart` 1-based, `colSpan`)
 * for all cards in a single row. When a row sums to fewer than 12 columns (e.g.,
 * a single `half` card or two `third` cards), items are centered symmetrically.
 */
export function computeRowPlacements(row: readonly SavedChart[]): RowCardPlacement[] {
  const totalCols = sumRowCols(row);
  let cursor = Math.max(1, Math.floor((12 - totalCols) / 2) + 1);
  return row.map((chart) => {
    const colSpan = widthToCols(chart.width);
    const placement: RowCardPlacement = {
      chart,
      colStart: cursor,
      colSpan,
    };
    cursor += colSpan;
    return placement;
  });
}

/**
 * Returns true if the card at `(rowIdx, colIdx)` can move in `dir` (`left`,
 * `right`, `up`, or `down`). Solo-row isolation from shared top/bottom rows is
 * allowed even on the first or last visual row.
 */
export function canMoveChart(
  rows: readonly (readonly SavedChart[])[],
  rowIdx: number,
  colIdx: number,
  dir: BoardMoveDirection
): boolean {
  const row = rows[rowIdx];
  if (!row || colIdx < 0 || colIdx >= row.length) return false;
  switch (dir) {
    case 'left':
      return colIdx > 0;
    case 'right':
      return colIdx < row.length - 1;
    case 'up':
      return rowIdx > 0 || row.length > 1;
    case 'down':
      return rowIdx < rows.length - 1 || row.length > 1;
  }
}

/**
 * Moves a chart in 2 dimensions (left/right within a row, or up/down across rows,
 * joining a neighbor row when space permits or creating a centered solo row).
 */
export function moveChartInBoard(
  charts: readonly SavedChart[],
  chartId: string,
  dir: BoardMoveDirection
): SavedChart[] {
  const rows = packChartsIntoRows(charts).map((r) => [...r]);
  let rowIdx = -1;
  let colIdx = -1;

  for (let r = 0; r < rows.length; r++) {
    const c = rows[r].findIndex((item) => item.id === chartId);
    if (c >= 0) {
      rowIdx = r;
      colIdx = c;
      break;
    }
  }

  if (rowIdx < 0 || !canMoveChart(rows, rowIdx, colIdx, dir)) {
    return charts.slice();
  }

  if (dir === 'left' || dir === 'right') {
    const swapIdx = dir === 'left' ? colIdx - 1 : colIdx + 1;
    const row = rows[rowIdx];
    const tmp = row[colIdx];
    row[colIdx] = row[swapIdx];
    row[swapIdx] = tmp;
    return flattenRows(rows);
  }

  const [card] = rows[rowIdx].splice(colIdx, 1);
  const cardCols = widthToCols(card.width);
  const rowEmptied = rows[rowIdx].length === 0;
  if (rowEmptied) {
    rows.splice(rowIdx, 1);
  }

  if (dir === 'up') {
    if (rowIdx === 0) {
      rows.unshift([card]);
    } else {
      const targetRowIdx = rowIdx - 1;
      if (sumRowCols(rows[targetRowIdx]) + cardCols <= 12) {
        rows[targetRowIdx].push(card);
      } else {
        rows.splice(targetRowIdx, 0, [card]);
      }
    }
    return flattenRows(rows);
  }

  // dir === 'down'
  const hasRowBelow = rowEmptied ? rowIdx < rows.length : rowIdx + 1 < rows.length;
  if (!hasRowBelow) {
    rows.push([card]);
  } else {
    const targetRowIdx = rowEmptied ? rowIdx : rowIdx + 1;
    if (sumRowCols(rows[targetRowIdx]) + cardCols <= 12) {
      rows[targetRowIdx].unshift(card);
    } else {
      rows.splice(targetRowIdx + 1, 0, [card]);
    }
  }

  return flattenRows(rows);
}

/**
 * Cycles the target chart's width preset and normalizes rows so no row exceeds
 * 12 columns.
 */
export function cycleChartWidthInBoard(
  charts: readonly SavedChart[],
  chartId: string
): SavedChart[] {
  const updated = charts.map((c) =>
    c.id === chartId ? { ...c, width: cycleChartWidth(c.width) } : c
  );
  return flattenRows(packChartsIntoRows(updated));
}

export function reorderChartInBoard(
  charts: readonly SavedChart[],
  chartId: string,
  targetId: string,
  position: 'before' | 'after',
): SavedChart[] {
  if (chartId === targetId) return charts.slice();
  const chart = charts.find(item => item.id === chartId);
  if (!chart) return charts.slice();
  const rows = packChartsIntoRows(charts);
  const destination = rows.find(row => row.some(item => item.id === targetId));
  if (!destination) return charts.slice();
  const withoutSource = destination.filter(item => item.id !== chartId);
  const insertion = withoutSource.findIndex(item => item.id === targetId) + (position === 'after' ? 1 : 0);
  withoutSource.splice(insertion, 0, chart);
  return flattenRows(rows.flatMap(row =>
    splitOverflowRow(row === destination ? withoutSource : row.filter(item => item.id !== chartId))
  ));
}

export interface RemovedDashboardCard {
  boardId: string;
  chart: SavedChart;
  followingIds: string[];
}

export function recordCardRemoval(
  previous: RemovedDashboardCard[], boardId: string, charts: SavedChart[], chart: SavedChart,
): RemovedDashboardCard[] {
  const order = charts.map(card => card.id);
  // Insert older removals in reverse order to reconstruct the order before
  // successive deletions. This lets either removal be undone first.
  for (const removed of previous.toReversed()) {
    if (removed.boardId !== boardId || order.includes(removed.chart.id)) continue;
    const anchor = removed.followingIds.find(id => order.includes(id));
    order.splice(anchor ? order.indexOf(anchor) : order.length, 0, removed.chart.id);
  }
  return [...previous, { boardId, chart, followingIds: order.slice(order.indexOf(chart.id) + 1) }];
}
