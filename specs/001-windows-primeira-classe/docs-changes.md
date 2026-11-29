# Mudanças de documentação (frente 001)

## CHANGELOG.md, em `## Unreleased`

```markdown
- Windows: the whole test suite passes on Windows. `new-code-findings` runs the project's ESLint through Node instead of `npx` (which failed with ENOENT on Windows), and `QG_GH` points `qg fleet` to a `gh` binary (a `.js/.cjs/.mjs` path runs with the current Node).
- `git-hooks.cjs` installs into the directory git really reads (`git rev-parse --git-path hooks`): honors `core.hooksPath` and, in a linked worktree, the shared hooks. With a husky `core.hooksPath` it writes nothing and prints what to add to `.husky/<hook>` (exit 1).
- `qg doctor` has a "Gerenciador de pacotes" check: yarn/pnpm that does not run (e.g. Node 25+ without corepack) is a warning with the fix (`corepack yarn`, `npm i -g corepack` or the shim). Also in `--json`.
- `local-validate --staged` (`qg pr --staged`) checks only the staged files (secret-scan, Prettier, ESLint) with the steps in parallel; nothing staged exits 0.
- Dev: `npm test` runs the suite with coverage (what the pre-push `quality-gate-check` needs); `@types/node` is a devDependency for `npm run typecheck`.
```

## README.md

Na seção do `local-validate` (perto da linha 406, "`local-validate` runs Python/uv checks..."), acrescentar depois do parágrafo:

```markdown
`--staged` (`qg pr --staged`) is the fast mode for a pre-commit: it checks only the files in the index — `secret-scan --diff`, `prettier --check` and `eslint --max-warnings=0` on the staged JS — running the steps in parallel with the project's own binaries. Nothing staged exits 0 without running anything.
```

Na seção dos hooks git (onde aparece `git-hooks.cjs install`), acrescentar:

```markdown
The hook goes where git reads it (`git rev-parse --git-path hooks`), so `core.hooksPath` and linked worktrees work. On Windows, Git for Windows runs the hook with its own `sh`; no execute bit is needed. If `core.hooksPath` points to husky (`.husky/_`), the installer writes nothing and tells you the line to add to `.husky/pre-push`.
```

Na seção do `qg fleet` (linha ~145), acrescentar ao fim do parágrafo:

```markdown
`QG_GH=<path>` uses another `gh` binary (a `.js`/`.cjs`/`.mjs` path runs with the current Node).
```
