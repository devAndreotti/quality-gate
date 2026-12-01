// Testes escritos só a partir de specs/013-prova-do-vermelho/spec.md (US2, verificação independente).
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { addedRanges, mutationScope, scopeFromDiff } = require('./lib/mutation-scope.cjs');

for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete process.env[key];

test('addedRanges junta linhas consecutivas em faixas ordenadas', () => {
  assert.deepEqual(addedRanges([3, 4, 5, 9]), [
    [3, 5],
    [9, 9],
  ]);
  assert.deepEqual(addedRanges([9, 3, 4]), [
    [3, 4],
    [9, 9],
  ]);
  assert.deepEqual(addedRanges([7]), [[7, 7]]);
  assert.deepEqual(addedRanges([]), []);
});

// Saída de `git diff --unified=0 base...HEAD`, em ordem de caminho como o git escreve.
const DIFF = [
  'diff --git a/scripts/a.test.cjs b/scripts/a.test.cjs',
  'index 1111111..2222222 100644',
  '--- a/scripts/a.test.cjs',
  '+++ b/scripts/a.test.cjs',
  '@@ -1,0 +2 @@',
  "+test('x', () => {});",
  'diff --git a/scripts/apagado.cjs b/scripts/apagado.cjs',
  'deleted file mode 100644',
  'index 1111111..0000000',
  '--- a/scripts/apagado.cjs',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-const a = 1;',
  '-module.exports = a;',
  'diff --git a/scripts/branco.cjs b/scripts/branco.cjs',
  'index 1111111..2222222 100644',
  '--- a/scripts/branco.cjs',
  '+++ b/scripts/branco.cjs',
  '@@ -3,0 +4,2 @@',
  '+',
  '+   ',
  'diff --git a/scripts/lib/y.cjs b/scripts/lib/y.cjs',
  'index 1111111..2222222 100644',
  '--- a/scripts/lib/y.cjs',
  '+++ b/scripts/lib/y.cjs',
  '@@ -3 +3,2 @@ function y() {',
  '-  return 1;',
  '+  const v = 2;',
  '+  return v;',
  'diff --git a/scripts/m.mjs b/scripts/m.mjs',
  'index 1111111..2222222 100644',
  '--- a/scripts/m.mjs',
  '+++ b/scripts/m.mjs',
  '@@ -1,0 +2 @@',
  '+export const m = 1;',
  'diff --git a/scripts/semteste.cjs b/scripts/semteste.cjs',
  'new file mode 100644',
  'index 0000000..2222222',
  '--- /dev/null',
  '+++ b/scripts/semteste.cjs',
  '@@ -0,0 +1 @@',
  '+module.exports = 1;',
  'diff --git a/scripts/x.cjs b/scripts/x.cjs',
  'index 1111111..2222222 100644',
  '--- a/scripts/x.cjs',
  '+++ b/scripts/x.cjs',
  '@@ -9,0 +10,5 @@ function x() {',
  '+a();',
  '+b();',
  '+c();',
  '+d();',
  '+e();',
  '@@ -18 +22,0 @@',
  '-removida();',
  '@@ -20 +25,2 @@',
  '-velha();',
  '+nova();',
  '+  ',
  'diff --git a/src/fora.cjs b/src/fora.cjs',
  'index 1111111..2222222 100644',
  '--- a/src/fora.cjs',
  '+++ b/src/fora.cjs',
  '@@ -1,0 +2 @@',
  '+module.exports = 2;',
  '',
].join('\n');

const TESTS = [
  { file: 'scripts/x.test.cjs', source: "const assert = require('node:assert');" },
  { file: 'scripts/lib-y.test.cjs', source: '' },
  { file: 'scripts/z.test.cjs', source: "const { y } = require('./lib/y.cjs');" },
  { file: 'scripts/k.test.cjs', source: 'const x = require("./x.cjs");' },
  { file: 'scripts/nada.test.cjs', source: "require('./lib/yy.cjs'); require('./outro.cjs');" },
  { file: 'scripts/a.test.cjs', source: "require('./m.mjs'); require('../src/fora.cjs');" },
];

