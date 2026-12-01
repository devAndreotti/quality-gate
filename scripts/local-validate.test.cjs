const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  buildSpawnInvocation,
  buildFixPlan,
  defaultExecutor,
  buildValidationPlan,
  parseArgs,
  runAutoFix,
  runLocalValidation,
} = require('./local-validate.cjs');
const { stepEnv } = require('./local-validate.cjs');

function tempProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qg-local-'));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
}

test('parseArgs supports project, profile, dry-run, and json', () => {
  const args = parseArgs(['--project', 'D:\\repo', '--profile', 'pr', '--dry-run', '--json']);

  assert.equal(args.project, 'D:\\repo');
  assert.equal(args.profile, 'pr');
  assert.equal(args.dryRun, true);
  assert.equal(args.json, true);
});

test('buildValidationPlan detects python uv and node UI surfaces', () => {
  const project = tempProject();
  fs.mkdirSync(path.join(project, 'pipeline'), { recursive: true });
  fs.writeFileSync(path.join(project, 'pipeline', 'pyproject.toml'), '[project]\nname="sample"\n');
  writeJson(path.join(project, 'UI', 'package.json'), {
    scripts: { test: 'vitest', lint: 'eslint .', build: 'vite build' },
  });

  const plan = buildValidationPlan({
    projectRoot: project,
    profile: 'pr',
    now: '2026-05-26T00:00:00.000Z',
    pid: 123,
  });

  assert.ok(plan.commands.some((command) => command.name === 'ruff'));
  assert.ok(plan.commands.some((command) => command.name === 'pytest'));
  assert.ok(
    plan.commands.some((command) => command.name === 'node:test' && command.cwd.endsWith(`${path.sep}UI`)),
  );
  assert.ok(plan.commands.some((command) => command.name === 'node:build'));
  assert.ok(
    plan.commands.some(
      (command) =>
        command.name === 'quality-gate-check' && command.commandLine === 'node scripts/quality-gate.js check',
    ),
  );
  assert.ok(
    plan.commands.some(
      (command) =>
        command.name === 'quality-gate-doctor' &&
        command.commandLine === 'node scripts/doctor.cjs --dry-run --root .',
    ),
  );
  assert.equal(
    plan.commands.some((command) => command.commandLine === 'qg-chk' || command.commandLine === 'qg-doc'),
    false,
  );
  assert.equal(
    path.basename(plan.commands.find((command) => command.name === 'quality-gate-check').file),
    path.basename(process.execPath),
  );
});

