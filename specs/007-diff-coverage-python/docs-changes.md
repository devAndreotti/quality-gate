# Mudanças para o integrador: README, README.en, CHANGELOG e guia

Linha de resumo (README e guia): **diff coverage em Python via coverage.xml**.

## README.md

1. Na lista do que o gate faz (item 2, "Não deixa a qualidade cair"), troque:

   > e `qg diff` exige cobertura nas linhas que o PR mudou.

   por:

   > e `qg diff` exige cobertura nas linhas que o PR mudou (JS/TS pelo `lcov.info` e diff coverage em Python via coverage.xml).

2. Na tabela de comandos, troque a linha do `qg diff` por:

   ```
   | | `qg diff [--base origin/main] [--coverage <arquivo>]` | Cobertura só das linhas que mudaram, contra a branch base. Lê LCOV ou Cobertura XML (diff coverage em Python via coverage.xml) |
   ```

3. Na tabela da policy, troque a linha de `ci.diffCoverage` por:

   ```
   | `ci.diffCoverage` | `enabled`, `minPercentage`, `blockOnFailure` da cobertura do diff. Relatórios lidos: `coverage/lcov.info`, `coverage.xml`, `coverage/coverage.xml` e `coverage/cobertura-coverage.xml` (todos os que existirem), ou `--coverage <arquivo>`. Em Python ficam de fora `test_*.py`, `*_test.py`, `tests/`, `conftest.py`, `.venv/`, `venv/` e `__pycache__/` |
   ```

## README.en.md

1. Same item 2: "... and `qg diff` requires coverage on the lines the PR changed (JS/TS via `lcov.info`, and diff coverage in Python via coverage.xml)."
2. Command table: `` | | `qg diff [--base origin/main] [--coverage <file>]` | Coverage of changed lines only, against the base branch. Reads LCOV or Cobertura XML (diff coverage in Python via coverage.xml) | ``
3. Policy table: `` | `ci.diffCoverage` | `enabled`, `minPercentage`, `blockOnFailure` for diff coverage. Reports read: `coverage/lcov.info`, `coverage.xml`, `coverage/coverage.xml` and `coverage/cobertura-coverage.xml` (all that exist), or `--coverage <file>`. Python tests (`test_*.py`, `*_test.py`, `tests/`, `conftest.py`) and `.venv/`, `venv/`, `__pycache__/` are excluded | ``

## CHANGELOG.md (`## Unreleased`)

```
- Diff coverage in Python via coverage.xml: `qg diff` / `diff-coverage-gate.cjs` now gates `.py` files and reads Cobertura XML (coverage.py/pytest-cov and other tools) with its own parser (`<sources>`, relative paths, per-class `filename`, `hits`), no new dependency. Without options it reads every report found among `coverage/lcov.info`, `coverage.xml`, `coverage/coverage.xml` and `coverage/cobertura-coverage.xml` (mixed JS + Python projects add them up); `--coverage <file>` (repeatable) picks the file, and `--lcov` still works. Python tests (`test_*.py`, `*_test.py`, `tests/`, `conftest.py`) and `.venv/`, `venv/`, `__pycache__/` are excluded. An unknown report format exits with code 2. LCOV behaviour is unchanged.
```

## docs/guia.html

Onde o guia apresenta o `qg diff` (FAQ "Tenho um PR pronto. O que eu rodo?"), troque:

```html
<code>qg diff</code> mostra a cobertura das linhas novas
```

por:

```html
<code>qg diff</code> mostra a cobertura das linhas novas (JS/TS e diff coverage em Python via coverage.xml)
```
