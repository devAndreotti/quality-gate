# Mudanças fora do escopo da frente 002 (para o integrador)

## 1. `scripts/qg.cjs` — ajuda (`DETAILS`)

`qg secrets --update-baseline` já funciona sem mudar o `qg` (os argumentos extras são repassados e o
modo padrão do secret-scan é `--all`). Só a ajuda precisa mudar. Substituir as entradas `secrets` e
`coverage` de `DETAILS` por:

```js
  coverage: [
    'Compara cobertura e tamanho de arquivo com scripts/baseline.json. --sarif <arquivo> grava as regressões em SARIF (qg-ratchet).',
    'lê coverage/ (rode os testes com coverage antes)',
    [
      'qg coverage',
      'qg coverage report',
      'qg coverage update   # aceita os números atuais como novo baseline',
      'qg coverage check --sarif .quality-gate/reports/ratchet.sarif',
    ],
  ],
```

```js
  secrets: [
    'Procura chaves, tokens e senhas. Falha só em achado novo: os aceitos ficam em .quality-gate/secrets-baseline.json (impressão digital, sem o segredo). Comentário "qg:allow <motivo>" no fim da linha ignora aquela linha. Alta entropia e tokens em base64 saem como aviso (desliga com policy.secretScan.entropy: false).',
    'lê os arquivos do repo (ou o diff, ou o histórico); --update-baseline grava o baseline; --sarif grava SARIF (qg-secrets)',
    [
      'qg secrets --all',
      'qg secrets --diff',
      'qg secrets --history',
      'qg secrets --update-baseline   # aceita os achados atuais',
      'qg secrets --all --sarif .quality-gate/reports/secrets.sarif',
    ],
  ],
```

## 2. `.quality-gate/policy.schema.json` e `scripts/lib/policy.cjs`

O secret-scan lê `policy.secretScan.entropy` direto do `policy.json` (ausente = ligado). Para a
policy validar com a chave, adicionar em `properties` do nível superior do schema:

```json
    "secretScan": {
      "type": "object",
      "properties": {
        "entropy": { "type": "boolean" }
      },
      "additionalProperties": false
    },
```

e, em `validatePolicy` (`scripts/lib/policy.cjs`), antes do `return errors;`:

```js
  if (policy?.secretScan?.entropy != null && typeof policy.secretScan.entropy !== 'boolean') {
    errors.push('secretScan.entropy precisa ser boolean');
  }
```

## 3. Action pinada

`github/codeql-action/upload-sarif@33d7b85da1a04171e211befe2c739303b9a4c066 # v4.39.3` — SHA do
commit obtido com `gh api repos/github/codeql-action/git/ref/tags/v4.39.3` (tag anotada
`f3bbb05…` desreferenciada para o commit). É o mesmo pin já usado em `codeql.yml`, `scorecard.yml` e
`semgrep.yml`, para o Dependabot atualizar tudo junto (a última tag em 29/11 era v4.39.5,
`915412ff23e8b7659517e607487dbeae018f2934`).
