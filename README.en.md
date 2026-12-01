# 🛡️ Quality Gate

**English** · [Português](./README.md)

<p align="center">
  <img alt="GitHub top language" src="https://img.shields.io/github/languages/top/devAndreotti/quality-gate?style=flat-square&labelColor=111827&color=22c55e">
  <img alt="GitHub repo size" src="https://img.shields.io/github/repo-size/devAndreotti/quality-gate?style=flat-square&labelColor=111827&color=38bdf8">
  <img alt="GitHub stars" src="https://img.shields.io/github/stars/devAndreotti/quality-gate?style=flat-square&labelColor=111827&color=f59e0b">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-eab308?style=flat-square&labelColor=111827">
</p>

<p align="center">
  <img alt="JavaScript" src="https://img.shields.io/badge/JavaScript-f7df1e?style=flat-square&logo=javascript&logoColor=111827">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="GitHub Actions" src="https://img.shields.io/badge/GitHub%20Actions-2088ff?style=flat-square&logo=githubactions&logoColor=white">
  <img alt="Python (uv)" src="https://img.shields.io/badge/Python%20(uv)-3776ab?style=flat-square&logo=python&logoColor=white">
  <img alt="React (Ink)" src="https://img.shields.io/badge/React%20(Ink)-61dafb?style=flat-square&logo=react&logoColor=111827">
  <img alt="PowerShell" src="https://img.shields.io/badge/PowerShell-5391fe?style=flat-square&logo=powershell&logoColor=white">
  <img alt="SonarCloud (optional)" src="https://img.shields.io/badge/SonarCloud-optional-f3705a?style=flat-square&logo=sonarcloud&logoColor=white">
</p>

<p align="left">
  <strong>A deterministic quality gate with a single CLI: <code>qg</code>.</strong><br />
  A coverage ratchet that only moves up, diff coverage, secret scanning with a baseline, findings on new code only, a PR panel and a fleet view, all as Node scripts installed in the project itself.
</p>

![Quality Gate banner](./Banner.png)

<p align="center">
  <a href="https://devandreotti.github.io/quality-gate/guia.html"><b>📖 Full qg guide</b></a> (in Portuguese): what it is, install, company and personal modes, the 18 commands and how to use it with AI.
</p>

> "Real software needs mathematical guarantees at its base, not promises from LLMs. AI helps with the exceptions; plain CPU and determinism guard the gate." (Akita Way)

---

## Overview

**Quality Gate** is a set of Node scripts and GitHub Actions workflows that a project receives with `qg init`. Once installed, everything goes through one command, `qg`, which behaves the same in the terminal, in the git hook and in CI.

What it does:

1. **Checks before the push**: `qg pr` runs install, lint, tests, build, ratchet and secrets in one pass; `qg pr --staged` checks only what is staged.
2. **Keeps quality from dropping**: the ratchet (`qg coverage`) compares coverage and file size with `scripts/baseline.json`, and `qg diff` requires coverage on the lines the PR changed (JS/TS via `lcov.info`, and diff coverage in Python via coverage.xml).
3. **Looks only at what is new**: secrets fail only on a new leak (fingerprint baseline), and lint and duplication are enforced only on added lines (`qg newcode`, `qg newdup`).
4. **Follows the PR and the fleet**: `qg snapshot` and `qg babysit` tell whether the PR is ready and what to do next; `qg fleet` shows many repositories at once, with the OpenSSF Scorecard score.

No paid service: it runs on local CPU and on GitHub Actions. AI is optional and only produces advisory signals.

---

## Demo

The CLI in the terminal (real output, captured from this repository; the CLI text is in Portuguese):

<p align="center">
  <img src="./docs/images/qg-help.png" alt="qg help: commands grouped as Validate, Panels and Maintenance" width="80%" />
</p>

<p align="center">
  <img src="./docs/images/qg-coverage.png" alt="qg coverage and qg diff: coverage ratchet and diff coverage passing" width="49%" />
  <img src="./docs/images/qg-doctor.png" alt="qg doctor: 13 install checks ok" width="49%" />
</p>

<p align="center">
  <img src="./docs/images/qg-fleet.png" alt="qg fleet: state, coverage, scorecard and workflows of several repositories" width="80%" />
</p>

---

## Flow

