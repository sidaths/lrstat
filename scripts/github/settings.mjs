// Run manually with an administrator's gh login. Never put it in a PR workflow.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const repo = 'sidaths/lrstat';
const policy = 'LRStat main checks';
const main = 'refs/heads/main';
const baseChecks = ['Build and correctness', 'Privacy', 'Dependency review'];

function request(path, method = 'GET', body) {
  const args = ['api', '--hostname', 'github.com', '--method', method, `repos/${repo}${path}`];
  if (body) args.push('--input', '-');
  const pages = path.startsWith('/rulesets?');
  if (pages) args.push('--paginate', '--slurp');
  const { error, status, stdout, stderr } = spawnSync('gh', args, {
    input: JSON.stringify(body), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  });
  if (error) throw error;
  if (status !== 0) {
    // GitHub documents 404 for *disabled* only on these two admin checks.
    if (method === 'GET' && ['/vulnerability-alerts', '/automated-security-fixes'].includes(path)
      && stderr.includes('(HTTP 404)')) return { enabled: false };
    throw new Error(`${method} ${path} failed. ${stderr.trim()}`);
  }
  const result = stdout.trim() ? JSON.parse(stdout) : null;
  return pages ? result.flat() : result;
}

function securityPlan(api, log) {
  const actions = api('/actions/permissions');
  log(`Actions enabled = ${actions.enabled}, allowed actions = ${actions.allowed_actions}`);
  if (!actions.enabled || actions.allowed_actions === 'local_only') {
    throw new Error('Review the Actions policy first. This script will not broaden access.');
  }
  if (actions.allowed_actions === 'selected') {
    log('Restricted Actions policy. Verify that checkout, setup-node and dependency-review-action are allowed.');
  }
  const changes = [];
  const permissions = '/actions/permissions/workflow';
  const token = api(permissions);
  if (!['read', 'write'].includes(token.default_workflow_permissions)
    || typeof token.can_approve_pull_request_reviews !== 'boolean') {
    throw new Error('Could not verify default workflow permissions.');
  }
  if (token.default_workflow_permissions !== 'read' || token.can_approve_pull_request_reviews !== false) {
    changes.push([permissions, 'PUT', {
      default_workflow_permissions: 'read', can_approve_pull_request_reviews: false,
    }]);
  }
  // Enabling alerts also enables the dependency graph required by dependency review.
  const alerts = '/vulnerability-alerts';
  const fixes = '/automated-security-fixes';
  const alertsEnabled = api(alerts)?.enabled ?? true; // 204 when enabled
  if (!alertsEnabled) changes.push([alerts, 'PUT']);
  const updates = api(fixes);
  if (updates.paused) throw new Error('Dependabot is paused. Review the cause before applying settings.');
  if (typeof updates.enabled !== 'boolean') throw new Error('Could not verify Dependabot security updates.');
  if (updates.enabled === false) changes.push([fixes, 'PUT']);

  const setup = '/code-scanning/default-setup';
  const scan = api(setup);
  const pending = scan.state === 'configured' && scan.languages.length === 0;
  if (scan.state === 'not-configured') {
    // Let GitHub discover the languages and maintain its default schedule.
    changes.push([setup, 'PATCH', { state: 'configured' }]);
  } else if (pending) {
    log('CodeQL is configured but no languages are reported yet. Repeat the audit after setup finishes.');
  } else if (scan.state !== 'configured' || !scan.languages.includes('javascript-typescript')) {
    throw new Error('Review the existing CodeQL configuration. Expected JavaScript/TypeScript coverage.');
  }
  for (const [path, method] of changes) log(`Pending ${method} ${path}`);
  if (!changes.length && !pending) log('Actions token defaults, Dependabot and CodeQL are configured.');
  return { changes, pending };
}

function verifyMainScan(api) {
  const sha = api('/branches/main').commit.sha;
  const scans = api('/code-scanning/analyses?ref=main&tool_name=CodeQL&per_page=100');
  const latest = scans.find(scan => scan.ref === main && scan.commit_sha === sha
    && /javascript/.test(`${scan.category} ${scan.environment}`));
  if (!latest || latest.error) throw new Error('Wait for a successful CodeQL JavaScript analysis on the current main commit.');
}

function verifiedChecks(api, pr, names) {
  const pull = api(`/pulls/${pr}`);
  // GitHub omits pull_requests on check runs originating from forks.
  if (pull.base.ref !== 'main' || pull.head.repo?.full_name !== repo) {
    throw new Error('Select a verification PR from this repository targeting main.');
  }
  const { check_runs } = api(`/commits/${pull.head.sha}/check-runs?per_page=100`);
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  return names.map(context => {
    const matches = check_runs.filter(run => run.app?.slug === 'github-actions' && run.name === context
      && run.pull_requests.some(p => p.number === Number(pr)));
    if (matches.length !== 1 || matches[0].conclusion !== 'success' || !matches[0].app.id
      || !(Date.parse(matches[0].completed_at) >= cutoff)) {
      throw new Error(`Expected one successful GitHub Actions check named "${context}" on PR #${pr} in the past seven days.`);
    }
    return { context, integration_id: matches[0].app.id };
  });
}

