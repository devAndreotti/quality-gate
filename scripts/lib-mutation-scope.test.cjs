// Testes escritos só a partir de specs/013-prova-do-vermelho/spec.md (US2, verificação independente).
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  addedRanges,
  baselineScope,
  mergeReports,
  mutationScope,
  readBaseline,
  scopeFromDiff,
} = require('./lib/mutation-scope.cjs');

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

/**
 * Um arquivo de `git diff --unified=0`: cabeçalho e hunks.
 * @param {string} file
 * @param {string[]} body
 * @param {{ from?: string, to?: string }} [opts]
 */
function fileDiff(file, body, { from = `a/${file}`, to = `b/${file}` } = {}) {
  return [
    `diff --git a/${file} b/${file}`,
    'index 1111111..2222222 100644',
    `--- ${from}`,
    `+++ ${to}`,
    ...body,
  ];
}

// Saída de `git diff --unified=0 base...HEAD`, em ordem de caminho como o git escreve.
const DIFF = [
  ...fileDiff('scripts/a.test.cjs', ['@@ -1,0 +2 @@', "+test('x', () => {});"]),
  ...fileDiff('scripts/apagado.cjs', ['@@ -1,2 +0,0 @@', '-const a = 1;', '-module.exports = a;'], {
    to: '/dev/null',
  }),
  ...fileDiff('scripts/branco.cjs', ['@@ -3,0 +4,2 @@', '+', '+   ']),
  ...fileDiff('scripts/lib/w.cjs', ['@@ -1,0 +1 @@', '+w();']),
  ...fileDiff('scripts/lib/y.cjs', [
    '@@ -3 +3,2 @@ function y() {',
    '-  return 1;',
    '+  const v = 2;',
    '+  return v;',
  ]),
  ...fileDiff('scripts/m.mjs', ['@@ -1,0 +2 @@', '+export const m = 1;']),
  ...fileDiff('scripts/semteste.cjs', ['@@ -0,0 +1 @@', '+module.exports = 1;'], { from: '/dev/null' }),
  ...fileDiff('scripts/so-e2e.cjs', ['@@ -0,0 +1 @@', '+module.exports = 2;'], { from: '/dev/null' }),
  ...fileDiff('scripts/x.cjs', [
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
  ]),
  ...fileDiff('src/fora.cjs', ['@@ -1,0 +2 @@', '+module.exports = 2;']),
  '',
].join('\n');

const TESTS = [
  { file: 'scripts/x.test.cjs', source: "const assert = require('node:assert');" },
  { file: 'scripts/k.test.cjs', source: 'const x = require("./x.cjs");' },
  { file: 'scripts/x.e2e.test.cjs', source: "require('./x.cjs');" },
  { file: 'scripts/lib-y.test.cjs', source: '' },
  { file: 'scripts/z.test.cjs', source: "const { y } = require('./lib/y.cjs');" },
  { file: 'scripts/usa-w.test.cjs', source: "const { w } = require('./lib/w.cjs');" },
  { file: 'scripts/w2.test.cjs', source: 'const { w } = require("./lib/w.cjs");' },
  { file: 'scripts/w.e2e.test.cjs', source: "require('./lib/w.cjs');" },
  { file: 'scripts/so-e2e.e2e.test.cjs', source: "require('./so-e2e.cjs');" },
  { file: 'scripts/nada.test.cjs', source: "require('./lib/yy.cjs'); require('./outro.cjs');" },
  { file: 'scripts/a.test.cjs', source: "require('./m.mjs'); require('../src/fora.cjs');" },
];

/** @param {any} scope */
const sortedGroups = (scope) => ({
  ...scope,
  groups: scope.groups.map((/** @type {any} */ g) => ({ ...g, tests: [...g.tests].sort() })),
});

