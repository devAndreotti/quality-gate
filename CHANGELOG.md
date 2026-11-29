# Changelog

## Unreleased

- `qg init` becomes an interactive wizard when run in a terminal (stdin and stdout TTY) with no choice flags and without `--yes`/`--json`/`--dry-run`: it shows what it detected (stack, package manager, branch, remote), asks for mode, branches, AI agents, dependabot, SonarCloud and branch protection (personal only) and experimental scripts, each with a one-line explanation and the default preselected, then shows the `--dry-run` plan and asks `Confirmar? [s/N]`. Outside a terminal, with any choice flag or with `--yes`, nothing changes. No new dependency (`readline` and `lib/console-ui.cjs`).
- Added `qg init --agents claude,codex,copilot|none` (saved in `policy.install.agents`; default personal `claude,codex`, company `none`): claude gets the babysit-pr skill in `.claude/skills/babysit-pr/`, codex in `.codex/skills/babysit-pr/`, and copilot a gate block between `<!-- quality-gate:start -->` and `<!-- quality-gate:end -->` in `.github/copilot-instructions.md` (idempotent, the rest of the file and its line endings are kept). The raw `copilot-instructions.md` is no longer copied without copilot. An agent removed from the list is kept, not updated, with a warning. `--skip-codex` still works as a deprecated shortcut that removes codex. `doctor` only requires the files of the chosen agents.
- Added `qg init --dependabot` / `--no-dependabot` (saved in `policy.install.dependabot`; default on in personal, off in company): creates a `.github/dependabot.yml` generated for the project by `bootstrap-repo` (`npm` for npm/yarn/pnpm, `uv` for python-uv, `github-actions`), only when missing, instead of copying the gate's own file. `bootstrap.dependabot` follows the option, so `setup.js` does not create one either.

