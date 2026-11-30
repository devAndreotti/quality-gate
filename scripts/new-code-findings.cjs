#!/usr/bin/env node
// new-code-findings.cjs — reporta só achados de lint nas linhas que o PR adicionou.
//
// Uso (CI, em PR):  node scripts/new-code-findings.cjs --base origin/main [--sarif <arquivo>]... [--json] [--report <arquivo>] [--strict]
//
// Ferramentas:
//   eslint  .js .cjs .mjs .jsx .ts .tsx .mts .cts alterados (a config do projeto decide o que é lintado).
//   ruff    .py alterados, se o projeto tiver ruff (.venv/venv, inclusive o do uv; ou PATH com pyproject/ruff.toml). Sem ruff: pula com aviso.
//   SARIF   --sarif <arquivo> (repetível): results de qualquer ferramenta (Semgrep, CodeQL, golangci-lint...).
//
// Modo em .quality-gate/policy.json -> ci.newCodeFindings: "advisory" (padrão) ou "block".
// advisory: lista os achados novos e sai com 0. block (ou --strict): sai com 1 se houver achado novo.
// Erro de uso, de git, do eslint/ruff ou SARIF ilegível: sai com 2. Falha de ferramenta nunca vira "zero achados".

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { resolveEslintBin } = require('./check-syntax.cjs');
const { parseAddedLines } = require('./lib/diff-coverage.cjs');
const { readSarifFindings, writeJson } = require('./lib/sarif.cjs');

const DEFAULT_BASE = 'origin/main';
const ESLINT_FILE_PATTERN = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const PYTHON_FILE_PATTERN = /\.py$/;
const EXCLUDED_PATH_PATTERN = /(?:^|\/)(?:node_modules|coverage|\.semgrep)\//;
const MAX_BUFFER = 64 * 1024 * 1024;
const NEW_CODE_MODES = ['advisory', 'block'];
const RUFF_ARGS = ['check', '--output-format', 'json', '--no-fix', '--force-exclude'];
const VENV_RUFF = ['.venv/bin/ruff', '.venv/Scripts/ruff.exe', 'venv/bin/ruff', 'venv/Scripts/ruff.exe'];

class UsageError extends Error {}

function parseArgs(argv) {
  const args = { base: DEFAULT_BASE, json: false, strict: false, sarif: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base' || arg === '--sarif' || arg === '--report') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new UsageError(`${arg} exige um valor`);
      if (arg === '--base') args.base = value;
      else if (arg === '--report') args.report = value;
      else args.sarif.push(value);
    } else if (arg.startsWith('--base=')) {
      args.base = arg.slice('--base='.length);
      if (!args.base) throw new UsageError('--base= exige um ref (ex.: origin/main)');
    } else if (arg.startsWith('--sarif=')) {
      const value = arg.slice('--sarif='.length);
      if (!value) throw new UsageError('--sarif= exige um arquivo');
      args.sarif.push(value);
    } else if (arg === '--json') {
      args.json = true;
    } else if (arg === '--strict') {
      args.strict = true;
    } else {
      throw new UsageError(`argumento desconhecido: ${arg}`);
    }
  }
  return args;
}

// Lê ci.newCodeFindings da policy do projeto. Sem policy ou sem a chave: advisory.
// Valor inválido ou JSON quebrado viram exceção (exit 2): config errada nunca vira "advisory".
/**
 * @param {string} root
 * @param {{ readFile?: Function }} [deps]
 */
