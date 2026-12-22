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
        stage: 'normalizing',
        activeStepIndex: 3,
        statuses: ['done', 'done', 'done', 'active', 'pending'],
      },
      {
        stage: 'building_parquet',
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
      { stage: 'opening', activeStepIndex: 0, statuses: ['active', 'pending'] },
      { stage: 'reading_lookups', activeStepIndex: 0, statuses: ['active', 'pending'] },
      { stage: 'querying_photos', activeStepIndex: 0, statuses: ['active', 'pending'] },
      { stage: 'normalizing', activeStepIndex: 0, statuses: ['active', 'pending'] },
      { stage: 'building_parquet', activeStepIndex: 1, statuses: ['done', 'active'] },
      { stage: 'done', activeStepIndex: 1, statuses: ['done', 'done'] },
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
    expect(snapshotView.activeStepIndex).toBe(1);
    expect(snapshotView.steps.every((s) => s.status === 'done')).toBe(true);
  });

  it('clamps, rounds, and handles non-finite percentages', () => {
    expect(getImportProgressView(makeProgress('opening', -12.4), 'lightroom').roundedPercent).toBe(0);
    expect(getImportProgressView(makeProgress('opening', 142.8), 'lightroom').roundedPercent).toBe(100);
    expect(getImportProgressView(makeProgress('normalizing', 42.6), 'lightroom').roundedPercent).toBe(43);
    expect(getImportProgressView(makeProgress('normalizing', 42.4), 'lightroom').roundedPercent).toBe(42);
    expect(getImportProgressView(makeProgress('normalizing', Number.NaN), 'lightroom').roundedPercent).toBeNull();
    expect(getImportProgressView(makeProgress('normalizing', Number.POSITIVE_INFINITY), 'lightroom').roundedPercent).toBeNull();
    expect(getImportProgressView(makeProgress('normalizing', Number.NEGATIVE_INFINITY), 'snapshot').roundedPercent).toBeNull();
  });
});
