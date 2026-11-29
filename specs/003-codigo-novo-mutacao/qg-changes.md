# Mudanças fora da frente 003 (para o integrador aplicar)

## 1. `scripts/qg.cjs` (frente 004): comandos `qg newcode` e `qg newdup`

Dois comandos, um por script, no mesmo padrão do `diff` (base padrão = `origin/<baseBranch>`; `--base` explícito ganha). Os dois leem `ci.newCodeFindings` da policy do projeto, então rodam igual ao CI.

No mapa de scripts (ao lado de `diff:`):

```js
  newcode: {
    script: 'new-code-findings.cjs',
    args: (cwd, extras) => (extras.includes('--base') ? [] : ['--base', `origin/${baseBranch(cwd)}`]),
  },
  newdup: {
    script: 'new-code-duplication.cjs',
    args: (cwd, extras) => (extras.includes('--base') ? [] : ['--base', `origin/${baseBranch(cwd)}`]),
  },
```

Em `NEEDS_PROJECT`: acrescentar `'newcode'` e `'newdup'`.

Na ajuda por comando (ao lado de `diff: [...]`):

```js
  newcode: [
    'Achados de lint (ESLint) só nas linhas que o PR adicionou. Modo em ci.newCodeFindings: advisory (padrão, sai 0) ou block (sai 1).',
    'lê o git diff e roda o eslint do projeto',
    ['qg newcode', 'qg newcode --base origin/main --json', 'qg newcode --strict   # bloqueia mesmo com a policy em advisory'],
  ],
  newdup: [
    'Clones do jscpd que envolvem linhas adicionadas pelo PR. Mesmo modo (ci.newCodeFindings). Sem jscpd no projeto, pula com aviso.',
    'lê o git diff e roda o jscpd do projeto (relatório em .quality-gate/reports/jscpd/)',
    ['qg newdup', 'qg newdup --report .quality-gate/reports/jscpd/jscpd-report.json', 'qg newdup --strict'],
  ],
```

No menu, grupo "Validar", depois do item `diff`:

```js
      {
        key: 'n',
        name: 'newcode',
        icon: 0xf0c19,
        title: 'Código novo',
        desc: 'lint só nas linhas novas (ci.newCodeFindings)',
      },
      {
        key: 'u',
        name: 'newdup',
        icon: 0xf0c19,
        title: 'Duplicação nova',
        desc: 'clones do jscpd nas linhas novas',
      },
```

(Conferir se as teclas `n`/`u` e o ícone estão livres no menu da 004.) Testes sugeridos no `qg.test.cjs`: `qg help newcode`/`qg help newdup` listam os exemplos; os dois resolvem o script certo e injetam `--base origin/<base>` quando ausente.

## 2. `.quality-gate/policy.schema.json`: chave `ci.newCodeFindings`

O bloco `ci` tem `additionalProperties: false`. Dentro de `ci.properties`, depois de `prSize`:

```json
        "newCodeFindings": {
          "type": "string",
          "enum": ["advisory", "block"],
          "default": "advisory",
          "description": "Lint e duplicação no código novo (new-code-findings.cjs, new-code-duplication.cjs): advisory só lista; block sai com 1 se houver achado nas linhas adicionadas."
        }
```

## 3. Cópia para projetos (frente 005, se o instalador lista arquivos)

`scripts/new-code-duplication.cjs` é novo e depende de `scripts/new-code-findings.cjs` e `scripts/lib/diff-coverage.cjs`: deve ir junto com o `new-code-findings.cjs` onde ele for copiado.
