#!/usr/bin/env node
// e2e-smoke.cjs — teste de ponta a ponta sem dublê (spec 012). Cria um projeto descartável em
// os.tmpdir(), instala o gate deste checkout com `qg init --yes` e roda os comandos reais (git, node,
// qg), conferindo o exit code e trechos da saída de cada um. Nada de spawn falso: o que quebra no
// Windows, num repo sem remoto ou com o LCOV do node --test aparece aqui.
//
// Uso: node scripts/e2e-smoke.cjs [--keep]      (npm run test:e2e, qg e2e)
//   --keep  mantém a pasta do projeto no fim (o caminho sai na última linha)
// Exit: 0 todos os passos OK; 1 algum passo falhou; 2 argumento desconhecido.
// Lento (dezenas de segundos): fica fora da suíte padrão; o CI roda no workflow e2e.yml.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const GATE_ROOT = path.resolve(__dirname, '..');
const QG = path.join(GATE_ROOT, 'scripts', 'qg.cjs');
const BRANCH = 'feat/e2e';
const STEP_TIMEOUT_MS = 180000;
const TEST_ARGS = [
  '--test',
  '--experimental-test-coverage',
  '--test-reporter=lcov',
  '--test-reporter-destination=coverage/lcov.info',
  'src/**/*.test.js',
];
const TOKEN_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; // qg:allow alfabeto do token falso

// Ambiente dos comandos: sem GIT_* (um hook do git ou o CI apontariam o git para outro repo),
// sem cor e sem QG_USE_CHECKOUT (o qg tem de delegar para a cópia instalada, como no uso real).
function cleanEnv(env = process.env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith('GIT_') || key === 'QG_USE_CHECKOUT' || key === 'FORCE_COLOR') continue;
    out[key] = value;
  }
  out.NO_COLOR = '1';
  return out;
}

// Token no formato do GitHub montado agora: o fonte não guarda segredo nenhum.
function fakeGithubToken(randomBytes = crypto.randomBytes) {
  const bytes = randomBytes(36);
  let body = '';
  for (const byte of bytes) body += TOKEN_CHARS[byte % TOKEN_CHARS.length];
  return `${'gh'}${'p_'}${body}`;
}

// Projeto na branch base: JS com teste (cobertura em LCOV) e um Python solto.
function baseFiles() {
  const testScript = `node ${TEST_ARGS.slice(0, -1).join(' ')} "${TEST_ARGS.at(-1)}"`;
  return {
    'package.json': `${JSON.stringify(
      { name: 'qg-e2e', version: '1.0.0', private: true, scripts: { test: testScript } },
      null,
      2,
    )}\n`,
    '.gitignore': 'node_modules/\ncoverage/\n',
    'src/sum.js': 'function sum(a, b) {\n  return a + b;\n}\n\nmodule.exports = { sum };\n',
    'src/sum.test.js': [
      "const assert = require('node:assert/strict');",
      "const test = require('node:test');",
      "const { sum } = require('./sum.js');",
      '',
      "test('sum', () => assert.equal(sum(1, 2), 3));",
      '',
    ].join('\n'),
    'calc.py': 'def calc(a, b):\n    return a * b\n',
  };
}

// Mudanças do PR: JS novo sem teste, um .ts e um token falso.
function branchFiles(token) {
  return {
    'src/novo.js':
      'function dobro(n) {\n  if (n > 10) return n * 2;\n  return n + n;\n}\n\nmodule.exports = { dobro };\n',
    'src/tipos.ts': 'export function triplo(n: number): number {\n  return n * 3;\n}\n',
    'src/config.js': `module.exports = { token: '${token}' };\n`,
  };
}

const PR_RULES = [
  {
    id: 'ts-sem-teste',
    level: 'warn',
    message: 'TS novo sem teste',
    changed: ['src/**/*.ts'],
    notChanged: ['src/**/*.test.*'],
  },
];

// policy.json do projeto com ci.prRules (texto -> texto).
function withPrRules(policyText) {
  const policy = JSON.parse(policyText);
  policy.ci = { ...policy.ci, prRules: PR_RULES };
  return `${JSON.stringify(policy, null, 2)}\n`;
}

