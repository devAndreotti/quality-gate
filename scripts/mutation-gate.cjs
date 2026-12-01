#!/usr/bin/env node
// mutation-gate.cjs — score de mutação do código novo, a partir do relatório JSON do Stryker
// (mutation-testing-report-schema). Não roda o Stryker: só lê o relatório e decide (spec 012).
//
// Uso: node scripts/mutation-gate.cjs [--report reports/mutation/mutation.json] [--base <ref>]
//        [--min-score <0-100>] [--mode advisory|block] [--json] [--root <dir>]
// Com --base, conta só os mutantes que começam numa linha adicionada contra a base (git diff).
// Score = (Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage), como o Stryker.
// Padrões em policy.ci.mutation: { mode: "advisory", minScore: 60 }; as flags têm precedência.
// Exit: 0 passou, advisory ou sem mutante no código novo; 1 block abaixo do mínimo;
//       2 uso errado, relatório ilegível ou git falhou.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { parseAddedLines } = require('./lib/diff-coverage.cjs');
const { MUTATION_DEFAULTS, MUTATION_MODES, readProjectPolicy } = require('./lib/policy.cjs');

const DEFAULT_REPORT = 'reports/mutation/mutation.json';
const DETECTED = ['Killed', 'Timeout'];
const UNDETECTED = ['Survived', 'NoCoverage'];
const MAX_SURVIVORS = 20;
const MAX_BUFFER = 64 * 1024 * 1024;
const USAGE =
  'Uso: node scripts/mutation-gate.cjs [--report <arquivo>] [--base <ref>] [--min-score <0-100>] [--mode advisory|block] [--json] [--root <dir>]';

const slash = (file) => String(file).replace(/\\/g, '/').replace(/^\.\//, '');

// Caminho do relatório (relativo à pasta do Stryker) casa com o do diff (relativo à raiz do repo).
function samePath(diffFile, reportFile) {
  return diffFile === reportFile || diffFile.endsWith(`/${reportFile}`);
}

// relatório -> [{ file, line, status, mutatorName }]; addedLines (Map do parseAddedLines) filtra.
function collectMutants(report, addedLines = null) {
  if (!report || typeof report.files !== 'object')
    throw new Error('relatório sem "files" (não é JSON do Stryker)');
  const out = [];
  for (const [rawFile, entry] of Object.entries(report.files)) {
    const file = slash(rawFile);
    let lines = null;
    if (addedLines) {
      const match = [...addedLines.keys()].find((diffFile) => samePath(diffFile, file));
      if (!match) continue;
      lines = addedLines.get(match);
    }
    for (const mutant of entry.mutants || []) {
      const line = mutant.location?.start?.line;
      if (lines && !lines.has(line)) continue;
      out.push({ file, line, status: mutant.status, mutatorName: mutant.mutatorName });
    }
  }
  return out;
}

function score(mutants) {
  const detected = mutants.filter((m) => DETECTED.includes(m.status)).length;
  const undetected = mutants.filter((m) => UNDETECTED.includes(m.status)).length;
  const valid = detected + undetected;
  return { detected, undetected, valid, pct: valid ? Math.round((detected / valid) * 1000) / 10 : null };
}

/** @param {{ mutants: any[], mode: string, minScore: number, base?: string | null }} input */
function evaluate({ mutants, mode, minScore, base }) {
  const s = score(mutants);
  const survivors = mutants.filter((m) => UNDETECTED.includes(m.status));
  const result = { mode, minScore, base: base || null, ...s, survivors: survivors.slice(0, MAX_SURVIVORS) };
  if (!s.valid)
    return { ...result, status: 'skipped', reason: 'nenhum mutante válido no código novo', exitCode: 0 };
  if (s.pct >= minScore) return { ...result, status: 'passed', exitCode: 0 };
  const block = mode === 'block';
  return { ...result, status: block ? 'failed' : 'advisory', exitCode: block ? 1 : 0 };
}

function formatText(result) {
  const scope = result.base ? `código novo contra ${result.base}` : 'relatório inteiro';
  if (result.status === 'skipped') return `Mutação (${scope}): SKIPPED — ${result.reason}`;
  const lines = [
    `Mutação (${scope}): ${result.status.toUpperCase()} — ${result.pct}% (${result.detected}/${result.valid} mutantes mortos, mínimo ${result.minScore}%, ${result.mode})`,
  ];
  for (const m of result.survivors)
    lines.push(`  sobreviveu: ${m.file}:${m.line} ${m.mutatorName || ''} (${m.status})`.trimEnd());
  if (result.undetected > result.survivors.length) {
    lines.push(`  ... e mais ${result.undetected - result.survivors.length}`);
  }
  return lines.join('\n');
}

// Ratchet (spec 013, US3): score de todos os mutantes de cada arquivo, como o Stryker, em 2 casas.
function fileScores(report) {
  const byFile = {};
  for (const m of collectMutants(report)) (byFile[m.file] ||= []).push(m);
  const out = {};
  for (const [file, mutants] of Object.entries(byFile)) {
    const s = score(mutants);
    if (s.valid) out[file] = Math.round((s.detected / s.valid) * 10000) / 100;
  }
  return out;
}

function compareBaseline(scores, baseline, tolerance = 0.5) {
  const regressions = [];
  const improved = [];
  for (const [file, value] of Object.entries(scores)) {
    const entry = baseline[file];
    if (!entry) continue;
    const row = { file, score: value, baseline: entry.score };
    if (value < entry.score - tolerance) regressions.push(row);
    else if (value > entry.score) improved.push(row);
  }
  return { regressions, improved };
}

function updateBaseline(baseline, scores) {
  return Object.fromEntries(
    Object.entries(baseline).map(([file, entry]) => [
      file,
      file in scores ? { ...entry, score: scores[file] } : entry,
    ]),
  );
}

function formatBaseline(check, mode) {
  const lines = [];
  for (const r of check.regressions)
    lines.push(`  ▼ ${r.file}: ${r.score}% abaixo do baseline ${r.baseline}% (${mode})`);
  for (const r of check.improved)
    lines.push(`  ▲ ${r.file}: ${r.score}% acima do baseline ${r.baseline}% — rode --update-baseline`);
  const head = check.regressions.length ? 'REGREDIU' : 'OK';
  return [`Ratchet de mutação: ${head}`, ...lines].join('\n');
}

// policy.ci.mutation com os padrões; valor inválido vira exceção (exit 2).
function readMutationPolicy(root, readFile) {
  const config = { ...MUTATION_DEFAULTS, ...readProjectPolicy(root, readFile)?.ci?.mutation };
  if (!MUTATION_MODES.includes(config.mode))
    throw new Error('ci.mutation.mode precisa ser advisory ou block');
  return config;
}

function parseArgs(argv) {
  const args = {
    report: DEFAULT_REPORT,
    base: null,
    minScore: null,
    mode: null,
    json: false,
    root: process.cwd(),
    baseline: null,
    updateBaseline: false,
  };
  const keys = {
    '--report': 'report',
    '--base': 'base',
    '--min-score': 'minScore',
    '--mode': 'mode',
    '--root': 'root',
    '--baseline': 'baseline',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') {
      args.json = true;
      continue;
    }
    if (arg === '--update-baseline') {
      args.updateBaseline = true;
      continue;
    }
    if (!keys[arg]) throw new Error(`argumento desconhecido: ${arg}`);
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw new Error(`${arg} exige um valor`);
    args[keys[arg]] = value;
  }
  if (args.updateBaseline && !args.baseline) throw new Error('--update-baseline exige --baseline');
  if (args.mode && !MUTATION_MODES.includes(args.mode))
    throw new Error('--mode precisa ser advisory ou block');
  if (args.minScore != null) {
    const value = Number(args.minScore);
    if (!Number.isFinite(value) || value < 0 || value > 100)
      throw new Error('--min-score precisa ser de 0 a 100');
    args.minScore = value;
  }
  return args;
}

