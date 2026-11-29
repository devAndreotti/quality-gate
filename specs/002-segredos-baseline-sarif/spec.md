# Feature Specification: Segredos com baseline, allow inline, SARIF e detecção por entropia

**Feature Branch**: `feat/gate-melhorias` (frente 002)
**Created**: 2026-11-29
**Status**: Draft
**Input**: "P0 baseline de segredos (lista de achados aceitos, qg:allow na linha, falhar só em vazamento novo — ideia do gitleaks --baseline-path / gitleaks:allow, MIT). P0 achados próprios no code scanning do GitHub via SARIF (segredos e ratchet). P2 secret scan mais esperto: entropia e base64."

## User Scenarios & Testing

### User Story 1 - Baseline de segredos (Priority: P1)

Num repo com segredos falsos antigos (fixtures), o mantenedor aceita os achados atuais uma vez e o scan passa a falhar só em vazamento novo.

**Independent Test**: repo temporário com 1 achado; `qg secrets --all --update-baseline`; adicionar 2º achado; `qg secrets --all` falha só pelo novo.

**Acceptance Scenarios**:
1. **Given** achados existentes, **When** `secret-scan --all --update-baseline`, **Then** grava `.quality-gate/secrets-baseline.json` com uma impressão digital por achado (hash de regra + arquivo + conteúdo da linha normalizado; **nunca o segredo em claro**).
2. **Given** baseline e nenhum achado novo, **When** `secret-scan --all`, **Then** sai 0 e informa "N aceitos pelo baseline".
3. **Given** um achado novo, **Then** sai 1 listando só o novo.
4. **Given** a linha muda de número mas não de conteúdo, **Then** continua aceita.
5. **Given** um achado do baseline que sumiu, **Then** o relatório marca "obsoleto" (não falha).

### User Story 2 - Allow na própria linha (Priority: P1)

Um comentário `qg:allow` (opcional `qg:allow <motivo>`) na linha do achado o ignora em `--all`, `--diff` e `--history`.

**Acceptance Scenarios**:
1. **Given** `const k = "AKIA..." // qg:allow fixture`, **Then** não é achado.
2. **Given** `qg:allow` em outra linha, **Then** não afeta a linha do segredo.

### User Story 3 - SARIF (Priority: P1)

`secret-scan --sarif <arquivo>` e `quality-gate.js check --sarif <arquivo>` (ratchet) geram SARIF 2.1.0 válido; o workflow `quality-gate.yml` (e o template instalado em projetos) sobe com `github/codeql-action/upload-sarif` (pinado por SHA) quando o repo tem code scanning.

**Acceptance Scenarios**:
1. **Given** achados, **Then** o SARIF tem `runs[0].tool.driver.name = "qg-secrets"`, uma `rule` por tipo, `results` com `ruleId`, `level`, `locations[].physicalLocation.artifactLocation.uri` relativo e `region.startLine`, `partialFingerprints` igual à impressão do baseline. Nada de segredo em claro na mensagem (mascarar).
2. **Given** regressão do ratchet, **Then** o SARIF do ratchet tem um result por métrica/arquivo regredido (`qg-ratchet`).
3. **Given** zero achados, **Then** SARIF válido com `results: []`.
4. Upload no CI não quebra repo sem code scanning (`continue-on-error` ou condição documentada).

### User Story 4 - Detecção por entropia e base64 (Priority: P3)

Strings longas com alta entropia de Shannon em atribuições suspeitas (`secret|token|key|password|senha` = "...") e segredos conhecidos codificados em base64 viram achados de severidade menor, desligáveis na policy.

**Acceptance Scenarios**:
1. **Given** `apiToken = "q8Zx...40 chars aleatórios"`, **Then** achado `high-entropy` (warning).
2. **Given** um hash de lockfile/sha em `package-lock.json` ou um UUID, **Then** não é achado (lista de exclusões: lockfiles, `integrity`, hex de 40/64 de commits, UUID).
3. **Given** `Z2hwXy...` (base64 de um token `ghp_...`), **Then** achado da regra original com nota "base64".
4. `policy.secretScan.entropy: false` desliga.

### Edge Cases
- Arquivo binário/minificado: limite de tamanho de linha para entropia.
- Baseline corrompido: erro claro, código 2.
- Windows: caminhos no SARIF sempre com `/`.

## Requirements
- **FR-001**: baseline em `.quality-gate/secrets-baseline.json` (versionado), sem segredos.
- **FR-002**: `qg:allow` inline.
- **FR-003**: `--sarif` em segredos e ratchet; upload no workflow do gate e no template (`scripts/lib/workflow-templates.cjs`).
- **FR-004**: entropia + base64 com falso-positivo controlado e desligável.
- **FR-005**: `qg help secrets` e `qg help coverage` documentam; `qg secrets --update-baseline` funciona pelo `qg`.
- **FR-006**: implementação original (gitleaks é MIT: pode inspirar; trufflehog é AGPL: não copiar).

## Success Criteria
- **SC-001**: SARIF validado contra o esquema mínimo no teste (campos obrigatórios).
- **SC-002**: scan do próprio repo do gate continua passando (com baseline se precisar).
- **SC-003**: diff coverage ≥ 90%.

## Assumptions
- Arquivos desta frente: `scripts/secret-scan.cjs`, `scripts/quality-gate.js`, novo `scripts/lib/sarif.cjs`, `.github/workflows/quality-gate.yml`, `.github/workflows/secret-scan.yml`, `scripts/lib/workflow-templates.cjs` (só o trecho de upload), testes correspondentes.
