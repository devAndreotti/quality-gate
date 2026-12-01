// Testes escritos só a partir de specs/013-prova-do-vermelho/spec.md (verificação independente).
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  classifyFile,
  evaluate,
  formatText,
  isBehaviorCommit,
  isLoadError,
  parseJunit,
  runCli,
} = require('./red-check.cjs');
const { nodeWorkflow } = require('./lib/workflow-templates.cjs');

// Em hooks do git estas variáveis apontam para o repositório de fora; os repos descartáveis não podem herdá-las.
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete process.env[key];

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

// ---- Integração com git e node de verdade (cenários de aceite da US1) ----

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'qg-test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'qg-test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
};

function git(cwd, ...args) {
  return childProcess.execFileSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV });
}

const SUM_BASE = 'module.exports = (a, b) => a + b;\n';
const SUM_NEW = 'module.exports = (a, b) => Number(a) + Number(b);\n';
const IT_BASE = "  it('soma 2 e 2', () => assert.equal(sum(2, 2), 4));";
const IT_FORTE = "  it('soma strings numéricas', () => assert.equal(sum('2', '3'), 5));";
const IT_FRACO = "  it('retorna algo', () => assert.ok(sum(1, 2)));";

/**
 * @param {string[]} its
 * @param {{ top?: string, marker?: string }} [opts]
 */
function sumTest(its, { top = '', marker } = {}) {
  return [
    "const assert = require('node:assert/strict');",
    "const { describe, it, test } = require('node:test');",
    marker ? `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x');` : '',
    "const sum = require('../src/sum.cjs');",
    "describe('sum', () => {",
    ...its,
    '});',
    top,
    '',
  ].join('\n');
}

/**
 * @param {any} t
 * @param {{ mode?: string }} [opts]
 */
function makeRepo(t, { mode } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-red-'));
  const marker = `${dir}-marker`;
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    fs.rmSync(marker, { force: true });
  });
  const write = (files) => {
    for (const [rel, content] of Object.entries(files)) {
      const abs = path.join(dir, rel);
      if (content === null) fs.rmSync(abs);
      else {
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content);
      }
    }
  };
  git(dir, 'init', '-q', '-b', 'main');
  write({
    'package.json': '{ "name": "descartavel", "private": true }\n',
    'src/sum.cjs': SUM_BASE,
    'test/sum.test.cjs': sumTest([IT_BASE]),
  });
  if (mode !== undefined)
    write({ '.quality-gate/policy.json': JSON.stringify({ ci: { redCheck: { mode } } }) });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'chore: base');
  git(dir, 'checkout', '-q', '-b', 'pr');
  const commit = (message, files) => {
    write(files);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', message);
  };
  return { dir, marker, commit };
}

function run(dir, extra = ['--json']) {
  const out = [];
  const err = [];
  const headBefore = git(dir, 'rev-parse', 'HEAD');
  const branchBefore = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  const code = runCli(['--base', 'main', '--root', dir, ...extra], {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    env: {},
  });
  // Cenário 9: o worktree temporário sumiu e o checkout do usuário não mudou.
  const worktrees = git(dir, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((l) => l.startsWith('worktree '));
  assert.equal(worktrees.length, 1, worktrees.join('\n'));
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(git(dir, 'rev-parse', 'HEAD'), headBefore);
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), branchBefore);
  const stdout = out.join('');
  const json = extra.includes('--json') && code !== 2 ? JSON.parse(stdout) : undefined;
  return { code, stdout, stderr: err.join(''), json };
}

const byFile = (json, file) => {
  const found = json.files.find((f) => f.file.replaceAll('\\', '/') === file);
  assert.ok(found, `${file} fora de ${JSON.stringify(json.files)}`);
  return found;
};

test('cenário 1: fix com teste forte fica vermelho no código antigo e passa', (t) => {
  const repo = makeRepo(t);
  repo.commit('fix: soma strings numéricas', {
    'src/sum.cjs': SUM_NEW,
    'test/sum.test.cjs': sumTest([IT_BASE, IT_FORTE]),
  });
  const { code, json } = run(repo.dir);
  assert.equal(code, 0);
  assert.equal(json.status, 'passed');
  const sum = byFile(json, 'test/sum.test.cjs');
  assert.equal(sum.verdict, 'vermelho');
  assert.deepEqual(sum.newTests, ['sum > soma strings numéricas']);
  assert.deepEqual(sum.green, []);
});

