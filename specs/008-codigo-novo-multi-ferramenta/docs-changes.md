# Mudanças de documentação da frente 008 (para o integrador aplicar)

## README.md

Na tabela de comandos (linha do `qg newcode`):

```markdown
| | `qg newcode [--sarif <arquivo>]... [--strict] [--json]` | Achados (ESLint, ruff, SARIF) só nas linhas que o PR adicionou |
```

Na seção "### Código novo", trocar o primeiro parágrafo por:

```markdown
`qg newcode` lista só os achados em linhas que o PR adicionou, com o nome da ferramenta em cada um; achados antigos são contados, não listados.

- **ESLint**: `.js`, `.cjs`, `.mjs`, `.jsx`, `.ts`, `.tsx` alterados. A config do projeto decide o que é lintado; arquivo fora dela aparece como "Não analisado".
- **Ruff**: `.py` alterados, com `ruff check --output-format json`. Usa o ruff do `.venv/` ou `venv/` do projeto (inclusive o que o `uv sync` cria) e, se o `pyproject.toml` cita `ruff` ou há `ruff.toml`, o `ruff` do PATH. Sem ruff, pula com aviso e não falha.
- **SARIF**: `--sarif <arquivo>` (repetível) filtra os results de qualquer ferramenta (Semgrep, CodeQL, golangci-lint...). O arquivo é relativo à raiz do repo; o `uri` de cada result pode ser relativo, `file:///` ou com `\` do Windows.

`qg newdup` faz o mesmo com os clones do jscpd (relatório em `.quality-gate/reports/jscpd/`); sem jscpd no projeto, pula com aviso. O modo vem da policy:
```

## README.en.md

Command table:

```markdown
| | `qg newcode [--sarif <file>]... [--strict] [--json]` | Findings (ESLint, ruff, SARIF) only on lines the PR added |
```

In "### New code", replace the first paragraph with:

```markdown
`qg newcode` lists only findings on lines the PR added, with the tool name on each one; old findings are counted, not listed.

- **ESLint**: changed `.js`, `.cjs`, `.mjs`, `.jsx`, `.ts`, `.tsx` files. The project's config decides what is linted; a file outside it shows up as "Não analisado".
- **Ruff**: changed `.py` files, with `ruff check --output-format json`. Uses the ruff in the project's `.venv/` or `venv/` (including the one `uv sync` creates) and, when `pyproject.toml` mentions `ruff` or there is a `ruff.toml`, the `ruff` on PATH. Without ruff, it skips with a warning and does not fail.
- **SARIF**: `--sarif <file>` (repeatable) filters the results of any tool (Semgrep, CodeQL, golangci-lint...). The file is relative to the repo root; each result `uri` may be relative, `file:///` or use Windows `\`.

`qg newdup` does the same with jscpd clones (report in `.quality-gate/reports/jscpd/`); without jscpd in the project it skips with a warning. The mode comes from the policy:
```

## CHANGELOG.md (`## Unreleased`)

```markdown
- `qg newcode` (`new-code-findings.cjs`) goes beyond ESLint on `.js`: ESLint now also gets changed `.jsx`, `.ts` and `.tsx` files (the project's config decides what is linted), ruff runs on changed `.py` files (project `.venv/`/`venv/` ruff, or the PATH ruff when `pyproject.toml`/`ruff.toml` configures it; skipped with a warning when missing), and `--sarif <file>` (repeatable) filters the SARIF of any tool (Semgrep, CodeQL, golangci-lint...) to added lines. Each finding has a `tool` field and the text output shows `[tool/rule]`; the JSON gains `tools` (per-tool status). `ci.newCodeFindings` and `--strict` apply to all tools. `lib/sarif.cjs` gains `readSarifFindings` and `sarifUriToPath`.
```

## docs/guia.html

Item `newcode` do array de comandos (linha com `{n:'newcode',...}`):

```js
 {n:'newcode',k:'l',g:'v',t:'Código novo',d:'Achados do ESLint (JS e TS), do ruff (Python) e de qualquer SARIF só nas linhas que o PR adicionou. Código antigo nunca conta.',w:'Para limpar o PR sem ter que arrumar o projeto inteiro.',r:'Lê o git diff, roda o ESLint e o ruff do projeto (sem ruff, pula com aviso) e lê os SARIF de --sarif. Modo em ci.newCodeFindings.',x:['qg newcode','qg newcode --base origin/main --json','qg newcode --sarif semgrep.sarif','qg newcode --strict   # bloqueia mesmo em advisory'],j:true},
```
