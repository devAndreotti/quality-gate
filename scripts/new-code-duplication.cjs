#!/usr/bin/env node
// new-code-duplication.cjs — reporta só os clones do jscpd que envolvem linhas adicionadas pelo PR.
//
// Uso:  node scripts/new-code-duplication.cjs --base origin/main [--report <jscpd-report.json>] [--json] [--strict]
//
// Sem --report, roda o jscpd do projeto (node_modules) com o reporter JSON e grava o relatório em
// .quality-gate/reports/jscpd/. Sem jscpd instalado: avisa e sai com 0.
// Modo em .quality-gate/policy.json -> ci.newCodeFindings (o mesmo do lint do código novo):
// advisory (padrão) sai com 0; block (ou --strict) sai com 1 se algum clone tocar linha nova.
// Erro de uso, de git ou do jscpd: sai com 2.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { parseAddedLines } = require('./lib/diff-coverage.cjs');
const { gitOutput, MAX_BUFFER, readNewCodeMode, toRepoPath, UsageError } = require('./new-code-findings.cjs');

const DEFAULT_BASE = 'origin/main';
const REPORT_DIR = path.join('.quality-gate', 'reports', 'jscpd');
const USAGE =
  'Uso: node scripts/new-code-duplication.cjs [--base <ref>] [--report <jscpd-report.json>] [--json] [--strict]';

function takeValue(argv, i, flag, example) {
  const value = argv[i];
  if (!value || value.startsWith('--')) throw new UsageError(`${flag} exige ${example}`);
  return value;
}

function parseArgs(argv) {
  const args = { base: DEFAULT_BASE, report: null, json: false, strict: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base') args.base = takeValue(argv, ++i, '--base', 'um ref (ex.: origin/main)');
    else if (arg.startsWith('--base=')) args.base = takeValue([arg.slice(7)], 0, '--base=', 'um ref');
    else if (arg === '--report') args.report = takeValue(argv, ++i, '--report', 'o caminho do JSON do jscpd');
    else if (arg.startsWith('--report='))
      args.report = takeValue([arg.slice(9)], 0, '--report=', 'um caminho');
    else if (arg === '--json') args.json = true;
    else if (arg === '--strict') args.strict = true;
    else throw new UsageError(`argumento desconhecido: ${arg}`);
  }
  return args;
}

// Bin do jscpd instalado no projeto (sem npx: roda igual no Windows e no Linux). null se ausente.
function resolveJscpdBin(root) {
  let pkgPath;
  try {
    pkgPath = require.resolve('jscpd/package.json', { paths: [root] });
  } catch {
    return null;
  }
  const { bin } = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const rel = typeof bin === 'string' ? bin : bin?.jscpd;
  return rel ? path.join(path.dirname(pkgPath), rel) : null;
}

function sideOf(location, root) {
  return {
    file: toRepoPath(String(location?.name || ''), root).replace(/^\.\//, ''),
    start: location?.startLoc?.line ?? location?.start,
    end: location?.endLoc?.line ?? location?.end,
  };
}

function countAdded(side, addedLinesByFile) {
  const lines = addedLinesByFile.get(side.file);
  if (!lines) return 0;
  let count = 0;
  for (const line of lines.keys()) if (line >= side.start && line <= side.end) count++;
  return count;
}

// Lógica pura: relatório JSON do jscpd + retorno de parseAddedLines. Um clone é "novo" quando
// qualquer um dos dois trechos cruza uma linha adicionada.
function filterClonesToAddedLines(report, addedLinesByFile, { root = process.cwd() } = {}) {
  const clones = [];
  let ignoredOld = 0;
  for (const dup of report?.duplicates || []) {
    const first = sideOf(dup.firstFile, root);
    const second = sideOf(dup.secondFile, root);
    const newLines = countAdded(first, addedLinesByFile) + countAdded(second, addedLinesByFile);
    if (newLines === 0) {
      ignoredOld++;
      continue;
    }
    clones.push({ format: dup.format, lines: dup.lines, tokens: dup.tokens, first, second, newLines });
  }
  return { clones, ignoredOld };
}

function firstLine(text) {
  return (
    String(text || '')
      .split(/\r?\n/)
      .find((line) => line.trim()) || 'sem saída em stderr'
  );
}

function readReport(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`relatório do jscpd ilegível (${file}): ${err.message}`, { cause: err });
  }
}

