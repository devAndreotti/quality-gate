# Feature Specification: Instalador único e núcleo x experimental

**Feature Branch**: `feat/gate-melhorias` (frente 005)
**Created**: 2026-11-29
**Status**: Draft
**Input**: "Dois instaladores para a mesma coisa: QualityGate.ps1 (1.209 linhas) com setup.js (modo pessoal com Sonar) e init.cjs (modo empresa). Juntar no qg init --mode personal|company acaba com o qg-init, qg-fix e qg-hook no PowerShell e com o assistente próprio do zsh. Tamanho do projeto: 48 scripts, alguns de uso raro (ai-evals-gate, ast-graph, boundary-gate, eval-sample): marcar núcleo x experimental e tirar do init o que nenhum projeto usa."

## User Scenarios & Testing

### User Story 1 - qg init --mode personal (Priority: P1)

`qg init --mode personal` faz em Node o que o `QualityGate.ps1 -Init` faz hoje (copiar arquivos, workflow com Sonar quando configurado, `setup.js` para branch protection/ruleset com `--skip-github`, baseline, `.gitignore`), sem PowerShell, em Windows e Linux.

**Independent Test**: repo temporário Node e python-uv; `qg init --mode personal --dry-run` e real com `--skip-github`; comparar a lista de arquivos com a do modo atual do PowerShell (inventário escrito no plan).

**Acceptance Scenarios**:
1. **Given** projeto Node, **When** `qg init --mode personal --skip-github`, **Then** instala o mesmo conjunto que o `-Init` do PowerShell instalaria (menos o que for marcado experimental), grava `policy.install.mode = "personal"` e o manifesto.
2. **Given** `--sonar` com org/projeto, **Then** grava `sonar-project.properties` e o job Sonar; sem `--sonar`, nada de Sonar.
3. **Given** `--mode company` (padrão atual), **Then** comportamento idêntico ao de hoje (testes existentes continuam verdes).
4. **Given** reexecução, **Then** idempotente (só atualiza o que é do gate; não sobrescreve arquivo do projeto sem `--force`).

### User Story 2 - qg fix e qg hook (Priority: P2)

`qg fix` (= `local-validate --fix`) e `qg hook install|uninstall|status` existem no CLI Node; o `QualityGate.ps1` passa a delegar `-Init`, `-Fix` e `-Hook` para o `qg.cjs` (mantendo os parâmetros antigos funcionando) e imprime uma linha dizendo o comando novo.

**Acceptance Scenarios**:
1. **Given** `QualityGate.ps1 -Fix`, **Then** roda `node scripts/qg.cjs fix` e avisa "use qg fix".
2. **Given** `qg hook status`, **Then** mostra se o hook gerenciado está instalado e onde (respeitando `core.hooksPath`).
3. Um bug real corrigido: `QualityGate.ps1 help` (ou qualquer posicional desconhecido) NÃO pode cair em `-Hook help` e instalar hook; deve mostrar a ajuda.

### User Story 3 - Núcleo x experimental (Priority: P2)

Um manifesto (`scripts/lib/catalog.cjs` ou JSON) classifica cada script como `core` ou `experimental`; o `init` copia só `core` por padrão e `--with-experimental` (ou `policy.install.experimental: true`) inclui o resto; o README tem a tabela.

**Acceptance Scenarios**:
1. **Given** o catálogo, **Then** todo `scripts/*.cjs|js` (exceto testes) está classificado — teste falha se aparecer script novo sem classificação.
2. **Given** `init` padrão, **Then** `ai-evals-gate.cjs`, `ast-graph.cjs`, `boundary-gate.cjs`, `eval-sample.cjs` (e o que o plan justificar) não são copiados; workflows instalados não referenciam scripts não copiados.
3. **Given** projeto que já tinha experimental instalado, **Then** o init não apaga (só para de atualizar) e avisa.

### Edge Cases
- Windows sem PowerShell 7: tudo funciona via Node.
- `setup.js` precisa de token do GitHub: sem token, pula a etapa remota com aviso (não falha).

## Requirements
- **FR-001**: `init --mode personal|company` no Node, com paridade documentada.
- **FR-002**: `qg fix`, `qg hook`, PowerShell delegando e o bug do posicional corrigido.
- **FR-003**: catálogo core/experimental com teste de completude; init respeita.
- **FR-004**: README (tabela de scripts, modos do init) e `qg help init|fix|hook`.
- **FR-005**: o assistente zsh (`linux-layer/config/aliases.zsh` no repo Scriply) NÃO é desta frente — registrar em `specs/005-instalador-unico-poda/scriply-followup.md` o que mudar lá.

## Success Criteria
- **SC-001**: testes de paridade personal (lista de arquivos) e de idempotência.
- **SC-002**: testes existentes do init company inalterados e verdes.
- **SC-003**: diff coverage ≥ 90%.

## Assumptions
- Arquivos desta frente: `scripts/init.cjs`, `scripts/configure-project.cjs`, `scripts/setup.js`, `scripts/QualityGate.ps1`, novo `scripts/lib/catalog.cjs`, testes. Mudanças necessárias no `qg.cjs` (comandos fix/hook, `--mode`) ficam em `specs/005-instalador-unico-poda/qg-changes.md` para o integrador aplicar, junto com o que a frente 004 fizer no `qg.cjs`.
