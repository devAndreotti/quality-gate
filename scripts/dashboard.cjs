#!/usr/bin/env node
/**
 * dashboard.cjs — painel de status ao vivo (padrao "radar"), local-only.
 *
 * Zero dependencia nova: so stdlib do Node + scripts ja existentes do pacote
 * (console-ui.cjs, quality-gate.js). Poll local (git/fs), nunca chama GitHub —
 * a secao de PR le o ultimo snapshot salvo em disco, nao dispara request nova
 * a cada refresh (evitaria rate limit e deixaria o loop lento).
 *
 * Copiado para projetos-alvo pelo qg-init como qualquer outro arquivo em
 * scripts/ (nao esta em $cleanScripts do QualityGate.ps1). E o fallback
 * garantido do dashboard: funciona em qualquer Node, com ou sem TTY. O modo
 * rico (ink/React) fica em scripts/dashboard-tui.mjs, quando presente e o
 * Node e >=22 -- ver Invoke-DashboardAction em QualityGate.ps1.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { baseBranch } = require('./lib/base-branch.cjs');
const { colorEnabled, padEnd, palette, renderBox, spread } = require('./lib/console-ui.cjs');

const REFRESH_MS = 5000;

function sh(cmd, args, cwd) {
  try {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function readJSON(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function parseRepoSlug(remote) {
  const match = String(remote || '').match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  return match ? `${match[1]}/${match[2]}` : null;
}

// Conta os checks do commit: sucesso, falha, em andamento e outros (cancelado, pulado).
function summarizeChecks(checks) {
  const counts = { ok: 0, fail: 0, running: 0, other: 0 };
  for (const check of checks || []) {
    if (check.status !== 'completed') counts.running += 1;
    else if (check.conclusion === 'success') counts.ok += 1;
    else if (['failure', 'timed_out', 'startup_failure', 'action_required'].includes(check.conclusion))
      counts.fail += 1;
    else counts.other += 1;
  }
  return counts;
}

// Último resultado de cada check do commit mais recente da branch base no origin, via gh api.
// Nunca lança: sem gh, sem login ou sem remoto GitHub, devolve { error }.
function collectChecks(root, remote, exec = sh, base = 'main') {
  const slug = parseRepoSlug(remote);
  if (!slug) return { error: 'remoto GitHub não identificado' };
  const sha = exec('git', ['rev-parse', `origin/${base}`], root);
  if (!sha) return { error: `origin/${base} não encontrado (rode git fetch)` };
  const raw = exec(
    'gh',
    [
      'api',
      `repos/${slug}/commits/${sha}/check-runs?per_page=100`,
      '--paginate',
      '--jq',
      '.check_runs[] | [.name, .status, (.conclusion // ""), .html_url] | @tsv',
    ],
    root,
  );
  if (raw === null) return { error: 'gh indisponível ou sem autenticação (gh auth login)', sha };
  const byName = new Map();
  for (const line of raw.split('\n').filter(Boolean)) {
    const [name, status, conclusion, url] = line.split('\t');
    byName.set(name, { name, status, conclusion: conclusion || null, url: url || null });
  }
  const checks = [...byName.values()];
  return { sha, checks, counts: summarizeChecks(checks) };
}

function collectState(root) {
  const branch = sh('git', ['rev-parse', '--abbrev-ref', 'HEAD'], root);
  const remote = sh('git', ['remote', 'get-url', 'origin'], root);
  const tokenEnv = process.env.GITHUB_TOKEN || process.env.GH_TOKEN ? 'sim' : 'nao';

  let ratchet = null;
  const gateJsPath = path.join(root, 'scripts', 'quality-gate.js');
  if (fs.existsSync(gateJsPath)) {
    try {
      delete require.cache[require.resolve(gateJsPath)];
      const { runQualityGate } = require(gateJsPath);
      ratchet = runQualityGate({ root, command: 'check' });
    } catch (error) {
      ratchet = { error: error.message };
    }
  }

  const snapshotPath = path.join(root, '.quality-gate', 'reports', 'pr-snapshot.json');
  let snapshot = null;
  let snapshotAge = null;
  if (fs.existsSync(snapshotPath)) {
    snapshot = readJSON(snapshotPath);
    snapshotAge = fs.statSync(snapshotPath).mtime;
  }

  const base = baseBranch(root);
  const checks = collectChecks(root, remote, sh, base);
  return { branch, base, remote, tokenEnv, ratchet, snapshot, snapshotAge, checks, now: new Date() };
}

function formatAge(date) {
  if (!date) return null;
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return `${seconds}s atrás`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}min atrás`;
  const hours = Math.round(minutes / 60);
  return `${hours}h atrás`;
}

const FAILED = ['failure', 'timed_out', 'startup_failure', 'action_required'];

// Símbolo e cor de um check: ✔ verde, ✖ vermelho, ◌ amarelo (rodando), ○ cinza (outros).
function checkMark(check, c) {
  if (check.status !== 'completed') return c.yellow('◌');
  if (check.conclusion === 'success') return c.green('✔');
  if (FAILED.includes(check.conclusion)) return c.red('✖');
  return c.gray('○');
}

const WIDTH = 62;
const CTRL_C = String.fromCharCode(3);
const ESC_KEY = String.fromCharCode(27);

function section(c, title, right = '') {
  return `  ${spread(`${c.cyan('◆')} ${c.bold(c.cyan(title))}`, right, WIDTH - 2)}`;
}

function ratchetLines(c, ratchet) {
  if (!ratchet)
    return [section(c, 'RATCHET'), `    ${c.gray('scripts/quality-gate.js não encontrado neste projeto')}`];
  if (ratchet.error) return [section(c, 'RATCHET'), `    ${c.yellow('⚠')} ${ratchet.error}`];
  const rows = ratchet.rows || [];
  const passed = rows.filter((row) => row.passed).length;
  const tally = rows.length
    ? (passed === rows.length ? c.green : c.red)(`${passed}/${rows.length} passando`)
    : '';
  const lines = [section(c, 'RATCHET', tally)];
  for (const row of rows) {
    const mark = row.passed ? c.green('✔') : c.red('✖');
    const delta = row.passed ? c.gray(`(${row.delta})`) : c.red(`(${row.delta})`);
    lines.push(
      `    ${mark} ${padEnd(`${row.group}/${row.metric}`, 32)} ${row.baseline} → ${c.bold(row.current)} ${delta}`,
    );
  }
  if (!rows.length) lines.push(`    ${c.gray('(sem métricas coletadas ainda)')}`);
  return lines;
}

function checksLines(c, checks, base) {
  const title = `CI · ÚLTIMO COMMIT DE ${c.yellow(base)}`;
  if (checks?.error) return [section(c, title), `    ${c.yellow('⚠')} ${checks.error}`];
  if (!checks) return [section(c, title)];
  const counts = summarizeChecks(checks.checks);
  const tally = `${c.green(`✔ ${counts.ok}`)}  ${c.red(`✖ ${counts.fail}`)}  ${c.yellow(`◌ ${counts.running}`)}`;
  const lines = [
    section(c, title, tally),
    `    ${c.gray(`commit ${String(checks.sha).slice(0, 7)} · ${checks.checks.length} checks`)}`,
  ];
  for (const check of checks.checks) lines.push(`    ${checkMark(check, c)} ${check.name}`);
  if (!checks.checks.length) lines.push(`    ${c.gray('(nenhum check reportado ainda)')}`);
  return lines;
}

function snapshotLines(c, snapshot, snapshotAge) {
  if (!snapshot) {
    return [
      section(c, 'PR · ÚLTIMO SNAPSHOT'),
      `    ${c.gray('nenhum snapshot salvo ainda (rode qg snapshot)')}`,
    ];
  }
  const merge = snapshot.merge || {};
  const labels = { ready: c.green('pronto'), ready_with_advisory: c.yellow('com avisos') };
  const label = labels[merge.status] || c.red('bloqueado');
  const lines = [
    section(c, 'PR · ÚLTIMO SNAPSHOT', c.gray(formatAge(snapshotAge) || '')),
    `    ${c.bold(`#${snapshot.pr?.number ?? '?'}`)} ${snapshot.pr?.title ?? ''}`,
    `    ${padEnd('merge', 8)} ${label}`,
  ];
  for (const blocker of merge.blockers || []) lines.push(`    ${c.yellow('⚠')} ${blocker.message}`);
  return lines;
}

function render(root, state, c = palette(false)) {
  const base = state.base || 'main';
  const where = `${c.green(state.branch || 'branch desconhecida')} ${c.gray('→')} ${c.yellow(base)}`;
  const slug = parseRepoSlug(state.remote);
  const lines = [
    renderBox(
      [
        spread(
          `${c.bold(c.cyan('◈ Quality Gate'))} ${c.gray('· painel ao vivo')}`,
          c.gray(state.now.toLocaleTimeString()),
          WIDTH - 2,
        ),
        `  ${c.bold(slug ? slug.split('/')[1] : path.basename(root))}  ${where}`,
        `  ${c.gray(`remoto ${slug || (state.remote ? 'fora do GitHub' : 'não configurado')} · token ${state.tokenEnv}`)}`,
      ],
      { width: WIDTH, paint: c.cyan },
    ),
    '',
    ...ratchetLines(c, state.ratchet),
    '',
    ...checksLines(c, state.checks, base),
    '',
    ...snapshotLines(c, state.snapshot, state.snapshotAge),
    '',
    `  ${c.yellow('[r]')} atualizar  ${c.yellow('[h]')} abrir HTML  ${c.yellow('[q]')} sair  ${c.gray(`· a cada ${REFRESH_MS / 1000}s`)}`,
  ];
  return lines.join('\n');
}

// Tecla do painel -> ação.
function keyAction(key) {
  if (key === 'q' || key === CTRL_C || key === ESC_KEY) return 'quit';
  if (key === 'r') return 'refresh';
  if (key === 'h') return 'html';
  return null;
}

// Gera o HTML em .quality-gate/reports e abre no navegador; devolve o caminho.
function openHtml(root, deps = {}) {
  // require tardio: dashboard-publish.cjs importa este arquivo.
  const { openFile, publishDashboard } = require('./dashboard-publish.cjs');
  const out = path.join(root, '.quality-gate', 'reports', 'dashboard.html');
  const written = (deps.publish || publishDashboard)({ root, out });
  (deps.open || openFile)(written);
  return written;
}

function main() {
  const root = path.resolve(process.argv[2] || process.cwd());
  const c = palette(colorEnabled());
  let stopped = false;
  let note = '';

  const draw = () => {
    console.clear();
    console.log(render(root, collectState(root), c) + (note ? `\n  ${note}` : ''));
  };

  draw();
  const timer = setInterval(draw, REFRESH_MS);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
    process.stdin.pause();
    console.clear();
    process.exit(0);
  };

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (key) => {
      const action = keyAction(key);
      if (action === 'quit') stop();
      if (action === 'refresh') draw();
      if (action === 'html') {
        note = c.green(`✔ HTML aberto: ${path.relative(root, openHtml(root))}`);
        draw();
      }
    });
  } else {
    // sem TTY (ex: capturado por pipe/CI) -- roda um ciclo e sai, nao trava.
    stop();
  }

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (require.main === module) {
  main();
}

module.exports = {
  checkMark,
  keyAction,
  openHtml,
  collectChecks,
  collectState,
  parseRepoSlug,
  render,
  formatAge,
  summarizeChecks,
};
