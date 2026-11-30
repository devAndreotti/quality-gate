# Feature Specification: Código novo bloqueante e mutação incremental

**Feature Branch**: `feat/gate-melhorias` (frente 003)
**Created**: 2026-11-29
**Status**: Draft
**Input**: "P1 lint do código novo bloqueando (hoje advisory), opcional, e estender à duplicação (jscpd) — ideia do diff-quality do diff-cover. P1 mutation testing incremental no PR (Stryker incremental)."

## User Scenarios & Testing

### User Story 1 - Achados novos de lint podem bloquear (Priority: P1)

Com `policy.ci.newCodeFindings: "block"` o job falha quando o PR adiciona achado de lint nas linhas novas; com `"advisory"` (padrão) continua só informando.

**Acceptance Scenarios**:
1. **Given** policy `block` e 1 achado em linha nova, **When** `new-code-findings.cjs --base origin/main`, **Then** sai 1.
2. **Given** policy ausente ou `advisory`, **Then** sai 0 e lista o achado (comportamento atual).
3. **Given** achado em linha antiga não tocada, **Then** nunca conta.
4. `qg diff --lint` (ou `qg newcode`) roda o mesmo localmente.

### User Story 2 - Duplicação só no código novo (Priority: P1)

Blocos duplicados (jscpd) que envolvem linhas adicionadas pelo PR são reportados; o mesmo modo advisory/block.

**Acceptance Scenarios**:
1. **Given** um relatório jscpd (JSON) e o diff, **Then** só clones cujo trecho cruza linhas novas aparecem.
2. **Given** jscpd ausente no projeto, **Then** pula com aviso (não falha).

### User Story 3 - Mutação incremental no PR (Priority: P2)

O piloto Stryker passa a usar `incremental: true` com o arquivo de estado em cache do CI (`actions/cache`), rodando só sobre os arquivos alterados do PR, advisory.

**Acceptance Scenarios**:
1. **Given** `stryker.pilot.config.mjs`, **Then** tem `incremental: true` e `incrementalFile` em `.quality-gate/reports/` (ignorado).
2. **Given** o workflow de extras, **Then** o job de mutação restaura/salva o cache do arquivo incremental e limita `mutate` aos arquivos alterados do PR quando houver.
3. Um teste garante a config (lê o .mjs/YAML como texto ou importa).

### Edge Cases
- PR sem arquivos JS alterados: mutação não roda.
- Diff enorme: reaproveitar a correção de buffer do #104 (`maxBuffer`).

## Requirements
- **FR-001**: `policy.ci.newCodeFindings` = `advisory|block` (padrão advisory), documentado no README e no `qg help`.
- **FR-002**: duplicação no código novo com o mesmo modo.
- **FR-003**: Stryker incremental com cache no CI.
- **FR-004**: comando no `qg` para rodar localmente (nome a definir no plan; manter o padrão de ajuda/menu).

## Success Criteria
- **SC-001**: testes cobrindo advisory, block, linha antiga, jscpd ausente.
- **SC-002**: diff coverage ≥ 90%.

## Assumptions
- Arquivos desta frente: `scripts/new-code-findings.cjs`, novo módulo de duplicação (ex.: `scripts/new-code-duplication.cjs` ou dentro do mesmo), `stryker.pilot.config.mjs`, `.github/workflows/quality-extras.yml`, `.quality-gate/policy.json` (só a chave nova), testes. Mudanças no `qg.cjs` ficam descritas em `specs/003-codigo-novo-mutacao/qg-changes.md` para o integrador aplicar (o `qg.cjs` é da frente 004).
