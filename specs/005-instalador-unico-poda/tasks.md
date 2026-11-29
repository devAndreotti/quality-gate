# Tasks: Instalador único e núcleo x experimental

**Input**: [plan.md](./plan.md), [spec.md](./spec.md)

## Phase 1: US3 - Núcleo x experimental (P2, base do US1)

- [X] T001 [US3] Teste: catálogo classifica todo `scripts/*.{cjs,js,mjs}` (sem testes) em `scripts/catalog.test.cjs`
- [X] T002 [US3] `scripts/lib/catalog.cjs` com `core`/`experimental` e `isExperimental(path)`
- [X] T003 [US3] Teste: init padrão não copia experimental; `--with-experimental` copia; reexecução não apaga e avisa
- [X] T004 [US3] `init.cjs`: filtro do catálogo, `--with-experimental`, `policy.install.experimental`, aviso

## Phase 2: US2 - qg fix, qg hook e o bug do posicional (P2)

- [X] T005 [US2] Teste: `pwsh -File QualityGate.ps1 help` mostra ajuda e não cria hook; `-Hook xyz` recusa
- [X] T006 [US2] `QualityGate.ps1`: `PositionalBinding=$false`, resto de argumentos vira ajuda, `ValidateSet` no `-Hook`
- [X] T007 [US2] Teste + `scripts/hook.cjs` (`install|uninstall|status`, `core.hooksPath`, ação desconhecida = exit 2)
- [X] T008 [US2] `QualityGate.ps1` delega `-Init`/`-Fix`/`-Hook` para o `qg.cjs` e avisa o comando novo; wizard removido
- [X] T009 [US2] `qg-changes.md`: `fix`, `hook`, ajuda de `init|fix|hook`

## Phase 3: US1 - init --mode personal (P1)

- [X] T010 [US1] Teste de paridade: lista de arquivos personal x inventário do PowerShell (Node e python-uv)
- [X] T011 [US1] `init.cjs`: roots por modo, create-only, `--skip-codex`, `install.mode = personal`
- [X] T012 [US1] Teste + Sonar: `--sonar` grava `sonar-project.properties` e o job; sem ele, nada
- [X] T013 [US1] Teste + GitHub: `--skip-github` pula; sem token pula com aviso; com token chama `setup.js`
- [X] T014 [US1] `setup.js`: sem token ou `--skip-github` não falha (pula etapas remotas)
- [X] T015 [US1] Teste de idempotência do personal

## Phase 4: Polish

- [X] T016 `docs-changes.md` (README: tabela de scripts, modos do init) e `scriply-followup.md`
- [ ] T017 lint, prettier, suíte, diff coverage
