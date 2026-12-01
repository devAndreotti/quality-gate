#!/usr/bin/env node
// red-check.cjs — prova do vermelho (spec 013): o teste novo falha no código antigo?
//
// Cobertura diz se a linha rodou; não diz se o teste confere o resultado. Aqui, num worktree
// temporário, o código de produção alterado pelo PR volta para o merge-base e os testes alterados
// rodam na versão do PR. Teste novo que passa no código antigo não verifica a mudança.
// O tipo do commit não decide (o autor escolhe o tipo): guarda de regressão leva [regressão] no nome.
//
// Uso: node scripts/red-check.cjs [--base <ref>] [--root <dir>] [--json] [--report <arquivo>] [--ci]
// Modo em policy.ci.redCheck.mode: off (padrão; com --ci não roda, à mão roda como advisory),
// advisory (só avisa) ou block. policy.ci.redCheck.command troca o runner ({file} e {junit}).
// Exit: 0 ok, skipped ou advisory; 1 block com teste verde no código antigo; 2 uso, git ou runner.

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { baseBranch } = require('./lib/base-branch.cjs');
const { RED_CHECK_MODES, readProjectPolicy } = require('./lib/policy.cjs');
const { writeJson } = require('./lib/sarif.cjs');
const { localFallback } = require('./pr-rules.cjs');
const { isTestFile } = require('./test-first.cjs');

const MAX_BUFFER = 64 * 1024 * 1024;
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const USAGE =
  'Uso: node scripts/red-check.cjs [--base <ref>] [--root <dir>] [--json] [--report <arquivo>] [--ci]';
// Só arquivos que o runner executa (helpers e fixtures em test/ ficam de fora).
const RUNNABLE_TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$/;
const OTHER_RUNNERS = ['jest', 'vitest', 'mocha'];

const isRunnableTest = (file) => RUNNABLE_TEST.test(file);

function decodeXml(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|quot|amp|lt|gt|apos);/gi, (_, code) => {
    const named = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'" }[code.toLowerCase()];
    if (named) return named;
    const hex = code[1].toLowerCase() === 'x';
    return String.fromCodePoint(Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10));
  });
}