```mermaid
flowchart LR
    A["qg init<br/>(install in the project)"] --> B["qg pr / hook<br/>(before the push)"]
    B --> C["GitHub Actions<br/>(quality-gate.yml)"]
    C --> D["PR comment<br/>(snapshot and SARIF)"]
    D --> E["qg babysit<br/>(next step)"]
    E -->|"fix and push"| B
    E --> F["Ready to merge<br/>(baseline moves up)"]

    style A fill:#450a0a,color:#fff,stroke:#7f1d1d
    style B fill:#7f1d1d,color:#fff,stroke:#b91c1c
    style C fill:#b91c1c,color:#fff,stroke:#dc2626
    style D fill:#dc2626,color:#fff,stroke:#ea580c
    style E fill:#f97316,color:#111827,stroke:#ea580c
    style F fill:#f59e0b,color:#111827,stroke:#d97706
    linkStyle default stroke:#7f1d1d,stroke-width:2px
```

---

## Who is it for

- Developers who want a fast, reproducible check in the terminal before opening a PR.
- Teams with Node and Python (uv) repositories who want the same CI policy everywhere.
- Maintainers who do not accept a PR that lowers existing coverage.
- People working with AI coding agents (Codex, Claude Code) who need an objective gate before merge.

---

## Stack

- **Node.js** for every gate script, with no runtime dependencies (standard library only).
- **GitHub Actions** for CI: `quality-gate.yml` (Security audit, Lint, Tests & ratchet, Docker image gate and the PR report; SonarCloud only with `--sonar`) and advisory workflows (`quality-extras.yml`, CodeQL, Semgrep, Scorecard, secret scan).
- **gh (GitHub CLI)** to read PRs, CI and the fleet.
- **React 19 + Ink** for the rich terminal menu and panel, bundled into single `.mjs` files with esbuild (the target project never needs `npm install`).
- **Python / uv** supported as a target stack (`pytest`, `pytest-cov`, `ruff`, `pip-audit`).
- **PowerShell** only in `scripts/QualityGate.ps1`, which forwards to the `qg` CLI.

---

## Prerequisites

*   [x] **Node.js 20+** - 22 LTS for the rich menu and panel (Ink); below that the CLI uses plain text
*   [x] **Git** - the target project must be the root of a git repository
*   [x] **GitHub CLI (`gh`), authenticated** - for `snapshot`, `babysit`, `status`, `dashboard` and `fleet`
*   [x] **A Node or Python/uv project** - `package.json` at the root, or `pyproject.toml` at the root or in `pipeline/`

---

## Configuration

### 1. Install in a project

Clone this repository once and run init **from inside the target project**, calling the checkout:

```bash
cd ~/projects/my-app
node ~/tooling/quality-gate/scripts/qg.cjs init   # in a terminal, opens the wizard
git status            # no mode commits: review and commit
npm run qg -- doctor  # or: yarn qg doctor / node scripts/qg.cjs doctor
```

| Mode | Command | What it installs |
|---|---|---|
| company (default) | `qg init` | `scripts/`, `.quality-gate/`, the gate workflow, `quality-extras.yml` (Node: lint and duplication on new code, new lockfile dependencies, incremental mutation when a Stryker config exists) and the `qg` script in `package.json`. No Sonar, no extra workflows, no agents or dependabot by default, no FUNDING, no GitHub calls |
| personal | `qg init --mode personal` | The same, plus `.github/` (CodeQL, Semgrep, Scorecard, secret scan, extras; no `FUNDING.yml`), the babysit-pr skills for Claude and Codex, `.github/dependabot.yml`, `VERSION` and `CHANGELOG.md` when missing, and `setup.js` (PR ruleset and branch protection) when a GitHub token is available |

`qg init` options (from [`scripts/init.cjs`](./scripts/init.cjs)):

| Option | Effect |
|---|---|
| `--mode company\|personal` | Install mode (default `company`) |
| `--branches dev,main` | Workflow branches; the first one is the PR base (used by `qg diff` and the panel) |
| `--runs-on self-hosted,label` | Runner of the generated workflow |
| `--secret-ignore .agents/` | Folders the secret scan ignores |
| `--agents claude,codex,copilot\|none` | AI agents (default: personal `claude,codex`; company `none`). claude and codex: babysit-pr skill in `.claude/skills/` and `.codex/skills/`; copilot: a gate block between `<!-- quality-gate:start -->` and `<!-- quality-gate:end -->` in `.github/copilot-instructions.md`, leaving the rest of the file alone. An agent removed from the list is not deleted: init stops updating it and warns |
| `--dependabot`, `--no-dependabot` | Creates a `.github/dependabot.yml` generated for the project (npm/yarn/pnpm, uv, GitHub Actions), only when missing (default: on in personal, off in company) |
| `--yes` | Skips the wizard: uses the saved policy and the defaults |
| `--with-experimental` | Includes the experimental scripts from the catalog |
| `--skip-baseline` | Does not capture the baseline (by default, without `scripts/baseline.json`, init tries to build it from `coverage/`) |
| `--force` | Overwrites a project file that has the same name as a gate file |
| `--dry-run`, `--json` | Show the plan only / JSON output |
| `--sonar`, `--sonar-org ORG` | Personal only: `sonar-project.properties` and the SonarCloud job |
| `--repo owner/repo`, `--skip-github` | Personal only: `setup.js` target, skip the remote step (ruleset and branch protection) |
| `--skip-codex` | Deprecated: removes codex from `--agents` and warns |

