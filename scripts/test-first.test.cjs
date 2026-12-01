const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  analyzeCommits,
  evaluate,
  formatText,
  isProductionFile,
  isTestFile,
  parseArgs,
  parseCommitLog,
  readTestFirstMode,
  runCli,
  stem,
  testMatches,
} = require('./test-first.cjs');

const commit = (sha, files, subject = 's') => ({ sha, subject, files });

test('classifica teste e produção: JS/TS/Python, pastas de teste e o que fica de fora', () => {
  for (const file of [
    'src/a.test.js',
    'x.spec.ts',
    'tests/b.py',
    'pkg/test_c.py',
    'pkg/c_test.py',
    '__tests__/d.js',
  ])
    assert.ok(isTestFile(file), file);
  for (const file of ['src/a.js', 'scripts/lib/x.cjs', 'calc.py', 'app/v.tsx']) {
    assert.ok(isProductionFile(file), file);
    assert.ok(!isTestFile(file), file);
  }
  for (const file of ['README.md', 'node_modules/a/b.js', 'src/a.test.js', 'tests/b.py'])
    assert.ok(!isProductionFile(file), file);
});

test('stem e testMatches casam pelo nome, inclusive o lib-x.test.cjs deste repo', () => {
  assert.equal(stem('scripts/lib/diff-coverage.cjs'), 'diff-coverage');
  assert.equal(stem('scripts/lib-diff-coverage.test.cjs'), 'lib-diff-coverage');
  assert.equal(stem('pkg/test_calc.py'), 'calc');
  assert.equal(stem('pkg/calc_test.py'), 'calc');
  assert.ok(testMatches('scripts/lib-diff-coverage.test.cjs', 'scripts/lib/diff-coverage.cjs'));
  assert.ok(testMatches('src/a.test.js', 'src/a.js'));
  assert.ok(testMatches('tests/test_calc.py', 'calc.py'));
  assert.ok(!testMatches('src/ab.test.js', 'src/a.js'));
});

test('parseCommitLog lê o git log com NUL e nomes de arquivo', () => {
  const text = '\0aaa\tfeat: x\n\nsrc/a.js\nsrc\\b.js\n\0bbb\ttest: y\n\nsrc/a.test.js\n';
  assert.deepEqual(parseCommitLog(text), [
    commit('aaa', ['src/a.js', 'src/b.js'], 'feat: x'),
    commit('bbb', ['src/a.test.js'], 'test: y'),
  ]);
  assert.deepEqual(parseCommitLog(''), []);
});

test('analyzeCommits: antes, junto, depois e sem teste, pela primeira vez que cada um aparece', () => {
  const { files, counts } = analyzeCommits([
    commit('c1', ['src/antes.test.js']),
    commit('c2', ['src/antes.js', 'src/junto.js', 'src/junto.test.js', 'src/depois.js', 'src/sem.js']),
    commit('c3', ['src/depois.test.js', 'src/antes.js']),
  ]);
  const byFile = Object.fromEntries(files.map((f) => [f.file, f]));
  assert.equal(byFile['src/antes.js'].verdict, 'antes');
  assert.equal(byFile['src/antes.js'].testCommit, 'c1');
  assert.equal(byFile['src/junto.js'].verdict, 'junto');
  assert.deepEqual(
    [byFile['src/depois.js'].verdict, byFile['src/depois.js'].codeCommit, byFile['src/depois.js'].testCommit],
    ['depois', 'c2', 'c3'],
  );
  assert.equal(byFile['src/sem.js'].verdict, 'sem-teste');
  assert.deepEqual(counts, { antes: 1, junto: 1, depois: 1, 'sem-teste': 1 });
});

test('evaluate: só "depois" viola; block sai 1, advisory e off avisam; sem código é SKIPPED', () => {
  const late = [commit('c1', ['src/a.js']), commit('c2', ['src/a.test.js'])];
  assert.deepEqual(
    [
      evaluate({ commits: late, mode: 'block', base: 'main' }).status,
      evaluate({ commits: late, mode: 'block' }).exitCode,
    ],
    ['failed', 1],
  );
  const advisory = evaluate({ commits: late, mode: 'advisory', base: 'main' });
  assert.deepEqual([advisory.status, advisory.exitCode], ['warned', 0]);
  assert.equal(evaluate({ commits: late, mode: 'off', base: 'main' }).exitCode, 0);
  const first = [commit('c1', ['src/a.test.js']), commit('c2', ['src/a.js'])];
  assert.equal(evaluate({ commits: first, mode: 'block', base: 'main' }).status, 'passed');
  const docs = evaluate({ commits: [commit('c1', ['README.md'])], mode: 'block', base: 'main' });
  assert.deepEqual([docs.status, docs.exitCode], ['skipped', 0]);
});

