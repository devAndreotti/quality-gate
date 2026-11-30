# Mudanças de documentação da frente 003 (para o integrador aplicar)

## README.md: substituir a seção "Achados de lint só no código novo"

````markdown
## Achados só no código novo (lint e duplicação)

```bash
node scripts/new-code-findings.cjs --base origin/main      # ou: qg newcode
node scripts/new-code-duplication.cjs --base origin/main   # ou: qg newdup
```

`new-code-findings.cjs` roda o ESLint nos `.js`/`.cjs`/`.mjs` alterados no PR e lista só os achados em linhas que o PR adicionou; achados antigos são contados, não listados. `new-code-duplication.cjs` roda o jscpd do projeto (reporter JSON, relatório em `.quality-gate/reports/jscpd/`) e lista só os clones em que um dos trechos cruza linha adicionada; `--report <json>` reaproveita um relatório já gerado. Sem jscpd em `node_modules`, pula com aviso e sai com 0.

O modo dos dois vem de `.quality-gate/policy.json`:

```json
{ "ci": { "newCodeFindings": "advisory" } }
```

- `advisory` (padrão, também sem a chave): lista e sai com 0.
- `block`: sai com 1 se houver achado novo. `--strict` força `block` numa execução.

Opções: `--json`. Erro de uso, de git, do ESLint/jscpd ou valor inválido na policy sai com 2. O job `Achados no código novo (lint e duplicação)` em `quality-extras.yml` publica os dois resultados no sumário do PR e falha só quando o modo é `block`; não é required check.

## Mutação incremental (piloto, advisory)

`stryker.pilot.config.mjs` usa `incremental: true` com o estado em `.quality-gate/reports/stryker-incremental.json` (ignorado). O job `Mutação incremental (advisory)` em `quality-extras.yml` restaura e salva esse arquivo com `actions/cache`; no PR roda só sobre os arquivos de `mutate` do piloto que o PR alterou (nenhum alterado: não roda) e, no push na `main`, o piloto inteiro, renovando o cache. Localmente: `npm run mutation:pilot`.
````

## CHANGELOG.md, em `## Unreleased`

```markdown
- `policy.ci.newCodeFindings` (`advisory` by default, or `block`) decides whether lint findings on lines added by the PR fail the job. `--strict` still forces blocking.
- Added `scripts/new-code-duplication.cjs` (`qg newdup`): jscpd clones that touch added lines, same advisory/block mode; skips with a warning when jscpd is not installed.
- The Stryker pilot runs incrementally, with its state cached in CI, and only on the pilot files a PR changes (advisory job `Mutação incremental`).
```

## docs/VISAO-GERAL.md, linha 23

```markdown
- `new-code-findings.cjs` / `new-code-duplication.cjs`: achados de lint e clones do jscpd só nas linhas que o PR adiciona (modo em `ci.newCodeFindings`: advisory ou block).
```
