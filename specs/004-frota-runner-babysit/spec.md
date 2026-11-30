# Feature Specification: Frota com Scorecard, alerta de runner parado e qg babysit

**Feature Branch**: `feat/gate-melhorias` (frente 004)
**Created**: 2026-11-29
**Status**: Draft
**Input**: "CI preso sem aviso: o PR #5 do csms está na fila desde ontem porque o runner do Emerald caiu; frota e painel deveriam marcar 'runs na fila há mais de 1 h: runner offline?'. qg babysit <PR> no menu (o babysit-loop.cjs existe mas não está no qg). P1 nota de segurança de cada repo na frota a partir do OpenSSF Scorecard."

## User Scenarios & Testing

### User Story 1 - Runner parado aparece (Priority: P1)

`qg fleet`, `qg dashboard` e `qg html` marcam quando há run `queued` (ou `pending`) há mais de 1 h na branch base ou no PR da branch atual.

**Acceptance Scenarios**:
1. **Given** um run `queued` criado há 3 h, **Then** a frota mostra a situação `parado` (amarelo, ◌ ou ⏸) com "na fila há 3 h — runner offline?" e o HTML um chip igual; ordena junto dos problemas.
2. **Given** run `queued` há 10 min, **Then** nada muda.
3. **Given** jobs `runs-on: self-hosted`, **Then** a mensagem sugere checar o runner (`gh api repos/<r>/actions/runners` quando houver permissão; sem permissão, só o texto).
4. O limite vem de `QG_QUEUE_ALERT_MIN` (padrão 60).

### User Story 2 - Nota do Scorecard na frota (Priority: P2)

A frota busca a nota do OpenSSF Scorecard de cada repo (API pública `https://api.securityscorecards.dev/projects/github.com/<owner>/<repo>`, sem token) e mostra a nota (0–10) na tabela e no HTML, com os checks abaixo de 5 no HTML.

**Acceptance Scenarios**:
1. **Given** repo público com nota, **Then** coluna "scorecard" com `7.4` colorido (≥7 verde, ≥4 amarelo, <4 vermelho).
2. **Given** repo privado ou sem nota (404), **Then** `—` sem erro.
3. **Given** sem rede/timeout, **Then** `—` e a frota não demora mais que o timeout (3 s por repo, em paralelo com o resto).
4. Histórico (`fleet-history.jsonl`) grava a nota.

### User Story 3 - qg babysit (Priority: P1)

`qg babysit [PR]` roda `babysit-loop.cjs --pr N --once` (PR padrão: o da branch atual via `gh pr view`), e o menu ganha o item; `qg help babysit` explica que o loop contínuo é feito pelo agente (skill babysit-pr) e que o comando faz um ciclo de diagnóstico.

**Acceptance Scenarios**:
1. **Given** branch com PR #7, **When** `qg babysit`, **Then** executa `babysit-loop.cjs --pr 7 --once` com saída legível (e `--json` repassado).
2. **Given** sem PR, **Then** código 2 e mensagem "esta branch não tem PR; passe o número".

### Edge Cases
- `gh` sem auth: frota/painel não quebram, mostram aviso.
- Fuso: idade calculada em UTC.

## Requirements
- **FR-001**: alerta de fila em frota (texto, HTML, JSON, histórico), painel e HTML do projeto.
- **FR-002**: Scorecard na frota com timeout e cache por execução.
- **FR-003**: `qg babysit` + item de menu + `DETAILS` da ajuda.
- **FR-004**: aplicar também as mudanças de `qg.cjs` descritas por outras frentes em `specs/*/qg-changes.md` NÃO é desta frente (o integrador faz).

## Success Criteria
- **SC-001**: testes com `exec`/`now` injetados para fila velha, fila nova, scorecard 404 e timeout.
- **SC-002**: diff coverage ≥ 90%.

## Assumptions
- Arquivos desta frente: `scripts/fleet-github.cjs`, `scripts/dashboard.cjs`, `scripts/dashboard-publish.cjs`, `scripts/lib/html-theme.cjs` (CSS do chip), `scripts/qg.cjs`, `scripts/babysit-loop.cjs` (só se precisar), testes correspondentes.
