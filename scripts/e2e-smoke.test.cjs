const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { runBootstrap } = require('./bootstrap-repo.cjs');
const { analyzeQualityGate } = require('./doctor.cjs');
const { runDockerGate } = require('./docker-gate.cjs');
const { runQualityGate } = require('./quality-gate.js');

const packageRoot = path.resolve(__dirname, '..');

function tempProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qg-e2e-'));
}

function copyFile(relativePath, project) {
  const target = path.join(project, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(packageRoot, relativePath), target);
}

test('v1 package installs into a fresh repo and passes local smoke gates', () => {
  const project = tempProject();
  for (const file of [
    'VERSION',
    'CHANGELOG.md',
    '.quality-gate/policy.json',
    '.quality-gate/policy.schema.json',
    '.github/copilot-instructions.md',
    '.github/workflows/quality-gate.yml',
    'scripts/baseline.json',
    'scripts/babysit-loop.cjs',
    'scripts/babysit-loop.test.cjs',
    'scripts/bootstrap-repo.cjs',
    'scripts/bootstrap-repo.test.cjs',
    'scripts/check-syntax.cjs',
    'scripts/check-syntax.test.cjs',
    'scripts/ci-diagnose.cjs',
    'scripts/ci-diagnose.test.cjs',
    'scripts/configure-project.cjs',
    'scripts/configure-project.test.cjs',
    'scripts/dependabot-consolidate.cjs',
    'scripts/dependabot-consolidate.test.cjs',
    'scripts/docker-gate.cjs',
    'scripts/docker-gate.test.cjs',
    'scripts/doctor.cjs',
    'scripts/doctor.test.cjs',
    'scripts/e2e-smoke.test.cjs',
    'scripts/local-validate.cjs',
    'scripts/local-validate.test.cjs',
    'scripts/pr-comment.js',
    'scripts/pr-comment.test.cjs',
    'scripts/pr-snapshot.cjs',
    'scripts/pr-snapshot.test.cjs',
    'scripts/quality-gate.js',
    'scripts/quality-gate.test.cjs',
    'scripts/setup.js',
    'scripts/setup.test.cjs',
    'scripts/test-coverage-ci.cjs',
    'scripts/test-coverage-ci.test.cjs',
    'scripts/lib/docker-detect.cjs',
    'scripts/lib/policy.cjs',
    'scripts/lib/workflow.cjs',
    'sonar-project.properties',
    '.codex/skills/babysit-pr/SKILL.md',
    '.codex/skills/babysit-pr/references/pr-watcher.md',
    '.codex/skills/babysit-pr/references/fix-playbook.md',
  ])
    copyFile(file, project);

  fs.mkdirSync(path.join(project, 'coverage'), { recursive: true });
  fs.writeFileSync(
    path.join(project, 'coverage/coverage-summary.json'),
    JSON.stringify(
      {
        total: {
          lines: { pct: 81 },
          statements: { pct: 82 },
          functions: { pct: 83 },
          branches: { pct: 84 },
        },
      },
      null,
      2,
    ),
  );

  runBootstrap({ projectRoot: project });
  runQualityGate({ root: project, command: 'init', now: '2026-05-24T00:00:00.000Z' });

  const doctor = analyzeQualityGate({ root: project });
  const docker = runDockerGate({ root: project, projectRoot: project });

  assert.equal(doctor.summary.fail, 0);
  assert.equal(docker.status, 'skipped');
  assert.equal(fs.existsSync(path.join(project, 'LICENSE')), true);
  assert.equal(fs.existsSync(path.join(project, '.github/dependabot.yml')), true);
});

// ── scripts/e2e-smoke.cjs (spec 012): só as funções puras; o e2e de verdade roda no e2e.yml ──

const smoke = require('./e2e-smoke.cjs');

test('e2e-smoke: ambiente sem GIT_*, sem QG_USE_CHECKOUT e sem cor', () => {
  const env = smoke.cleanEnv({
    PATH: '/bin',
    GIT_DIR: '/x',
    GIT_INDEX_FILE: 'i',
    QG_USE_CHECKOUT: '1',
    FORCE_COLOR: '1',
  });
  assert.deepEqual(env, { PATH: '/bin', NO_COLOR: '1' });
});