function writeFiles(dir, files) {
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

// Passos em ordem. setup: falhou, para tudo (os seguintes não fariam sentido).
// expect: { code, has: [RegExp], lacks: [string], file: { path, has: [RegExp] } }.
/** @returns {Array<Record<string, any>>} */
function buildSteps(ctx) {
  const node = process.execPath;
  const git = (title, args, extra = {}) => ({ title, cmd: 'git', args, setup: true, ...extra });
  const qg = (title, args, expect, extra = {}) => ({
    title,
    cmd: node,
    args: [QG, ...args],
    expect,
    ...extra,
  });
  const tmpLacks = [ctx.dir, ctx.dir.replace(/\\/g, '/')];
  return [
    git('git init -b main', ['init', '-q', '-b', 'main']),
    git('identidade do git (só neste repo)', ['config', 'user.name', 'qg-e2e']),
    git('e-mail do git (só neste repo)', ['config', 'user.email', 'qg-e2e@example.invalid']),
    git('commit da base', ['commit', '-q', '-m', 'chore: base'], {
      before: () => {
        writeFiles(ctx.dir, baseFiles());
        return ['add', '-A'];
      },
    }),
    qg(
      'qg init --yes (checkout do gate)',
      ['init', '--yes'],
      { code: 0, has: [/Quality Gate init/] },
      { setup: true },
    ),
    git('commit da instalação', ['commit', '-q', '-m', 'chore: qg init'], { before: () => ['add', '-A'] }),
    git(`branch ${BRANCH}`, ['checkout', '-q', '-b', BRANCH]),
    git('commit das mudanças (JS sem teste, .ts, token, prRules)', ['commit', '-q', '-m', 'feat: mudanças'], {
      before: () => {
        writeFiles(ctx.dir, branchFiles(ctx.token));
        const policy = path.join(ctx.dir, '.quality-gate', 'policy.json');
        fs.writeFileSync(policy, withPrRules(fs.readFileSync(policy, 'utf8')));
        return ['add', '-A'];
      },
    }),
    {
      title: 'testes com cobertura (node --test, LCOV)',
      cmd: node,
      args: TEST_ARGS,
      setup: true,
      before: () => fs.mkdirSync(path.join(ctx.dir, 'coverage'), { recursive: true }),
      expect: { code: 0, file: { path: 'coverage/lcov.info', has: [/SF:src[\\/]sum\.js/] } },
    },
    qg('qg coverage update lê o LCOV', ['coverage', 'update'], { code: 0, has: [/baseline\.json updated/] }),
    qg('qg doctor', ['doctor'], { code: 0, has: [/nada a corrigir/] }),
    qg('qg diff --base main', ['diff', '--base', 'main'], {
      code: 1,
      has: [/FAILED/, /coverage\/lcov\.info \(LCOV\)/, /src\/novo\.js/],
    }),
    qg('qg newcode --base main (sem eslint: pula e sai 0)', ['newcode', '--base', 'main'], {
      code: 0,
      has: [/eslint: pulado/],
    }),
    qg('qg secrets acha o token, com caminho relativo', ['secrets'], {
      code: 1,
      has: [/src\/config\.js:1/],
      lacks: [ctx.token, ...tmpLacks],
    }),
    qg('qg rules sem --base acha main', ['rules'], { code: 0, has: [/base main\)/, /WARN ts-sem-teste/] }),
    qg('qg testfirst --base main', ['testfirst', '--base', 'main'], {
      code: 0,
      has: [/Teste antes/, /src\/novo\.js: sem teste/],
    }),
    {
      title: 'dashboard-publish gera o HTML com Ferramentas',
      cmd: node,
      args: ['scripts/dashboard-publish.cjs', '--root', '.', '--out', '.quality-gate/reports/dashboard.html'],
      expect: {
        code: 0,
        file: {
          path: '.quality-gate/reports/dashboard.html',
          has: [/Ferramentas · último relatório/, /Segredos/, /Teste antes/],
        },
      },
    },
    qg(
      'QG_TUI_ONCE=1 qg dashboard',
      ['dashboard'],
      { code: 0, has: [/FERRAMENTAS/, /Regras de PR/] },
      { env: { QG_TUI_ONCE: '1' } },
    ),
    {
      title: 'painel em Ink (QG_TUI_ONCE=1)',
      cmd: node,
      args: ['scripts/dashboard-tui.mjs', '.'],
      env: { QG_TUI_ONCE: '1' },
      expect: { code: 0, has: [/FERRAMENTAS/] },
    },
  ];
}

