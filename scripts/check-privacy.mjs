import { spawnSync } from 'node:child_process';

const [option, ...extra] = process.argv.slice(2);
if (extra.length || (option !== undefined && option !== '--staged')) {
  console.error('Usage: node scripts/check-privacy.mjs [--staged]');
  process.exit(2);
}

// Read the index in both modes. An unstaged edit must neither hide a staged
// secret nor cause a false alarm. NUL delimiters preserve tabs and newlines.
function gitPaths(...args) {
  const { status, stdout } = spawnSync('git', args, { encoding: 'utf8' });
  if (args[0] === 'grep' && status === 1) return [];
  if (status !== 0) {
    console.error('Cannot check the Git index. Run from the repository root.');
    process.exit(2);
  }
  return stdout.split('\0').filter(Boolean);
}

const files = new Set(option === '--staged'
  ? gitPaths('diff', '--cached', '--no-renames', '--name-only', '--diff-filter=ACMRT', '-z')
  : gitPaths('ls-files', '--cached', '-z'));

function reject(path, rule) {
  console.error(`${JSON.stringify(path)} — ${rule}`);
  process.exitCode = 1;
}

const credentialFiles = [
  /^(\.env(?:\..*)?|\.netrc|\.npmrc|id_rsa|id_ed25519)$/i,
  /^(?:credentials|client_secret.*|.*firebase-adminsdk.*|service[-_]?account.*)\.json$/i,
  /\.(?:key|p12|pfx|pem)$/i,
];

for (const path of files) {
  if (path === 'public/sample.lrstat') continue;
  const name = path.split('/').at(-1);
  if (/\.(?:lrstat|parquet|lrcat(?:-[^/]+|\.lock)?)(?:\/|$)/i.test(path)) {
    reject(path, 'private catalog, sidecar or snapshot');
  } else if (/\.lrstat-workspace$/i.test(name) || /^lrstat-(?:original-)?workspace.*\.json$/i.test(name)) {
    reject(path, 'workspace export');
  } else if (credentialFiles.some(pattern => pattern.test(name))) {
    reject(path, 'credential file');
  }
}

// Git scans indexed text without following symlinks or running textconv.
// Use POSIX extended expressions and request filenames only, never matches.
function rejectMatches(rule, ...patterns) {
  if (!files.size) return;
  const matches = gitPaths('grep', '--cached', '--no-color', '--no-textconv', '-I', '-l', '-z', '-E',
    ...patterns.flatMap(pattern => ['-e', pattern]));
  for (const path of matches) {
    if (files.has(path)) reject(path, rule);
  }
}

rejectMatches('personal machine path',
  '(^|[^[:alnum:]_.-])/(Users|home|Volumes|private/var/folders)/[^/[:space:]]+',
  '[[:alpha:]]:[\\\\/]+Users[\\\\/]+');
rejectMatches('possible embedded credential',
  '-----BEGIN ([[:upper:]0-9]+ )*PRIVATE KEY-----',
  '(gh[pousr]_|npm_)[[:alnum:]]{36,}|github_pat_[[:alnum:]_]{50,}',
  'AKIA[[:upper:]0-9]{16}|AIza[[:alnum:]_-]{35}');

console.log(`Checked ${files.size} ${option ? 'staged' : 'tracked'} paths.`);
