# Tasks: Código novo bloqueante e mutação incremental

**Input**: [spec.md](./spec.md), [plan.md](./plan.md)

## Phase 1: US1 - Achados novos de lint podem bloquear (P1)

- [X] T001 [US1] Testes em `scripts/new-code-findings.test.cjs`: policy `block` sai 1; ausente/`advisory` sai 0 e lista; valor inválido sai 2; linha antiga nunca conta (já coberto)
- [X] T002 [US1] `readNewCodeMode` e uso do modo em `scripts/new-code-findings.cjs`
- [X] T003 [US1] `ci.newCodeFindings: "advisory"` em `.quality-gate/policy.json`
- [X] T004 [US1] Workflow: job sem `continue-on-error`, exit code do script preservado no step

## Phase 2: US2 - Duplicação só no código novo (P1)

- [X] T005 [US2] Testes em `scripts/new-code-duplication.test.cjs` com relatório jscpd fixture: só clones que cruzam linhas novas; jscpd ausente pula com aviso; modo block/advisory
- [X] T006 [US2] `scripts/new-code-duplication.cjs`
- [X] T007 [US2] Step no job de código novo do workflow

## Phase 3: US3 - Mutação incremental no PR (P2)

- [X] T008 [US3] Teste `scripts/mutation-incremental.test.cjs` (config e workflow lidos como texto/import)
- [X] T009 [US3] `incremental` + `incrementalFile` em `stryker.pilot.config.mjs`
- [X] T010 [US3] Job `mutation` com `actions/cache` e `--mutate` dos arquivos alterados

## Phase 4: Fechamento

- [X] T011 `qg-changes.md` (comando `qg newcode`, ajuda, schema, README/CHANGELOG)
- [X] T012 lint, prettier, suíte completa, diff coverage ≥ 90%
