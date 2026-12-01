#!/usr/bin/env node
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { NODE_COMMANDS, detectPackageManager } = require('./lib/package-manager.cjs');
const { readProjectPolicy } = require('./lib/policy.cjs');
const { toolReportPath } = require('./lib/sarif.cjs');

function parseArgs(argv) {
  const args = {
    project: process.cwd(),
    profile: 'pr',
    scriptsRoot: null,
    dryRun: false,
    fix: false,
    json: false,
    staged: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--project') args.project = argv[++index];
    else if (arg.startsWith('--project=')) args.project = arg.slice('--project='.length);
    else if (arg === '--profile') args.profile = argv[++index];
    else if (arg.startsWith('--profile=')) args.profile = arg.slice('--profile='.length);
    else if (arg === '--scripts-root') args.scriptsRoot = argv[++index];
    else if (arg.startsWith('--scripts-root=')) args.scriptsRoot = arg.slice('--scripts-root='.length);
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--fix' || arg === 'fix') args.fix = true;
    else if (arg === '--json') args.json = true;
    else if (arg === '--staged') args.staged = true;
  }
  return args;
}

function timestampSlug(iso) {
  return String(iso).replace(/[-:.TZ]/g, '');
}

function exists(filePath) {
  return fs.existsSync(filePath);
}

function detectNodeSurfaces(projectRoot) {
  const surfaces = [];
  const rootPackage = path.join(projectRoot, 'package.json');
  if (exists(rootPackage)) surfaces.push({ type: 'node', root: projectRoot });
  for (const entry of fs.readdirSync(projectRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const packagePath = path.join(projectRoot, entry.name, 'package.json');
    if (exists(packagePath)) surfaces.push({ type: 'node', root: path.join(projectRoot, entry.name) });
  }
  return surfaces;
}

// Exclusões do secret scan gravadas pelo qg init (policy.install), as mesmas do workflow.
function secretScanIgnore(projectRoot) {
  try {
    const policy = JSON.parse(
      fs.readFileSync(path.join(projectRoot, '.quality-gate', 'policy.json'), 'utf8'),
    );
    return policy.install?.secretScanIgnore || [];
  } catch {
    return [];
  }
}

// Policy ilegível: o passo roda e o próprio test-first acusa o erro (exit 2).
function testFirstMode(projectRoot) {
  try {
    return readProjectPolicy(projectRoot)?.ci?.testFirst ?? 'off';
  } catch {
    return 'advisory';
  }
}

// ci.redCheck.mode (spec 013). Policy ilegível: o passo roda e o red-check acusa o erro (exit 2).
function redCheckMode(projectRoot) {
  try {
    return readProjectPolicy(projectRoot)?.ci?.redCheck?.mode ?? 'off';
  } catch {
    return 'advisory';
  }
}

function packageScripts(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {};
  } catch {
    return {};
  }
}

function command(name, cwd, commandLine, extra = {}) {
  return {
    name,
    cwd,
    commandLine,
    required: extra.required !== false,
    artifact: extra.artifact || null,
    ...extra,
  };
}

const WINDOWS_SHIMS = ['npm', 'npx', 'pnpm', 'yarn', 'uv', 'uvx'];

function executable(name, platform = process.platform) {
  if (platform !== 'win32') return name;
  return WINDOWS_SHIMS.includes(name) ? `${name}.cmd` : name;
}

function isWindowsCommandShim(name, platform = process.platform) {
  return platform === 'win32' && WINDOWS_SHIMS.includes(name);
}

function buildSpawnInvocation(step, platform = process.platform, env = process.env) {
  if (!isWindowsCommandShim(step.file, platform)) {
    return {
      file: executable(step.file, platform),
      args: step.args || [],
    };
  }

  return {
    file: env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', executable(step.file, platform), ...(step.args || [])],
  };
}

function displayPath(filePath) {
  return String(filePath || '').replace(/\\/g, '/');
}

