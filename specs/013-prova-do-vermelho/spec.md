# Feature Specification: Prova do vermelho

**Feature Branch**: `feat/qg-red`
**Created**: 2026-12-01
**Status**: Draft
**Input**: cobertura e diff coverage respondem "a linha rodou?", não "o teste conferiu o resultado?". No piloto do Stryker, `scripts/lib/console-ui.cjs` é coberto pela suíte e mesmo assim 142 de 248 mutantes sobrevivem (42,7%). Os 810 testes do repo têm assert; o problema é assert fraco. O `qg testfirst` (spec 012) olha a ordem dos commits, que não prova nada: um teste commitado antes do código pode passar com qualquer código. A prova é executar: o teste novo de um PR que muda comportamento precisa falhar no código antigo.

## User Scenarios & Testing

### US1 - O teste novo precisa falhar no código antigo (P1)

Quem revisa um PR roda `qg red` (ou o passo do CI) e vê, por arquivo de teste alterado, se os testes novos ficaram vermelhos no código de produção da base. Teste novo que passa no código antigo não verifica a mudança.

**Cenários de aceite**:

1. **Dado** um PR com commit `fix:` que muda `src/sum.cjs` e adiciona em `test/sum.test.cjs` um teste que confere o valor novo, **Quando** rodo `qg red`, **Então** o teste aparece como vermelho no código antigo, o status é PASSED e o exit é 0.
2. **Dado** um PR com commit `feat:` que muda `src/sum.cjs` e adiciona um teste fraco (passa com o código antigo também), **Quando** rodo `qg red` com `ci.redCheck.mode: "block"`, **Então** a saída lista o arquivo e o nome do teste como "verde no código antigo", o status é FAILED e o exit é 1. Com `advisory`, o status é WARNED e o exit é 0.
3. **Dado** um arquivo de teste que já existia na base e ganhou um teste novo, **Quando** rodo `qg red`, **Então** só o teste novo é cobrado; os testes que já existiam (pelo nome completo, incluindo `describe`) podem passar no código antigo sem violação.
4. **Dado** um PR que cria um módulo novo `src/novo.cjs` e o teste dele, **Quando** rodo `qg red`, **Então** o arquivo de teste aparece como "vermelho por carga" (o módulo não existe na base), sem violação, e o status é PASSED.
5. **Dado** um PR com commit `chore:` (ou `refactor:`, `test:`, qualquer tipo) que muda `src/sum.cjs` e adiciona um teste fraco, **Quando** rodo `qg red` em `block`, **Então** o status é FAILED, como no cenário 2: o tipo do commit não decide (quem escolhe o tipo é o autor; `chore:` não pode desligar o gate). Teste novo que só guarda comportamento existente (refatoração, teste de regressão) leva `[regressão]` no nome (cenário 11). _(Antes: só PR com `feat`/`fix` era cobrado; mudou em 2026-12-01 depois da avaliação.)_
6. **Dado** um PR sem teste alterado, ou só com testes alterados, **Quando** rodo `qg red`, **Então** o status é SKIPPED com o motivo, exit 0.
7. **Dado** `ci.redCheck` ausente (modo `off`), **Quando** o passo do CI roda com `--ci`, **Então** sai SKIPPED sem executar nada; **Quando** rodo `qg red` à mão, **Então** roda como advisory.
8. **Dado** `ci.redCheck.mode` inválido, ou uma base que não existe, **Quando** rodo `qg red`, **Então** o exit é 2 com a mensagem do erro.
9. **Dado** um PR `feat` que muda um arquivo de config lido pelo teste (ex.: `.quality-gate/policy.json`, um YAML, um `.mjs`) e um teste novo que confere o valor novo, **Quando** rodo `qg red`, **Então** o teste fica vermelho: todo arquivo alterado que não é teste volta para a base, não só código. (Achado ao rodar o gate neste PR.)
10. **Dado** um teste novo com `[regressão]` no nome (guarda de comportamento que não muda), **Quando** ele passa no código antigo, **Então** não é violação: aparece em `guards` e na saída como guarda.
11. **Dado** qualquer execução, **Quando** termina, **Então** o worktree temporário foi removido (`git worktree list` só mostra o checkout original) e o checkout do usuário não mudou.

### US2 - Mutação bloqueante no código novo deste repo (P1)

O job `mutation` do `quality-extras.yml` deste repo era o piloto: 2 arquivos fixos, advisory, sem o `mutation-gate.cjs`. Ligar `ci.mutation.mode: "block"` na policy não mudava nada.

