export type PerfCategory = 'boot' | 'storage' | 'duckdb' | 'query' | 'chart' | 'ui';

export interface PerfSpan {
  id: number;
  category: PerfCategory;
  name: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  meta?: Record<string, unknown>;
}

export interface PerfCategorySummary {
  count: number;
  sumMs: number;
  firstStartMs: number;
  lastEndMs: number;
  wallSpanMs: number;
}

export interface PerfReport {
  bootDone: boolean;
  bootDoneMs: number | null;
  totalSpanCount: number;
  byCategory: Record<string, PerfCategorySummary>;
  queries: PerfSpan[];
  spans: PerfSpan[];
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export function isPerfOverlayEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location?.search ?? '').get('perf') === '1';
  } catch {
    return false;
  }
}

function resolveInitialEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const search = window.location?.search ?? '';
    if (new URLSearchParams(search).get('perf') === '1') return true;
    if (window.localStorage?.getItem('lrstat.perf') === '1') return true;
  } catch {
    // ignore
  }
  return false;
}

function roundMs(n: number): number {
  return Math.round(n * 100) / 100;
}

const NOOP_END = (): PerfSpan | null => null;

class PerfMonitor {
  private enabled = resolveInitialEnabled();
  private epochMs = this.enabled ? nowMs() : 0;
  private seq = 0;
  private spans: PerfSpan[] = [];
  private bootDone = false;
  private bootDoneMs: number | null = null;
  private listeners = new Set<() => void>();
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(next: boolean): void {
    this.enabled = next;
    if (next && this.spans.length === 0) {
      this.epochMs = nowMs();
    }
  }

  private notify(): void {
    if (this.listeners.size === 0 || this.notifyTimer !== null) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      for (const listener of this.listeners) {
        try {
          listener();
        } catch {
          // ignore listener errors
        }
      }
    }, 100);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(
    category: PerfCategory,
    name: string,
    meta?: Record<string, unknown>
  ): (extraMeta?: Record<string, unknown>) => PerfSpan | null {
    if (!this.enabled) return NOOP_END;
    const id = ++this.seq;
    const startAbs = nowMs();
    const startMs = roundMs(startAbs - this.epochMs);
    const markStart = `lrstat:${id}:${name}:start`;
    const markEnd = `lrstat:${id}:${name}:end`;
    try {
      if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
        performance.mark(markStart);
      }
    } catch {
      // ignore
    }

    let finished = false;
    let cachedSpan: PerfSpan | null = null;

    return (extraMeta?: Record<string, unknown>) => {
      if (finished && cachedSpan) return cachedSpan;
      finished = true;
      const endAbs = nowMs();
      const endMs = roundMs(endAbs - this.epochMs);
      const durationMs = roundMs(Math.max(0, endAbs - startAbs));
      try {
        if (
          typeof performance !== 'undefined' &&
          typeof performance.mark === 'function' &&
          typeof performance.measure === 'function'
        ) {
          performance.mark(markEnd);
          performance.measure(`lrstat:${category}:${name}`, markStart, markEnd);
        }
      } catch {
        // ignore
      }
      const mergedMeta =
        meta || extraMeta
          ? { ...(meta ?? {}), ...(extraMeta ?? {}) }
          : undefined;
      const span: PerfSpan = {
        id,
        category,
        name,
        startMs,
        endMs,
        durationMs,
        ...(mergedMeta ? { meta: mergedMeta } : {}),
      };
      this.spans.push(span);
      cachedSpan = span;
      this.notify();
      return span;
    };
  }

  async measureAsync<T>(
    category: PerfCategory,
    name: string,
    fn: () => Promise<T>,
    meta?: Record<string, unknown>
  ): Promise<T> {
    if (!this.enabled) return fn();
    const end = this.start(category, name, meta);
    try {
      return await fn();
    } finally {
      end();
    }
  }

  mark(category: PerfCategory, name: string, meta?: Record<string, unknown>): PerfSpan | null {
    if (!this.enabled) return null;
    const id = ++this.seq;
    const t = roundMs(nowMs() - this.epochMs);
    try {
      if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
        performance.mark(`lrstat:${category}:${name}`);
      }
    } catch {
      // ignore
    }
    const span: PerfSpan = {
      id,
      category,
      name,
      startMs: t,
      endMs: t,
      durationMs: 0,
      ...(meta ? { meta } : {}),
    };
    this.spans.push(span);
    this.notify();
    return span;
  }

  markBootDone(): void {
    if (!this.enabled || this.bootDone) return;
    this.bootDone = true;
    this.bootDoneMs = roundMs(nowMs() - this.epochMs);
    this.mark('boot', 'boot:done', { bootDoneMs: this.bootDoneMs });
    this.printSummary();
    this.notify();
  }

  reset(): void {
    this.epochMs = this.enabled ? nowMs() : 0;
    this.seq = 0;
    this.spans = [];
    this.bootDone = false;
    this.bootDoneMs = null;
    if (this.notifyTimer !== null) {
      clearTimeout(this.notifyTimer);
      this.notifyTimer = null;
    }
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // ignore listener errors
      }
    }
  }

  getReport(): PerfReport {
    const byCategory: Record<string, PerfCategorySummary> = {};
    const queries: PerfSpan[] = [];

    for (const s of this.spans) {
      if (s.category === 'query') {
        queries.push(s);
      }
      const prev = byCategory[s.category];
      if (!prev) {
        byCategory[s.category] = {
          count: 1,
          sumMs: roundMs(s.durationMs),
          firstStartMs: s.startMs,
          lastEndMs: s.endMs,
          wallSpanMs: roundMs(Math.max(0, s.endMs - s.startMs)),
        };
      } else {
        prev.count += 1;
        prev.sumMs = roundMs(prev.sumMs + s.durationMs);
        if (s.startMs < prev.firstStartMs) prev.firstStartMs = s.startMs;
        if (s.endMs > prev.lastEndMs) prev.lastEndMs = s.endMs;
        prev.wallSpanMs = roundMs(Math.max(0, prev.lastEndMs - prev.firstStartMs));
      }
    }

    return {
      bootDone: this.bootDone,
      bootDoneMs: this.bootDoneMs,
      totalSpanCount: this.spans.length,
      byCategory,
      queries,
      spans: [...this.spans],
    };
  }

  printSummary(): void {
    const report = this.getReport();
    const label =
      report.bootDoneMs !== null
        ? `[LRStat Perf] Boot complete in ${report.bootDoneMs.toFixed(1)} ms (${report.totalSpanCount} spans)`
        : `[LRStat Perf] Summary (${report.totalSpanCount} spans)`;
    console.groupCollapsed(label);
    console.table(report.byCategory);
    if (report.queries.length > 0) {
      console.table(
        report.queries.map((q) => ({
          id: q.id,
          name: q.name,
          startMs: q.startMs,
          endMs: q.endMs,
          durationMs: q.durationMs,
          inFlight: q.meta?.inFlight ?? '',
          rows: q.meta?.rows ?? '',
        }))
      );
    }
    console.groupEnd();
  }
}

export const perfMonitor = new PerfMonitor();

declare global {
  interface Window {
    __lrstatPerf?: PerfMonitor;
  }
}

if (typeof window !== 'undefined') {
  window.__lrstatPerf = perfMonitor;
}