test('buildSpawnInvocation routes Windows command shims through cmd.exe', () => {
  const invocation = buildSpawnInvocation({ file: 'npm', args: ['run', 'test', '--if-present'] }, 'win32', {
    ComSpec: 'C:\\Windows\\System32\\cmd.exe',
  });

  assert.equal(invocation.file, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(invocation.args, ['/d', '/s', '/c', 'npm.cmd', 'run', 'test', '--if-present']);
});

test('buildSpawnInvocation keeps non-Windows commands direct', () => {
  const invocation = buildSpawnInvocation({ file: 'npm', args: ['ci'] }, 'linux', {});

  assert.equal(invocation.file, 'npm');
  assert.deepEqual(invocation.args, ['ci']);
});

test('buildValidationPlan uses the package manager of the lockfile', () => {
  const project = tempProject();
  writeJson(path.join(project, 'package.json'), { scripts: { test: 'jest', build: 'nest build' } });
  fs.writeFileSync(path.join(project, 'yarn.lock'), '');
  fs.writeFileSync(path.join(project, '.yarnrc.yml'), 'nodeLinker: node-modules\n');
  writeJson(path.join(project, 'web', 'package.json'), { scripts: { build: 'vite build' } });
  fs.writeFileSync(path.join(project, 'web', 'pnpm-lock.yaml'), '');
  writeJson(path.join(project, 'legacy', 'package.json'), { scripts: { lint: 'eslint .' } });
  fs.writeFileSync(path.join(project, 'legacy', 'yarn.lock'), '');

  const plan = buildValidationPlan({ projectRoot: project, now: '2026-05-26T00:00:00.000Z', pid: 123 });
  const lines = (cwd) =>
    plan.commands.filter((command) => command.cwd === cwd).map((command) => command.commandLine);

  assert.deepEqual(lines(project).slice(0, 4), [
    'yarn install --immutable',
    'yarn run test',
    'yarn run build',
    'yarn npm audit --all --recursive --severity moderate',
  ]);
  assert.deepEqual(lines(path.join(project, 'web')), [
    'pnpm install --frozen-lockfile',
    'pnpm run --if-present test',
    'pnpm run --if-present lint',
    'pnpm run --if-present build',
    'pnpm audit --audit-level moderate',
  ]);
  assert.deepEqual(lines(path.join(project, 'legacy')), [
    'yarn install --frozen-lockfile',
    'yarn run lint',
    'yarn audit --level moderate',
  ]);
  assert.equal(
    plan.commands.some((command) => command.file === 'npm'),
    false,
  );
});

test('buildSpawnInvocation routes npx, yarn and pnpm shims through cmd.exe on Windows', () => {
  for (const file of ['npx', 'yarn', 'pnpm']) {
    const invocation = buildSpawnInvocation({ file, args: ['--version'] }, 'win32', { ComSpec: 'cmd.exe' });

    assert.deepEqual(invocation.args, ['/d', '/s', '/c', `${file}.cmd`, '--version']);
  }
});

test('dry-run returns command plan without executing commands', () => {
  const project = tempProject();
  fs.mkdirSync(path.join(project, 'pipeline'), { recursive: true });
  fs.writeFileSync(path.join(project, 'pipeline', 'pyproject.toml'), '[project]\nname="sample"\n');
  let executed = 0;

  const result = runLocalValidation({
    projectRoot: project,
    profile: 'pr',
    dryRun: true,
    now: '2026-05-26T00:00:00.000Z',
    executor: () => {
      executed += 1;
      return { exitCode: 0, stdout: '', stderr: '' };
    },
  });

  assert.equal(executed, 0);
  assert.equal(result.status, 'planned');
  assert.ok(result.commands.length > 0);
});

test('--scripts-root resolves quality-gate.js/doctor.cjs from an external scripts folder', () => {
  const project = tempProject();
  const scriptsRoot = tempProject();

  const plan = buildValidationPlan({
    projectRoot: project,
    scriptsRoot,
    now: '2026-05-26T00:00:00.000Z',
    pid: 123,
  });

  const check = plan.commands.find((command) => command.name === 'quality-gate-check');
  const doctor = plan.commands.find((command) => command.name === 'quality-gate-doctor');
  assert.equal(check.requiresFile, path.join(scriptsRoot, 'quality-gate.js'));
  assert.equal(doctor.requiresFile, path.join(scriptsRoot, 'doctor.cjs'));
  assert.deepEqual(doctor.args, [path.join(scriptsRoot, 'doctor.cjs'), '--dry-run', '--root', project]);
});

test('company profile adds an optional jscpd duplication step, pr profile does not', () => {
  const project = tempProject();

  const companyPlan = buildValidationPlan({
    projectRoot: project,
    profile: 'company',
    now: '2026-05-26T00:00:00.000Z',
    pid: 123,
  });
  const jscpd = companyPlan.commands.find((command) => command.name === 'jscpd');
  assert.ok(jscpd);
  assert.equal(jscpd.required, false);
  assert.equal(jscpd.file, 'npx');

  const prPlan = buildValidationPlan({
    projectRoot: project,
    profile: 'pr',
    now: '2026-05-26T00:00:00.000Z',
    pid: 123,
  });
  assert.equal(
    prPlan.commands.some((command) => command.name === 'jscpd'),
    false,
  );

  // Repo de empresa não tem baseline nem os arquivos do qg-init.
  for (const name of ['quality-gate-check', 'quality-gate-doctor']) {
    assert.equal(companyPlan.commands.find((command) => command.name === name).required, false);
    assert.equal(prPlan.commands.find((command) => command.name === name).required, true);
  }
});

test('missing packaged scripts produce installation error', () => {
  const project = tempProject();

  const result = runLocalValidation({
    projectRoot: project,
    profile: 'pr',
    now: '2026-05-26T00:00:00.000Z',
  });
  const qualityGate = result.commands.find((command) => command.name === 'quality-gate-check');
  const log = fs.readFileSync(qualityGate.artifact, 'utf8');

  assert.equal(result.status, 'failure');
  assert.equal(qualityGate.exitCode, 1);
  assert.match(log, /installation incomplete/i);
  assert.match(log, /scripts[\\/]quality-gate\.js/);
});

test('pytest failure skips quality-gate-check and reports failure', () => {
  const project = tempProject();
  fs.mkdirSync(path.join(project, 'pipeline'), { recursive: true });
  fs.writeFileSync(path.join(project, 'pipeline', 'pyproject.toml'), '[project]\nname="sample"\n');
  const executed = [];

  const result = runLocalValidation({
    projectRoot: project,
    profile: 'pr',
    now: '2026-05-26T00:00:00.000Z',
    pid: 123,
    executor: (command) => {
      if (command.name === 'ruff') {
        assert.equal(fs.existsSync(path.join(project, 'coverage')), true);
      }
      executed.push(command.name);
      return { exitCode: command.name === 'pytest' ? 1 : 0, stdout: '', stderr: '' };
    },
  });

  assert.equal(result.status, 'failure');
  assert.ok(executed.includes('pytest'));
  assert.equal(executed.includes('quality-gate-check'), false);
  assert.ok(result.commands.find((command) => command.name === 'quality-gate-check').skipped);
});

test('pytest basetemp is unique per execution context', () => {
  const project = tempProject();
  fs.mkdirSync(path.join(project, 'pipeline'), { recursive: true });
  fs.writeFileSync(path.join(project, 'pipeline', 'pyproject.toml'), '[project]\nname="sample"\n');

  const first = buildValidationPlan({
    projectRoot: project,
    profile: 'pr',
    now: '2026-05-26T00:00:00.000Z',
    pid: 111,
  });
  const second = buildValidationPlan({
    projectRoot: project,
    profile: 'pr',
    now: '2026-05-26T00:00:01.000Z',
    pid: 222,
  });
  const firstPytest = first.commands.find((command) => command.name === 'pytest').commandLine;
  const secondPytest = second.commands.find((command) => command.name === 'pytest').commandLine;

  assert.notEqual(firstPytest, secondPytest);
  assert.match(firstPytest, /\.pytest-tmp-qg-20260526000000000-111/);
});

test('stale coverage after pytest success fails before qg-chk', () => {
  const project = tempProject();
  fs.mkdirSync(path.join(project, 'pipeline'), { recursive: true });
  fs.writeFileSync(path.join(project, 'pipeline', 'pyproject.toml'), '[project]\nname="sample"\n');
  fs.mkdirSync(path.join(project, 'coverage'), { recursive: true });
  const coveragePath = path.join(project, 'coverage', 'coverage.json');
  fs.writeFileSync(coveragePath, '{}');
  const old = new Date('2026-05-25T00:00:00.000Z');
  fs.utimesSync(coveragePath, old, old);

  const result = runLocalValidation({
    projectRoot: project,
    profile: 'pr',
    now: '2026-05-26T00:00:00.000Z',
    pid: 123,
    executor: () => ({ exitCode: 0, stdout: '', stderr: '' }),
  });

  assert.equal(result.status, 'failure');
  assert.match(result.error, /coverage.*stale/i);
  assert.ok(result.commands.find((command) => command.name === 'quality-gate-check').skipped);
});

test('buildFixPlan detects fixers for python and node surfaces', () => {
  const root = tempProject();
  fs.mkdirSync(path.join(root, 'pipeline'), { recursive: true });
  fs.writeFileSync(path.join(root, 'pipeline/pyproject.toml'), '[project]\nname = "app"');
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      scripts: { lint: 'eslint .', format: 'prettier --write .' },
    }),
  );

  const plan = buildFixPlan({ projectRoot: root });
  assert.equal(plan.commands.length, 4);
  assert.deepEqual(
    plan.commands.map((c) => c.name),
    ['ruff-fix', 'ruff-format', 'node:lint-fix', 'node:format'],
  );
});