**Cenários de aceite**:

1. **Dado** um PR que adiciona linhas em `scripts/x.cjs` e o repo tem `scripts/x.test.cjs`, **Quando** o job `mutation` roda, **Então** o Stryker muta só as faixas de linhas adicionadas (`scripts/x.cjs:10-14`), roda só `scripts/x.test.cjs`, e `node scripts/mutation-gate.cjs --base origin/main` decide pelo modo da policy, sem `continue-on-error` no job.
2. **Dado** um arquivo de `scripts/lib/y.cjs` alterado, **Então** o teste que roda é `scripts/lib-y.test.cjs` (convenção do repo); sem ele, os testes que fazem `require('./lib/y.cjs')`. Cada arquivo de produção roda num `stryker run` próprio, só com os seus testes.
3. **Dado** um arquivo de produção alterado sem teste correspondente, **Então** ele fica fora do `mutate` e aparece em `untested`; nenhum teste roda por ele.
4. **Dado** `QG_MUTATION_BASE` e `QG_MUTATION_GROUP` ausentes (uso local, `npm run mutation:pilot`), **Quando** a config carrega, **Então** ela muta inteiros os arquivos do baseline (US3) com a união dos testes deles; com o baseline inicial, é o piloto de antes (`scripts/lib/diff-coverage.cjs` e `scripts/lib/console-ui.cjs`, com `node --test scripts/lib-diff-coverage.test.cjs scripts/lib-utilities.test.cjs`).

### US3 - Ratchet do score de mutação no código antigo (P2)

A mutação da US2 olha só as linhas novas: a dívida antiga (`console-ui.cjs` em 42,7%) fica invisível. O ratchet trava o score dos arquivos listados num baseline, como o ratchet de cobertura faz com a cobertura.

**Cenários de aceite**:

1. **Dado** `scripts/mutation-baseline.json` com `scripts/lib/console-ui.cjs` em 42,74 e um PR que altera esse arquivo, **Quando** o job `mutation` roda, **Então** o arquivo é mutado **inteiro** (não só as linhas novas), com os testes listados no baseline, e o `mutation-gate.cjs --baseline` reprova (`block`, exit 1) se o score do arquivo inteiro ficar abaixo de 42,74 − 0,5.
2. **Dado** o score igual ou acima, **Então** passa, e acima do baseline a saída sugere `--update-baseline`.
3. **Dado** `node scripts/mutation-gate.cjs --report <r> --update-baseline --baseline <b>`, **Então** o baseline recebe o score atual (2 casas) de cada arquivo do relatório que já estava nele, mantém os `tests` e os outros arquivos, e sai 0. Arquivo novo entra no baseline à mão (com `tests`).
4. **Dado** um push na `main`, **Quando** o job roda, **Então** muta inteiros os arquivos do baseline (um `stryker run` por arquivo) e confere o baseline.

## Contrato (para os testes)

### Ratchet de mutação (US3)

`scripts/mutation-baseline.json`: `{ "<arquivo>": { "score": number, "tests": string[] } }`.

Em `scripts/lib/mutation-scope.cjs`:

- `readBaseline(root) => object`: o JSON de `scripts/mutation-baseline.json`, ou `{}` se não existir.
- `scopeFromDiff(diffText, testFiles, baseline = {})`: arquivo do diff que está no baseline vira grupo com `mutate: [arquivo]` (inteiro, sem faixa) e `tests` = os `tests` do baseline (sem procurar por nome ou `require`), mesmo que a linha adicionada esteja vazia. Os outros, como antes.
- `baselineScope(baseline) => { mutate, tests, untested: [], groups }`: um grupo por arquivo do baseline, `mutate: [arquivo]`, `tests` do baseline, na ordem das chaves.
- `mutationScope({ root, base })`: com `base`, `scopeFromDiff(diff, testFiles, readBaseline(root))`; sem `base` (`null`/vazio), `baselineScope(readBaseline(root))`.

`stryker.pilot.config.mjs`: o escopo é `mutationScope({ root: cwd, base: QG_MUTATION_BASE || null })`; com `QG_MUTATION_GROUP=<i>`, só o grupo `i` (JSON em `reports/mutation/group-<i>.json`); sem ele, a união (JSON em `reports/mutation/mutation.json`).

Em `scripts/mutation-gate.cjs`:

