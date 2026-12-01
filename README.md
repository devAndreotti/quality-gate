# 🛡️ Quality Gate

**Português** · [English](./README.en.md)

<p align="center">
  <img alt="GitHub top language" src="https://img.shields.io/github/languages/top/devAndreotti/quality-gate?style=flat-square&labelColor=111827&color=22c55e">
  <img alt="GitHub repo size" src="https://img.shields.io/github/repo-size/devAndreotti/quality-gate?style=flat-square&labelColor=111827&color=38bdf8">
  <img alt="GitHub stars" src="https://img.shields.io/github/stars/devAndreotti/quality-gate?style=flat-square&labelColor=111827&color=f59e0b">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-eab308?style=flat-square&labelColor=111827">
</p>

<p align="center">
  <img alt="JavaScript" src="https://img.shields.io/badge/JavaScript-f7df1e?style=flat-square&logo=javascript&logoColor=111827">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="GitHub Actions" src="https://img.shields.io/badge/GitHub%20Actions-2088ff?style=flat-square&logo=githubactions&logoColor=white">
  <img alt="Python (uv)" src="https://img.shields.io/badge/Python%20(uv)-3776ab?style=flat-square&logo=python&logoColor=white">
  <img alt="React (Ink)" src="https://img.shields.io/badge/React%20(Ink)-61dafb?style=flat-square&logo=react&logoColor=111827">
  <img alt="PowerShell" src="https://img.shields.io/badge/PowerShell-5391fe?style=flat-square&logo=powershell&logoColor=white">
  <img alt="SonarCloud (opcional)" src="https://img.shields.io/badge/SonarCloud-opcional-f3705a?style=flat-square&logo=sonarcloud&logoColor=white">
</p>

<p align="left">
  <strong>Um portão de qualidade determinístico, com uma CLI só: <code>qg</code>.</strong><br />
  Ratchet de cobertura que só sobe, cobertura do diff, segredos com baseline, achados só no código novo, painel do PR e visão da frota de repos, tudo em scripts Node instalados no próprio projeto.
</p>

![Banner do Quality Gate](./Banner.png)

<p align="center">
  <a href="https://devandreotti.github.io/quality-gate/guia.html"><b>📖 Guia completo do qg</b></a>: o que é, como instalar, modos company e personal, os 18 comandos e como usar com IA.
</p>

> "Software de verdade precisa de garantias matemáticas na base, não de promessas de LLMs. IA auxilia nas exceções; CPU pura e determinismo cuidam do portão." (filosofia Akita Way)

---

## Visão geral

**Quality Gate** é um conjunto de scripts Node e workflows do GitHub Actions que um projeto recebe com `qg init`. Depois de instalado, tudo passa por um comando, `qg`, que roda igual no terminal, no hook do git e no CI.

O que ele faz:

1. **Valida antes do push**: `qg pr` roda install, lint, testes, build, ratchet e segredos numa passada; `qg pr --staged` checa só o que está em stage.
2. **Não deixa a qualidade cair**: o ratchet (`qg coverage`) compara cobertura e tamanho de arquivo com `scripts/baseline.json`, e `qg diff` exige cobertura nas linhas que o PR mudou (JS/TS pelo `lcov.info` e diff coverage em Python via coverage.xml).
3. **Olha só o que é novo**: segredos falham só em vazamento novo (baseline com impressão digital), e lint e duplicação são cobrados só nas linhas adicionadas (`qg newcode`, `qg newdup`).
4. **Acompanha o PR e a frota**: `qg snapshot` e `qg babysit` dizem se o PR está pronto e qual o próximo passo; `qg fleet` mostra vários repos de uma vez, com nota do OpenSSF Scorecard.

Sem serviço pago: roda na CPU local e no GitHub Actions. IA é opcional e só gera sinais advisory.

---

## Demo

A CLI no terminal (prints reais, gerados a partir deste repositório):

<p align="center">
  <img src="./docs/images/qg-help.png" alt="qg help: comandos agrupados em Validar, Painéis e Manutenção" width="80%" />
</p>

<p align="center">
  <img src="./docs/images/qg-coverage.png" alt="qg coverage e qg diff: ratchet de cobertura e cobertura do diff passando" width="49%" />
  <img src="./docs/images/qg-doctor.png" alt="qg doctor: 13 checks ok na instalação" width="49%" />
</p>

<p align="center">
  <img src="./docs/images/qg-fleet.png" alt="qg fleet: situação, cobertura, scorecard e workflows de vários repos" width="80%" />
</p>

---

## Fluxo

