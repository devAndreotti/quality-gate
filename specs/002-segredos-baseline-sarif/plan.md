# Implementation Plan: Segredos com baseline, allow inline, SARIF e entropia

**Branch**: `feat/gate-f002` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

## Summary

Estender `scripts/secret-scan.cjs` com (1) baseline de achados aceitos por impressão digital
(sha256 de regra + arquivo relativo + hash da linha normalizada; o valor nunca sai do processo),
(2) supressão `qg:allow [motivo]` em comentário no fim da linha, (3) `--sarif <arquivo>` via
nova lib `scripts/lib/sarif.cjs`, reaproveitada por `scripts/quality-gate.js check --sarif`, e
(4) detecção advisory de alta entropia e de tokens conhecidos em base64. Upload com
`github/codeql-action/upload-sarif` pinado por SHA no workflow do gate, no `secret-scan.yml` e no
template de workflow Node/Python instalado em projetos.

## Technical Context

**Language/Version**: Node 22+ (CI), Node 26 (PC); CommonJS.
**Primary Dependencies**: só stdlib (`node:crypto`, `node:fs`, `node:path`).
**Storage**: `.quality-gate/secrets-baseline.json` (versionado); SARIF em `.quality-gate/reports/` (ignorado).
**Testing**: `node:test` em `scripts/secret-scan.test.cjs`, `scripts/quality-gate.test.cjs`, `scripts/lib-sarif.test.cjs`, `scripts/init.test.cjs` (template).
**Target Platform**: Windows, Linux, GitHub Actions.
**Constraints**: nada de segredo em claro no baseline, no SARIF nem na saída; caminhos com `/`.

## Design

- Impressão: `sha256("qg-secret/v1\0" + regra + "\0" + arquivo + "\0" + sha256(linha normalizada))`, 32 hex.
  `scanText` só devolve `lineHash` (hash da linha), nunca o texto. Número de linha fora da conta (AC 1.4).
- Baseline: `{ version: 1, findings: [{ fingerprint, id, file }] }`. Conjunto (não multiconjunto).
  Aplica em `--all`, `--diff` e `--history`; "obsoleto" só em `--all` (os outros modos veem uma fatia).
  `--update-baseline` só com `--all`. JSON inválido ou formato errado: status `error`, saída 2.
- `qg:allow`: só depois de `//`, `#`, `/*` ou `<!--`, motivo sem aspas até o fim da linha (string literal não suprime).
- Severidade: regras clássicas = `error` (reprovam); `high-entropy` e base64 = `warning` (advisory, Princípio II).
- Entropia: atribuição `*secret|token|key|password|passwd|pwd|senha* = "valor"`, valor 20–200 chars só
  `[A-Za-z0-9+/=_-]`, letras e dígitos, Shannon ≥ 4.0; exclui UUID, hex 32/40/64, `sha*-` (integrity),
  lockfiles e linhas > 1000 chars. Base64: token ≥ 24 chars que decodifica para ASCII imprimível e casa uma regra.
  `policy.secretScan.entropy: false` (lido direto do `policy.json`) desliga os dois.
- SARIF 2.1.0: `buildSarif({ tool, rules, results })`; `results[]` com `ruleId`, `level`, `message.text`,
  `locations[0].physicalLocation.artifactLocation.uri` relativo com `/` e `region.startLine`,
  `partialFingerprints`. Ratchet: um result por falha (`qg-ratchet`), localizado em `scripts/baseline.json`.
- CI: passo de upload com `if: always() && hashFiles(...) != ''` e `continue-on-error: true` (repo sem code
  scanning ou PR de fork não quebra); job ganha `security-events: write`.

## Constitution Check

- I (PC = CI): mesmo script e flags; `qg secrets --update-baseline` passa pelo `qg` (args repassados). OK
- II (ratchet): baseline explícito; entropia/base64 nascem advisory. OK
- III (teste primeiro, sem dependência): TDD com `node:test`, só stdlib; gitleaks só como ideia, nada do trufflehog. OK
- IV (CLI): saída 0/1/2, JSON e SARIF; textos pt-BR; ajuda do `qg` via qg-changes. OK
- V (nada pessoal): SARIF em `.quality-gate/reports/`; baseline sem segredo. OK

## Project Structure

```text
scripts/secret-scan.cjs          # baseline, qg:allow, entropia, --sarif
scripts/lib/sarif.cjs            # novo: SARIF 2.1.0 compartilhado
scripts/quality-gate.js          # check --sarif
scripts/lib/workflow-templates.cjs  # só os passos de upload
.github/workflows/quality-gate.yml, .github/workflows/secret-scan.yml
specs/002-segredos-baseline-sarif/qg-changes.md, docs-changes.md  # mudanças para o integrador
```

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| `policy.secretScan` lido sem passar pelo `lib/policy.cjs` | schema/validação são de outra frente | editar `policy.cjs`/schema fora do escopo; descrito em qg-changes.md |
