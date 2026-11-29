---
description: "Tasks da frente 002"
---

# Tasks: Segredos com baseline, allow inline, SARIF e entropia

**Input**: `specs/002-segredos-baseline-sarif/` (spec.md, plan.md)

## Format: `[ID] [P?] [Story] Description`

## Phase 1: US2 - qg:allow (P1)

- [ ] T001 [US2] Teste: `// qg:allow fixture` suprime; `qg:allow` em outra linha ou dentro de string não suprime (`scripts/secret-scan.test.cjs`)
- [ ] T002 [US2] Implementar `ALLOW_PATTERN` em `scanText` (`scripts/secret-scan.cjs`)

## Phase 2: US1 - Baseline (P1)

- [ ] T003 [US1] Testes: update-baseline grava impressões sem o segredo; aceito sai 0 com contagem; novo sai 1 só com o novo; linha movida continua aceita; obsoleto reportado; baseline corrompido = erro 2; update fora de `--all` = erro
- [ ] T004 [US1] Implementar `lineHash`, `fingerprintOf`, `loadBaseline`, `writeBaseline`, `--update-baseline`, `--baseline` em `scripts/secret-scan.cjs`

## Phase 3: US3 - SARIF (P1)

- [ ] T005 [P] [US3] Teste da lib (`scripts/lib-sarif.test.cjs`): campos obrigatórios, `results: []`, uri com `/`
- [ ] T006 [P] [US3] Implementar `scripts/lib/sarif.cjs`
- [ ] T007 [US3] Teste + `--sarif` no secret-scan (mascarado, partialFingerprints = baseline)
- [ ] T008 [US3] Teste + `check --sarif` no `scripts/quality-gate.js` (um result por falha)
- [ ] T009 [US3] Upload pinado por SHA em `.github/workflows/quality-gate.yml`, `.github/workflows/secret-scan.yml` e `scripts/lib/workflow-templates.cjs` (teste no `scripts/init.test.cjs`)

## Phase 4: US4 - Entropia e base64 (P3)

- [ ] T010 [US4] Testes: `high-entropy` warning; UUID/hex/integrity/lockfile não; base64 de token vira achado com `encoding: base64`; `policy.secretScan.entropy: false` desliga
- [ ] T011 [US4] Implementar em `scripts/secret-scan.cjs`

## Phase 5: Fechamento

- [ ] T012 `qg-changes.md` (ajuda do `qg`, schema da policy) e `docs-changes.md` (README/CHANGELOG)
- [ ] T013 Validação: eslint, prettier, suíte, diff coverage ≥ 90%, `node scripts/secret-scan.cjs --all` passa
