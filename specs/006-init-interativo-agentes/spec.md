# Feature Specification: Init interativo, agentes de IA e dependabot opcional

**Feature Branch**: `feat/guia-e-sem-funding` (PR #116)
**Created**: 2026-11-29
**Status**: Draft
**Input**: "Dependabot opcional nos dois modos (`--dependabot`/`--no-dependabot`, gerado para o projeto, nunca a cópia crua do gate). `--agents claude,codex,copilot|none` no lugar do `--skip-codex`. Num TTY e sem flags de escolha, o init vira um assistente que mostra o que detectou, pergunta modo, branches, agentes, dependabot, Sonar, proteção da branch e experimentais, mostra o plano e pede confirmação."

## User Scenarios & Testing

### User Story 1 - Dependabot opcional nos dois modos (Priority: P1)

Hoje só o personal cria `.github/dependabot.yml` (cópia crua do arquivo do gate, se faltar). Passa a existir `--dependabot` / `--no-dependabot`, gravado em `policy.install.dependabot`, com padrão ligado no personal e desligado no company. O conteúdo vem do gerador do `bootstrap-repo.cjs` (`dependabotContent`): `npm` quando há `package.json` (vale para npm, yarn e pnpm), `uv` quando há `pyproject.toml` (raiz ou `pipeline/`) e sempre `github-actions`.

**Independent Test**: projeto temporário Node com `yarn.lock` e projeto python-uv; `init` com e sem a flag nos dois modos; ler o arquivo gerado.

**Acceptance Scenarios**:
1. **Given** personal sem flag, **Then** cria `.github/dependabot.yml` gerado para o projeto e grava `install.dependabot = true`.
2. **Given** company sem flag, **Then** não cria; com `--dependabot`, cria.
3. **Given** `--no-dependabot` no personal, **Then** não cria e desliga `bootstrap.dependabot` (o `setup.js` também não cria).
4. **Given** arquivo já existente, **Then** nunca sobrescreve (nem com `--force`).
5. **Given** python-uv em `pipeline/`, **Then** o arquivo tem `uv` em `/pipeline` e não tem `npm`.

### User Story 2 - `--agents` (Priority: P1)

`--agents claude,codex,copilot|none`, gravado em `policy.install.agents`, substitui o `--skip-codex`. Padrão: personal = `claude,codex`; company = `none`.

- claude: `.claude/skills/babysit-pr/` (mesmo conteúdo de `.codex/skills/babysit-pr/`).
- codex: `.codex/skills/babysit-pr/`.
- copilot: bloco do gate em `.github/copilot-instructions.md` entre `<!-- quality-gate:start -->` e `<!-- quality-gate:end -->`, idempotente. Sem arquivo, cria só com o bloco; com arquivo, troca só o bloco e preserva o resto (e o fim de linha).

**Acceptance Scenarios**:
1. **Given** `--agents claude,copilot`, **Then** instala `.claude/skills/babysit-pr/` e o bloco do copilot, e não instala `.codex/`.
2. **Given** `copilot-instructions.md` do projeto, **When** o init roda duas vezes, **Then** o texto do projeto fica intacto e há um único bloco.
3. **Given** `--skip-codex`, **Then** tira o codex da lista e avisa que a flag está depreciada.
4. **Given** reexecução sem um agente que estava na lista, **Then** os arquivos dele ficam como estão (não apaga, não atualiza) e o init avisa.
5. **Given** `--agents foo`, **Then** erro de uso.
6. **Given** personal sem copilot, **Then** o `copilot-instructions.md` cru do gate não é mais copiado.

### User Story 3 - Init interativo e explicativo (Priority: P2)

Num TTY (stdin e stdout), sem flags de escolha e sem `--yes`/`--json`/`--dry-run`, o init vira um assistente: mostra o que detectou (stack, gerenciador de pacotes, branch, remoto), pergunta em ordem (modo, branches, agentes, dependabot, SonarCloud e proteção da branch só no personal, experimentais), com uma linha de explicação e o padrão pré-selecionado em cada uma, mostra o plano (o mesmo do `--dry-run`) e pede `Confirmar? [s/N]`.

**Acceptance Scenarios**:
1. **Given** só Enter em tudo e `s` na confirmação, **Then** instala com os padrões do company.
2. **Given** personal com Sonar (org digitada), **Then** grava `install.sonar` e `sonarOrg`.
3. **Given** `n` (ou Enter) na confirmação, **Then** nada é gravado.
4. **Given** stdin que não é TTY, ou qualquer flag de escolha, ou `--yes`, **Then** nenhuma pergunta: comportamento atual.

### Edge Cases
- stdin fecha no meio do assistente: cancela sem gravar.
- Resposta inválida: repete a pergunta.
- `NO_COLOR`: assistente sem cores.

## Requirements
- **FR-001**: `--dependabot`/`--no-dependabot`, `install.dependabot`, create-only, conteúdo gerado.
- **FR-002**: `--agents`, `install.agents`, `.claude/`, bloco do copilot, `--skip-codex` depreciado, agente removido não é apagado.
- **FR-003**: assistente com stdin/stdout injetáveis, sem dependência nova (`readline` + `lib/console-ui.cjs`).
- **FR-004**: schema da policy, `qg help init`, README, README.en e CHANGELOG atualizados. `docs/guia.html` fica com o mantenedor.

## Success Criteria
- **SC-001**: testes dos fluxos do assistente (aceitar tudo, personal com Sonar, cancelar, não-TTY).
- **SC-002**: suíte inteira verde; diff coverage ≥ 90%.
- **SC-003**: ponta a ponta num projeto Node + yarn com `--mode personal --agents claude,copilot --dependabot --skip-github --yes`.

## Assumptions
- Flags de escolha (desligam o assistente): `--mode`, `--branches`, `--agents`, `--skip-codex`, `--dependabot`, `--no-dependabot`, `--sonar`, `--sonar-org`, `--skip-github`, `--with-experimental`.
- `--yes` só desliga o assistente; o resto segue os padrões e a policy gravada.
- Cancelar o assistente sai com código 0 (escolha do usuário, não erro).
