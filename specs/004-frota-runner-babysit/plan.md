# Implementation Plan: Frota com Scorecard, alerta de runner parado e qg babysit

**Branch**: `feat/gate-f004` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/004-frota-runner-babysit/spec.md`

## Summary

- **US1** (P1): `lib/queue-alert.cjs` (novo) lê `gh run list --status queued` do repo, pega o run mais velho acima de `QG_QUEUE_ALERT_MIN` (padrão 60 min, idade em UTC pelo `createdAt`), descobre se os jobs pedem `self-hosted` e, se der, a lista de runners. A frota marca a situação `parado` (⏸ amarelo, logo depois de falha/erro na ordem) com "na fila há 3 h — runner offline?" no texto, chip no HTML e campo `queued` no JSON/histórico. Painel (`dashboard.cjs`) e HTML do projeto (`dashboard-publish.cjs`) mostram a mesma linha na seção de CI, filtrando a branch base e a branch atual.
- **US3** (P1): `qg babysit [PR]` → `babysit-loop.cjs --pr N --once` (PR padrão via `gh pr view`; sem PR, código 2). Item `b` no menu (grupo Painéis) e `DETAILS`. A saída humana do `babysit-loop.cjs` passa para pt-BR com o motivo.
- **US2** (P2): Scorecard pela API pública (`fetch` do Node com `AbortSignal.timeout(3000)`), em paralelo para todos os repos depois da coleta do `gh`, com cache por execução. Coluna "scorecard" (≥7 verde, ≥4 amarelo, <4 vermelho, `—` sem nota) e, no HTML, os checks abaixo de 5. `QG_SCORECARD=0` desliga (o e2e usa, para não tocar a rede). `main` da frota vira `async`.

## Technical Context

**Language/Version**: Node 22+ (PC com Node 26), CommonJS
**Primary Dependencies**: só stdlib (`fetch` global, `child_process`) e o `gh` já usado
**Storage**: `fleet-history.jsonl` (ganha `queued` e `scorecard`)
**Testing**: `node:test`, `exec`/`now`/`palette`/`fetchJson` injetados; o `fetchJson` padrão é testado contra um servidor HTTP local (127.0.0.1)
**Target Platform**: Windows, Linux, CI
**Project Type**: CLI
**Performance Goals**: Scorecard acrescenta no máximo 3 s à frota inteira (paralelo); fila custa 1 chamada `gh` por repo (+2 só quando há run parado)
**Constraints**: sem rede nos testes; frota/painel nunca quebram sem `gh`/auth

## Constitution Check

- I (PC = CI): nada depende de plataforma; idade calculada por `Date` em UTC. ✔
- II (ratchet/advisory): alerta e nota são informativos, não mudam código de saída (só `--strict` com falha, como antes). ✔
- III (teste primeiro, sem dependência): TDD com `node:test`; `fetch` é stdlib. ✔
- IV (CLI única): `qg babysit` com ajuda, menu e saídas 0/2; textos pt-BR. ✔
- V (nada pessoal): mensagens genéricas ("runner offline?"), sem nome de máquina fixo; HTML da frota continua fora de repo. ✔

## Project Structure

```text
scripts/lib/queue-alert.cjs        # novo: fila parada (US1)
scripts/lib-queue-alert.test.cjs   # novo
scripts/fleet-github.cjs (+test, +e2e: QG_SCORECARD=0)
scripts/dashboard.cjs, scripts/dashboard-publish.cjs (+tests)
scripts/qg.cjs (+test), scripts/babysit-loop.cjs (+test)
```

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| `main` da frota passa a ser `async` | a API do Scorecard é HTTP | chamar `node -e`/`curl` síncrono por repo somaria 3 s × N |
| só `--status queued` (não `pending`) | 1 chamada `gh` por repo | `pending` no Actions é espera de concurrency/ambiente, não runner caído; duas chamadas dobrariam o custo |
