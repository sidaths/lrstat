import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { lanes, validateLanes } from '../run-browser-lane.mjs';

const runner = fileURLToPath(new URL('../run-browser-lane.mjs', import.meta.url));

test('the Chrome CLI validates live suite coverage and rejects invalid arguments', () => {
  const check = (...args) => spawnSync(process.execPath, [runner, ...args], { encoding: 'utf8' });
  const result = check('--check');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Four Chrome lanes cover \d+ test files exactly once/);
  for (const args of [[], ['0'], ['5'], ['01'], ['1', '2'], ['--check', '1']]) {
    const invalid = check(...args);
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /Usage:/);
  }
});

test('Chrome assignments reject empty lanes, duplicates, new files and stale paths', () => {
  const files = ['a', 'b', 'c', 'd'];
  const assigned = files.map(file => [file]);
  assert.doesNotThrow(() => validateLanes(assigned, files));
  assert.throws(() => validateLanes(assigned.slice(0, 3), files), /Expected four/);
  assert.throws(() => validateLanes([[], ...assigned.slice(1)], files), /lane 1 has no test files/);
  assert.throws(() => validateLanes([['a', 'b'], ...assigned.slice(1)], files), /Duplicate.*b/);
  assert.throws(() => validateLanes(assigned, [...files, 'new']), /Unassigned.*new/);
  assert.throws(() => validateLanes(assigned, files.slice(0, 3)), /not found.*d/);
});

test('the Chrome runner logs an assertion in the second worker before the first worker finishes', async t => {
  const root = mkdtempSync(join(tmpdir(), 'lrstat-browser-lanes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  const write = (file, source) => writeFileSync(join(root, 'scripts', file), source);
  for (const file of lanes.flat()) write(file, 'import test from "node:test"; test("fixture passes", () => {});');

  const [first, second] = lanes[0];
  write(first, `
    import test from 'node:test';
    import { existsSync } from 'node:fs';
    import { setTimeout } from 'node:timers/promises';
    test('first worker finishes after the second reports', { timeout: 5000 }, async ({ signal }) => {
      while (!existsSync('release-first')) await setTimeout(20, undefined, { signal });
    });
  `);
  write(second, `
    import assert from 'node:assert/strict';
    import test from 'node:test';
    test('second worker assertion', () => assert.fail('fixture assertion'));
  `);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const options = { cwd: root, env, timeout: 10000 };
  const child = spawn(process.execPath, [runner, '1'], options);
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', text => { stdout += text; });
  child.stderr.setEncoding('utf8').on('data', text => {
    stderr += text;
    if (stderr.includes('AssertionError') && stderr.includes('fixture assertion')) {
      writeFileSync(join(root, 'release-first'), '');
    }
  });
  const [status] = await once(child, 'close');
  assert.equal(status, 1, stdout + stderr);
  assert.match(stdout, /^ok 1 - first worker finishes after the second reports$/m);
  assert.match(stdout, /not ok \d+ - second worker assertion/);
  assert.match(stderr, /Chrome test failed .*second worker assertion/);

  write(second, `import './missing-module.mjs';`);
  const broken = spawnSync(process.execPath, [runner, '1'], { ...options, encoding: 'utf8' });
  assert.equal(broken.status, 1, broken.stdout + broken.stderr);
  assert.match(broken.stdout, /ERR_MODULE_NOT_FOUND/);

  write(second, 'import test from "node:test"; test("fixture passes", () => {});');
  const passing = spawnSync(process.execPath, [runner, '1'], { ...options, encoding: 'utf8' });
  assert.equal(passing.status, 0, passing.stdout + passing.stderr);
  assert.match(passing.stdout, /# fail 0/);
});

test('the Chrome summary requires a successful matrix and a receipt from every lane', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const matrix = workflow.split('\n  chrome_lanes:\n')[1].split('\n  chrome:\n')[0];
  assert.match(matrix, /timeout-minutes: 20\n\s+strategy:\n\s+fail-fast: false\n\s+matrix:\n\s+lane: \[1, 2, 3, 4\]/);
  const gate = workflow.split('\n  chrome:\n')[1].split(/\n  \w+:/)[0];
  assert.match(gate, /name: Chrome\n\s+needs: chrome_lanes\n\s+if: \$\{\{ always\(\) \}\}/);
  const command = gate.match(/^        run: \|\n((?: {10}.*\n?)+)/m)[1].replace(/^ {10}/gm, '');
  const passing = { MATRIX_RESULT: 'success', LANE_1: 'success', LANE_2: 'success', LANE_3: 'success', LANE_4: 'success' };
  const check = overrides => spawnSync('bash', ['-e', '-c', command], {
    env: { ...process.env, ...passing, ...overrides, GITHUB_STEP_SUMMARY: '/dev/null' },
    encoding: 'utf8',
  });
  assert.equal(check({}).status, 0);
  for (const result of ['failure', 'cancelled', 'skipped', '']) {
    assert.equal(check({ MATRIX_RESULT: result }).status, 1);
  }
  for (const lane of [1, 2, 3, 4]) {
    const result = check({ [`LANE_${lane}`]: '' });
    assert.equal(result.status, 1);
    assert.match(result.stdout, new RegExp(`Lane ${lane}: incomplete`));
  }
});
