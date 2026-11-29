# Tasks: Frota com Scorecard, alerta de runner parado e qg babysit

**Input**: `specs/004-frota-runner-babysit/` (spec.md, plan.md)

**Tests**: pedidos pela spec (SC-001); cada task de código começa pelo teste falhando.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: User Story 1 - Runner parado aparece (P1)

- [X] T001 [US1] Testes de `scripts/lib/queue-alert.cjs` (fila velha, fila nova, limite por env, self-hosted com e sem permissão de runners, gh indisponível) em `scripts/lib-queue-alert.test.cjs`
- [X] T002 [US1] Implementar `scripts/lib/queue-alert.cjs`
- [X] T003 [US1] Testes da frota: situação `parado`, ordem, texto, chip HTML, JSON/histórico em `scripts/fleet-github.test.cjs`
- [X] T004 [US1] Integrar em `scripts/fleet-github.cjs`
- [X] T005 [P] [US1] Testes e integração no painel (`scripts/dashboard.cjs`) e no HTML do projeto (`scripts/dashboard-publish.cjs`)

## Phase 2: User Story 3 - qg babysit (P1)

- [X] T006 [US3] Testes em `scripts/qg.test.cjs`: PR da branch, PR passado (`--pr 7` ou `7`), sem PR → 2, `--json` repassado, menu e `DETAILS`
- [X] T007 [US3] `babysit` em `GROUPS`/`COMMANDS`/`DETAILS`/`NEEDS_PROJECT` de `scripts/qg.cjs`
- [X] T008 [P] [US3] Saída humana em pt-BR do `scripts/babysit-loop.cjs` (+teste)

## Phase 3: User Story 2 - Scorecard (P2)

- [X] T009 [US2] Testes: nota colorida, 404/privado → `—`, timeout → `—`, checks < 5 no HTML, histórico com a nota, `fetchJson` padrão contra servidor local
- [X] T010 [US2] Implementar em `scripts/fleet-github.cjs` (`main` async, cache por execução, `QG_SCORECARD=0`), ajustar e2e

## Phase 4: Polish

- [X] T011 lint, prettier, suíte inteira, diff coverage ≥ 90%
- [X] T012 Rodar `QG_WIDTH=100 node scripts/fleet-github.cjs` de verdade e conferir a tabela
- [X] T013 `docs-changes.md` com README/CHANGELOG
