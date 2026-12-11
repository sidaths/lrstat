import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { perfMonitor } from '../perfMonitor';

describe('perfMonitor', () => {
  beforeEach(() => {
    perfMonitor.reset();
    perfMonitor.setEnabled(true);
  });

  afterEach(() => {
    perfMonitor.reset();
    perfMonitor.setEnabled(false);
  });

  it('records synchronous and async spans and aggregates by category', async () => {
    const endBoot = perfMonitor.start('boot', 'boot:step', { phase: 1 });
    endBoot({ extra: 'ok' });

    const res = await perfMonitor.measureAsync('query', 'summaryKpis', async () => 42, {
      inFlight: 1,
    });
    expect(res).toBe(42);

    perfMonitor.mark('ui', 'tab:select:gear');

    const report = perfMonitor.getReport();
    expect(report.totalSpanCount).toBe(3);
    expect(report.byCategory.boot.count).toBe(1);
    expect(report.byCategory.query.count).toBe(1);
    expect(report.byCategory.ui.count).toBe(1);
    expect(report.queries).toHaveLength(1);
    expect(report.queries[0].name).toBe('summaryKpis');
    expect(report.queries[0].meta?.inFlight).toBe(1);
    expect(report.spans[0].meta).toEqual({ phase: 1, extra: 'ok' });
  });

  it('tracks bootDone and resets cleanly', () => {
    perfMonitor.markBootDone();
    const r1 = perfMonitor.getReport();
    expect(r1.bootDone).toBe(true);
    expect(typeof r1.bootDoneMs).toBe('number');
    expect(r1.spans.some((s) => s.name === 'boot:done')).toBe(true);

    perfMonitor.reset();
    const r2 = perfMonitor.getReport();
    expect(r2.bootDone).toBe(false);
    expect(r2.bootDoneMs).toBeNull();
    expect(r2.totalSpanCount).toBe(0);
    expect(r2.queries).toHaveLength(0);
  });

  it('is a zero-overhead no-op when disabled', async () => {
    perfMonitor.setEnabled(false);
    const end = perfMonitor.start('boot', 'disabled:span');
    expect(end({ a: 1 })).toBeNull();
    const val = await perfMonitor.measureAsync('query', 'disabled:q', async () => 99);
    expect(val).toBe(99);
    expect(perfMonitor.mark('ui', 'disabled:mark')).toBeNull();
    perfMonitor.markBootDone();

    const report = perfMonitor.getReport();
    expect(report.bootDone).toBe(false);
    expect(report.bootDoneMs).toBeNull();
    expect(report.totalSpanCount).toBe(0);
    expect(report.queries).toHaveLength(0);
  });
});