test('scopeFromDiff: faixas novas, testes por convenção e por require, e untested', () => {
  assert.deepEqual(scopeFromDiff(DIFF, TESTS), {
    mutate: ['scripts/lib/y.cjs:3-4', 'scripts/x.cjs:10-14', 'scripts/x.cjs:25-25'],
    tests: ['scripts/k.test.cjs', 'scripts/lib-y.test.cjs', 'scripts/x.test.cjs', 'scripts/z.test.cjs'],
    untested: ['scripts/semteste.cjs'],
  });
});

test('scopeFromDiff: arquivo sem teste fica fora do mutate e nenhum teste roda por ele', () => {
  const only = DIFF.slice(
    DIFF.indexOf('diff --git a/scripts/semteste.cjs'),
    DIFF.indexOf('diff --git a/scripts/x.cjs'),
  );
  assert.deepEqual(scopeFromDiff(only, TESTS), { mutate: [], tests: [], untested: ['scripts/semteste.cjs'] });
  assert.deepEqual(scopeFromDiff('', TESTS), { mutate: [], tests: [], untested: [] });
});

test('scopeFromDiff: .js de scripts/ conta; mjs, testes, fora de scripts e linha só com espaço não', () => {
  const diff = [
    'diff --git a/scripts/lib/q.js b/scripts/lib/q.js',
    '--- a/scripts/lib/q.js',
    '+++ b/scripts/lib/q.js',
    '@@ -1,0 +2 @@',
    '+q();',
    '',
  ].join('\n');
  assert.deepEqual(scopeFromDiff(diff, [{ file: 'scripts/lib-q.test.cjs', source: '' }]), {
    mutate: ['scripts/lib/q.js:2-2'],
    tests: ['scripts/lib-q.test.cjs'],
    untested: [],
  });
  const ignored = DIFF.slice(0, DIFF.indexOf('diff --git a/scripts/lib/y.cjs'));
  assert.deepEqual(scopeFromDiff(ignored, TESTS), { mutate: [], tests: [], untested: [] });
});

test('mutationScope lê o diff e os testes de um repo git de verdade', (t) => {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'qg-test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'qg-test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-mutscope-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args) => childProcess.execFileSync('git', args, { cwd: dir, encoding: 'utf8', env });
  /** @param {Record<string, string>} files */
  const write = (files) => {
    for (const [rel, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), content);
    }
  };
  git('init', '-q', '-b', 'main');
  write({
    'scripts/x.cjs':
      'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nmodule.exports = a + b + c + d;\n',
    'scripts/x.test.cjs': "require('node:test');\n",
    'scripts/lib/y.cjs': 'function y() {\n  return 1;\n}\nmodule.exports = { y };\n',
    'scripts/lib-y.test.cjs': '// convenção\n',
    'scripts/outro.test.cjs': "const { y } = require('./lib/y.cjs');\n",
    'scripts/solto.test.cjs': '// não usa nada\n',
  });
  git('add', '-A');
  git('commit', '-q', '-m', 'chore: base');
  git('checkout', '-q', '-b', 'pr');
  write({
    'scripts/x.cjs':
      'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nmodule.exports = a + b + c + d;\nconst e = 5;\nmodule.exports.e = e;\n',
    'scripts/lib/y.cjs': 'function y() {\n  return 2;\n}\nmodule.exports = { y };\n',
    'scripts/novo.cjs': 'module.exports = 1;\n',
  });
  git('add', '-A');
  git('commit', '-q', '-m', 'feat: muda');
  assert.deepEqual(mutationScope({ root: dir, base: 'main' }), {
    mutate: ['scripts/lib/y.cjs:2-2', 'scripts/x.cjs:6-7'],
    tests: ['scripts/lib-y.test.cjs', 'scripts/outro.test.cjs', 'scripts/x.test.cjs'],
    untested: ['scripts/novo.cjs'],
  });
});
