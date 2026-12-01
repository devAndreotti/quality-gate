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
const {
  bar,
  colorEnabled,
  heading,
  hotkeys,
  padEnd,
  palette,
  renderBox,
  spread,
  truncate,
  uiWidth,
} = require('./lib/console-ui.cjs');
const { collectQueue, queueMessage } = require('./lib/queue-alert.cjs');
const { TOOL_REPORTS, toolReportPath } = require('./lib/sarif.cjs');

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

// Ratchet e snapshot do PR: só arquivos locais, sem rede (o menu do qg usa no cabeçalho).
function collectLocal(root) {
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
  const tools = {};
  for (const key of Object.keys(TOOL_REPORTS)) tools[key] = readJSON(toolReportPath(root, key));
  return { ratchet, snapshot, snapshotAge, tools };
}

// ── Ferramentas (último --report de qg diff, newcode, secrets e rules) ─────────────
// Um resumo só, usado pelo texto, pelo TUI em Ink e pelo HTML:
// { key, title, tone: ok|fail|warn|other, value, caption, details: [{ tone, text }] }.

const COVERAGE_FORMATS = { lcov: 'LCOV', cobertura: 'Cobertura' };
const LANGUAGES = { js: 'JS/TS', python: 'Python' };
const VERIFY_STATES = ['ativo', 'inativo', 'não verificado'];

function missing(base, command) {
  return { ...base, tone: 'other', value: '—', caption: `rode qg ${command}` };
}

// skipped e error têm o mesmo formato nas ferramentas ({ status, reason | error }).
function skippedOrError(base, report) {
  if (report.status === 'skipped')
    return { ...base, tone: 'other', value: 'SKIPPED', caption: report.reason };
  if (report.status === 'error')
    return { ...base, tone: 'fail', value: 'erro', caption: report.reason || report.error || '' };
  return null;
}

function coverageFileText(entry) {
  return entry.format ? `${entry.file} (${COVERAGE_FORMATS[entry.format] || entry.format})` : entry.file;
}

function diffSummary(report) {
  const base = { key: 'diff', title: 'Cobertura do diff', details: [] };
  if (!report) return missing(base, 'diff');
  const early = skippedOrError(base, report);
  if (early) return early;
  const files = report.coverageReports || (report.coverageFiles || []).map((file) => ({ file }));
  const details = [];
  if (files.length)
    details.push({ tone: 'other', text: `relatórios: ${files.map(coverageFileText).join(', ')}` });
  for (const [lang, stats] of Object.entries(report.byLanguage || {})) {
    details.push({
      tone: stats.pct >= report.minDiffCoverage ? 'ok' : 'fail',
      text: `${LANGUAGES[lang] || lang} ${stats.pct}% (${stats.coveredLines}/${stats.totalLines})`,
    });
  }
  return {
    ...base,
    tone: { passed: 'ok', failed: 'fail', advisory: 'warn' }[report.status] || 'other',
    value: `${report.pct}%`,
    caption: `${report.coveredLines}/${report.totalLines} linhas novas · mínimo ${report.minDiffCoverage}%`,
    details,
  };
}

function newCodeTool(t, findings, tone) {
  if (t.status === 'skipped') return { tone: 'warn', text: `${t.tool}: pulado — ${t.reason}` };
  if ('results' in t) return { tone: 'other', text: `${t.tool}: ${t.results} resultado(s) lido(s)` };
  const own = findings.filter((f) => f.tool === t.tool).length;
  return { tone: own ? tone : 'ok', text: `${t.tool}: ${own} achado(s) em ${t.files} arquivo(s)` };
}

function newCodeSummary(report) {
  const base = { key: 'newcode', title: 'Código novo', details: [] };
  if (!report) return missing(base, 'newcode');
  const findings = report.findings || [];
  const block = report.mode === 'block' || Boolean(report.strict);
  let tone = 'ok';
  if (findings.length) tone = block ? 'fail' : 'warn';
  const details = (report.tools || []).map((t) => newCodeTool(t, findings, tone));
  if (!details.length) details.push({ tone: 'other', text: 'nada a analisar (sem JS/TS/Python alterado)' });
  return {
    ...base,
    tone,
    value: String(findings.length),
    caption: `achados nas linhas novas · ${block ? 'block' : 'advisory'}`,
    details,
  };
}

