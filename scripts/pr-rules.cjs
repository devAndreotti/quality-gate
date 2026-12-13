#!/usr/bin/env node
// pr-rules.cjs — regras de PR declarativas (policy.ci.prRules). Ideia do danger-js (MIT), sem
// código dele e sem executar nada do projeto: só globs, limites, regex e listas.
//
// Uso:    node scripts/pr-rules.cjs [--base <ref>] [--json] [--report <arquivo>] [--sarif <arquivo>] [--root <dir>]
// Regra:  { id, level: "warn" | "fail", message, ...condições }. A regra dispara quando TODAS
//         as condições valem: changed, notChanged, whenChanged + requireChanged, forbidChanged,
//         maxFiles, maxLines, titlePattern, bodyRequired, labelsRequired.
// PR:     PR_TITLE / PR_BODY / PR_LABELS (o workflow preenche) ou `gh pr view`; sem eles, as
//         regras de título, corpo e labels são puladas com aviso.
// Exit:   0 = ok, só avisos ou sem regras; 1 = regra "fail" disparou; 2 = regra inválida ou git falhou.

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { baseBranch } = require('./lib/base-branch.cjs');
const { buildSarif, writeJson, writeSarif } = require('./lib/sarif.cjs');
const { globToRegExp, isExcluded, parseNumstatZ } = require('./pr-size.cjs');

const GLOB_KEYS = ['changed', 'notChanged', 'whenChanged', 'requireChanged', 'forbidChanged'];
const PR_KEYS = ['titlePattern', 'bodyRequired', 'labelsRequired'];
const CONDITION_KEYS = [...GLOB_KEYS, 'maxFiles', 'maxLines', ...PR_KEYS];
const KNOWN_KEYS = new Set(['id', 'level', 'message', ...CONDITION_KEYS]);
const POLICY_URI = '.quality-gate/policy.json';

const isStringList = (value) =>
  Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item.trim());

// Glob casa o caminho inteiro a partir da raiz, com "/" (o Windows entrega "\").
// Repo sem remoto (teste local, projeto novo): sem origin/<base>, usa a branch local de mesmo nome.
function localFallback(exec, root, ref) {
  const exists = (name) => {
    try {
      exec('git', ['rev-parse', '--verify', '--quiet', `${name}^{commit}`], {
        cwd: root,
        encoding: 'utf8',
        stdio: 'pipe',
      });
      return true;
    } catch {
      return false;
    }
  };
  const local = ref.replace(/^origin\//, '');
  return !exists(ref) && exists(local) ? local : ref;
}

function matches(file, globs) {
  const normalized = String(file).replace(/\\/g, '/');
  return globs.some((glob) => globToRegExp(glob).test(normalized));
}

function validateRule(rule, where, seen) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return [`${where} precisa ser objeto`];
  const errors = [];
  if (typeof rule.id !== 'string' || !rule.id.trim()) errors.push(`${where}.id precisa ser string nao vazia`);
  else if (seen.has(rule.id)) errors.push(`${where}.id repetido: ${rule.id}`);
  else seen.add(rule.id);
  if (!['warn', 'fail'].includes(rule.level)) errors.push(`${where}.level precisa ser warn ou fail`);
  if (typeof rule.message !== 'string' || !rule.message.trim())
    errors.push(`${where}.message precisa ser string nao vazia`);
  for (const key of Object.keys(rule)) {
    if (!KNOWN_KEYS.has(key)) errors.push(`${where}.${key} chave desconhecida`);
  }
  if (!CONDITION_KEYS.some((key) => key in rule)) errors.push(`${where} precisa de pelo menos uma condicao`);
  for (const key of [...GLOB_KEYS, 'labelsRequired']) {
    if (key in rule && !isStringList(rule[key]))
      errors.push(`${where}.${key} aceita apenas strings nao vazias`);
  }
  if ('whenChanged' in rule !== 'requireChanged' in rule)
    errors.push(`${where} whenChanged e requireChanged precisam vir juntos`);
  for (const key of ['maxFiles', 'maxLines']) {
    if (key in rule && (!Number.isInteger(rule[key]) || rule[key] < 1))
      errors.push(`${where}.${key} precisa ser inteiro positivo`);
  }
  if ('bodyRequired' in rule && rule.bodyRequired !== true)
    errors.push(`${where}.bodyRequired precisa ser true`);
  if ('titlePattern' in rule) {
    try {
      if (typeof rule.titlePattern !== 'string') throw new Error('precisa ser string');
      new RegExp(rule.titlePattern); // NOSONAR: regex vem da policy versionada do próprio repo
    } catch (err) {
      errors.push(`${where}.titlePattern regex invalida: ${err.message}`);
    }
  }
  return errors;
}

