# Tasks: Verificação independente do autor

**Input**: [plan.md](./plan.md), [spec.md](./spec.md)

## Phase 1: e2e sem dublê (P1)

- [X] T001 Teste: `cleanEnv`, token falso casa com a regra do scanner, arquivos do projeto, passos e `evaluateStep`, checklist
- [X] T002 `scripts/e2e-smoke.cjs`, `npm run test:e2e`, `qg e2e`, catálogo (core)
- [X] T003 `.github/workflows/e2e.yml` (ubuntu/windows × Node 22/26)
- [X] T004 Rodar o e2e no Windows; corrigir o achado do ratchet (`coverage-summary.json` vazio)

## Phase 2: mutação no código novo (P2)

- [X] T005 Teste: `ci.mutation` no `validatePolicy`; `mutation-gate` com relatório de fixture (score, linhas novas, block/advisory, CLI)
- [X] T006 `scripts/mutation-gate.cjs`, schema, policy, workflow gerado (block sem `continue-on-error`)

## Phase 3: teste antes do código (P2)

- [X] T007 Teste: classificação, casamento por nome, veredito por commit, `ci.testFirst`, CLI num repo real sem remoto
- [X] T008 `scripts/test-first.cjs`, `qg testfirst`, passo no `qg pr`, cartão "Teste antes" no painel, Ink e HTML
- [X] T009 Template de spec com "Cenários de aceite"; regra no `babysit-pr`, no `AGENTS.md` e no `copilot-instructions.md`

## Phase 4: documentação

- [X] T010 README, README.en, CHANGELOG (Unreleased) e guia (`docs/guia.html`)
