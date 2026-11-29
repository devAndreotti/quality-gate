# Implementation Plan: Instalador único e núcleo x experimental

**Branch**: `feat/gate-f005` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

## Summary

O `init.cjs` ganha `--mode personal` (paridade com o `QualityGate.ps1 -Init`, sem PowerShell e sem
commit), `--sonar`, `--skip-github`, `--skip-codex` e `--with-experimental`. Um catálogo
(`scripts/lib/catalog.cjs`) separa scripts `core` de `experimental` e o init copia só o núcleo por
padrão. O `QualityGate.ps1` deixa de ter o wizard e delega `-Init`, `-Fix` e `-Hook` ao `qg.cjs`;
o bug do posicional (`QualityGate.ps1 help` instalava hook) é corrigido. `qg fix` e `qg hook`
são entregues como texto pronto em `qg-changes.md`; `scripts/hook.cjs` (novo) faz o
`install|uninstall|status` chamando os exports do `git-hooks.cjs`, sem mexer nele.

## Inventário: o que o `QualityGate.ps1 -Init` (modo pessoal) faz hoje

| # | Etapa | O que faz |
|---|-------|-----------|
| 0 | Perfil | `node` (package.json) ou `python-uv` (pyproject.toml, `pipeline/pyproject.toml`); outro só com `-Force` |
| 1a | Pastas | `Copy-Item -Recurse -Force` de `.github/`, `scripts/`, `.quality-gate/` e `.codex/` (sem `-SkipCodex`), excluindo `policy.json`, `reports` e `quality-gate.yml` |
| 1b | Baseline | preserva `scripts/baseline.json` existente; se não houver, fica o **do gate** (bug) |
| 1c | Raiz | `VERSION` (sobrescreve o do projeto), `CHANGELOG.md` só se ausente, `sonar-project.properties` **sempre** (mesmo sem `-Sonar`) |
| 1d | Limpeza | apaga `scripts/QualityGate.ps1`, `QualityGate.test.ps1` e `scripts/*.test.cjs` copiados |
| 1e | Perfil | `configure-project.cjs --profile --template-root [--skip-sonar]`: workflow `quality-gate.yml`, `policy.json`, caminhos do Sonar |
| 2 | .gitignore | `.quality-gate/state.json`, `.quality-gate/reports/` |
| 3 | GitHub | token (gh keyring > `GITHUB_TOKEN` > `GH_TOKEN` > prompt); `setup.js` = `bootstrap-repo` (README, LICENSE, FUNDING, dependabot, policy), Sonar org/key, secret `SONAR_TOKEN`, ruleset de PR, branch protection. Sem token: pula |
| 4 | Baseline | `quality-gate.js init` (avisa se faltar coverage) |
| 5 | Commit | `git add` + `git commit -m "chore: configurar Quality Gate"` |

Efeitos colaterais do Copy-Item que **não** são paridade desejada: copia `QualityGate.ps1` e apaga
depois, copia `build-tui.mjs`, `*.example.json`, `baseline.json` do gate e arquivos não versionados
do checkout (`.quality-gate/state.json`, `fleet-github.json`, `metrics.jsonl`).

## Paridade em Node (`init --mode personal`)

| Etapa PS | Node | Diferença |
|---|---|---|
| 0 | igual (`detectProjectProfile`) | sem `-Force` para stack desconhecida (já era assim no company) |
| 1a | arquivos versionados (`git ls-files`) de `scripts/`, `.quality-gate/`, `.github/`, `.codex/` | mesmos SKIP do company + `.github/workflows/quality-gate.yml` (gerado); experimental fora sem `--with-experimental`; conflito com arquivo do projeto exige `--force` |
| 1b | baseline do gate nunca é copiado | corrige o bug |
| 1c | `VERSION`, `CHANGELOG.md`, `.github/FUNDING.yml`, `.github/dependabot.yml`, `.github/copilot-instructions.md`: só se ausentes; `sonar-project.properties` só com `--sonar` | não sobrescreve o que é do projeto |
| 1d | desnecessária (nada indevido é copiado) | — |
| 1e | `configureProject` em processo | igual; `secretScan` fica no `secret-scan.yml` copiado |
| 2 | igual (`updateGitignore`) | — |
| 3 | `--skip-github` pula; sem token (`GITHUB_TOKEN`/`GH_TOKEN`/`gh auth token`) pula com aviso; com token roda `node scripts/setup.js` do projeto | sem prompt de token; Sonar org via `--sonar-org` ou dono do remoto |
| 4 | igual (`captureBaseline`) | — |
| 5 | **não commita** | o usuário revisa e commita (mesmo do company) |
| extra | `.quality-gate/VERSION`, manifesto, script `qg` no package.json, `policy.install` | como no company |

`policy.install` no pessoal: `{ mode: "personal", runsOn, branches, secretScanIgnore, sonar, experimental }`,
reaproveitado na reexecução.

## Núcleo x experimental

Experimental (nenhum workflow, nenhum script do núcleo nem o doctor usa):
`ai-evals-gate.cjs`, `ast-graph.cjs`, `boundary-gate.cjs`, `eval-sample.cjs`, e os arquivos de apoio
exclusivos `scripts/lib/ast-parser.cjs`, `scripts/lib/boundary-rules.cjs`,
`.quality-gate/evals/golden-dataset.json`. Todo o resto é `core`. Candidatos para uma próxima
poda (também sem referência): `fleet.cjs`, `install-scripts-audit.cjs`, `license-audit.cjs`,
`metrics-snapshot.cjs` — ficam `core` até alguém confirmar que nenhum projeto usa.

Reexecução: arquivo experimental que estava no manifesto e existe no projeto não é apagado nem
atualizado; continua no manifesto (para `--with-experimental` depois não virar conflito) e o init avisa.

## Technical Context

**Language/Version**: Node 22+ (CommonJS), PowerShell 5.1/7 (wrapper)
**Primary Dependencies**: só stdlib
**Testing**: `node:test`; PowerShell via `pwsh -NoProfile -File` quando houver `pwsh`
**Target Platform**: Windows, Linux, runner do CI
**Project Type**: CLI

## Constitution Check

- I (PC = CI): init 100% Node; o PowerShell só delega. OK.
- II (ratchet): nada de régua nova. OK.
- III (teste primeiro, sem dependência): testes antes, stdlib. OK.
- IV (CLI única): `qg init --mode`, `qg fix`, `qg hook` (via qg-changes.md); exit 2 para uso errado. OK.
- V (nada pessoal em cliente): company continua sem Sonar/FUNDING/.codex; o pessoal é opt-in. OK.

## Project Structure

```text
scripts/init.cjs            # --mode personal, catálogo, create-only, GitHub
scripts/lib/catalog.cjs     # novo: core x experimental
scripts/hook.cjs            # novo: qg hook install|uninstall|status
scripts/setup.js            # --skip-github / sem token não falha
scripts/QualityGate.ps1     # delega; sem wizard; posicional corrigido
scripts/*.test.cjs          # init, catalog, hook, setup, QualityGate
specs/005-instalador-unico-poda/{qg-changes,docs-changes,scriply-followup}.md
```

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| `scripts/hook.cjs` novo em vez de `status` no `git-hooks.cjs` | `git-hooks.cjs` é da frente 001 e trata `status` como `install` | chamar o `git-hooks.cjs` direto com `status` instalaria o hook |
| `policy.schema.json` não muda aqui (fora da lista) | `install.mode: personal` e `install.sonar/experimental` fora do enum | o validador (`lib/policy.cjs`) não olha `install`; mudança vai em qg-changes.md |