test('cenário 2: feat com teste fraco falha em block e lista arquivo e nome', (t) => {
  const repo = makeRepo(t, { mode: 'block' });
  repo.commit('feat: soma strings numéricas', {
    'src/sum.cjs': SUM_NEW,
    'test/sum.test.cjs': sumTest([IT_BASE, IT_FRACO]),
  });
  const { code, json } = run(repo.dir);
  assert.equal(code, 1);
  assert.equal(json.status, 'failed');
  assert.equal(json.mode, 'block');
  const sum = byFile(json, 'test/sum.test.cjs');
  assert.equal(sum.verdict, 'verde');
  assert.deepEqual(sum.green, ['sum > retorna algo']);
  const text = run(repo.dir, []);
  assert.equal(text.code, 1);
  const lines = text.stdout.split('\n');
  assert.match(lines[0], /^Prova do vermelho: FAILED\b/);
  assert.ok(
    lines.some((l) => l.includes('test/sum.test.cjs') && l.includes('sum > retorna algo')),
    text.stdout,
  );
});

test('cenário 2: o mesmo teste fraco em advisory só avisa', (t) => {
  const repo = makeRepo(t, { mode: 'advisory' });
  repo.commit('feat: soma strings numéricas', {
    'src/sum.cjs': SUM_NEW,
    'test/sum.test.cjs': sumTest([IT_BASE, IT_FRACO]),
  });
  const { code, json } = run(repo.dir);
  assert.equal(code, 0);
  assert.equal(json.status, 'warned');
  assert.deepEqual(byFile(json, 'test/sum.test.cjs').green, ['sum > retorna algo']);
});

test('cenário 3: só o teste novo é cobrado, pelo nome completo com describe', (t) => {
  const repo = makeRepo(t, { mode: 'block' });
  repo.commit('fix: soma strings numéricas', {
    'src/sum.cjs': SUM_NEW,
    'test/sum.test.cjs': sumTest([IT_BASE, IT_FORTE]),
  });
  const first = run(repo.dir);
  assert.equal(first.code, 0);
  assert.equal(first.json.status, 'passed');
  const sum = byFile(first.json, 'test/sum.test.cjs');
  assert.equal(sum.verdict, 'vermelho');
  assert.ok(!sum.newTests.includes('sum > soma 2 e 2'));

  // Mesmo nome fora do describe é outro teste: novo e verde.
  repo.commit('test: mesmo nome fora do describe', {
    'test/sum.test.cjs': sumTest([IT_BASE, IT_FORTE], {
      top: "test('soma 2 e 2', () => assert.equal(sum(2, 2), 4));",
    }),
  });
  const second = run(repo.dir);
  assert.equal(second.code, 1);
  assert.equal(second.json.status, 'failed');
  const again = byFile(second.json, 'test/sum.test.cjs');
  assert.equal(again.verdict, 'verde');
  assert.deepEqual(again.green, ['soma 2 e 2']);
  assert.deepEqual([...again.newTests].sort(), ['soma 2 e 2', 'sum > soma strings numéricas']);
});

test('cenário 4: módulo novo fica vermelho por carga, sem violação', (t) => {
  const repo = makeRepo(t, { mode: 'block' });
  repo.commit('feat: módulo novo', {
    'src/novo.cjs': "module.exports = () => 'novo';\n",
    'test/novo.test.cjs': [
      "const assert = require('node:assert/strict');",
      "const test = require('node:test');",
      "const novo = require('../src/novo.cjs');",
      "test('devolve novo', () => assert.equal(novo(), 'novo'));",
      '',
    ].join('\n'),
  });
  const { code, json } = run(repo.dir);
  assert.equal(code, 0);
  assert.equal(json.status, 'passed');
  assert.equal(byFile(json, 'test/novo.test.cjs').verdict, 'carga');
  assert.equal(json.counts.carga, 1);
  assert.equal(json.counts.verde, 0);
});