test('e2e-smoke: token falso gerado na hora casa com a regra do GitHub do scanner', () => {
  const { SECRET_PATTERNS } = require('./lib/secret-rules.cjs');
  const github = SECRET_PATTERNS.find((p) => p.id === 'github_pat');
  const token = smoke.fakeGithubToken();
  assert.equal(token.length, 40);
  assert.match(token, new RegExp(github.regex.source));
  assert.notEqual(token, smoke.fakeGithubToken(), 'aleatório a cada rodada');
  assert.equal(smoke.fakeGithubToken(() => Buffer.alloc(36)).slice(4), 'A'.repeat(36));
});

test('e2e-smoke: projeto base e mudanças do PR têm o que os passos conferem', () => {
  const base = smoke.baseFiles();
  const pkg = JSON.parse(base['package.json']);
  assert.match(
    pkg.scripts.test,
    /--test-reporter=lcov --test-reporter-destination=coverage\/lcov\.info "src\/\*\*\/\*\.test\.js"$/,
  );
  assert.ok(base['src/sum.test.js'].includes("require('./sum.js')"));
  assert.ok(base['calc.py']);
  const branch = smoke.branchFiles('TOKEN');
  assert.deepEqual(Object.keys(branch), ['src/novo.js', 'src/tipos.ts', 'src/config.js']);
  assert.match(branch['src/config.js'], /'TOKEN'/);
  const policy = JSON.parse(smoke.withPrRules('{"ci":{"requiredChecks":["x"]}}'));
  assert.deepEqual(policy.ci.requiredChecks, ['x']);
  assert.equal(policy.ci.prRules[0].id, 'ts-sem-teste');
});

test('e2e-smoke: passos na ordem, comandos reais e os de preparo marcados como setup', () => {
  const ctx = { dir: path.join(os.tmpdir(), 'qg-e2e-x'), token: 'T' };
  const steps = smoke.buildSteps(ctx);
  const titles = steps.map((s) => s.title);
  for (const expected of [
    'qg init --yes (checkout do gate)',
    'qg coverage update lê o LCOV',
    'qg doctor',
    'qg diff --base main',
    'qg newcode --base main (sem eslint: pula e sai 0)',
    'qg secrets acha o token, com caminho relativo',
    'qg rules sem --base acha main',
    'qg testfirst --base main',
    'dashboard-publish gera o HTML com Ferramentas',
    'QG_TUI_ONCE=1 qg dashboard',
  ]) {
    assert.ok(titles.includes(expected), expected);
  }
  assert.ok(titles.indexOf('qg init --yes (checkout do gate)') < titles.indexOf('qg doctor'));
  assert.ok(steps.filter((s) => s.setup).every((s) => ['git', process.execPath].includes(s.cmd)));
  const secrets = steps.find((s) => s.title.startsWith('qg secrets'));
  assert.deepEqual(secrets.expect.lacks, ['T', ctx.dir, ctx.dir.replace(/\\/g, '/')]);
  assert.equal(steps.find((s) => s.title.includes('qg dashboard')).env.QG_TUI_ONCE, '1');
});