- `fileScores(report) => { [arquivo]: number }`: score de **todos** os mutantes de cada arquivo (fórmula do Stryker), arredondado em 2 casas; arquivo sem mutante detectável fica de fora. Caminho com `/`.
- `compareBaseline(scores, baseline, tolerance = 0.5) => { regressions: Array<{ file, score, baseline }>, improved: Array<{ file, score, baseline }> }`: só arquivos presentes nos dois; regressão quando `score < baseline.score - tolerance`; melhora quando `score > baseline.score`.
- `updateBaseline(baseline, scores) => object`: novo baseline com `score` atualizado só para arquivos que já estavam nele.
- CLI `--baseline <arquivo>`: soma-se ao `--base` (os dois podem reprovar); regressão reprova em `block` (exit 1) e avisa em `advisory`; a saída lista cada regressão com os dois números. `--update-baseline` (exige `--baseline`) grava o arquivo e sai 0.

Job `mutation`: PR e push rodam os grupos (`QG_MUTATION_BASE` só no PR), `--merge`, e `mutation-gate.cjs --baseline scripts/mutation-baseline.json` (no PR também `--base origin/main`).

### Orquestração do `red-check.cjs` (testável rápido)

A mutação mostrou 417 mutantes sobreviventes no `red-check.cjs`, quase todos na orquestração, que só os testes `.e2e` exercitavam. Ela passa a ser exportada e testável sem `node --test` aninhado (o runner pode ser um `ci.redCheck.command` que só grava o JUnit):

- `planRun({ changes, command, runner }) => { skip?: string, tests, prod }` (pura). `changes` vem do `parseNameStatus`. `tests`: status `A`/`M` e nome de teste executável (`*.test.*`/`*.spec.*` JS/TS, `test_*.py`, `*_test.py`); `prod`: tudo que não é teste (regra do parágrafo "Execução"). `skip`, nesta ordem: sem `tests` -> `'nenhum arquivo de teste novo ou alterado'`; sem `prod` -> `'nenhum arquivo além de testes alterado'`; `runner` (nome de outro runner) sem `command` e com algum teste não `.py` -> `'projeto usa <runner>: defina ci.redCheck.command com {file} e {junit}'`.
- `parseNameStatus(text) => Array<{ status, file }>`: linhas `X\tcaminho` do `git diff --name-status --no-renames`; `status` é a primeira letra; `\` vira `/`; linhas vazias e CRLF ignorados.
- `parseArgs(argv)`: padrão `{ base: null, root: process.cwd(), json: false, report: null, ci: false }`; `--base`/`--report`/`--root` exigem valor (ausente ou começando com `--` -> lança `"<flag> exige um valor"`); desconhecido -> lança `"argumento desconhecido: <arg>"`.
- `runnerFor(tree, file, junit, command) => { cmd, args, cwd, shell? }`: com `command`, `cmd` é o template com `{file}` e `{junit}` trocados (valor com caractere fora de `[\w./:\\-]` vai entre aspas duplas, como `JSON.stringify`), `args: []`, `cwd: tree`, `shell: true`; `.py` -> `{ cmd: 'uv', args: ['run','pytest',<arquivo relativo ao pythonRoot>,'--junitxml',junit,'-q','-p','no:cacheprovider'], cwd: pythonRoot }`; senão `{ cmd: process.execPath, args: ['--test','--test-reporter=junit','--test-reporter-destination=' + junit, file], cwd: tree }`.
- `pythonRoot(tree, file)`: pasta mais próxima do arquivo, dentro de `tree`, com `pyproject.toml`; senão `tree`.
- `childEnv(env)`: cópia sem `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `NODE_TEST_CONTEXT`, `NODE_V8_COVERAGE`; não altera a entrada.
- `otherRunner(root)`: `'jest'`, `'vitest'` ou `'mocha'` (o primeiro nessa ordem presente em `dependencies` ou `devDependencies` do `package.json` de `root`), senão `null` (sem `package.json` ou JSON inválido também `null`).
- `readRedCheckPolicy(root) => { mode, command }`: sem policy ou sem a chave, `{ mode: 'off', command: null }`; modo inválido lança erro que cita `ci.redCheck.mode`.
- `linkDependencies(root, tree, testFiles)`: cria em `tree` um link para `node_modules` e `.venv` de `root` (e, para teste `.py`, também na pasta do `pythonRoot`), só quando a origem existe e o destino não.
- `runTests(tree, file, command, env, label) => casos`: roda o runner e lê o JUnit de `<tree>/.qg-red/<label>-<basename do arquivo>.xml` (é o `{junit}` passado ao runner); sem JUnit gerado, lança erro que cita o arquivo e `JUnit`.
- `checkFiles({ root, mergeBase, prod, tests, command, env, git }) => resultados do classifyFile`: worktree temporário no HEAD, `prod` volta para o `mergeBase` (status `A` é apagado), roda a versão da base (status `M`) e a do PR de cada teste; o worktree é removido sempre, inclusive quando o runner falha.
- `makeGit(env) => (cwd, args) => stdout`.
- `isBehaviorCommit` sai do contrato (o tipo do commit não decide mais).

