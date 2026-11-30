// Frente 005: núcleo x experimental e o modo personal do init.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { analyzeQualityGate } = require('./doctor.cjs');
const init = require('./init.cjs');
const { isExperimental } = require('./lib/catalog.cjs');

const { parseArgs, runInit } = init;
const TEMPLATE_ROOT = path.resolve(__dirname, '..');

function write(root, file, content) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
}

function read(root, file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function gitProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-init5-'));
  childProcess.execFileSync('git', ['init', '-q'], { cwd: root });
  return root;
}

function nodeProject() {
  const root = gitProject();
  write(root, 'package.json', JSON.stringify({ scripts: { test: 'jest', lint: 'eslint .' } }));
  write(root, 'CHANGELOG.md', '# do projeto\n');
  return root;
}

function tracked(root, dirs) {
  const out = childProcess.execFileSync('git', ['-C', root, 'ls-files', '--', ...dirs], { encoding: 'utf8' });
  return String(out).split('\n').filter(Boolean);
}

function quiet(fn) {
  const original = console.log;
  const lines = [];
  console.log = (...args) => lines.push(args.join(' '));
  try {
    fn();
    return lines.join('\n');
  } finally {
    console.log = original;
  }
}

// Sem rede e sem o gh de verdade: nenhum token no ambiente e `gh auth token` falha.
function gitOnly(cmd, args, opts) {
  if (cmd === 'gh') throw new Error('sem gh');
  return childProcess.execFileSync(cmd, args, opts);
}
const NO_TOKEN = { env: {}, exec: gitOnly };

const base = (project, extra = {}) => ({
  project,
  templateRoot: TEMPLATE_ROOT,
  skipBaseline: true,
  ...extra,
});
const personal = (project, extra = {}) => base(project, { mode: 'personal', skipGithub: true, ...extra });
const step = (result, name) => result.steps.find((entry) => entry.step === name).detail;

test('init padrão não copia experimental; --with-experimental copia e grava na policy', () => {
  const root = nodeProject();
  runInit(base(root));
  for (const file of ['scripts/ai-evals-gate.cjs', 'scripts/lib/ast-parser.cjs', '.quality-gate/evals']) {
    assert.ok(!fs.existsSync(path.join(root, file)), `não devia instalar ${file}`);
  }
  assert.ok(fs.existsSync(path.join(root, 'scripts/hook.cjs')));
  const other = nodeProject();
  const result = runInit(base(other, { withExperimental: true }));
  assert.ok(fs.existsSync(path.join(other, 'scripts/boundary-gate.cjs')));
  assert.equal(result.install.experimental, true);
  assert.equal(JSON.parse(read(other, '.quality-gate/policy.json')).install.experimental, true);
  assert.equal(parseArgs(['--with-experimental']).withExperimental, true);
});

test('reexecução sem experimental não apaga nem atualiza o que já estava instalado, e avisa', () => {
  const root = nodeProject();
  runInit(base(root, { withExperimental: true }));
  write(root, 'scripts/eval-sample.cjs', '// mexido no projeto\n');
  const again = runInit(base(root, { withExperimental: false }));
  assert.equal(read(root, 'scripts/eval-sample.cjs'), '// mexido no projeto\n');
  assert.equal(again.install.experimental, false);
  assert.ok(again.warnings.some((w) => /experimental/.test(w) && w.includes('scripts/eval-sample.cjs')));
  const manifest = JSON.parse(read(root, '.quality-gate/manifest.json'));
  assert.ok(manifest.files.includes('scripts/eval-sample.cjs'), 'continua no manifesto');
  // Sem flag, a reexecução segue a policy (false); pedir de novo não vira conflito.
  runInit(base(root, { withExperimental: true }));
  assert.notEqual(read(root, 'scripts/eval-sample.cjs'), '// mexido no projeto\n');
  assert.equal(runInit(base(root)).install.experimental, true);
});

