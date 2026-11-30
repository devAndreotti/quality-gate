# Implementation Plan: Ferramentas novas nas telas do qg

**Branch**: `feat/qg-ui-ferramentas` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)

## Summary

Cada ferramenta grava o último resultado com `--report <arquivo>` (mesmo JSON do `--json`). O painel lê `.quality-gate/reports/{diff-coverage,new-code,secrets,pr-rules}.json` em `collectLocal` (sem rede, como o snapshot do PR) e um único `toolSummaries` alimenta o texto, o Ink e o HTML.

## Mapa das telas

| Tela | Arquivo | Mudança |
|---|---|---|
| Menu e help | `scripts/qg.cjs` | descrições de pr, diff, secrets e dashboard; `qg help` cita os relatórios; cabeçalho do menu com "ferramentas ok/total"; `--report` padrão em diff, newcode, secrets e rules |
| Painel no terminal | `scripts/dashboard.cjs` | seção FERRAMENTAS (linha por ferramenta + detalhes) e placar na moldura |
| TUI em Ink | `dashboard-src/app.jsx` → `scripts/dashboard-tui.mjs` | caixa ◎ FERRAMENTAS; `QG_TUI_ONCE=1` desenha um quadro e sai (teste e print) |
| HTML | `scripts/dashboard-publish.cjs`, `scripts/lib/html-theme.cjs` | seção "Ferramentas · último relatório" com 4 cartões no estilo dos do topo |
| `qg pr` | `scripts/local-validate.cjs` | passo `pr-rules` no perfil pr (SKIPPED sem regras); `--report` no secret-scan e no pr-rules |
| doctor | `scripts/doctor.cjs` | check informativo "Ferramentas": regras de segredo, regras de PR, relatórios de cobertura com formato |
| Saída das ferramentas | diff-coverage-gate, secret-scan | relatórios e linguagens no texto do diff; "73 regras" e contagem do `--verify` no texto dos segredos |

## Decisões

| Tema | Decisão |
|---|---|
| Fonte dos dados | Arquivo `--report` em vez de rodar as ferramentas a cada refresh (ESLint e varredura de segredos são lentos; o painel atualiza a cada 5 s) |
| Caminhos | `TOOL_REPORTS`/`toolReportPath` em `lib/sarif.cjs`, junto do `writeJson` (o `writeSarif` virou alias) |
| Por linguagem | `evaluateDiffCoverage` devolve `byLanguage` (js, python); linguagem sem linha executável some |
| `--verify` | `verification` só existe no JSON quando o `--verify` rodou; ativo vira linha vermelha "ATIVO: ... — revogue agora" |
| `pr-comment.js` | Fora: roda num job separado que não recebe os relatórios (precisaria de artefato entre jobs) |
| Menu Ink (`menu.jsx`) | Sem mudança: recebe os itens do `QualityGate.ps1`; o menu do `qg` é o de `qg.cjs` |

## Constitution Check

- I: o mesmo `--report` no PC e no `qg pr`. OK.
- II: nada novo bloqueia; o check do doctor é sempre ok; `pr-rules` sem regras é SKIPPED. OK.
- III: testes em node:test; nenhuma dependência nova. OK.
- IV: menu, help, painel e HTML mostram as ferramentas. OK.
- V: relatórios em `.quality-gate/reports/` (ignorado); o JSON dos segredos não leva o valor. OK.
