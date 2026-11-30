# Implementation Plan: Init interativo, agentes de IA e dependabot opcional

**Branch**: `feat/guia-e-sem-funding` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

## Summary

O `init.cjs` ganha `--dependabot`/`--no-dependabot`, `--agents` e `--yes`. O dependabot deixa de ser
a cópia crua do arquivo do gate e passa a vir do `dependabotContent` do `bootstrap-repo.cjs`
(exportado e estendido para `uv`). Os agentes viram uma lista em `policy.install.agents` que decide
o que copiar: `.codex/skills/babysit-pr/`, a mesma skill em `.claude/skills/babysit-pr/` e um bloco
delimitado no `.github/copilot-instructions.md`. Um assistente novo (`scripts/lib/init-wizard.cjs`)
monta as opções por perguntas e reaproveita o `runInit` com `dryRun` para mostrar o plano.

## Decisões

| Tema | Decisão |
|---|---|
| Dependabot | `install.dependabot` = flag ?? policy ?? (`personal`). Escreve só se o arquivo faltar, nos dois modos. `bootstrap.dependabot.enabled` acompanha o valor, para o `setup.js` não criar por conta própria. `.github/dependabot.yml` do gate entra no SKIP |
| Ecossistemas | `npm` com `package.json` (npm, yarn e pnpm usam o mesmo ecossistema no Dependabot), `uv` no diretório do `pyproject.toml` (`/` ou `/pipeline`), `github-actions` sempre |
| Agentes | `install.agents` = `--agents` ?? policy ?? (personal: `claude,codex`; company: `[]`). `--skip-codex` tira `codex` da lista e avisa. Nome desconhecido = erro |
| `.claude/` | Cópia dos arquivos de `.codex/skills/babysit-pr/` com o caminho trocado; entram no manifesto como arquivos do gate (atualizados na reexecução, conflito sem `--force`) |
| Copilot | Bloco = conteúdo de `.github/copilot-instructions.md` do gate entre os marcadores. Fora do manifesto (o arquivo é do projeto). Preserva CRLF. O arquivo do gate entra no SKIP |
| Agente removido | Arquivos do manifesto que saíram da lista de cópia e ainda existem: ficam no manifesto, sem atualizar, com aviso (generalização da regra dos experimentais). Bloco do copilot fica e o init avisa |
| Assistente | Liga com `stdin.isTTY && stdout.isTTY`, sem flag de escolha e sem `--yes`/`--json`/`--dry-run`. Leitura por fila de linhas sobre `readline` (respostas enfileiradas antes da pergunta não se perdem nos testes). EOF = cancelar |
| Plano | `runInit({ ...escolhas, dryRun: true })` impresso pelo mesmo `printResult` (agora com `write` injetável) |
| doctor | `requiredFiles` respeita `install.dependabot === false` e `install.agents` (sem codex não exige `.codex/`, sem copilot não exige `copilot-instructions.md`); o tamanho da skill olha `.codex` ou `.claude` |

## Technical Context

**Language/Version**: Node 22+ (CommonJS)
**Primary Dependencies**: só stdlib (`readline`)
**Testing**: `node:test`, `PassThrough` como stdin/stdout
**Target Platform**: Windows, Linux, runner do CI
**Project Type**: CLI

## Constitution Check

- I (PC = CI): fora de TTY nada muda; CI e agentes seguem não interativos. OK.
- II (ratchet): nenhuma régua nova. OK.
- III (teste primeiro, sem dependência): testes antes; `readline` é stdlib. OK.
- IV (CLI única): flags novas no `qg help init`; textos em pt-BR; erro de uso sai com 1 como os outros erros do init. OK.
- V (nada pessoal em cliente): company continua com `agents: []` e sem dependabot por padrão. OK.

## Project Structure

```text
scripts/init.cjs                 # flags, agentes, dependabot, assistente no main
scripts/lib/init-wizard.cjs      # novo: perguntas, detecção, confirmação
scripts/bootstrap-repo.cjs       # exporta dependabotContent; uv
scripts/doctor.cjs               # arquivos exigidos por install.agents/dependabot
scripts/qg.cjs                   # ajuda do init
.quality-gate/policy.schema.json # install.agents, install.dependabot
scripts/init-agents.test.cjs     # novo: US1, US2, US3
```

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| `lib/policy.cjs` não muda | o validador não olha `install`; o schema cobre os campos novos | duplicar a validação do schema no código |
