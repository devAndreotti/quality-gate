const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  evaluateRules,
  formatReport,
  main,
  matches,
  parseArgs,
  readPrInfo,
  runPrRules,
  validatePrRules,
  localFallback,
} = require('./pr-rules.cjs');
const { nodeWorkflow } = require('./lib/workflow-templates.cjs');

const numstat = (rows) => rows.map(([added, deleted, file]) => `${added}\t${deleted}\t${file}\0`).join('');
const files = (...names) => names.map((file) => ({ file, added: 1, deleted: 0 }));
const rule = (extra) => ({ id: 'r1', level: 'fail', message: 'msg', ...extra });
const statusOf = (rules, changed, pr = null) => evaluateRules({ rules, files: changed, pr })[0].status;

test('glob: ** atravessa diretórios, * não, caminho inteiro a partir da raiz', () => {
  assert.equal(matches('src/a/b/c.js', ['src/**']), true);
  assert.equal(matches('src/a.test.js', ['**/*.test.*']), true);
  assert.equal(matches('a/b/x.test.ts', ['**/*.test.*']), true);
  assert.equal(matches('src/a/b.js', ['src/*.js']), false);
  assert.equal(matches('apps/x/package.json', ['package.json']), false);
  assert.equal(matches('apps/x/package.json', ['**/package.json']), true);
  assert.equal(matches('barpackage.json', ['**/package.json']), false);
  assert.equal(matches('src\\win.js', ['src/*.js']), true);
});

test('changed e notChanged', () => {
  assert.equal(statusOf([rule({ changed: ['src/**'] })], files('src/a.js')), 'violated');
  assert.equal(statusOf([rule({ changed: ['src/**'] })], files('docs/a.md')), 'passed');
  assert.equal(statusOf([rule({ notChanged: ['CHANGELOG.md'] })], files('src/a.js')), 'violated');
  assert.equal(statusOf([rule({ notChanged: ['CHANGELOG.md'] })], files('CHANGELOG.md')), 'passed');
  // E lógico: mudou src e não mudou teste.
  const both = [rule({ changed: ['src/**'], notChanged: ['**/*.test.*'] })];
  assert.equal(statusOf(both, files('src/a.js')), 'violated');
  assert.equal(statusOf(both, files('src/a.js', 'src/a.test.js')), 'passed');
});

test('whenChanged + requireChanged', () => {
  const rules = [rule({ whenChanged: ['package.json'], requireChanged: ['package-lock.json'] })];
  const [hit] = evaluateRules({ rules, files: files('package.json'), pr: null });
  assert.equal(hit.status, 'violated');
  assert.match(hit.detail, /package\.json/);
  assert.equal(statusOf(rules, files('package.json', 'package-lock.json')), 'passed');
  assert.equal(statusOf(rules, files('README.md')), 'passed');
});

test('forbidChanged lista os arquivos proibidos', () => {
  const [hit] = evaluateRules({
    rules: [rule({ forbidChanged: ['dist/**'] })],
    files: files('dist/x.js', 'src/a.js'),
    pr: null,
  });
  assert.equal(hit.status, 'violated');
  assert.match(hit.detail, /dist\/x\.js/);
  assert.doesNotMatch(hit.detail, /src\/a\.js/);
});

test('maxFiles e maxLines (lockfile não conta)', () => {
  assert.equal(statusOf([rule({ maxFiles: 2 })], files('a', 'b', 'c')), 'violated');
  assert.equal(statusOf([rule({ maxFiles: 3 })], files('a', 'b', 'c')), 'passed');
  const changed = [
    { file: 'src/a.js', added: 8, deleted: 3 },
    { file: 'package-lock.json', added: 500, deleted: 0 },
  ];
  assert.equal(statusOf([rule({ maxLines: 10 })], changed), 'violated');
  assert.equal(statusOf([rule({ maxLines: 11 })], changed), 'passed');
});

test('titlePattern, bodyRequired e labelsRequired', () => {
  const pr = { title: 'docs: x', body: '  \n', labels: ['bug'] };
  assert.equal(statusOf([rule({ titlePattern: '^(feat|fix)' })], [], pr), 'violated');
  assert.equal(statusOf([rule({ titlePattern: '^docs' })], [], pr), 'passed');
  assert.equal(statusOf([rule({ bodyRequired: true })], [], pr), 'violated');
  assert.equal(statusOf([rule({ bodyRequired: true })], [], { ...pr, body: 'ok' }), 'passed');
  const [labels] = evaluateRules({ rules: [rule({ labelsRequired: ['bug', 'area'] })], files: [], pr });
  assert.equal(labels.status, 'violated');
  assert.match(labels.detail, /area/);
  assert.equal(statusOf([rule({ labelsRequired: ['bug'] })], [], pr), 'passed');
});

test('sem dados do PR, regra de PR vira skipped; as outras rodam', () => {
  const rules = [rule({ labelsRequired: ['x'] }), rule({ id: 'r2', forbidChanged: ['dist/**'] })];
  const [a, b] = evaluateRules({ rules, files: files('dist/a.js'), pr: null });
  assert.equal(a.status, 'skipped');
  assert.equal(b.status, 'violated');
});