### `scripts/lib/mutation-scope.cjs` (US2)

CommonJS, só biblioteca padrão. Exporta:

- `addedRanges(lines: number[]) => Array<[number, number]>`: junta números de linha consecutivos em faixas, ordenadas (`[3,4,5,9] -> [[3,5],[9,9]]`); entrada vazia -> `[]`.
- `scopeFromDiff(diffText: string, testFiles: Array<{ file: string, source: string }>) => { mutate: string[], tests: string[], untested: string[] }`
  - `diffText`: saída de `git diff --unified=0 <base>...HEAD`. Só arquivos de produção JS de `scripts/` (`.cjs`/`.js`, não `.mjs`, não `*.test.*`) com linha adicionada não vazia.
  - `mutate`: `"<arquivo>:<início>-<fim>"` por faixa de linhas adicionadas não vazias, na ordem do arquivo e da linha.
  - `groups`: um item por arquivo de produção com teste, `{ file, mutate: string[], tests: string[] }`, na ordem do diff. `tests` do grupo: o teste de mesmo nome pela convenção (`scripts/x.cjs` <-> `scripts/x.test.cjs`; `scripts/lib/y.cjs` <-> `scripts/lib-y.test.cjs`); **só se não houver**, os testes cujo `source` contém o caminho do módulo relativo a `scripts/` entre aspas (`'./lib/y.cjs'`, `"./x.cjs"`), como `require('./lib/console-ui.cjs')` no `lib-utilities.test.cjs`. Testes `*.e2e.test.cjs` nunca entram (lentos demais para rodar por mutante).
  - `tests`: união ordenada e sem repetição dos `tests` dos grupos.
  - `untested`: arquivos de produção com linha adicionada e sem teste correspondente (ficam fora do `mutate`).
- `mutationScope({ root, base }) => mesmo formato`, lendo o diff e os arquivos de `git ls-files "scripts/*.test.cjs"` do repo em `root`.

`stryker.pilot.config.mjs`: com `QG_MUTATION_BASE` e `QG_MUTATION_GROUP=<índice>`, `mutate` e `commandRunner.command` (`node --test <tests do grupo>`) vêm de `scope.groups[índice]` e o JSON vai para `reports/mutation/group-<índice>.json`; com só `QG_MUTATION_BASE`, a união (`scope.mutate`, `scope.tests`); sem nenhum, o piloto de antes (JSON em `reports/mutation/mutation.json`).

Job `mutation` (PR): um `stryker run` por grupo (cada um só com os testes do seu arquivo), depois `node scripts/lib/mutation-scope.cjs --merge reports/mutation` junta os `group-*.json` em `reports/mutation/mutation.json` (o `files` de todos), e o `mutation-gate.cjs` decide. `mergeReports(reports: object[]) => object`: o primeiro relatório com `files` = união dos `files` de todos.

Por custo: `scripts/red-check.test.cjs` fica só com as funções puras; a integração com git e node de verdade (cenários 1–9 e os testes de workflow/template) vai para `scripts/red-check.e2e.test.cjs`, que continua na suíte (`npm test` roda `scripts/*.test.cjs`).

Medido em 2026-12-01: `red-check.cjs` + `mutation-scope.cjs` dão 711 mutantes; com os 15 arquivos de teste da união por mutante, horas. `mutation-scope.cjs` sozinho com o próprio teste: 97 mutantes em 44 s.

### `scripts/red-check.cjs` (US1)

Script `scripts/red-check.cjs`, CommonJS, só biblioteca padrão do Node. Exporta:

- `parseJunit(xml: string) => Array<{ name: string, failed: boolean, skipped: boolean }>`
  - Um item por `<testcase>`. `name` é o nome completo: nomes dos `<testsuite>` ancestrais com `name` não vazio, mais o `name` do testcase, unidos por `" > "`. Entidades XML decodificadas (`&quot; &amp; &lt; &gt; &apos;` e numéricas).
  - `failed` = o testcase tem filho `<failure` ou `<error`. `skipped` = tem filho `<skipped`.
  - Valores de atributo podem conter `>` cru (o reporter do Node escreve `&lt;y>`).
