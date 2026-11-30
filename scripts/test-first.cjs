#!/usr/bin/env node
// test-first.cjs — o teste chegou antes do código? (spec 012, verificação independente)
//
// Lê os commits do PR (base..HEAD, sem merges) e, para cada arquivo de produção alterado, procura
// o teste correspondente (mesmo nome: x.cjs <-> x.test.cjs, lib-x.test.cjs, test_x.py, x_test.py).
// Veredito por arquivo: antes (teste num commit anterior), junto (mesmo commit), depois (o teste
// só chegou num commit posterior ao código) ou sem-teste (nenhum teste correspondente no PR).
// Só "depois" conta como violação: sem teste é assunto do diff coverage.
//
// Uso: node scripts/test-first.cjs [--base <ref>] [--json] [--report <arquivo>] [--root <dir>]
// Modo em policy.ci.testFirst: off (padrão; fora do qg pr), advisory (só avisa) ou block.
// Exit: 0 ok ou advisory; 1 block com teste depois do código; 2 uso errado, git ou policy inválida.

const { execFileSync } = require('node:child_process');
const path = require('node:path');

const { baseBranch } = require('./lib/base-branch.cjs');
const { isGatedSource } = require('./lib/diff-coverage.cjs');
const { TEST_FIRST_MODES, readProjectPolicy } = require('./lib/policy.cjs');
const { writeJson } = require('./lib/sarif.cjs');
const { localFallback } = require('./pr-rules.cjs');

const MAX_BUFFER = 64 * 1024 * 1024;
const TEST_FILE =
  /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[^/.]+$|(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$/;
const USAGE = 'Uso: node scripts/test-first.cjs [--base <ref>] [--json] [--report <arquivo>] [--root <dir>]';

const isTestFile = (file) => TEST_FILE.test(file);
const isProductionFile = (file) => isGatedSource(file) && !isTestFile(file);

// Nome sem pasta e sem extensões: scripts/lib/x.cjs -> x; x.test.cjs -> x; test_x.py -> x.
function stem(file) {
  const name = path.posix.basename(file);
  const py = name.match(/^test_(.+)\.py$/) || name.match(/^(.+)_test\.py$/);
  if (py) return py[1];
  return name.replace(/\.(?:test|spec)\.[^.]+$/, '').replace(/\..*$/, '');
}

// O teste x.test.cjs ou lib-x.test.cjs (convenção deste repo para scripts/lib) cobre x.cjs.
function testMatches(testFile, productionFile) {
  const test = stem(testFile);
  const prod = stem(productionFile);
  return test === prod || test.endsWith(`-${prod}`) || test.endsWith(`_${prod}`);
}

// Saída de `git log --reverse --no-merges --name-only --format=%x00%H%x09%s` -> [{ sha, subject, files }].
function parseCommitLog(text) {
  return String(text || '')
    .split('\0')
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const [head, ...rest] = chunk.split(/\r?\n/);
      const [sha, ...subject] = head.split('\t');
      return {
        sha,
        subject: subject.join('\t'),
        files: rest.map((line) => line.trim().replace(/\\/g, '/')).filter(Boolean),
      };
    });
}

// commits em ordem (do mais antigo ao mais novo) -> veredito por arquivo de produção.
function analyzeCommits(commits) {
  const firstTouch = new Map();
  const testTouches = [];
  commits.forEach((commit, index) => {
    for (const file of commit.files) {
      if (isTestFile(file)) testTouches.push({ file, index });
      else if (isProductionFile(file) && !firstTouch.has(file)) firstTouch.set(file, index);
    }
  });
  const files = [];
  for (const [file, codeIndex] of firstTouch) {
    const tests = testTouches.filter((touch) => testMatches(touch.file, file));
    const entry = { file, codeCommit: commits[codeIndex].sha, tests: [...new Set(tests.map((t) => t.file))] };
    if (!tests.length) {
      files.push({ ...entry, verdict: 'sem-teste' });
      continue;
    }
    const first = tests.reduce((best, touch) => (touch.index < best.index ? touch : best));
    let verdict = 'junto';
    if (first.index < codeIndex) verdict = 'antes';
    else if (first.index > codeIndex) verdict = 'depois';
    files.push({ ...entry, verdict, testCommit: commits[first.index].sha });
  }
  const counts = { antes: 0, junto: 0, depois: 0, 'sem-teste': 0 };
  for (const entry of files) counts[entry.verdict] += 1;
  return { files, counts };
}