test('cenário 5: PR sem feat nem fix é pulado sem rodar teste', (t) => {
  const repo = makeRepo(t, { mode: 'block' });
  repo.commit('refactor: soma converte', { 'src/sum.cjs': SUM_NEW });
  repo.commit('test: teste fraco', {
    'test/sum.test.cjs': sumTest([IT_BASE, IT_FRACO], { marker: repo.marker }),
  });
  repo.commit('docs: nada', { 'README.md': '# x\n' });
  repo.commit('chore: nada', { 'README.md': '# y\n' });
  const { code, json } = run(repo.dir);
  assert.equal(code, 0);
  assert.equal(json.status, 'skipped');
  assert.ok(json.reason, 'motivo vazio');
  assert.ok(!fs.existsSync(repo.marker), 'teste executado');
});

test('cenário 6: feat sem teste alterado é pulado', (t) => {
  const repo = makeRepo(t, { mode: 'block' });
  repo.commit('feat: soma converte', { 'src/sum.cjs': SUM_NEW });
  const { code, json } = run(repo.dir);
  assert.equal(code, 0);
  assert.equal(json.status, 'skipped');
  assert.ok(json.reason, 'motivo vazio');
});

test('cenário 6: feat sem código de produção alterado é pulado', (t) => {
  const repo = makeRepo(t, { mode: 'block' });
  repo.commit('feat: só teste', {
    'test/sum.test.cjs': sumTest([IT_BASE, IT_FRACO], { marker: repo.marker }),
  });
  const { code, json } = run(repo.dir);
  assert.equal(code, 0);
  assert.equal(json.status, 'skipped');
  assert.ok(json.reason, 'motivo vazio');
});

test('cenário 7: sem ci.redCheck o --ci pula e à mão roda como advisory', (t) => {
  const repo = makeRepo(t);
  repo.commit('feat: soma strings numéricas', {
    'src/sum.cjs': SUM_NEW,
    'test/sum.test.cjs': sumTest([IT_BASE, IT_FRACO], { marker: repo.marker }),
  });
  const ci = run(repo.dir, ['--json', '--ci']);
  assert.equal(ci.code, 0);
  assert.equal(ci.json.status, 'skipped');
  assert.ok(!fs.existsSync(repo.marker), 'teste executado no --ci com modo off');

  const manual = run(repo.dir);
  assert.equal(manual.code, 0);
  assert.equal(manual.json.status, 'warned');
  assert.equal(manual.json.mode, 'advisory');
  assert.ok(fs.existsSync(repo.marker), 'teste não executado à mão');
});

test('cenário 8: modo inválido sai com 2 e a mensagem', (t) => {
  const repo = makeRepo(t, { mode: 'talvez' });
  repo.commit('fix: soma strings numéricas', {
    'src/sum.cjs': SUM_NEW,
    'test/sum.test.cjs': sumTest([IT_BASE, IT_FORTE]),
  });
  const { code, stderr } = run(repo.dir);
  assert.equal(code, 2);
  assert.match(stderr, /redCheck/);
});

test('cenário 8: base inexistente sai com 2 e a mensagem', (t) => {
  const repo = makeRepo(t, { mode: 'block' });
  repo.commit('fix: soma strings numéricas', {
    'src/sum.cjs': SUM_NEW,
    'test/sum.test.cjs': sumTest([IT_BASE, IT_FORTE]),
  });
  const out = [];
  const err = [];
  const code = runCli(['--base', 'nao-existe', '--root', repo.dir, '--json'], {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    env: {},
  });
  assert.equal(code, 2);
  assert.match(err.join(''), /nao-existe/);
  const worktrees = git(repo.dir, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((l) => l.startsWith('worktree '));
  assert.equal(worktrees.length, 1);
  assert.equal(git(repo.dir, 'status', '--porcelain'), '');
});

test('template Node e workflow do repo rodam a prova do vermelho com --ci só em pull_request', () => {
  const generated = nodeWorkflow('.', {});
  const repo = fs.readFileSync(
    path.join(__dirname, '..', '.github', 'workflows', 'quality-gate.yml'),
    'utf8',
  );
  const command = /node scripts\/red-check\.cjs --ci --base "\$BASE_SHA"/;
  assert.match(repo, command);
  const at = generated.indexOf('- name: Prova do vermelho');
  assert.ok(at >= 0, 'passo Prova do vermelho no template');
  const next = generated.indexOf('- name:', at + 1);
  const step = generated.slice(at, next < 0 ? undefined : next);
  assert.match(step, /if: github\.event_name == 'pull_request'/);
  assert.match(step, command);
});
