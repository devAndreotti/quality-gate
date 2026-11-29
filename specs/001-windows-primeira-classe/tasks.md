# Tasks: Windows de primeira classe

## US1 - Suíte verde no Windows (P1)

- [X] T001 [US1] e2e do fleet usa `QG_GH` → falha; `fleet-github.cjs` honra `QG_GH`
- [X] T002 [US1] teste de `runEslint` com bin resolvido → falha; `new-code-findings.cjs` roda o eslint pelo node
- [X] T003 [US1] `writeEslintReport`: teste normaliza `\` (formato do ESLint)
- [X] T004 [US1] `git-hooks` pre-commit: assert do bit de execução só fora do Windows (motivo no teste)

## US2 - Hook pre-push no Windows (P1)

- [X] T005 [US2] teste: `getGitHooksDir` respeita `core.hooksPath` e worktree (`git rev-parse --git-path hooks`)
- [X] T006 [US2] teste: husky (`.husky` no hooksPath) → status `husky` com instrução, nada gravado
- [X] T007 [US2] teste: hook gerado é LF; push real para remoto bare passa com gate verde e é recusado com gate vermelho
- [X] T008 [US2] `package.json`: script `test` gera coverage para o `quality-gate-check` local

## US3 - Typecheck (P2)

- [~] T009 [US3] `@types/node` devDependency + `types: ["node"]` (876 → 131 erros); os 131 restantes estão em arquivos de outras frentes: ver `typecheck-restante.md`

## US4 - Doctor e gerenciador de pacotes (P2)

- [X] T010 [US4] teste: yarn quebrado → ▲ com correção; yarn ok → ✔; aparece no `--json`
- [X] T011 [US4] `doctor.cjs`: check "Gerenciador de pacotes"

## US5 - `--staged` em paralelo (P3)

- [X] T012 [US5] teste: sem stage sai 0; com 2 arquivos só eles; passos falsos em paralelo (tempo < soma)
- [X] T013 [US5] `local-validate.cjs --staged`

## Não feito

- Hook pre-commit chamando `local-validate --staged` (a spec diz "opcional"): o pre-commit gerenciado continua com os passos em série; trocar exige mudar os testes de conteúdo do hook.
- Ratchet local no Windows: com o `npm test` novo, o `quality-gate-check` do pre-push deste repo mede 90,6% de linhas contra 91,32% do baseline (gravado no CI Linux/Node 22) e reprova. Não mexi no baseline (regra II).

## Fechamento

- [X] T014 qg-changes.md / docs-changes.md (ajuda do `qg`, README, CHANGELOG)
- [X] T015 lint, prettier, suíte, diff coverage
