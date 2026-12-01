// Testes escritos só a partir de specs/013-prova-do-vermelho/spec.md (verificação independente).
// Rápido (roda a cada mutante): funções puras e a orquestração com um runner de fixture que só
// grava o JUnit, sem node --test aninhado. Os cenários com node de verdade ficam no .e2e.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  checkFiles,
  childEnv,
  classifyFile,
  evaluate,
  formatText,
  isLoadError,
  linkDependencies,
  makeGit,
  otherRunner,
  parseArgs,
  parseJunit,
  parseNameStatus,
  planRun,
  pythonRoot,
  readRedCheckPolicy,
  runnerFor,
  runTests,
} = require('./red-check.cjs');

const tc = (name, failed = false, skipped = false) => ({ name, failed, skipped });

test('parseJunit lê testcase, suites aninhadas, entidades e > cru em atributo', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
\t<testcase name="top &lt;y> &amp; &quot;q&quot; &apos;a&apos; &#65;&#x42;" time="0.1" classname="test" file="C:\\x\\a.test.cjs"/>
\t<testsuite name="externo" tests="4">
\t\t<testsuite name="a>b">
\t\t\t<testcase name="falha" classname="a>b" failure="x">
\t\t\t\t<failure type="testCodeFailure" message="x">
Error: x
    at TestContext.&lt;anonymous> (a.test.cjs:1:1)
\t\t\t\t</failure>
\t\t\t</testcase>
\t\t\t<testcase name="erro"><error message="e"/></testcase>
\t\t</testsuite>
\t\t<testcase name="pulado"><skipped type="skipped" message="skip"/></testcase>
\t\t<testcase name="passa" classname="externo"></testcase>
\t</testsuite>
\t<testsuite name=""><testcase name="suite sem nome"/></testsuite>
\t<!-- tests 6 -->
</testsuites>`;
  assert.deepEqual(parseJunit(xml), [
    tc(`top <y> & "q" 'a' AB`),
    tc('externo > a>b > falha', true),
    tc('externo > a>b > erro', true),
    tc('externo > pulado', false, true),
    tc('externo > passa'),
    tc('suite sem nome'),
  ]);
  assert.deepEqual(parseJunit('<testsuites></testsuites>'), []);
});

test('isLoadError: um único caso falho com o nome do arquivo', () => {
  assert.ok(isLoadError([tc('test\\b.test.cjs', true)], 'test/b.test.cjs'));
  assert.ok(isLoadError([tc('b.test.cjs', true)], 'test/b.test.cjs'));
  assert.ok(isLoadError([tc('raiz > /tmp/w/test/b.test.cjs', true)], 'test/b.test.cjs'));
  assert.ok(!isLoadError([tc('test\\b.test.cjs', false)], 'test/b.test.cjs'));
  assert.ok(!isLoadError([tc('soma', true)], 'test/b.test.cjs'));
  assert.ok(!isLoadError([tc('b.test.cjs', true), tc('outro', true)], 'test/b.test.cjs'));
  assert.ok(!isLoadError([], 'test/b.test.cjs'));
});

test('classifyFile dá os quatro vereditos', () => {
  const file = 'test/f.test.cjs';
  assert.deepEqual(classifyFile({ file, before: null, after: [tc('test\\f.test.cjs', true)] }), {
    file,
    verdict: 'carga',
    newTests: [],
    green: [],
    guards: [],
  });
  const before = [tc('a')];
  const verde = classifyFile({ file, before, after: [tc('a'), tc('b'), tc('c', true)] });
  assert.equal(verde.verdict, 'verde');
  assert.deepEqual(verde.newTests, ['b', 'c']);
  assert.deepEqual(verde.green, ['b']);
  assert.equal(verde.file, file);
  const vermelho = classifyFile({ file, before, after: [tc('a'), tc('b', true)] });
  assert.equal(vermelho.verdict, 'vermelho');
  assert.deepEqual(vermelho.newTests, ['b']);
  assert.deepEqual(vermelho.green, []);
  const nada = classifyFile({ file, before, after: [tc('a'), tc('s', false, true)] });
  assert.equal(nada.verdict, 'sem-teste-novo');
  assert.deepEqual(nada.newTests, []);
  assert.deepEqual(nada.green, []);
});

test('classifyFile: before nulo ou com erro de carga conta como vazio', () => {
  const file = 'test/f.test.cjs';
  const novo = classifyFile({ file, before: null, after: [tc('x', true), tc('y', true)] });
  assert.equal(novo.verdict, 'vermelho');
  assert.deepEqual(novo.newTests, ['x', 'y']);
  const carga = classifyFile({
    file,
    before: [tc('f.test.cjs', true)],
    after: [tc('f.test.cjs'), tc('g', true)],
  });
  assert.equal(carga.verdict, 'verde');
  assert.deepEqual(carga.newTests, ['f.test.cjs', 'g']);
  assert.deepEqual(carga.green, ['f.test.cjs']);
});

test('classifyFile: guardas [regressão] ficam em guards, fora de green e do veredito', () => {
  const file = 'test/f.test.cjs';
  const before = [tc('a')];
  const soGuardas = classifyFile({
    file,
    before,
    after: [tc('a'), tc('[regressão] mantém a'), tc('g > [REGRESSAO] mantém b'), tc('[Regressão] c', true)],
  });
  assert.equal(soGuardas.verdict, 'sem-teste-novo');
  assert.deepEqual(soGuardas.green, []);
  assert.deepEqual(soGuardas.guards, ['[regressão] mantém a', 'g > [REGRESSAO] mantém b', '[Regressão] c']);
  assert.deepEqual(soGuardas.newTests, ['[regressão] mantém a', 'g > [REGRESSAO] mantém b', '[Regressão] c']);

  const misto = classifyFile({ file, before, after: [tc('a'), tc('[regressao] x'), tc('novo', true)] });
  assert.equal(misto.verdict, 'vermelho');
  assert.deepEqual(misto.green, []);
  assert.deepEqual(misto.guards, ['[regressao] x']);
  assert.deepEqual(misto.newTests, ['[regressao] x', 'novo']);

  const verde = classifyFile({ file, before, after: [tc('[regressão] y'), tc('fraco')] });
  assert.equal(verde.verdict, 'verde');
  assert.deepEqual(verde.green, ['fraco']);
  assert.deepEqual(verde.guards, ['[regressão] y']);

  const semGuarda = classifyFile({ file, before, after: [tc('a'), tc('regressão sem colchete')] });
  assert.equal(semGuarda.verdict, 'verde');
  assert.deepEqual(semGuarda.guards, []);
});

const fileResult = (file, verdict, green = []) => ({ file, verdict, newTests: green, green });
const sampleFiles = [
  fileResult('t/a.test.cjs', 'vermelho'),
  fileResult('t/b.test.cjs', 'verde', ['fraco']),
  fileResult('t/c.test.cjs', 'carga'),
  fileResult('t/d.test.cjs', 'sem-teste-novo'),
];

test('evaluate: verde bloqueia só em block e conta por veredito', () => {
  const blocked = evaluate({ files: sampleFiles, mode: 'block', base: 'main' });
  assert.equal(blocked.status, 'failed');
  assert.equal(blocked.exitCode, 1);
  assert.equal(blocked.mode, 'block');
  assert.equal(blocked.base, 'main');
  assert.deepEqual(blocked.files, sampleFiles);
  assert.deepEqual(blocked.counts, { vermelho: 1, verde: 1, carga: 1, 'sem-teste-novo': 1 });
  for (const mode of ['advisory', 'off']) {
    const warned = evaluate({ files: sampleFiles, mode, base: 'main' });
    assert.equal(warned.status, 'warned', mode);
    assert.equal(warned.exitCode, 0, mode);
  }
  const ok = evaluate({ files: [sampleFiles[0], sampleFiles[2]], mode: 'block', base: 'main' });
  assert.equal(ok.status, 'passed');
  assert.equal(ok.exitCode, 0);
  assert.deepEqual(ok.counts, { vermelho: 1, verde: 0, carga: 1, 'sem-teste-novo': 0 });
});

test('evaluate: skippedReason vira skipped com motivo', () => {
  /** @type {any} */
  const skipped = evaluate({ files: sampleFiles, mode: 'block', base: 'main', skippedReason: 'sem feat' });
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.exitCode, 0);
  assert.equal(skipped.reason, 'sem feat');
  assert.equal(evaluate({ files: [], mode: 'block', base: 'main', skippedReason: '' }).status, 'passed');
});

test('formatText: status na primeira linha e cada teste verde com arquivo e nome', () => {
  const text = formatText(evaluate({ files: sampleFiles, mode: 'block', base: 'main' }));
  const lines = text.split('\n');
  assert.match(lines[0], /^Prova do vermelho: FAILED\b/);
  assert.ok(
    lines.some((l) => l.includes('t/b.test.cjs') && l.includes('fraco')),
    text,
  );
  const passed = evaluate({ files: [sampleFiles[0]], mode: 'block', base: 'main' });
  assert.match(formatText(passed).split('\n')[0], /^Prova do vermelho: PASSED\b/);
  const skipped = evaluate({ files: [], mode: 'block', base: 'main', skippedReason: 'sem feat' });
  assert.match(formatText(skipped).split('\n')[0], /^Prova do vermelho: SKIPPED\b/);
});

// ---- Orquestração (contrato "Orquestração do red-check.cjs") ----

const ch = (status, file) => ({ status, file });

test('parseNameStatus: primeira letra do status, \\ vira /, sem linhas vazias nem CR', () => {
  const text = 'M\tsrc/a.cjs\r\nA\ttest\\b.test.cjs\n\nD\tdocs/x.md\nT\tbin/run\r\n';
  assert.deepEqual(parseNameStatus(text), [
    ch('M', 'src/a.cjs'),
    ch('A', 'test/b.test.cjs'),
    ch('D', 'docs/x.md'),
    ch('T', 'bin/run'),
  ]);
  assert.deepEqual(parseNameStatus('M100\tx.cjs'), [ch('M', 'x.cjs')]);
  assert.deepEqual(parseNameStatus(''), []);
  assert.deepEqual(parseNameStatus('\r\n\n'), []);
});

test('planRun: tests só A/M executáveis; prod é todo o resto que não é teste', () => {
  const changes = [
    ch('M', 'src/a.cjs'),
    ch('A', 'test/a.test.cjs'),
    ch('M', 'web/b.spec.ts'),
    ch('A', 'pkg/test_c.py'),
    ch('M', 'pkg/c_test.py'),
    ch('M', 'x.test.mjs'),
    ch('D', 'test/velho.test.cjs'),
    ch('R', 'test/movido.test.cjs'),
    ch('C', 'test/copia.test.cjs'),
    ch('M', 'test/helper.cjs'),
    ch('A', 'tests/conftest.py'),
    ch('M', '__tests__/fixture.json'),
    ch('M', 'docs/notas.test.md'),
    ch('M', 'config/valor.json'),
    ch('D', 'src/apagado.cjs'),
    ch('M', '.github/workflows/ci.yml'),
    ch('M', 'README.md'),
  ];
  const plan = planRun({ changes, command: null, runner: null });
  assert.equal(plan.skip, undefined);
  assert.deepEqual(plan.tests, [
    ch('A', 'test/a.test.cjs'),
    ch('M', 'web/b.spec.ts'),
    ch('A', 'pkg/test_c.py'),
    ch('M', 'pkg/c_test.py'),
    ch('M', 'x.test.mjs'),
  ]);
  assert.deepEqual(plan.prod, [
    ch('M', 'src/a.cjs'),
    ch('M', 'config/valor.json'),
    ch('D', 'src/apagado.cjs'),
    ch('M', '.github/workflows/ci.yml'),
    ch('M', 'README.md'),
  ]);
});

test('planRun: motivos de skip na ordem do contrato', () => {
  const NO_TESTS = 'nenhum arquivo de teste novo ou alterado';
  const NO_PROD = 'nenhum arquivo além de testes alterado';
  assert.equal(planRun({ changes: [], command: null, runner: null }).skip, NO_TESTS);
  assert.equal(planRun({ changes: [ch('M', 'src/a.cjs')], command: null, runner: 'jest' }).skip, NO_TESTS);
  assert.equal(
    planRun({ changes: [ch('M', 'src/a.cjs'), ch('D', 'test/a.test.cjs')], command: null, runner: null })
      .skip,
    NO_TESTS,
  );
  assert.equal(
    planRun({
      changes: [ch('A', 'test/a.test.cjs'), ch('M', 'test/helper.cjs')],
      command: null,
      runner: 'jest',
    }).skip,
    NO_PROD,
  );
  const js = [ch('M', 'src/a.cjs'), ch('A', 'test/a.test.cjs')];
  assert.equal(
    planRun({ changes: js, command: null, runner: 'vitest' }).skip,
    'projeto usa vitest: defina ci.redCheck.command com {file} e {junit}',
  );
  assert.equal(planRun({ changes: js, command: 'npx vitest run {file}', runner: 'vitest' }).skip, undefined);
  assert.equal(planRun({ changes: js, command: null, runner: null }).skip, undefined);
  const py = [ch('M', 'calc.py'), ch('A', 'tests/test_calc.py')];
  assert.equal(planRun({ changes: py, command: null, runner: 'jest' }).skip, undefined);
  assert.equal(
    planRun({ changes: [...py, ch('A', 'test/a.test.cjs')], command: null, runner: 'mocha' }).skip,
    'projeto usa mocha: defina ci.redCheck.command com {file} e {junit}',
  );
});

test('parseArgs: padrão exato, cada flag e erros com a mensagem exata', () => {
  assert.deepEqual(parseArgs([]), { base: null, root: process.cwd(), json: false, report: null, ci: false });
  const root = os.tmpdir();
  assert.deepEqual(parseArgs(['--base', 'main', '--root', root, '--json', '--report', 'r.json', '--ci']), {
    base: 'main',
    root,
    json: true,
    report: 'r.json',
    ci: true,
  });
  assert.equal(parseArgs(['--json']).json, true);
  assert.equal(parseArgs(['--ci']).ci, true);
  assert.equal(parseArgs(['--report', 'x.json']).report, 'x.json');
  for (const flag of ['--base', '--report', '--root']) {
    assert.throws(() => parseArgs([flag]), { message: `${flag} exige um valor` });
    assert.throws(() => parseArgs([flag, '--json']), { message: `${flag} exige um valor` });
  }
  assert.throws(() => parseArgs(['--x']), { message: 'argumento desconhecido: --x' });
  assert.throws(() => parseArgs(['solto']), { message: 'argumento desconhecido: solto' });
});

/** @param {import('node:test').TestContext} t */
function tmpDir(t, prefix = 'qg-red-unit-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

/** @param {string} dir @param {Record<string, string>} files */
function writeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
}

test('runnerFor: command com {file} e {junit} (aspas quando preciso), pytest e node --test', (t) => {
  const command = 'npx vitest run {file} --reporter=junit --outputFile={junit}';
  assert.deepEqual(runnerFor('/w', 'test/a.test.ts', '/w/.qg-red/after-a.test.ts.xml', command), {
    cmd: 'npx vitest run test/a.test.ts --reporter=junit --outputFile=/w/.qg-red/after-a.test.ts.xml',
    args: [],
    cwd: '/w',
    shell: true,
  });
  assert.equal(
    runnerFor('/w', 'test/a b.test.ts', 'C:\\w\\.qg-red\\x.xml', command).cmd,
    'npx vitest run "test/a b.test.ts" --reporter=junit --outputFile=C:\\w\\.qg-red\\x.xml',
  );
  assert.equal(
    runnerFor('/w', 'test/é$.test.ts', '/w/j.xml', 'run {file}').cmd,
    `run ${JSON.stringify('test/é$.test.ts')}`,
  );

  const tree = tmpDir(t);
  writeFiles(tree, { 'sub/pyproject.toml': '', 'sub/tests/test_x.py': '' });
  const junit = path.join(tree, '.qg-red', 'after-test_x.py.xml');
  const py = runnerFor(tree, 'sub/tests/test_x.py', junit, null);
  const pyRoot = path.join(tree, 'sub');
  assert.deepEqual(
    { cmd: py.cmd, args: py.args, cwd: path.resolve(py.cwd) },
    {
      cmd: 'uv',
      args: [
        'run',
        'pytest',
        path.relative(pyRoot, path.join(tree, 'sub', 'tests', 'test_x.py')),
        '--junitxml',
        junit,
        '-q',
        '-p',
        'no:cacheprovider',
      ],
      cwd: pyRoot,
    },
  );
  assert.ok(!py.shell);

  const js = runnerFor(tree, 'test/a.test.cjs', junit, null);
  assert.deepEqual(
    { cmd: js.cmd, args: js.args, cwd: js.cwd },
    {
      cmd: process.execPath,
      args: ['--test', '--test-reporter=junit', `--test-reporter-destination=${junit}`, 'test/a.test.cjs'],
      cwd: tree,
    },
  );
  assert.ok(!js.shell);
});

test('pythonRoot: pyproject.toml mais próximo dentro da árvore, senão a própria árvore', (t) => {
  const parent = tmpDir(t);
  const tree = path.join(parent, 'tree');
  writeFiles(parent, {
    'pyproject.toml': '',
    'tree/a/pyproject.toml': '',
    'tree/a/b/pyproject.toml': '',
    'tree/a/b/c/test_x.py': '',
    'tree/a/d/test_y.py': '',
    'tree/e/test_z.py': '',
  });
  const root = (file) => path.resolve(pythonRoot(tree, file));
  assert.equal(root('a/b/c/test_x.py'), path.join(tree, 'a', 'b'));
  assert.equal(root('a/d/test_y.py'), path.join(tree, 'a'));
  assert.equal(root('e/test_z.py'), path.resolve(tree), 'não sobe para fora da árvore');
  fs.writeFileSync(path.join(tree, 'pyproject.toml'), '');
  assert.equal(root('e/test_z.py'), path.resolve(tree));
});

test('childEnv tira as 5 variáveis, mantém o resto e não altera a entrada', () => {
  const env = {
    GIT_DIR: 'g',
    GIT_WORK_TREE: 'w',
    GIT_INDEX_FILE: 'i',
    NODE_TEST_CONTEXT: 'child-v8',
    NODE_V8_COVERAGE: 'c',
    PATH: '/bin',
    GIT_AUTHOR_NAME: 'a',
    FOO: 'bar',
  };
  const copy = { ...env };
  const out = childEnv(env);
  assert.deepEqual(out, { PATH: '/bin', GIT_AUTHOR_NAME: 'a', FOO: 'bar' });
  assert.deepEqual(env, copy);
  assert.notEqual(out, env);
});

test('otherRunner: jest > vitest > mocha em dependencies ou devDependencies', (t) => {
  const pkg = (value) => {
    const dir = tmpDir(t);
    if (value !== undefined)
      fs.writeFileSync(
        path.join(dir, 'package.json'),
        typeof value === 'string' ? value : JSON.stringify(value),
      );
    return otherRunner(dir);
  };
  assert.equal(pkg(undefined), null);
  assert.equal(pkg('{ quebrado'), null);
  assert.equal(pkg({ name: 'x' }), null);
  assert.equal(pkg({ dependencies: { react: '1' } }), null);
  assert.equal(pkg({ devDependencies: { mocha: '1' } }), 'mocha');
  assert.equal(pkg({ dependencies: { vitest: '1', mocha: '1' } }), 'vitest');
  assert.equal(pkg({ dependencies: { mocha: '1' }, devDependencies: { jest: '1' } }), 'jest');
  assert.equal(pkg({ dependencies: { jest: '1' }, devDependencies: { vitest: '1' } }), 'jest');
  assert.equal(pkg({ devDependencies: { vitest: '1', mocha: '1' } }), 'vitest');
});

test('readRedCheckPolicy: padrão off, modo e command da policy, modo inválido lança', (t) => {
  const policy = (value) => {
    const dir = tmpDir(t);
    if (value !== undefined) writeFiles(dir, { '.quality-gate/policy.json': JSON.stringify(value) });
    return dir;
  };
  assert.deepEqual(readRedCheckPolicy(policy(undefined)), { mode: 'off', command: null });
  assert.deepEqual(readRedCheckPolicy(policy({ ci: {} })), { mode: 'off', command: null });
  assert.deepEqual(readRedCheckPolicy(policy({ ci: { redCheck: { mode: 'block' } } })), {
    mode: 'block',
    command: null,
  });
  assert.deepEqual(
    readRedCheckPolicy(policy({ ci: { redCheck: { mode: 'advisory', command: 'run {file} {junit}' } } })),
    { mode: 'advisory', command: 'run {file} {junit}' },
  );
  assert.throws(
    () => readRedCheckPolicy(policy({ ci: { redCheck: { mode: 'talvez' } } })),
    /ci\.redCheck\.mode/,
  );
});

test('linkDependencies: liga node_modules e .venv só quando a origem existe e o destino não', (t) => {
  const root = tmpDir(t);
  const tree = tmpDir(t);
  writeFiles(root, { 'node_modules/m/index.js': 'x', '.venv/marca': 'raiz', 'sub/.venv/marca': 'sub' });
  writeFiles(tree, { 'sub/pyproject.toml': '', 'sub/tests/test_a.py': '' });
  linkDependencies(root, tree, ['test/a.test.cjs']);
  assert.equal(
    fs.realpathSync(path.join(tree, 'node_modules')),
    fs.realpathSync(path.join(root, 'node_modules')),
  );
  assert.equal(fs.realpathSync(path.join(tree, '.venv')), fs.realpathSync(path.join(root, '.venv')));
  assert.ok(!fs.existsSync(path.join(tree, 'sub', '.venv')), 'sem teste .py, não liga na pasta do pyproject');

  linkDependencies(root, tree, ['sub/tests/test_a.py']);
  assert.ok(fs.existsSync(path.join(tree, 'sub', '.venv', 'marca')), '.venv na pasta do pythonRoot');

  const onlyModules = tmpDir(t);
  const tree2 = tmpDir(t);
  writeFiles(onlyModules, { 'node_modules/m/index.js': 'x' });
  writeFiles(tree2, { 'node_modules/proprio.txt': 'meu' });
  linkDependencies(onlyModules, tree2, ['test/a.test.cjs']);
  assert.ok(!fs.existsSync(path.join(tree2, '.venv')), 'sem .venv na origem, não cria');
  assert.equal(fs.readFileSync(path.join(tree2, 'node_modules', 'proprio.txt'), 'utf8'), 'meu');
  assert.ok(!fs.lstatSync(path.join(tree2, 'node_modules')).isSymbolicLink(), 'destino existente fica');
  assert.ok(!fs.existsSync(path.join(tree2, 'node_modules', 'm')));
});

// Runner de fixture: lê o arquivo de teste (JSON com os casos) e grava o JUnit no {junit}.
// Cada caso passa quando src/valor.txt tem `expect` e/ou quando o arquivo `exists` existe.
const FIXTURE = `
const fs = require('node:fs');
const path = require('node:path');
const [file, junit] = process.argv.slice(2);
if (process.env.QG_FIXTURE_LOG) fs.appendFileSync(process.env.QG_FIXTURE_LOG, junit + '\\n');
const { cases } = JSON.parse(fs.readFileSync(file, 'utf8'));
const valor = fs.existsSync('src/valor.txt') ? fs.readFileSync('src/valor.txt', 'utf8').trim() : null;
const body = cases
  .map((c) => {
    const ok = (c.expect === undefined || c.expect === valor) && (c.exists === undefined || fs.existsSync(c.exists));
    return '<testcase name="' + c.name + '">' + (ok ? '' : '<failure message="x"/>') + '</testcase>';
  })
  .join('');
fs.mkdirSync(path.dirname(junit), { recursive: true });
fs.writeFileSync(junit, '<testsuites>' + body + '</testsuites>');
`;

/** @param {import('node:test').TestContext} t */
function fixtureCommand(t) {
  const dir = tmpDir(t, 'qg-red-fixture-');
  const script = path.join(dir, 'runner.cjs');
  fs.writeFileSync(script, FIXTURE);
  return { command: `node ${JSON.stringify(script)} {file} {junit}`, log: path.join(dir, 'log.txt') };
}

const testSource = (cases) => JSON.stringify({ cases });

test('runTests: roda o runner com o env e lê o JUnit de .qg-red/<label>-<arquivo>.xml', (t) => {
  const tree = tmpDir(t);
  writeFiles(tree, {
    'src/valor.txt': 'novo\n',
    'test/a.test.cjs': testSource([
      { name: 'passa', expect: 'novo' },
      { name: 'falha', expect: 'velho' },
    ]),
  });
  const { command, log } = fixtureCommand(t);
  const cases = runTests(tree, 'test/a.test.cjs', command, { ...process.env, QG_FIXTURE_LOG: log }, 'after');
  assert.deepEqual(cases, [
    { name: 'passa', failed: false, skipped: false },
    { name: 'falha', failed: true, skipped: false },
  ]);
  assert.equal(
    path.resolve(fs.readFileSync(log, 'utf8').trim()),
    path.join(path.resolve(tree), '.qg-red', 'after-a.test.cjs.xml'),
  );
  assert.throws(
    () => runTests(tree, 'test/a.test.cjs', 'node -e "0"', process.env, 'before'),
    (/** @type {Error} */ err) => /JUnit/.test(err.message) && err.message.includes('a.test.cjs'),
  );
});

const GIT_ENV = {
  ...childEnv(process.env),
  GIT_AUTHOR_NAME: 'qg-test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'qg-test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
};

// Um repositório só para makeGit e checkFiles (git no Windows custa ~200 ms por chamada);
// checkFiles não pode mudar o checkout, e cada teste confere isso.
/** @type {any} */
let sharedRepo = null;
test.after(() => sharedRepo && fs.rmSync(sharedRepo.dir, { recursive: true, force: true, maxRetries: 5 }));

function smallRepo() {
  if (sharedRepo) return sharedRepo;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-red-repo-'));
  const git = (...args) =>
    childProcess.execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: GIT_ENV });
  git('init', '-q', '-b', 'main');
  writeFiles(dir, {
    'src/valor.txt': 'velho\n',
    'test/a.test.cjs': testSource([{ name: 'antigo', expect: 'velho' }]),
  });
  git('add', '-A');
  git('commit', '-q', '-m', 'chore: base');
  git('checkout', '-q', '-b', 'pr');
  writeFiles(dir, {
    'src/valor.txt': 'novo\n',
    'src/extra.txt': 'extra\n',
    'test/a.test.cjs': testSource([
      { name: 'antigo', expect: 'velho' },
      { name: 'forte', expect: 'novo' },
      { name: 'fraco' },
    ]),
    'test/b.test.cjs': testSource([{ name: 'usa extra', exists: 'src/extra.txt' }]),
  });
  git('add', '-A');
  git('commit', '-q', '-m', 'feat: valor novo');
  const plan = planRun({
    changes: parseNameStatus(git('diff', '--name-status', '--no-renames', 'main...HEAD')),
    command: 'x',
    runner: null,
  });
  sharedRepo = { dir, git, plan, mergeBase: git('merge-base', 'main', 'HEAD').trim() };
  return sharedRepo;
}

/** @param {string} dir @param {(...args: string[]) => string} git */
function assertCheckoutIntact(dir, git, head) {
  const worktrees = git('worktree', 'list', '--porcelain')
    .split('\n')
    .filter((l) => l.startsWith('worktree '));
  assert.equal(worktrees.length, 1, worktrees.join('\n'));
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'valor.txt'), 'utf8'), 'novo\n');
  assert.ok(fs.existsSync(path.join(dir, 'src', 'extra.txt')));
}

test('makeGit roda git no cwd com o env e devolve o stdout', () => {
  const { dir } = smallRepo();
  assert.equal(makeGit(GIT_ENV)(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), 'pr');
  assert.throws(() => makeGit(GIT_ENV)(dir, ['rev-parse', '--verify', 'nao-existe^{commit}']));
});

test('checkFiles: M volta para a base, A é apagado, roda base e PR e remove o worktree', (t) => {
  const { dir, git, plan, mergeBase } = smallRepo();
  assert.deepEqual(plan.tests, [ch('M', 'test/a.test.cjs'), ch('A', 'test/b.test.cjs')]);
  assert.deepEqual(plan.prod, [ch('A', 'src/extra.txt'), ch('M', 'src/valor.txt')]);
  const head = git('rev-parse', 'HEAD');
  const { command } = fixtureCommand(t);
  const results = checkFiles({
    root: dir,
    mergeBase,
    prod: plan.prod,
    tests: plan.tests,
    command,
    env: GIT_ENV,
    git: makeGit(GIT_ENV),
  });
  assert.deepEqual(results, [
    { file: 'test/a.test.cjs', verdict: 'verde', newTests: ['forte', 'fraco'], green: ['fraco'], guards: [] },
    { file: 'test/b.test.cjs', verdict: 'vermelho', newTests: ['usa extra'], green: [], guards: [] },
  ]);
  assertCheckoutIntact(dir, git, head);
});

test('checkFiles: runner sem JUnit lança citando JUnit e remove o worktree mesmo assim', () => {
  const { dir, git, plan, mergeBase } = smallRepo();
  const head = git('rev-parse', 'HEAD');
  assert.throws(
    () =>
      checkFiles({
        root: dir,
        mergeBase,
        prod: plan.prod,
        tests: plan.tests,
        command: 'node -e "0"',
        env: GIT_ENV,
        git: makeGit(GIT_ENV),
      }),
    /JUnit/,
  );
  assertCheckoutIntact(dir, git, head);
});