test('runAutoFix executes fix commands or plans dry-run', () => {
  const root = tempProject();
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      scripts: { lint: 'eslint .' },
    }),
  );

  const dryRun = runAutoFix({ projectRoot: root, dryRun: true });
  assert.equal(dryRun.actions[0].status, 'planned');

  const mockExecutor = () => ({ exitCode: 0, stdout: 'fixed', stderr: '' });
  const executed = runAutoFix({ projectRoot: root, dryRun: false, executor: mockExecutor });
  assert.equal(executed.actions[0].status, 'fixed');
});

test('defaultExecutor reports a child killed by a signal as failure', () => {
  const result = defaultExecutor({
    name: 'killed-child',
    file: process.execPath,
    args: ['-e', 'process.kill(process.pid, "SIGKILL")'],
    cwd: tempProject(),
  });

  assert.equal(result.exitCode, 1);
});

test('buildValidationPlan passa ao secret-scan as exclusoes gravadas pelo qg init', () => {
  const project = tempProject();
  fs.mkdirSync(path.join(project, '.quality-gate'), { recursive: true });
  fs.writeFileSync(
    path.join(project, '.quality-gate/policy.json'),
    JSON.stringify({ install: { mode: 'company', secretScanIgnore: ['.agents/'] } }),
  );
  const plan = buildValidationPlan({ projectRoot: project, now: '2026-11-28T00:00:00.000Z', pid: 1 });
  const scan = plan.commands.find((command) => command.name === 'secret-scan');
  const report = '.quality-gate/reports/secrets.json';
  assert.deepEqual(scan.args.slice(1), ['--all', '--ignore', '.agents/', '--report', report]);
  assert.equal(scan.commandLine, `node scripts/secret-scan.cjs --all --ignore .agents/ --report ${report}`);
});