```mermaid
flowchart LR
    A["qg init<br/>(instala no projeto)"] --> B["qg pr / hook<br/>(antes do push)"]
    B --> C["GitHub Actions<br/>(quality-gate.yml)"]
    C --> D["Comentário no PR<br/>(snapshot e SARIF)"]
    D --> E["qg babysit<br/>(próximo passo)"]
    E -->|"corrigir e pushar"| B
    E --> F["Pronto para merge<br/>(baseline sobe)"]

    style A fill:#450a0a,color:#fff,stroke:#7f1d1d
    style B fill:#7f1d1d,color:#fff,stroke:#b91c1c
    style C fill:#b91c1c,color:#fff,stroke:#dc2626
    style D fill:#dc2626,color:#fff,stroke:#ea580c
    style E fill:#f97316,color:#111827,stroke:#ea580c
    style F fill:#f59e0b,color:#111827,stroke:#d97706
    linkStyle default stroke:#7f1d1d,stroke-width:2px
```

---

## Para quem é

- Quem quer uma checagem rápida e reproduzível no terminal antes de abrir o PR.
- Times com repos Node e Python (uv) que querem a mesma política de CI em todos.
- Mantenedores que não aceitam PR que baixe a cobertura existente.
- Quem trabalha com agentes de IA (Codex, Claude Code) e precisa de um portão objetivo antes do merge.

---

## Stack

- **Node.js** para todos os scripts do gate, sem dependência em runtime (só a biblioteca padrão).
- **GitHub Actions** para o CI: `quality-gate.yml` (Security audit, Lint, Tests & ratchet, Docker image gate e o relatório do PR; SonarCloud só com `--sonar`) e workflows advisory (`quality-extras.yml`, CodeQL, Semgrep, Scorecard, secret scan).
- **gh (GitHub CLI)** para ler PR, CI e a frota.
- **React 19 + Ink** para o menu e o painel ricos no terminal, empacotados em `.mjs` únicos com esbuild (o projeto alvo não precisa de `npm install`).
- **Python / uv** suportado como stack do projeto alvo (`pytest`, `pytest-cov`, `ruff`, `pip-audit`).
- **PowerShell** só no `scripts/QualityGate.ps1`, que repassa para a CLI `qg`.

---

## Pré-requisitos

*   [x] **Node.js 20+** - 22 LTS para o menu e o painel ricos (Ink); abaixo disso a CLI usa o modo texto
*   [x] **Git** - o projeto alvo precisa ser a raiz de um repositório git
*   [x] **GitHub CLI (`gh`) autenticado** - para `snapshot`, `babysit`, `status`, `dashboard` e `fleet`
*   [x] **Projeto Node ou Python/uv** - `package.json` na raiz, ou `pyproject.toml` na raiz ou em `pipeline/`

---

## Configuração

### 1. Instalar num projeto

Clone este repositório uma vez e rode o init **de dentro do projeto alvo**, chamando o checkout:

```bash
cd ~/projetos/meu-app
node ~/tooling/quality-gate/scripts/qg.cjs init   # num terminal, abre o assistente
git status            # nenhum modo commita: revise e commite
npm run qg -- doctor  # ou: yarn qg doctor / node scripts/qg.cjs doctor
```

| Modo | Comando | O que instala |
|---|---|---|
| company (padrão) | `qg init` | `scripts/`, `.quality-gate/`, o workflow do gate, o `quality-extras.yml` (Node: lint e duplicação no código novo, dependências novas no lockfile, mutação incremental se houver config do Stryker) e o script `qg` no `package.json`. Sem Sonar, sem workflows extras, sem agentes nem dependabot por padrão, sem FUNDING, sem chamada ao GitHub |
| personal | `qg init --mode personal` | O mesmo, mais `.github/` (CodeQL, Semgrep, Scorecard, secret scan, extras; sem `FUNDING.yml`), as skills babysit-pr para Claude e Codex, `.github/dependabot.yml`, `VERSION` e `CHANGELOG.md` se faltarem, e o `setup.js` (ruleset de PR e branch protection) quando há token do GitHub |

Opções do `qg init` (de [`scripts/init.cjs`](./scripts/init.cjs)):

| Opção | Efeito |
|---|---|
| `--mode company\|personal` | Modo de instalação (padrão `company`) |
| `--branches dev,main` | Branches do workflow; a primeira é a base dos PRs (usada por `qg diff` e pelo painel) |
| `--runs-on self-hosted,label` | Runner do workflow gerado |
| `--secret-ignore .agents/` | Pastas que o scan de segredos ignora |
| `--agents claude,codex,copilot\|none` | Agentes de IA (padrão: personal `claude,codex`; company `none`). claude e codex: skill babysit-pr em `.claude/skills/` e `.codex/skills/`; copilot: bloco do gate entre `<!-- quality-gate:start -->` e `<!-- quality-gate:end -->` no `.github/copilot-instructions.md`, sem mexer no resto do arquivo. Agente que sai da lista não é apagado: o init para de atualizar e avisa |
| `--dependabot`, `--no-dependabot` | Cria `.github/dependabot.yml` gerado para o projeto (npm/yarn/pnpm, uv, GitHub Actions), só se faltar (padrão: ligado no personal, desligado no company) |
| `--yes` | Não abre o assistente: usa a policy gravada e os padrões |
| `--with-experimental` | Inclui os scripts experimentais do catálogo |
| `--skip-baseline` | Não captura o baseline (por padrão, sem `scripts/baseline.json`, o init tenta gerá-lo a partir de `coverage/`) |
| `--force` | Sobrescreve arquivo do projeto com o mesmo nome de um do gate |
| `--dry-run`, `--json` | Só mostra o plano / saída em JSON |
| `--sonar`, `--sonar-org ORG` | Só personal: `sonar-project.properties` e o job SonarCloud |
| `--repo owner/repo`, `--skip-github` | Só personal: alvo do `setup.js`, pular a etapa remota (ruleset e proteção da branch) |
| `--skip-codex` | Depreciado: tira o codex de `--agents` e avisa |

