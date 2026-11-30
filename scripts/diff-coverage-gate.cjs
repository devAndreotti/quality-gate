#!/usr/bin/env node
// diff-coverage-gate.cjs — exige cobertura nas linhas novas de um PR.
//
// Uso (CI, em PR):  node scripts/diff-coverage-gate.cjs --base <sha-ou-ref> [--coverage <arquivo>]
// Cobertura:        LCOV ou Cobertura XML, detectado pelo conteúdo. Sem --coverage,
//                   lê todos os que existirem em DEFAULT_COVERAGE_FILES (projeto misto).
// Configuração:     .quality-gate/policy.json -> ci.diffCoverage
//                   { enabled, minPercentage, blockOnFailure }
//
// Falha fechada: sem relatório ou sem histórico git, o gate retorna erro (exit 1),
// e nunca passa em silêncio. Formato de cobertura desconhecido sai com 2.

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const {
  evaluateDiffCoverage,
  isGeneratedFile,
  mergeCoverageMaps,
  parseCoverageReport,
} = require('./lib/diff-coverage.cjs');
const { writeJson } = require('./lib/sarif.cjs');

const DEFAULT_COVERAGE_FILES = [
  'coverage/lcov.info',
  'coverage.xml',
  'coverage/coverage.xml',
  'coverage/cobertura-coverage.xml',
];

const DEFAULT_CONFIG = { enabled: false, minPercentage: 90, blockOnFailure: true };

function readConfig(policyPath) {
  if (!fs.existsSync(policyPath)) return { ...DEFAULT_CONFIG };
  const policy = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
  return { ...DEFAULT_CONFIG, ...((policy.ci && policy.ci.diffCoverage) || {}) };
}

function parseArgs(argv = process.argv.slice(2)) {
  const args = {
    root: process.cwd(),
    base: process.env.BASE_SHA || 'origin/main',
    coverage: [],
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base') args.base = argv[++i];
    else if (arg.startsWith('--base=')) args.base = arg.slice('--base='.length);
    else if (arg === '--coverage' || arg === '--lcov') args.coverage.push(argv[++i]);
    else if (/^--(?:coverage|lcov)=/.test(arg)) args.coverage.push(arg.slice(arg.indexOf('=') + 1));
    else if (arg === '--root') args.root = argv[++i];
    else if (arg === '--json') args.json = true;
    else if (arg === '--report') args.report = argv[++i];
  }
  return args;
}