function mainRuleset() {
  return {
    name: policy, target: 'branch', enforcement: 'active',
    conditions: { ref_name: { include: [main], exclude: [] } },
    rules: [
      { type: 'deletion' },
      { type: 'non_fast_forward' },
      { type: 'pull_request', parameters: {
        required_approving_review_count: 0, dismiss_stale_reviews_on_push: false,
        require_code_owner_review: false, require_last_push_approval: false,
        required_review_thread_resolution: false,
      } },
      { type: 'code_scanning', parameters: { code_scanning_tools: [
        { tool: 'CodeQL', alerts_threshold: 'none', security_alerts_threshold: 'high_or_higher' },
      ] } },
    ],
  };
}

function readPolicy(api) {
  const matches = api('/rulesets?includes_parents=false&per_page=100').filter(rule => rule.name === policy);
  if (!matches.length) return null;
  if (matches.length > 1) throw new Error(`Ambiguous ruleset name "${policy}".`);
  const current = api(`/rulesets/${matches[0].id}`);
  const ref = current.conditions?.ref_name;
  const rule = type => current.rules.find(rule => rule.type === type);
  const status = rule('required_status_checks')?.parameters;
  const code = rule('code_scanning')?.parameters.code_scanning_tools.find(t => t.tool === 'CodeQL');
  // Never replace a same-named policy with a fresh template. Preserve extra
  // checks and stricter review requirements, or stop for manual reconciliation.
  if (current.target !== 'branch' || current.enforcement !== 'active' || current.bypass_actors?.length
    || ref?.include.length !== 1 || ref.include[0] !== main || ref.exclude.length
    || !rule('deletion') || !rule('non_fast_forward') || !rule('pull_request')
    || (status && !status.strict_required_status_checks_policy)
    || !['high_or_higher', 'medium_or_higher', 'all'].includes(code?.security_alerts_threshold)) {
    throw new Error(`Existing "${policy}" has conflicting rules. Review it manually.`);
  }
  return { current, checks: status?.required_status_checks ?? [] };
}

function missingChecks(existing, desired) {
  return desired.filter(check => {
    const match = existing?.checks.find(c => c.context === check.context);
    if (match && (!match.integration_id || (check.integration_id && match.integration_id !== check.integration_id))) {
      throw new Error(`Review the integration for "${check.context}" in "${policy}".`);
    }
    return !match;
  });
}

export function run(args, api = request, log = console.log) {
  const { values } = parseArgs({ args, options: {
    apply: { type: 'boolean' }, 'protect-main': { type: 'boolean' },
    'checks-from': { type: 'string' }, 'require-chrome': { type: 'boolean' },
  } });
  const protect = values['protect-main'];
  const pr = values['checks-from'];
  const chrome = values['require-chrome'];
  if ((pr !== undefined && (!protect || !/^[1-9]\d*$/.test(pr))) || (chrome && !pr)) {
    throw new Error('Usage: node scripts/github/settings.mjs [--apply] [--protect-main [--checks-from PR_NUMBER [--require-chrome]]]');
  }
  const info = api('');
  if (info.full_name !== repo || !info.permissions?.admin || info.visibility !== 'public'
    || info.default_branch !== 'main') throw new Error(`Expected admin access to public ${repo} on main.`);
  log(`${values.apply ? 'Apply' : 'Read-only audit'} for ${repo}`);
  const { changes, pending } = securityPlan(api, log);
  const existing = readPolicy(api);
  if (protect && (changes.length || pending)) throw new Error('Apply security settings and wait for CodeQL before protecting main.');
  if (protect) verifyMainScan(api);
  const names = chrome ? [...baseChecks, 'Chrome'] : baseChecks;
  const desired = pr ? verifiedChecks(api, pr, names) : names.map(context => ({ context }));
  const missing = missingChecks(existing, desired);
  log(existing ? 'PR and CodeQL protection active on main.' : 'Pending PR and CodeQL protection on main.');
  if (existing?.checks.length) log(`${policy} requires ${existing.checks.map(check => check.context).join(', ')}`);
  if (missing.length) log(`Pending PR checks for ${missing.map(check => check.context).join(', ')}`);
  if (!values.apply) return;

  if (!protect) {
    for (const change of changes) api(...change);
    if (changes.length && securityPlan(api, log).changes.length) {
      throw new Error('Some settings are still pending. Allow GitHub to finish setup and rerun the audit.');
    }
  } else if (!existing || (pr && missing.length)) {
    const next = existing?.current ?? mainRuleset();
    // Require named jobs only once we've seen them succeed. Preserve any
    // stricter review settings and checks added since the initial setup.
    if (pr && missing.length) {
      if (existing?.checks.length) existing.checks.push(...missing);
      else next.rules.push({ type: 'required_status_checks', parameters: {
        strict_required_status_checks_policy: true, required_status_checks: missing,
      } });
    }
    if (existing) api(`/rulesets/${next.id}`, 'PUT', { rules: next.rules });
    else api('/rulesets', 'POST', next);
    const saved = readPolicy(api);
    if (!saved || (pr && missingChecks(saved, desired).length)) throw new Error('Could not verify main protection.');
    log('Verified main protection.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
