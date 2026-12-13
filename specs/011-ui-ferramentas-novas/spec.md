# Feature Specification: Ferramentas novas nas telas do qg

**Feature Branch**: `feat/qg-ui-ferramentas`
**Created**: 2026-11-30
**Status**: Draft
**Input**: o PR #118 trouxe diff coverage com Cobertura XML (007), código novo com ESLint/ruff/SARIF (008), 73 regras de segredo e `--verify` (009) e regras de PR (010). As telas (menu, help, painel no terminal, TUI em Ink, HTML, `qg pr`, doctor) ainda não mostram nada disso.

## User Scenarios & Testing

### US1 - Ver o resultado das ferramentas no painel (P1)

Quem roda `qg diff`, `qg newcode`, `qg secrets` ou `qg rules` vê o último resultado de cada um no `qg dashboard`, no TUI em Ink e no `qg html`, sem rodar nada de novo.

**Acceptance Scenarios**:

1. **Given** um `qg diff` com LCOV e Cobertura, **When** abro o painel, **Then** vejo o percentual, os relatórios lidos com o formato de cada um e o resultado por linguagem.
2. **Given** um `qg newcode` com ruff ausente, **When** abro o painel, **Then** vejo os achados por ferramenta e "ruff: pulado — <motivo>".
3. **Given** um `qg secrets --verify` com uma credencial ativa, **When** abro o painel, **Then** vejo o número de regras ativas, a contagem ativo/inativo/não verificado e o ativo em vermelho com "revogue agora". Sem `--verify`, nenhuma linha de verificação aparece.
4. **Given** um `qg rules`, **When** abro o painel, **Then** vejo quantas regras, quantas violadas (fail/warn) e quantas puladas; sem regras, SKIPPED.
5. **Given** nenhum relatório, **Then** cada ferramenta mostra "rode qg <comando>".

### US2 - `qg pr` roda as regras de PR (P2)

O perfil pr do `local-validate` ganha o passo `pr-rules` (SKIPPED sem regras) e grava o JSON das regras e dos segredos para o painel.

### US3 - Menu, help e doctor (P2)

O menu mostra no cabeçalho a ferramenta que falhou ou avisou; a ajuda cita os relatórios gravados; o doctor mostra regras de segredo, regras de PR e formatos de cobertura encontrados.

## Requirements

- **FR-001**: `qg diff`, `qg newcode`, `qg secrets` e `qg rules` aceitam `--report <arquivo>` e gravam o mesmo JSON do `--json`; o `qg` passa `.quality-gate/reports/<ferramenta>.json` por padrão.
- **FR-002**: o JSON do diff coverage traz `coverageReports` (arquivo e formato) e `byLanguage` (JS/TS e Python).
- **FR-003**: o JSON do secret-scan traz `rulesCount` e, só com `--verify`, `verification` (ativo, inativo, não verificado).
- **FR-004**: um único resumo (`toolSummaries`) alimenta o texto, o Ink e o HTML.
- **FR-005**: nenhum segredo entra no painel (o preview já vem mascarado do scanner).

## Fora de escopo

- `pr-comment.js`: roda em outro job do workflow e não recebe os relatórios; exigiria artefato entre jobs.