function attrs(text) {
  const out = {};
  for (const m of text.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = decodeXml(m[2]);
  return out;
}

// JUnit de node --test e de pytest -> casos com o nome completo (suites ancestrais > caso).
function parseJunit(xml) {
  const cases = [];
  const suites = [];
  let current = null;
  const tags =
    /<(\/?)(testsuite|testcase)((?:\s+[\w:-]+\s*=\s*"[^"]*")*)\s*(\/?)>|<(failure|error|skipped)\b/g;
  for (const m of String(xml || '').matchAll(tags)) {
    const [, closing, tag, rawAttrs = '', selfClosing, child] = m;
    if (child) {
      if (current && child === 'skipped') current.skipped = true;
      else if (current) current.failed = true;
    } else if (tag === 'testsuite') {
      if (closing) suites.pop();
      else if (!selfClosing) suites.push(attrs(rawAttrs).name || '');
    } else if (closing) {
      if (current) cases.push(current);
      current = null;
    } else {
      const name = [...suites.filter(Boolean), attrs(rawAttrs).name || ''].join(' > ');
      const entry = { name, failed: false, skipped: false };
      if (selfClosing) cases.push(entry);
      else current = entry;
    }
  }
  return cases;
}

// Um caso só, falho, com o nome do arquivo: o runner nem carregou os testes (módulo ausente).
function isLoadError(cases, testFile) {
  if (!cases || cases.length !== 1 || !cases[0].failed) return false;
  const last = cases[0].name.split(' > ').pop();
  const base = path.basename(String(testFile));
  const stem = base.replace(/\.[^.]+$/, '');
  return last === base || last.includes(stem);
}

// "[regressão]" no nome declara guarda de comportamento que não muda: pode passar no código antigo.
const isGuard = (name) => /\[regress(?:ã|a)o\]/i.test(name);

function classifyFile({ file, before, after }) {
  if (isLoadError(after, file)) return { file, verdict: 'carga', newTests: [], green: [], guards: [] };
  const known = new Set(before && !isLoadError(before, file) ? before.map((c) => c.name) : []);
  const fresh = (after || []).filter((c) => !c.skipped && !known.has(c.name));
  const newTests = fresh.map((c) => c.name);
  const guards = newTests.filter(isGuard);
  const checked = fresh.filter((c) => !isGuard(c.name));
  const green = checked.filter((c) => !c.failed).map((c) => c.name);
  let verdict = 'sem-teste-novo';
  if (green.length) verdict = 'verde';
  else if (checked.length) verdict = 'vermelho';
  return { file, verdict, newTests, green, guards };
}

/** @param {{ files: any[], mode: string, base?: string, skippedReason?: string }} input */
function evaluate({ files, mode, base, skippedReason }) {
  const counts = { vermelho: 0, verde: 0, carga: 0, 'sem-teste-novo': 0 };
  for (const f of files || []) counts[f.verdict] += 1;
  const summary = { mode, base, files: files || [], counts };
  if (skippedReason) return { ...summary, status: 'skipped', reason: skippedReason, exitCode: 0 };
  if (!counts.verde) return { ...summary, status: 'passed', exitCode: 0 };
  const block = mode === 'block';
  return { ...summary, status: block ? 'failed' : 'warned', exitCode: block ? 1 : 0 };
}

function formatText(result) {
  const head = `Prova do vermelho: ${String(result.status).toUpperCase()} (base ${result.base}, ${result.mode})`;
  if (result.status === 'skipped') return `${head}\n  ${result.reason}`;
  const c = result.counts;
  const lines = [
    head,
    `  vermelho ${c.vermelho} · verde ${c.verde} · vermelho por carga ${c.carga} · sem teste novo ${c['sem-teste-novo']}`,
  ];
  for (const f of result.files) {
    for (const name of f.green) lines.push(`  ▲ ${f.file}: "${name}" passa no código antigo (verde)`);
    for (const name of f.guards || []) lines.push(`  · ${f.file}: "${name}" é guarda de regressão`);
    if (f.verdict === 'carga')
      lines.push(`  · ${f.file}: vermelho por carga (módulo novo); quem cobra o assert é a mutação`);
  }
  if (c.verde)
    lines.push(
      '  Teste verde no código antigo não verifica a mudança: confira o resultado, não só a execução.',
    );
  return lines.join('\n');
}

// Policy: ci.redCheck { mode, command }. Sem a chave: off. Modo inválido: exceção (exit 2).
function readRedCheckPolicy(root) {
  const cfg = readProjectPolicy(root)?.ci?.redCheck ?? {};
  const mode = cfg.mode ?? 'off';
  if (!RED_CHECK_MODES.includes(mode)) {
    throw new Error(`ci.redCheck.mode precisa ser off, advisory ou block (veio ${JSON.stringify(mode)})`);
  }
  return { mode, command: cfg.command || null };
}

function parseArgs(argv) {
  const args = { base: null, root: process.cwd(), json: false, report: null, ci: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (['--base', '--report', '--root'].includes(arg)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} exige um valor`);
      args[arg.slice(2)] = value;
    } else if (arg === '--json' || arg === '--ci') {
      args[arg.slice(2)] = true;
    } else {
      throw new Error(`argumento desconhecido: ${arg}`);
    }
  }
  return args;
}

// Env dos filhos: sem GIT_* que prendem o git a outro repo (hooks) e sem o contexto do node:test
// do processo pai (com ele, o node --test filho reporta para o pai e ignora o --test-reporter).
function childEnv(env) {
  const out = { ...env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'NODE_TEST_CONTEXT', 'NODE_V8_COVERAGE'])
    delete out[key];
  return out;
}

function makeGit(env) {
  return (cwd, args) =>
    execFileSync('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: MAX_BUFFER,
    });
}

function otherRunner(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    return OTHER_RUNNERS.find((name) => deps[name]) || null;
  } catch {
    return null;
  }
}

// Pasta do pyproject.toml mais próxima do teste (raiz ou pipeline/), para o uv achar o projeto.
function pythonRoot(tree, file) {
  let dir = path.dirname(path.join(tree, file));
  while (dir.startsWith(tree)) {
    if (fs.existsSync(path.join(dir, 'pyproject.toml'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return tree;
}

const quote = (value) => (/^[\w./:\\-]+$/.test(value) ? value : JSON.stringify(value));

function runnerFor(tree, file, junit, command) {
  if (command) {
    const line = command.replaceAll('{file}', quote(file)).replaceAll('{junit}', quote(junit));
    return { cmd: line, args: [], cwd: tree, shell: true };
  }
  if (file.endsWith('.py')) {
    const cwd = pythonRoot(tree, file);
    const rel = path.relative(cwd, path.join(tree, file));
    return {
      cmd: 'uv',
      args: ['run', 'pytest', rel, '--junitxml', junit, '-q', '-p', 'no:cacheprovider'],
      cwd,
    };
  }
  return {
    cmd: process.execPath,
    args: ['--test', '--test-reporter=junit', `--test-reporter-destination=${junit}`, file],
    cwd: tree,
  };
}

function runTests(tree, file, command, env, label) {
  const junit = path.join(tree, '.qg-red', `${label}-${path.basename(file)}.xml`);
  fs.mkdirSync(path.dirname(junit), { recursive: true });
  fs.rmSync(junit, { force: true });
  const r = runnerFor(tree, file, junit, command);
  const res = spawnSync(r.cmd, r.args, {
    cwd: r.cwd,
    env,
    shell: r.shell || false,
    encoding: 'utf8',
    timeout: RUN_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER,
  });
  if (!fs.existsSync(junit)) {
    const detail = String(res.error?.message || res.stderr || res.stdout || '')
      .trim()
      .split('\n')
      .slice(-3)
      .join(' | ');
    throw new Error(`o runner não gerou JUnit para ${file} (exit ${res.status}): ${detail}`);
  }
  return parseJunit(fs.readFileSync(junit, 'utf8'));
}

function linkIfPresent(from, to) {
  if (!fs.existsSync(from) || fs.existsSync(to)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.symlinkSync(from, to, process.platform === 'win32' ? 'junction' : 'dir');
}

// Pastas de dependência do checkout (node_modules, .venv) dentro do worktree, por link.
function linkDependencies(root, tree, testFiles) {
  const dirs = new Set(['.']);
  for (const file of testFiles) {
    if (file.endsWith('.py')) dirs.add(path.relative(tree, pythonRoot(tree, file)) || '.');
  }
  for (const dir of dirs) {
    for (const name of ['node_modules', '.venv'])
      linkIfPresent(path.join(root, dir, name), path.join(tree, dir, name));
  }
}

// git diff --name-status --no-renames -> [{ status, file }].
function parseNameStatus(text) {
  return String(text || '')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [status, ...rest] = line.split('\t');
      return { status: status[0], file: rest.join('\t').replace(/\\/g, '/') };
    });
}

function checkFiles({ root, mergeBase, prod, tests, command, env, git }) {
  const holder = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-red-'));
  const tree = path.join(holder, 'wt');
  git(root, ['worktree', 'add', '--detach', tree, 'HEAD']);
  try {
    const restore = prod.filter((c) => c.status !== 'A').map((c) => c.file);
    if (restore.length) git(tree, ['checkout', mergeBase, '--', ...restore]);
    for (const c of prod.filter((p) => p.status === 'A')) fs.rmSync(path.join(tree, c.file), { force: true });
    linkDependencies(
      root,
      tree,
      tests.map((t) => t.file),
    );

    return tests.map(({ status, file }) => {
      let before = null;
      if (status === 'M') {
        git(tree, ['checkout', mergeBase, '--', file]);
        before = runTests(tree, file, command, env, 'base');
        git(tree, ['checkout', 'HEAD', '--', file]);
      }
      const after = runTests(tree, file, command, env, 'pr');
      return classifyFile({ file, before, after });
    });
  } finally {
    try {
      git(root, ['worktree', 'remove', '--force', tree]);
    } catch {
      git(root, ['worktree', 'prune']);
    }
    fs.rmSync(holder, { recursive: true, force: true });
  }
}

function run(args, env) {
  const root = path.resolve(args.root);
  const git = makeGit(childEnv(env));
  const policy = readRedCheckPolicy(root);
  const mode = policy.mode === 'off' && !args.ci ? 'advisory' : policy.mode;
  // localFallback chama exec('git', args, opts), como o execFileSync.
  const exec = (_cmd, gitArgs) => git(root, gitArgs);
  const base = args.base || env.BASE_SHA || localFallback(exec, root, `origin/${baseBranch(root)}`);
  const skip = (reason) => evaluate({ files: [], mode, base, skippedReason: reason });
  if (mode === 'off') return skip('ci.redCheck.mode é off (padrão); ligue advisory ou block na policy');

  let mergeBase;
  try {
    mergeBase = git(root, ['merge-base', base, 'HEAD']).trim();
  } catch (err) {
    throw new Error(
      `sem merge-base com ${base}: ${String(err.message).split('\n')[0]}. Em CI, use fetch-depth: 0.`,
      {
        cause: err,
      },
    );
  }
  const changes = parseNameStatus(git(root, ['diff', '--name-status', '--no-renames', mergeBase, 'HEAD']));
  const plan = planRun({ changes, command: policy.command, runner: otherRunner(root) });
  if (plan.skip) return skip(plan.skip);

  const files = checkFiles({
    root,
    mergeBase,
    prod: plan.prod,
    tests: plan.tests,
    command: policy.command,
    env: childEnv(env),
    git,
  });
  return evaluate({ files, mode, base });
}

// Decisão do que roda, sem git nem processo. Tudo que não é teste volta para a base: código, mas
// também config, workflow e dados que o teste lê (senão o teste confere a versão do PR e passa à toa).
function planRun({ changes, command, runner }) {
  const tests = changes.filter((c) => ['A', 'M'].includes(c.status) && isRunnableTest(c.file));
  const prod = changes.filter((c) => !isTestFile(c.file));
  const result = { tests, prod };
  if (!tests.length) return { ...result, skip: 'nenhum arquivo de teste novo ou alterado' };
  if (!prod.length) return { ...result, skip: 'nenhum arquivo além de testes alterado' };
  if (runner && !command && tests.some((t) => !t.file.endsWith('.py')))
    return { ...result, skip: `projeto usa ${runner}: defina ci.redCheck.command com {file} e {junit}` };
  return result;
}

function runCli(argv, io = {}) {
  const { stdout = console.log, stderr = console.error, env = process.env } = io;
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    stderr(`${err.message}\n${USAGE}`);
    return 2;
  }
  const report = args.report && path.resolve(args.root, args.report);
  try {
    const result = run(args, env);
    if (report) writeJson(report, result);
    stdout(args.json ? JSON.stringify(result, null, 2) : formatText(result));
    return result.exitCode;
  } catch (err) {
    if (report) writeJson(report, { status: 'error', reason: err.message, exitCode: 2 });
    stderr(`red-check: ERRO — ${err.message}`);
    return 2;
  }
}

if (require.main === module) process.exitCode = runCli(process.argv.slice(2));

module.exports = {
  checkFiles,
  childEnv,
  classifyFile,
  evaluate,
  formatText,
  isLoadError,
  isRunnableTest,
  linkDependencies,
  makeGit,
  otherRunner,
  parseArgs,
  parseJunit,
  parseNameStatus,
  planRun,
  pythonRoot,
  readRedCheckPolicy,
  runCli,
  runnerFor,
  runTests,
};