test('personal instala o inventário do QualityGate.ps1 -Init (menos experimental) e o doctor passa', () => {
  const root = nodeProject();
  const result = runInit(personal(root));
  assert.equal(result.install.mode, 'personal');
  // Inventário do plan.md: o que o Copy-Item do PowerShell levava, menos as divergências documentadas.
  const psExcluded = (file) =>
    file === 'scripts/QualityGate.ps1' ||
    /\.test\.(c?js|ps1)$/.test(file) ||
    /^\.quality-gate\/(policy\.json|reports\/)/.test(file) ||
    file === '.github/workflows/quality-gate.yml' ||
    file === '.github/FUNDING.yml';
  const divergence = (file) =>
    isExperimental(file) ||
    // Spec 006: o copilot-instructions vira bloco só com --agents copilot (padrão: claude,codex).
    ['scripts/build-tui.mjs', 'scripts/baseline.json', '.github/copilot-instructions.md'].includes(file) ||
    /\.example\.json$/.test(file);
  const expected = [
    ...tracked(TEMPLATE_ROOT, ['.github', 'scripts', '.quality-gate', '.codex']).filter(
      (file) => !psExcluded(file) && !divergence(file),
    ),
    'VERSION',
    'CHANGELOG.md',
    '.github/workflows/quality-gate.yml',
  ];
  assert.deepEqual(
    expected.filter((file) => !fs.existsSync(path.join(root, file))),
    [],
  );
  for (const absent of ['sonar-project.properties', 'scripts/QualityGate.ps1', 'scripts/ast-graph.cjs']) {
    assert.ok(!fs.existsSync(path.join(root, absent)), `não devia instalar ${absent}`);
  }
  assert.equal(read(root, 'CHANGELOG.md'), '# do projeto\n');
  assert.doesNotMatch(read(root, '.github/workflows/quality-gate.yml'), /SonarCloud/);
  assert.match(step(result, 'GitHub'), /--skip-github/);

  // Nenhum workflow instalado chama script que não foi copiado.
  for (const yml of fs.readdirSync(path.join(root, '.github/workflows'))) {
    const text = read(root, `.github/workflows/${yml}`);
    for (const [ref] of text.matchAll(/scripts\/[\w./-]+\.(?:c?js|mjs)/g)) {
      assert.ok(fs.existsSync(path.join(root, ref)), `${yml} chama ${ref}, que não foi instalado`);
    }
  }

  write(root, 'scripts/baseline.json', JSON.stringify({ coverage: { lines: 50 } }));
  write(root, 'sonar-project.properties', 'sonar.projectKey=x\n');
  const files = analyzeQualityGate({ root }).checks.find((check) => check.name === 'Arquivos obrigatorios');
  assert.equal(files.level, 'ok', files.detail);
});

test('reexecução sem --mode mantém o modo gravado na policy', () => {
  const root = nodeProject();
  runInit(personal(root));
  const again = personal(root);
  delete again.mode;
  assert.equal(runInit(again).install.mode, 'personal');
});

test('personal em projeto sem FUNDING não cria FUNDING nem liga o funding do bootstrap', () => {
  const root = nodeProject();
  runInit(personal(root));
  assert.ok(!fs.existsSync(path.join(root, '.github/FUNDING.yml')));
  const policy = JSON.parse(read(root, '.quality-gate/policy.json'));
  assert.equal(policy.bootstrap.funding.enabled, false);
  assert.equal(policy.bootstrap.funding.buyMeACoffee, 'disabled');
  const files = analyzeQualityGate({ root }).checks.find((check) => check.name === 'Arquivos obrigatorios');
  assert.doesNotMatch(files.detail, /FUNDING/);
});

test('personal --skip-codex em projeto python-uv', () => {
  const root = gitProject();
  write(root, 'pyproject.toml', '[project]\nname = "x"\n');
  const result = runInit(personal(root, { skipCodex: true }));
  assert.equal(result.profile, 'python-uv');
  assert.ok(!fs.existsSync(path.join(root, '.codex')));
  assert.ok(fs.existsSync(path.join(root, '.github/workflows/codeql.yml')));
  assert.ok(!fs.existsSync(path.join(root, 'package.json')));
  const policy = JSON.parse(read(root, '.quality-gate/policy.json'));
  assert.deepEqual([policy.profile, policy.install.mode], ['python-uv', 'personal']);
});

test('personal --sonar grava sonar-project.properties e o job; sem --sonar, nada de Sonar', () => {
  const root = nodeProject();
  runInit(personal(root, { sonar: true, sonarOrg: 'acme' }));
  const props = read(root, 'sonar-project.properties');
  assert.match(props, /^sonar\.organization=acme$/m);
  assert.match(props, new RegExp(`^sonar\\.projectKey=acme_${path.basename(root)}$`, 'm'));
  assert.doesNotMatch(props, /devAndreotti/);
  assert.match(read(root, '.github/workflows/quality-gate.yml'), /SonarCloud/);
  const policy = JSON.parse(read(root, '.quality-gate/policy.json'));
  assert.ok(policy.ci.requiredChecks.includes('SonarCloud'));
  assert.deepEqual([policy.install.sonar, policy.install.sonarOrg], [true, 'acme']);
  // Reexecução reaproveita o Sonar gravado na policy.
  assert.equal(runInit(personal(root)).install.sonar, true);

  const remote = nodeProject();
  childProcess.execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:dono/repo-x.git'], {
    cwd: remote,
  });
  runInit(personal(remote, { sonar: true }));
  assert.match(read(remote, 'sonar-project.properties'), /^sonar\.projectKey=dono_repo-x$/m);

  const plain = nodeProject();
  assert.throws(() => runInit(personal(plain, { sonar: true })), /--sonar-org/);
  assert.throws(() => runInit(base(plain, { sonar: true })), /personal/);
});