/** @returns {Record<string, any>} */
function runDiffCoverageGate(options = {}) {
  const root = path.resolve(options.root || process.cwd());
  const policyPath = options.policyPath || path.join(root, '.quality-gate', 'policy.json');
  const config = options.config || readConfig(policyPath);

  if (!config.enabled) {
    return { status: 'skipped', reason: 'ci.diffCoverage.enabled = false' };
  }

  const exec = options.execFileSync || childProcess.execFileSync;

  let reports;
  if (options.lcovText !== undefined) {
    reports = [{ label: 'lcovText', text: options.lcovText }];
  } else {
    const explicit = [].concat(options.coverage || [], options.lcov || []);
    const candidates = (explicit.length ? explicit : DEFAULT_COVERAGE_FILES).map((file) =>
      path.resolve(root, file),
    );
    const found = candidates.filter((file) => fs.existsSync(file));
    // Explícito: todos têm que existir. Automático: basta um dos caminhos padrão.
    const missing =
      explicit.length || !found.length ? candidates.filter((file) => !found.includes(file)) : [];
    if (missing.length) {
      return {
        status: 'error',
        reason: `relatorio de cobertura nao encontrado (${missing.join(', ')}). Gere LCOV com: node --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination=coverage/lcov.info scripts/*.test.cjs; ou Cobertura com: pytest --cov --cov-report=xml:coverage/coverage.xml`,
      };
    }
    reports = found.map((file) => ({ label: file, text: fs.readFileSync(file, 'utf8') }));
  }

  let coverageMap;
  try {
    const parsed = reports.map((report) => parseCoverageReport(report.text, report.label));
    parsed.forEach((entry, i) => (reports[i].format = entry.format));
    coverageMap = mergeCoverageMaps(parsed.map((entry) => entry.map));
  } catch (err) {
    return { status: 'error', code: 2, reason: err.message };
  }

  let diffText = options.diffText;
  if (diffText === undefined) {
    try {
      diffText = exec('git', ['diff', '--unified=0', `${options.base || 'origin/main'}...HEAD`], {
        cwd: root,
        encoding: 'utf8',
        // O padrão de 1 MB estoura em PR que adiciona arquivo grande (ex.: bundle da TUI).
        maxBuffer: 256 * 1024 * 1024,
      });
    } catch (err) {
      return {
        status: 'error',
        reason: `git diff falhou contra ${options.base}: ${err.message.split('\n')[0]}. Em CI, use fetch-depth: 0.`,
      };
    }
  }

  const result = evaluateDiffCoverage({
    diffText,
    coverageMap,
    minDiffCoverage: config.minPercentage,
    include: config.include || [],
    isGenerated: (file) => isGeneratedFile(path.join(root, file)),
  });
  const blocking = config.blockOnFailure !== false;
  const status = result.passed ? 'passed' : blocking ? 'failed' : 'advisory';
  return {
    status,
    blocking,
    base: options.base,
    coverageFiles: reports.map((report) => report.label),
    coverageReports: reports.map((report) => ({
      file: path.isAbsolute(report.label)
        ? path.relative(root, report.label).replaceAll('\\', '/')
        : report.label,
      format: report.format,
    })),
    ...result,
  };
}

const LANGUAGES = { js: 'JS/TS', python: 'Python' };

function languageText(lang, stats) {
  return `${LANGUAGES[lang] || lang} ${stats.pct}% (${stats.coveredLines}/${stats.totalLines})`;
}

function formatReport(result) {
  if (result.status === 'skipped') return `Diff coverage: SKIPPED (${result.reason})`;
  if (result.status === 'error') return `Diff coverage: ERROR — ${result.reason}`;
  const lines = [
    `Diff coverage: ${result.status.toUpperCase()} — ${result.pct}% (${result.coveredLines}/${result.totalLines} linhas novas, minimo ${result.minDiffCoverage}%)`,
  ];
  const formats = { lcov: 'LCOV', cobertura: 'Cobertura' };
  const used = (result.coverageReports || []).map((r) => `${r.file} (${formats[r.format] || r.format})`);
  if (used.length) lines.push(`Relatórios: ${used.join(', ')}`);
  const langs = Object.entries(result.byLanguage || {});
  if (langs.length)
    lines.push(`Por linguagem: ${langs.map(([lang, s]) => languageText(lang, s)).join(' · ')}`);
  if (result.untestedFiles.length) {
    lines.push('Arquivos de producao alterados sem nenhum registro de cobertura:');
    for (const file of result.untestedFiles) lines.push(`  - ${file}`);
  }
  const misses = result.uncovered.filter((u) => u.status === 'uncovered');
  if (misses.length) {
    lines.push('Linhas novas nao cobertas:');
    for (const u of misses.slice(0, 50)) lines.push(`  - ${u.file}:${u.line}`);
    if (misses.length > 50) lines.push(`  ... e mais ${misses.length - 50}`);
  }
  if (result.status === 'advisory') lines.push('Modo advisory (blockOnFailure=false): não bloqueia o CI.');
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const result = runDiffCoverageGate(args);
  if (args.report) writeJson(args.report, result);
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else console.log(formatReport(result));
  const failed = result.status === 'error' || result.status === 'failed';
  process.exitCode = result.code || (failed ? 1 : 0);
}

if (require.main === module) main();

module.exports = {
  main,
  DEFAULT_CONFIG,
  DEFAULT_COVERAGE_FILES,
  formatReport,
  languageText,
  parseArgs,
  readConfig,
  runDiffCoverageGate,
};
