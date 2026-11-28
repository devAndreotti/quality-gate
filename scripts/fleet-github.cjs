#!/usr/bin/env node
// fleet-github.cjs — estado do Quality Gate em vários repos do GitHub. Somente leitura (via gh).
//
// Uso:  node scripts/fleet-github.cjs [--catalog <arquivo>] [--json] [--strict]
//                                     [--dashboard <arquivo.html>] [--history <arquivo.jsonl>]
// Catálogo padrão: .quality-gate/fleet-github.json (local, fora do git). Modelo: scripts/fleet-github.example.json
// Histórico padrão: $XDG_DATA_HOME/quality-gate/fleet-history.jsonl (fora do repo).
// Exit: 0 normal; 1 com --strict e algum repo em falha; 2 erro de uso ou de catálogo.

const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openFile } = require('./dashboard-publish.cjs');
const { colorEnabled, heading, palette } = require('./lib/console-ui.cjs');
const { PAGE_CSS } = require('./lib/html-theme.cjs');

const DEFAULT_CATALOG = '.quality-gate/fleet-github.json';
const DEFAULT_IGNORE = ['Dependabot Updates'];
const FAILURES = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

class UsageError extends Error {}

// Catálogo global do usuário, para ver todos os projetos de qualquer repo.
function userCatalogPath(env = process.env) {
  const base = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'quality-gate', 'fleet-github.json');
}

// O catálogo padrão do projeto, se existir; senão o global do usuário.
function resolveCatalog(file, env = process.env) {
  if (file !== DEFAULT_CATALOG || fs.existsSync(file)) return file;
  const user = userCatalogPath(env);
  return fs.existsSync(user) ? user : file;
}

function defaultHistoryPath(env = process.env) {
  const base = env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'quality-gate', 'fleet-history.jsonl');
}

function parseCatalog(data) {
  const owner = data && typeof data.owner === 'string' ? data.owner.trim() : '';
  if (data && !Array.isArray(data.repos) && owner) throw new Error('catálogo sem lista "repos"');
  const qualified =
    Array.isArray(data?.repos) &&
    data.repos.length > 0 &&
    data.repos.every((item) => String(typeof item === 'string' ? item : item?.name).includes('/'));
  if (!owner && !qualified) throw new Error('catálogo sem "owner"');
  const repos = data.repos.map((item, i) => {
    const name = typeof item === 'string' ? item : item && item.name;
    if (typeof name !== 'string' || name.trim() === '') throw new Error(`repos[${i}] sem "name"`);
    const coverage =
      item && typeof item === 'object' && typeof item.coverage === 'string' ? item.coverage : null;
    return { name: name.trim(), coverage };
  });
  const ignore = Array.isArray(data.ignoreWorkflows) ? data.ignoreWorkflows : DEFAULT_IGNORE;
  return { owner, repos, ignore };
}

function loadCatalog(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    const error = new Error(
      `catálogo não encontrado: ${file}. Copie scripts/fleet-github.example.json para lá e ajuste.`,
    );
    error.code = 'NO_CATALOG';
    throw error;
  }
  return parseCatalog(JSON.parse(raw));
}

function gh(args, exec) {
  try {
    return exec('gh', args);
  } catch {
    return null;
  }
}