// Para o validatePolicy: lista de erros (vazia = ok). Ausente é válido.
function validatePrRules(rules, prefix = 'ci.prRules') {
  if (rules == null) return [];
  if (!Array.isArray(rules)) return [`${prefix} precisa ser array`];
  const seen = new Set();
  return rules.flatMap((rule, index) => validateRule(rule, `${prefix}[${index}]`, seen));
}

// Cada condição devolve null (não vale: a regra não dispara) ou o texto do que valeu.
function checkConditions(rule, files, pr) {
  const names = files.map((entry) => entry.file);
  const hits = [];
  const any = (globs) => names.filter((name) => matches(name, globs));
  const check = (key, fn) => {
    if (!(key in rule)) return true;
    const text = fn(rule[key]);
    if (text != null) hits.push(text);
    return text != null;
  };
  const ok = [
    check('changed', (globs) => (any(globs).length ? `mudou ${any(globs).join(', ')}` : null)),
    check('notChanged', (globs) => (any(globs).length ? null : `nada mudou em ${globs.join(', ')}`)),
    check('whenChanged', (globs) =>
      any(globs).length && !any(rule.requireChanged).length
        ? `mudou ${any(globs).join(', ')} sem mudar ${rule.requireChanged.join(', ')}`
        : null,
    ),
    check('forbidChanged', (globs) => (any(globs).length ? `proibido: ${any(globs).join(', ')}` : null)),
    check('maxFiles', (max) => (names.length > max ? `${names.length} arquivos (limite ${max})` : null)),
    check('maxLines', (max) => {
      const total = files
        .filter((entry) => !isExcluded(entry.file))
        .reduce((sum, entry) => sum + entry.added + entry.deleted, 0);
      return total > max ? `${total} linhas (limite ${max})` : null;
    }),
    check('titlePattern', (pattern) =>
      new RegExp(pattern).test(pr.title) ? null : `título "${pr.title}" não casa ${pattern}`,
    ),
    check('bodyRequired', () => (pr.body.trim() ? null : 'corpo do PR vazio')),
    check('labelsRequired', (labels) => {
      const missing = labels.filter((label) => !pr.labels.includes(label));
      return missing.length ? `faltam labels: ${missing.join(', ')}` : null;
    }),
  ];
  return ok.every(Boolean) ? hits.join('; ') : null;
}

function evaluateRules({ rules, files, pr }) {
  return rules.map((rule) => {
    const base = { id: rule.id, level: rule.level, message: rule.message };
    if (!pr && PR_KEYS.some((key) => key in rule)) {
      return { ...base, status: 'skipped', detail: 'sem dados do PR (título, corpo, labels)' };
    }
    const detail = checkConditions(rule, files, pr);
    return detail == null ? { ...base, status: 'passed' } : { ...base, status: 'violated', detail };
  });
}

function parseLabels(text) {
  const raw = String(text || '').trim();
  if (raw.startsWith('[')) return JSON.parse(raw).map(String);
  return raw
    .split(',')
    .map((label) => label.trim())
    .filter(Boolean);
}