// --verify só aparece se foi usado; credencial ativa vira linha crítica com "revogue agora".
function verificationDetails(report) {
  const verification = report.verification;
  if (!verification) return [];
  const counts = VERIFY_STATES.map((state) => `${verification[state] || 0} ${state}`).join(' · ');
  const details = [{ tone: verification.ativo ? 'fail' : 'ok', text: `--verify: ${counts}` }];
  for (const f of (report.findings || []).filter((item) => item.verification === 'ativo')) {
    details.push({
      tone: 'fail',
      text: `ATIVO: ${f.name} em ${f.relFile || f.file}:${f.line} — revogue agora`,
    });
  }
  return details;
}

function secretsSummary(report) {
  const base = { key: 'secrets', title: 'Segredos', details: [] };
  if (!report) return missing(base, 'secrets');
  const early = skippedOrError(base, report);
  if (early) return early;
  const rules = report.rulesCount ? ` · ${report.rulesCount} regras` : '';
  if (report.status === 'baseline-updated')
    return { ...base, tone: 'ok', value: 'baseline', caption: `${report.baselineCount} aceito(s)${rules}` };
  const count = report.findingsCount ?? 0;
  let tone = 'ok';
  if (count) tone = 'fail';
  else if (report.warningsCount) tone = 'warn';
  const details = [];
  if (report.rulesCount) details.push({ tone: 'other', text: `${report.rulesCount} regras ativas` });
  if (report.warningsCount)
    details.push({ tone: 'warn', text: `${report.warningsCount} aviso(s) de entropia/base64` });
  if (report.baselineAcceptedCount)
    details.push({ tone: 'other', text: `${report.baselineAcceptedCount} aceito(s) pelo baseline` });
  details.push(...verificationDetails(report));
  return { ...base, tone, value: String(count), caption: `achado(s) · ${report.mode}${rules}`, details };
}

function rulesSummary(report) {
  const base = { key: 'rules', title: 'Regras de PR', details: [] };
  if (!report) return missing(base, 'rules');
  const early = skippedOrError(base, report);
  if (early) return early;
  const results = report.results || [];
  const violated = results.filter((r) => r.status === 'violated');
  const fails = violated.filter((r) => r.level === 'fail').length;
  const skipped = results.filter((r) => r.status === 'skipped').length;
  const details = violated.map((r) => ({
    tone: r.level === 'fail' ? 'fail' : 'warn',
    text: `${r.level.toUpperCase()} ${r.id}: ${r.message}${r.detail ? ` (${r.detail})` : ''}`,
  }));
  for (const warning of report.warnings || []) details.push({ tone: 'warn', text: warning });
  return {
    ...base,
    tone: { passed: 'ok', warned: 'warn', failed: 'fail' }[report.status] || 'other',
    value: `${violated.length}/${results.length}`,
    caption: `violadas · ${fails} fail · ${violated.length - fails} warn · ${skipped} puladas`,
    details,
  };
}

// qg testfirst (spec 012): quantos arquivos tiveram o teste num commit depois do código.
function testFirstSummary(report) {
  const base = { key: 'testfirst', title: 'Teste antes', details: [] };
  if (!report) return missing(base, 'testfirst');
  const early = skippedOrError(base, report);
  if (early) return early;
  const c = report.counts || {};
  const details = (report.files || [])
    .filter((f) => f.verdict === 'depois')
    .map((f) => ({
      tone: report.status === 'failed' ? 'fail' : 'warn',
      text: `${f.file}: teste depois do código`,
    }));
  if (c['sem-teste']) details.push({ tone: 'other', text: `${c['sem-teste']} arquivo(s) sem teste no PR` });
  return {
    ...base,
    tone: { passed: 'ok', warned: 'warn', failed: 'fail' }[report.status] || 'other',
    value: String(c.depois || 0),
    caption: `teste depois do código · antes ${c.antes || 0} · junto ${c.junto || 0} · ${report.mode}`,
    details,
  };
}

function toolSummaries(tools = {}) {
  return [
    diffSummary(tools.diff),
    newCodeSummary(tools.newcode),
    secretsSummary(tools.secrets),
    rulesSummary(tools.rules),
    testFirstSummary(tools.testfirst),
  ];
}