test('formatText lista o que chegou depois e o que ficou sem teste', () => {
  const result = evaluate({
    commits: [commit('aaaaaaaaa', ['src/a.js', 'src/b.js']), commit('bbbbbbbbb', ['src/a.test.js'])],
    mode: 'advisory',
    base: 'main',
  });
  const text = formatText(result);
  assert.match(text, /^Teste antes do código: WARNED \(base main, 2 commit\(s\), advisory\)/);
  assert.match(text, /antes 0 · junto 0 · depois 1 · sem teste 1/);
  assert.match(
    text,
    /▲ src\/a\.js: teste depois do código \(código em aaaaaaa, src\/a\.test\.js só em bbbbbbb\)/,
  );
  assert.match(text, /- src\/b\.js: sem teste no PR/);
  assert.match(text, /Regra: os testes vão num commit antes do código/);
  const skipped = formatText(evaluate({ commits: [], mode: 'off', base: 'main' }));
  assert.match(skipped, /SKIPPED[\s\S]*nenhum código de produção alterado/);
});

test('parseArgs e readTestFirstMode: valores, erros e padrão off', () => {
  assert.deepEqual(parseArgs(['--base', 'main', '--json', '--report', 'r.json', '--root', '/x']), {
    base: 'main',
    json: true,
    report: 'r.json',
    root: '/x',
  });
  assert.throws(() => parseArgs(['--base']), /--base exige um valor/);
  assert.throws(() => parseArgs(['--nope']), /argumento desconhecido/);
  const reader = (policy) => () => JSON.stringify(policy);
  assert.equal(readTestFirstMode('/r', reader({ ci: {} })), 'off');
  assert.equal(readTestFirstMode('/r', reader({ ci: { testFirst: 'block' } })), 'block');
  assert.throws(
    () => readTestFirstMode('/r', reader({ ci: { testFirst: 'sim' } })),
    /ci\.testFirst precisa ser/,
  );
  const enoent = () => {
    throw Object.assign(new Error('x'), { code: 'ENOENT' });
  };
  assert.equal(readTestFirstMode('/r', enoent), 'off');
  assert.throws(() => readTestFirstMode('/r', () => '{'), /policy\.json inválida/);
});

function git(cwd, ...args) {
  return childProcess.execFileSync('git', args, { cwd, encoding: 'utf8', env: cleanGitEnv() });
}

function cleanGitEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
}

test('runCli num repo real sem remoto: acha main local, grava o relatório e respeita block', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-testfirst-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'qg-test');
  git(dir, 'config', 'user.email', 'qg-test@example.invalid');
  fs.writeFileSync(path.join(dir, 'README.md'), '# x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'chore: base');
  git(dir, 'checkout', '-q', '-b', 'feat/x');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'feat: código');
  fs.writeFileSync(path.join(dir, 'src', 'a.test.js'), '// teste\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'test: depois');

  const out = [];
  const err = [];
  const io = { stdout: (t) => out.push(t), stderr: (t) => err.push(t), env: {} };
  assert.equal(runCli(['--root', dir, '--report', 'r/test-first.json'], io), 0);
  assert.match(out[0], /WARNED \(base main, 2 commit\(s\), off\)/);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'r', 'test-first.json'), 'utf8'));
  assert.equal(saved.counts.depois, 1);

  fs.mkdirSync(path.join(dir, '.quality-gate'));
  fs.writeFileSync(path.join(dir, '.quality-gate', 'policy.json'), '{"ci":{"testFirst":"block"}}');
  assert.equal(runCli(['--root', dir, '--json'], io), 1);
  assert.equal(JSON.parse(out[1]).status, 'failed');

  assert.equal(runCli(['--root', dir, '--base', 'nao-existe', '--report', 'r/e.json'], io), 2);
  assert.match(err.at(-1), /git log falhou contra nao-existe/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'r', 'e.json'), 'utf8')).status, 'error');
  assert.equal(runCli(['--x'], io), 2);
  assert.match(err.at(-1), /Uso: node scripts\/test-first\.cjs/);
  fs.rmSync(dir, { recursive: true, force: true });
});