// Confere um passo já rodado. result: { status, stdout, stderr, error }; readFile(caminho) ou null.
/**
 * @param {Record<string, any>} step
 * @param {Record<string, any>} result
 * @param {(file: string) => string | null} [readFile]
 */
function evaluateStep(step, result, readFile = () => null) {
  const expect = step.expect || { code: 0 };
  const out = `${result.stdout || ''}\n${result.stderr || ''}`;
  if (result.error) return { ok: false, reason: result.error.message };
  if (result.status !== expect.code) {
    const tail = out.trim().split(/\r?\n/).slice(-3).join(' | ');
    return { ok: false, reason: `saiu com ${result.status}, esperado ${expect.code}: ${tail}` };
  }
  for (const pattern of expect.has || []) {
    if (!pattern.test(out)) return { ok: false, reason: `saída sem ${pattern}` };
  }
  for (const text of expect.lacks || []) {
    if (text && out.includes(text))
      return { ok: false, reason: 'saída contém um texto proibido (token ou caminho absoluto)' };
  }
  if (expect.file) {
    const text = readFile(expect.file.path);
    if (text == null) return { ok: false, reason: `${expect.file.path} não foi gravado` };
    for (const pattern of expect.file.has || []) {
      if (!pattern.test(text)) return { ok: false, reason: `${expect.file.path} sem ${pattern}` };
    }
  }
  return { ok: true };
}

function formatChecklist(results) {
  const lines = results.map((r) => {
    const mark = r.ok ? 'OK  ' : 'FAIL';
    return `  ${mark} ${r.title} (${(r.ms / 1000).toFixed(1)} s)${r.ok ? '' : `\n       ${r.reason}`}`;
  });
  const ok = results.filter((r) => r.ok).length;
  return [...lines, '', `${ok}/${results.length} passos OK`].join('\n');
}

function runStep(step, ctx) {
  const started = Date.now();
  try {
    const extra = step.before?.();
    if (Array.isArray(extra)) {
      const add = spawnSync(step.cmd, extra, { cwd: ctx.dir, env: ctx.env, encoding: 'utf8' });
      if (add.status !== 0) throw new Error(`git ${extra.join(' ')}: ${add.stderr}`);
    }
  } catch (err) {
    return { title: step.title, ok: false, reason: err.message, ms: Date.now() - started };
  }
  const result = spawnSync(step.cmd, step.args, {
    cwd: ctx.dir,
    env: { ...ctx.env, ...step.env },
    encoding: 'utf8',
    timeout: STEP_TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024,
  });
  const readFile = (file) => {
    try {
      return fs.readFileSync(path.join(ctx.dir, file), 'utf8');
    } catch {
      return null;
    }
  };
  return { title: step.title, ...evaluateStep(step, result, readFile), ms: Date.now() - started };
}

function parseArgs(argv) {
  const args = { keep: false };
  for (const arg of argv) {
    if (arg === '--keep') args.keep = true;
    else throw new Error(`argumento desconhecido: ${arg} (uso: e2e-smoke.cjs [--keep])`);
  }
  return args;
}

// steps (testes): troca a lista de passos; os comandos continuam reais.
function main(argv = process.argv.slice(2), log = console.log, steps = buildSteps) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    log(err.message);
    return 2;
  }
  // realpath: no runner Windows o tmpdir vem em nome curto (RUNNER~1), e o git devolve o longo.
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'qg-e2e-')));
  const ctx = { dir, env: cleanEnv(), token: fakeGithubToken() };
  log(`Teste de ponta a ponta do quality gate (Node ${process.version}, ${process.platform})`);
  const results = [];
  for (const step of steps(ctx)) {
    const result = runStep(step, ctx);
    results.push(result);
    if (!result.ok && step.setup) break;
  }
  log(formatChecklist(results));
  if (args.keep) log(`pasta mantida: ${dir}`);
  else fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  return results.every((r) => r.ok) ? 0 : 1;
}

if (require.main === module) process.exitCode = main();

module.exports = {
  baseFiles,
  branchFiles,
  buildSteps,
  cleanEnv,
  evaluateStep,
  fakeGithubToken,
  formatChecklist,
  main,
  parseArgs,
  withPrRules,
};
