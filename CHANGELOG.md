# Changelog

## Unreleased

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

## 1.0.0 - 2026-05-24

- Added machine-readable policy/state contract.
- Added deterministic repo bootstrap for LICENSE, FUNDING, Dependabot, and README scaffold.
- Added Docker image gate with Docker Image Doctor integration and static fallback.
- Added PR snapshot and CI diagnosis scripts for `babysit-pr`.
- Added CommonJS-compatible scripts with no `type=module` requirement.
- Added v1 smoke tests and release readiness checks.
