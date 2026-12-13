# Mudanças fora da frente 008 (para o integrador aplicar)

Nenhum script novo: o catálogo (`scripts/lib/catalog.cjs`) não muda. O mapa de scripts do `qg newcode` também não muda (`--sarif` e as outras opções passam direto para o `new-code-findings.cjs`).

## 1. `scripts/qg.cjs`: ajuda do `qg newcode`

Trocar a entrada `newcode: [...]` da ajuda por comando por:

```js
  newcode: [
    'Achados só nas linhas que o PR adicionou, de várias ferramentas, com o nome da ferramenta em cada achado. ESLint nos .js/.cjs/.mjs/.jsx/.ts/.tsx alterados (a config do projeto decide o que é lintado). Ruff nos .py alterados: usa o ruff do .venv/ ou venv/ do projeto (inclusive o criado pelo uv) e, se o pyproject.toml cita ruff ou há ruff.toml, o ruff do PATH; sem ruff, pula com aviso e não falha. --sarif <arquivo> (repetível) filtra o SARIF de qualquer ferramenta (Semgrep, CodeQL, golangci-lint...). Modo em ci.newCodeFindings: advisory (padrão, sai 0) ou block (sai 1).',
    'lê o git diff, roda o eslint e o ruff do projeto e lê os SARIF passados (caminho relativo à raiz do repo)',
    [
      'qg newcode',
      'qg newcode --base origin/main --json',
      'qg newcode --strict   # bloqueia mesmo com a policy em advisory',
      'qg newcode --sarif semgrep.sarif',
      'qg newcode --sarif codeql/csharp.sarif --sarif golangci.sarif --json',
    ],
  ],
```

## 2. Menu (`scripts/qg.cjs`), item `newcode` do grupo "Validar"

Trocar o `desc`:

```js
        desc: 'lint (ESLint, ruff, SARIF) só nas linhas novas (ci.newCodeFindings)',
```
