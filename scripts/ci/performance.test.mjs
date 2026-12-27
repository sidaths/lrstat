import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { compare, parseAnalytics, preflight } from '../report-performance.mjs';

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
    revision: 'a'.repeat(40), input: 'b'.repeat(64), workload: 'e'.repeat(64), node: '26.12.0', chrome: '159.0.8154.59',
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
  assert.throws(() => compare(base, { ...base, workload: 'd'.repeat(64) }), /workloads differ/);
  assert.throws(() => compare(base, { ...base, node: '24.0.0' }), /versions/);
  assert.throws(() => compare(base, { ...base, revision: '::warning::' }), /Invalid/);
  const candidate = snapshot();
  candidate.timings['::warning::'] = [100, 200, 300];
  assert.doesNotMatch(compare(base, candidate), /::warning::/);
  candidate.timings['Overview KPIs'] = [5, 3, 4];
  assert.throws(() => compare(base, candidate), /range/);
});

function checkout(t) {
  const root = mkdtempSync(join(tmpdir(), 'lrstat-performance-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  const git = (...args) => execFileSync('git', args, { cwd: root, env, stdio: 'pipe' });
  function write(path, text) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  function commit() {
    git('add', '.');
    git('commit', '-q', '-m', 'Fixture');
  }
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  write('public/sample.lrstat', 'SYNTHETIC SAMPLE');
  write('package.json', JSON.stringify({ scripts: { 'bench:analytics': 'vite-node src/benchmarks/analytics.ts' } }));
  write('src/benchmarks/analytics.ts', '// fixed workload');
  write('src/lib/nodeAnalytics.ts', '// setup');
  commit();
  return { root, write, commit };
}

test('the dependency-free preflight uses committed inputs and prints a skip reason', async t => {
  const base = checkout(t), candidate = checkout(t);
  const cli = join(candidate.root, 'report-performance.mjs');
  copyFileSync(new URL('../report-performance.mjs', import.meta.url), cli);
  const run = () => execFileSync(process.execPath, [cli, 'preflight', base.root, candidate.root], { encoding: 'utf8' });
  assert.equal(run(), '');
  candidate.write('public/sample.lrstat', 'DIFFERENT SAMPLE');
  assert.equal(run(), '', 'uncommitted changes are outside the CI preflight');
  candidate.commit();
  candidate.write('public/sample.lrstat', 'SYNTHETIC SAMPLE');
  assert.match(run(), /Comparison skipped because the tracked sample files differ/);
});

test('preflight checks benchmark operations and npm scripts while allowing implementation changes', async t => {
  const base = checkout(t), candidate = checkout(t);
  candidate.write('src/lib/sqlQueryBuilder.ts', '// optimized SQL implementation');
  candidate.write('src/lib/nodeAnalytics.ts', '// additional test helper');
  candidate.commit();
  assert.equal(await preflight(base.root, candidate.root), null);
  candidate.write('src/benchmarks/analytics.ts', '// new workload with the same timing labels');
  candidate.commit();
  assert.match(await preflight(base.root, candidate.root), /workloads differ/);
  candidate.write('src/benchmarks/analytics.ts', '// fixed workload');
  candidate.write('package.json', JSON.stringify({ scripts: {
    'bench:analytics': 'vite-node src/benchmarks/analytics.ts',
    'prebench:analytics': 'node warm-up.mjs',
  } }));
  candidate.commit();
  assert.match(await preflight(base.root, candidate.root), /workloads differ/);
  candidate.write('package.json', '{}');
  candidate.commit();
  assert.match(await preflight(base.root, candidate.root), /benchmark is incomplete/);
});

test('the advisory workflow gates installation, bundling and timing on preflight', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/performance.yml', import.meta.url), 'utf8');
  const checks = workflow.slice(workflow.indexOf('- name: Check comparison inputs'));
  const gate = "if: steps.inputs.outputs.comparable == 'true'";
  assert.match(checks, /preflight base candidate[\s\S]+GITHUB_STEP_SUMMARY/);
  const [, bundle, measure] = workflow.split(/- name: (?:Bundle both revisions|Measure both builds with the same harness)/);
  assert.ok(bundle.indexOf(gate) >= 0 && bundle.indexOf(gate) < bundle.indexOf('npm ci'));
  assert.match(bundle, /npm ci && \.\/node_modules\/\.bin\/vite build/);
  assert.ok(measure.indexOf(gate) >= 0 && measure.indexOf(gate) < measure.indexOf('measure --root'));
  assert.doesNotMatch(workflow.slice(0, workflow.indexOf('- name: Check comparison inputs')), /npm ci|vite build/);
  const correctness = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(correctness, /name: Build and correctness[\s\S]+npm run build/);
});