- In a terminal (stdin and stdout), with no choice flags (`--mode`, `--branches`, `--agents`, `--dependabot`, `--sonar`, `--skip-github`, `--with-experimental`) and without `--yes`/`--json`/`--dry-run`, init becomes a wizard: it shows what it detected (stack, package manager, branch, remote), asks for mode, branches, agents, dependabot, SonarCloud and branch protection (personal only) and experimental scripts, shows the plan and asks `Confirmar? [s/N]`. Outside a terminal (CI, agents) nothing changes.
- Running it again updates only the gate's files and reuses the options saved in `policy.install`.
- The package manager comes from the lockfile (npm, pnpm, Yarn 1 or Yarn 2+), and the Node version from `.nvmrc`.
- Without a GitHub token (`GITHUB_TOKEN`, `GH_TOKEN` or `gh auth token`), the remote step of personal mode is skipped with a warning.
- The old `qg-init` PowerShell flow is gone: `QualityGate.ps1 -Init` now calls `qg init --mode personal` (`-Company` → `--mode company`), and `-Fix` / `-Hook` call `qg fix` / `qg hook`.

### 2. Core and experimental

The catalog lives in [`scripts/lib/catalog.cjs`](./scripts/lib/catalog.cjs). init copies only the core; `--with-experimental` (or `policy.install.experimental: true`) adds the rest. An experimental script that is already installed is not deleted: init stops updating it and warns.

| Script | Kind | Purpose |
|---|---|---|
| `qg.cjs`, `init.cjs`, `doctor.cjs`, `configure-project.cjs`, `bootstrap-repo.cjs`, `setup.js` | core | CLI, install, diagnosis and GitHub |
| `quality-gate.js`, `diff-coverage-gate.cjs`, `test-coverage-ci.cjs`, `check-syntax.cjs` | core | Ratchet, diff coverage, syntax |
| `local-validate.cjs`, `secret-scan.cjs`, `commit-lint.cjs`, `git-hooks.cjs`, `hook.cjs` | core | Local validation, secrets, commits, hooks |
| `pr-comment.js`, `pr-rules.cjs`, `pr-size.cjs`, `pr-snapshot.cjs`, `babysit-loop.cjs`, `ci-diagnose.cjs` | core | PR and CI |
| `new-code-findings.cjs`, `new-code-duplication.cjs`, `lockfile-new-deps.cjs`, `flaky-detect.cjs`, `pr-ai-review.cjs`, `pr-inline-suggest.cjs` | core | Extra (advisory) workflows |
| `dashboard.cjs`, `dashboard-tui.mjs`, `dashboard-publish.cjs`, `menu-tui.mjs`, `build-tui.mjs`, `qg-status.cjs` | core | Panels |
| `fleet-github.cjs`, `fleet.cjs`, `dependabot-consolidate.cjs`, `docker-gate.cjs`, `metrics-snapshot.cjs`, `license-audit.cjs`, `install-scripts-audit.cjs` | core | Fleet, Docker, audits |
| `ai-evals-gate.cjs`, `eval-sample.cjs` | experimental | Prompt and skill gate with a dataset (`.quality-gate/evals/`) |
| `ast-graph.cjs`, `boundary-gate.cjs` | experimental | Import graph and boundary rules (`lib/ast-parser.cjs`, `lib/boundary-rules.cjs`) |

### 3. Environment variables

All optional.