test('e2e-smoke: os preparos gravam o projeto e a policy com prRules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-e2e-prep-'));
  const steps = smoke.buildSteps({ dir, token: 'T' });
  assert.deepEqual(steps.find((s) => s.title === 'commit da base').before(), ['add', '-A']);
  assert.ok(fs.existsSync(path.join(dir, 'src', 'sum.test.js')));
  fs.mkdirSync(path.join(dir, '.quality-gate'));
  fs.writeFileSync(path.join(dir, '.quality-gate', 'policy.json'), '{"ci":{}}');
  steps.find((s) => s.title.startsWith('commit das mudanças')).before();
  const policy = JSON.parse(fs.readFileSync(path.join(dir, '.quality-gate', 'policy.json'), 'utf8'));
  assert.equal(policy.ci.prRules.length, 1);
  steps.find((s) => s.title.startsWith('testes com cobertura')).before();
  assert.ok(fs.existsSync(path.join(dir, 'coverage')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('e2e-smoke: evaluateStep confere exit code, trechos, textos proibidos e arquivo gravado', () => {
  const step = {
    expect: { code: 1, has: [/FAILED/], lacks: ['segredo'], file: { path: 'a.html', has: [/Ferramentas/] } },
  };
  const read = (text) => () => text;
  const ok = { status: 1, stdout: 'Diff: FAILED', stderr: '' };
  assert.deepEqual(smoke.evaluateStep(step, ok, read('<h2>Ferramentas</h2>')), { ok: true });
  assert.match(smoke.evaluateStep(step, { ...ok, status: 0 }).reason, /saiu com 0, esperado 1: Diff: FAILED/);
  assert.match(smoke.evaluateStep(step, { ...ok, stdout: 'PASSED' }).reason, /saída sem \/FAILED\//);
  assert.match(smoke.evaluateStep(step, { ...ok, stderr: 'o segredo' }).reason, /texto proibido/);
  assert.match(smoke.evaluateStep(step, ok, read(null)).reason, /a\.html não foi gravado/);
  assert.match(smoke.evaluateStep(step, ok, read('<h2>x</h2>')).reason, /a\.html sem/);
  assert.equal(smoke.evaluateStep({}, { status: null, error: new Error('ENOENT') }).reason, 'ENOENT');
  assert.deepEqual(smoke.evaluateStep({}, { status: 0, stdout: '' }), { ok: true });
});

test('e2e-smoke: checklist OK/FAIL com motivo e placar; argumento desconhecido sai 2', () => {
  const text = smoke.formatChecklist([
    { title: 'a', ok: true, ms: 1200 },
    { title: 'b', ok: false, reason: 'saiu com 2', ms: 50 },
  ]);
  assert.equal(text, '  OK   a (1.2 s)\n  FAIL b (0.1 s)\n       saiu com 2\n\n1/2 passos OK');
  assert.deepEqual(smoke.parseArgs(['--keep']), { keep: true });
  const lines = [];
  assert.equal(
    smoke.main(['--nope'], (t) => lines.push(t)),
    2,
  );
  assert.match(lines[0], /argumento desconhecido: --nope/);
});

test('e2e-smoke: main roda passos reais, para no setup que falha, apaga a pasta ou mantém com --keep', () => {
  const node = process.execPath;
  let seen = null;
  const steps = (ctx) => {
    seen = ctx.dir;
    return [
      { title: 'eco', cmd: node, args: ['-e', 'console.log("oi")'], expect: { code: 0, has: [/oi/] } },
      {
        title: 'preparo quebra',
        cmd: node,
        args: [],
        setup: true,
        before: () => {
          throw new Error('sem disco');
        },
      },
      { title: 'nunca roda', cmd: node, args: ['-e', ''] },
    ];
  };
  const lines = [];
  assert.equal(
    smoke.main([], (t) => lines.push(t), steps),
    1,
  );
  assert.match(lines[1], /OK {3}eco/);
  assert.match(lines[1], /FAIL preparo quebra[\s\S]*sem disco/);
  assert.doesNotMatch(lines[1], /nunca roda/);
  assert.equal(fs.existsSync(seen), false, 'pasta apagada');

  const kept = [];
  const gitAdd = () => [
    { title: 'git init', cmd: 'git', args: ['init', '-q'] },
    {
      title: 'add com before',
      cmd: 'git',
      args: ['status', '--short'],
      before: () => ['add', '-A'],
      expect: { code: 0, file: { path: 'nada.txt' } },
    },
  ];
  assert.equal(
    smoke.main(['--keep'], (t) => kept.push(t), gitAdd),
    1,
  );
  assert.match(kept[1], /nada\.txt não foi gravado/);
  assert.match(kept.at(-1), /^pasta mantida: /);
  const dir = kept.at(-1).slice('pasta mantida: '.length);
  assert.ok(fs.existsSync(path.join(dir, '.git')));
  fs.rmSync(dir, { recursive: true, force: true });
});
