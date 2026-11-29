# Feature Specification: Windows de primeira classe

**Feature Branch**: `feat/gate-melhorias` (frente 001)
**Created**: 2026-11-29
**Status**: Draft
**Input**: "Windows de primeira classe: 6 testes só falham no Windows, o hook pre-push quebra no Windows (todo push foi com --no-verify), o typecheck falha por falta do @types/node; ambiente quebrado (Node 26 sem corepack quebra o yarn) com mensagem clara no doctor; hooks em paralelo só nos arquivos em stage (ideia do lefthook)."

## User Scenarios & Testing

### User Story 1 - Suíte verde no Windows (Priority: P1)

O mantenedor roda `node --test scripts/*.test.cjs` no Windows e tudo passa, como no CI Linux.

**Why this priority**: hoje 6 testes ficam vermelhos no Windows e viraram "falha conhecida", o que esconde regressão real.

**Independent Test**: rodar a suíte no Windows (Git Bash e PowerShell) e no CI Linux; 0 falhas nos dois.

**Acceptance Scenarios**:
1. **Given** Windows com Node 26, **When** roda a suíte, **Then** `fleet-github.e2e.test.cjs` (3 testes), o teste do hook pre-commit em `git-hooks.test.cjs`, `runEslint` e `writeEslintReport` passam.
2. **Given** uma correção que só faria passar no Windows, **When** roda no CI Linux, **Then** continua passando (nada de `skip` por plataforma sem motivo escrito no teste).

### User Story 2 - Hook pre-push que funciona no Windows (Priority: P1)

`git push` no Windows roda o gate pelo hook gerenciado e só bloqueia quando o gate reprova de verdade.

**Why this priority**: o gate não protege a máquina onde mais se programa.

**Independent Test**: instalar o hook (`node scripts/git-hooks.cjs install`) num repo de teste no Windows, dar push para um remoto local (bare) com o gate passando e com o gate falhando.

**Acceptance Scenarios**:
1. **Given** hook instalado no Windows e gate verde, **When** `git push`, **Then** o push acontece sem `--no-verify`.
2. **Given** gate vermelho, **When** `git push`, **Then** o push é recusado com a mensagem do gate.
3. **Given** um repo que usa `core.hooksPath` (husky), **When** instala o hook, **Then** ele vai para o diretório certo ou avisa claramente que o husky manda (nunca instala num lugar que o git ignora em silêncio).

### User Story 3 - Typecheck limpo (Priority: P2)

`npm run typecheck` passa.

**Acceptance Scenarios**:
1. **Given** o repo, **When** `npm run typecheck`, **Then** 0 erros (adicionar `@types/node` como devDependency do próprio gate; não vai para projetos).

### User Story 4 - Doctor aponta ambiente quebrado (Priority: P2)

`qg doctor` detecta quando o gerenciador de pacotes do projeto não roda (ex.: Node 26 sem corepack, `yarn` quebrado com `Cannot find module ...corepack/dist/yarn.js`) e diz como resolver (`corepack yarn`, instalar o corepack com `npm i -g corepack`, ou usar o shim).

**Acceptance Scenarios**:
1. **Given** `packageManager: yarn@4` no package.json e `yarn --version` falhando, **When** `qg doctor`, **Then** aparece um check ▲/✖ "gerenciador de pacotes" com a correção sugerida; com `--json` o check sai no JSON.
2. **Given** yarn funcionando, **Then** o check fica ✔.

### User Story 5 - Hook rápido: só arquivos em stage, em paralelo (Priority: P3)

Um modo `--staged` no `local-validate` (e o hook pre-commit opcional) roda lint/format/segredos só nos arquivos em stage, com os passos independentes em paralelo.

**Acceptance Scenarios**:
1. **Given** 2 arquivos em stage num repo grande, **When** `node scripts/local-validate.cjs --staged`, **Then** só esses arquivos são checados e os passos independentes rodam em paralelo (tempo total < soma dos passos, medido no teste com passos falsos).
2. **Given** nenhum arquivo em stage, **Then** sai 0 sem rodar nada.

### Edge Cases
- Caminhos com espaço e acentos no Windows (`D:\Work\...`).
- `sh` do Git for Windows ausente no PATH do processo do git.
- Fim de linha CRLF nos scripts de hook (o hook precisa ser LF).

## Requirements

- **FR-001**: a suíte inteira passa em Windows e Linux; nenhum teste pulado por plataforma sem comentário com o motivo.
- **FR-002**: o hook gerenciado funciona no Windows (Git for Windows) e respeita `core.hooksPath`.
- **FR-003**: `npm run typecheck` sem erros.
- **FR-004**: `doctor` ganha o check do gerenciador de pacotes (texto e JSON).
- **FR-005**: `local-validate --staged` com passos em paralelo; `qg help pr` documenta.
- **FR-006**: CHANGELOG e README atualizados pela frente (o integrador junta).

## Success Criteria
- **SC-001**: 0 falhas na suíte no Windows e no CI.
- **SC-002**: um push real no Windows passa pelo hook sem `--no-verify`.
- **SC-003**: diff coverage ≥ 90%.

## Assumptions
- Git for Windows instalado (o `sh` dele roda os hooks).
- Arquivos desta frente: `scripts/git-hooks.cjs`, testes que falham no Windows e seus scripts, `scripts/local-validate.cjs`, `scripts/doctor.cjs`, `package.json`/`package-lock.json`, `tsconfig.check.json`.