test('validatePrRules aponta cada erro', () => {
  assert.deepEqual(validatePrRules(undefined), []);
  assert.deepEqual(validatePrRules([rule({ changed: ['a'] })]), []);
  assert.match(validatePrRules('x').join(), /precisa ser array/);
  assert.match(validatePrRules([null]).join(), /precisa ser objeto/);
  const errors = validatePrRules([
    { id: '', level: 'block', message: '', changed: [] },
    rule({ titlePattern: '(' }),
    rule({ whenChanged: ['a'] }),
    rule({ id: 'r3', foo: 1, maxFiles: 0, bodyRequired: 'sim', labelsRequired: [1] }),
    rule({ id: 'r4' }),
  ]).join('\n');
  assert.match(errors, /\[0\]\.id precisa ser string nao vazia/);
  assert.match(errors, /\[0\]\.level precisa ser warn ou fail/);
  assert.match(errors, /\[0\]\.message precisa ser string nao vazia/);
  assert.match(errors, /\[0\]\.changed aceita apenas strings nao vazias/);
  assert.match(errors, /\[1\]\.titlePattern regex invalida/);
  assert.match(errors, /\[2\]\.id repetido/);
  assert.match(errors, /\[2\] whenChanged e requireChanged precisam vir juntos/);
  assert.match(errors, /\[3\]\.foo chave desconhecida/);
  assert.match(errors, /\[3\]\.maxFiles precisa ser inteiro positivo/);
  assert.match(errors, /\[3\]\.bodyRequired precisa ser true/);
  assert.match(errors, /\[3\]\.labelsRequired aceita apenas strings nao vazias/);
  assert.match(errors, /\[4\] precisa de pelo menos uma condicao/);
});

test('runPrRules: sem prRules = SKIPPED sem chamar o git', () => {
  let called = false;
  const exec = () => {
    called = true;
    return '';
  };
  for (const policy of [{}, { ci: { prRules: [] } }]) {
    const result = runPrRules({ policy, base: 'abc', exec, env: {} });
    assert.equal(result.status, 'skipped');
    assert.equal(result.exitCode, 0);
  }
  assert.equal(called, false);
  assert.match(formatReport(runPrRules({ policy: {}, env: {} })), /SKIPPED/);
});

test('runPrRules: fail = exit 1, só warn = exit 0, regex inválida = exit 2', () => {
  const env = { PR_TITLE: 'chore: x', PR_BODY: '', PR_LABELS: '["a"]' };
  const text = numstat([[1, 0, 'src/a.js']]);
  const policy = (rules) => ({ ci: { prRules: rules } });
  const warn = runPrRules({
    policy: policy([rule({ level: 'warn', changed: ['src/**'] })]),
    base: 'abc',
    numstatText: text,
    env,
  });
  assert.equal(warn.status, 'warned');
  assert.equal(warn.exitCode, 0);
  assert.match(formatReport(warn), /WARN r1: msg/);

  const fail = runPrRules({
    policy: policy([rule({ bodyRequired: true })]),
    base: 'abc',
    numstatText: text,
    env,
  });
  assert.equal(fail.status, 'failed');
  assert.equal(fail.exitCode, 1);
  assert.match(formatReport(fail), /FAIL r1: msg/);

  const ok = runPrRules({ policy: policy([rule({ maxFiles: 5 })]), base: 'abc', numstatText: text, env });
  assert.equal(ok.status, 'passed');
  assert.match(formatReport(ok), /PASSED/);

  const bad = runPrRules({ policy: policy([rule({ titlePattern: '[' })]), base: 'abc', env });
  assert.equal(bad.exitCode, 2);
  assert.match(formatReport(bad), /ERROR.*titlePattern regex invalida/);
});

test('runPrRules: base padrão vem da policy; git falhou = exit 2', () => {
  const calls = [];
  const exec = (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    if (cmd === 'gh') throw new Error('gh: command not found');
    return numstat([[1, 0, 'dist/a.js']]);
  };
  const policy = {
    install: { branches: ['dev'] },
    ci: { prRules: [rule({ forbidChanged: ['dist/**'] }), rule({ id: 'r2', labelsRequired: ['x'] })] },
  };
  const result = runPrRules({ policy, exec, env: {}, root: '.' });
  assert.ok(calls.some((call) => call.includes('origin/dev...HEAD')));
  assert.equal(result.exitCode, 1);
  assert.equal(result.results[1].status, 'skipped');
  assert.match(result.warnings.join(), /gh/);
  assert.match(formatReport(result), /SKIP r2/);

  const broken = runPrRules({
    policy,
    base: 'x',
    exec: () => {
      throw new Error('bad revision');
    },
    env: {},
  });
  assert.equal(broken.exitCode, 2);
  assert.match(broken.reason, /git diff falhou/);
});

