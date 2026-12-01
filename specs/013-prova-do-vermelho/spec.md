# Feature Specification: Prova do vermelho

**Feature Branch**: `feat/qg-red`
**Created**: 2026-12-01
**Status**: Draft
**Input**: cobertura e diff coverage respondem "a linha rodou?", não "o teste conferiu o resultado?". No piloto do Stryker, `scripts/lib/console-ui.cjs` é coberto pela suíte e mesmo assim 142 de 248 mutantes sobrevivem (42,7%). Os 810 testes do repo têm assert; o problema é assert fraco. O `qg testfirst` (spec 012) olha a ordem dos commits, que não prova nada: um teste commitado antes do código pode passar com qualquer código. A prova é executar: o teste novo de um PR que muda comportamento precisa falhar no código antigo.

## User Scenarios & Testing

### US1 - O teste novo precisa falhar no código antigo (P1)

Quem revisa um PR `feat`/`fix` roda `qg red` (ou o passo do CI) e vê, por arquivo de teste alterado, se os testes novos ficaram vermelhos no código de produção da base. Teste novo que passa no código antigo não verifica a mudança.

**Cenários de aceite**:

1. **Dado** um PR com commit `fix:` que muda `src/sum.cjs` e adiciona em `test/sum.test.cjs` um teste que confere o valor novo, **Quando** rodo `qg red`, **Então** o teste aparece como vermelho no código antigo, o status é PASSED e o exit é 0.
2. **Dado** um PR com commit `feat:` que muda `src/sum.cjs` e adiciona um teste fraco (passa com o código antigo também), **Quando** rodo `qg red` com `ci.redCheck.mode: "block"`, **Então** a saída lista o arquivo e o nome do teste como "verde no código antigo", o status é FAILED e o exit é 1. Com `advisory`, o status é WARNED e o exit é 0.
3. **Dado** um arquivo de teste que já existia na base e ganhou um teste novo, **Quando** rodo `qg red`, **Então** só o teste novo é cobrado; os testes que já existiam (pelo nome completo, incluindo `describe`) podem passar no código antigo sem violação.
4. **Dado** um PR que cria um módulo novo `src/novo.cjs` e o teste dele, **Quando** rodo `qg red`, **Então** o arquivo de teste aparece como "vermelho por carga" (o módulo não existe na base), sem violação, e o status é PASSED.
5. **Dado** um PR só com commits `refactor:`, `test:`, `docs:`, `chore:` etc. (nenhum `feat` ou `fix`), **Quando** rodo `qg red`, **Então** o status é SKIPPED com o motivo, exit 0, e nenhum teste é executado.
6. **Dado** um PR `feat` sem teste alterado, ou sem código de produção alterado, **Quando** rodo `qg red`, **Então** o status é SKIPPED com o motivo, exit 0.
7. **Dado** `ci.redCheck` ausente (modo `off`), **Quando** o passo do CI roda com `--ci`, **Então** sai SKIPPED sem executar nada; **Quando** rodo `qg red` à mão, **Então** roda como advisory.
8. **Dado** `ci.redCheck.mode` inválido, ou uma base que não existe, **Quando** rodo `qg red`, **Então** o exit é 2 com a mensagem do erro.
10. **Dado** um PR `feat` que muda um arquivo de config lido pelo teste (ex.: `.quality-gate/policy.json`, um YAML, um `.mjs`) e um teste novo que confere o valor novo, **Quando** rodo `qg red`, **Então** o teste fica vermelho: todo arquivo alterado que não é teste volta para a base, não só código. (Achado ao rodar o gate neste PR.)
11. **Dado** um teste novo com `[regressão]` no nome (guarda de comportamento que não muda), **Quando** ele passa no código antigo, **Então** não é violação: aparece em `guards` e na saída como guarda.
9. **Dado** qualquer execução, **Quando** termina, **Então** o worktree temporário foi removido (`git worktree list` só mostra o checkout original) e o checkout do usuário não mudou.

