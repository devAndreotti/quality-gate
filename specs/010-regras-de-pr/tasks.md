# Tasks: Regras de PR declarativas

**Input**: [plan.md](./plan.md), [spec.md](./spec.md)

## Phase 1: US1 - Arquivos alterados (P1)

- [X] T001 [US1] Teste: `changed`, `notChanged`, `whenChanged`+`requireChanged`, `forbidChanged`, `maxFiles`, `maxLines`, glob com `**`, warn x fail, sem regras = SKIPPED
- [X] T002 [US1] `pr-size.cjs` exporta `globToRegExp`; `pr-rules.cjs` com `validatePrRules`, `evaluateRules` e `runPrRules`

## Phase 2: US2 - Dados do PR (P1)

- [X] T003 [US2] Teste: `titlePattern`, `bodyRequired`, `labelsRequired`, env x `gh`, sem `gh` = skipped com aviso, regex inválida = exit 2
- [X] T004 [US2] Leitura do PR (env e `gh pr view`, `exec` injetável)

## Phase 3: US3 - Saídas e CI (P2)

- [X] T005 [US3] Teste: `--json`, `--sarif`, `parseArgs`, passo no template
- [X] T006 [US3] Passo "Regras de PR" no `.github/workflows/quality-gate.yml` e no `nodeWorkflow`

## Phase 4: Polish

- [X] T007 `qg-changes.md` e `docs-changes.md` para o integrador
- [X] T008 lint, prettier, typecheck, suíte, diff coverage, secret-scan
