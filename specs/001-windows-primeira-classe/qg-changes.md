# Mudanças no qg.cjs (frente 001)

`qg pr --staged` já funciona hoje (argumentos extras passam adiante e `--staged` vence `--profile pr`). Falta só a ajuda.

Em `scripts/qg.cjs`, no objeto `DETAILS`, trocar a entrada `pr` por:

```js
  pr: [
    'Roda a validação local do PR: install, lint, testes, build, ratchet e segredos. Com --staged, só os arquivos em stage: secret-scan, prettier e eslint em paralelo (sai 0 se nada estiver em stage).',
    'grava .quality-gate/reports/local-validation.json (o --staged não grava relatório)',
    ['qg pr', 'qg pr --staged   # rápido, para o pre-commit'],
  ],
```

Se algum teste do `qg.test.cjs` comparar o texto da ajuda do `pr`, ajustar junto.

# Outras frentes: `gh` falso no Windows (mesma causa do fleet-github.e2e)

`scripts/qg-status.test.cjs` ("qg status CLI reads origin and the gh output...") está com `skip: process.platform === 'win32'` sem o motivo escrito (fere o FR-001). A causa é a mesma do e2e do fleet: o `gh` falso é um shell script sem extensão no PATH, que o `execFileSync` do Windows nunca executa. Correção sugerida para a frente dona do `qg-status.cjs`/`lib/github.cjs`:

1. Mover `ghInvocation` de `scripts/fleet-github.cjs` para `scripts/lib/github.cjs` (exportar) e usar nos `exec('gh', ...)` padrão de `qg-status.cjs`, `lib/code-alerts.cjs`, `lib/github.cjs`, `eval-sample.cjs`, `pr-ai-review.cjs`, `pr-inline-suggest.cjs`.
2. No teste, gravar o `gh` falso como `gh.cjs` em Node e passar `QG_GH: <caminho>` no `env` em vez de mexer no PATH; tirar o `skip`.