### US2 - Mutação bloqueante no código novo deste repo (P1)

O job `mutation` do `quality-extras.yml` deste repo era o piloto: 2 arquivos fixos, advisory, sem o `mutation-gate.cjs`. Ligar `ci.mutation.mode: "block"` na policy não mudava nada.

**Cenários de aceite**:

1. **Dado** um PR que adiciona linhas em `scripts/x.cjs` e o repo tem `scripts/x.test.cjs`, **Quando** o job `mutation` roda, **Então** o Stryker muta só as faixas de linhas adicionadas (`scripts/x.cjs:10-14`), roda só `scripts/x.test.cjs`, e `node scripts/mutation-gate.cjs --base origin/main` decide pelo modo da policy, sem `continue-on-error` no job.
2. **Dado** um arquivo de `scripts/lib/y.cjs` alterado, **Então** o teste que roda é `scripts/lib-y.test.cjs` (convenção do repo); sem ele, os testes que fazem `require('./lib/y.cjs')`. Cada arquivo de produção roda num `stryker run` próprio, só com os seus testes.
3. **Dado** um arquivo de produção alterado sem teste correspondente, **Então** ele fica fora do `mutate` e aparece em `untested`; nenhum teste roda por ele.
4. **Dado** `QG_MUTATION_BASE` ausente (push na `main`, uso local), **Quando** a config carrega, **Então** ela é o piloto de antes (`mutate` com os 2 arquivos e os 2 testes).

## Contrato (para os testes)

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
- `isBehaviorCommit(subject) => boolean`: `feat` ou `fix`, com escopo opcional e `!` opcional (`fix(x)!: y`).
- `formatText(result) => string`: primeira linha `Prova do vermelho: <STATUS>`; cada teste verde numa linha com o arquivo e o nome.
- `runCli(argv, io?) => number` (exit code). Opções: `--base <ref>`, `--root <dir>`, `--json`, `--report <arquivo>`, `--ci`. `io`: `{ stdout, stderr, env }` (funções de saída recebem uma string). Base padrão: `--base`, `BASE_SHA` ou `origin/<branch base>` (com fallback para a branch local sem remoto).

Execução: worktree temporário (`git worktree add --detach`) no HEAD; todo arquivo alterado que não é teste (código, config, workflow, docs; teste = `*.test.*`, `*.spec.*`, `test_*.py`, `*_test.py` ou dentro de `test/`, `tests/`, `__tests__/`) volta para o merge-base (os adicionados no PR são apagados); "sem código de produção alterado" (cenário 6) passa a ser "nenhum arquivo além de testes alterado"; para cada arquivo de teste alterado, roda a versão da base (se existir) e a do PR, cada uma com saída JUnit. Runner: `ci.redCheck.command` (com `{file}` e `{junit}`) se definido; `.py` com `uv run pytest <file> --junitxml <junit>`; JS com `node --test --test-reporter=junit`. Projeto JS com `jest`, `vitest` ou `mocha` nas dependências e sem `command`: SKIPPED com o motivo. `node_modules` e `.venv` do checkout entram no worktree por link.

Policy: `ci.redCheck: { mode: off|advisory|block, command?: string }`, padrão `off`.

## Requirements

- **FR-001**: `scripts/red-check.cjs` (core) conforme o contrato; `qg red` com tecla no menu; `--report` grava o JSON para o painel.
- **FR-002**: `ci.redCheck` no schema e no `validateIndependentChecks`.
- **FR-003**: o passo "Prova do vermelho" roda no job de testes do workflow gerado e no deste repo, com `--ci`; `qg pr` roda o passo quando o modo não é `off`.
- **FR-004**: este repo liga `ci.redCheck.mode: "block"` e `ci.mutation.mode: "block"`.

## Fora de escopo

- Teste já existente cujo corpo mudou (mesmo nome): não é cobrado.
- Vermelho por carga não prova o assert do módulo novo; isso é papel da mutação no código novo (`ci.mutation`).
- Cartão no painel (fica para depois).
