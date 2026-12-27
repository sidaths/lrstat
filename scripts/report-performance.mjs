import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

// Both revisions use the same harness, including when the base predates it.
// Accept only known metrics, so arbitrary benchmark output cannot enter Markdown.
const queries = [
  'Reapply cleanup', 'Overview KPIs', 'Filter options', 'Filter options (hit)',
  'Culling cards', 'Keywords/collections', 'Develop statistics', 'Monthly by model',
];
const welcome = 'Navigation to welcome';
const sample = 'Sample click to Overview';
const metrics = [welcome, sample, ...queries];
const samplePath = 'public/sample.lrstat';
const benchmarkPath = 'src/benchmarks/analytics.ts';
const benchmarkScript = 'bench:analytics';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function check(ok, message) {
  if (!ok) throw new Error(message);
}

async function workloadFingerprint(read) {
  const [manifest, source] = await Promise.all(['package.json', benchmarkPath].map(read));
  if (!manifest || !source) return null;
  const { scripts } = JSON.parse(manifest);
  if (typeof scripts?.[benchmarkScript] !== 'string' || !scripts[benchmarkScript].trim()) return null;
  const commands = [benchmarkScript, 'pre' + benchmarkScript, 'post' + benchmarkScript].map(key => scripts[key] ?? null);
  return digest(JSON.stringify([commands, digest(source)]));
}

async function trackedInputs(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const paths = [samplePath, 'package.json', benchmarkPath];
  const tree = new Map(git('ls-tree', '--full-tree', 'HEAD', '--', ...paths).toString().split('\n').flatMap(line => {
    const entry = /^100(?:644|755) blob ([0-9a-f]+)\t(.+)$/.exec(line);
    return entry ? [[entry[2], entry[1]]] : [];
  }));
  return {
    sample: tree.get(samplePath),
    workload: await workloadFingerprint(path => tree.has(path) ? git('cat-file', 'blob', tree.get(path)) : null),
  };
}

export async function preflight(baseRoot, candidateRoot) {
  const [base, candidate] = await Promise.all([trackedInputs(baseRoot), trackedInputs(candidateRoot)]);
  if (!base.sample || !candidate.sample) return 'a tracked sample file is missing';
  if (base.sample !== candidate.sample) return 'the tracked sample files differ';
  if (!base.workload || !candidate.workload) return 'the tracked analytics benchmark is incomplete';
  if (base.workload !== candidate.workload) return 'the tracked analytics workloads differ';
  return null;
}

export function parseAnalytics(output) {
  const counts = output.match(/· (\d+) entries · (\d+) default photos$/m);
  check(counts, 'Missing analytics population');
  const timings = {};
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^(.+?) +(\d+\.\d+) ms median \((\d+\.\d+)–(\d+\.\d+) ms\)$/);
    if (!match || !queries.includes(match[1])) continue;
    const [, name, median, min, max] = match;
    check(!timings[name], 'Duplicate analytics measurement');
    timings[name] = [+min, +median, +max];
  }
  check(queries.every(name => timings[name]), 'Incomplete analytics timings');
  return { entries: +counts[1], photos: +counts[2], timings };
}

async function measureBrowser(root, report) {
  const [{ chromium }, { preview }] = await Promise.all([import('playwright-core'), import('vite')]);
  const server = await preview({
    root, configFile: false, envFile: false, logLevel: 'silent',
    preview: { host: '127.0.0.1', port: 0 },
  });
  const { origin } = new URL(server.resolvedUrls.local[0]);
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome' });
    report.chrome = browser.version();
    const starts = [], opens = [];
    for (let i = 0; i <= 5; i++) {
      const page = await browser.newPage({ locale: 'en-US', serviceWorkers: 'block' });
      await page.route('**/*', route => new URL(route.request().url()).origin === origin
        ? route.continue() : route.abort());
      const scripts = new Map();
      if (!i) page.on('response', response => {
        if (/\.m?js$/.test(new URL(response.url()).pathname)) scripts.set(response.url(), response);
      });
      await page.goto(origin);
      const ready = await page.waitForFunction(() =>
        document.querySelector('.welcome-actions button')?.checkVisibility() && performance.now());
      // During warm-up count each welcome request once, before loading the
      // sample. Summing all of dist would include lazy database and map chunks.
      if (!i) {
        report.raw = report.gzip = 0;
        for (const response of [...scripts.values()]) {
          const bytes = await response.body();
          report.raw += bytes.length;
          report.gzip += gzipSync(bytes).length;
        }
      }
      const button = page.getByRole('button', { name: 'Try Sample Catalog', exact: true });
      await button.evaluate(el => el.addEventListener('click', () => performance.mark('sample-start'), { once: true }));
      await button.click();
      const opened = await page.waitForFunction(expected =>
        document.querySelector('.kpi-value')?.textContent === expected &&
        performance.measure('sample-open', 'sample-start').duration, report.photos.toLocaleString('en-US'));
      if (i) {
        starts.push(await ready.jsonValue());
        opens.push(await opened.jsonValue());
      }
      await page.close();
    }
    const range = times => {
      const [min, , median, , max] = times.sort((a, b) => a - b);
      return [min, median, max];
    };
    report.timings[welcome] = range(starts);
    report.timings[sample] = range(opens);
  } finally {
    await browser?.close();
    await server.close();
  }
}