// O exit code do jscpd não serve (sai 1 quando passa do threshold): vale o relatório gerado.
function runJscpd(spawn, root, bin) {
  const outDir = path.join(root, REPORT_DIR);
  const reportFile = path.join(outDir, 'jscpd-report.json');
  fs.rmSync(reportFile, { force: true });
  const config = path.join(root, '.jscpd.json');
  const args = [bin];
  if (fs.existsSync(config)) args.push('--config', config);
  args.push('--reporters', 'json', '--output', outDir, '--threshold', '100', '.');
  const proc = spawn(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (proc.error) throw new Error(`jscpd não pôde rodar: ${proc.error.message}`);
  if (!fs.existsSync(reportFile)) {
    throw new Error(`jscpd não gerou relatório (exit ${proc.status}): ${firstLine(proc.stderr)}`);
  }
  return readReport(reportFile);
}

function formatText(result, { base, block }) {
  if (result.skipped) return `Duplicação no código novo: pulado (${result.skipped}).`;
  const lines = [`Clones novos (envolvendo linhas adicionadas contra ${base}): ${result.clones.length}`];
  for (const c of result.clones) {
    lines.push(
      `  ${c.first.file}:${c.first.start}-${c.first.end} <-> ${c.second.file}:${c.second.start}-${c.second.end} (${c.lines} linhas)`,
    );
  }
  lines.push(`Clones antigos ignorados: ${result.ignoredOld}`);
  if (result.clones.length > 0 && !block) {
    lines.push(
      'Modo advisory: não bloqueia o PR (ci.newCodeFindings: "block" na policy, ou --strict, sai com 1).',
    );
  }
  return lines.join('\n');
}

function collect(args, { root, spawn, resolveBin, stderr }) {
  const added = parseAddedLines(gitOutput(spawn, root, ['diff', '--unified=0', `${args.base}...HEAD`]));
  if (added.size === 0)
    return { skipped: 'Nenhuma linha adicionada contra a base', clones: [], ignoredOld: 0 };
  let report;
  if (args.report) {
    report = readReport(path.resolve(root, args.report));
  } else {
    const bin = resolveBin(root);
    if (!bin) {
      stderr('Aviso: jscpd não encontrado em node_modules; duplicação do código novo não verificada.');
      return { skipped: 'jscpd ausente no projeto', clones: [], ignoredOld: 0 };
    }
    report = runJscpd(spawn, root, bin);
  }
  return filterClonesToAddedLines(report, added, { root });
}

function runCli(argv, io = {}) {
  const {
    spawn = spawnSync,
    root = process.cwd(),
    readFile,
    resolveBin = resolveJscpdBin,
    stdout = (text) => console.log(text),
    stderr = (text) => console.error(text),
  } = io;
  try {
    const args = parseArgs(argv);
    const mode = args.strict ? 'block' : readNewCodeMode(root, { readFile });
    const block = mode === 'block';
    const result = collect(args, { root, spawn, resolveBin, stderr });
    const exitCode = block && result.clones.length > 0 ? 1 : 0;
    stdout(
      args.json
        ? JSON.stringify({ base: args.base, ...result, mode, exitCode }, null, 2)
        : formatText(result, { base: args.base, block }),
    );
    return exitCode;
  } catch (err) {
    stderr(
      err instanceof UsageError ? `${err.message}\n${USAGE}` : `new-code-duplication: ERRO — ${err.message}`,
    );
    return 2;
  }
}

if (require.main === module) process.exitCode = runCli(process.argv.slice(2));

module.exports = { filterClonesToAddedLines, formatText, parseArgs, resolveJscpdBin, runCli };
