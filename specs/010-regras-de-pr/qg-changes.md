# Mudanças para o integrador (arquivos compartilhados)

Spec 010, regras de PR declarativas. Script novo: `scripts/pr-rules.cjs`.

## 1. `scripts/lib/catalog.cjs`: `pr-rules.cjs` como `core`

No array `CORE`, em ordem alfabética, antes de `'pr-size.cjs'`:

```js
  'pr-rules.cjs',
```

Sem isso, o `catalog.test.cjs` ("catálogo classifica todo script de scripts/") falha. É a única falha da suíte neste worktree.

## 2. `scripts/qg.cjs`: comando `qg rules`

Teclas já usadas: `p c d l u s m v h n b e o f x k i` e `q` (sair). A tecla `r` está livre.

### GROUPS: grupo "Validar", depois do item `commits` (tecla `m`)

```js
      {
        key: 'r',
        name: 'rules',
        icon: 0xf0e1e,
        title: 'Regras de PR',
        desc: 'regras do repo em ci.prRules (arquivos, título, labels)',
      },
```

(`0xf0e1e` é `nf-md-format_list_checks`; troque se preferir outro ícone da tabela.)

### COMMANDS: depois de `commits`

```js
  // Base padrão: --base, BASE_SHA ou origin/<policy.install.branches[0]> (resolvida no script).
  rules: { script: 'pr-rules.cjs', args: [] },
```

### DETAILS: depois de `commits`

```js
  rules: [
    'Avalia as regras declarativas de policy.ci.prRules contra o diff da branch base: arquivos alterados (changed, notChanged, whenChanged + requireChanged, forbidChanged), maxFiles, maxLines e, com PR, titlePattern, bodyRequired e labelsRequired. Nenhum código do projeto é executado. Regra fail que dispara sai com 1; warn só avisa; regra ou regex inválida sai com 2. Sem prRules: SKIPPED.',
    'lê .quality-gate/policy.json, o git diff e o PR pelo gh pr view (sem gh, pula as regras de título, corpo e labels com aviso)',
    [
      'qg rules',
      'qg rules --base origin/main --json',
      'qg rules --sarif .quality-gate/reports/pr-rules.sarif',
    ],
  ],
```

### NEEDS_PROJECT: acrescentar `'rules'`

```js
const NEEDS_PROJECT = new Set([
  ...
  'newdup',
  'rules',
  'doctor',
  ...
]);
```

O `qg.test.cjs` pode ter um teste que confere GROUPS x COMMANDS x DETAILS; com os três trechos acima ele passa.

## 3. `scripts/lib/policy.cjs`: ligar a validação no `validatePolicy`

`pr-rules.cjs` não depende de `policy.cjs`, então o require não cria ciclo. No topo:

```js
const { validatePrRules } = require('../pr-rules.cjs');
```

Dentro de `validatePolicy`, antes do bloco `secretScan.entropy`:

```js
  errors.push(...validatePrRules(policy?.ci?.prRules));
```

`validatePrRules(undefined)` devolve `[]`, então policy sem `prRules` não muda. As mensagens seguem o padrão do arquivo (`ci.prRules[0].level precisa ser warn ou fail`, `ci.prRules[1].titlePattern regex invalida: ...`).

Teste sugerido em `scripts/lib-utilities.test.cjs` (junto dos outros do `validatePolicy`):

```js
test('validatePolicy valida ci.prRules', () => {
  const policy = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.quality-gate', 'policy.json'), 'utf8'));
  policy.ci.prRules = [{ id: 'x', level: 'block', message: 'm', titlePattern: '(' }];
  const errors = validatePolicy(policy).join('\n');
  assert.match(errors, /ci\.prRules\[0\]\.level precisa ser warn ou fail/);
  assert.match(errors, /ci\.prRules\[0\]\.titlePattern regex invalida/);
});
```

(Ajuste os imports ao que o arquivo já tem.)

## 4. `.quality-gate/policy.schema.json`: `ci.prRules`

Em `properties.ci.properties`, depois de `prSize`:

```json
        "prRules": {
          "type": "array",
          "description": "Regras de PR declarativas (scripts/pr-rules.cjs, qg rules). A regra dispara quando todas as condições valem.",
          "items": {
            "type": "object",
            "required": ["id", "level", "message"],
            "minProperties": 4,
            "properties": {
              "id": { "type": "string", "minLength": 1 },
              "level": { "type": "string", "enum": ["warn", "fail"] },
              "message": { "type": "string", "minLength": 1 },
              "changed": { "$ref": "#/$defs/prRuleGlobs" },
              "notChanged": { "$ref": "#/$defs/prRuleGlobs" },
              "whenChanged": { "$ref": "#/$defs/prRuleGlobs" },
              "requireChanged": { "$ref": "#/$defs/prRuleGlobs" },
              "forbidChanged": { "$ref": "#/$defs/prRuleGlobs" },
              "maxFiles": { "type": "integer", "minimum": 1 },
              "maxLines": { "type": "integer", "minimum": 1 },
              "titlePattern": { "type": "string", "minLength": 1, "format": "regex" },
              "bodyRequired": { "const": true },
              "labelsRequired": { "$ref": "#/$defs/prRuleGlobs" }
            },
            "dependentRequired": {
              "whenChanged": ["requireChanged"],
              "requireChanged": ["whenChanged"]
            },
            "additionalProperties": false
          }
        },
```

E na raiz do schema (crie `$defs` se não existir; se o schema usar `definitions`, troque o `$ref` para `#/definitions/prRuleGlobs`):

```json
  "$defs": {
    "prRuleGlobs": {
      "type": "array",
      "minItems": 1,
      "items": { "type": "string", "minLength": 1 }
    }
  }
```

`minProperties: 4` cobre "pelo menos uma condição"; a unicidade de `id` só o `validatePrRules` confere.

## 5. Workflow e template (já feitos nesta frente)

- `.github/workflows/quality-gate.yml`: passo "Regras de PR" no job `lint`, depois do "PR size", só em `pull_request`.
- `scripts/lib/workflow-templates.cjs` (`nodeWorkflow`): o mesmo passo no job `test` (o único com `fetch-depth: 0`), depois do upload do SARIF do ratchet, com `working-directory: .`.
- Título, corpo e labels vão pelo `env` (`PR_TITLE`, `PR_BODY`, `PR_LABELS: ${{ toJSON(github.event.pull_request.labels.*.name) }}`): nada é interpolado no shell e o job não precisa de `pull-requests: read`.
- "Só roda com `prRules`": o passo existe sempre e o script imprime `SKIPPED` e sai 0 quando `ci.prRules` falta ou está vazio (o GitHub Actions não lê a policy num `if:`).
- Limite conhecido: os eventos do workflow são `opened, synchronize, reopened`. Trocar label ou editar o título não reroda as regras até o próximo push. Acrescentar `edited, labeled, unlabeled` rodaria todos os jobs; fica para quando alguém usar `labelsRequired` de verdade.
