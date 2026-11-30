# Implementation Plan: Diff coverage em Python (Cobertura XML)

**Branch**: `feat/gaps-g1` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

## Summary

`lib/diff-coverage.cjs` ganha `parseCoberturaCoverageMap` e `parseCoverageReport` (detecta LCOV ou Cobertura pelo conteúdo e devolve o mesmo `Map<arquivo, Map<linha, hits>>` do LCOV). `evaluateDiffCoverage` aceita `coverageMap` pronto. `.py` entra no `isGatedSource`. `diff-coverage-gate.cjs` aceita `--coverage` e, sem ele, lê todos os relatórios padrão que existirem.

## Decisões

| Tema | Decisão |
|---|---|
| Parser | Regex sobre o XML (sem dependência): `<source>`, `<class filename>` e `<line number hits>` dentro de cada `<class>`. Entidades básicas e numéricas decodificadas |
| Caminho | Com `<source>`: uma chave por source (`source/filename`, barras normalizadas). Sem source: `filename`. O casamento por limite de diretório (`findCoverageForFile`) já resolve caminho absoluto e subprojeto |
| Linha repetida | Maior `hits` |
| Detecção | Conteúdo começando com `<` e com `<coverage` = Cobertura; vazio ou com `SF:`/`DA:`/`TN:` = LCOV; resto = erro (`code: 2`) |
| Arquivos padrão | `coverage/lcov.info`, `coverage.xml`, `coverage/coverage.xml`, `coverage/cobertura-coverage.xml`; todos os que existirem são somados (projeto misto) |
| Exclusões Python | `test_*.py`, `*_test.py`, qualquer `.py` sob `tests/`, `conftest.py`; diretórios `.venv/`, `venv/`, `__pycache__/` |
| Workflow | Sem mudança: nenhum template chama o diff coverage hoje |

## Technical Context

**Language/Version**: Node 22+ (CommonJS)
**Primary Dependencies**: só stdlib
**Testing**: `node:test`, fixture em `scripts/fixtures/diff-coverage/coverage.xml`

## Constitution Check

- I (PC = CI): mesmo script; caminhos com `\` normalizados. OK.
- II (ratchet): nenhuma régua nova; Python entra no gate que já existe e é opcional (`ci.diffCoverage.enabled`). OK.
- III (teste primeiro, sem dependência): parser próprio, testes antes. OK.
- IV (CLI): `--coverage`, erro de formato sai com 2, textos em pt-BR. OK.
- V: nada pessoal. OK.

## Project Structure

```text
scripts/lib/diff-coverage.cjs            # parser Cobertura, detecção, .py no gate
scripts/diff-coverage-gate.cjs           # --coverage, arquivos padrão, código 2
scripts/lib-diff-coverage.test.cjs       # parser e exclusões
scripts/diff-coverage-gate.test.cjs      # detecção, misto, erro 2, LCOV intacto
scripts/fixtures/diff-coverage/coverage.xml
```
