# Mudanças para o integrador: `scripts/qg.cjs`

Nenhum script novo (nada muda em `scripts/lib/catalog.cjs`). Só a ajuda do `qg diff`.

Em `scripts/qg.cjs`, no objeto de ajuda, troque o bloco `diff` atual:

```js
  diff: [
    'Cobertura só das linhas que mudaram, contra a branch base (policy.install.branches[0]).',
    'lê coverage/lcov.info e o git diff',
    ['qg diff', 'qg diff --base origin/main'],
  ],
```

por:

```js
  diff: [
    'Cobertura só das linhas que mudaram, contra a branch base (policy.install.branches[0]). JS/TS e Python.',
    'lê LCOV ou Cobertura XML (coverage/lcov.info, coverage.xml, coverage/coverage.xml, coverage/cobertura-coverage.xml; todos os que existirem) e o git diff; formato desconhecido sai com 2',
    ['qg diff', 'qg diff --base origin/main', 'qg diff --coverage coverage.xml'],
  ],
```

`--coverage` é repetível; `--lcov` continua funcionando como sinônimo.