test('scopeFromDiff: grupos por arquivo, nome antes de require, e2e fora e untested', () => {
  assert.deepEqual(sortedGroups(scopeFromDiff(DIFF, TESTS)), {
    mutate: ['scripts/lib/w.cjs:1-1', 'scripts/lib/y.cjs:3-4', 'scripts/x.cjs:10-14', 'scripts/x.cjs:25-25'],
    groups: [
      {
        file: 'scripts/lib/w.cjs',
        mutate: ['scripts/lib/w.cjs:1-1'],
        tests: ['scripts/usa-w.test.cjs', 'scripts/w2.test.cjs'],
      },
      { file: 'scripts/lib/y.cjs', mutate: ['scripts/lib/y.cjs:3-4'], tests: ['scripts/lib-y.test.cjs'] },
      {
        file: 'scripts/x.cjs',
        mutate: ['scripts/x.cjs:10-14', 'scripts/x.cjs:25-25'],
        tests: ['scripts/x.test.cjs'],
      },
    ],
    tests: ['scripts/lib-y.test.cjs', 'scripts/usa-w.test.cjs', 'scripts/w2.test.cjs', 'scripts/x.test.cjs'],
    untested: ['scripts/semteste.cjs', 'scripts/so-e2e.cjs'],
  });
});

test('scopeFromDiff: require só entra quando não há teste de mesmo nome', () => {
  const only = fileDiff('scripts/x.cjs', ['@@ -1,0 +2 @@', '+x();', '']).join('\n');
  const named = { file: 'scripts/x.test.cjs', source: '' };
  const byRequire = { file: 'scripts/k.test.cjs', source: "require('./x.cjs');" };
  const e2e = { file: 'scripts/x.e2e.test.cjs', source: "require('./x.cjs');" };
  assert.deepEqual(scopeFromDiff(only, [named, byRequire, e2e]).groups, [
    { file: 'scripts/x.cjs', mutate: ['scripts/x.cjs:2-2'], tests: ['scripts/x.test.cjs'] },
  ]);
  assert.deepEqual(scopeFromDiff(only, [byRequire, e2e]).groups, [
    { file: 'scripts/x.cjs', mutate: ['scripts/x.cjs:2-2'], tests: ['scripts/k.test.cjs'] },
  ]);
  assert.deepEqual(scopeFromDiff(only, [e2e]), {
    mutate: [],
    groups: [],
    tests: [],
    untested: ['scripts/x.cjs'],
  });
});

test('scopeFromDiff: arquivo sem teste fica fora do mutate e nenhum teste roda por ele', () => {
  const only = DIFF.slice(
    DIFF.indexOf('diff --git a/scripts/semteste.cjs'),
    DIFF.indexOf('diff --git a/scripts/so-e2e.cjs'),
  );
  assert.deepEqual(scopeFromDiff(only, TESTS), {
    mutate: [],
    groups: [],
    tests: [],
    untested: ['scripts/semteste.cjs'],
  });
  assert.deepEqual(scopeFromDiff('', TESTS), { mutate: [], groups: [], tests: [], untested: [] });
});

test('scopeFromDiff: .js de scripts/ conta; mjs, testes, fora de scripts e linha só com espaço não', () => {
  const diff = fileDiff('scripts/lib/q.js', ['@@ -1,0 +2 @@', '+q();', '']).join('\n');
  assert.deepEqual(scopeFromDiff(diff, [{ file: 'scripts/lib-q.test.cjs', source: '' }]), {
    mutate: ['scripts/lib/q.js:2-2'],
    groups: [
      { file: 'scripts/lib/q.js', mutate: ['scripts/lib/q.js:2-2'], tests: ['scripts/lib-q.test.cjs'] },
    ],
    tests: ['scripts/lib-q.test.cjs'],
    untested: [],
  });
  const ignored = DIFF.slice(0, DIFF.indexOf('diff --git a/scripts/lib/w.cjs'));
  assert.deepEqual(scopeFromDiff(ignored, TESTS), { mutate: [], groups: [], tests: [], untested: [] });
});

const report = (/** @type {Record<string, any>} */ files, extra = {}) => ({
  schemaVersion: '1',
  thresholds: { high: 80, low: 60 },
  ...extra,
  files,
});

