---
description: "Tasks da frente 009 (G3 e G4)"
---

# Tasks: Mais regras de segredo e verificação ativa opcional

**Input**: `specs/009-segredos-regras-verificacao/` (spec.md, plan.md)

## Phase 1: US1 - Regras (P1)

- [X] T001 [US1] Teste por regra: positivo gerado em runtime casa só a própria regra; falso positivo não casa; ids atuais presentes (`scripts/secret-rules.test.cjs`)
- [X] T002 [US1] `scripts/lib/secret-rules.cjs` com as regras e a atribuição; `secret-scan.cjs` importa
- [X] T003 [US1] `sk-ant-` vira `anthropic_api_key`

## Phase 2: US2 - Verificação (P2)

- [X] T004 [US2] Testes com `fetch` injetado: ativo, inativo, timeout, 429, rede, sem verificador, Slack `ok: false`, um pedido por segredo, limite, segredo ausente do texto/JSON/SARIF, sem `--verify` = sem pedido (`scripts/secret-verify.test.cjs`)
- [X] T005 [US2] `scripts/lib/secret-verify.cjs`
- [X] T006 [US2] `captureSecret`, `runSecretScanAsync`, `--verify`, `--verify-limit`, `--help` no `secret-scan.cjs`
- [X] T007 [US2] Teste: templates, workflows e hooks não usam `--verify`

## Phase 3: Fechamento

- [X] T008 `qg-changes.md` (ajuda do `qg secrets`) e `docs-changes.md` (README, CHANGELOG, atribuição)
- [X] T009 Validação: eslint, prettier, typecheck, suíte, diff coverage ≥ 90%, `secret-scan --all` passa
