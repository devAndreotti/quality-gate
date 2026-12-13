#!/usr/bin/env node
/**
 * dashboard-publish.cjs — gera o painel do quality gate como HTML estático.
 *
 * scripts/dashboard.cjs não tem modo --json nem de exportação; só renderiza no
 * terminal em loop. Por isso este script usa o mesmo coletor (collectState
 * exportado por dashboard.cjs) e escreve um HTML autocontido em
 * `.quality-gate/reports/dashboard.html` (ignorado pelo git; recusa caminho versionado). Caminhos absolutos da máquina são removidos do
 * conteúdo antes de gravar, para o artefato poder ser publicado.
 *
 * Uso: node scripts/dashboard-publish.cjs [--root <repo>] [--out <arquivo.html>] [--open]
 */
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collectState, parseRepoSlug, toolSummaries } = require('./dashboard.cjs');
const { PAGE_CSS, assertNotTracked } = require('./lib/html-theme.cjs');
const { queueMessage } = require('./lib/queue-alert.cjs');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const REPORT_PATH = path.join('.quality-gate', 'reports', 'dashboard.html');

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

function queueChip(queue) {
  if (!queue) return '';
  const href = /^https:\/\/github\.com\//.test(queue.url || '') ? ` href="${escapeHtml(queue.url)}"` : '';
  return `<p><a class="chip warn"${href}>${escapeHtml(queueMessage(queue))}</a> ${escapeHtml(queue.workflow)} · ${escapeHtml(queue.branch)}</p>`;
}

function renderChecks(checks, base = 'main', queue = null) {
  const stuck = queueChip(queue);
  if (!checks) return '<p class="muted">Checks indisponíveis.</p>' + stuck;
  if (checks.error) return `<p class="warn">${escapeHtml(checks.error)}</p>${stuck}`;
  const counts = checks.counts || {};
  const summary =
    `<p>Commit <code>${escapeHtml(String(checks.sha).slice(0, 7))}</code> de ${escapeHtml(base)} · ` +
    `<span class="ok">${counts.ok ?? 0} ok</span> · <span class="fail">${counts.fail ?? 0} falha</span> · ` +
    `<span class="warn">${counts.running ?? 0} em andamento</span> · ${counts.other ?? 0} outros</p>`;
  if (!checks.checks?.length) return summary + stuck + '<p class="muted">Nenhum check reportado ainda.</p>';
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
    stuck +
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

// Um cartão por ferramenta (diff, código novo, segredos, regras de PR), no estilo dos do topo,
// com os detalhes embaixo. tone warn usa a cor de "running" (amarelo), como no resto da página.
function renderTools(tools, root) {
  const cards = toolSummaries(tools)
    .map((s) => {
      const cls = s.tone === 'warn' ? 'running' : s.tone;
      const details = s.details
        .map(
          (d) =>
            `<li class="${d.tone === 'warn' ? 'warn' : d.tone}">${escapeHtml(scrubPaths(d.text, root))}</li>`,
        )
        .join('');
      return (
        `<div class="card ${cls}"><div class="card-title">${escapeHtml(s.title)}</div>` +
        `<div class="card-value">${escapeHtml(s.value)}</div>` +
        `<div class="muted">${escapeHtml(scrubPaths(s.caption, root))}</div>` +
        (details ? `<ul class="details">${details}</ul>` : '') +
        '</div>'
      );
    })
    .join('\n');
  return `<div class="cards tools">\n${cards}\n</div>`;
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
${PAGE_CSS}</style>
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
${renderChecks(state.checks, base, state.queue)}
</section>

<section><h2>PR · último snapshot</h2>
${renderSnapshot(state.snapshot, root)}
</section>

<section><h2>Ferramentas · último relatório</h2>
${renderTools(state.tools, root)}
</section>

<footer>gerado em ${escapeHtml(generatedAt.toLocaleString('pt-BR'))} · token de API: ${escapeHtml(state.tokenEnv)} · <code>qg html</code> atualiza</footer>
</main>
</body>
</html>
`;
}

// Abre o arquivo no navegador padrão, sem esperar.
/** @returns {[string, string[]]} */
function openCommand(file, platform = process.platform) {
  if (platform === 'win32') return ['explorer.exe', [file]];
  if (platform === 'darwin') return ['open', [file]];
  return ['xdg-open', [file]];
}

/** @param {Function} [spawn] */
function openFile(file, spawn = childProcess.spawn) {
  const [cmd, args] = openCommand(file);
  // Abridor do sistema com o caminho absoluto que o próprio usuário escolheu.
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' }); // NOSONAR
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
  opts.out = opts.out || path.join(opts.root, REPORT_PATH);
  return opts;
}

/** @param {{ root?: string, out?: string }} [options] */
function publishDashboard({ root = DEFAULT_ROOT, out } = {}) {
  const resolvedRoot = path.resolve(root);
  const target = out ? path.resolve(out) : path.join(resolvedRoot, REPORT_PATH);
  assertNotTracked(target);
  const state = collectState(resolvedRoot);
  const html = buildHtml(state, resolvedRoot);
  // --out vem de quem roda o CLI local; assertNotTracked já recusou caminho versionado.
  fs.mkdirSync(path.dirname(target), { recursive: true }); // NOSONAR
  fs.writeFileSync(target, html, 'utf8'); // NOSONAR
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
  renderTools,
  scrubPaths,
};