- Num terminal (stdin e stdout), sem flags de escolha (`--mode`, `--branches`, `--agents`, `--dependabot`, `--sonar`, `--skip-github`, `--with-experimental`) e sem `--yes`/`--json`/`--dry-run`, o init vira um assistente: mostra o que detectou (stack, gerenciador, branch, remoto), pergunta modo, branches, agentes, dependabot, SonarCloud e proteção da branch (só personal) e experimentais, mostra o plano e pede `Confirmar? [s/N]`. Fora de terminal (CI, agentes) nada muda.
- Rodar de novo atualiza só os arquivos do gate e reaproveita as opções gravadas em `policy.install`.
- O gerenciador de pacotes vem do lockfile (npm, pnpm, Yarn 1 ou Yarn 2+), e a versão do Node vem do `.nvmrc`.
- Sem token do GitHub (`GITHUB_TOKEN`, `GH_TOKEN` ou `gh auth token`), a etapa remota do modo personal é pulada com aviso.

### 2. Núcleo e experimental

O catálogo fica em [`scripts/lib/catalog.cjs`](./scripts/lib/catalog.cjs). O init copia só o núcleo; `--with-experimental` (ou `policy.install.experimental: true`) inclui o resto. Experimental já instalado não é apagado: o init para de atualizá-lo e avisa.

| Script | Tipo | Para que serve |
|---|---|---|
| `qg.cjs`, `init.cjs`, `doctor.cjs`, `configure-project.cjs`, `bootstrap-repo.cjs`, `setup.js` | core | CLI, instalação, diagnóstico e GitHub |
| `quality-gate.js`, `diff-coverage-gate.cjs`, `test-coverage-ci.cjs`, `check-syntax.cjs` | core | Ratchet, cobertura do diff, sintaxe |
| `local-validate.cjs`, `secret-scan.cjs`, `commit-lint.cjs`, `git-hooks.cjs`, `hook.cjs` | core | Validação local, segredos, commits, hooks |
| `pr-comment.js`, `pr-rules.cjs`, `pr-size.cjs`, `pr-snapshot.cjs`, `babysit-loop.cjs`, `ci-diagnose.cjs` | core | PR e CI |
| `new-code-findings.cjs`, `new-code-duplication.cjs`, `lockfile-new-deps.cjs`, `flaky-detect.cjs`, `pr-ai-review.cjs`, `pr-inline-suggest.cjs` | core | Workflows extras (advisory) |
| `dashboard.cjs`, `dashboard-tui.mjs`, `dashboard-publish.cjs`, `menu-tui.mjs`, `build-tui.mjs`, `qg-status.cjs` | core | Painéis |
| `fleet-github.cjs`, `fleet.cjs`, `dependabot-consolidate.cjs`, `docker-gate.cjs`, `metrics-snapshot.cjs`, `license-audit.cjs`, `install-scripts-audit.cjs` | core | Frota, Docker, auditorias |
| `ai-evals-gate.cjs`, `eval-sample.cjs` | experimental | Gate de prompts e skills com dataset (`.quality-gate/evals/`) |
| `ast-graph.cjs`, `boundary-gate.cjs` | experimental | Grafo de imports e regras de fronteira (`lib/ast-parser.cjs`, `lib/boundary-rules.cjs`) |

### 3. Variáveis de ambiente

Todas opcionais.

| Variável | Descrição | Exemplo |
|---|---|---|
| `GITHUB_TOKEN` / `GH_TOKEN` | Token para o `setup.js` (modo personal) configurar ruleset e branch protection | `ghp_...` |
| `QG_USE_CHECKOUT` | `1` força rodar o checkout do gate em vez da cópia do projeto | `1` |
| `QG_WIDTH` | Força a largura das molduras (padrão: acompanha o terminal) | `100` |
| `NO_COLOR` / `FORCE_COLOR` | Desliga / força as cores | `1` |
| `QG_NERD` | `1` liga os ícones Nerd Font | `1` |
| `QG_SCORECARD` | `0` desliga a consulta ao OpenSSF Scorecard na frota | `0` |
| `QG_QUEUE_ALERT_MIN` | Minutos na fila até um run ser marcado como `parado` (padrão 60) | `30` |
| `QG_GH` | Outro binário do `gh` (`.js`/`.cjs`/`.mjs` roda com o Node atual) | `/opt/gh/bin/gh` |
| `QG_OLLAMA_URL`, `QG_9ROUTER_URL`, `QG_AI_MODEL`, `QG_AI_API_KEY` | Provedor local de IA para os scripts advisory de IA | `<sua-url>` |

