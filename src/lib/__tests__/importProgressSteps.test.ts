import { describe, expect, it } from 'vitest';
import type { IngestProgress } from '../../types/photo';
import { getImportProgressView } from '../importProgressSteps';

function makeProgress(
  stage: IngestProgress['stage'],
  percent = 50,
  message = 'Working...'
): IngestProgress {
  return { stage, percent, message };
}

describe('getImportProgressView', () => {
  it('maps every Lightroom stage to the expected title, active step, and statuses', () => {
    const cases: Array<{
      stage: IngestProgress['stage'];
      activeStepIndex: number;
      statuses: Array<'done' | 'active' | 'pending'>;
    }> = [
      {
        stage: 'opening',
        activeStepIndex: 0,
        statuses: ['active', 'pending', 'pending', 'pending', 'pending'],
      },
      {
        stage: 'reading_lookups',
        activeStepIndex: 1,
        statuses: ['done', 'active', 'pending', 'pending', 'pending'],
      },
      {
        stage: 'querying_photos',
        activeStepIndex: 2,
        statuses: ['done', 'done', 'active', 'pending', 'pending'],
      },
      {
        stage: 'building_parquet',
        activeStepIndex: 3,
        statuses: ['done', 'done', 'done', 'active', 'pending'],
      },
      {
        stage: 'saving_snapshot',
        activeStepIndex: 4,
        statuses: ['done', 'done', 'done', 'done', 'active'],
      },
      {
        stage: 'done',
        activeStepIndex: 4,
        statuses: ['done', 'done', 'done', 'done', 'done'],
      },
    ];

    for (const c of cases) {
      const view = getImportProgressView(makeProgress(c.stage, 42), 'lightroom');
      expect(view.title).toBe('Importing Lightroom Catalog');
      expect(view.activeStepIndex).toBe(c.activeStepIndex);
      expect(view.steps.map((s) => s.status)).toEqual(c.statuses);
      if (c.stage === 'done') {
        expect(view.roundedPercent).toBe(100);
      } else {
        expect(view.roundedPercent).toBe(42);
      }
    }
  });

  it('maps every snapshot stage to the expected title, active step, and statuses', () => {
    const cases: Array<{
      stage: IngestProgress['stage'];
      activeStepIndex: number;
      statuses: Array<'done' | 'active' | 'pending'>;
    }> = [
      { stage: 'opening', activeStepIndex: 0, statuses: ['active', 'pending', 'pending'] },
      { stage: 'reading_lookups', activeStepIndex: 0, statuses: ['active', 'pending', 'pending'] },
      { stage: 'querying_photos', activeStepIndex: 0, statuses: ['active', 'pending', 'pending'] },
      { stage: 'building_parquet', activeStepIndex: 1, statuses: ['done', 'active', 'pending'] },
      { stage: 'saving_snapshot', activeStepIndex: 2, statuses: ['done', 'done', 'active'] },
      { stage: 'done', activeStepIndex: 2, statuses: ['done', 'done', 'done'] },
    ];

    for (const c of cases) {
      const view = getImportProgressView(makeProgress(c.stage, 45), 'snapshot');
      expect(view.title).toBe('Opening Snapshot');
      expect(view.activeStepIndex).toBe(c.activeStepIndex);
      expect(view.steps.map((s) => s.status)).toEqual(c.statuses);
      if (c.stage === 'done') {
        expect(view.roundedPercent).toBe(100);
      } else {
        expect(view.roundedPercent).toBe(45);
      }
    }
  });

  it('marks all steps done and forces 100% when stage is done even with non-100 percent', () => {
    const lightroomView = getImportProgressView(makeProgress('done', Number.NaN), 'lightroom');
    expect(lightroomView.roundedPercent).toBe(100);
    expect(lightroomView.activeStepIndex).toBe(4);
    expect(lightroomView.steps.every((s) => s.status === 'done')).toBe(true);

    const snapshotView = getImportProgressView(makeProgress('done', 12), 'snapshot');
    expect(snapshotView.roundedPercent).toBe(100);
    expect(snapshotView.activeStepIndex).toBe(2);
    expect(snapshotView.steps.every((s) => s.status === 'done')).toBe(true);
  });

  it('clamps, rounds, and handles non-finite percentages', () => {
    expect(getImportProgressView(makeProgress('opening', -12.4), 'lightroom').roundedPercent).toBe(0);
    expect(getImportProgressView(makeProgress('opening', 142.8), 'lightroom').roundedPercent).toBe(100);
    expect(getImportProgressView(makeProgress('querying_photos', 42.6), 'lightroom').roundedPercent).toBe(43);
    expect(getImportProgressView(makeProgress('querying_photos', 42.4), 'lightroom').roundedPercent).toBe(42);
    expect(getImportProgressView(makeProgress('querying_photos', Number.NaN), 'lightroom').roundedPercent).toBeNull();
    expect(getImportProgressView(makeProgress('querying_photos', Number.POSITIVE_INFINITY), 'lightroom').roundedPercent).toBeNull();
    expect(getImportProgressView(makeProgress('querying_photos', Number.NEGATIVE_INFINITY), 'snapshot').roundedPercent).toBeNull();
  });

  const scanSample: IngestProgress = {
    ...makeProgress('querying_photos', 20),
    scanElapsedMs: 6000,
    rowsProcessed: 2000,
    totalRows: 10000,
  };

  it('reports a rounded scan estimate from observed throughput', () => {
    const view = getImportProgressView(scanSample, 'lightroom');
    expect(view.roundedPercent).toBe(20);
    expect(view.scanEta).toBe('About 25 sec left to scan');

    const nearEnd = { ...scanSample, rowsProcessed: 9900 };
    expect(getImportProgressView(nearEnd, 'lightroom').scanEta).toBe('A few seconds left to scan');
    const slowScan = { ...scanSample, scanElapsedMs: 29500 };
    expect(getImportProgressView(slowScan, 'lightroom').scanEta).toBe('About 2 min left to scan');
  });

  it('reserves 100% for a completed scan', () => {
    const nearlyComplete = { ...scanSample, rowsProcessed: 9990, percent: 99.9 };
    expect(getImportProgressView(nearlyComplete, 'lightroom').roundedPercent).toBe(99);
    const complete = { ...nearlyComplete, rowsProcessed: 10000, percent: 100 };
    expect(getImportProgressView(complete, 'lightroom').roundedPercent).toBe(100);
  });

  it('withholds the scan estimate for an early sample, missing data, or a finished scan', () => {
    for (const change of [
      { scanElapsedMs: 1000 },
      { scanElapsedMs: Number.NaN },
      { rowsProcessed: 0 },
      { rowsProcessed: 10000 },
      { rowsProcessed: 10100 },
      { totalRows: undefined },
      { percent: null },
    ]) {
      expect(getImportProgressView({ ...scanSample, ...change }, 'lightroom').scanEta).toBeNull();
    }
    expect(getImportProgressView({ ...scanSample, stage: 'building_parquet' }, 'lightroom').scanEta).toBeNull();
    expect(getImportProgressView(scanSample, 'snapshot').scanEta).toBeNull();
  });
});
