#!/usr/bin/env node
/**
 * dashboard-publish.cjs — gera o painel do quality gate como HTML estático.
 *
 * scripts/dashboard.cjs não tem modo --json nem de exportação; só renderiza no
 * terminal em loop. Por isso este script usa o mesmo coletor (collectState
 * exportado por dashboard.cjs) e escreve um HTML autocontido em
 * `dashboard/index.html`. Caminhos absolutos da máquina são removidos do
 * conteúdo antes de gravar, para o artefato poder ser publicado.
 *
 * Uso: node scripts/dashboard-publish.cjs [--root <repo>] [--out <arquivo.html>] [--open]
 */
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collectState, parseRepoSlug } = require('./dashboard.cjs');

const DEFAULT_ROOT = path.resolve(__dirname, '..');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Remove caminhos absolutos da máquina: raiz do repo, home do usuário e
// padrões comuns de Linux/macOS/Windows que aparecem em mensagens de erro.
function scrubPaths(text, root) {
  let out = String(text ?? '');
  const replacements = [
    [root, '<repo>'],
    [os.homedir(), '~'],
  ].filter(([from]) => from && from.length > 1);
  for (const [from, to] of replacements) {
    out = out.replace(new RegExp(escapeRegExp(from), 'g'), to);
  }
  return out
    .replace(/\/(?:home|Users|root|tmp|var|opt|mnt)\/[^\s'"`<>)]*/g, '<caminho>')
    .replace(/[A-Za-z]:\\[^\s'"`<>)]*/g, '<caminho>');
}

function chip(cls, label) {
  return `<span class="chip ${cls}">${escapeHtml(label)}</span>`;
}

function renderRatchet(ratchet, root) {
  if (!ratchet) return '<p class="muted">scripts/quality-gate.js não encontrado neste projeto.</p>';
  if (ratchet.error) return `<p class="warn">${escapeHtml(scrubPaths(ratchet.error, root))}</p>`;
  const rows = ratchet.rows || [];
  if (!rows.length) return '<p class="muted">Sem métricas coletadas ainda.</p>';
  const body = rows
    .map((row) => {
      const cls = row.passed ? 'ok' : 'fail';
      return (
        `<tr class="${cls}"><td>${escapeHtml(`${row.group}/${row.metric}`)}</td>` +
        `<td class="num">${escapeHtml(row.baseline)}</td><td class="num"><strong>${escapeHtml(row.current)}</strong></td>` +
        `<td class="num">${escapeHtml(row.delta)}</td><td>${chip(cls, row.passed ? 'passou' : 'falhou')}</td></tr>`
      );
    })
    .join('\n');
  return (
    '<table><thead><tr><th>Métrica</th><th>Baseline</th><th>Atual</th><th>Delta</th><th>Situação</th></tr></thead>' +
    `<tbody>\n${body}\n</tbody></table>`
  );
}

const MERGE_LABELS = { ready: ['ok', 'pronto'], ready_with_advisory: ['running', 'com avisos'] };

function renderSnapshot(snapshot, root) {
  if (!snapshot) return '<p class="muted">Nenhum snapshot de PR salvo. Rode <code>qg snapshot</code>.</p>';
  const merge = snapshot.merge || {};
  const [cls, label] = MERGE_LABELS[merge.status] || ['fail', 'bloqueado'];
  const blockers = (merge.blockers || [])
    .map((b) => `<li>${escapeHtml(scrubPaths(b.message, root))}</li>`)
    .join('');
  return (
    `<p class="pr-title">#${escapeHtml(snapshot.pr?.number ?? '?')} ${escapeHtml(scrubPaths(snapshot.pr?.title ?? '', root))}</p>` +
    `<p>Situação para merge: ${chip(cls, label)}</p>` +
    (blockers ? `<ul class="blockers">${blockers}</ul>` : '')
  );
}

function checkClass(check) {
  if (check.status !== 'completed') return ['running', 'em andamento'];
  if (check.conclusion === 'success') return ['ok', 'ok'];
  if (['failure', 'timed_out', 'startup_failure', 'action_required'].includes(check.conclusion)) {
    return ['fail', 'falha'];
  }
  return ['other', check.conclusion || 'desconhecido'];
}

function renderChecks(checks, base = 'main') {
  if (!checks) return '<p class="muted">Checks indisponíveis.</p>';
  if (checks.error) return `<p class="warn">${escapeHtml(checks.error)}</p>`;
  const counts = checks.counts || {};
  const summary =
    `<p>Commit <code>${escapeHtml(String(checks.sha).slice(0, 7))}</code> de ${escapeHtml(base)} · ` +
    `<span class="ok">${counts.ok ?? 0} ok</span> · <span class="fail">${counts.fail ?? 0} falha</span> · ` +
    `<span class="warn">${counts.running ?? 0} em andamento</span> · ${counts.other ?? 0} outros</p>`;
  if (!checks.checks?.length) return summary + '<p class="muted">Nenhum check reportado ainda.</p>';
  const rows = checks.checks
    .map((check) => {
      const [cls, label] = checkClass(check);
      const name =
        check.url && /^https:\/\/github\.com\//.test(check.url)
          ? `<a href="${escapeHtml(check.url)}">${escapeHtml(check.name)}</a>`
          : escapeHtml(check.name);
      return `<tr class="${cls}"><td>${name}</td><td>${chip(cls, label)}</td></tr>`;
    })
    .join('\n');
  return (
    summary +
    `<table><thead><tr><th>Check</th><th>Último resultado</th></tr></thead><tbody>\n${rows}\n</tbody></table>`
  );
}

// Cartões do topo: ratchet, CI e PR, cada um com número grande e cor da situação.
function renderCards(state) {
  const rows = state.ratchet?.rows || [];
  const passed = rows.filter((row) => row.passed).length;
  const ratchet = rows.length
    ? [passed === rows.length ? 'ok' : 'fail', `${passed}/${rows.length}`, 'métricas passando']
    : ['other', '—', 'sem métricas'];
  const counts = state.checks?.counts;
  const total = state.checks?.checks?.length || 0;
  let ci = ['other', '—', counts ? 'nenhum check na base' : 'CI indisponível'];
  if (counts && total) {
    const cls = counts.fail ? 'fail' : counts.running ? 'running' : 'ok';
    ci = [cls, `${counts.ok ?? 0}/${total}`, 'checks ok na base'];
  }
  const merge = state.snapshot?.merge;
  const [prCls, prLabel] = merge ? MERGE_LABELS[merge.status] || ['fail', 'bloqueado'] : ['other', '—'];
  const pr = [prCls, prLabel, state.snapshot ? `PR #${state.snapshot.pr?.number ?? '?'}` : 'sem snapshot'];
  return [
    ['Ratchet', ratchet],
    ['CI', ci],
    ['PR', pr],
  ]
    .map(
      ([title, [cls, value, caption]]) =>
        `<div class="card ${cls}"><div class="card-title">${title}</div>` +
        `<div class="card-value">${escapeHtml(value)}</div><div class="muted">${escapeHtml(caption)}</div></div>`,
    )
    .join('\n');
}

function buildHtml(state, root) {
  const generatedAt = state.now instanceof Date ? state.now : new Date();
  const base = state.base || 'main';
  const repoName = parseRepoSlug(state.remote) || path.basename(root);
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Quality Gate Dashboard</title>
<style>
  :root { color-scheme: dark light; --bg: #0d1117; --panel: #161b22; --line: #30363d; --fg: #e6edf3; --muted: #8b949e;
    --accent: #39c5cf; --ok: #3fb950; --fail: #f85149; --warn: #d29922; --other: #8b949e; }
  @media (prefers-color-scheme: light) { :root { --bg: #f6f8fa; --panel: #ffffff; --line: #d0d7de; --fg: #1f2328;
    --muted: #59636e; --accent: #0969da; --ok: #1a7f37; --fail: #cf222e; --warn: #9a6700; --other: #59636e; } }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 16px 48px; font: 15px/1.5 ui-sans-serif, system-ui, sans-serif; color: var(--fg); background: var(--bg); }
  main { max-width: 960px; margin: 0 auto; }
  header { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 20px; }
  h1 { font-size: 1.5em; margin: 0; }
  h1 span { color: var(--accent); }
  .where { font-family: ui-monospace, monospace; }
  .where b { color: var(--ok); font-weight: 600; } .where i { color: var(--warn); font-style: normal; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .card, section { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
  .card { border-top: 3px solid var(--other); }
  .card.ok { border-top-color: var(--ok); } .card.fail { border-top-color: var(--fail); } .card.running { border-top-color: var(--warn); }
  .card-title { font-size: .8em; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
  .card-value { font-size: 1.8em; font-weight: 700; }
  .card.ok .card-value { color: var(--ok); } .card.fail .card-value { color: var(--fail); } .card.running .card-value { color: var(--warn); }
  section { margin-bottom: 16px; overflow-x: auto; }
  h2 { font-size: .85em; text-transform: uppercase; letter-spacing: .06em; color: var(--accent); margin: 0 0 10px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); }
  th { font-size: .8em; color: var(--muted); font-weight: 600; }
  td.num { font-family: ui-monospace, monospace; }
  a { color: var(--accent); }
  .chip { display: inline-block; padding: 1px 10px; border-radius: 999px; font-size: .8em; font-weight: 600; border: 1px solid currentColor; }
  .ok { color: var(--ok); } .fail { color: var(--fail); } .running, .warn { color: var(--warn); } .other, .muted { color: var(--muted); }
  tr td:first-child { color: var(--fg); }
  .pr-title { font-weight: 600; margin-top: 0; }
  .blockers { margin: 0; padding-left: 20px; color: var(--warn); }
  footer { color: var(--muted); font-size: .85em; text-align: center; }
</style>
</head>
<body>
<main>
<header>
  <h1><span>◈</span> Quality Gate · ${escapeHtml(repoName)}</h1>
  <div class="where"><b>${escapeHtml(state.branch || 'desconhecida')}</b> → <i>${escapeHtml(base)}</i></div>
</header>

<div class="cards">
${renderCards(state)}
</div>

<section><h2>Ratchet</h2>
${renderRatchet(state.ratchet, root)}
</section>

<section><h2>CI · último commit de ${escapeHtml(base)}</h2>
${renderChecks(state.checks, base)}
</section>

<section><h2>PR · último snapshot</h2>
${renderSnapshot(state.snapshot, root)}
</section>

<footer>gerado em ${escapeHtml(generatedAt.toLocaleString('pt-BR'))} · token de API: ${escapeHtml(state.tokenEnv)} · <code>qg html</code> atualiza</footer>
</main>
</body>
</html>
`;
}

// Abre o arquivo no navegador padrão, sem esperar.
function openCommand(file, platform = process.platform) {
  if (platform === 'win32') return ['explorer.exe', [file]];
  if (platform === 'darwin') return ['open', [file]];
  return ['xdg-open', [file]];
}

function openFile(file, spawn = childProcess.spawn) {
  const [cmd, args] = openCommand(file);
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  child.on?.('error', () => {});
  child.unref?.();
}

function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, out: null, open: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = path.resolve(argv[++i] || '');
    else if (arg === '--out') opts.out = path.resolve(argv[++i] || '');
    else if (arg === '--open') opts.open = true;
    else throw new Error(`argumento desconhecido: ${arg}`);
  }
  opts.out = opts.out || path.join(opts.root, 'dashboard', 'index.html');
  return opts;
}

/** @param {{ root?: string, out?: string }} [options] */
function publishDashboard({ root = DEFAULT_ROOT, out } = {}) {
  const resolvedRoot = path.resolve(root);
  const target = out ? path.resolve(out) : path.join(resolvedRoot, 'dashboard', 'index.html');
  const state = collectState(resolvedRoot);
  const html = buildHtml(state, resolvedRoot);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, html, 'utf8');
  return target;
}

if (require.main === module) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const written = publishDashboard(opts);
    console.log(`Dashboard gerado: ${path.relative(process.cwd(), written) || written}`);
    if (opts.open) openFile(written);
  } catch (error) {
    console.error(`dashboard-publish: ${error.message}`);
    process.exit(1);
  }
}

module.exports = {
  buildHtml,
  openCommand,
  openFile,
  publishDashboard,
  renderCards,
  renderChecks,
  scrubPaths,
};