function buildFixPlan(options = {}) {
  const projectRoot = path.resolve(options.projectRoot || process.cwd());
  const pipelineRoot = path.join(projectRoot, 'pipeline');
  const commands = [];

  if (exists(path.join(pipelineRoot, 'pyproject.toml'))) {
    commands.push(
      command('ruff-fix', pipelineRoot, 'uvx ruff check --fix src tests', {
        file: 'uvx',
        args: ['ruff', 'check', '--fix', 'src', 'tests'],
      }),
      command('ruff-format', pipelineRoot, 'uvx ruff format src tests', {
        file: 'uvx',
        args: ['ruff', 'format', 'src', 'tests'],
      }),
    );
  }

  for (const surface of detectNodeSurfaces(projectRoot)) {
    const pkgPath = path.join(surface.root, 'package.json');
    if (exists(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg.scripts && pkg.scripts.lint) {
        commands.push(
          command('node:lint-fix', surface.root, 'npm run lint -- --fix', {
            file: 'npm',
            args: ['run', 'lint', '--', '--fix'],
          }),
        );
      }
      if (pkg.scripts && pkg.scripts.format) {
        commands.push(
          command('node:format', surface.root, 'npm run format', {
            file: 'npm',
            args: ['run', 'format'],
          }),
        );
      }
    }
  }

  return { project: projectRoot, commands };
}

function runAutoFix(options = {}) {
  const plan = buildFixPlan(options);
  const executor = options.executor || defaultExecutor;
  const results = [];

  for (const step of plan.commands) {
    if (options.dryRun) {
      results.push({ name: step.name, commandLine: step.commandLine, status: 'planned' });
    } else {
      const execResult = executor(step);
      results.push({
        name: step.name,
        commandLine: step.commandLine,
        exitCode: execResult.exitCode,
        status: execResult.exitCode === 0 ? 'fixed' : 'failed',
      });
    }
  }

  return { project: plan.project, actions: results };
}