function parseJson(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function countAlerts(full, endpoint, exec) {
  const out = gh(
    ['api', '--paginate', `repos/${full}/${endpoint}?state=open&per_page=100`, '--jq', 'length'],
    exec,
  );
  if (out === null) return null;
  return out
    .split('\n')
    .filter(Boolean)
    .reduce((sum, n) => sum + Number(n), 0);
}

function readCoverage(full, branch, file, exec) {
  if (!file) return null;
  const content = gh(['api', `repos/${full}/contents/${file}?ref=${branch}`, '--jq', '.content'], exec);
  if (!content) return null;
  const json = parseJson(Buffer.from(content.replace(/\s/g, ''), 'base64').toString('utf8'), null);
  const cov = json && (json.coverage || (json.metrics && json.metrics.coverage));
  if (!cov || typeof cov.lines !== 'number') return null;
  return {
    lines: cov.lines,
    branches: typeof cov.branches === 'number' ? cov.branches : null,
    functions: typeof cov.functions === 'number' ? cov.functions : null,
  };
}

function collectRepo(owner, entry, ignore, exec, now) {
  const full = entry.name.includes('/') ? entry.name : `${owner}/${entry.name}`;
  const ts = now.toISOString();
  const branch = gh(['api', `repos/${full}`, '--jq', '.default_branch'], exec);
  if (!branch) return { ts, repo: entry.name, full, error: 'inacessível ou sem permissão' };
  const gate =
    gh(['api', `repos/${full}/contents/.quality-gate/policy.json`, '--jq', '.name'], exec) !== null;
  const runs = parseJson(
    gh(
      [
        'run',
        'list',
        '--repo',
        full,
        '--branch',
        branch,
        '--limit',
        '40',
        '--json',
        'workflowName,conclusion,status,createdAt,headSha',
      ],
      exec,
    ) || '[]',
    [],
  );
  const latest = new Map();
  for (const run of runs)
    if (run.status === 'completed' && !latest.has(run.workflowName)) latest.set(run.workflowName, run);
  const workflows = [...latest.values()]
    .filter((run) => !ignore.includes(run.workflowName))
    .map((run) => ({
      name: run.workflowName,
      conclusion: run.conclusion,
      at: run.createdAt,
      sha: String(run.headSha || '').slice(0, 7),
    }));
  return {
    ts,
    repo: entry.name,
    full,
    branch,
    gate,
    workflows,
    coverage: readCoverage(full, branch, entry.coverage, exec),
    codeScanningOpen: countAlerts(full, 'code-scanning/alerts', exec),
    dependabotOpen: countAlerts(full, 'dependabot/alerts', exec),
  };
}

function statusOf(record) {
  if (record.error) return 'erro';
  if (!record.workflows || record.workflows.length === 0) return 'sem runs';
  if (record.workflows.some((w) => FAILURES.has(w.conclusion))) return 'falha';
  if (record.workflows.every((w) => w.conclusion === 'success' || w.conclusion === 'skipped')) return 'ok';
  return 'parcial';
}

function appendHistory(file, records) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
}

function readHistory(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => parseJson(line, null))
    .filter(Boolean);
}

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const STATUS_CLASS = { ok: 'ok', falha: 'fail', parcial: 'running', 'sem runs': 'other', erro: 'fail' };

function fleetChip(cls, label) {
  return `<span class="chip ${cls}">${escapeHtml(label)}</span>`;
}

const STATUS_MARK = {
  ok: ['green', '✔'],
  falha: ['red', '✖'],
  erro: ['red', '✖'],
  parcial: ['yellow', '◌'],
  'sem runs': ['gray', '○'],
};

// Saída de terminal: uma linha por repo com marca colorida, resumo no fim.
function renderText(records, failing, args, c) {
  const width = 60;
  const ok = records.filter((r) => statusOf(r) === 'ok').length;
  const tally = `${c.white(`${records.length} repos`)} ${c.gray('·')} ${c.green(`${ok} ok`)} ${c.gray('·')} ${(failing ? c.red : c.gray)(`${failing} em falha`)}`;
  const lines = [heading(c, failing ? 'red' : 'green', 'Frota', tally, width)];
  for (const r of records) {
    const st = statusOf(r);
    const [color, mark] = STATUS_MARK[st];
    lines.push(
      `   ${c[color](mark)} ${c[color](st.padEnd(9))} ${c.white(r.repo)}${r.gate ? '' : c.yellow('  (sem gate)')}`,
    );
  }
  lines.push('');
  if (args.dashboard) lines.push(` ${c.gray('HTML:')} ${path.resolve(args.dashboard)}`);
  lines.push(` ${c.gray(`${records.length} repos, ${failing} em falha. Histórico: ${args.history}`)}`);
  return lines.join('\n');
}