test('mergeReports: primeiro relatório com files de todos', () => {
  const a = report(
    { 'scripts/a.cjs': { language: 'javascript', mutants: [{ id: '1' }] } },
    { projectRoot: '/r' },
  );
  const b = report(
    { 'scripts/b.cjs': { language: 'javascript', mutants: [{ id: '2' }] } },
    { projectRoot: '/x' },
  );
  assert.deepEqual(mergeReports([a, b]), {
    schemaVersion: '1',
    thresholds: { high: 80, low: 60 },
    projectRoot: '/r',
    files: { ...a.files, ...b.files },
  });
  assert.deepEqual(mergeReports([a]), a);
});

test('CLI --merge grava mutation.json juntando os group-*.json', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-mutmerge-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const a = report({ 'scripts/a.cjs': { mutants: [{ id: '1' }] } });
  const b = report({ 'scripts/b.cjs': { mutants: [{ id: '2' }] } });
  fs.writeFileSync(path.join(dir, 'group-0.json'), JSON.stringify(a));
  fs.writeFileSync(path.join(dir, 'group-1.json'), JSON.stringify(b));
  fs.writeFileSync(path.join(dir, 'outro.json'), JSON.stringify(report({ 'scripts/c.cjs': {} })));
  childProcess.execFileSync(
    process.execPath,
    [path.join(__dirname, 'lib', 'mutation-scope.cjs'), '--merge', dir],
    { encoding: 'utf8' },
  );
  const merged = JSON.parse(fs.readFileSync(path.join(dir, 'mutation.json'), 'utf8'));
  assert.deepEqual(Object.keys(merged.files).sort(), ['scripts/a.cjs', 'scripts/b.cjs']);
  assert.equal(merged.schemaVersion, '1');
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
    'scripts/novo.e2e.test.cjs': "require('./novo.cjs');\n",
  });
  git('add', '-A');
  git('commit', '-q', '-m', 'feat: muda');
  assert.deepEqual(mutationScope({ root: dir, base: 'main' }), {
    mutate: ['scripts/lib/y.cjs:2-2', 'scripts/x.cjs:6-7'],
    groups: [
      { file: 'scripts/lib/y.cjs', mutate: ['scripts/lib/y.cjs:2-2'], tests: ['scripts/lib-y.test.cjs'] },
      { file: 'scripts/x.cjs', mutate: ['scripts/x.cjs:6-7'], tests: ['scripts/x.test.cjs'] },
    ],
    tests: ['scripts/lib-y.test.cjs', 'scripts/x.test.cjs'],
    untested: ['scripts/novo.cjs'],
  });
});

// ---- US3: ratchet (scripts/mutation-baseline.json) ----

const BASELINE = {
  'scripts/x.cjs': { score: 50, tests: ['scripts/k.test.cjs', 'scripts/x.test.cjs'] },
  'scripts/lib/nao-mudou.cjs': { score: 70, tests: ['scripts/lib-nao-mudou.test.cjs'] },
};

test('scopeFromDiff com baseline: arquivo do baseline vira grupo inteiro com os tests do baseline', () => {
  const scope = sortedGroups(scopeFromDiff(DIFF, TESTS, BASELINE));
  assert.deepEqual(scope.groups, [
    {
      file: 'scripts/lib/w.cjs',
      mutate: ['scripts/lib/w.cjs:1-1'],
      tests: ['scripts/usa-w.test.cjs', 'scripts/w2.test.cjs'],
    },
    { file: 'scripts/lib/y.cjs', mutate: ['scripts/lib/y.cjs:3-4'], tests: ['scripts/lib-y.test.cjs'] },
    { file: 'scripts/x.cjs', mutate: ['scripts/x.cjs'], tests: ['scripts/k.test.cjs', 'scripts/x.test.cjs'] },
  ]);
  assert.deepEqual(scope.mutate, ['scripts/lib/w.cjs:1-1', 'scripts/lib/y.cjs:3-4', 'scripts/x.cjs']);
  assert.deepEqual(scope.tests, [
    'scripts/k.test.cjs',
    'scripts/lib-y.test.cjs',
    'scripts/usa-w.test.cjs',
    'scripts/w2.test.cjs',
    'scripts/x.test.cjs',
  ]);
  assert.deepEqual(scope.untested, ['scripts/semteste.cjs', 'scripts/so-e2e.cjs']);
});