### 4. Testar

```bash
npm run qg -- doctor   # confere se a instalação está completa
npm run qg -- help     # lista os comandos
```

---

## Uso

### A CLI `qg`

`qg` sem argumentos, num terminal, abre um menu interativo (↑/↓ ou a letra do atalho, `q` sai). Com um comando, roda direto e repassa os argumentos extras. `qg help <comando>` mostra o que o comando lê, o que grava e exemplos.

| Grupo | Comando | O que faz |
|---|---|---|
| Validar | `qg pr [--staged]` | Validação do PR: install, lint, testes, build, ratchet e segredos. `--staged`: só o index (secret-scan, prettier e eslint em paralelo) |
| | `qg coverage [check\|report\|update]` | Ratchet: cobertura e tamanho de arquivo contra `scripts/baseline.json`. `update` aceita os números atuais; `--sarif <arq>` grava SARIF |
| | `qg diff [--base origin/main] [--coverage <arquivo>]` | Cobertura só das linhas que mudaram, contra a branch base. Lê LCOV ou Cobertura XML (diff coverage em Python via coverage.xml) |
| | `qg newcode [--sarif <arquivo>]... [--strict] [--json]` | Achados (ESLint, ruff, SARIF) só nas linhas que o PR adicionou |
| | `qg newdup [--strict] [--report <json>]` | Clones do jscpd que envolvem linhas adicionadas |
| | `qg secrets --all\|--diff\|--history` | Chaves, tokens e senhas, com baseline (ver abaixo) |
| | `qg commits` | Mensagens no padrão Conventional Commits |
| | `qg rules` | Regras de PR do repo (`ci.prRules`): arquivos, tamanho, título, corpo e labels |
| | `qg testfirst [--base main] [--json]` | O teste chegou antes do código nos commits do PR? Antes, junto, depois ou sem teste, por arquivo (`ci.testFirst`) |
| | `qg red [--base main] [--json]` | O teste novo falha no código antigo? Teste que passa sem a mudança não a verifica (`ci.redCheck`) |
| Painéis | `qg dashboard` | Painel ao vivo no terminal: ratchet, CI da branch base, PR e o último `qg diff`, `newcode`, `secrets` e `rules` (`r` atualiza, `h` abre o HTML, `q` sai) |
| | `qg html` | Gera `.quality-gate/reports/dashboard.html` e abre no navegador |
| | `qg snapshot [--pr N]` | Grava o estado do PR da branch em `.quality-gate/reports/pr-snapshot.json` |
| | `qg babysit [N] [--json]` | Um ciclo de diagnóstico do PR: CI, revisões, bloqueios e o próximo passo |
| | `qg status [--json]` | Cobertura, code scanning e Dependabot do repo no GitHub |
| Manutenção | `qg doctor [--json]` | Confere a instalação do gate no projeto |
| | `qg fleet [open]` | Frota de repos: tabela no terminal e página HTML |
| | `qg fix` | Linters e formatters em modo fix (altera arquivos) |
| | `qg hook install\|uninstall\|status [--hook pre-commit]` | Hooks git pre-push e pre-commit |
| | `qg init` | Instala ou atualiza o gate (rode do checkout) |
| | `qg e2e [--keep]` | Teste de ponta a ponta sem dublê num projeto descartável (rode do checkout; o mesmo que `npm run test:e2e`) |

Saída: `0` ok, `1` o gate reprovou, `2` uso errado ou gate não instalado.

**Qual cópia roda.** Dentro de um projeto com o gate instalado, o `qg` do checkout repassa para `scripts/qg.cjs` do projeto (a mesma versão que o CI usa) e avisa se as duas forem de commits diferentes. `init`, `fleet` e `e2e` sempre rodam do checkout. `QG_USE_CHECKOUT=1` força o checkout, para testar uma versão do gate antes de instalá-la. Num projeto sem o gate, os comandos que dependem dele saem com `2` e sugerem `qg init`.

### Fluxos do dia a dia

**Antes do push**

```bash
npm run qg -- pr     # validação completa; relatório em .quality-gate/reports/local-validation.json
npm run qg -- diff   # cobertura das linhas novas contra a base
npm run qg -- coverage update   # se a cobertura subiu, suba o baseline e commite scripts/baseline.json
```

**Hook git**

```bash
npm run qg -- hook status                      # onde o git procura os hooks (respeita core.hooksPath)
npm run qg -- hook install                     # pre-push: local-validate --profile=pr
npm run qg -- hook install --hook pre-commit   # pre-commit: segredos, prettier e eslint no que está em stage
```