- `qg init` (company and personal) generates `.github/workflows/quality-extras.yml` for Node projects from the template: lint and duplication on new code (PR only, `ci.newCodeFindings`), new lockfile dependencies (advisory, `package-lock.json` only) and incremental mutation when the project has a Stryker config (otherwise a green job with one summary line). It uses the project's package manager, branches, runner and Node version, and has no Pages job. Personal mode no longer copies the gate's own `quality-extras.yml`.
- `qg init` never creates `.github/FUNDING.yml` in any mode: the gate's own file is not copied and `bootstrap.funding` is disabled in both modes, so `setup.js`/`bootstrap-repo` do not create it either. `doctor` no longer requires it.
- `qg` without arguments opens an interactive menu (arrows or hotkeys). The help is grouped and colored (honors `NO_COLOR` and `FORCE_COLOR`).
- Added `qg html` (HTML dashboard in `.quality-gate/reports/`, opened in the browser) and `qg snapshot` (PR state of the current branch, read by the dashboard).
- The terminal dashboard and the HTML page were redesigned. Both use the project's base branch (first of `policy.install.branches`) instead of always `main`, and the dashboard shows the remote as `owner/repo` only.
- `qg diff` defaults to the same base branch; an explicit `--base` wins.
- Terminal output follows one visual language (menu, help, dashboard, doctor, fleet): width follows the terminal, one color per group, bars for coverage, a hotkey footer. `QG_WIDTH`, `NO_COLOR` and `QG_NERD=1` (Nerd Font icons) adjust it.
- `qg doctor` audits the current project (`--root` = working directory) instead of the gate checkout it runs from.
- `qg fleet` prints a table (problems first, coverage bars, failing workflows) and writes and opens `fleet.html` in the user data dir, next to the history, so it never lands in a repo. It accepts `owner/name` repos without a top-level owner, and falls back to `~/.config/quality-gate/fleet-github.json`. The project and fleet pages share one stylesheet.
- Run from a gate checkout inside a project that has the gate installed, `qg` hands off to the project's copy (the one CI runs) and warns when its commit differs from the checkout's; `QG_USE_CHECKOUT=1` forces the checkout. In a project without the gate, project commands stop with exit 2 and say how to install.
- `qg help <command>` explains what a command reads and writes, with examples; a mistyped command suggests the closest one. Exit codes are documented: 0 ok, 1 gate failed, 2 usage error or gate missing.
- `qg fleet open` reopens the last fleet page without querying GitHub.
- HTML pages are never written to a tracked path: `dashboard-publish` defaults to `.quality-gate/reports/dashboard.html` and, like `qg fleet`, refuses a path inside a git repo that is not ignored. The `quality-extras` workflow builds the Pages artifact in `$RUNNER_TEMP`.
- `qg init` adds a `qg` script to the project's `package.json` (`yarn qg`, `npm run qg`) when missing, keeping key order, indentation and line endings.
- Added `qg init` (Node, `scripts/init.cjs`): company-mode install and update without PowerShell. It installs only scripts, policy and the gate workflow, keeps a manifest, and refuses to overwrite project files it did not install.
- The Node workflow detects the package manager from the lockfile (npm, pnpm, Yarn 1, Yarn 2+ via corepack) and reads `.nvmrc`. It also gains runner labels, push branches, a fork guard on self-hosted runners and an optional secret scan.
- The Node workflow pins actions by SHA, including the SonarCloud quality gate action that was on `@master`. The default Node version is now 24 (it was 20, which is EOL).
- Fixed: `qg-init` on a repo without `.quality-gate/policy.json` failed with ENOENT in `configure-project`.
- Fixed: `qg-init` overwrote the project's `CHANGELOG.md`.
- `doctor` in company mode no longer requires FUNDING, Sonar, `.codex` or a root `VERSION`.
- Windows: the whole test suite passes on Windows. `new-code-findings` runs the project's ESLint through Node instead of `npx` (which failed with ENOENT on Windows), and `QG_GH` points `qg fleet` and `qg status` to a `gh` binary (a `.js/.cjs/.mjs` path runs with the current Node).
- `git-hooks.cjs` installs into the directory git really reads (`git rev-parse --git-path hooks`): honors `core.hooksPath` and, in a linked worktree, the shared hooks. With a husky `core.hooksPath` it writes nothing and prints what to add to `.husky/<hook>` (exit 1).
- `qg doctor` has a "Gerenciador de pacotes" check: yarn/pnpm that does not run (e.g. Node 25+ without corepack) is a warning with the fix (`corepack yarn`, `npm i -g corepack` or the shim). Also in `--json`.
- `local-validate --staged` (`qg pr --staged`) checks only the staged files (secret-scan, Prettier, ESLint) with the steps in parallel; nothing staged exits 0.
- Dev: `npm test` runs the suite with coverage (what the pre-push `quality-gate-check` needs); `@types/node` is a devDependency and `npm run typecheck` passes with 0 errors.
- Secret scan: accepted findings live in `.quality-gate/secrets-baseline.json` (one fingerprint per finding: rule + file + hash of the normalized line, never the secret). `--all --update-baseline` (or `qg secrets --update-baseline`) writes it; the scan then fails only on new findings, reports "N accepted by the baseline" and flags stale entries. Moving a line keeps it accepted. A corrupt baseline exits 2.
- Secret scan: a `qg:allow [reason]` comment at the end of a line (`//`, `#`, `/*`, `<!--`) ignores that line in `--all`, `--diff` and `--history`.
- SARIF 2.1.0 output: `secret-scan.cjs --sarif <file>` (`qg-secrets`, masked values, `partialFingerprints` equal to the baseline fingerprint) and `quality-gate.js check --sarif <file>` (`qg-ratchet`, one result per regressed metric). The gate workflows and the installed workflow template upload them with `github/codeql-action/upload-sarif` pinned by SHA, with `continue-on-error` so repos without code scanning are not broken.
- Secret scan: high-entropy values assigned to suspicious names (`secret`, `token`, `key`, `password`, `senha`…) and known tokens encoded in base64 are reported as advisory warnings (`passed-with-warnings`, exit 0). UUIDs, hex hashes, `sha*-` integrity values, lockfiles and lines over 1000 characters are skipped. `policy.secretScan.entropy: false` turns both off.
- `policy.ci.newCodeFindings` (`advisory` by default, or `block`) decides whether lint findings on lines added by the PR fail the job. `--strict` still forces blocking.
- Added `scripts/new-code-duplication.cjs` (`qg newdup`): jscpd clones that touch added lines, same advisory/block mode; skips with a warning when jscpd is not installed. `qg newcode` runs `new-code-findings.cjs`; both default to `--base origin/<base branch>`.
- The Stryker pilot runs incrementally, with its state cached in CI, and only on the pilot files a PR changes (advisory job `Mutação incremental`).
- Added `qg babysit [PR]`: one PR diagnosis cycle (`babysit-loop.cjs --pr N --once`); the default PR is the current branch's, and without a PR it exits 2. Menu item `[b]`. `babysit-loop.cjs` accepts a bare number (`babysit-loop.cjs 7`) and its human output is in pt-BR.
- Fleet, dashboard and project HTML flag a run `queued` for more than `QG_QUEUE_ALERT_MIN` minutes (default 60): `parado` (⏸) in the fleet, "na fila há 3 h — runner offline?" and, for `self-hosted` jobs, the repo runners (or the command to check them). `queued` field in the JSON and the history.
- The fleet shows the OpenSSF Scorecard score ("scorecard" column, ≥7 green, ≥4 yellow, <4 red, `—` without a score) and, in the HTML, the checks below 5. 3 s timeout, in parallel; `QG_SCORECARD=0` turns it off. `scorecard` field in the JSON and the history.
- Added `qg init --mode personal`: the old `QualityGate.ps1 -Init` in Node (Windows and Linux, no PowerShell), with `--sonar`, `--skip-github`, `--skip-codex` and `--repo`.
- Core vs experimental catalog (`scripts/lib/catalog.cjs`): init copies only the core and `--with-experimental` adds the rest.
- Added `qg fix` and `qg hook install|uninstall|status` (`scripts/hook.cjs`, honors `core.hooksPath`).
- `setup.js --skip-github`; without `GITHUB_TOKEN` setup does only the local part and does not fail.
- Changed: `QualityGate.ps1 -Init`, `-Fix` and `-Hook` delegate to `qg.cjs`; the interactive wizard is gone. `-SkipCommit` and `-Yes` are ignored (init does not commit).
- Changed: personal mode no longer copies `sonar-project.properties` without `--sonar` (and `doctor` does not require it when `policy.install.sonar` is false), does not overwrite the project's `VERSION`, `CHANGELOG.md`, `dependabot.yml`, `FUNDING.yml` and `copilot-instructions.md`, and does not bring the gate's `baseline.json`.
- Fixed: `QualityGate.ps1 help` (or any bare word) fell into `-Hook help` and installed the pre-push hook; it now shows the help (exit 2 for an unknown word).
- Policy schema: `ci.newCodeFindings`, `secretScan.entropy` and `install.mode: personal` (with `experimental`, `sonar`, `sonarOrg`).

## 1.0.0 - 2026-05-24

- Added machine-readable policy/state contract.
- Added deterministic repo bootstrap for LICENSE, FUNDING, Dependabot, and README scaffold.
- Added Docker image gate with Docker Image Doctor integration and static fallback.
- Added PR snapshot and CI diagnosis scripts for `babysit-pr`.
- Added CommonJS-compatible scripts with no `type=module` requirement.
- Added v1 smoke tests and release readiness checks.
