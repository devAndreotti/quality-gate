# Tasks: Windows de primeira classe

## US1 - Suíte verde no Windows (P1)

- [ ] T001 [US1] e2e do fleet usa `QG_GH` → falha; `fleet-github.cjs` honra `QG_GH`
- [ ] T002 [US1] teste de `runEslint` com bin resolvido → falha; `new-code-findings.cjs` roda o eslint pelo node
- [ ] T003 [US1] `writeEslintReport`: teste normaliza `\` (formato do ESLint)
- [ ] T004 [US1] `git-hooks` pre-commit: assert do bit de execução só fora do Windows (motivo no teste)

## US2 - Hook pre-push no Windows (P1)

- [ ] T005 [US2] teste: `getGitHooksDir` respeita `core.hooksPath` e worktree (`git rev-parse --git-path hooks`)
- [ ] T006 [US2] teste: husky (`.husky` no hooksPath) → status `husky` com instrução, nada gravado
- [ ] T007 [US2] teste: hook gerado é LF; push real para remoto bare passa com gate verde e é recusado com gate vermelho
- [ ] T008 [US2] `package.json`: script `test` gera coverage para o `quality-gate-check` local

## US3 - Typecheck (P2)

- [ ] T009 [US3] `@types/node` devDependency + `types: ["node"]`; corrigir erros restantes

## US4 - Doctor e gerenciador de pacotes (P2)

- [ ] T010 [US4] teste: yarn quebrado → ▲ com correção; yarn ok → ✔; aparece no `--json`
- [ ] T011 [US4] `doctor.cjs`: check "Gerenciador de pacotes"

## US5 - `--staged` em paralelo (P3)

- [ ] T012 [US5] teste: sem stage sai 0; com 2 arquivos só eles; passos falsos em paralelo (tempo < soma)
- [ ] T013 [US5] `local-validate.cjs --staged`

## Fechamento

- [ ] T014 qg-changes.md / docs-changes.md (ajuda do `qg`, README, CHANGELOG)
- [ ] T015 lint, prettier, suíte, diff coverage