// Env do workflow (sem interpolar no shell) ou gh pr view (lança se falhar).
/** @param {{ env: Record<string, any>, exec?: Function, root?: string }} options */
function readPrInfo({ env, exec, root }) {
  if (env.PR_TITLE != null) {
    return { title: env.PR_TITLE, body: env.PR_BODY || '', labels: parseLabels(env.PR_LABELS) };
  }
  const out = exec('gh', ['pr', 'view', '--json', 'title,body,labels'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const data = JSON.parse(out);
  return { title: data.title || '', body: data.body || '', labels: (data.labels || []).map((l) => l.name) };
}

function readPolicy(root) {
  const file = path.join(root, POLICY_URI);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

/** @returns {Record<string, any>} */
function runPrRules(options = {}) {
  const root = path.resolve(options.root || process.cwd());
  const env = options.env || process.env;
  const exec = options.exec || childProcess.execFileSync;
  let policy;
  try {
    policy = options.policy || readPolicy(root);
  } catch (err) {
    return { status: 'error', exitCode: 2, reason: `policy.json invalido: ${err.message.split('\n')[0]}` };
  }
  const rules = policy?.ci?.prRules;
  if (!Array.isArray(rules) || rules.length === 0) {
    return { status: 'skipped', exitCode: 0, reason: 'ci.prRules ausente ou vazio' };
  }
  const errors = validatePrRules(rules);
  if (errors.length) return { status: 'error', exitCode: 2, reason: errors.join('; ') };

  const first = policy?.install?.branches?.[0];
  const base =
    options.base || env.BASE_SHA || localFallback(exec, root, `origin/${first || baseBranch(root)}`);
  let numstatText = options.numstatText;
  if (numstatText === undefined) {
    try {
      numstatText = exec('git', ['diff', '--numstat', '--no-renames', '-z', `${base}...HEAD`], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      });
    } catch (err) {
      const reason = `git diff falhou contra ${base}: ${err.message.split('\n')[0]}. Em CI, use fetch-depth: 0.`;
      return { status: 'error', exitCode: 2, reason };
    }
  }

  const warnings = [];
  let pr = null;
  if (rules.some((rule) => PR_KEYS.some((key) => key in rule))) {
    try {
      pr = readPrInfo({ env, exec, root });
    } catch (err) {
      warnings.push(
        `sem dados do PR (gh pr view falhou: ${err.message.split('\n')[0]}); regras de PR puladas`,
      );
    }
  }

  const results = evaluateRules({ rules, files: parseNumstatZ(numstatText), pr });
  const violated = results.filter((r) => r.status === 'violated');
  const failed = violated.some((r) => r.level === 'fail');
  const status = failed ? 'failed' : violated.length ? 'warned' : 'passed';
  if (options.sarif) {
    const log = buildSarif({
      tool: 'qg-pr-rules',
      rules: rules.map((rule) => ({ id: rule.id, name: rule.message })),
      results: violated.map((r) => ({
        ruleId: r.id,
        level: r.level === 'fail' ? 'error' : 'warning',
        message: `${r.message} (${r.detail})`,
        uri: POLICY_URI,
      })),
    });
    writeSarif(options.sarif, log);
  }
  return { status, exitCode: failed ? 1 : 0, base, results, warnings };
}

const TAGS = { violated: { fail: 'FAIL', warn: 'WARN' }, skipped: 'SKIP', passed: 'ok' };

function formatReport(result) {
  if (result.status === 'skipped') return `Regras de PR: SKIPPED (${result.reason})`;
  if (result.status === 'error') return `Regras de PR: ERROR — ${result.reason}`;
  const lines = [`Regras de PR: ${result.status.toUpperCase()} (base ${result.base})`];
  for (const r of result.results) {
    const tag = r.status === 'violated' ? TAGS.violated[r.level] : TAGS[r.status];
    lines.push(`  ${tag} ${r.id}: ${r.message}${r.detail ? ` (${r.detail})` : ''}`);
  }
  for (const warning of result.warnings) lines.push(`Aviso: ${warning}`);
  return lines.join('\n');
}

function parseArgs(argv = process.argv.slice(2)) {
  const args = { root: process.cwd(), base: null, json: false, sarif: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base') args.base = argv[++i];
    else if (arg.startsWith('--base=')) args.base = arg.slice('--base='.length);
    else if (arg === '--root') args.root = argv[++i];
    else if (arg === '--sarif') args.sarif = argv[++i];
    else if (arg === '--json') args.json = true;
    else if (arg === '--report') args.report = argv[++i];
  }
  return args;
}

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const result = runPrRules(args);
  if (args.report) writeJson(args.report, result);
  console.log(args.json ? JSON.stringify(result, null, 2) : formatReport(result));
  process.exitCode = result.exitCode;
}

if (require.main === module) main();

module.exports = {
  localFallback,
  main,
  evaluateRules,
  formatReport,
  matches,
  parseArgs,
  readPrInfo,
  runPrRules,
  validatePrRules,
};
