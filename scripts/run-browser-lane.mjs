import { globSync } from 'node:fs';
import { relative } from 'node:path';
import { run } from 'node:test';
import { countBrowserTests } from './browser/count-tests.mjs';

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
    'test-chart-toolbar.mjs',
    'test-welcome-examples.mjs',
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

const cancelled = new Set(['cancelledByParent', 'testAborted', 'testTimeoutFailure']);
const statusLabels = { passed: 'OK', failed: 'FAIL', cancelled: 'CANCELLED', skipped: 'SKIP', todo: 'TODO' };

function testStatus({ details, skip, todo }) {
  if (skip !== undefined) return 'skipped';
  if (todo !== undefined) return 'todo';
  if (details.passed) return 'passed';
  if (cancelled.has(details.error?.failureType)) return 'cancelled';
  return 'failed';
}

function reportFailure({ details, file, line, name }) {
  const location = file ? `${relative('.', file)}:${line}` : 'unknown file';
  console.error(`Chrome test failed (${location}): ${name}`, details.error?.cause ?? details.error);
}

async function runLane(lane, files) {
  console.log(`Chrome lane ${lane}: ${files.join(', ')}`);
  let total;
  try {
    total = await countBrowserTests(files);
  } catch (error) {
    console.error(error);
    console.log(`# Chrome lane ${lane}: test discovery failed`);
    return;
  }

  let completed = 0;
  let fileFailures = 0;
  const counts = { passed: 0, failed: 0, cancelled: 0, skipped: 0, todo: 0 };
  for await (const { type, data } of run({ files, concurrency: 2 })) {
    if (type === 'test:complete') {
      const { details, entryFile, name, skip, todo } = data;
      if (!entryFile) {
        // The worker's file-level result can repeat individual test failures.
        if (!details.passed && details.error?.failureType !== 'subtestsFailed') {
          fileFailures++;
          reportFailure(data);
        }
        continue;
      }

      const status = testStatus(data);
      counts[status]++;
      const reason = status === 'skipped' ? skip : todo;
      const annotation = typeof reason === 'string' && reason ? `: ${reason}` : '';
      // Completion events reach us as tests finish across both workers. Keep each pair together.
      process.stdout.write(`# Subtest (${++completed}/${total}): ${name}\n  ﹂${statusLabels[status]} (${details.duration_ms}ms)${annotation}\n`);
      if (status === 'failed' || status === 'cancelled') reportFailure(data);
    } else if (type === 'test:fail' && data.entryFile && data.testId === undefined) {
      // A file's after hook can fail without a case completion event.
      fileFailures++;
      reportFailure(data);
    } else if (type === 'test:stderr') {
      process.stderr.write(data.message);
    } else if (type === 'test:stdout') {
      process.stdout.write(data.message);
    } else if (type === 'test:diagnostic' && data.entryFile) {
      console.error(data.message);
    } else if (type === 'test:summary' && !data.file) {
      const statuses = Object.entries(counts).map(([status, count]) => `${count} ${status}`);
      if (fileFailures) statuses.push(`${fileFailures} file failures`);
      console.log(`# Chrome lane ${lane}: ${completed} tests, ${statuses.join(', ')} (${data.duration_ms}ms)`);
      if (completed !== total) console.error(`Chrome lane ${lane} registered ${total} tests and reported ${completed} completions.`);
      if (data.success && !fileFailures && completed > 0 && completed === total) process.exitCode = 0;
    }
  }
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
      process.exitCode = 1;
      await runLane(lane, files);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