- `isLoadError(cases, testFile) => boolean`: verdadeiro quando há exatamente um caso, ele falhou, e o nome (último segmento após `" > "`) é o nome do arquivo (`basename`) ou contém o nome sem extensão.
- `classifyFile({ file, before, after }) => { file, verdict, newTests, green, guards }`
  - `guards`: nomes dos testes novos com `[regressão]` no nome (sem diferenciar maiúsculas, aceita `regressao`); não entram em `green` nem decidem o veredito (um arquivo só com guardas é `'sem-teste-novo'`). `newTests` continua com todos os novos.
  - `after`: casos do teste do PR rodado no código da base. `before`: casos do teste da base rodado no código da base, ou `null` se o arquivo de teste é novo.
  - `verdict`: `'carga'` se `isLoadError(after, file)`; senão `'verde'` se algum teste novo não falhou; senão `'vermelho'` se há teste novo; senão `'sem-teste-novo'`.
  - Teste novo = caso de `after` não pulado cujo `name` não está nos nomes de `before` (`before` nulo ou com erro de carga conta como vazio).
  - `newTests`: nomes dos testes novos; `green`: nomes dos testes novos que não falharam.
- `evaluate({ files, mode, base, skippedReason }) => { status, exitCode, mode, base, files, counts, reason? }`
  - `skippedReason` não vazio: `status: 'skipped'`, `exitCode: 0`, `reason`.
  - `counts`: `{ vermelho, verde, carga, 'sem-teste-novo' }` por arquivo.
  - Algum `'verde'`: `failed`/1 em `block`, `warned`/0 nos outros modos. Senão `passed`/0.
- `formatText(result) => string`: primeira linha `Prova do vermelho: <STATUS>`; cada teste verde numa linha com o arquivo e o nome.
- `runCli(argv, io?) => number` (exit code). Opções: `--base <ref>`, `--root <dir>`, `--json`, `--report <arquivo>`, `--ci`. `io`: `{ stdout, stderr, env }` (funções de saída recebem uma string). Base padrão: `--base`, `BASE_SHA` ou `origin/<branch base>` (com fallback para a branch local sem remoto).

Execução: worktree temporário (`git worktree add --detach`) no HEAD; todo arquivo alterado que não é teste (código, config, workflow, docs; teste = `*.test.*`, `*.spec.*`, `test_*.py`, `*_test.py` ou dentro de `test/`, `tests/`, `__tests__/`) volta para o merge-base (os adicionados no PR são apagados); "sem código de produção alterado" (cenário 6) passa a ser "nenhum arquivo além de testes alterado"; para cada arquivo de teste alterado, roda a versão da base (se existir) e a do PR, cada uma com saída JUnit. Runner: `ci.redCheck.command` (com `{file}` e `{junit}`) se definido; `.py` com `uv run pytest <file> --junitxml <junit>`; JS com `node --test --test-reporter=junit`. Projeto JS com `jest`, `vitest` ou `mocha` nas dependências e sem `command`: SKIPPED com o motivo. `node_modules` e `.venv` do checkout entram no worktree por link.

Policy: `ci.redCheck: { mode: off|advisory|block, command?: string }`, padrão `off`.

## Requirements

- **FR-001**: `scripts/red-check.cjs` (core) conforme o contrato; `qg red` com tecla no menu; `--report` grava o JSON para o painel.
- **FR-002**: `ci.redCheck` no schema e no `validateIndependentChecks`.
- **FR-003**: o passo "Prova do vermelho" roda no job de testes do workflow gerado e no deste repo, com `--ci`; `qg pr` roda o passo quando o modo não é `off`.
- **FR-004**: este repo liga `ci.redCheck.mode: "block"` e `ci.mutation.mode: "block"`.
- **FR-005**: o typecheck (`npm run typecheck`) deixa de ser advisory no job `lint` do `quality-gate.yml` deste repo (sem `continue-on-error`): a dívida de tipos zerou.
- **FR-006**: `scripts/mutation-baseline.json` começa com `scripts/lib/diff-coverage.cjs` (tests `scripts/lib-diff-coverage.test.cjs`) e `scripts/lib/console-ui.cjs` (tests `scripts/lib-utilities.test.cjs`), com os scores medidos nesta branch.

## Fora de escopo

- Teste já existente cujo corpo mudou (mesmo nome): não é cobrado.
- Vermelho por carga não prova o assert do módulo novo; isso é papel da mutação no código novo (`ci.mutation`).
- Cartão no painel (fica para depois).
