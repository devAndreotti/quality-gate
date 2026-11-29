# Quality Gate Constitution

## Core Principles

### I. O gate roda igual no PC e no CI
Tudo o que o CI exige roda localmente pelo `qg` (`qg pr`, `qg diff`, `qg secrets`), com o mesmo script e a mesma policy. Windows (máquina principal de desenvolvimento), Linux e o runner do CI são plataformas de primeira classe: teste que só passa em uma delas é bug, não "falha conhecida".

### II. Ratchet, nunca régua nova de uma vez
Métricas e achados só pioram com decisão explícita (baseline versionado, `qg coverage update`, lista de achados aceitos). Dívida antiga não bloqueia o PR; regressão nova bloqueia. Todo gate novo nasce informativo (advisory) e vira bloqueante por opção na policy.

### III. Teste primeiro, sem dependência nova à toa
Cada mudança traz o teste que falha sem ela (`node:test`, sem framework extra). Diff coverage mínimo de 90% nas linhas novas. Nada de dependência de runtime nova nos scripts copiados para projetos: só a stdlib do Node e o que o projeto já tem. Código de terceiros com licença copyleft (AGPL/GPL) ou BUSL nunca é copiado; só ideias.

### IV. CLI única e legível
Todo recurso para humanos aparece no `qg` (comando, ajuda `qg help <cmd>` e, quando fizer sentido, item do menu e painel/HTML), com códigos de saída 0 ok, 1 gate reprovou, 2 uso errado/ambiente. Saída de máquina em JSON (e SARIF para achados). Textos para o usuário em pt-BR.

### V. Nada pessoal vaza para projetos de cliente
Scripts instalados em projetos (modo company) não citam infra pessoal (VPS, runners próprios, Scriply), não gravam HTML/relatórios em caminho versionado e não guardam segredos. Relatórios vão para `.quality-gate/reports/` (ignorado) ou para fora do repo.

## Restrições adicionais

- Node 22+ no CI; o PC usa Node 26 (sem corepack no PATH): nada pode depender de `yarn`/`pnpm` globais funcionando.
- Mudanças em arquivo com fim de linha CRLF preservam o CRLF.
- Commits sem atribuição de IA; push nunca na `main`; merge só pelo mantenedor.

## Fluxo de desenvolvimento

Spec Kit: `specs/NNN-nome/` com `spec.md` → `plan.md` → `tasks.md` → implementação. Antes do PR: `npm run lint`, `npm run format:check`, suíte completa (`node --test scripts/*.test.cjs`) e `node scripts/diff-coverage-gate.cjs --base origin/main`. README, CHANGELOG (`## Unreleased`) e a ajuda do `qg` mudam junto com o comportamento.

## Governance

Esta constituição vale acima de planos antigos (`PLAN_*.md`). Exceções ficam registradas no `plan.md` da feature, em "Complexity Tracking", com o motivo.

**Version**: 1.0.0 | **Ratified**: 2026-11-29 | **Last Amended**: 2026-11-29
