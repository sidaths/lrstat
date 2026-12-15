import assert from 'node:assert/strict';
import test from 'node:test';
import { run } from '../github/settings.mjs';

const protect = ['--apply', '--protect-main', '--checks-from', '19'];
const chrome = [...protect, '--require-chrome'];
const statusRule = policy => policy.rules.find(rule => rule.type === 'required_status_checks').parameters;

// Exercise both passes against a mock admin API. Return copies so an in-memory
// change cannot appear to have reached GitHub without a corresponding write.
function fixture() {
  const state = {
    '': { full_name: 'sidaths/lrstat', default_branch: 'main', visibility: 'public', permissions: { admin: true } },
    '/actions/permissions': { enabled: true, allowed_actions: 'all' },
    '/actions/permissions/workflow': { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false },
    '/vulnerability-alerts': null, // 204 No Content when enabled
    '/automated-security-fixes': { enabled: true, paused: false },
    '/code-scanning/default-setup': { state: 'configured', languages: ['javascript-typescript'] },
    '/rulesets': [{ id: 2, name: 'Unrelated policy' }],
    '/branches/main': { commit: { sha: 'main-tip' } },
    '/pulls/19': { base: { ref: 'main' }, head: { sha: 'abc', repo: { full_name: 'sidaths/lrstat' } } },
    '/commits/abc/check-runs': {
      check_runs: ['Build and correctness', 'Privacy', 'Dependency review', 'Chrome'].map(name => ({
        app: { slug: 'github-actions', id: 123 }, name, conclusion: 'success', pull_requests: [{ number: 19 }],
        completed_at: new Date().toISOString(),
      })),
    },
    '/code-scanning/analyses': [{ ref: 'refs/heads/main', commit_sha: 'main-tip', category: '/language:javascript-typescript', error: '' }],
  };
  const writes = [];
  function api(url, method = 'GET', data) {
    const path = url.split('?')[0];
    assert.ok(path in state, `Unexpected API call to ${path}`);
    if (method === 'GET') return structuredClone(state[path]);
    writes.push(`${method} ${path}`);
    if (path === '/rulesets') {
      state[path].push({ id: 7, name: data.name });
      state['/rulesets/7'] = { id: 7, ...data };
    } else if (path === '/vulnerability-alerts') state[path] = null;
    else if (path === '/automated-security-fixes') state[path].enabled = true;
    else Object.assign(state[path], data);
  }
  const output = [];
  return { state, writes, output, cli: args => run(args, api, line => output.push(line)) };
}

test('audit is read-only and setup enables alerts before updates, without requiring checks', () => {
  const { state, writes, cli, output } = fixture();
  state['/actions/permissions/workflow'] = { default_workflow_permissions: 'write', can_approve_pull_request_reviews: true };
  state['/vulnerability-alerts'] = { enabled: false };
  state['/automated-security-fixes'].enabled = false;
  state['/code-scanning/default-setup'].state = 'not-configured';
  cli([]);
  assert.ok(output.includes('Pending PUT /vulnerability-alerts'));
  assert.throws(() => cli(protect), /security settings/);
  assert.deepEqual(writes, []);
  cli(['--apply']);
  cli(['--apply']);
  assert.deepEqual(writes, [
    'PUT /actions/permissions/workflow', 'PUT /vulnerability-alerts',
    'PUT /automated-security-fixes', 'PATCH /code-scanning/default-setup',
  ]);
  assert.deepEqual(state['/actions/permissions/workflow'],
    { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false });
});

test('invalid flags, insufficient access and incompatible settings fail before any writes', () => {
  const { cli, writes, state } = fixture();
  assert.throws(() => cli(['--apply', '--require-chrome']), /Usage/);
  assert.throws(() => cli(['--apply', '--protect-main', '--checks-from', '0']), /Usage/);
  assert.throws(() => cli(['--apply', '--checks-from', '19']), /Usage/);
  state['/vulnerability-alerts'] = { enabled: false };
  state['/code-scanning/default-setup'].languages = ['python'];
  assert.throws(() => cli(['--apply']), /CodeQL/);
  state['/actions/permissions'].enabled = false;
  assert.throws(() => cli(['--apply']), /Actions policy/);
  state[''].permissions.admin = false;
  assert.throws(() => cli(['--apply']), /admin access/);
  assert.deepEqual(writes, []);
});