| Variable | Description | Example |
|---|---|---|
| `GITHUB_TOKEN` / `GH_TOKEN` | Token for `setup.js` (personal mode) to configure the ruleset and branch protection | `ghp_...` |
| `QG_USE_CHECKOUT` | `1` forces the gate checkout instead of the project's copy | `1` |
| `QG_WIDTH` | Forces the frame width (default: follows the terminal) | `100` |
| `NO_COLOR` / `FORCE_COLOR` | Disable / force colors | `1` |
| `QG_NERD` | `1` turns on Nerd Font icons | `1` |
| `QG_SCORECARD` | `0` turns off the OpenSSF Scorecard lookup in the fleet | `0` |
| `QG_QUEUE_ALERT_MIN` | Minutes in the queue before a run is marked `parado` (stalled; default 60) | `30` |
| `QG_GH` | Another `gh` binary (`.js`/`.cjs`/`.mjs` runs with the current Node) | `/opt/gh/bin/gh` |
| `QG_OLLAMA_URL`, `QG_9ROUTER_URL`, `QG_AI_MODEL`, `QG_AI_API_KEY` | Local AI provider for the advisory AI scripts | `<your-url>` |

### 4. Test

```bash
npm run qg -- doctor   # checks that the install is complete
npm run qg -- help     # lists the commands
```

---

## Usage

### The `qg` CLI

`qg` with no arguments, in a terminal, opens an interactive menu (↑/↓ or the shortcut letter, `q` quits). With a command, it runs it directly and passes extra arguments along. `qg help <command>` shows what the command reads, what it writes, and examples.

| Group | Command | What it does |
|---|---|---|
| Validate | `qg pr [--staged]` | PR validation: install, lint, tests, build, ratchet and secrets. `--staged`: index only (secret-scan, prettier and eslint in parallel) |
| | `qg coverage [check\|report\|update]` | Ratchet: coverage and file size against `scripts/baseline.json`. `update` accepts the current numbers; `--sarif <file>` writes SARIF |
| | `qg diff [--base origin/main] [--coverage <file>]` | Coverage of changed lines only, against the base branch. Reads LCOV or Cobertura XML (diff coverage in Python via coverage.xml) |
| | `qg newcode [--sarif <file>]... [--strict] [--json]` | Findings (ESLint, ruff, SARIF) only on lines the PR added |
| | `qg newdup [--strict] [--report <json>]` | jscpd clones that touch added lines |
| | `qg secrets --all\|--diff\|--history` | Keys, tokens and passwords, with a baseline (see below) |
| | `qg commits` | Conventional Commits messages |
| | `qg rules` | Repo PR rules (`ci.prRules`): files, size, title, body and labels |
| | `qg testfirst [--base main] [--json]` | Did the test land before the code in the PR commits? Before, together, after or no test, per file (`ci.testFirst`) |
| | `qg red [--base main] [--json]` | Does the new test fail on the old code? A test that passes without the change does not verify it (`ci.redCheck`) |
| Panels | `qg dashboard` | Live terminal panel: ratchet, base-branch CI, PR and the latest `qg diff`, `newcode`, `secrets` and `rules` (`r` refreshes, `h` opens the HTML, `q` quits) |
| | `qg html` | Writes `.quality-gate/reports/dashboard.html` and opens it in the browser |
| | `qg snapshot [--pr N]` | Saves the branch's PR state to `.quality-gate/reports/pr-snapshot.json` |
| | `qg babysit [N] [--json]` | One PR diagnosis cycle: CI, reviews, blockers and the next step |
| | `qg status [--json]` | Coverage, code scanning and Dependabot of the repo on GitHub |
| Maintenance | `qg doctor [--json]` | Checks the gate install in the project |
| | `qg fleet [open]` | Repository fleet: terminal table and HTML page |
| | `qg fix` | Linters and formatters in fix mode (changes files) |
| | `qg hook install\|uninstall\|status [--hook pre-commit]` | pre-push and pre-commit git hooks |
| | `qg init` | Installs or updates the gate (run from the checkout) |
| | `qg e2e [--keep]` | End-to-end test without test doubles in a throwaway project (run from the checkout; same as `npm run test:e2e`) |

Exit codes: `0` ok, `1` the gate failed, `2` wrong usage or gate not installed.

**Which copy runs.** Inside a project with the gate installed, the checkout's `qg` forwards to the project's `scripts/qg.cjs` (the same version CI uses) and warns when the two come from different commits. `init`, `fleet` and `e2e` always run from the checkout. `QG_USE_CHECKOUT=1` forces the checkout, to try a gate version before installing it. In a project without the gate, commands that need it exit with `2` and suggest `qg init`.

### Daily flows

**Before the push**

```bash
npm run qg -- pr     # full check; report in .quality-gate/reports/local-validation.json
npm run qg -- diff   # coverage of the new lines against the base
npm run qg -- coverage update   # if coverage went up, raise the baseline and commit scripts/baseline.json
```

