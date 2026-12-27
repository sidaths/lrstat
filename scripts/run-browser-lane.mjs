import { globSync } from 'node:fs';
import { relative } from 'node:path';
import { run } from 'node:test';
import { tap } from 'node:test/reporters';

// Put the longer suites first so both workers stay busy as shorter suites start.
export const lanes = [
  [
    'test-catalog.mjs',
    'test-map-viewport.mjs',
    'test-dashboard-views.mjs',
  ],
  [
    'test-app-navigation-filters.mjs',
    'test-dashboard-cards.mjs',
    'test-dashboard-manager.mjs',
    'test-location-develop-filters.mjs',
    'test-explorer-point-filters.mjs',
  ],
  [
    'test-app-navigation.mjs',
    'test-app-navigation-links.mjs',
    'test-drive.mjs',
    'test-dashboard-refresh.mjs',
  ],
  [
    'test-catalog-cleanup.mjs',
    'test-offline.mjs',
    'test-dates.mjs',
    'test-catalog-visuals.mjs',
    'test-ingestion.mjs',
    'test-selection-comparison.mjs',
    'test-storage.mjs',
  ],
];

export function validateLanes(assignments, discovered) {
  if (assignments.length !== 4) throw new Error('Expected four Chrome lanes.');
  const assigned = new Set();
  for (const [index, files] of assignments.entries()) {
    if (!files.length) throw new Error(`Chrome lane ${index + 1} has no test files.`);
    for (const file of files) {
      if (assigned.has(file)) throw new Error(`Duplicate Chrome lane assignment: ${file}`);
      assigned.add(file);
    }
  }

  const unassigned = discovered.filter(file => !assigned.has(file)).sort();
  const missing = [...assigned].filter(file => !discovered.includes(file)).sort();
  const errors = [];
  if (unassigned.length) errors.push(`Unassigned Chrome test files: ${unassigned.join(', ')}`);
  if (missing.length) errors.push(`Chrome lane files not found: ${missing.join(', ')}`);
  if (errors.length) throw new Error(errors.join('\n'));
}

if (import.meta.main) {
  try {
    const [lane, ...extra] = process.argv.slice(2);
    if (extra.length || !['--check', '1', '2', '3', '4'].includes(lane)) {
      throw new Error('Usage: node scripts/run-browser-lane.mjs {--check|1|2|3|4}');
    }

    const discovered = globSync('test-*.mjs', { cwd: 'scripts' });
    validateLanes(lanes, discovered);
    if (lane === '--check') {
      console.log(`Four Chrome lanes cover ${discovered.length} test files exactly once.`);
    } else {
      const files = lanes[Number(lane) - 1].map(file => `scripts/${file}`);
      console.log(`Chrome lane ${lane}: ${files.join(', ')}`);
      process.exitCode = 1;
      const tests = run({ files, concurrency: 2 });
      // TAP reports in file order. Log failures immediately even if an earlier file is still running.
      tests.on('test:complete', ({ details, file, line, name, todo }) => {
        if (details?.passed === false && !todo) {
          const location = file ? `${relative('.', file)}:${line}` : 'unknown file';
          console.error(`Chrome test failed (${location}): ${name}`, details.error?.cause ?? details.error ?? '');
        }
      });
      tests.on('test:summary', ({ counts, file, success }) => {
        if (!file && success && counts.tests > 0) process.exitCode = 0;
      });
      tests.compose(tap).pipe(process.stdout);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
