const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { evaluateDiffCoverage, isGatedSource } = require('./lib/diff-coverage.cjs');
const { formatReport, main, parseArgs, runDiffCoverageGate } = require('./diff-coverage-gate.cjs');

const ENABLED = { enabled: true, minPercentage: 90, blockOnFailure: true };

function diffFor(file, addedLines, startLine = 1) {
  const body = addedLines.map((l) => `+${l}`).join('\n');
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${startLine - 1},0 +${startLine},${addedLines.length} @@`,
    body,
  ].join('\n');
}

function lcovFor(file, hits) {
  const da = Object.entries(hits)
    .map(([line, h]) => `DA:${line},${h}`)
    .join('\n');
  return `SF:${file}\n${da}\nend_of_record\n`;
}

test('isGatedSource accepts production JS and excludes tests and build output', () => {
  assert.equal(isGatedSource('scripts/foo.cjs'), true);
  assert.equal(isGatedSource('src/app.tsx'), true);
  assert.equal(isGatedSource('scripts/foo.test.cjs'), false);
  assert.equal(isGatedSource('dist/bundle.js'), false);
  assert.equal(isGatedSource('README.md'), false);
  assert.equal(isGatedSource('.semgrep/tests/rule.js'), false);
  assert.equal(isGatedSource('scripts/semgrep-helper.cjs'), true);
});

test('evaluateDiffCoverage passes when every new executable line is covered', () => {
  const diff = diffFor('scripts/a.cjs', ['const x = 1;', 'const y = 2;']);
  const lcov = lcovFor('scripts/a.cjs', { 1: 3, 2: 1 });
  const r = evaluateDiffCoverage({ diffText: diff, lcovText: lcov, minDiffCoverage: 90 });
  assert.equal(r.passed, true);
  assert.equal(r.pct, 100);
  assert.deepEqual(r.untestedFiles, []);
});

test('evaluateDiffCoverage fails when a new executable line has zero hits', () => {
  const diff = diffFor('scripts/a.cjs', ['const x = 1;', 'const y = 2;']);
  const lcov = lcovFor('scripts/a.cjs', { 1: 3, 2: 0 });
  const r = evaluateDiffCoverage({ diffText: diff, lcovText: lcov, minDiffCoverage: 90 });
  assert.equal(r.passed, false);
  assert.equal(r.pct, 50);
  assert.deepEqual(r.uncovered, [{ file: 'scripts/a.cjs', line: 2, status: 'uncovered' }]);
});

test('evaluateDiffCoverage counts a changed production file with no LCOV record as untested', () => {
  const diff = diffFor('scripts/new-feature.cjs', ['function f() {', '  return 1;', '}']);
  const r = evaluateDiffCoverage({
    diffText: diff,
    lcovText: lcovFor('scripts/other.cjs', { 1: 1 }),
    minDiffCoverage: 90,
  });
  assert.equal(r.passed, false);
  assert.deepEqual(r.untestedFiles, ['scripts/new-feature.cjs']);
  assert.equal(r.totalLines, 3);
  assert.equal(r.coveredLines, 0);
});

test('evaluateDiffCoverage ignores blank lines in untested files', () => {
  const diff = diffFor('scripts/blank.cjs', ['', '   ', '']);
  const r = evaluateDiffCoverage({ diffText: diff, lcovText: '', minDiffCoverage: 90 });
  assert.equal(r.passed, true);
  assert.deepEqual(r.untestedFiles, []);
});

test('evaluateDiffCoverage ignores test files in the diff', () => {
  const diff = diffFor('scripts/foo.test.cjs', ['test("x", () => {});']);
  const r = evaluateDiffCoverage({ diffText: diff, lcovText: '', minDiffCoverage: 90 });
  assert.equal(r.totalLines, 0);
  assert.equal(r.passed, true);
});

test('evaluateDiffCoverage does not match a file by partial name suffix', () => {
  // "a.cjs" no diff não pode casar com "scripts/data.cjs" no LCOV.
  const diff = diffFor('a.cjs', ['const x = 1;']);
  const r = evaluateDiffCoverage({
    diffText: diff,
    lcovText: lcovFor('scripts/data.cjs', { 1: 1 }),
    minDiffCoverage: 90,
  });
  assert.deepEqual(r.untestedFiles, ['a.cjs']);
});

test('runDiffCoverageGate is skipped when ci.diffCoverage is disabled', () => {
  const r = runDiffCoverageGate({ config: { enabled: false }, diffText: '', lcovText: '' });
  assert.equal(r.status, 'skipped');
});

test('runDiffCoverageGate reports failed when blocking and advisory when not blocking', () => {
  const diff = diffFor('scripts/a.cjs', ['const x = 1;']);
  const lcov = lcovFor('scripts/a.cjs', { 1: 0 });
  const blocking = runDiffCoverageGate({ config: ENABLED, diffText: diff, lcovText: lcov });
  assert.equal(blocking.status, 'failed');
  const advisory = runDiffCoverageGate({
    config: { ...ENABLED, blockOnFailure: false },
    diffText: diff,
    lcovText: lcov,
  });
  assert.equal(advisory.status, 'advisory');
  assert.equal(advisory.blocking, false);
});

test('runDiffCoverageGate fails closed when the LCOV file is missing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-dcg-'));
  const r = runDiffCoverageGate({
    root: dir,
    config: ENABLED,
    diffText: diffFor('scripts/a.cjs', ['const x = 1;']),
  });
  assert.equal(r.status, 'error');
  assert.match(r.reason, /relatorio de cobertura nao encontrado .*lcov\.info/);
});

test('runDiffCoverageGate fails closed when git diff cannot run', () => {
  const r = runDiffCoverageGate({
    config: ENABLED,
    base: 'origin/nao-existe',
    lcovText: '',
    execFileSync: () => {
      throw new Error('fatal: bad revision');
    },
  });
  assert.equal(r.status, 'error');
  assert.match(r.reason, /git diff falhou/);
});

test('runDiffCoverageGate reads the policy from ci.diffCoverage', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-dcg-policy-'));
  fs.mkdirSync(path.join(dir, '.quality-gate'));
  fs.writeFileSync(
    path.join(dir, '.quality-gate', 'policy.json'),
    JSON.stringify({ ci: { diffCoverage: { enabled: true, minPercentage: 50, blockOnFailure: false } } }),
  );
  const r = runDiffCoverageGate({
    root: dir,
    diffText: diffFor('scripts/a.cjs', ['const x = 1;', 'const y = 2;']),
    lcovText: lcovFor('scripts/a.cjs', { 1: 1, 2: 0 }),
  });
  assert.equal(r.minDiffCoverage, 50);
  assert.equal(r.status, 'passed');
});

test('formatReport lists untested files and uncovered lines', () => {
  const r = evaluateDiffCoverage({
    diffText: diffFor('scripts/new.cjs', ['const x = 1;']),
    lcovText: '',
    minDiffCoverage: 90,
  });
  const text = formatReport({ status: 'failed', ...r });
  assert.match(text, /FAILED/);
  assert.match(text, /scripts\/new\.cjs/);
});

test('parseArgs reads --base, --lcov, --coverage and --json', () => {
  const a = parseArgs(['--base', 'abc123', '--lcov=out/lcov.info', '--coverage', 'coverage.xml', '--json']);
  assert.equal(a.base, 'abc123');
  assert.deepEqual(a.coverage, ['out/lcov.info', 'coverage.xml']);
  assert.equal(a.json, true);
  assert.deepEqual(parseArgs(['--coverage=a.xml', '--lcov', 'b.info']).coverage, ['a.xml', 'b.info']);
});

test('runDiffCoverageGate reads the diff from git when no diffText is given', () => {
  const diff = diffFor('scripts/a.cjs', ['const x = 1;']);
  const r = runDiffCoverageGate({
    config: ENABLED,
    base: 'origin/main',
    lcovText: lcovFor('scripts/a.cjs', { 1: 1 }),
    execFileSync: (cmd, args, opts) => {
      assert.equal(cmd, 'git');
      assert.deepEqual(args, ['diff', '--unified=0', 'origin/main...HEAD']);
      assert.ok(opts.maxBuffer > 1024 * 1024, 'diff grande nao pode estourar o buffer padrao de 1 MB');
      return diff;
    },
  });
  assert.equal(r.status, 'passed');
});

test('formatReport truncates long uncovered lists and marks advisory mode', () => {
  const addedLines = Array.from({ length: 60 }, (_, i) => `const v${i} = ${i};`);
  const r = evaluateDiffCoverage({
    diffText: diffFor('scripts/big.cjs', addedLines),
    lcovText: lcovFor('scripts/big.cjs', Object.fromEntries(addedLines.map((_, i) => [i + 1, 0]))),
    minDiffCoverage: 90,
  });
  const text = formatReport({ status: 'advisory', ...r });
  assert.match(text, /\.\.\. e mais 10/);
  assert.match(text, /advisory/);
});

test('evaluateDiffCoverage only gates files under include prefixes when set', () => {
  const diff = [diffFor('scripts/tool.cjs', ['const a = 1;']), diffFor('src/app.js', ['const b = 2;'])].join(
    '\n',
  );
  const r = evaluateDiffCoverage({
    diffText: diff,
    lcovText: lcovFor('src/app.js', { 1: 1 }),
    minDiffCoverage: 90,
    include: ['src/'],
  });
  assert.equal(r.passed, true);
  assert.deepEqual(r.untestedFiles, []);
});

const childProcessForTests = require('node:child_process');

function coberturaFor(source, file, hits) {
  const lines = Object.entries(hits)
    .map(([line, h]) => `<line number="${line}" hits="${h}"/>`)
    .join('');
  return `<?xml version="1.0" ?>\n<coverage version="7.15.4"><sources><source>${source}</source></sources><packages><package name="p"><classes><class name="m" filename="${file}"><methods/><lines>${lines}</lines></class></classes></package></packages></coverage>\n`;
}

function projectWith(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-dcg-fmt-'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

test('runDiffCoverageGate soma lcov.info e coverage.xml num projeto misto JS + Python', () => {
  const dir = projectWith({
    'coverage/lcov.info': lcovFor('web/app.js', { 1: 1 }),
    'coverage/coverage.xml': coberturaFor('/home/runner/work/r/r/api/src', 'pkg/mod.py', { 1: 1, 2: 1 }),
  });
  const diff = [
    diffFor('web/app.js', ['const a = 1;']),
    diffFor('api/src/pkg/mod.py', ['import os', 'x = 1']),
    diffFor('api/tests/test_mod.py', ['def test_x():', '    assert True']),
  ].join('\n');
  const r = runDiffCoverageGate({ root: dir, config: ENABLED, diffText: diff });
  assert.equal(r.status, 'passed');
  assert.equal(r.totalLines, 3);
  assert.deepEqual(r.untestedFiles, []);
  assert.deepEqual(
    r.coverageFiles.map((f) => path.relative(dir, f).replace(/\\/g, '/')),
    ['coverage/lcov.info', 'coverage/coverage.xml'],
  );
});

test('runDiffCoverageGate acha coverage.xml na raiz e cobertura-coverage.xml sozinho', () => {
  for (const file of ['coverage.xml', 'coverage/cobertura-coverage.xml']) {
    const dir = projectWith({ [file]: coberturaFor('.', 'src/mod.py', { 1: 0 }) });
    const r = runDiffCoverageGate({ root: dir, config: ENABLED, diffText: diffFor('src/mod.py', ['x = 1']) });
    assert.equal(r.status, 'failed', file);
    assert.deepEqual(r.uncovered, [{ file: 'src/mod.py', line: 1, status: 'uncovered' }]);
  }
});

test('runDiffCoverageGate com --coverage explicito le so o arquivo pedido', () => {
  const dir = projectWith({
    'coverage/lcov.info': lcovFor('src/mod.py', { 1: 0 }),
    'out/cov.xml': coberturaFor('.', 'src/mod.py', { 1: 5 }),
  });
  const r = runDiffCoverageGate({
    root: dir,
    config: ENABLED,
    coverage: ['out/cov.xml'],
    diffText: diffFor('src/mod.py', ['x = 1']),
  });
  assert.equal(r.status, 'passed');
  const missing = runDiffCoverageGate({
    root: dir,
    config: ENABLED,
    coverage: ['nao/existe.xml'],
    diffText: '',
  });
  assert.equal(missing.status, 'error');
  assert.match(missing.reason, /existe\.xml/);
});

test('runDiffCoverageGate so com lcov.info mantem o resultado de antes', () => {
  const dir = projectWith({ 'coverage/lcov.info': lcovFor('scripts/a.cjs', { 1: 1, 2: 0 }) });
  const diff = diffFor('scripts/a.cjs', ['const x = 1;', 'const y = 2;']);
  const viaFile = runDiffCoverageGate({ root: dir, config: ENABLED, diffText: diff });
  const viaText = runDiffCoverageGate({
    config: ENABLED,
    diffText: diff,
    lcovText: lcovFor('scripts/a.cjs', { 1: 1, 2: 0 }),
  });
  const viaLcovOption = runDiffCoverageGate({
    root: dir,
    config: ENABLED,
    lcov: 'coverage/lcov.info',
    diffText: diff,
  });
  for (const r of [viaFile, viaText, viaLcovOption]) {
    assert.equal(r.status, 'failed');
    assert.equal(r.pct, 50);
    assert.deepEqual(r.uncovered, [{ file: 'scripts/a.cjs', line: 2, status: 'uncovered' }]);
  }
});

test('formato de cobertura desconhecido gera erro claro e sai com codigo 2', () => {
  const dir = projectWith({
    '.quality-gate/policy.json': JSON.stringify({ ci: { diffCoverage: { enabled: true } } }),
    'coverage/coverage.json': '{"files": {}}',
  });
  const r = runDiffCoverageGate({
    root: dir,
    config: ENABLED,
    coverage: ['coverage/coverage.json'],
    diffText: '',
  });
  assert.equal(r.status, 'error');
  assert.equal(r.code, 2);
  assert.match(formatReport(r), /formato de cobertura desconhecido .*coverage\.json/);

  const run = childProcessForTests.spawnSync(
    process.execPath,
    [
      path.join(__dirname, 'diff-coverage-gate.cjs'),
      '--root',
      dir,
      '--base',
      'HEAD',
      '--coverage',
      'coverage/coverage.json',
    ],
    { encoding: 'utf8', cwd: dir },
  );
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stdout, /formato de cobertura desconhecido/);
});

test('JSON traz os relatórios lidos com o formato e o resultado por linguagem; o texto mostra os dois', () => {
  const dir = projectWith({
    'coverage/lcov.info': lcovFor('web/app.js', { 1: 1, 2: 0 }),
    'coverage/coverage.xml': coberturaFor('.', 'api/mod.py', { 1: 1 }),
  });
  const diff = [diffFor('web/app.js', ['a()', 'b()']), diffFor('api/mod.py', ['x = 1'])].join('\n');
  const r = runDiffCoverageGate({ root: dir, config: ENABLED, diffText: diff });
  assert.deepEqual(r.coverageReports, [
    { file: 'coverage/lcov.info', format: 'lcov' },
    { file: 'coverage/coverage.xml', format: 'cobertura' },
  ]);
  assert.deepEqual(r.byLanguage, {
    js: { totalLines: 2, coveredLines: 1, pct: 50 },
    python: { totalLines: 1, coveredLines: 1, pct: 100 },
  });
  const text = formatReport(r);
  assert.match(text, /Relatórios: coverage\/lcov\.info \(LCOV\), coverage\/coverage\.xml \(Cobertura\)/);
  assert.match(text, /Por linguagem: JS\/TS 50% \(1\/2\) · Python 100% \(1\/1\)/);
});

test('byLanguage ignora arquivo só com linhas em branco e conta arquivo sem registro de cobertura', () => {
  const diff = [diffFor('src/a.py', ['', '  ']), diffFor('src/b.js', ['x()'])].join('\n');
  const r = evaluateDiffCoverage({ diffText: diff, coverageMap: new Map() });
  assert.deepEqual(r.byLanguage, { js: { totalLines: 1, coveredLines: 0, pct: 0 } });
});

test('main --report grava o mesmo JSON do --json no arquivo pedido', (t) => {
  const dir = projectWith({
    '.quality-gate/policy.json': JSON.stringify({ ci: { diffCoverage: { enabled: false } } }),
  });
  const out = path.join(dir, '.quality-gate', 'reports', 'diff-coverage.json');
  const logs = [];
  t.mock.method(console, 'log', (line) => logs.push(line));
  main(['--root', dir, '--report', out]);
  process.exitCode = 0;
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).status, 'skipped');
  assert.match(logs.join('\n'), /SKIPPED/);
  assert.equal(parseArgs(['--report', 'x.json']).report, 'x.json');
});

test('arquivo gerado (marcador nas primeiras linhas) fica fora do diff coverage', (t) => {
  const { isGeneratedFile } = require('./lib/diff-coverage.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-gerado-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bundle = path.join(dir, 'bundle.mjs');
  const normal = path.join(dir, 'app.js');
  fs.writeFileSync(bundle, '// GERADO por build.mjs -- NAO EDITE A MAO.\nconst x = 1;\n');
  fs.writeFileSync(normal, 'const x = 1;\n'.repeat(10) + '// GERADO mais abaixo não conta\n');
  assert.equal(isGeneratedFile(bundle), true);
  assert.equal(isGeneratedFile(normal), false);
  assert.equal(isGeneratedFile(path.join(dir, 'nao-existe.js')), false);

  const diffText = [
    '+++ b/bundle.mjs',
    '@@ -0,0 +1,1 @@',
    '+const x = 1;',
    '+++ b/app.js',
    '@@ -0,0 +1,1 @@',
    '+const y = 2;',
  ].join('\n');
  const coverageMap = new Map([['app.js', new Map([[1, 1]])]]);
  const result = evaluateDiffCoverage({
    diffText,
    coverageMap,
    isGenerated: (file) => file === 'bundle.mjs',
  });
  assert.equal(result.totalLines, 1);
  assert.equal(result.passed, true);
});
