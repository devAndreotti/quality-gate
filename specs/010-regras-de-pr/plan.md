# Implementation Plan: Regras de PR declarativas

**Branch**: `feat/gaps-g5` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

## Summary

Script novo `scripts/pr-rules.cjs` (core) que lê `policy.ci.prRules`, o diff (`git diff --numstat -z --no-renames <base>...HEAD`, parser do `pr-size.cjs`) e, quando precisa, título/corpo/labels do PR (env do workflow ou `gh pr view`). Avalia as regras e imprime texto, JSON ou SARIF.

## Decisões

| Tema | Decisão |
|---|---|
| Semântica | Condições de uma regra combinam por E; a regra "dispara" (violação) quando todas valem. `changed`/`notChanged` servem de filtro para as demais (`changed: ["src/**"]` + `maxLines: 300` = "src grande demais") |
| Glob | `globToRegExp` do `pr-size.cjs`, agora exportado (`**/` vira `(?:.*/)?`, `*` não cruza `/`). O do `lib/boundary-rules.cjs` não serve: é arquivo de apoio dos experimentais (não vai para projetos sem `--with-experimental`) e `**/x` casaria `abcx` |
| Caminho | Glob casa o caminho inteiro (sem a regra de basename do pr-size), para `package.json` não casar `apps/x/package.json` |
| maxLines | Usa `isExcluded` do pr-size: lockfile e build não contam |
| Base | `--base`, senão `BASE_SHA`, senão `origin/<baseBranch(root)>` |
| Dados do PR | `PR_TITLE`/`PR_BODY`/`PR_LABELS` (o workflow passa pelo `env`, sem interpolar no shell e sem permissão `pull-requests: read`); senão `gh pr view --json title,body,labels`; falhou, regras de PR viram `skipped` com aviso |
| Exit | 0 ok / só warn / skipped; 1 alguma `fail` violada; 2 regra inválida, regex inválida, git falhou |
| SARIF | Um resultado por regra violada, localizado em `.quality-gate/policy.json` (a regra mora lá) |
| Workflow | Passo no job `lint` do repo (já tem `fetch-depth: 0`) e no job `test` do template (o único com histórico completo) |

## Constitution Check

- I: mesmo script no PC (`qg rules`) e no CI. OK.
- II: nasce sem regras; cada regra escolhe `warn` ou `fail`. OK.
- III: testes em `scripts/pr-rules.test.cjs`, só stdlib. OK.
- IV: exit 0/1/2, `--json`, `--sarif`, textos em pt-BR; `qg rules` pelo integrador. OK.
- V: nada pessoal; sem relatório versionado. OK.

## Project Structure

```text
scripts/pr-rules.cjs         # novo
scripts/pr-rules.test.cjs    # novo
scripts/pr-size.cjs          # exporta globToRegExp
scripts/lib/workflow-templates.cjs  # passo no job test
.github/workflows/quality-gate.yml  # passo no job lint
```

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Validação de `prRules` fora do `lib/policy.cjs` | arquivo compartilhado; o integrador liga | editar o arquivo compartilhado nesta frente |
| Eventos `labeled`/`edited` fora do workflow | rodariam todos os jobs a cada label | só mudar `types` quando houver regra de label em uso |
