# Implementation Plan: Achados de código novo com várias ferramentas

**Branch**: `feat/gaps-g2` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

## Summary

Cada ferramenta vira uma lista de itens `{ tool, file, line, column, ruleId, message }` e um único filtro
(`filterToAddedLines`) separa linhas novas de antigas usando o `parseAddedLines` que já existe.
ESLint e ruff rodam pelo `spawn` injetado; o SARIF é lido por `readSarifFindings` em `scripts/lib/sarif.cjs`.

## Decisões

| Tema | Decisão |
|---|---|
| Extensões ESLint | Regex `\.(?:[cm]?[jt]s\|[jt]sx)$`. A config do projeto decide; "File ignored" sem linha continua indo para `notAnalyzedFiles` |
| Ruff | `ruff check --output-format json --no-fix --force-exclude <py>`. `--force-exclude` faz o `exclude` da config valer para caminho explícito. Exit 0/1 = ok; ENOENT ou "Failed to spawn" do uv = próximo candidato; outro exit = erro |
| Ruff configurado | `pyproject.toml` com a palavra `ruff`, `ruff.toml` ou `.ruff.toml`. Sem config, só o binário do venv é usado (ruff global com regras padrão não é a regra do projeto) |
| SARIF | `runs[].results[]`, primeira `physicalLocation`. Result sem `startLine` conta como antigo (não dá para saber se é linha nova). `uriBaseId`/`originalUriBaseIds` não são resolvidos: uri relativa = relativa à raiz do repo (o que Semgrep, CodeQL e golangci-lint emitem) |
| Caminhos | `toRepoPath` sem `path.relative`: troca `\` por `/`, tira `file://`, a `/` antes de letra de drive e o prefixo da raiz (sem diferenciar maiúsculas). Assim um SARIF gerado no Windows funciona no Linux e vice-versa |
| Saída | `findings[].tool`; `tools[]` com `{ tool, files, status, reason? }`; `analyzedFiles` continua (arquivos mandados a ESLint e ruff) |

## Technical Context

Node 22+ (CommonJS), só stdlib. Arquivos: `scripts/new-code-findings.cjs`, `scripts/new-code-findings.test.cjs`, `scripts/lib/sarif.cjs`, `scripts/sarif.test.cjs` (se existir; senão os testes do SARIF ficam no teste do new-code-findings).

## Complexity Tracking

Nenhuma exceção à constituição.
