# Mudanças de documentação (README.md, README.en.md, CHANGELOG.md)

## README.md: nova seção "Instalação" (substitui a parte do qg-init/wizard)

```markdown
## Instalação

Rode do checkout do gate, de dentro do projeto (Node ou python-uv, raiz de um repo git):

| Modo | Comando | O que instala |
|------|---------|---------------|
| company (padrão) | `qg init` | `scripts/`, `.quality-gate/`, o workflow do gate e o script `qg` do package.json. Sem Sonar, sem workflows extras, sem FUNDING/dependabot/.codex, sem GitHub |
| personal | `qg init --mode personal` | o mesmo, mais `.github/` (CodeQL, Semgrep, Scorecard, secret scan, extras), `.codex/`, `VERSION` e `CHANGELOG.md` se não existirem, e o `setup.js` (ruleset de PR e branch protection) quando houver token do GitHub |

Opções: `--sonar [--sonar-org ORG]` (só personal: `sonar-project.properties` e o job SonarCloud),
`--skip-github`, `--skip-codex`, `--repo owner/repo`, `--with-experimental`, `--runs-on`,
`--branches`, `--secret-ignore`, `--skip-baseline`, `--force`, `--dry-run`, `--json`.

- Nenhum modo commita: revise com `git status` e commite.
- Rodar de novo atualiza só os arquivos do gate e reaproveita as opções gravadas em `policy.install`.
  Arquivo do projeto com o mesmo nome de um do gate só é sobrescrito com `--force`.
- Sem token do GitHub (`GITHUB_TOKEN`, `GH_TOKEN` ou `gh auth token`) a etapa remota é pulada com aviso.
- `QualityGate.ps1 -Init` continua funcionando e chama `qg init --mode personal` (`-Company` → `--mode company`).
  `-Fix` e `-Hook` chamam `qg fix` e `qg hook`.

### Núcleo x experimental

O catálogo fica em `scripts/lib/catalog.cjs`. O init copia só o núcleo; `--with-experimental`
(ou `policy.install.experimental: true`) inclui o resto. Experimental já instalado não é apagado:
o init para de atualizá-lo e avisa.

| Script | Tipo | Para que serve |
|--------|------|----------------|
| `qg.cjs`, `init.cjs`, `doctor.cjs`, `configure-project.cjs`, `bootstrap-repo.cjs`, `setup.js` | core | CLI, instalação, diagnóstico e GitHub |
| `quality-gate.js`, `diff-coverage-gate.cjs`, `test-coverage-ci.cjs`, `check-syntax.cjs` | core | ratchet, cobertura do diff, sintaxe |
| `local-validate.cjs`, `secret-scan.cjs`, `commit-lint.cjs`, `git-hooks.cjs`, `hook.cjs` | core | validação local, segredos, commits, hooks |
| `pr-comment.js`, `pr-size.cjs`, `pr-snapshot.cjs`, `babysit-loop.cjs`, `ci-diagnose.cjs` | core | PR e CI |
| `pr-ai-review.cjs`, `pr-inline-suggest.cjs`, `new-code-findings.cjs`, `lockfile-new-deps.cjs`, `flaky-detect.cjs` | core | workflows extras |
| `dashboard.cjs`, `dashboard-tui.mjs`, `dashboard-publish.cjs`, `menu-tui.mjs`, `build-tui.mjs`, `qg-status.cjs` | core | painéis |
| `fleet-github.cjs`, `fleet.cjs`, `dependabot-consolidate.cjs`, `docker-gate.cjs`, `metrics-snapshot.cjs`, `license-audit.cjs`, `install-scripts-audit.cjs` | core | frota, Docker, auditorias |
| `ai-evals-gate.cjs`, `eval-sample.cjs` | experimental | gate de prompts/skills com dataset (`.quality-gate/evals/`) |
| `ast-graph.cjs`, `boundary-gate.cjs` | experimental | grafo de imports e regras de fronteira (`lib/ast-parser.cjs`, `lib/boundary-rules.cjs`) |

### Comandos

`qg fix` (linters e formatters em modo fix) e `qg hook install|uninstall|status`
(`status` mostra onde o git procura os hooks, respeitando `core.hooksPath`).
```

## README.en.md

Mesma seção traduzida (Installation / Core vs experimental), mesma tabela.

## CHANGELOG.md, em `## Unreleased`

```markdown
### Added
- `qg init --mode personal`: o antigo `QualityGate.ps1 -Init` em Node (Windows e Linux, sem PowerShell), com `--sonar`, `--skip-github`, `--skip-codex` e `--repo`.
- Catálogo core x experimental (`scripts/lib/catalog.cjs`); o init copia só o núcleo e `--with-experimental` inclui o resto.
- `qg fix` e `qg hook install|uninstall|status` (`scripts/hook.cjs`, respeita `core.hooksPath`).
- `setup.js --skip-github`; sem `GITHUB_TOKEN` o setup faz só o local e não falha.

### Changed
- `QualityGate.ps1 -Init`, `-Fix` e `-Hook` delegam ao `qg.cjs`; o wizard interativo saiu. `-SkipCommit` e `-Yes` são ignorados (o init não commita).
- O modo personal não copia mais `sonar-project.properties` sem `--sonar`, não sobrescreve `VERSION`, `CHANGELOG.md`, `dependabot.yml`, `FUNDING.yml` e `copilot-instructions.md` do projeto e não leva o `baseline.json` do gate.

### Fixed
- `QualityGate.ps1 help` (ou qualquer palavra solta) caía em `-Hook help` e instalava o hook pre-push; agora mostra a ajuda (exit 2 para palavra desconhecida).
```