O hook vai para onde o git lê (`git rev-parse --git-path hooks`), então `core.hooksPath` e worktrees funcionam. No Windows, o Git for Windows roda o hook com o próprio `sh`. Se `core.hooksPath` apontar para o husky (`.husky/_`), o instalador não grava nada e diz a linha a pôr em `.husky/pre-push`.

**Corrigir formatação**

```bash
npm run qg -- fix   # roda os linters e formatters do projeto em modo fix; revise o diff depois
```

**PR aberto por uma IA**

```bash
npm run qg -- snapshot --pr 42   # CI, revisões e bloqueios do PR
npm run qg -- babysit 42         # um ciclo: diz se está pronto ou qual o próximo passo
```

O loop contínuo (ler a falha, corrigir, pushar, esperar o CI de novo) fica com o agente: peça "babysit o PR #42" a um agente com a skill **babysit-pr**. O init instala essa skill em `.claude/skills/babysit-pr/` e `.codex/skills/babysit-pr/` conforme `--agents` (padrão do personal: as duas); ela chama `babysit-loop.cjs --once --json` a cada volta e só declara o PR pronto quando `snapshot.merge.ready` for `true`.

**Instalar num projeto novo**

```bash
cd ~/projetos/novo-app
node ~/tooling/quality-gate/scripts/qg.cjs init --dry-run    # veja o plano
node ~/tooling/quality-gate/scripts/qg.cjs init --branches main
# rode os testes com coverage (o comando do seu projeto) e capture o baseline real:
npm run qg -- coverage update
npm run qg -- doctor
git add -A && git commit -m "chore: instala o quality gate"
```

**Ver a frota**

```bash
qg fleet        # consulta o GitHub, imprime a tabela e grava a página HTML
qg fleet open   # reabre o HTML sem consultar o GitHub
```

### Segredos: baseline, `qg:allow` e SARIF

- `qg secrets --update-baseline` aceita os achados atuais (fixtures antigas) em `.quality-gate/secrets-baseline.json`. Versione o arquivo: ele guarda só impressões digitais, nunca o segredo. Daí em diante o scan falha só em vazamento novo; entradas que sumiram aparecem como "obsoleto" (rode `--update-baseline` de novo para limpar).
- Falso positivo pontual: comentário no fim da linha, `const k = "..." // qg:allow fixture de teste`.
- `--sarif <arquivo>` (em `qg secrets` e em `qg coverage check`) grava SARIF 2.1.0. No CI o arquivo sobe para o code scanning do GitHub; sem code scanning habilitado o passo falha em silêncio (`continue-on-error`).
- Alta entropia e tokens em base64 saem como aviso, sem reprovar. Para desligar: `"secretScan": { "entropy": false }` na policy.

<p align="center">
  <img src="./docs/images/qg-help-secrets.png" alt="qg help secrets: baseline, qg:allow e SARIF" width="80%" />
</p>

### Segredos: regras e verificação ativa

