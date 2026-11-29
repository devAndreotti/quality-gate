# Implementation Plan: Código novo bloqueante e mutação incremental

**Branch**: `feat/gate-f003` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

## Summary

1. `new-code-findings.cjs` lê `ci.newCodeFindings` (`advisory` | `block`, padrão `advisory`) da policy; `block` (ou `--strict`) sai com 1 quando há achado em linha nova.
2. Novo `new-code-duplication.cjs`: roda o jscpd (ou lê `--report <json>`), mantém só os clones cujo trecho cruza linhas adicionadas no PR e usa o mesmo modo da policy. Sem jscpd no projeto: aviso e exit 0.
3. `stryker.pilot.config.mjs` com `incremental: true` e `incrementalFile` em `.quality-gate/reports/`; job `mutation` (advisory) no `quality-extras.yml` com `actions/cache` e `--mutate` limitado aos arquivos do piloto alterados no PR.

## Technical Context

**Language/Version**: Node 22+ (CI), Node 26 (PC). CommonJS, só stdlib.
**Primary Dependencies**: eslint, jscpd 5 (binário, JSON `duplicates[].firstFile/secondFile.{name,start,end}`), Stryker 10 (devDependencies já existentes).
**Testing**: `node:test`; spawn/readFile injetados; relatório jscpd fixture (sem rodar o jscpd nos testes).
**Constraints**: diff enorme usa `maxBuffer` 64 MB (padrão do script atual).

## Constitution Check

- I. PC = CI: o mesmo script roda no `qg` (comando descrito em `qg-changes.md`) e no workflow. OK.
- II. Gate novo nasce advisory; `block` só por opção na policy. OK.
- III. TDD com `node:test`, sem dependência nova. OK.
- IV. Saída 0/1/2, `--json`, textos pt-BR. Ajuda do `qg` fica em `qg-changes.md` (o `qg.cjs` é da frente 004). OK.
- V. Relatório do jscpd e estado do Stryker em `.quality-gate/reports/` (ignorado). OK.

## Project Structure

```text
scripts/new-code-findings.cjs           # + readNewCodeMode, modo da policy
scripts/new-code-findings.test.cjs
scripts/new-code-duplication.cjs        # novo
scripts/new-code-duplication.test.cjs   # novo
scripts/mutation-incremental.test.cjs   # novo (config do Stryker + workflow)
stryker.pilot.config.mjs
.github/workflows/quality-extras.yml
.quality-gate/policy.json               # ci.newCodeFindings: "advisory"
specs/003-codigo-novo-mutacao/qg-changes.md
```

## Complexity Tracking

| Exceção | Por quê | Alternativa rejeitada |
|---|---|---|
| `.quality-gate/policy.schema.json` não editado (fora da lista da spec): a mudança está em `qg-changes.md` | regra de arquivos por frente | editar o schema aqui e conflitar com outras frentes |
| `--mutate` = arquivos alterados ∩ `mutate` do piloto | o piloto só roda os testes desses dois arquivos; mutar outros só geraria sobreviventes falsos | mutar qualquer JS alterado |
| `pin` do `actions/cache` resolvido por `gh api` (consulta pública, só leitura) | o repo exige ação fixada por SHA e não havia cópia local | tag sem SHA |