function runCli(argv, io = {}) {
  const {
    exec = execFileSync,
    readFile = fs.readFileSync,
    stdout = console.log,
    stderr = console.error,
  } = io;
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    stderr(`${err.message}\n${USAGE}`);
    return 2;
  }
  try {
    const root = path.resolve(args.root);
    const policy = readMutationPolicy(root, readFile);
    let report;
    try {
      report = JSON.parse(readFile(path.resolve(root, args.report), 'utf8'));
    } catch (err) {
      throw new Error(`relatório do Stryker ilegível (${args.report}): ${err.message}`, { cause: err });
    }
    const mode = args.mode || policy.mode;
    if (args.baseline) {
      const baselinePath = path.resolve(root, args.baseline);
      const baseline = JSON.parse(readFile(baselinePath, 'utf8'));
      const scores = fileScores(report);
      if (args.updateBaseline) {
        fs.writeFileSync(baselinePath, `${JSON.stringify(updateBaseline(baseline, scores), null, 2)}\n`);
        stdout(`Ratchet de mutação: baseline atualizado em ${args.baseline}`);
        return 0;
      }
      const check = compareBaseline(scores, baseline);
      stdout(formatBaseline(check, mode));
      const ratchetExit = check.regressions.length && mode === 'block' ? 1 : 0;
      // Sem --base (push na main), só o ratchet decide: o mínimo vale para o código novo.
      if (!args.base) return ratchetExit;
      const code = runNewCode(args, root, report, mode, policy, exec, stdout);
      return Math.max(code, ratchetExit);
    }
    return runNewCode(args, root, report, mode, policy, exec, stdout);
  } catch (err) {
    stderr(`mutation-gate: ERRO — ${err.message}`);
    return 2;
  }
}

function runNewCode(args, root, report, mode, policy, exec, stdout) {
  {
    let added = null;
    if (args.base) {
      const diff = exec('git', ['diff', '--unified=0', '--no-color', `${args.base}...HEAD`], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: MAX_BUFFER,
      });
      added = parseAddedLines(diff);
    }
    const result = evaluate({
      mutants: collectMutants(report, added),
      mode,
      minScore: args.minScore ?? policy.minScore,
      base: args.base,
    });
    stdout(args.json ? JSON.stringify(result, null, 2) : formatText(result));
    return result.exitCode;
  }
}

if (require.main === module) process.exitCode = runCli(process.argv.slice(2));

module.exports = {
  collectMutants,
  compareBaseline,
  evaluate,
  fileScores,
  updateBaseline,
  formatText,
  parseArgs,
  readMutationPolicy,
  runCli,
  score,
};