test('runPrRules: policy lida do disco; JSON quebrado = exit 2', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-pr-rules-'));
  fs.mkdirSync(path.join(root, '.quality-gate'));
  const file = path.join(root, '.quality-gate', 'policy.json');
  fs.writeFileSync(file, JSON.stringify({ ci: { prRules: [rule({ maxFiles: 1 })] } }));
  const result = runPrRules({ root, base: 'abc', numstatText: numstat([[1, 0, 'a']]), env: {} });
  assert.equal(result.status, 'passed');
  fs.writeFileSync(file, '{');
  assert.equal(runPrRules({ root, env: {} }).exitCode, 2);
  fs.rmSync(root, { recursive: true, force: true });
});

test('readPrInfo: env (JSON ou vírgula) ganha do gh; gh pr view como fallback', () => {
  assert.deepEqual(readPrInfo({ env: { PR_TITLE: 't', PR_LABELS: 'a, b' } }), {
    title: 't',
    body: '',
    labels: ['a', 'b'],
  });
  assert.deepEqual(readPrInfo({ env: { PR_TITLE: 't', PR_BODY: 'b', PR_LABELS: '["x"]' } }).labels, ['x']);
  const exec = () => JSON.stringify({ title: 'T', body: null, labels: [{ name: 'bug' }] });
  assert.deepEqual(readPrInfo({ env: {}, exec, root: '.' }), { title: 'T', body: '', labels: ['bug'] });
});

test('--json e --sarif', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-pr-rules-sarif-'));
  const sarif = path.join(dir, 'rules.sarif');
  const result = runPrRules({
    policy: {
      ci: {
        prRules: [rule({ forbidChanged: ['dist/**'] }), rule({ id: 'w', level: 'warn', maxFiles: 1 })],
      },
    },
    base: 'abc',
    numstatText: numstat([
      [1, 0, 'dist/a.js'],
      [1, 0, 'b'],
    ]),
    env: { PR_TITLE: 't' },
    sarif,
  });
  const log = JSON.parse(fs.readFileSync(sarif, 'utf8'));
  const run = log.runs[0];
  assert.equal(run.tool.driver.name, 'qg-pr-rules');
  assert.deepEqual(
    run.results.map((r) => [r.ruleId, r.level]),
    [
      ['r1', 'error'],
      ['w', 'warning'],
    ],
  );
  assert.equal(
    run.results[0].locations[0].physicalLocation.artifactLocation.uri,
    '.quality-gate/policy.json',
  );
  assert.equal(JSON.parse(JSON.stringify(result)).status, 'failed');
  fs.rmSync(dir, { recursive: true, force: true });

  assert.deepEqual(parseArgs(['--base', 'x', '--json', '--sarif', 'o.sarif', '--root', 'r']), {
    root: 'r',
    base: 'x',
    json: true,
    sarif: 'o.sarif',
  });
  assert.equal(parseArgs(['--base=y']).base, 'y');
});

test('template e workflow do repo têm o passo de regras de PR só em pull_request', () => {
  const generated = nodeWorkflow('.', {});
  const repo = fs.readFileSync(
    path.join(__dirname, '..', '.github', 'workflows', 'quality-gate.yml'),
    'utf8',
  );
  for (const yaml of [generated, repo]) {
    const step = yaml.slice(yaml.indexOf('- name: Regras de PR'));
    assert.match(step, /if: github\.event_name == 'pull_request'/);
    assert.match(step, /node scripts\/pr-rules\.cjs --base "\$BASE_SHA"/);
    assert.match(step, /PR_TITLE: \$\{\{ github\.event\.pull_request\.title \}\}/);
    assert.match(step, /PR_LABELS: \$\{\{ toJSON\(github\.event\.pull_request\.labels\.\*\.name\) \}\}/);
  }
});

test('main --report grava o JSON para o painel; sem regras fica SKIPPED e sai 0', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-pr-rules-report-'));
  const out = path.join(dir, '.quality-gate', 'reports', 'pr-rules.json');
  const logs = [];
  t.mock.method(console, 'log', (line) => logs.push(line));
  main(['--root', dir, '--report', out]);
  assert.equal(process.exitCode, 0);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).status, 'skipped');
  assert.match(logs.join('\n'), /Regras de PR: SKIPPED/);
  assert.equal(parseArgs(['--report', 'x.json']).report, 'x.json');
});

test('sem origin/<base> (repo sem remoto), usa a branch local de mesmo nome', () => {
  const refs = new Set(['main^{commit}']);
  const exec = (cmd, args) => {
    if (!refs.has(args.at(-1))) throw new Error('ref ausente');
    return '';
  };
  assert.equal(localFallback(exec, '.', 'origin/main'), 'main');
  refs.add('origin/main^{commit}');
  assert.equal(localFallback(exec, '.', 'origin/main'), 'origin/main');
  assert.equal(
    localFallback(
      () => {
        throw new Error('x');
      },
      '.',
      'origin/dev',
    ),
    'origin/dev',
  );
});