function collectState(root) {
  const branch = sh('git', ['rev-parse', '--abbrev-ref', 'HEAD'], root);
  const remote = sh('git', ['remote', 'get-url', 'origin'], root);
  const tokenEnv = process.env.GITHUB_TOKEN || process.env.GH_TOKEN ? 'sim' : 'nao';
  const base = baseBranch(root);
  const checks = collectChecks(root, remote, sh, base);
  const now = new Date();
  // Run parado na fila da base ou desta branch: runner offline?
  const queue = collectQueue(parseRepoSlug(remote), (args) => sh('gh', args, root), now, {
    branches: [base, branch],
  });
  return { branch, base, remote, tokenEnv, ...collectLocal(root), checks, queue, now };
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

const CTRL_C = String.fromCharCode(3);
const ESC_KEY = String.fromCharCode(27);

function deltaText(c, delta) {
  const text = String(delta);
  if (text.startsWith('+')) return c.green(`▲ ${text}`);
  if (text.startsWith('-')) return c.red(`▼ ${text}`);
  return c.gray(`= ${text}`);
}

// Uma métrica do ratchet: percentuais ganham barra; o resto vira número simples.
function ratchetRow(c, row) {
  const metric = String(row.metric).replace(/^oversized\s*/, 'arquivos ');
  const label = row.group === 'Coverage' || row.group === 'Files' ? metric : `${row.group}/${metric}`;
  const mark = row.passed ? c.green('✔') : c.red('✖');
  const current = String(row.current);
  const percent = Number.parseFloat(current);
  const value =
    current.endsWith('%') && Number.isFinite(percent)
      ? `${bar(c, percent)} ${c.bold(current.padStart(6))}`
      : padEnd(c.bold(current.padStart(28)), 28);
  const delta = padEnd(deltaText(c, row.delta), 9);
  return `   ${mark} ${padEnd(c.white(label), 22)} ${value}  ${delta} ${c.gray(`base ${row.baseline}`)}`;
}

function ratchetLines(c, ratchet, width) {
  if (!ratchet)
    return [
      heading(c, 'green', 'Ratchet', '', width),
      `   ${c.gray('scripts/quality-gate.js não encontrado neste projeto')}`,
    ];
  if (ratchet.error)
    return [heading(c, 'green', 'Ratchet', '', width), `   ${c.yellow('⚠')} ${ratchet.error}`];
  const rows = ratchet.rows || [];
  const passed = rows.filter((row) => row.passed).length;
  const ok = passed === rows.length;
  const tally = rows.length ? (ok ? c.green : c.red)(`${passed}/${rows.length} passando`) : '';
  const lines = [heading(c, ok ? 'green' : 'red', 'Ratchet', tally, width)];
  for (const row of rows) lines.push(ratchetRow(c, row));
  if (!rows.length) lines.push(`   ${c.gray('(sem métricas coletadas ainda)')}`);
  return lines;
}

function checksLines(c, checks, base, width) {
  const title = `CI · ${base}`;
  if (checks?.error) return [heading(c, 'blue', title, '', width), `   ${c.yellow('⚠')} ${checks.error}`];
  if (!checks) return [heading(c, 'blue', title, '', width)];
  const counts = summarizeChecks(checks.checks);
  const tally = `${c.green(`✔ ${counts.ok}`)}  ${c.red(`✖ ${counts.fail}`)}  ${c.yellow(`◌ ${counts.running}`)}`;
  const lines = [heading(c, counts.fail ? 'red' : 'blue', title, tally, width)];
  lines.push(
    `   ${c.gray(`último commit ${String(checks.sha).slice(0, 7)} · ${checks.checks.length} checks`)}`,
  );
  for (const check of checks.checks) lines.push(`   ${checkMark(check, c)} ${check.name}`);
  if (!checks.checks.length) lines.push(`   ${c.gray('(nenhum check reportado ainda)')}`);
  return lines;
}

function queueLines(c, queue) {
  if (!queue) return [];
  return [`   ${c.yellow('⏸')} ${queue.workflow} · ${queue.branch}  ${c.yellow(queueMessage(queue))}`];
}

const TONE_MARKS = { ok: ['green', '✔'], fail: ['red', '✖'], warn: ['yellow', '▲'], other: ['gray', '○'] };

// Uma linha por ferramenta (marca, nome, valor, legenda) e os detalhes recuados embaixo.
function toolsLines(c, tools, width) {
  const summaries = toolSummaries(tools);
  const failing = summaries.some((s) => s.tone === 'fail');
  const lines = [heading(c, failing ? 'red' : 'cyan', 'Ferramentas', '', width)];
  for (const s of summaries) {
    const [color, mark] = TONE_MARKS[s.tone];
    const caption = c.gray(truncate(s.caption, Math.max(10, width - 32)));
    lines.push(
      `   ${c[color](mark)} ${padEnd(c.white(s.title), 18)} ${padEnd(c.bold(c[color](s.value)), 8)} ${caption}`,
    );
    for (const d of s.details) {
      const paint = d.tone === 'fail' || d.tone === 'warn' ? c[TONE_MARKS[d.tone][0]] : c.gray;
      lines.push(`       ${paint(truncate(d.text, Math.max(10, width - 6)))}`);
    }
  }
  return lines;
}

// "ferramentas 3/4" (ok sobre as que têm relatório), vermelho se alguma falhou; '' sem relatório.
function toolsTally(c, tools) {
  const ran = toolSummaries(tools).filter((s) => s.value !== '—');
  if (!ran.length) return '';
  const ok = ran.filter((s) => s.tone === 'ok' || s.value === 'SKIPPED').length;
  const paint = ran.some((s) => s.tone === 'fail') ? c.red : ok === ran.length ? c.green : c.yellow;
  return `${c.gray('ferramentas')} ${paint(`${ok}/${ran.length}`)}`;
}

const MERGE = {
  ready: ['green', 'pronto para merge'],
  ready_with_advisory: ['yellow', 'pronto, com avisos'],
};

function snapshotLines(c, snapshot, snapshotAge, width) {
  if (!snapshot) {
    return [
      heading(c, 'magenta', 'PR', '', width),
      `   ${c.gray('nenhum snapshot salvo ainda (rode qg snapshot)')}`,
    ];
  }
  const merge = snapshot.merge || {};
  const [color, label] = MERGE[merge.status] || ['red', 'bloqueado'];
  const right = `${c[color](label)} ${c.gray(`· ${formatAge(snapshotAge) || ''}`)}`;
  const lines = [
    heading(c, 'magenta', `PR #${snapshot.pr?.number ?? '?'}`, right, width),
    `   ${c.white(truncate(snapshot.pr?.title ?? '', width))}`,
  ];
  for (const blocker of merge.blockers || []) lines.push(`   ${c.yellow('•')} ${c.gray(blocker.message)}`);
  return lines;
}

// Resumo de uma linha para dentro da moldura: ratchet, CI e PR.
function summaryLine(c, state) {
  const parts = [];
  const rows = state.ratchet?.rows || [];
  if (rows.length) {
    const passed = rows.filter((row) => row.passed).length;
    parts.push(
      `${c.gray('ratchet')} ${(passed === rows.length ? c.green : c.red)(`${passed}/${rows.length}`)}`,
    );
  }
  if (state.checks?.checks) {
    const counts = summarizeChecks(state.checks.checks);
    const paint = counts.fail ? c.red : c.green;
    parts.push(`${c.gray('CI')} ${paint(`${counts.ok}/${state.checks.checks.length}`)}`);
  }
  if (state.snapshot) {
    const [color, label] = MERGE[state.snapshot.merge?.status] || ['red', 'bloqueado'];
    parts.push(`${c.gray('PR')} ${c.white(`#${state.snapshot.pr?.number ?? '?'}`)} ${c[color](label)}`);
  }
  const tally = toolsTally(c, state.tools);
  if (tally) parts.push(tally);
  return parts.join(c.gray('  ·  '));
}

function render(root, state, c = palette(false), width = 60) {
  const base = state.base || 'main';
  const slug = parseRepoSlug(state.remote);
  const project = slug ? slug.split('/')[1] : path.basename(root);
  const where = `${c.green(state.branch || 'branch desconhecida')} ${c.gray('→')} ${c.yellow(base)}`;
  const remote = slug || (state.remote ? 'fora do GitHub' : 'remoto não configurado');
  const box = [
    spread(
      `${c.bold(c.cyan('◈ Quality Gate'))} ${c.gray('· painel ao vivo')}`,
      c.gray(state.now.toLocaleTimeString()),
      width - 2,
    ),
    `  ${c.bold(c.white(project))} ${c.gray('·')} ${where} ${c.gray(`· ${remote} · token ${state.tokenEnv}`)}`,
  ];
  const summary = summaryLine(c, state);
  if (summary) box.push(`  ${summary}`);
  const keys = [
    ['r', 'atualizar'],
    ['h', 'abrir HTML'],
    ['q', 'sair'],
  ];
  return [
    renderBox(box, { width, paint: c.cyan }),
    '',
    ...ratchetLines(c, state.ratchet, width),
    '',
    ...checksLines(c, state.checks, base, width),
    ...queueLines(c, state.queue),
    '',
    ...snapshotLines(c, state.snapshot, state.snapshotAge, width),
    '',
    ...toolsLines(c, state.tools, width),
    '',
    ` ${c.gray('─'.repeat(width + 2))}`,
    `${hotkeys(c, keys, width, 4)}${c.gray(`   atualiza a cada ${REFRESH_MS / 1000} s`)}`,
  ].join('\n');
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
    console.log(render(root, collectState(root), c, uiWidth()) + (note ? `\n  ${note}` : ''));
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
  collectLocal,
  checkMark,
  keyAction,
  openHtml,
  collectChecks,
  collectState,
  parseRepoSlug,
  render,
  formatAge,
  summarizeChecks,
  toolSummaries,
  toolsTally,
};