async function measure(root) {
  function run(command, ...args) {
    try {
      return execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
    } catch {
      throw new Error(`Could not run ${command} ${args.join(' ')} in the target checkout`);
    }
  }
  const input = digest(await readFile(resolve(root, samplePath)));
  check(input === digest(await readFile(resolve(root, 'dist/sample.lrstat'))), 'Rebuild dist before comparing samples');
  const workload = await workloadFingerprint(path => readFile(resolve(root, path)));
  check(workload, 'Incomplete analytics workload');
  const report = {
    revision: run('git', 'rev-parse', 'HEAD'), node: process.versions.node, input, workload,
    ...parseAnalytics(run('npm', 'run', '--silent', 'bench:analytics')),
  };
  await measureBrowser(root, report);
  validate(report);
  return report;
}

function validate(report) {
  check(typeof report.revision === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(report.revision)
    && typeof report.input === 'string' && /^[a-f0-9]{64}$/.test(report.input)
    && typeof report.workload === 'string' && /^[a-f0-9]{64}$/.test(report.workload),
    'Invalid revision, input hash or workload hash');
  for (const version of [report.node, report.chrome]) {
    check(typeof version === 'string' && /^\d+(?:\.\d+){2,3}$/.test(version), 'Invalid runtime version');
  }
  for (const value of [report.raw, report.gzip, report.entries, report.photos]) {
    check(Number.isSafeInteger(value) && value > 0, 'Missing size or sample count');
  }
  for (const name of metrics) {
    const values = report.timings?.[name];
    check(Array.isArray(values) && values.length === 3 && values.every(Number.isFinite)
      && values[0] >= 0 && values[0] <= values[1] && values[1] <= values[2], 'Invalid timing range');
  }
}

export function compare(base, candidate) {
  validate(base);
  validate(candidate);
  check(base.input === candidate.input, 'Sample files differ. Re-run with identical input.');
  check(base.workload === candidate.workload, 'Analytics workloads differ');
  check(base.node === candidate.node && base.chrome === candidate.chrome, 'Runtime versions differ');
  const rows = [
    '## Performance · advisory',
    '',
    `Node ${base.node} · Chrome ${base.chrome} · Sample SHA-256 \`${base.input.slice(0, 12)}\` · Analytics workload \`${base.workload.slice(0, 12)}\``,
    '',
    `| Metric | Base \`${base.revision.slice(0, 12)}\` | Candidate \`${candidate.revision.slice(0, 12)}\` | Change |`,
    '| --- | ---: | ---: | ---: |',
    `| Sample entries | ${base.entries} | ${candidate.entries} | |`,
    `| Default photos | ${base.photos} | ${candidate.photos} | |`,
  ];
  function row(name, before, after, delta, baseline, precision) {
    const sign = delta > 0 ? '+' : '';
    const percent = baseline ? ` (${sign}${(delta / baseline * 100).toFixed(1)}%)` : '';
    rows.push(`| ${name} | ${before} | ${after} | ${sign}${delta.toFixed(precision)}${percent} |`);
  }
  for (const key of ['raw', 'gzip']) {
    row(`Initial JS (${key} bytes)`, base[key], candidate[key], candidate[key] - base[key], base[key], 0);
  }
  const format = ([min, median, max]) => `${median.toFixed(2)} (${min.toFixed(2)}–${max.toFixed(2)})`;
  for (const name of metrics) {
    const a = base.timings[name], b = candidate.timings[name];
    row(name, format(a), format(b), b[1] - a[1], a[1], 2);
  }
  rows.push('', 'Times in ms show the median (min–max) of five runs after one warm-up. Each browser run starts with a fresh profile. Negative changes are smaller or faster.');
  if (base.photos !== candidate.photos || base.entries !== candidate.entries) {
    rows.push('', '**Population changed.** Check the counts before interpreting timings.');
  }
  return rows.join('\n');
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ options: { root: { type: 'string' } }, allowPositionals: true });
  if (positionals[0] === 'measure' && positionals.length === 1) {
    console.log(JSON.stringify(await measure(resolve(values.root ?? '.')), null, 2));
  } else if (positionals[0] === 'preflight' && positionals.length === 3 && !values.root) {
    const reason = await preflight(resolve(positionals[1]), resolve(positionals[2]));
    if (reason) console.log(`## Performance · advisory

Comparison skipped because ${reason}.`);
  } else if (positionals[0] === 'compare' && positionals.length === 3 && !values.root) {
    const load = async path => JSON.parse(await readFile(path, 'utf8'));
    console.log(compare(await load(positionals[1]), await load(positionals[2])));
  } else {
    throw new Error('Expected preflight BASE CANDIDATE, measure [--root DIR] or compare BASE.json CANDIDATE.json');
  }
}