- O scan tem 73 regras dos provedores mais comuns (GitHub, GitLab, AWS, GCP, Azure, Slack, Stripe, OpenAI, Anthropic, Hugging Face, npm, PyPI, Docker Hub, chaves privadas e outras). Os padrões das regras são inspirados no [gitleaks](https://github.com/gitleaks/gitleaks) (MIT, Zachary Rice).
- `qg secrets --verify` pergunta ao provedor se cada credencial achada ainda vale (GitHub, Slack, Stripe, OpenAI e npm) e marca o achado como `ativo`, `inativo` ou `não verificado`. Ativo vira severidade crítica: revogue agora. **Atenção:** `--verify` manda a credencial para o provedor dela, e para nenhum outro lugar. É opcional, nunca roda no CI gerado, faz um pedido por segredo distinto (timeout de 5 s, sem retry, no máximo `--verify-limit`, padrão 20) e nunca imprime nem grava o valor.

### Código novo

`qg newcode` lista só os achados em linhas que o PR adicionou, com o nome da ferramenta em cada um; achados antigos são contados, não listados.

- **ESLint**: `.js`, `.cjs`, `.mjs`, `.jsx`, `.ts`, `.tsx` alterados. A config do projeto decide o que é lintado; arquivo fora dela aparece como "Não analisado".
- **Ruff**: `.py` alterados, com `ruff check --output-format json`. Usa o ruff do `.venv/` ou `venv/` do projeto (inclusive o que o `uv sync` cria) e, se o `pyproject.toml` cita `ruff` ou há `ruff.toml`, o `ruff` do PATH. Sem ruff, pula com aviso e não falha.
- **SARIF**: `--sarif <arquivo>` (repetível) filtra os results de qualquer ferramenta (Semgrep, CodeQL, golangci-lint...). O arquivo é relativo à raiz do repo; o `uri` de cada result pode ser relativo, `file:///` ou com `\` do Windows.

`qg newdup` faz o mesmo com os clones do jscpd (relatório em `.quality-gate/reports/jscpd/`); sem jscpd no projeto, pula com aviso. O modo vem da policy:

```json
{ "ci": { "newCodeFindings": "advisory" } }
```

`advisory` (padrão) lista e sai com `0`; `block` sai com `1` se houver achado novo. `--strict` força `block` numa execução. No CI, o job "Achados no código novo (lint e duplicação)" de `quality-extras.yml` publica os dois resultados no sumário do PR.

### Verificação independente

O mesmo autor escrevendo código e teste faz o teste virar espelho do código: o gate passou com 949 testes e 97% de diff coverage, e um teste real achou 6 bugs (`npx` com ENOENT no Windows escondido por um `spawn` falso, `qg rules` exigindo `origin/main` sem remoto, o ratchet sem ler o `lcov.info`). Três verificações não dependem de quem escreveu o código (spec 012):

- **Ponta a ponta sem dublê** (`npm run test:e2e`, `qg e2e`): cria um projeto em `os.tmpdir()` (`git init -b main`, testes com `node --test` em LCOV, um `.py`), roda `qg init --yes` deste checkout e, numa branch com JS sem teste, um `.ts`, um token falso gerado na hora e `ci.prRules`, os comandos reais: `doctor`, `coverage update`, `diff`, `newcode` (sem ESLint pula e sai 0), `secrets` (sai 1, caminho relativo), `rules` (acha `main` sozinho), `testfirst`, o HTML e o painel com `QG_TUI_ONCE=1`. Env sem `GIT_*`, checklist OK/FAIL, exit 1 se algum falhar, `--keep` mantém a pasta. No CI, `e2e.yml` roda em Ubuntu e Windows com Node 22 e 26 (ainda fora dos checks obrigatórios).
- **Mutação no código novo** (`ci.mutation`): o job de mutação do Quality Extras gerado roda o Stryker com relatório JSON e o `mutation-gate.cjs`, que conta só os mutantes das linhas adicionadas. `advisory` (padrão) não reprova; `block` reprova abaixo de `minScore`. Mudou a chave? Rode `qg init` de novo para regenerar o workflow.
- **Teste antes do código** (`ci.testFirst`, `qg testfirst`): para cada arquivo de produção do PR, procura o teste de mesmo nome nos commits e diz se ele chegou antes, junto, depois do código ou não veio. Só "depois" é violação. `off` (padrão) fica fora do `qg pr`; `advisory` avisa; `block` sai com `1`. O painel ganha o cartão "Teste antes".
- **Prova do vermelho** (`ci.redCheck`, `qg red`): cobertura diz se a linha rodou, não se o teste confere o resultado. Todo arquivo alterado que não é teste volta para a base num worktree temporário e os testes alterados rodam na versão do PR: todo teste novo precisa falhar. Teste novo verde no código antigo não verifica a mudança. O tipo do commit não decide (`chore:` não desliga o gate); teste que só guarda comportamento existente leva `[regressão]` no nome. `off` (padrão) não roda no CI; `advisory` avisa; `block` sai com `1`. Runner próprio (jest, vitest) em `ci.redCheck.command` com `{file}` e `{junit}`.

Regra para agentes (no `AGENTS.md`, na skill `babysit-pr` e no template de spec): quem escreve os testes recebe só a spec e os **Cenários de aceite** (Dado/Quando/Então aprovados por humano), nunca a implementação; os testes vão num commit antes do código; quem implementa não edita `*.test.*`.

```json
{ "ci": { "mutation": { "mode": "advisory", "minScore": 60 }, "testFirst": "off" } }
```

### Frota

`qg fleet` mostra o estado de vários repos do GitHub. Os dados vêm do GitHub via `gh`, nunca das pastas locais.

- **Catálogo:** `.quality-gate/fleet-github.json` no projeto ou, se não existir, `~/.config/quality-gate/fleet-github.json`. Modelo em [`scripts/fleet-github.example.json`](./scripts/fleet-github.example.json); os repos podem ser `owner/nome`. `--catalog <arquivo>` usa outro.
- **Situação:** `ok`, `falha`, `erro`, `sem runs` ou `parado` (⏸), quando um run está na fila há mais de `QG_QUEUE_ALERT_MIN` minutos (60 por padrão): quase sempre é runner offline. O painel (`qg dashboard`) e o HTML do projeto (`qg html`) mostram o mesmo aviso.
- **Scorecard:** nota pública do [OpenSSF Scorecard](https://scorecard.dev); repo privado fica com `—`. `QG_SCORECARD=0` desliga a consulta.
- **HTML:** `~/.local/share/quality-gate/fleet.html`, com o histórico em `fleet-history.jsonl` ao lado. Fica fora de qualquer repo e nunca vai para um commit.
- `--json` imprime o relatório em JSON; `--strict` sai com `1` se algum repo estiver em falha.

### Policy

[`.quality-gate/policy.json`](./.quality-gate/policy.json) é o contrato entre o repo e o gate, validado por [`policy.schema.json`](./.quality-gate/policy.schema.json). Toda chave é opcional.

| Chave | O que controla |
|---|---|
| `project.surfaces` | Stacks do repo (`node` ou `python-uv`), pasta raiz e se cada uma é obrigatória |
| `ci.requiredChecks` / `ci.advisoryChecks` | Jobs que precisam estar verdes / que só informam |
| `ci.coverageRatchet`, `ci.maxFileLines` | Liga o ratchet; máximo de linhas por arquivo |
| `ci.diffCoverage` | `enabled`, `minPercentage`, `blockOnFailure` da cobertura do diff. Relatórios lidos: `coverage/lcov.info`, `coverage.xml`, `coverage/coverage.xml` e `coverage/cobertura-coverage.xml` (todos os que existirem), ou `--coverage <arquivo>`. Em Python ficam de fora `test_*.py`, `*_test.py`, `tests/`, `conftest.py`, `.venv/`, `venv/` e `__pycache__/` |
| `ci.newCodeFindings` | `advisory` ou `block` para `qg newcode` e `qg newdup` |
| `ci.prSize` | Limite de linhas alteradas no PR |
| `ci.prRules` | Regras de PR declarativas (`qg rules`): mudou X sem Y, caminhos proibidos, tamanho, título, corpo e labels |
| `ci.architectureBoundary`, `ci.aiEvals` | Gates experimentais (fronteiras e evals de IA) |
| `secretScan.entropy` | Avisos de alta entropia no scan de segredos |
| `install` | Opções do último `qg init` (`mode`, `branches`, `runsOn`, `experimental`, `secretScanIgnore`, `sonar`) |
| `github`, `bootstrap`, `dockerImageDoctor`, `localValidation` | Proteção de branch, arquivos de bootstrap, gate de Docker e validação local |

#### Regras de PR (`ci.prRules`)

Regras do próprio repo, no espírito do danger-js, mas declarativas: o gate não executa código do projeto. Cada regra tem `id`, `level` (`warn` avisa, `fail` reprova com exit 1), `message` e uma ou mais condições. A regra dispara quando **todas** as condições valem.

| Condição | Dispara quando |
|---|---|
| `changed: [globs]` | algum arquivo alterado casa |
| `notChanged: [globs]` | nenhum arquivo alterado casa |
| `whenChanged` + `requireChanged` | mudou algo de `whenChanged` e nada de `requireChanged` |
| `forbidChanged: [globs]` | algum arquivo alterado casa (o relatório lista quais) |
| `maxFiles: n` | mais de `n` arquivos alterados |
| `maxLines: n` | mais de `n` linhas alteradas (lockfiles, `dist/`, `build/` e `coverage/` não contam) |
| `titlePattern: "regex"` | o título do PR não casa |
| `bodyRequired: true` | o corpo do PR está vazio |
| `labelsRequired: [labels]` | falta alguma label |

Glob: `**` atravessa pastas, `*` não, e o padrão vale para o caminho inteiro a partir da raiz (`CHANGELOG.md` só na raiz; `**/package.json` em qualquer pasta).

```json
{
  "ci": {
    "prRules": [
      {
        "id": "src-sem-teste",
        "level": "warn",
        "message": "Mudou src/ sem mexer em teste",
        "whenChanged": ["src/**"],
        "requireChanged": ["**/*.test.*"]
      },
      {
        "id": "lockfile",
        "level": "fail",
        "message": "package.json mudou e o lockfile não",
        "whenChanged": ["package.json"],
        "requireChanged": ["package-lock.json"]
      },
      {
        "id": "migracao-changelog",
        "level": "fail",
        "message": "Migração nova precisa de entrada no CHANGELOG",
        "whenChanged": ["migrations/**"],
        "requireChanged": ["CHANGELOG.md"]
      },
      { "id": "dist", "level": "fail", "message": "dist/ é gerado no build", "forbidChanged": ["dist/**"] },
      { "id": "pr-grande", "level": "warn", "message": "PR grande: divida se der", "maxLines": 600 },
      {
        "id": "src-grande",
        "level": "fail",
        "message": "Mais de 20 arquivos de src/ num PR só",
        "changed": ["src/**"],
        "maxFiles": 20
      },
      {
        "id": "titulo",
        "level": "fail",
        "message": "Título no padrão Conventional Commits",
        "titlePattern": "^(feat|fix|docs|chore|refactor|test|ci|perf|build)(\\(.+\\))?!?: .+"
      },
      { "id": "descricao", "level": "warn", "message": "Descreva o PR", "bodyRequired": true },
      { "id": "area", "level": "warn", "message": "Marque a área do PR", "labelsRequired": ["area"] }
    ]
  }
}
```

- `qg rules` roda contra `origin/<branch base>`; `--base <ref>` troca a base, `--json` imprime o resultado e `--sarif <arquivo>` grava SARIF (`qg-pr-rules`).
- Título, corpo e labels vêm do `gh pr view`. Sem `gh` ou sem PR, as regras com `titlePattern`, `bodyRequired` ou `labelsRequired` são puladas com aviso; as outras rodam.
- No CI, o passo "Regras de PR" roda só em pull request e lê os dados do PR do próprio evento. Sem `ci.prRules`, imprime `SKIPPED`.
- Regra inválida (chave desconhecida, sem condição, regex que não compila, `whenChanged` sem `requireChanged`) sai com 2 e diz qual regra e qual campo.
- Trocar label ou editar o título não reroda o workflow; o próximo push reavalia.

### Extras advisory

Nenhum destes bloqueia merge; todos rodam também à mão.

| Script / workflow | O que faz |
|---|---|
| `lockfile-new-deps.cjs --base origin/main --check-age` | Pacotes novos no lockfile e a idade da versão publicada (`--strict` reprova versão mais nova que `--max-age-days`) |
| `flaky-detect.cjs --runs 3` | Roda a suíte N vezes e separa flaky de falha real; quarentena com prazo em `.quality-gate/flaky-quarantine.json` |
| `pr-ai-review.cjs --base origin/main` | Revisão com modelo **local** (Ollama ou gateway próprio), só em linhas adicionadas; dry-run por padrão, `--post --pr N` publica |
| `dependabot-consolidate.cjs --repo owner/repo --dry-run` | Plano para juntar PRs do Dependabot |
| `npm run mutation:pilot` | Mutação incremental (Stryker) no piloto deste repo |
| `semgrep.yml` | Regras próprias em [`.semgrep/quality-gate.yml`](./.semgrep/quality-gate.yml), resultado no code scanning |

### Estados do PR

`pr-snapshot.cjs` separa checks obrigatórios, advisory, estado de merge e threads de revisão; `babysit-loop.cjs` só devolve `ready` quando `snapshot.merge.ready === true`. Se a API do GitHub falhar, o comentário fixo do PR fica conservador e pede verificação manual.

| Estado | Significado |
|---|---|
| `ready` | Checks obrigatórios verdes, merge liberado, threads resolvidas |
| `ready_with_advisory` | Pronto, mas um check advisory falhou |
| `wait_ci` | Check obrigatório pendente ou ausente |
| `fix_required_check` | Check obrigatório falhou |
| `resolve_review_threads` / `verify_review_threads_manual` | Thread de revisão aberta / não foi possível confirmar |
| `blocked_by_policy` | A política da branch bloqueia o merge |

---

## Estrutura do projeto

```text
quality-gate/
├── .github/workflows/        # quality-gate.yml (obrigatório) e workflows advisory
├── .quality-gate/            # policy.json, policy.schema.json, evals e quarentena de flaky
├── .codex/skills/babysit-pr/ # skill do agente para acompanhar PRs
├── .semgrep/                 # regras Semgrep próprias e casos de teste
├── scripts/
│   ├── qg.cjs                # a CLI: menu, help e despacho dos comandos
│   ├── init.cjs              # qg init (company e personal)
│   ├── lib/                  # catálogo, policy, SARIF, console, GitHub, temas HTML
│   ├── *.cjs / *.js          # um script por gate (ratchet, diff, segredos, frota...)
│   ├── *-tui.mjs             # menu e painel ricos (bundles do dashboard-src/)
│   ├── *.test.cjs            # testes com node --test
│   └── QualityGate.ps1       # wrapper PowerShell que repassa para o qg
├── dashboard-src/            # fontes React/Ink dos bundles
├── docs/                     # visão geral, arquitetura, avaliações e prints (docs/images)
├── specs/                    # specs 001 a 005 (spec-kit)
├── Banner.png
├── CHANGELOG.md
├── LICENSE
└── README.md
```

O gate é testado de ponta a ponta em PRs reais no repositório [quality-gate-lab](https://github.com/devAndreotti/quality-gate-lab). Os testes deste repo rodam com `npm test` (Node 20+).

---

## Contribuindo

Contribuições são bem-vindas!

1. Faça um fork do repositório
2. Crie uma branch: `git checkout -b feature/sua-feature`
3. Commit suas alterações: `git commit -m "feat: minha contribuição"`
4. Push da branch: `git push origin feature/sua-feature`
5. Abra um Pull Request com um resumo das alterações

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `chore:`. Antes do PR, rode `npm test`, `npm run lint` e `node scripts/qg.cjs pr`.

---

## Licença

Este projeto está sob a licença **MIT**. Veja o arquivo [LICENSE](./LICENSE) para detalhes.

---

<p align="center">
  Desenvolvido com ☕ por <a href="https://github.com/devAndreotti">devAndreotti</a>
</p>