test('passos não herdam GIT_DIR e afins do hook, senão os testes mexem no repo real', () => {
  const env = stepEnv({
    PATH: '/bin',
    GIT_DIR: '/repo/.git',
    GIT_INDEX_FILE: 'i',
    GIT_WORK_TREE: '/repo',
    GIT_AUTHOR_NAME: 'a',
  });
  assert.deepEqual(env, { PATH: '/bin', GIT_AUTHOR_NAME: 'a' });
});

test('perfil pr roda pr-rules com --report para o painel; company não roda', () => {
  const project = tempProject();
  const plan = buildValidationPlan({ projectRoot: project, now: '2026-11-28T00:00:00.000Z', pid: 1 });
  const rules = plan.commands.find((command) => command.name === 'pr-rules');
  assert.deepEqual(rules.args.slice(1), ['--report', '.quality-gate/reports/pr-rules.json']);
  assert.equal(rules.commandLine, 'node scripts/pr-rules.cjs --report .quality-gate/reports/pr-rules.json');
  assert.match(rules.requiresFile, /pr-rules\.cjs$/);
  const company = buildValidationPlan({ projectRoot: project, profile: 'company' });
  assert.equal(
    company.commands.some((command) => command.name === 'pr-rules'),
    false,
  );
});

test('perfil pr roda test-first só com ci.testFirst advisory ou block (off é o padrão)', () => {
  const project = tempProject();
  const plan = () => buildValidationPlan({ projectRoot: project, now: '2026-11-30T00:00:00.000Z', pid: 1 });
  const firstStep = () => plan().commands.find((command) => command.name === 'test-first');
  assert.equal(firstStep(), undefined);
  const policyPath = path.join(project, '.quality-gate', 'policy.json');
  writeJson(policyPath, { ci: { testFirst: 'off' } });
  assert.equal(firstStep(), undefined);
  writeJson(policyPath, { ci: { testFirst: 'advisory' } });
  const step = firstStep();
  assert.deepEqual(step.args.slice(1), ['--report', '.quality-gate/reports/test-first.json']);
  assert.match(step.requiresFile, /test-first\.cjs$/);
  fs.writeFileSync(policyPath, '{ quebrado');
  assert.ok(firstStep(), 'policy ilegível: roda e o test-first acusa o erro');
});

test('perfil pr roda red-check só com ci.redCheck.mode advisory ou block (off é o padrão)', () => {
  const project = tempProject();
  const commandLine = 'node scripts/red-check.cjs --report .quality-gate/reports/red-check.json';
  const redStep = () =>
    buildValidationPlan({ projectRoot: project, now: '2026-12-01T00:00:00.000Z', pid: 1 }).commands.find(
      (command) => command.commandLine === commandLine,
    );
  assert.equal(redStep(), undefined, 'sem a chave');
  const policyPath = path.join(project, '.quality-gate', 'policy.json');
  writeJson(policyPath, { ci: { redCheck: { mode: 'off' } } });
  assert.equal(redStep(), undefined, 'off');
  for (const mode of ['advisory', 'block']) {
    writeJson(policyPath, { ci: { redCheck: { mode } } });
    const step = redStep();
    assert.ok(step, mode);
    assert.deepEqual(step.args.slice(1), ['--report', '.quality-gate/reports/red-check.json']);
    assert.match(step.requiresFile, /red-check\.cjs$/);
  }
});
