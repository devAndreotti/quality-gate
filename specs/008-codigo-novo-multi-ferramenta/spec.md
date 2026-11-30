# Feature Specification: Achados de código novo com várias ferramentas

**Feature Branch**: `feat/gaps-g2`
**Created**: 2026-11-29
**Status**: Draft
**Input**: Gap G2 (GAP-889CCB) da auditoria competitiva: "Achados de código novo só ESLint `.js`" (`new-code-findings.cjs:18`, `:109`). Referência de ideias: reviewdog (filtro `added`, entrada SARIF; MIT, sem copiar código) e diff-cover (ruff).

## User Scenarios & Testing

### User Story 1 - TypeScript e JSX no ESLint (Priority: P1)

O `qg newcode` passa a mandar ao ESLint os `.js`, `.cjs`, `.mjs`, `.jsx`, `.ts`, `.tsx`, `.mts` e `.cts` alterados. Quem decide o que é lintado é a config do projeto: arquivo fora dela aparece como "Não analisado (fora da config do ESLint)", nunca como zero achados escondido.

**Acceptance Scenarios**:
1. **Given** um `.ts` alterado com achado em linha nova, **Then** o achado é listado com a ferramenta `eslint`.
2. **Given** um `.tsx` que a config do projeto não cobre, **Then** ele aparece em "Não analisado".

### User Story 2 - Ruff em projetos Python (Priority: P1)

Com `.py` alterado, o script roda `ruff check --output-format json --no-fix --force-exclude` só nesses arquivos e filtra para as linhas adicionadas. Ordem de busca do ruff:
1. binário do venv do projeto (`.venv/` ou `venv/`, `bin/ruff` ou `Scripts/ruff.exe`); o `.venv` que o `uv sync` cria entra aqui;
2. se o projeto configura o ruff (`pyproject.toml` que cita `ruff`, `ruff.toml` ou `.ruff.toml`): `ruff` do PATH (inclusive `uv tool install ruff`).

O script não usa `uv run`: ele cria `.venv` no projeto como efeito colateral (visto no teste real).

Sem ruff, pula com aviso e não falha. Ruff que roda e sai com erro (exit 2) é erro (exit 2), como o ESLint.

**Acceptance Scenarios**:
1. **Given** JSON do ruff com achados em linha nova e antiga, **Then** só o da linha nova é listado, com a ferramenta `ruff`.
2. **Given** `.py` alterado e nenhum ruff, **Then** o relatório diz "ruff: pulado" com o motivo e o exit continua 0.

### User Story 3 - SARIF de qualquer ferramenta (Priority: P1)

`--sarif <arquivo>` (repetível) lê um SARIF 2.1.0 (Semgrep, CodeQL, golangci-lint etc.) e filtra os `results` para as linhas adicionadas pelo PR. O nome da ferramenta vem de `runs[].tool.driver.name`. O caminho do arquivo (`artifactLocation.uri`) vira caminho relativo ao repo com `/`: aceita relativo, `file:///` (inclusive `file:///C:/...`) e `\` do Windows. O `--sarif` é resolvido a partir da raiz do repo.

**Acceptance Scenarios**:
1. **Given** um SARIF com results em linha nova e antiga, **Then** só o da linha nova é listado.
2. **Given** uri `file:///C:/repo/src/a.go` com raiz `C:\repo`, **Then** o arquivo é `src/a.go`.
3. **Given** SARIF ausente ou JSON inválido, **Then** sai com 2.

### User Story 4 - Saída unificada (Priority: P1)

Texto e `--json` trazem a ferramenta em cada achado (`tool`) e um resumo por ferramenta (`tools`: arquivos, `ok` ou `skipped` e motivo). `ci.newCodeFindings` (advisory|block) e `--strict` continuam iguais e valem para os achados de todas as ferramentas.

## Requirements

- **FR-001**: extensões do ESLint: `.js .cjs .mjs .jsx .ts .tsx .mts .cts`.
- **FR-002**: ruff opcional, só nos `.py` alterados; ausência = aviso.
- **FR-003**: `--sarif <arquivo>` e `--sarif=<arquivo>`, repetível.
- **FR-004**: cada achado tem `tool`, `file`, `line`, `column` (quando houver), `ruleId`, `message`.
- **FR-005**: nenhuma dependência nova; ruff e SARIF entram por fixture nos testes (exec injetado).

## Success Criteria

- Testes com fixtures: ts, ruff JSON, SARIF com linhas novas e antigas, caminho Windows, ferramenta ausente.
- Diff coverage ≥ 90% contra `feat/gaps-base`.
