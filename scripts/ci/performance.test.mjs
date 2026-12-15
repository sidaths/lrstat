import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, parseAnalytics } from '../report-performance.mjs';

const benchmark = `Node v26.12.0 · 3600 entries · 3415 default photos
Reapply cleanup      30.89 ms median (28.42–65.70 ms)
Overview KPIs        1.67 ms median (1.47–2.39 ms)
Filter options       11.07 ms median (10.85–11.89 ms)
Filter options (hit) 0.06 ms median (0.05–0.06 ms)
Culling cards        0.50 ms median (0.48–0.57 ms)
Keywords/collections 1.64 ms median (1.62–2.52 ms)
Develop statistics   2.16 ms median (1.70–2.49 ms)
Monthly by model     4.07 ms median (3.38–4.31 ms)`;

function snapshot() {
  const report = parseAnalytics(benchmark);
  report.timings['Navigation to welcome'] = [30, 35, 60];
  report.timings['Sample click to Overview'] = [500, 520, 550];
  return {
    revision: 'a'.repeat(40), input: 'b'.repeat(64), node: '26.12.0', chrome: '159.0.8154.59',
    raw: 1000, gzip: 500, ...report,
  };
}

test('reads the benchmark including cache hits and rejects missing results', () => {
  const result = parseAnalytics(benchmark);
  assert.equal(result.entries, 3600);
  assert.equal(result.photos, 3415);
  assert.deepEqual(result.timings['Filter options (hit)'], [0.05, 0.06, 0.06]);
  assert.throws(() => parseAnalytics(benchmark.replace('Overview KPIs', 'Unknown')), /Incomplete/);
  assert.throws(() => parseAnalytics(benchmark + '\n' + benchmark), /Duplicate/);
  assert.throws(() => parseAnalytics(''), /population/);
});

test('shows signed median and size changes, including a zero baseline and changed counts', () => {
  const base = snapshot(), candidate = snapshot();
  base.timings['Filter options (hit)'] = [0, 0, 0.01];
  candidate.raw = 1250;
  candidate.photos++;
  candidate.timings['Sample click to Overview'] = [240, 260, 280];
  const result = compare(base, candidate);
  assert.ok(result.includes('| 1000 | 1250 | +250 (+25.0%) |'));
  assert.ok(result.includes('260.00 (240.00–280.00) | -260.00 (-50.0%)'));
  assert.ok(result.includes('Population changed'));
  assert.doesNotMatch(result, /NaN|Infinity/);
});

test('rejects incomparable runs and keeps arbitrary log or JSON content out of Markdown', () => {
  const base = snapshot();
  assert.throws(() => compare(base, { ...base, input: 'c'.repeat(64) }), /differ/);
  assert.throws(() => compare(base, { ...base, node: '24.0.0' }), /versions/);
  assert.throws(() => compare(base, { ...base, revision: '::warning::' }), /Invalid/);
  const candidate = snapshot();
  candidate.timings['::warning::'] = [100, 200, 300];
  assert.doesNotMatch(compare(base, candidate), /::warning::/);
  candidate.timings['Overview KPIs'] = [5, 3, 4];
  assert.throws(() => compare(base, candidate), /range/);
});
