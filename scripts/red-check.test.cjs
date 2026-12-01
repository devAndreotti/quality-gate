// Testes escritos só a partir de specs/013-prova-do-vermelho/spec.md (verificação independente).
// Só funções puras; a integração com git e node de verdade fica em red-check.e2e.test.cjs.
const assert = require('node:assert/strict');
const test = require('node:test');

const {
  classifyFile,
  evaluate,
  formatText,
  isBehaviorCommit,
  isLoadError,
  parseJunit,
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

test('isBehaviorCommit aceita feat/fix com escopo e ! e recusa o resto', () => {
  for (const subject of ['feat: x', 'fix: y', 'feat(api): x', 'fix(x)!: y', 'feat!: z'])
    assert.ok(isBehaviorCommit(subject), subject);
  for (const subject of [
    'refactor: x',
    'test: x',
    'docs: x',
    'chore: x',
    'feature: x',
    'fixup: x',
    'fix sem dois pontos',
    'Merge branch main',
    '',
  ])
    assert.ok(!isBehaviorCommit(subject), subject);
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
