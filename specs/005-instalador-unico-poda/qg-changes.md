# Mudanças para o integrador (arquivos fora da frente 005)

O `init --mode` já funciona pelo `qg.cjs` atual (`COMMANDS.init` repassa os argumentos ao
`init.cjs`). Faltam `fix`, `hook` e a ajuda. O `QualityGate.ps1` desta frente já chama
`scripts/qg.cjs fix` e `scripts/qg.cjs hook <ação> --root <dir>`: sem as mudanças abaixo, `-Fix`
e `-Hook` respondem "comando desconhecido" (exit 2) em vez de rodar.

## 1. `scripts/qg.cjs`

### `COMMANDS`: incluir depois de `status`

```js
  fix: { script: 'local-validate.cjs', args: ['--fix'] },
  // hook.cjs exige a ação primeiro e recusa ação desconhecida com exit 2 (o git-hooks.cjs
  // trataria "status" como install). Sem defaults: o --root padrão é o cwd.
  hook: { script: 'hook.cjs', args: [] },
```

### `NEEDS_PROJECT`: incluir `'fix'` e `'hook'`.

### `GROUPS` → grupo `Manutenção`, antes do item `init`

```js
      {
        key: 'x',
        name: 'fix',
        icon: 0xf0ad,
        title: 'Corrigir',
        desc: 'linters e formatters em modo fix',
      },
      {
        key: 'k',
        name: 'hook',
        icon: 0xf0841,
        title: 'Hooks git',
        desc: 'pre-push e pre-commit (install, uninstall, status)',
        menu: false,
      },
```

(`hook` fica fora do menu porque precisa da ação; `k` já é "subir" no menu, por isso `menu: false`.
Se preferir no menu, troque a tecla e o `run` passa a ser `qg hook status`.)

### `DETAILS`: trocar `init` e incluir `fix` e `hook`

```js
  init: [
    'Instala ou atualiza o gate num projeto. company (padrão): só o gate, sem Sonar nem extras. personal: o antigo qg-init (workflows extras, .codex, Sonar com --sonar, setup.js do GitHub). Nenhum modo commita; scripts experimentais só com --with-experimental.',
    'grava scripts/, .quality-gate/, o workflow e o script "qg" do package.json',
    [
      'node <checkout-do-gate>/scripts/qg.cjs init --branches dev,main',
      'qg init --mode personal --sonar --skip-github',
      'qg init --with-experimental   # inclui ai-evals-gate, ast-graph, boundary-gate, eval-sample',
    ],
  ],
  fix: [
    'Roda os linters e formatters do projeto em modo fix (local-validate --fix).',
    'altera os arquivos do projeto',
    ['qg fix'],
  ],
  hook: [
    'Instala, remove ou mostra os hooks git do gate. status respeita core.hooksPath.',
    'grava em .git/hooks (pre-push, pre-commit)',
    ['qg hook status', 'qg hook install', 'qg hook install --hook pre-commit', 'qg hook uninstall'],
  ],
```

### Testes sugeridos (`scripts/qg.test.cjs`)

```js
test('qg fix e qg hook resolvem para local-validate --fix e hook.cjs', () => {
  const root = path.resolve(__dirname, '..');
  assert.deepEqual(resolve(['fix'], root).run.args, ['--fix']);
  const hook = resolve(['hook', 'status'], root).run;
  assert.match(hook.script, /hook\.cjs$/);
  assert.deepEqual(hook.args, ['status']);
  for (const name of ['init', 'fix', 'hook']) assert.ok(DETAILS[name], name);
});
```

## 2. `.quality-gate/policy.schema.json` (`install`)

O validador (`lib/policy.cjs`) não olha `install`, então nada quebra hoje; o schema só fica
desatualizado para editores. Trocar o bloco `install.properties`:

```json
        "mode": { "enum": ["full", "company", "personal"] },
        "experimental": { "type": "boolean" },
        "sonar": { "type": "boolean" },
        "sonarOrg": { "type": "string", "minLength": 1 },
```

(mantendo `runsOn`, `branches` e `secretScanIgnore` como estão).

## 3. `scripts/doctor.cjs` (frente 001)

- `installMode` devolve `personal` para instalações novas do modo pessoal; `requiredFiles` trata
  tudo que não é `company` como `full` (correto). Mas exige `sonar-project.properties` mesmo
  quando `policy.install.sonar === false`: no modo personal sem `--sonar` o doctor acusa arquivo
  faltando. Sugestão: em `requiredFiles(mode, policy)`, tirar `sonar-project.properties` quando
  `policy?.install?.sonar === false`.
- Opcional: listar como aviso os scripts experimentais instalados (`require('./lib/catalog.cjs')`).
