# Mudanças de documentação para o integrador

Spec 010, regras de PR declarativas (`qg rules`, `scripts/pr-rules.cjs`).

## README.md

### Tabela de comandos (grupo Validar, depois de `qg commits`)

```md
| | `qg rules` | Regras de PR do repo (`ci.prRules`): arquivos, tamanho, título, corpo e labels |
```

### Tabela do catálogo (linha de PR e CI)

Trocar:

```md
| `pr-comment.js`, `pr-size.cjs`, `pr-snapshot.cjs`, `babysit-loop.cjs`, `ci-diagnose.cjs` | core | PR e CI |
```

por:

```md
| `pr-comment.js`, `pr-rules.cjs`, `pr-size.cjs`, `pr-snapshot.cjs`, `babysit-loop.cjs`, `ci-diagnose.cjs` | core | PR e CI |
```

### Tabela da Policy (depois de `ci.prSize`)

```md
| `ci.prRules` | Regras de PR declarativas (`qg rules`): mudou X sem Y, caminhos proibidos, tamanho, título, corpo e labels |
```

### Seção nova, depois da tabela da Policy

````md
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
````

## README.en.md

### Commands table (Validate group, after `qg commits`)

```md
| | `qg rules` | Repo PR rules (`ci.prRules`): files, size, title, body and labels |
```

### Catalog table

Add `pr-rules.cjs` to the PR and CI row, as in the Portuguese README.

### Policy table (after `ci.prSize`)

```md
| `ci.prRules` | Declarative PR rules (`qg rules`): changed X without Y, forbidden paths, size, title, body and labels |
```

### New section after the Policy table

````md
#### PR rules (`ci.prRules`)

Repo-specific rules in the spirit of danger-js, but declarative: the gate never runs project code. Each rule has an `id`, a `level` (`warn` only warns, `fail` exits 1), a `message` and one or more conditions. A rule fires when **all** of its conditions hold.

| Condition | Fires when |
|---|---|
| `changed: [globs]` | a changed file matches |
| `notChanged: [globs]` | no changed file matches |
| `whenChanged` + `requireChanged` | something in `whenChanged` changed and nothing in `requireChanged` did |
| `forbidChanged: [globs]` | a changed file matches (the report lists which) |
| `maxFiles: n` | more than `n` files changed |
| `maxLines: n` | more than `n` changed lines (lockfiles, `dist/`, `build/` and `coverage/` don't count) |
| `titlePattern: "regex"` | the PR title does not match |
| `bodyRequired: true` | the PR body is empty |
| `labelsRequired: [labels]` | a label is missing |

Globs: `**` crosses folders, `*` does not, and the pattern matches the whole path from the repo root (`CHANGELOG.md` only at the root; `**/package.json` anywhere).

(Same JSON example as the Portuguese README; translate the `message` texts.)

- `qg rules` runs against `origin/<base branch>`; `--base <ref>` changes the base, `--json` prints the result and `--sarif <file>` writes SARIF (`qg-pr-rules`).
- Title, body and labels come from `gh pr view`. Without `gh` or without a PR, rules using `titlePattern`, `bodyRequired` or `labelsRequired` are skipped with a warning; the rest still run.
- In CI, the "Regras de PR" step runs on pull requests only and reads the PR data from the event. Without `ci.prRules` it prints `SKIPPED`.
- An invalid rule (unknown key, no condition, a regex that does not compile, `whenChanged` without `requireChanged`) exits 2 and names the rule and field.
- Changing labels or editing the title does not rerun the workflow; the next push re-evaluates.
````

## docs/guia.html

### Tabela de Configuração, depois da linha de `ci.prSize`

```html
      <tr><td><code>ci.prRules</code></td><td>Regras de PR do repo, sem executar código: mudou <code>src/</code> sem teste, <code>package.json</code> sem lockfile, caminho proibido, PR grande, título fora do padrão, corpo vazio, label faltando. <code>warn</code> avisa; <code>fail</code> reprova. Teste local: <code>qg rules</code>.</td></tr>
```

### Bloco de exemplo logo depois da tabela (antes de "Variáveis de ambiente")

```html
  <h3>Regras de PR</h3>
  <p>Cada regra dispara quando todas as condições valem. <code>**</code> atravessa pastas e o padrão vale para o caminho a partir da raiz.</p>
  <pre><code>"prRules": [
  { "id": "src-sem-teste", "level": "warn", "message": "Mudou src/ sem teste",
    "whenChanged": ["src/**"], "requireChanged": ["**/*.test.*"] },
  { "id": "lockfile", "level": "fail", "message": "package.json sem lockfile",
    "whenChanged": ["package.json"], "requireChanged": ["package-lock.json"] },
  { "id": "dist", "level": "fail", "message": "dist/ é gerado", "forbidChanged": ["dist/**"] },
  { "id": "pr-grande", "level": "warn", "message": "PR grande", "maxLines": 600 },
  { "id": "descricao", "level": "warn", "message": "Descreva o PR", "bodyRequired": true }
]</code></pre>
```

(Use as classes de `<pre>` que o guia já usa nos outros exemplos.)

## CHANGELOG.md (`## Unreleased`)

```md
- Added declarative PR rules in `policy.ci.prRules` and `qg rules` (`scripts/pr-rules.cjs`, core). Each rule has `id`, `level` (`warn` or `fail`), `message` and conditions that must all hold: `changed`, `notChanged`, `whenChanged` + `requireChanged`, `forbidChanged`, `maxFiles`, `maxLines` (lockfiles and build output excluded, as in `pr-size`), `titlePattern`, `bodyRequired` and `labelsRequired`. No project code runs. PR title, body and labels come from `gh pr view` locally and from the event in CI; without them those rules are skipped with a warning. Text, `--json` and `--sarif` output; exit 1 when a `fail` rule fires, 2 for an invalid rule or regex. The repo workflow and the generated Node workflow get a "Regras de PR" step on pull requests that prints `SKIPPED` when there are no rules.
```
