# Tasks: Diff coverage em Python (Cobertura XML)

**Input**: [plan.md](./plan.md), [spec.md](./spec.md)

## Phase 1: US1 - Python no gate (P1)

- [X] T001 [US1] Teste: fixture Cobertura real (coverage.py), `sources` fora da raiz, entidades, linha repetida, barras invertidas
- [X] T002 [US1] Teste: `.py` entra; `test_*.py`, `*_test.py`, `tests/`, `conftest.py`, `.venv/`, `venv/`, `__pycache__/` ficam fora
- [X] T003 [US1] `lib/diff-coverage.cjs`: `parseCoberturaCoverageMap`, `parseCoverageReport`, `coverageMap` no `evaluateDiffCoverage`, padrões

## Phase 2: US2 - Detecção e `--coverage` (P1)

- [X] T004 [US2] Teste: arquivos padrão, projeto misto, `--coverage`, formato desconhecido com código 2, LCOV de hoje intacto
- [X] T005 [US2] `diff-coverage-gate.cjs`: `--coverage` repetível, `--lcov` sinônimo, soma dos relatórios, `code: 2` no `main`

## Phase 3: Polish

- [X] T006 `qg-changes.md` (ajuda do `qg diff`) e `docs-changes.md`
- [X] T007 lint, prettier, typecheck, suíte, diff coverage, secret-scan
