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
const duration = String.raw`\d+(?:\.\d+)?ms`;
const fixtureName = file => `fixture for ${file}`;

function createLaneFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'lrstat-browser-lanes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  const write = (file, source) => writeFileSync(join(root, 'scripts', file), source);
  for (const file of lanes.flat()) {
    write(file, `import test from 'node:test'; test(${JSON.stringify(fixtureName(file))}, () => {});`);
  }
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return { root, write, options: { cwd: root, env, timeout: 10000 } };
}

function assertLaneSummary(line, total, passed, failed, { skipped = 0, todo = 0, fileFailures = 0 } = {}) {
  const fileFailureCount = fileFailures ? `, ${fileFailures} file failures?` : '';
  assert.match(line, new RegExp(
    `^# Chrome lane 1: ${total} tests, ${passed} passed, ${failed} failed, 0 cancelled, ${skipped} skipped, ${todo} todo${fileFailureCount} \\(${duration}\\)$`,
  ));
}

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

test('the Chrome runner reports compact results and assertion details as cases finish', async t => {
  const { root, write, options } = createLaneFixture(t);
  const [first, second, ...remaining] = lanes[0];
  const generated = ['phone', 'desktop'];
  const blockedCase = 'first worker finishes after the second reports';
  const assertionCase = 'second worker assertion';
  const total = lanes[0].length + generated.length;
  const headline = (position, name = '') => `# Subtest (${position}/${total}): ${name}`;
  write(first, `
    import test from 'node:test';
    import { existsSync } from 'node:fs';
    import { setTimeout } from 'node:timers/promises';
    test(${JSON.stringify(blockedCase)}, { timeout: 5000 }, async ({ signal }) => {
      while (!existsSync('release-first')) await setTimeout(20, undefined, { signal });
    });
  `);
  write(second, `
    import assert from 'node:assert/strict';
    import { appendFileSync, existsSync } from 'node:fs';
    import test, { after, before } from 'node:test';
    import { setTimeout } from 'node:timers/promises';
    const record = event => appendFileSync('execution-log', event + '\\n');
    before(() => record('before'));
    after(() => record('after'));
    for (const mode of ${JSON.stringify(generated)}) {
      test('generated ' + mode, () => record(mode));
    }
    test(${JSON.stringify(assertionCase)}, { timeout: 5000 }, async ({ signal }) => {
      while (!existsSync('release-second')) await setTimeout(20, undefined, { signal });
      record('assertion');
      assert.fail('fixture assertion');
    });
  `);
  const child = spawn(process.execPath, [runner, '1'], options);
  let stdout = '';
  let stderr = '';
  const releaseFirst = () => {
    if (stdout.includes(`${headline(3, assertionCase)}\n  ﹂FAIL (`) && /AssertionError.*fixture assertion/.test(stderr)) {
      writeFileSync(join(root, 'release-first'), '');
    }
  };
  child.stdout.setEncoding('utf8').on('data', text => {
    stdout += text;
    if (stdout.includes(`${headline(2, 'generated desktop')}\n  ﹂OK (`)) {
      writeFileSync(join(root, 'release-second'), '');
    }
    releaseFirst();
  });
  child.stderr.setEncoding('utf8').on('data', text => {
    stderr += text;
    releaseFirst();
  });
  const [status] = await once(child, 'close');
  assert.equal(status, 1, stdout + stderr);
  assert.ok(stderr.includes(`Chrome test failed (scripts/${second}:`), stderr);
  assert.match(stderr, /\): second worker assertion\s+AssertionError.*fixture assertion/);
  assert.equal(stderr.match(/fixture assertion/g).length, 1, stderr);
  assert.equal(readFileSync(join(root, 'execution-log'), 'utf8'), 'before\nphone\ndesktop\nassertion\nafter\n');

  const [banner, ...lines] = stdout.trimEnd().split('\n');
  assert.match(banner, /^Chrome lane 1: /);
  assertLaneSummary(lines.pop(), total, total - 1, 1);
  assert.equal(lines.length, total * 2, stdout);
  const completed = [];
  for (let index = 0; index < total; index++) {
    const title = lines[index * 2];
    const prefix = headline(index + 1);
    assert.ok(title.startsWith(prefix), title);
    const name = title.slice(prefix.length);
    const outcome = name === assertionCase ? 'FAIL' : 'OK';
    assert.match(lines[index * 2 + 1], new RegExp(`^  ﹂${outcome} \\(${duration}\\)$`));
    completed.push(name);
  }
  assert.deepEqual(completed.slice(0, 3), ['generated phone', 'generated desktop', assertionCase]);
  assert.deepEqual(completed.slice(3).sort(), [blockedCase, ...remaining.map(fixtureName)].sort());
});

test('the Chrome runner summarizes skipped and todo cases and preserves import and hook failures', t => {
  const { write, options } = createLaneFixture(t);
  const check = () => spawnSync(process.execPath, [runner, '1'], { ...options, encoding: 'utf8' });
  const [first, second] = lanes[0];
  write(second, `
    import test from 'node:test';
    test.skip('skipped case', () => {});
    test.todo('todo case', () => { throw new Error('expected todo failure'); });
  `);
  const passing = check();
  assert.equal(passing.status, 0, passing.stdout + passing.stderr);
  assert.equal(passing.stderr, '');
  const total = lanes[0].length + 1;
  const pending = { skipped: 1, todo: 1 };
  const [banner, ...lines] = passing.stdout.trimEnd().split('\n');
  assert.match(banner, /^Chrome lane 1: /);
  assertLaneSummary(lines.pop(), total, total - 2, 0, pending);
  assert.equal(lines.length, total * 2, passing.stdout);
  assert.match(passing.stdout, new RegExp(`^# Subtest \\(\\d+/${total}\\): skipped case\n  ﹂SKIP \\(${duration}\\)$`, 'm'));
  assert.match(passing.stdout, new RegExp(`^# Subtest \\(\\d+/${total}\\): todo case\n  ﹂TODO \\(${duration}\\)$`, 'm'));

  write(first, `
    import test, { after } from 'node:test';
    test('case passes before a failed hook', () => {});
    after(() => { throw new Error('fixture cleanup failed'); });
  `);
  const failedHook = check();
  assert.equal(failedHook.status, 1, failedHook.stdout + failedHook.stderr);
  assert.equal(failedHook.stderr.match(/Error: fixture cleanup failed/g)?.length, 1, failedHook.stderr);
  const hookLines = failedHook.stdout.trimEnd().split('\n');
  assertLaneSummary(hookLines.pop(), total, total - 2, 0, { ...pending, fileFailures: 1 });
  assert.equal(hookLines.length, 1 + total * 2, failedHook.stdout);

  write(second, `import './missing-module.mjs';`);
  const broken = check();
  assert.equal(broken.status, 1, broken.stdout + broken.stderr);
  assert.deepEqual(broken.stdout.trimEnd().split('\n'), [banner, '# Chrome lane 1: test discovery failed']);
  assert.match(broken.stderr, /ERR_MODULE_NOT_FOUND.*missing-module\.mjs/);
  assert.equal(broken.stderr.match(/\[ERR_MODULE_NOT_FOUND\]/g).length, 1, broken.stderr);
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