function readNewCodeMode(root, { readFile = fs.readFileSync } = {}) {
  const policyPath = path.join(root, '.quality-gate', 'policy.json');
  let text;
  try {
    text = readFile(policyPath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return 'advisory';
    throw err;
  }
  let policy;
  try {
    policy = JSON.parse(text);
  } catch (err) {
    throw new Error(`.quality-gate/policy.json inválida: ${err.message}`, { cause: err });
  }
  const mode = policy?.ci?.newCodeFindings ?? 'advisory';
  if (!NEW_CODE_MODES.includes(mode)) {
    throw new Error(`ci.newCodeFindings precisa ser "advisory" ou "block" (veio ${JSON.stringify(mode)})`);
  }
  return mode;
}

function selectFiles(names) {
  const kept = names.filter((name) => !EXCLUDED_PATH_PATTERN.test(name));
  return {
    eslint: kept.filter((name) => ESLINT_FILE_PATTERN.test(name)),
    python: kept.filter((name) => PYTHON_FILE_PATTERN.test(name)),
  };
}

function firstLine(text) {
  return (
    String(text || '')
      .split(/\r?\n/)
      .find((line) => line.trim()) || 'sem saída em stderr'
  );
}

function run(spawn, root, command, args) {
  const proc = spawn(command, args, { cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (proc.error) throw new Error(`${command} não pôde rodar: ${proc.error.message}`);
  return proc;
}

function gitOutput(spawn, root, args) {
  const proc = run(spawn, root, 'git', args);
  if (proc.status !== 0) {
    throw new Error(`git ${args.join(' ')} falhou: ${firstLine(proc.stderr)}. Em CI, use fetch-depth: 0.`);
  }
  return proc.stdout;
}

function parseJsonArray(proc, tool) {
  let results;
  try {
    results = JSON.parse(proc.stdout);
  } catch {
    throw new Error(`${tool} não produziu JSON: ${firstLine(proc.stderr)}`);
  }
  if (!Array.isArray(results)) throw new Error(`${tool} produziu JSON inesperado (esperado array)`);
  return results;
}

// Roda o eslint com saída JSON. Exit 1 do eslint significa "há achados" (não é erro);
// exit 2 (ou qualquer outro) é erro de execução/configuração e vira exceção.
// Com o eslint do projeto instalado, roda o bin dele com o node atual: no Windows `npx` é `npx.cmd`
// e o spawn sem shell dá ENOENT. Sem eslint local, `npx --no-install` dá o erro de sempre.
function runEslint(spawn, root, files, resolveBin = (dir) => resolveEslintBin(dir, [dir])) {
  const bin = resolveBin(root);
  const proc = bin
    ? run(spawn, root, process.execPath, [bin, '-f', 'json', ...files])
    : run(spawn, root, 'npx', ['--no-install', 'eslint', '-f', 'json', ...files]);
  if (proc.status !== 0 && proc.status !== 1) {
    throw new Error(`eslint falhou (exit ${proc.status}): ${firstLine(proc.stderr)}`);
  }
  return parseJsonArray(proc, 'eslint');
}

function fileExists(file) {
  return fs.existsSync(file);
}

function ruffConfigured(root, { readFile, exists }) {
  if (exists(path.join(root, 'ruff.toml')) || exists(path.join(root, '.ruff.toml'))) return true;
  try {
    return /\bruff\b/.test(readFile(path.join(root, 'pyproject.toml'), 'utf8'));
  } catch {
    return false;
  }
}

// Candidatos, em ordem: ruff do venv do projeto (o `.venv` do uv entra aqui); com o ruff configurado no
// projeto, o `ruff` do PATH (inclusive `uv tool install ruff`). Sem `uv run` de propósito: ele cria `.venv`
// no projeto como efeito colateral. Sem config, ruff global fica de fora: as regras padrão não são as do projeto.
function ruffCandidates(root, deps) {
  const candidates = VENV_RUFF.map((rel) => path.join(root, rel)).filter((bin) => deps.exists(bin));
  if (ruffConfigured(root, deps)) {
    candidates.push('ruff');
  }
  return candidates;
}

// Exit 0/1 do ruff = ok (1 = há achados). Binário ausente (ENOENT) passa para o próximo candidato;
// nenhum candidato = pulado com aviso. Outro exit = erro.
/**
 * @returns {{ status: 'ok', results: any[] } | { status: 'skipped', reason: string }}
 */
function runRuff(spawn, root, files, { readFile = fs.readFileSync, exists = fileExists } = {}) {
  const candidates = ruffCandidates(root, { readFile, exists });
  if (candidates.length === 0) {
    return {
      status: 'skipped',
      reason: 'ruff não encontrado (sem venv com ruff nem ruff no pyproject/ruff.toml)',
    };
  }
  for (const command of candidates) {
    const proc = spawn(command, [...RUFF_ARGS, ...files], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
    });
    if (proc.error?.code === 'ENOENT') continue;
    if (proc.error) throw new Error(`${command} não pôde rodar: ${proc.error.message}`);
    if (proc.status !== 0 && proc.status !== 1) {
      throw new Error(`ruff falhou (exit ${proc.status}): ${firstLine(proc.stderr)}`);
    }
    return { status: 'ok', results: parseJsonArray(proc, 'ruff') };
  }
  return { status: 'skipped', reason: 'ruff configurado no projeto, mas não instalado (nem .venv nem PATH)' };
}

// Caminho relativo à raiz do repo, com "/". Sem path.relative de propósito: um caminho do Windows
// (C:\repo\a.ts) tem que funcionar no Linux e vice-versa. A raiz é comparada sem diferenciar maiúsculas.
function toRepoPath(filePath, root) {
  const file = String(filePath || '').replace(/\\/g, '/');
  const prefix = `${String(root).replace(/\\/g, '/').replace(/\/+$/, '')}/`;
  const relative = file.toLowerCase().startsWith(prefix.toLowerCase()) ? file.slice(prefix.length) : file;
  return relative.replace(/^\.\//, '');
}

// Resultados do eslint -> itens. Mensagens sem linha (ex.: "File ignored") não são achados:
// vão para notAnalyzedFiles, para ficarem visíveis no relatório.
function eslintToItems(eslintResults, root) {
  const items = [];
  const notAnalyzedFiles = [];
  for (const result of eslintResults) {
    const file = toRepoPath(result.filePath, root);
    for (const msg of result.messages || []) {
      if (typeof msg.line !== 'number') notAnalyzedFiles.push(file);
      else
        items.push({
          tool: 'eslint',
          file,
          line: msg.line,
          column: msg.column,
          ruleId: msg.ruleId ?? null,
          message: msg.message,
        });
    }
  }
  return { items, notAnalyzedFiles };
}

// Saída `ruff check --output-format json`: [{ code, message, filename, location: { row, column } }].
// code null = erro de sintaxe (vira "fatal", como o parsing error do eslint).
function ruffToItems(ruffResults, root) {
  return ruffResults.map((r) => ({
    tool: 'ruff',
    file: toRepoPath(r.filename, root),
    line: r.location?.row,
    column: r.location?.column,
    ruleId: r.code ?? null,
    message: r.message,
  }));
}

// Lógica pura: addedLinesByFile é o retorno de parseAddedLines (Map<arquivo, Map<linha, conteúdo>>).
// Item sem linha (SARIF de nível de arquivo) conta como antigo: não dá para saber se é código novo.
function filterToAddedLines(items, addedLinesByFile, { root = process.cwd() } = {}) {
  const findings = [];
  let ignoredOld = 0;
  for (const item of items) {
    const file = toRepoPath(item.file, root);
    if (typeof item.line === 'number' && addedLinesByFile.get(file)?.has(item.line)) {
      findings.push({ ...item, file });
    } else {
      ignoredOld++;
    }
  }
  return { findings, ignoredOld };
}

// Atalho para só o eslint (mantido para quem já usa a função).
function filterFindingsToAddedLines(eslintResults, addedLinesByFile, { root = process.cwd() } = {}) {
  const { items, notAnalyzedFiles } = eslintToItems(eslintResults, root);
  return { ...filterToAddedLines(items, addedLinesByFile, { root }), notAnalyzedFiles };
}

function readSarifFile(root, file, readFile) {
  let text;
  try {
    text = readFile(path.isAbsolute(file) ? file : path.join(root, file), 'utf8');
  } catch (err) {
    throw new Error(`--sarif ${file}: não deu para ler (${err.code || err.message})`, { cause: err });
  }
  try {
    return readSarifFindings(JSON.parse(text));
  } catch (err) {
    throw new Error(`--sarif ${file}: ${err.message}`, { cause: err });
  }
}

/**
 * @param {{ root?: string, base?: string, spawn?: Function, sarif?: string[], readFile?: any,
 *   exists?: (file: string) => boolean, hasEslint?: (root: string) => boolean }} [options]
 */
function collectNewCodeFindings({
  root = process.cwd(),
  base = DEFAULT_BASE,
  spawn = spawnSync,
  sarif = [],
  readFile = fs.readFileSync,
  exists = fileExists,
  hasEslint = (dir) => Boolean(resolveEslintBin(dir, [dir])),
} = {}) {
  const changed = gitOutput(spawn, root, ['diff', '--name-only', '--diff-filter=ACMR', `${base}...HEAD`]);
  const selected = selectFiles(changed.split(/\r?\n/).filter(Boolean));
  const report = { base, analyzedFiles: [], findings: [], ignoredOld: 0, notAnalyzedFiles: [], tools: [] };
  if (selected.eslint.length === 0 && selected.python.length === 0 && sarif.length === 0) return report;

  const addedLines = parseAddedLines(gitOutput(spawn, root, ['diff', '--unified=0', `${base}...HEAD`]));
  const items = [];

  if (selected.eslint.length > 0) {
    let eslintResults = null;
    try {
      eslintResults = runEslint(spawn, root, selected.eslint);
    } catch (err) {
      // Sem eslint no projeto (no Windows o npx nem roda: ENOENT) é ferramenta ausente, como o
      // ruff: pula com aviso. Com o eslint instalado, erro de execução continua sendo erro.
      const missing = /não pôde rodar|could not determine executable|not found/i.test(String(err.message));
      if (!missing || hasEslint(root)) throw err;
      report.tools.push({
        tool: 'eslint',
        files: selected.eslint.length,
        status: 'skipped',
        reason: 'eslint não instalado no projeto (npm i -D eslint)',
      });
    }
    if (eslintResults) {
      const converted = eslintToItems(eslintResults, root);
      items.push(...converted.items);
      report.notAnalyzedFiles.push(...converted.notAnalyzedFiles);
      report.analyzedFiles.push(...selected.eslint);
      report.tools.push({ tool: 'eslint', files: selected.eslint.length, status: 'ok' });
    }
  }
  if (selected.python.length > 0) {
    const ruff = runRuff(spawn, root, selected.python, { readFile, exists });
    if (ruff.status === 'ok') {
      items.push(...ruffToItems(ruff.results, root));
      report.analyzedFiles.push(...selected.python);
      report.tools.push({ tool: 'ruff', files: selected.python.length, status: 'ok' });
    } else {
      report.tools.push({
        tool: 'ruff',
        files: selected.python.length,
        status: 'skipped',
        reason: ruff.reason,
      });
    }
  }
  for (const file of sarif) {
    const sarifItems = readSarifFile(root, file, readFile);
    items.push(...sarifItems);
    report.tools.push({ tool: `sarif:${file}`, results: sarifItems.length, status: 'ok' });
  }

  return { ...report, ...filterToAddedLines(items, addedLines, { root }) };
}

function formatFinding(f) {
  const where = typeof f.column === 'number' ? `${f.file}:${f.line}:${f.column}` : `${f.file}:${f.line}`;
  return `  ${where} [${f.tool}/${f.ruleId ?? 'fatal'}] ${f.message}`;
}

function formatTool(t) {
  if (t.status === 'skipped') return `${t.tool}: pulado (${t.files} arquivo(s)) — ${t.reason}`;
  return 'results' in t ? `${t.tool}: ${t.results} result(s) lido(s)` : `${t.tool}: ${t.files} arquivo(s)`;
}

function formatText(report, { base, block }) {
  const lines = [`Achados novos (linhas adicionadas contra ${base}): ${report.findings.length}`];
  for (const f of report.findings) lines.push(formatFinding(f));
  lines.push(`Achados antigos ignorados (fora das linhas novas): ${report.ignoredOld}`);
  for (const t of report.tools || []) lines.push(formatTool(t));
  if ((report.tools || []).length === 0) {
    lines.push('Nenhum arquivo JS/TS/Python alterado e nenhum --sarif: nada a analisar.');
  }
  for (const file of report.notAnalyzedFiles) {
    lines.push(`Não analisado (fora da config do ESLint): ${file}`);
  }
  if (report.findings.length > 0 && !block) {
    lines.push(
      'Modo advisory: não bloqueia o PR (ci.newCodeFindings: "block" na policy, ou --strict, sai com 1).',
    );
  }
  return lines.join('\n');
}

function runCli(argv, io = {}) {
  const {
    spawn = spawnSync,
    root = process.cwd(),
    readFile,
    exists,
    stdout = (text) => console.log(text),
    stderr = (text) => console.error(text),
  } = io;

  try {
    const args = parseArgs(argv);
    const mode = args.strict ? 'block' : readNewCodeMode(root, { readFile });
    const block = mode === 'block';
    const report = collectNewCodeFindings({
      root,
      base: args.base,
      spawn,
      sarif: args.sarif,
      readFile,
      exists,
    });
    const exitCode = block && report.findings.length > 0 ? 1 : 0;
    const payload = { ...report, mode, strict: args.strict, exitCode };
    if (args.report) writeJson(path.resolve(root, args.report), payload);
    stdout(args.json ? JSON.stringify(payload, null, 2) : formatText(report, { base: args.base, block }));
    return exitCode;
  } catch (err) {
    if (err instanceof UsageError) {
      stderr(
        `${err.message}\nUso: node scripts/new-code-findings.cjs [--base <ref>] [--sarif <arquivo>]... [--json] [--report <arquivo>] [--strict]`,
      );
    } else {
      stderr(`new-code-findings: ERRO — ${err.message}`);
    }
    return 2;
  }
}

if (require.main === module) process.exitCode = runCli(process.argv.slice(2));

module.exports = {
  collectNewCodeFindings,
  eslintToItems,
  filterFindingsToAddedLines,
  filterToAddedLines,
  formatText,
  gitOutput,
  MAX_BUFFER,
  NEW_CODE_MODES,
  parseArgs,
  readNewCodeMode,
  ruffToItems,
  runCli,
  runEslint,
  runRuff,
  selectFiles,
  toRepoPath,
  UsageError,
};