// Modo da policy (ci.testFirst). Sem policy ou sem a chave: off. Valor inválido: exceção (exit 2).
function readTestFirstMode(root, readFile) {
  const mode = readProjectPolicy(root, readFile)?.ci?.testFirst ?? 'off';
  if (!TEST_FIRST_MODES.includes(mode)) {
    throw new Error(`ci.testFirst precisa ser off, advisory ou block (veio ${JSON.stringify(mode)})`);
  }
  return mode;
}

/** @param {{ commits: any[], mode: string, base?: string }} input */
function evaluate({ commits, mode, base }) {
  const { files, counts } = analyzeCommits(commits);
  const summary = {
    mode,
    base,
    commits: commits.map(({ sha, subject }) => ({ sha, subject })),
    files,
    counts,
  };
  if (!files.length) {
    return { ...summary, status: 'skipped', reason: 'nenhum código de produção alterado', exitCode: 0 };
  }
  if (!counts.depois) return { ...summary, status: 'passed', exitCode: 0 };
  const block = mode === 'block';
  return { ...summary, status: block ? 'failed' : 'warned', exitCode: block ? 1 : 0 };
}

const short = (sha) => String(sha || '').slice(0, 7);

function formatText(result) {
  const head = `Teste antes do código: ${result.status.toUpperCase()} (base ${result.base}, ${result.commits.length} commit(s), ${result.mode})`;
  if (result.status === 'skipped') return `${head}\n  ${result.reason}`;
  const c = result.counts;
  const lines = [
    head,
    `  antes ${c.antes} · junto ${c.junto} · depois ${c.depois} · sem teste ${c['sem-teste']}`,
  ];
  for (const f of result.files) {
    if (f.verdict === 'depois') {
      lines.push(
        `  ▲ ${f.file}: teste depois do código (código em ${short(f.codeCommit)}, ${f.tests[0]} só em ${short(f.testCommit)})`,
      );
    } else if (f.verdict === 'sem-teste') {
      lines.push(`  - ${f.file}: sem teste no PR`);
    }
  }
  if (c.depois) lines.push('  Regra: os testes vão num commit antes do código (escritos a partir da spec).');
  return lines.join('\n');
}

function parseArgs(argv) {
  const args = { base: null, json: false, report: null, root: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (['--base', '--report', '--root'].includes(arg)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} exige um valor`);
      args[arg.slice(2)] = value;
    } else if (arg === '--json') {
      args.json = true;
    } else {
      throw new Error(`argumento desconhecido: ${arg}`);
    }
  }
  return args;
}

function gitLog(root, base, exec = execFileSync) {
  return exec(
    'git',
    ['log', '--reverse', '--no-merges', '--name-only', '--format=%x00%H%x09%s', `${base}..HEAD`],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_BUFFER },
  );
}

function runCli(argv, io = {}) {
  const { exec = execFileSync, stdout = console.log, stderr = console.error, env = process.env } = io;
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    stderr(`${err.message}\n${USAGE}`);
    return 2;
  }
  const root = path.resolve(args.root);
  try {
    const mode = readTestFirstMode(root, io.readFile);
    const base = args.base || env.BASE_SHA || localFallback(exec, root, `origin/${baseBranch(root)}`);
    let log;
    try {
      log = gitLog(root, base, exec);
    } catch (err) {
      throw new Error(
        `git log falhou contra ${base}: ${String(err.message).split('\n')[0]}. Em CI, use fetch-depth: 0.`,
        {
          cause: err,
        },
      );
    }
    const result = evaluate({ commits: parseCommitLog(log), mode, base });
    if (args.report) writeJson(path.resolve(root, args.report), result);
    stdout(args.json ? JSON.stringify(result, null, 2) : formatText(result));
    return result.exitCode;
  } catch (err) {
    const result = { status: 'error', reason: err.message, exitCode: 2 };
    if (args.report) writeJson(path.resolve(root, args.report), result);
    stderr(`test-first: ERRO — ${err.message}`);
    return 2;
  }
}

if (require.main === module) process.exitCode = runCli(process.argv.slice(2));

module.exports = {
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
};