**Git hook**

```bash
npm run qg -- hook status                      # where git looks for hooks (honors core.hooksPath)
npm run qg -- hook install                     # pre-push: local-validate --profile=pr
npm run qg -- hook install --hook pre-commit   # pre-commit: secrets, prettier and eslint on staged files
```

The hook goes where git reads it (`git rev-parse --git-path hooks`), so `core.hooksPath` and worktrees work. On Windows, Git for Windows runs the hook with its own `sh`. If `core.hooksPath` points to husky (`.husky/_`), the installer writes nothing and prints the line to add to `.husky/pre-push`.

**Fix formatting**

```bash
npm run qg -- fix   # runs the project's linters and formatters in fix mode; review the diff afterwards
```

**A PR opened by an AI agent**

```bash
npm run qg -- snapshot --pr 42   # CI, reviews and blockers of the PR
npm run qg -- babysit 42         # one cycle: ready, or the next step
```

The continuous loop (read the failure, fix, push, wait for CI again) belongs to the agent: ask an agent that has the **babysit-pr** skill to "babysit PR #42". init installs the skill in `.claude/skills/babysit-pr/` and `.codex/skills/babysit-pr/` according to `--agents` (personal default: both); it calls `babysit-loop.cjs --once --json` on each turn and only declares the PR ready when `snapshot.merge.ready` is `true`.

**Install in a new project**

```bash
cd ~/projects/new-app
node ~/tooling/quality-gate/scripts/qg.cjs init --dry-run    # see the plan
node ~/tooling/quality-gate/scripts/qg.cjs init --branches main
# run the tests with coverage (your project's command) and capture the real baseline:
npm run qg -- coverage update
npm run qg -- doctor
git add -A && git commit -m "chore: install the quality gate"
```

**Look at the fleet**

```bash
qg fleet        # queries GitHub, prints the table and writes the HTML page
qg fleet open   # reopens the HTML without querying GitHub
```

### Secrets: baseline, `qg:allow` and SARIF

- `qg secrets --update-baseline` accepts the current findings (old fixtures) in `.quality-gate/secrets-baseline.json`. Commit the file: it stores fingerprints only, never the secret. From then on the scan fails only on a new leak; entries that disappeared show up as stale (run `--update-baseline` again to clean them).
- One-off false positive: a comment at the end of the line, `const k = "..." // qg:allow test fixture`.
- `--sarif <file>` (in `qg secrets` and in `qg coverage check`) writes SARIF 2.1.0. In CI the file is uploaded to GitHub code scanning; without code scanning enabled the step fails silently (`continue-on-error`).
- High entropy and base64 tokens are warnings and never fail. To turn them off: `"secretScan": { "entropy": false }` in the policy.

<p align="center">
  <img src="./docs/images/qg-help-secrets.png" alt="qg help secrets: baseline, qg:allow and SARIF" width="80%" />
</p>

### Secrets: rules and live verification