function renderHtml(records, now) {
  const statuses = records.map(statusOf);
  const count = (name) => statuses.filter((st) => st === name).length;
  const rows = records
    .map((r, i) => {
      const st = statuses[i];
      const cov = r.coverage ? `${Math.round(r.coverage.lines * 10) / 10}%` : 'n/d';
      const alerts =
        r.codeScanningOpen == null && r.dependabotOpen == null
          ? 'n/d'
          : `${r.codeScanningOpen ?? 'n/d'} / ${r.dependabotOpen ?? 'n/d'}`;
      const wfs =
        (r.workflows || [])
          .map((w) =>
            fleetChip(
              FAILURES.has(w.conclusion) ? 'fail' : w.conclusion === 'success' ? 'ok' : 'other',
              w.name,
            ),
          )
          .join(' ') || '—';
      const repo = r.full
        ? `<a href="https://github.com/${escapeHtml(r.full)}">${escapeHtml(r.repo)}</a>`
        : escapeHtml(r.repo);
      return `<tr class="${STATUS_CLASS[st]}"><td>${repo}</td><td>${fleetChip(STATUS_CLASS[st], st)}</td><td>${r.gate ? 'sim' : 'não'}</td><td class="num">${cov}</td><td class="num">${alerts}</td><td class="wf">${wfs}</td></tr>`;
    })
    .join('\n');
  const cards = [
    ['Repos', 'other', String(records.length), 'no catálogo'],
    ['Verdes', count('ok') ? 'ok' : 'other', String(count('ok')), 'todos os workflows ok'],
    [
      'Em falha',
      count('falha') + count('erro') ? 'fail' : 'ok',
      String(count('falha') + count('erro')),
      'falha ou inacessível',
    ],
    [
      'Sem gate',
      records.some((r) => !r.gate) ? 'running' : 'ok',
      String(records.filter((r) => !r.gate).length),
      'sem .quality-gate/policy.json',
    ],
  ]
    .map(
      ([title, cls, value, caption]) =>
        `<div class="card ${cls}"><div class="card-title">${title}</div><div class="card-value">${value}</div><div class="muted">${caption}</div></div>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Quality Gate · frota</title>
<style>
${PAGE_CSS}
  .wf .chip { margin: 2px 2px 2px 0; }
</style>
</head>
<body>
<main>
<header>
  <h1><span>◈</span> Quality Gate · frota</h1>
  <div class="where">${records.length} repos</div>
</header>
<div class="cards">
${cards}
</div>
<section><h2>Repositórios</h2>
<table><thead><tr><th>Repo</th><th>Situação</th><th>Gate</th><th>Cobertura</th><th>Alertas (CS / Dependabot)</th><th>Workflows na branch padrão</th></tr></thead>
<tbody>
${rows}
</tbody></table>
</section>
<footer>atualizado em ${escapeHtml(now.toLocaleString('pt-BR'))} · <code>qg fleet</code> atualiza</footer>
</main>
</body>
</html>
`;
}

function parseArgs(argv) {
  const args = {
    catalog: DEFAULT_CATALOG,
    json: false,
    strict: false,
    dashboard: null,
    open: false,
    history: defaultHistoryPath(),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') args.json = true;
    else if (arg === '--strict') args.strict = true;
    else if (arg === '--open') args.open = true;
    else if (arg === '--catalog' || arg === '--dashboard' || arg === '--history') {
      const value = argv[++i];
      if (!value) throw new UsageError(`${arg} precisa de um valor`);
      args[arg.slice(2)] = value;
    } else throw new UsageError(`argumento desconhecido: ${arg}`);
  }
  return args;
}

function defaultExec(file, args) {
  return childProcess
    .execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    .trim();
}

function main(argv, deps = {}) {
  const exec = deps.exec || defaultExec;
  const now = deps.now || new Date();
  let args;
  let catalog;
  try {
    args = parseArgs(argv);
    catalog = loadCatalog(resolveCatalog(args.catalog));
  } catch (err) {
    const msg = err instanceof UsageError ? err.message : `erro: ${err.message}`;
    return { code: 2, out: msg };
  }
  const records = catalog.repos.map((entry) => collectRepo(catalog.owner, entry, catalog.ignore, exec, now));
  appendHistory(args.history, records);
  if (args.dashboard) {
    fs.mkdirSync(path.dirname(path.resolve(args.dashboard)), { recursive: true });
    fs.writeFileSync(args.dashboard, renderHtml(records, now), 'utf8');
    if (args.open) (deps.open || openFile)(path.resolve(args.dashboard));
  }
  const failing = records.filter((r) => statusOf(r) === 'falha').length;
  const out = args.json
    ? JSON.stringify(
        records.map((r) => ({ ...r, status: statusOf(r) })),
        null,
        2,
      )
    : renderText(records, failing, args, deps.palette || palette(false));
  return { code: args.strict && failing > 0 ? 1 : 0, out };
}

module.exports = {
  defaultExec,
  collectRepo,
  countAlerts,
  defaultHistoryPath,
  loadCatalog,
  main,
  parseArgs,
  parseCatalog,
  readCoverage,
  readHistory,
  renderHtml,
  resolveCatalog,
  statusOf,
  userCatalogPath,
  appendHistory,
};

if (require.main === module) {
  const r = main(process.argv.slice(2), { palette: palette(colorEnabled()) });
  console.log(r.out);
  process.exitCode = r.code;
}
