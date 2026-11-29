# Tasks: Init interativo, agentes de IA e dependabot opcional

**Input**: [plan.md](./plan.md), [spec.md](./spec.md)

## Phase 1: US1 - Dependabot opcional (P1)

- [X] T001 [US1] Teste: personal cria dependabot gerado (npm + github-actions, yarn), company não cria, `--dependabot` no company cria, `--no-dependabot` não cria, existente não é sobrescrito, python-uv em `pipeline/` usa `uv`
- [X] T002 [US1] `bootstrap-repo.cjs`: exporta `dependabotContent`, ecossistema `uv`
- [X] T003 [US1] `init.cjs`: `--dependabot`/`--no-dependabot`, `install.dependabot`, `bootstrap.dependabot.enabled`, arquivo do gate no SKIP; schema

## Phase 2: US2 - `--agents` (P1)

- [X] T004 [US2] Teste: `claude,copilot` instala `.claude/` e o bloco; sem `.codex/`; bloco idempotente preservando o resto; `none`; nome inválido; `--skip-codex` depreciado; agente removido não é apagado e avisa
- [X] T005 [US2] `init.cjs`: `parseArgs`, `resolveInstall`, cópia com caminho trocado para `.claude/`, bloco do copilot, aviso de agente removido; schema
- [X] T006 [US2] `doctor.cjs`: arquivos exigidos por `install.agents` e `install.dependabot`

## Phase 3: US3 - Assistente (P2)

- [X] T007 [US3] Teste: aceitar tudo, personal com Sonar, cancelar, não-TTY e `--yes` sem perguntas
- [X] T008 [US3] `scripts/lib/init-wizard.cjs` e `init.main` decidindo entre assistente e modo atual; `--yes`

## Phase 4: Polish

- [X] T009 `qg help init`, README, README.en, CHANGELOG
- [X] T010 lint, prettier, typecheck, suíte, diff coverage, secret-scan, ponta a ponta