- The scan ships 73 rules for the most common providers (GitHub, GitLab, AWS, GCP, Azure, Slack, Stripe, OpenAI, Anthropic, Hugging Face, npm, PyPI, Docker Hub, private keys and more). Rule patterns are inspired by [gitleaks](https://github.com/gitleaks/gitleaks) (MIT, Zachary Rice).
- `qg secrets --verify` asks the provider whether each credential found is still live (GitHub, Slack, Stripe, OpenAI and npm) and marks the finding `ativo` (live), `inativo` (revoked) or `não verificado` (unverified). A live one becomes critical: revoke it now. **Warning:** `--verify` sends the credential to its own provider, and nowhere else. It is opt-in, never runs in the generated CI, makes one request per distinct secret (5 s timeout, no retry, at most `--verify-limit`, default 20) and never prints or stores the value.

### New code

`qg newcode` lists only findings on lines the PR added, with the tool name on each one; old findings are counted, not listed.

- **ESLint**: changed `.js`, `.cjs`, `.mjs`, `.jsx`, `.ts`, `.tsx` files. The project's config decides what is linted; a file outside it shows up as "Não analisado".
- **Ruff**: changed `.py` files, with `ruff check --output-format json`. Uses the ruff in the project's `.venv/` or `venv/` (including the one `uv sync` creates) and, when `pyproject.toml` mentions `ruff` or there is a `ruff.toml`, the `ruff` on PATH. Without ruff, it skips with a warning and does not fail.
- **SARIF**: `--sarif <file>` (repeatable) filters the results of any tool (Semgrep, CodeQL, golangci-lint...). The file is relative to the repo root; each result `uri` may be relative, `file:///` or use Windows `\`.

`qg newdup` does the same with jscpd clones (report in `.quality-gate/reports/jscpd/`); without jscpd in the project it skips with a warning. The mode comes from the policy:

```json
{ "ci": { "newCodeFindings": "advisory" } }
```

`advisory` (default) lists and exits `0`; `block` exits `1` when there is a new finding. `--strict` forces `block` for one run. In CI, the "Achados no código novo (lint e duplicação)" job in `quality-extras.yml` publishes both results in the PR summary.

### Independent verification

When the same author writes the code and the test, the test mirrors the code: the gate passed with 949 tests and 97% diff coverage, and one real run found 6 bugs (`npx` ENOENT on Windows hidden by a fake `spawn`, `qg rules` requiring `origin/main` with no remote, the ratchet not reading `lcov.info`). Three checks do not depend on who wrote the code (spec 012):

- **End to end, no test doubles** (`npm run test:e2e`, `qg e2e`): creates a project in `os.tmpdir()` (`git init -b main`, `node --test` with LCOV coverage, a `.py` file), runs `qg init --yes` from this checkout and, on a branch with untested JS, a `.ts` file, a fake token generated at runtime and `ci.prRules`, the real commands: `doctor`, `coverage update`, `diff`, `newcode` (without ESLint it skips and exits 0), `secrets` (exits 1, relative path), `rules` (finds `main` on its own), `testfirst`, the HTML and the panel with `QG_TUI_ONCE=1`. Env without `GIT_*`, OK/FAIL checklist, exit 1 if any step fails, `--keep` keeps the folder. In CI, `e2e.yml` runs on Ubuntu and Windows with Node 22 and 26 (not a required check yet).
- **Mutation on new code** (`ci.mutation`): the generated Quality Extras mutation job runs Stryker with a JSON report and `mutation-gate.cjs`, which counts only mutants on added lines. `advisory` (default) never fails; `block` fails below `minScore`. Changed the key? Run `qg init` again to regenerate the workflow.
- **Test before code** (`ci.testFirst`, `qg testfirst`): for each production file in the PR, looks for the same-name test in the commits and says whether it landed before, together with, after the code or not at all. Only "after" is a violation. `off` (default) stays out of `qg pr`; `advisory` warns; `block` exits `1`. The panel gets a "Teste antes" card.
- **Red check** (`ci.redCheck`, `qg red`): coverage says a line ran, not that the test checks the result. Every changed file that is not a test goes back to the base in a temporary worktree and the changed tests run in their PR version: every new test must fail. A new test that is green on the old code does not verify the change. The commit type does not matter (`chore:` does not turn the gate off); a test that only guards existing behavior carries `[regressão]` in its name. `off` (default) does not run in CI; `advisory` warns; `block` exits `1`. Custom runner (jest, vitest) via `ci.redCheck.command` with `{file}` and `{junit}`.

Rule for agents (in `AGENTS.md`, the `babysit-pr` skill and the spec template): whoever writes the tests gets only the spec and the **acceptance scenarios** (Given/When/Then approved by a human), never the implementation; tests go in a commit before the code; whoever implements does not edit `*.test.*`.

```json
{ "ci": { "mutation": { "mode": "advisory", "minScore": 60 }, "testFirst": "off" } }
```

### Fleet

`qg fleet` shows the state of many GitHub repositories. Data comes from GitHub through `gh`, never from local folders.

- **Catalog:** `.quality-gate/fleet-github.json` in the project or, when missing, `~/.config/quality-gate/fleet-github.json`. Template in [`scripts/fleet-github.example.json`](./scripts/fleet-github.example.json); repos can be `owner/name`. `--catalog <file>` uses another one.
- **State:** `ok`, `falha` (failing), `erro` (error), `sem runs` (no runs) or `parado` (⏸, stalled) when a run has been queued for more than `QG_QUEUE_ALERT_MIN` minutes (60 by default): almost always an offline runner. The panel (`qg dashboard`) and the project HTML (`qg html`) show the same warning.
- **Scorecard:** public [OpenSSF Scorecard](https://scorecard.dev) score; private repos show `—`. `QG_SCORECARD=0` turns the lookup off.
- **HTML:** `~/.local/share/quality-gate/fleet.html`, with the history in `fleet-history.jsonl` next to it. It lives outside any repository and never ends up in a commit.
- `--json` prints the report as JSON; `--strict` exits `1` when any repo is failing.

### Policy

[`.quality-gate/policy.json`](./.quality-gate/policy.json) is the contract between the repository and the gate, validated by [`policy.schema.json`](./.quality-gate/policy.schema.json). Every key is optional.

| Key | What it controls |
|---|---|
| `project.surfaces` | Repository stacks (`node` or `python-uv`), root folder and whether each one is required |
| `ci.requiredChecks` / `ci.advisoryChecks` | Jobs that must be green / that only report |
| `ci.coverageRatchet`, `ci.maxFileLines` | Turns the ratchet on; maximum lines per file |
| `ci.diffCoverage` | `enabled`, `minPercentage`, `blockOnFailure` for diff coverage. Reports read: `coverage/lcov.info`, `coverage.xml`, `coverage/coverage.xml` and `coverage/cobertura-coverage.xml` (all that exist), or `--coverage <file>`. Python tests (`test_*.py`, `*_test.py`, `tests/`, `conftest.py`) and `.venv/`, `venv/`, `__pycache__/` are excluded |
| `ci.newCodeFindings` | `advisory` or `block` for `qg newcode` and `qg newdup` |
| `ci.prSize` | Limit on changed lines in a PR |
| `ci.prRules` | Declarative PR rules (`qg rules`): changed X without Y, forbidden paths, size, title, body and labels |
| `ci.architectureBoundary`, `ci.aiEvals` | Experimental gates (boundaries and AI evals) |
| `secretScan.entropy` | High-entropy warnings in the secret scan |
| `install` | Options of the last `qg init` (`mode`, `branches`, `runsOn`, `experimental`, `secretScanIgnore`, `sonar`) |
| `github`, `bootstrap`, `dockerImageDoctor`, `localValidation` | Branch protection, bootstrap files, Docker gate and local validation |

#### PR rules (`ci.prRules`)

Repo-specific rules in the spirit of danger-js, but declarative: the gate never runs project code. Each rule has an `id`, a `level` (`warn` only warns, `fail` exits 1), a `message` and one or more conditions. A rule fires when **all** of its conditions hold.

| Condition | Fires when |
|---|---|
| `changed: [globs]` | a changed file matches |
| `notChanged: [globs]` | no changed file matches |
| `whenChanged` + `requireChanged` | something in `whenChanged` changed and nothing in `requireChanged` did |
| `forbidChanged: [globs]` | a changed file matches (the report lists which) |
| `maxFiles: n` | more than `n` files changed |
| `maxLines: n` | more than `n` changed lines (lockfiles, `dist/`, `build/` and `coverage/` don't count) |
| `titlePattern: "regex"` | the PR title does not match |
| `bodyRequired: true` | the PR body is empty |
| `labelsRequired: [labels]` | a label is missing |

Globs: `**` crosses folders, `*` does not, and the pattern matches the whole path from the repo root (`CHANGELOG.md` only at the root; `**/package.json` anywhere).

```json
{
  "ci": {
    "prRules": [
      {
        "id": "src-sem-teste",
        "level": "warn",
        "message": "Changed src/ without touching a test",
        "whenChanged": ["src/**"],
        "requireChanged": ["**/*.test.*"]
      },
      {
        "id": "lockfile",
        "level": "fail",
        "message": "package.json changed and the lockfile did not",
        "whenChanged": ["package.json"],
        "requireChanged": ["package-lock.json"]
      },
      {
        "id": "migracao-changelog",
        "level": "fail",
        "message": "A new migration needs a CHANGELOG entry",
        "whenChanged": ["migrations/**"],
        "requireChanged": ["CHANGELOG.md"]
      },
      { "id": "dist", "level": "fail", "message": "dist/ is generated by the build", "forbidChanged": ["dist/**"] },
      { "id": "pr-grande", "level": "warn", "message": "Big PR: split it if you can", "maxLines": 600 },
      {
        "id": "src-grande",
        "level": "fail",
        "message": "More than 20 src/ files in one PR",
        "changed": ["src/**"],
        "maxFiles": 20
      },
      {
        "id": "titulo",
        "level": "fail",
        "message": "Title must follow Conventional Commits",
        "titlePattern": "^(feat|fix|docs|chore|refactor|test|ci|perf|build)(\\(.+\\))?!?: .+"
      },
      { "id": "descricao", "level": "warn", "message": "Describe the PR", "bodyRequired": true },
      { "id": "area", "level": "warn", "message": "Label the PR area", "labelsRequired": ["area"] }
    ]
  }
}
```

- `qg rules` runs against `origin/<base branch>`; `--base <ref>` changes the base, `--json` prints the result and `--sarif <file>` writes SARIF (`qg-pr-rules`).
- Title, body and labels come from `gh pr view`. Without `gh` or without a PR, rules using `titlePattern`, `bodyRequired` or `labelsRequired` are skipped with a warning; the rest still run.
- In CI, the "Regras de PR" step runs on pull requests only and reads the PR data from the event. Without `ci.prRules` it prints `SKIPPED`.
- An invalid rule (unknown key, no condition, a regex that does not compile, `whenChanged` without `requireChanged`) exits 2 and names the rule and field.
- Changing labels or editing the title does not rerun the workflow; the next push re-evaluates.

### Advisory extras

None of these blocks a merge; all of them can also be run by hand.

| Script / workflow | What it does |
|---|---|
| `lockfile-new-deps.cjs --base origin/main --check-age` | New packages in the lockfile and the age of the published version (`--strict` fails on a version newer than `--max-age-days`) |
| `flaky-detect.cjs --runs 3` | Runs the suite N times and separates flaky tests from real failures; time-boxed quarantine in `.quality-gate/flaky-quarantine.json` |
| `pr-ai-review.cjs --base origin/main` | Review with a **local** model (Ollama or your own gateway), on added lines only; dry run by default, `--post --pr N` publishes |
| `dependabot-consolidate.cjs --repo owner/repo --dry-run` | Plan to merge Dependabot PRs together |
| `npm run mutation:pilot` | Incremental mutation testing (Stryker) on this repo's pilot |
| `semgrep.yml` | Custom rules in [`.semgrep/quality-gate.yml`](./.semgrep/quality-gate.yml), results in code scanning |

### PR states

`pr-snapshot.cjs` separates required checks, advisory checks, merge state and review threads; `babysit-loop.cjs` only returns `ready` when `snapshot.merge.ready === true`. If the GitHub API fails, the sticky PR comment stays conservative and asks for manual verification.

| State | Meaning |
|---|---|
| `ready` | Required checks green, merge allowed, threads resolved |
| `ready_with_advisory` | Ready, but an advisory check failed |
| `wait_ci` | Required check pending or missing |
| `fix_required_check` | Required check failed |
| `resolve_review_threads` / `verify_review_threads_manual` | Open review thread / could not be confirmed |
| `blocked_by_policy` | Branch policy blocks the merge |

---

## Project structure

```text
quality-gate/
├── .github/workflows/        # quality-gate.yml (required) and advisory workflows
├── .quality-gate/            # policy.json, policy.schema.json, evals and flaky quarantine
├── .codex/skills/babysit-pr/ # agent skill that follows PRs
├── .semgrep/                 # custom Semgrep rules and test cases
├── scripts/
│   ├── qg.cjs                # the CLI: menu, help and command dispatch
│   ├── init.cjs              # qg init (company and personal)
│   ├── lib/                  # catalog, policy, SARIF, console, GitHub, HTML themes
│   ├── *.cjs / *.js          # one script per gate (ratchet, diff, secrets, fleet...)
│   ├── *-tui.mjs             # rich menu and panel (bundles of dashboard-src/)
│   ├── *.test.cjs            # tests with node --test
│   └── QualityGate.ps1       # PowerShell wrapper that forwards to qg
├── dashboard-src/            # React/Ink sources of the bundles
├── docs/                     # overview, architecture, evaluations and screenshots (docs/images)
├── specs/                    # specs 001 to 005 (spec-kit)
├── Banner.png
├── CHANGELOG.md
├── LICENSE
└── README.md
```

The gate is tested end to end on real PRs in the [quality-gate-lab](https://github.com/devAndreotti/quality-gate-lab) repository. This repo's tests run with `npm test` (Node 20+).

---

## Contributing

Contributions are welcome.

1. Fork the repository
2. Create a branch: `git checkout -b feature/your-feature`
3. Commit your changes: `git commit -m "feat: your change"`
4. Push the branch: `git push origin feature/your-feature`
5. Open a pull request describing the change

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `chore:`. Before the PR, run `npm test`, `npm run lint` and `node scripts/qg.cjs pr`.

---

## License

This project is under the **MIT** license. See the [LICENSE](./LICENSE) file for details.

---

<p align="center">
  Desenvolvido com ☕ por <a href="https://github.com/devAndreotti">devAndreotti</a>
</p>
