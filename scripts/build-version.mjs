import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function readBuildVersion(root = process.cwd()) {
  const fallback = { version: 'dev', commit: null };
  // An unpacked source archive may sit inside an unrelated Git checkout.
  if (!existsSync(join(root, '.git'))) return fallback;

  const git = (...args) => execFileSync('git', args, {
    cwd: root, encoding: 'utf8', stdio: 'pipe',
  }).trim();
  try {
    const commit = git('rev-parse', '--verify', 'HEAD');
    // Follow the release branch through merges. Ignore prerelease and topic tags.
    const description = git('describe', '--tags', '--first-parent', '--long', '--always',
      '--match', 'v[0-9]*.[0-9]*', '--exclude', '*[!0-9.v]*', commit);
    const release = /^(v\d+\.\d+(?:\.\d+)?)-(\d+)-g[0-9a-f]+$/.exec(description);
    if (!release) return { version: 'dev', commit };

    const [, tag, distance] = release;
    const dirty = git('status', '--porcelain', '--untracked-files=normal');
    const version = tag + (distance === '0' ? '' : '+' + distance) + (dirty ? '-dev' : '');
    return { version, commit };
  } catch {
    // Git is optional for a static build.
    return fallback;
  }
}
