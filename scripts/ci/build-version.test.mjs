import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readBuildVersion } from '../build-version.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'lrstat-version-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  const commit = () => git('commit', '-q', '--allow-empty', '-m', 'test');
  return { root, git, commit };
}

test('the release label counts first-parent commits and links to the full build revision', t => {
  const { root, git, commit } = fixture(t);
  commit();
  git('tag', '-a', 'v0.11', '-m', 'Release');
  assert.deepEqual(readBuildVersion(root), { version: 'v0.11', commit: git('rev-parse', 'HEAD') });
  git('checkout', '-qb', 'topic');
  commit();
  git('tag', 'v0.99');
  git('checkout', '-q', 'main');
  git('merge', '--no-ff', '-q', '-m', 'Merge topic', 'topic');
  commit();
  commit();
  git('tag', 'v0.12-rc1');
  assert.deepEqual(readBuildVersion(root), { version: 'v0.11+3', commit: git('rev-parse', 'HEAD') });
  git('tag', 'v0.12.1');
  assert.equal(readBuildVersion(root).version, 'v0.12.1');
});

test('untracked, staged and modified files distinguish local builds from releases', t => {
  const { root, git, commit } = fixture(t);
  commit();
  git('tag', 'v0.11');
  const file = join(root, 'source');
  writeFileSync(file, 'first');
  assert.equal(readBuildVersion(root).version, 'v0.11-dev');
  git('add', 'source');
  assert.equal(readBuildVersion(root).version, 'v0.11-dev');
  commit();
  assert.equal(readBuildVersion(root).version, 'v0.11+1');
  writeFileSync(file, 'second');
  assert.equal(readBuildVersion(root).version, 'v0.11+1-dev');
});

test('untagged and unpacked builds show dev without borrowing a parent repository', t => {
  const { root, git, commit } = fixture(t);
  const fallback = { version: 'dev', commit: null };
  assert.deepEqual(readBuildVersion(root), fallback);
  commit();
  assert.deepEqual(readBuildVersion(root), { version: 'dev', commit: git('rev-parse', 'HEAD') });
  git('tag', 'v0.11');
  const archive = join(root, 'archive');
  mkdirSync(archive);
  assert.deepEqual(readBuildVersion(archive), fallback);
});