function buildValidationPlan(options = {}) {
  const projectRoot = path.resolve(options.projectRoot || process.cwd());
  const profile = options.profile || 'pr';
  const scriptsRoot = path.resolve(options.scriptsRoot || path.join(projectRoot, 'scripts'));
  const startedAt = options.now || new Date().toISOString();
  const pid = options.pid || process.pid;
  const reportsRoot = path.join(projectRoot, '.quality-gate', 'reports', 'local');
  const commands = [];
  const basetemp = `.pytest-tmp-qg-${timestampSlug(startedAt)}-${pid}`;
  const pipelineRoot = path.join(projectRoot, 'pipeline');

  if (exists(path.join(pipelineRoot, 'pyproject.toml'))) {
    commands.push(
      command('ruff', pipelineRoot, 'uvx ruff check src tests --output-format=json > ../coverage/ruff.json', {
        artifact: path.join(reportsRoot, 'ruff.log'),
        surface: 'python-uv',
        file: 'uvx',
        args: ['ruff', 'check', 'src', 'tests', '--output-format=json'],
        stdoutFile: path.join(projectRoot, 'coverage', 'ruff.json'),
        ensureDirs: [path.join(projectRoot, 'coverage')],
      }),
      command(
        'pytest',
        pipelineRoot,
        `uv run pytest --basetemp ${basetemp} -q --cov=src --cov-report=json:../coverage/coverage.json --cov-report=xml:../coverage/coverage.xml --cov-report=term-missing`,
        {
          artifact: path.join(reportsRoot, 'pytest.log'),
          surface: 'python-uv',
          file: 'uv',
          args: [
            'run',
            'pytest',
            '--basetemp',
            basetemp,
            '-q',
            '--cov=src',
            '--cov-report=json:../coverage/coverage.json',
            '--cov-report=xml:../coverage/coverage.xml',
            '--cov-report=term-missing',
          ],
          coverageJson: path.join(projectRoot, 'coverage', 'coverage.json'),
          basetemp,
          ensureDirs: [path.join(projectRoot, 'coverage')],
        },
      ),
      command('pip-audit', pipelineRoot, 'uvx pip-audit --path .venv', {
        artifact: path.join(reportsRoot, 'pip-audit.log'),
        surface: 'python-uv',
        file: 'uvx',
        args: ['pip-audit', '--path', '.venv'],
      }),
    );
  }

  for (const surface of detectNodeSurfaces(projectRoot)) {
    const pm = detectPackageManager(surface.root);
    const tool = NODE_COMMANDS[pm];
    const scripts = packageScripts(surface.root);
    const step = (name, args, label) =>
      command(name, surface.root, [tool.bin, ...args].join(' '), {
        artifact: path.join(reportsRoot, `${path.basename(surface.root)}-${tool.bin}-${label}.log`),
        surface: 'node',
        file: tool.bin,
        args,
      });

    commands.push(step('node:install', tool.install, 'install'));
    // Yarn não tem --if-present: só roda o script que existe.
    for (const script of ['test', 'lint', 'build']) {
      if (pm === 'npm' || pm === 'pnpm' || scripts[script])
        commands.push(step(`node:${script}`, tool.run(script), script));
    }
    commands.push(step('node:audit', tool.audit, 'audit'));
  }

  // --report: o painel (qg dashboard/html) lê o último resultado de segredos e regras de PR.
  const secretArgs = [
    '--all',
    ...secretScanIgnore(projectRoot).flatMap((pattern) => ['--ignore', pattern]),
    '--report',
    displayPath(path.relative(projectRoot, toolReportPath(projectRoot, 'secrets'))),
  ];
  commands.push(
    command('secret-scan', projectRoot, `node scripts/secret-scan.cjs ${secretArgs.join(' ')}`, {
      artifact: path.join(reportsRoot, 'secret-scan.log'),
      file: process.execPath,
      args: [path.join(scriptsRoot, 'secret-scan.cjs'), ...secretArgs],
      requiresFile: path.join(scriptsRoot, 'secret-scan.cjs'),
    }),
  );
  if (profile === 'pr') {
    // Barato: sem policy.ci.prRules sai 0 com SKIPPED, sem git diff nem gh.
    const rulesArgs = [
      '--report',
      displayPath(path.relative(projectRoot, toolReportPath(projectRoot, 'rules'))),
    ];
    commands.push(
      command('pr-rules', projectRoot, `node scripts/pr-rules.cjs ${rulesArgs.join(' ')}`, {
        artifact: path.join(reportsRoot, 'pr-rules.log'),
        file: process.execPath,
        args: [path.join(scriptsRoot, 'pr-rules.cjs'), ...rulesArgs],
        requiresFile: path.join(scriptsRoot, 'pr-rules.cjs'),
      }),
    );
    // ci.testFirst (spec 012): off (padrão) fica fora; advisory e block rodam com --report.
    if (testFirstMode(projectRoot) !== 'off') {
      const firstArgs = [
        '--report',
        displayPath(path.relative(projectRoot, toolReportPath(projectRoot, 'testfirst'))),
      ];
      commands.push(
        command('test-first', projectRoot, `node scripts/test-first.cjs ${firstArgs.join(' ')}`, {
          artifact: path.join(reportsRoot, 'test-first.log'),
          file: process.execPath,
          args: [path.join(scriptsRoot, 'test-first.cjs'), ...firstArgs],
          requiresFile: path.join(scriptsRoot, 'test-first.cjs'),
        }),
      );
    }
    // ci.redCheck (spec 013): off (padrão) fica fora; advisory e block rodam com --report.
    if (redCheckMode(projectRoot) !== 'off') {
      const redArgs = [
        '--report',
        displayPath(path.relative(projectRoot, toolReportPath(projectRoot, 'red'))),
      ];
      commands.push(
        command('red-check', projectRoot, `node scripts/red-check.cjs ${redArgs.join(' ')}`, {
          artifact: path.join(reportsRoot, 'red-check.log'),
          file: process.execPath,
          args: [path.join(scriptsRoot, 'red-check.cjs'), ...redArgs],
          requiresFile: path.join(scriptsRoot, 'red-check.cjs'),
        }),
      );
    }
  }
  commands.push(
    // Repo de empresa não recebe o qg-init: sem baseline/cobertura nem os
    // arquivos do Quality Gate, ratchet e doctor só informam, não reprovam.
    command('quality-gate-check', projectRoot, 'node scripts/quality-gate.js check', {
      required: profile !== 'company',
      artifact: path.join(reportsRoot, 'quality-gate-check.log'),
      file: process.execPath,
      args: [path.join(scriptsRoot, 'quality-gate.js'), 'check'],
      requiresFile: path.join(scriptsRoot, 'quality-gate.js'),
      requiresFreshCoverage: exists(path.join(pipelineRoot, 'pyproject.toml')),
    }),
    command('quality-gate-doctor', projectRoot, 'node scripts/doctor.cjs --dry-run --root .', {
      required: profile !== 'company',
      artifact: path.join(reportsRoot, 'quality-gate-doctor.log'),
      file: process.execPath,
      args: [path.join(scriptsRoot, 'doctor.cjs'), '--dry-run', '--root', projectRoot],
      requiresFile: path.join(scriptsRoot, 'doctor.cjs'),
    }),
    command('git-diff-check', projectRoot, 'git diff --check', {
      artifact: path.join(reportsRoot, 'git-diff-check.log'),
      file: 'git',
      args: ['diff', '--check'],
    }),
    command('git-status', projectRoot, 'git status --short --branch', {
      artifact: path.join(reportsRoot, 'git-status.log'),
      file: 'git',
      args: ['status', '--short', '--branch'],
    }),
  );

  if (profile === 'company') {
    const jscpdOut = path.join(reportsRoot, 'jscpd');
    commands.push(
      command(
        'jscpd',
        projectRoot,
        `npx jscpd . --threshold 1 --reporters json --output ${displayPath(jscpdOut)} --ignore "**/node_modules/**,**/dist/**,**/build/**,**/coverage/**"`,
        {
          artifact: path.join(reportsRoot, 'jscpd.log'),
          required: false,
          file: 'npx',
          args: [
            'jscpd',
            '.',
            '--threshold',
            '1',
            '--reporters',
            'json',
            '--output',
            jscpdOut,
            '--ignore',
            '**/node_modules/**,**/dist/**,**/build/**,**/coverage/**',
          ],
        },
      ),
    );
  }

  return {
    profile,
    project: projectRoot,
    scriptsRoot,
    startedAt,
    reportsRoot,
    commands,
  };
}

