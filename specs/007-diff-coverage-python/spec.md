# Feature Specification: Diff coverage em Python (Cobertura XML)

**Feature Branch**: `feat/gaps-g1`
**Created**: 2026-11-29
**Status**: Draft
**Input**: Gap G1 da auditoria competitiva (GAP-E06548, valor 84): "Diff coverage sem Python. `lib/diff-coverage.cjs:103` só aceita JS/TS e só lê LCOV; `workflow-templates.cjs:133` já gera `coverage.xml`." Referência de ideia: o `XmlCoverageReporter` do diff-cover (Apache-2.0), sem copiar código.

## User Scenarios & Testing

### User Story 1 - Linhas novas de Python entram no gate (Priority: P1)

Num projeto Python (ou misto JS + Python), `qg diff` passa a exigir cobertura nas linhas novas de `.py`, lendo o `coverage.xml` (Cobertura) que o pytest-cov já gera.

**Independent Test**: diff com `src/pkg/mod.py` e um `coverage.xml` real do coverage.py; o gate conta as linhas com `hits`.

**Acceptance Scenarios**:
1. **Given** `coverage.xml` com `<source>` absoluto e `filename` relativo por classe, **When** o diff altera `src/pkg/mod.py`, **Then** casa o arquivo e conta coberto/descoberto pelos `hits`.
2. **Given** `<source>` diferente da raiz (ex.: `/runner/work/r/r/pipeline/src`), **Then** casa com `pipeline/src/pkg/mod.py` do diff.
3. **Given** um projeto misto com `coverage/lcov.info` e `coverage.xml`, **Then** os dois relatórios são lidos e somados.
4. **Given** testes Python (`test_*.py`, `*_test.py`, `tests/`, `conftest.py`) ou `.venv/`, `venv/`, `__pycache__/` no diff, **Then** ficam fora do gate.

### User Story 2 - Formato detectado sozinho ou explícito (Priority: P1)

Sem opção, o gate procura, na ordem, `coverage/lcov.info`, `coverage.xml`, `coverage/coverage.xml` (onde o workflow Python gerado grava) e `coverage/cobertura-coverage.xml`, e lê todos os que existirem. `--coverage <arquivo>` (repetível) escolhe o arquivo; `--lcov` continua como sinônimo.

**Acceptance Scenarios**:
1. **Given** `--coverage out/cov.xml`, **Then** lê só esse arquivo.
2. **Given** um arquivo que não é LCOV nem Cobertura, **Then** erro claro e saída 2.
3. **Given** nenhum relatório, **Then** erro e saída 1, como hoje.
4. **Given** só `coverage/lcov.info`, **Then** o resultado é igual ao de hoje.

### Edge Cases
- `<class>` sem `<line>` ou autofechado: sem linhas.
- A mesma linha em `<methods>` e em `<lines>`: vale o maior `hits`.
- Entidades XML (`&amp;`) em `filename` e `source`; aspas simples ou duplas nos atributos.
- Barras invertidas (relatório gerado no Windows).
- Arquivo vazio: tratado como LCOV vazio (comportamento atual).

## Requirements
- **FR-001**: parser Cobertura próprio, sem dependência nova (`sources`, caminhos relativos, `filename` por classe, linhas com `hits`).
- **FR-002**: detecção de formato pelo conteúdo; detecção de arquivo pelos caminhos padrão; `--coverage` explícito.
- **FR-003**: `.py` no padrão de código fonte, com as exclusões de teste e ambiente acima.
- **FR-004**: formato desconhecido sai com código 2.
- **FR-005**: comportamento LCOV intacto.

## Success Criteria
- **SC-001**: testes com fixture Cobertura real, projeto misto, teste Python excluído, `sources` fora da raiz, formato desconhecido e LCOV de hoje.
- **SC-002**: suíte verde; diff coverage ≥ 90% contra `feat/gaps-base`.

## Assumptions
- O workflow Python gerado não chama o diff coverage hoje (nem o Node); o `qg diff` local acha o `coverage/coverage.xml` sozinho, então o template não muda.
