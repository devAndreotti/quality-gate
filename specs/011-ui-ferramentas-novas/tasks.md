# Tasks: Ferramentas novas nas telas do qg

**Input**: [plan.md](./plan.md), [spec.md](./spec.md)

## Phase 1: Dados (P1)

- [X] T001 Teste: `coverageReports` e `byLanguage` no diff coverage, texto com relatórios e linguagens, `--report`
- [X] T002 Teste: `rulesCount` e `verification` no secret-scan, texto e `--report`; `--report` no newcode e no pr-rules
- [X] T003 `writeJson`, `TOOL_REPORTS` e `toolReportPath` em `lib/sarif.cjs`; `--report` nas 4 ferramentas

## Phase 2: Telas (P1)

- [X] T004 Teste: `toolSummaries`, seção FERRAMENTAS no texto, `toolsTally`, `collectLocal`
- [X] T005 Teste: `renderTools` e seção no HTML; TUI em Ink com `QG_TUI_ONCE=1`
- [X] T006 `dashboard.cjs`, `dashboard-publish.cjs`, `html-theme.cjs`, `dashboard-src/app.jsx` + `npm run build:tui`

## Phase 3: qg, qg pr e doctor (P2)

- [X] T007 Teste: `--report` padrão no `qg`, ajuda e cabeçalho do menu; passo `pr-rules` no perfil pr; check "Ferramentas"
- [X] T008 `qg.cjs`, `local-validate.cjs`, `doctor.cjs`

## Phase 4: Polish

- [X] T009 `docs-changes.md` para o integrador
- [X] T010 lint, prettier, typecheck, suíte, diff coverage contra origin/main, secret-scan, prints
