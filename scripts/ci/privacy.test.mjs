import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const script = resolve('scripts/check-privacy.mjs');
const fakeToken = 'ghp_' + 'x'.repeat(36);

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'lrstat-privacy-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // Do not inherit an outer hook's index or a developer's custom hooks.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  const options = { cwd, env, encoding: 'utf8' };
  const git = (...args) => execFileSync('git', args, options);
  git('init', '-q');
  return {
    cwd,
    git,
    write(path, text = 'dummy') {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), text);
    },
    check(status, ...args) {
      const result = spawnSync(process.execPath, [script, ...args], options);
      const output = result.stdout + result.stderr;
      assert.equal(result.status, status, output);
      return output;
    },
  };
}

test('allows the bundled sample and synthetic SQL, even with private files outside the index', t => {
  const { cwd, git, write, check } = fixture(t);
  copyFileSync('.gitignore', join(cwd, '.gitignore'));
  write('public/sample.lrstat');
  write('scripts/fixtures/ingestion.sql');
  write('data/lrstat-workspace.json', fakeToken);
  write('data/lrstat-original-workspace (1).json');
  write('data/Studio.lrstat-workspace');
  symlinkSync('data/lrstat-workspace.json', join(cwd, 'link'));
  git('add', '.');
  assert.match(git('ls-files'), /public\/sample\.lrstat/);
  assert.doesNotMatch(git('ls-files'), /workspace/);
  check(0);
  check(0, '--staged');
});

test('rejects forced private files and escapes unusual filenames in the report', t => {
  const { git, write, check } = fixture(t);
  const paths = [
    'nested/sample.lrstat', 'data.PARQUET', 'catalog.lrcat', 'catalog.lrcat-wal',
    'catalog.lrcat.lock', 'catalog.lrcat-data/index', 'notes\n::warning::file.lrstat',
    'lrstat-workspace (2).json', 'backup/lrstat-original-workspace.json', 'Travel.lrstat-workspace', '.env.local',
    'secret.key', 'service-account.json', 'private/.npmrc',
  ];
  for (const path of paths) write(path);
  git('add', '-f', '.');
  const output = check(1, '--staged');
  for (const path of paths) assert.ok(output.includes(JSON.stringify(path)), path);
  assert.doesNotMatch(output, /\n::warning::/);
});

test('checks indexed content only and never echoes personal paths or credentials', t => {
  const { git, write, check } = fixture(t);
  const values = [
    ['mac', ['', 'Users', 'test-account', 'Pictures'].join('/')],
    ['linux', ['', 'home', 'test-account', 'Pictures'].join('/')],
    ['windows', ['C:', 'Users', 'test-account', 'Pictures'].join('\\')],
    ['token', fakeToken],
    ['key', ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')],
  ];
  for (const [path, value] of values) write(path, value);
  write('clean');
  git('add', '.');
  for (const [path] of values) write(path, 'redacted');
  write('clean', fakeToken);
  const output = check(1, '--staged');
  for (const [path, value] of values) {
    assert.ok(output.includes(JSON.stringify(path)), path);
    assert.ok(!output.includes(value), path);
  }
  assert.doesNotMatch(output, /clean|test-account/);
});

test('staged mode skips unchanged files and accepts deletions of previously tracked data', t => {
  const { git, write, check } = fixture(t);
  write('leak.txt', fakeToken);
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  write('safe.txt');
  git('add', '.');
  check(0, '--staged');
  check(1);
  git('rm', '--cached', 'leak.txt');
  check(0, '--staged');
  check(0);
});
