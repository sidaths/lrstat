import { useEffect, useState } from 'react';
import { perfMonitor, type PerfReport } from '../lib/perfMonitor';

export function PerfDebugPanel() {
  const [report, setReport] = useState<PerfReport>(() => perfMonitor.getReport());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setReport(perfMonitor.getReport());
    return perfMonitor.subscribe(() => {
      setReport(perfMonitor.getReport());
    });
  }, []);

  const payload = JSON.stringify({
    bootDone: report.bootDone,
    bootDoneMs: report.bootDoneMs,
    totalSpanCount: report.totalSpanCount,
    byCategory: report.byCategory,
    queries: report.queries,
    nonQuerySpans: report.spans.filter((s) => s.category !== 'query'),
  });

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <aside
      data-testid="perf-debug-panel"
      aria-label="Performance diagnostics"
      style={{
        position: 'fixed',
        right: 12,
        bottom: 12,
        zIndex: 9999,
        width: 'min(480px, calc(100vw - 24px))',
        maxHeight: '42vh',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: 10,
        borderRadius: 8,
        border: '1px solid var(--border-strong, #444)',
        background: 'var(--bg-surface, #151922)',
        color: 'var(--text-primary, #e5e7eb)',
        boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
        fontSize: 12,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <span>
          <strong>Perf</strong> · bootDone:{' '}
          <code>{String(report.bootDone)}</code> · bootDoneMs:{' '}
          <code>{report.bootDoneMs ?? 'null'}</code> · spans:{' '}
          <code>{report.totalSpanCount}</code>
        </span>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setReport(perfMonitor.getReport())}
          >
            Refresh
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              perfMonitor.reset();
              setReport(perfMonitor.getReport());
            }}
          >
            Reset
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void handleCopy()}>
            {copied ? 'Copied' : 'Copy JSON'}
          </button>
        </div>
      </div>
      <pre
        data-testid="perf-report-json"
        style={{
          margin: 0,
          padding: 8,
          overflow: 'auto',
          maxHeight: '28vh',
          borderRadius: 4,
          background: 'rgba(0,0,0,0.28)',
          fontSize: 11,
          lineHeight: 1.35,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}
      >
        {payload}
      </pre>
    </aside>
  );
}
