# Implementation Plan: Verificação independente do autor

**Branch**: `feat/verificacao-independente` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)

## Summary

Três verificações que não dependem de quem escreveu o código: um e2e com os comandos reais num projeto descartável (pega o que o `spawn` falso esconde), mutação no código novo com opção de bloquear (teste que não mata mutante não protege nada) e a ordem dos commits (teste escrito antes, a partir da spec).

## Mapa

| Item | Arquivo | Mudança |
|---|---|---|
| e2e | `scripts/e2e-smoke.cjs` | passos (git, `qg init --yes`, testes com LCOV, doctor, coverage update, diff, newcode, secrets, rules, testfirst, HTML, painel e Ink), `evaluateStep`, checklist, `--keep` |
| e2e | `package.json`, `qg.cjs` | `npm run test:e2e`; `qg e2e` (fora do menu, nunca delega para a cópia do projeto) |
| e2e | `.github/workflows/e2e.yml` | matriz ubuntu/windows × Node 22/26 |
| mutação | `scripts/mutation-gate.cjs` | lê `reports/mutation/mutation.json`, filtra pelas linhas adicionadas, score e decisão |
| mutação | `lib/workflow-templates.cjs`, `configure-project.cjs` | job com `--reporters clear-text,json` e passo `mutation-gate` no PR; block tira o `continue-on-error` |
| policy | `lib/policy.cjs`, `policy.schema.json`, `policy.json` | `ci.mutation`, `ci.testFirst`, `readProjectPolicy` |
| teste antes | `scripts/test-first.cjs` | `git log --reverse --no-merges --name-only base..HEAD`, casamento por nome, veredito por arquivo |
| teste antes | `local-validate.cjs`, `dashboard.cjs`, `lib/sarif.cjs` | passo no `qg pr` fora de off; cartão "Teste antes"; `TOOL_REPORTS.testfirst` |
| regras | `.specify/templates/spec-template.md`, `.codex/skills/babysit-pr/SKILL.md`, `AGENTS.md`, `.github/copilot-instructions.md` | cenários de aceite e a regra de testes independentes |

## Decisões

| Tema | Decisão |
|---|---|
| Base do e2e | `qg` do checkout, que delega para a cópia instalada no projeto (o caminho real de quem usa) |
| Ambiente | sem `GIT_*`, `QG_USE_CHECKOUT` e `FORCE_COLOR`; identidade do git só no repo descartável (`example.invalid`) |
| Glob dos testes | `src/**/*.test.js`: o `node --test` sem argumento roda também os testes do gate copiados para `scripts/` |
| Token falso | montado na hora com bytes aleatórios; o fonte não tem segredo |
| Score de mutação | `(Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage)`, como o Stryker; erro de compilação fica fora |
| Caminho do relatório | relativo à pasta do Stryker; casa com o do diff pelo sufixo (monorepo) |
| block x workflow | o `continue-on-error` é decidido no `qg init`; mudou `ci.mutation`? rode `qg init` de novo |
| Teste correspondente | mesmo nome (`x.test.cjs`, `lib-x.test.cjs`, `test_x.py`, `x_test.py`); só "depois" viola; sem teste é assunto do diff coverage |
| `ci.testFirst: off` | fica fora do `qg pr`; `qg testfirst` direto ainda analisa e sai 0 |

## Achados do e2e nesta spec

- Um `coverage/coverage-summary.json` vazio (de uma rodada sem arquivos) escondia o `lcov.info` válido: o ratchet agora cai no LCOV quando o resumo não tem percentual.
- `node --test` sem argumento num projeto com o gate instalado roda também os testes do gate (em `scripts/`), que gravam em `coverage/`: o projeto do e2e usa um glob explícito.
- A dica do gate (`--test-reporter-destination=coverage/lcov.info`) falha com ENOENT se `coverage/` não existe (Node 26). Não corrigido aqui: fica anotado.

## Para o mantenedor decidir

- Pôr "E2E (…)" em `ci.requiredChecks` e na proteção de branch depois de algumas rodadas verdes nos dois sistemas.
- Ligar `ci.mutation.mode: "block"` (proposta: `minScore` 60, o mesmo `low` do piloto) e `ci.testFirst: "advisory"` neste repo.

## Constitution Check

- I: o e2e roda igual no PC e no CI, Windows e Linux. OK.
- II: tudo nasce advisory/off; block é opção na policy. OK.
- III: testes em `node:test`, sem dependência nova; o e2e fica fora da suíte padrão por ser lento. OK.
- IV: `qg testfirst`, `qg e2e`, ajuda, menu e painel. OK.
- V: relatórios em `.quality-gate/reports/`; o e2e grava só no diretório temporário. OK.