test('pending CodeQL language detection is visible without triggering a second setup', () => {
  const { state, writes, output, cli } = fixture();
  state['/code-scanning/default-setup'].languages = [];
  cli(['--apply']);
  assert.match(output.join('\n'), /no languages/);
  assert.throws(() => cli(protect), /wait for CodeQL/);
  assert.deepEqual(writes, []);
});

test('protect main before workflow publication, then add observed jobs without duplicating rules', () => {
  const { state, writes, cli } = fixture();
  const setup = ['--apply', '--protect-main'];
  state['/branches/main'].commit.sha = 'unscanned';
  assert.throws(() => cli(setup), /CodeQL/);
  assert.deepEqual(writes, []);
  state['/branches/main'].commit.sha = 'main-tip';
  cli(setup);
  cli(setup);
  const policy = state['/rulesets/7'];
  assert.equal(policy.rules.some(r => r.type === 'required_status_checks'), false);
  cli(protect);
  cli(setup);
  assert.equal(statusRule(policy).required_status_checks.length, 3);
  assert.deepEqual(writes, ['POST /rulesets', 'PUT /rulesets/7']);
  statusRule(policy).strict_required_status_checks_policy = false;
  assert.throws(() => cli(protect), /conflicting/);
});

test('do not require stale checks or checks on a fork', () => {
  const { state, writes, cli } = fixture();
  state['/commits/abc/check-runs'].check_runs[0].completed_at = '2020-01-01T00:00:00Z';
  assert.throws(() => cli(protect), /seven days/);
  state['/pulls/19'].head.repo = null;
  assert.throws(() => cli(protect), /this repository/);
  assert.deepEqual(writes, []);
});

test('protect only after successful Actions checks on the selected PR and a clean CodeQL analysis', () => {
  const { state, writes, cli } = fixture();
  const [failure, foreign, otherPR, browser] = state['/commits/abc/check-runs'].check_runs;
  browser.conclusion = 'cancelled';
  assert.throws(() => cli(chrome), /Chrome/);
  otherPR.pull_requests = [{ number: 20 }];
  assert.throws(() => cli(protect), /Dependency review/);
  foreign.app.slug = 'other-app';
  assert.throws(() => cli(protect), /Privacy/);
  failure.conclusion = 'failure';
  assert.throws(() => cli(protect), /Build and correctness/);
  assert.deepEqual(writes, []);
  const noScan = fixture();
  noScan.state['/code-scanning/analyses'][0].error = 'Failed';
  assert.throws(() => noScan.cli(protect), /CodeQL/);
  assert.deepEqual(noScan.writes, []);
});

test('protect only main, bind the observed app ID, then add Chrome without relaxing existing policy', () => {
  const { state, writes, cli } = fixture();
  cli(['--protect-main', '--checks-from', '19']);
  assert.deepEqual(writes, []);
  cli(protect);
  cli(protect);
  const policy = state['/rulesets/7'];
  assert.deepEqual(policy.conditions.ref_name, { include: ['refs/heads/main'], exclude: [] });
  const review = policy.rules.find(rule => rule.type === 'pull_request');
  assert.equal(review.parameters.required_approving_review_count, 0);
  const scanning = policy.rules.find(rule => rule.type === 'code_scanning');
  assert.equal(scanning.parameters.code_scanning_tools[0].security_alerts_threshold, 'high_or_higher');
  assert.deepEqual(statusRule(policy).required_status_checks.map(check => check.context),
    ['Build and correctness', 'Privacy', 'Dependency review']);
  review.parameters.required_approving_review_count = 2;
  cli(chrome);
  cli(protect);
  assert.deepEqual(writes, ['POST /rulesets', 'PUT /rulesets/7']);
  assert.deepEqual(statusRule(policy).required_status_checks.at(-1), { context: 'Chrome', integration_id: 123 });
  assert.equal(policy.rules.find(rule => rule.type === 'pull_request').parameters.required_approving_review_count, 2);
  policy.conditions.ref_name.include = ['~ALL'];
  assert.throws(() => cli(chrome), /conflicting/);
  assert.equal(writes.length, 2);
});
