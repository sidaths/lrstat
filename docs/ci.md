# Continuous integration

[CI](../.github/workflows/ci.yml) checks every pull request and every push
to `main`. [Dependency review](../.github/workflows/dependency-review.yml)
and the [performance comparison](../.github/workflows/performance.yml)
use the PR base. All three workflows have read-only repository access,
discard checkout credentials and cancel superseded PR runs. None deploys
the site. Keep job names stable once they become required checks.

## Reproduce a run

Use the [CI Node version](../.node-version), npm and installed Google Chrome.
Run from the repository root. CI uses standard Ubuntu runners and caches npm
downloads. Each job that needs dependencies installs its own locked tree.

```sh
npm ci
npm run check:privacy
npm run check:exports
npm run check:assets
npm run test:ci
npm test
npm run build
npm run test:browser
```

- **Build and correctness** checks exports, [both Parquet digests](offline-parquet.md#pinned-files),
  welcome data, CI tooling and application tests. The build runs the type
  checker and Vite. If a welcome query changed intentionally, review the
  result of `npm run generate:sample -- --showcase-only` and its captions.
- **Chrome** runs four independent lanes with a 20-minute limit and two test files at a time per runner. Each lane reports cases as they finish, with their position in the lane and their duration in milliseconds. Failures include the test location and error. The `Chrome` summary runs after all lanes and passes only when all four report success. The suites use the bundled sample, synthetic catalogs and simulated Drive requests. The offline suite builds its own preview.
- **Privacy** works without installing dependencies. Run
  `npm run check:privacy -- --staged` before committing. Both modes read
  the Git index, so an unstaged edit cannot hide a staged secret. Only
  `public/sample.lrstat` is an allowed snapshot. The check flags catalog
  files, exports, common credential files and recognisable secrets and
  machine paths in text. It reports file names and reasons. It cannot
  inspect history, identify every secret or undo a public disclosure.
- **Dependency review** flags high or critical vulnerabilities introduced
  by the PR. Dependabot alerts cover existing dependencies. The
  [weekly schedule](../.github/dependabot.yml) groups routine npm and
  Actions changes separately. Review major updates to Vite, its React
  plugin and `vite-node` together when they land in the same weekly run.
  Other majors and sensitive data, map and chart packages get individual
  reviews. Security fixes can arrive sooner. Keep DuckDB and its bundled
  extensions in sync.

### Repeat one Chrome lane

After `npm ci`, use the lane number from the failed job. Use `npm run test:browser` for the full local suite or the [individual commands](../README.md#development-scripts) to narrow a failure further.

```sh
node scripts/run-browser-lane.mjs 1
```

When adding or moving a `scripts/test-*.mjs` file, assign it to one lane in the [runner](../scripts/run-browser-lane.mjs). Each lane validates the entire assignment before starting Chrome. Run `node scripts/run-browser-lane.mjs --check` to check the assignment without launching tests. Use recent run timings to balance the lanes, with longer files first so the two workers stay busy as shorter files start.

The runner counts the lane's top-level `test()` declarations before running them. Register generated cases at module scope and keep browser and server setup in test bodies or hooks so counting the cases only evaluates their declarations.

## Vite upgrades

Check `npm ls vite @vitejs/plugin-react vite-node vitest` after a clean
install. The dev server, build, tests and data generators should resolve
the same Vite version. Exercise the scripts as well as the browser tests.

The [Rolldown groups](../vite.config.ts) keep large libraries cacheable
when only the footer version changes. The initial chart and icon groups
cover the welcome screen. Calendar support loads with its card. Compare
both a fresh visit and a second visit across builds before changing these
groups. Check the [database loading path](offline-parquet.md#first-database-use)
with `npm run test:offline`, including failed downloads and retries.

## Chart visual checks

Run `npm run test:visual` with installed Chrome. These checks also run
inside `test:catalog` and the Chrome job. They use the bundled sample at
390 px in dark mode and 1320 px in light mode. The tests measure painted
labels and scales after animation, exercise legend paging and keyboard
inspection, and decode real screenshots and downloaded PNGs.

The ECharts 6 upgrade moved a gradient up by 10 px while the input options
stayed unchanged. That is why the [tests](../scripts/chart-visual-cases.mjs)
compare rendered bounds. The heatmap colour references come from the
centres of four cells rendered by ECharts 5.6. The export check locates
the median stroke independently using the sample clock time and axis ticks.
Both avoid full-image comparisons of platform-specific font rendering.

The navigation case makes the renderer clock advance past its 15 ms
paint budget while redrawing the Overview heatmap. Switching to Cleanup
before the next frame reproduces the ZRender 6.1 disposal race even on
a fast machine. Keep the page error check active through teardown.
When upgrading the renderer, retry this case without the empty refresh
in `EChartCard` to see whether the workaround is still needed.

If an intentional palette, sample or layout change breaks a check, inspect
the affected charts at both widths before updating the references. Preserve
the space between the labels and scale, the contrast between cells, and the
alignment of the median with the underlying data.

## Compare performance

The PR job builds the base and proposed merge separately, then uses the
same copy of the harness on one runner. A manual run compares two builds
of the selected revision to estimate normal variation. Read the job
summary for raw and gzipped initial JavaScript bytes, browser timings,
query timings and changes in sample counts.

The advisory job compares the tracked sample bytes, benchmark command and analytics driver before installing dependencies or building. It reports a skip when these inputs differ, including any change to the benchmark entry point, even a change to an optional scenario. Changes to the queried implementation and Node adapter can still be measured. For matching revisions the job bundles each checkout with its locked Vite. Build and correctness still runs the type checker and Vite.

To repeat locally, set `BASE_DIR` to the other checkout and run from the candidate checkout. Start with the preflight and continue if it prints no skip reason.

```sh
node scripts/report-performance.mjs preflight "${BASE_DIR:?set BASE_DIR}" .
```

Install each checkout with `npm ci` and bundle it with `./node_modules/.bin/vite build`.

```sh
results=$(mktemp -d)
node scripts/report-performance.mjs measure --root "${BASE_DIR:?set BASE_DIR}" > "$results/base.json"
node scripts/report-performance.mjs measure > "$results/candidate.json"
node scripts/report-performance.mjs compare "$results/base.json" "$results/candidate.json"
```

The browser counts scripts loaded by the welcome view before opening the
sample. Gzip sizes are calculated locally. Timings cover navigation to the
welcome controls and the sample click to the expected Overview count.
Each observation starts in a fresh browser context. The
[analytics benchmark](../src/benchmarks/analytics.ts) runs independently.
Both report five measurements after a warm-up. Measurement verifies the bundled sample matches the source. Comparison checks the measured sample, analytics workload and runtime versions again. Check population changes before interpreting timings. This job remains advisory because runner load and sub-millisecond queries can produce large percentage swings.

## Configure GitHub

Use the [settings tool](../scripts/github/settings.mjs) from a trusted
checkout with a repository administrator's `gh` session. It targets
`sidaths/lrstat` on GitHub.com. Never give an administrator token to
a PR workflow. The CI tests use a simulated API.

1. **Audit first.** `npm run github:settings` reports pending settings
   without making changes. If needed, `npm run github:settings -- --apply`
   sets read-only token defaults, disables workflow approval of PRs,
   enables dependency alerts and security updates, and requests CodeQL
   default setup. Check the Actions allowlist separately if restricted.
   GitHub manages the scan schedule. Wait for JavaScript/TypeScript
   analysis of the current `main` commit before continuing.
2. **Protect the branch.** Run `npm run github:settings -- --protect-main`
   to check readiness. Append `--apply` to create `LRStat main checks`.
   This requires a PR with zero mandatory approving reviews for solo
   maintenance, blocks deletion and force pushes, and blocks new high or
   critical CodeQL security findings. It leaves unrelated rulesets and
   branch cleanup settings alone.
3. **Require verified jobs.** Use a same-repository PR targeting `main`
   after publishing the workflows. Confirm a known failure goes red
   and a clean run passes. Substitute its number for `PR_NUMBER` below.
   The tool checks the PR head, job names, GitHub Actions app IDs and
   [seven-day eligibility](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks).

   ```sh
   npm run github:settings -- --protect-main --checks-from "${PR_NUMBER:?set PR_NUMBER}"
   npm run github:settings -- --protect-main --checks-from "$PR_NUMBER" --apply
   ```

   This requires **Build and correctness**, **Privacy** and **Dependency
   review**, and requires the branch to be up to date. Append
   `--require-chrome` to both commands once repeated Linux runs are
   reliable. Running without this flag preserves an existing Chrome
   requirement. Keep required jobs on documentation-only PRs too.

CodeQL [merge protection has exceptions](https://docs.github.com/en/code-security/concepts/code-scanning/merge-protection#exceptions-and-limitations),
including Dependabot PRs analysed by default setup. Keep CI and dependency
review enabled for them. Review any reported policy conflict in GitHub
before making changes to an existing ruleset.