function defaultExecutor(step) {
  if (step.requiresFile && !fs.existsSync(step.requiresFile)) {
    const relative = path.relative(step.cwd, step.requiresFile) || step.requiresFile;
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Quality Gate installation incomplete: missing ${displayPath(relative)}. Reinstall or copy the packaged scripts before local validation.\n`,
    };
  }

  const invocation = buildSpawnInvocation(step);
  const result = childProcess.spawnSync(invocation.file, invocation.args, {
    cwd: step.cwd,
    env: stepEnv(),
    shell: false,
    encoding: 'utf8',
    maxBuffer: 30 * 1024 * 1024,
  });
  return {
    // status is null when the child was killed by a signal or never started;
    // both must count as a failure, never as success.
    exitCode: result.status ?? 1,
    stdout: result.stdout || '',
    stderr: result.stderr || result.error?.message || '',
  };
}

function writeLog(step, result) {
  if (!step.artifact) return;
  fs.mkdirSync(path.dirname(step.artifact), { recursive: true });
  fs.writeFileSync(step.artifact, `${result.stdout || ''}${result.stderr || ''}`);
}

function ensureStepDirs(step) {
  for (const dir of step.ensureDirs || []) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function isCoverageFresh(coveragePath, startedAt) {
  if (!exists(coveragePath)) return false;
  const stat = fs.statSync(coveragePath);
  return stat.mtimeMs >= Date.parse(startedAt);
}

function createValidationResult(plan, options) {
  return {
    profile: plan.profile,
    project: plan.project,
    startedAt: plan.startedAt,
    finishedAt: null,
    status: options.dryRun ? 'planned' : 'success',
    commands: plan.commands.map((step) => ({
      name: step.name,
      cwd: step.cwd,
      commandLine: step.commandLine,
      artifact: step.artifact,
      required: step.required,
      exitCode: null,
      durationMs: null,
    })),
  };
}

function findPytestStep(plan) {
  return plan.commands.find((candidate) => candidate.name === 'pytest');
}

function shouldSkipStep({ step, output, plan, pytestSucceeded }) {
  if (step.requiresFreshCoverage && !pytestSucceeded) {
    output.skipped = true;
    output.skipReason = 'pytest_failed_or_missing';
    return { skip: true, error: null };
  }
  if (!step.requiresFreshCoverage) return { skip: false, error: null };

  const pytestStep = findPytestStep(plan);
  if (!pytestStep || isCoverageFresh(pytestStep.coverageJson, plan.startedAt))
    return { skip: false, error: null };

  output.skipped = true;
  output.skipReason = 'coverage_stale';
  return { skip: true, error: `coverage stale: ${pytestStep.coverageJson}` };
}

function executeValidationStep({ step, output, executor }) {
  const started = Date.now();
  ensureStepDirs(step);
  const commandResult = executor(step);
  if (step.stdoutFile) {
    fs.mkdirSync(path.dirname(step.stdoutFile), { recursive: true });
    fs.writeFileSync(step.stdoutFile, commandResult.stdout || '');
  }
  output.durationMs = Date.now() - started;
  output.exitCode = commandResult.exitCode;
  writeLog(step, commandResult);
  return commandResult;
}

function writeValidationReport(plan, result) {
  const reportPath = path.join(plan.project, '.quality-gate', 'reports', 'local-validation.json');
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(result, null, 2)}\n`);
  result.reportPath = reportPath;
}