test('personal: sem token pula o GitHub com aviso; com token roda o setup.js do projeto', () => {
  const root = nodeProject();
  const skipped = runInit(base(root, { mode: 'personal', ...NO_TOKEN }));
  assert.match(step(skipped, 'GitHub'), /sem token/);
  assert.ok(skipped.warnings.some((w) => /GITHUB_TOKEN/.test(w)));

  const calls = [];
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts.env });
    return { status: calls.length === 1 ? 0 : 3 };
  };
  const ok = runInit(
    base(root, { mode: 'personal', repo: 'dono/repo', env: { GH_TOKEN: 'segredo' }, exec: gitOnly, spawn }),
  );
  assert.equal(calls[0].cmd, process.execPath);
  assert.equal(calls[0].args[0], path.join(root, 'scripts', 'setup.js'));
  assert.deepEqual(calls[0].args.slice(1), ['--repo=dono/repo', '--skip-sonar']);
  assert.equal(calls[0].env.GITHUB_TOKEN, 'segredo');
  assert.ok(!calls[0].args.some((arg) => arg.includes('segredo')), 'token nunca no argv');
  assert.equal(step(ok, 'GitHub'), 'configurado (setup.js)');

  const ghToken = (cmd, args, opts) =>
    cmd === 'gh' ? 'do-gh\n' : childProcess.execFileSync(cmd, args, opts);
  const failed = runInit(
    base(root, { mode: 'personal', sonar: true, sonarOrg: 'acme', env: {}, exec: ghToken, spawn }),
  );
  assert.equal(calls[1].env.GITHUB_TOKEN, 'do-gh');
  assert.deepEqual(calls[1].args.slice(1), ['--sonar-org=acme']);
  assert.match(step(failed, 'GitHub'), /saiu com 3/);
  assert.ok(failed.warnings.some((w) => /setup\.js/.test(w)));

  const dry = runInit(base(nodeProject(), { mode: 'personal', dryRun: true, ...NO_TOKEN }));
  assert.match(step(dry, 'GitHub'), /dry-run/);
});

test('personal é idempotente e não sobrescreve arquivo do projeto', () => {
  const root = nodeProject();
  write(root, '.github/dependabot.yml', '# do projeto\n');
  runInit(personal(root));
  const again = runInit(personal(root));
  assert.match(again.steps[0].detail, /^0 de /);
  assert.equal(read(root, '.github/dependabot.yml'), '# do projeto\n');
  assert.equal(read(root, '.gitignore').match(/\.quality-gate\/reports\//g).length, 1);

  const own = nodeProject();
  write(own, '.github/workflows/codeql.yml', '# do projeto\n');
  assert.throws(() => runInit(personal(own)), /codeql\.yml/);
  runInit(personal(own, { force: true }));
  assert.notEqual(read(own, '.github/workflows/codeql.yml'), '# do projeto\n');
});

test('parseArgs do modo personal e resumo impresso', () => {
  const args = parseArgs([
    '--mode',
    'personal',
    '--sonar',
    '--sonar-org',
    'acme',
    '--repo',
    'a/b',
    '--skip-github',
    '--skip-codex',
  ]);
  assert.deepEqual(
    [args.mode, args.sonar, args.sonarOrg, args.repo, args.skipGithub, args.skipCodex],
    ['personal', true, 'acme', 'a/b', true, true],
  );
  const root = nodeProject();
  const out = quiet(() =>
    init.main(['--project', root, '--mode', 'personal', '--skip-github', '--skip-baseline']),
  );
  assert.match(out, /Quality Gate init \(personal\)/);
  const warned = quiet(() =>
    init.main(['--project', root, '--mode', 'personal', '--skip-baseline'], NO_TOKEN),
  );
  assert.match(warned, /aviso: .*GITHUB_TOKEN/);
});
