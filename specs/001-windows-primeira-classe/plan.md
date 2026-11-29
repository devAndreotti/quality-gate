# Implementation Plan: Windows de primeira classe

**Branch**: `feat/gate-f001` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

## Summary

Diagnóstico das 6 falhas do Windows (rodadas no Windows 11, Node 26, Git Bash):

| Teste | Causa raiz | Bug real? | Correção |
|---|---|---|---|
| `fleet-github.e2e` (3) | o `gh` falso é um script sem extensão; no Windows o `execFileSync('gh')` só acha `.exe`/`.com` e roda o `gh.exe` real (sem permissão → "erro" em todos os repos) | não (o `gh` real é `.exe`) | `fleet-github.cjs` aceita `QG_GH` (caminho do gh; `.js/.cjs/.mjs` roda com o node atual); o e2e usa `QG_GH` nas duas plataformas |
| `git-hooks` pre-commit "executável" | NTFS não guarda bit de execução; o Git for Windows roda o hook pelo `sh` sem olhar o modo | não | assert do modo só fora do Windows, com o motivo escrito |
| `runEslint` | `spawnSync('npx')` sem shell dá ENOENT no Windows (`npx` é `npx.cmd`) | **sim**: `new-code-findings` nunca rodou no Windows | resolve o bin do eslint do projeto (`resolveEslintBin` de `check-syntax.cjs`) e roda com `process.execPath`; sem eslint local, mantém `npx` |
| `writeEslintReport` | o ESLint grava `filePath` com `\`; o teste compara com `endsWith('scripts/bad.cjs')` | não (formato do ESLint) | teste normaliza as barras |

Hook pre-push: o script do hook roda no Windows (testado com remoto bare). O que fazia todo push precisar de `--no-verify` neste repo: `local-validate --profile=pr` reprova em `quality-gate-check` porque o `package.json` do gate não tem script `test` e o coverage nunca é gerado localmente (e, antes disso, as 6 falhas acima). Correção: script `test` que roda a suíte com lcov + `test-coverage-ci.cjs`. Além disso, `getGitHooksDir` passa a respeitar `core.hooksPath` (via `git rev-parse --git-path hooks`) e recusa instalar em diretório do husky com mensagem clara.

US3: `@types/node` como devDependency + `"types": ["node"]`. US4: check "Gerenciador de pacotes" no doctor (roda `<pm> --version` com exec injetável). US5: `--staged` no local-validate com passos em paralelo (spawn assíncrono).

## Technical Context

Node 22+ (CI) / 26 (PC), só stdlib, `node:test`. CLI. Windows + Linux.

## Constitution Check

- I (PC = CI): é o objetivo da frente. ✔
- II (ratchet): check novo do doctor é ▲ (aviso), não bloqueia. ✔
- III (teste primeiro, sem dep de runtime): `@types/node` é só dev, não vai para projetos. ✔
- IV (CLI): `qg help pr` documenta `--staged` (mudança em `qg.cjs` vai para `qg-changes.md`). ✔
- V: nada pessoal nos scripts. ✔

## Complexity Tracking

| Exceção | Motivo |
|---|---|
| `QG_GH` em produção só para o e2e | no Windows não existe executável sem shell que não seja PE; a variável também serve a quem tem o `gh` fora do PATH |
| assert de modo pulado no Windows | NTFS não tem bit de execução; comentário no teste |