function runLocalValidation(options = {}) {
  const plan = buildValidationPlan(options);
  const executor = options.executor || defaultExecutor;
  const result = createValidationResult(plan, options);

  if (options.dryRun) {
    result.finishedAt = options.now || new Date().toISOString();
    return result;
  }

  let pytestSucceeded = !plan.commands.some((step) => step.name === 'pytest');
  let validationError = null;

  for (let index = 0; index < plan.commands.length; index += 1) {
    const step = plan.commands[index];
    const output = result.commands[index];
    const skip = shouldSkipStep({ step, output, plan, pytestSucceeded });
    if (skip.error) {
      validationError = skip.error;
      result.status = 'failure';
    }
    if (skip.skip) continue;

    const commandResult = executeValidationStep({ step, output, executor });
    if (step.name === 'pytest') pytestSucceeded = commandResult.exitCode === 0;
    if (commandResult.exitCode !== 0 && step.required) result.status = 'failure';
  }

  if (validationError) result.error = validationError;
  result.finishedAt = new Date().toISOString();
  writeValidationReport(plan, result);
  return result;
}

// --staged: só os arquivos em stage, passos independentes em paralelo (ideia do lefthook).
function stagedFiles(root) {
  const out = childProcess.execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=ACM', '-z'],
    {
      cwd: root,
      encoding: 'utf8',
    },
  );
  return out.split('\0').filter(Boolean);
}

function resolveToolBin(root, name) {
  try {
    const pkgPath = require.resolve(`${name}/package.json`, { paths: [root] });
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin && pkg.bin[name];
    return bin ? path.join(path.dirname(pkgPath), bin) : null;
  } catch {
    return null;
  }
}

function buildStagedPlan(root, files, resolveBin = (name) => resolveToolBin(root, name)) {
  const steps = [];
  const node = (name, args) => ({
    name,
    cwd: root,
    file: process.execPath,
    args,
    commandLine: `${name} (${files.length} em stage)`,
  });
  const secretScan = path.join(root, 'scripts', 'secret-scan.cjs');
  if (exists(secretScan)) steps.push(node('secret-scan', [secretScan, '--diff']));
  const prettier = resolveBin('prettier');
  if (prettier) {
    steps.push(
      node('prettier', [
        prettier,
        '--check',
        '--ignore-unknown',
        '--no-error-on-unmatched-pattern',
        ...files,
      ]),
    );
  }
  const jsFiles = files.filter((file) => /\.(?:c|m)?js$/.test(file));
  const eslint = jsFiles.length ? resolveBin('eslint') : null;
  if (eslint) steps.push(node('eslint', [eslint, '--max-warnings=0', ...jsFiles]));
  return steps;
}

