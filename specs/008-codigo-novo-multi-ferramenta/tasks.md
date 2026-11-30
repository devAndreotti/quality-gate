# Tasks: Achados de código novo com várias ferramentas

**Input**: [plan.md](./plan.md), [spec.md](./spec.md)

## Phase 1: US1 + US4 - ESLint com TS e saída com ferramenta (P1)

- [X] T001 [US1] Teste: `selectFiles` separa `.ts/.tsx/.jsx/.mjs/.cjs/.js` (ESLint) de `.py` (ruff); achado de `.ts` sai com `tool: 'eslint'`
- [X] T002 [US1] `new-code-findings.cjs`: regex nova, `filterToAddedLines` genérico, `tool` em cada achado, `toRepoPath` sem `path.relative`

## Phase 2: US2 - Ruff (P1)

- [X] T003 [US2] Teste: JSON do ruff (fixture) com linha nova e antiga; venv primeiro; uv "Failed to spawn" e ENOENT caem para o próximo; sem ruff = pulado com aviso; exit 2 do ruff = erro
- [X] T004 [US2] `runRuff` e `ruffToItems`

## Phase 3: US3 - SARIF (P1)

- [X] T005 [US3] Teste: SARIF com linhas novas e antigas; `file:///C:/...` e `\`; arquivo ausente e JSON inválido saem com 2; `--sarif` repetível
- [X] T006 [US3] `readSarifFindings` em `scripts/lib/sarif.cjs`; `--sarif` no `parseArgs`

## Phase 4: Polish

- [X] T007 `qg-changes.md` e `docs-changes.md` (ajuda do `qg newcode`, README, CHANGELOG)
- [X] T008 lint, prettier, typecheck, suíte, diff coverage, secret-scan