test('scopeFromDiff com baseline: vale mesmo com só linha vazia e sem teste por nome', () => {
  const blank = fileDiff('scripts/lib/z.cjs', ['@@ -3,0 +4 @@', '+   ', '']).join('\n');
  const baseline = { 'scripts/lib/z.cjs': { score: 10, tests: ['scripts/qualquer.test.cjs'] } };
  assert.deepEqual(scopeFromDiff(blank, [], baseline), {
    mutate: ['scripts/lib/z.cjs'],
    groups: [
      { file: 'scripts/lib/z.cjs', mutate: ['scripts/lib/z.cjs'], tests: ['scripts/qualquer.test.cjs'] },
    ],
    tests: ['scripts/qualquer.test.cjs'],
    untested: [],
  });
  assert.deepEqual(scopeFromDiff(blank, []), { mutate: [], groups: [], tests: [], untested: [] });
});

test('baselineScope: um grupo por arquivo, inteiro, na ordem das chaves', () => {
  assert.deepEqual(
    baselineScope({
      'scripts/z.cjs': { score: 1, tests: ['scripts/t1.test.cjs'] },
      'scripts/a.cjs': { score: 2, tests: ['scripts/t1.test.cjs', 'scripts/t2.test.cjs'] },
    }),
    {
      mutate: ['scripts/z.cjs', 'scripts/a.cjs'],
      tests: ['scripts/t1.test.cjs', 'scripts/t2.test.cjs'],
      untested: [],
      groups: [
        { file: 'scripts/z.cjs', mutate: ['scripts/z.cjs'], tests: ['scripts/t1.test.cjs'] },
        {
          file: 'scripts/a.cjs',
          mutate: ['scripts/a.cjs'],
          tests: ['scripts/t1.test.cjs', 'scripts/t2.test.cjs'],
        },
      ],
    },
  );
  assert.deepEqual(baselineScope({}), { mutate: [], tests: [], untested: [], groups: [] });
});

test('readBaseline lê scripts/mutation-baseline.json ou devolve {}', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-baseline-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  assert.deepEqual(readBaseline(dir), {});
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.writeFileSync(path.join(dir, 'scripts', 'mutation-baseline.json'), JSON.stringify(BASELINE));
  assert.deepEqual(readBaseline(dir), BASELINE);
});

test('mutationScope: com base aplica o baseline no diff; sem base é o baselineScope', (t) => {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'qg-test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'qg-test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-mutbaseline-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args) => childProcess.execFileSync('git', args, { cwd: dir, encoding: 'utf8', env });
  const baseline = {
    'scripts/lib/y.cjs': { score: 40, tests: ['scripts/outro.test.cjs'] },
    'scripts/fixo.cjs': { score: 90, tests: ['scripts/fixo.test.cjs'] },
  };
  git('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  const put = (rel, content) => fs.writeFileSync(path.join(dir, rel), content);
  put('scripts/mutation-baseline.json', JSON.stringify(baseline));
  put('scripts/lib/y.cjs', 'module.exports = 1;\n');
  put('scripts/lib-y.test.cjs', '// convenção\n');
  put('scripts/outro.test.cjs', "require('./lib/y.cjs');\n");
  put('scripts/fixo.cjs', 'module.exports = 2;\n');
  put('scripts/fixo.test.cjs', '// fixo\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'chore: base');
  git('checkout', '-q', '-b', 'pr');
  put('scripts/lib/y.cjs', 'module.exports = 1;\nmodule.exports.b = 2;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'feat: muda');
  assert.deepEqual(mutationScope({ root: dir, base: 'main' }), {
    mutate: ['scripts/lib/y.cjs'],
    groups: [{ file: 'scripts/lib/y.cjs', mutate: ['scripts/lib/y.cjs'], tests: ['scripts/outro.test.cjs'] }],
    tests: ['scripts/outro.test.cjs'],
    untested: [],
  });
  const whole = baselineScope(baseline);
  assert.deepEqual(mutationScope({ root: dir, base: null }), whole);
  assert.deepEqual(mutationScope({ root: dir, base: '' }), whole);
  assert.deepEqual(whole.mutate, ['scripts/lib/y.cjs', 'scripts/fixo.cjs']);
});