// Dentro de um hook o git exporta GIT_DIR, GIT_INDEX_FILE e afins. Herdadas, elas fazem
// qualquer `git` dos passos (testes que criam repositórios temporários, por exemplo)
// operar no repositório real: já gerou commits, config e hooks de fixture no repo do gate.
// Os passos rodam com cwd na raiz do projeto, então o git descobre o repo sozinho.
const HOOK_GIT_ENV =
  /^GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|PREFIX)$/;

function stepEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !HOOK_GIT_ENV.test(key)));
}

function runStepAsync(step) {
  const invocation = buildSpawnInvocation(step);
  return new Promise((resolve) => {
    const child = childProcess.spawn(invocation.file, invocation.args, {
      cwd: step.cwd,
      env: stepEnv(),
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (error) => resolve({ exitCode: 1, stdout, stderr: stderr + error.message }));
    child.on('close', (code) => resolve({ exitCode: code ?? 1, stdout, stderr }));
  });
}

async function runStagedValidation(options = {}) {
  const root = path.resolve(options.projectRoot || process.cwd());
  const files = stagedFiles(root);
  const result = { profile: 'staged', project: root, files, status: 'success', commands: [] };
  if (!files.length) return result;
  const steps = buildStagedPlan(root, files, options.resolveBin);
  const runStep = options.runStep || runStepAsync;
  const outputs = await Promise.all(
    steps.map(async (step) => {
      const started = Date.now();
      const out = await runStep(step);
      return { ...out, name: step.name, commandLine: step.commandLine, durationMs: Date.now() - started };
    }),
  );
  for (const out of outputs) {
    result.commands.push({
      name: out.name,
      commandLine: out.commandLine,
      exitCode: out.exitCode,
      durationMs: out.durationMs,
    });
    if (out.exitCode !== 0) {
      result.status = 'failure';
      process.stderr.write(`${out.stdout || ''}${out.stderr || ''}`);
    }
  }
  return result;
}

function printHuman(result) {
  console.log('\nQuality Gate Local Validate');
  console.log('===========================\n');
  console.log(`Project: ${result.project}`);
  console.log(`Status: ${result.status}`);
  for (const step of result.commands) {
    // WARN: passo opcional (não reprova o status) que falhou.
    const failMarker = step.required === false ? 'WARN' : 'FAIL';
    const marker = step.skipped
      ? 'SKIP'
      : step.exitCode == null
        ? 'PLAN'
        : step.exitCode === 0
          ? 'OK'
          : failMarker;
    console.log(`${marker} ${step.name}: ${step.commandLine}`);
  }
}

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.fix) {
    const fixResult = runAutoFix({ projectRoot: args.project, dryRun: args.dryRun });
    if (args.json) console.log(JSON.stringify(fixResult, null, 2));
    else {
      console.log('\nQuality Gate Auto-Fix');
      console.log('=====================\n');
      for (const a of fixResult.actions) {
        console.log(`[${a.status.toUpperCase()}] ${a.name}: ${a.commandLine}`);
      }
    }
    return;
  }
  if (args.staged) {
    return runStagedValidation({ projectRoot: args.project }).then((staged) => {
      if (args.json) console.log(JSON.stringify(staged, null, 2));
      else if (!staged.files.length) console.log('local-validate --staged: nada em stage, nada a checar');
      else printHuman(staged);
      process.exitCode = staged.status === 'failure' ? 1 : 0;
    });
  }
  const result = runLocalValidation({
    projectRoot: args.project,
    profile: args.profile,
    scriptsRoot: args.scriptsRoot,
    dryRun: args.dryRun,
  });
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else printHuman(result);
  process.exitCode = result.status === 'failure' ? 1 : 0;
}

if (require.main === module) {
  const fail = (error) => {
    console.error(`local-validate: ${error.message}`);
    process.exit(1);
  };
  try {
    Promise.resolve(main()).catch(fail);
  } catch (error) {
    fail(error);
  }
}

module.exports = {
  stepEnv,
  buildFixPlan,
  runAutoFix,
  buildSpawnInvocation,
  buildStagedPlan,
  buildValidationPlan,
  defaultExecutor,
  isCoverageFresh,
  parseArgs,
  resolveToolBin,
  runLocalValidation,
  runStagedValidation,
  runStepAsync,
  stagedFiles,
};
