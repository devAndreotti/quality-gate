const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const { collectState, render, formatAge } = require('./dashboard.cjs');

function makeTempRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-dashboard-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function baseState(overrides = {}) {
  return {
    branch: 'feature/x',
    remote: 'https://example.invalid/owner/repo.git',
    tokenEnv: 'nao',
    ratchet: null,
    snapshot: null,
    snapshotAge: null,
    now: new Date('2026-01-02T03:04:05'),
    ...overrides,
  };
}

test('formatAge reports seconds, minutes and hours relative to now', () => {
  assert.equal(formatAge(null), null);

  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
  assert.equal(formatAge(tenMinutesAgo), '10min atrás');

  const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000);
  assert.equal(formatAge(threeHoursAgo), '3h atrás');

  const future = new Date(Date.now() + 60 * 60 * 1000);
  assert.equal(formatAge(future), '0s atrás', 'future timestamps are clamped to zero');
});

test('collectState returns nulls and no snapshot for a bare directory', (t) => {
  const root = makeTempRepo(t);
  const state = collectState(root);

  assert.equal(state.ratchet, null, 'no scripts/quality-gate.js means no ratchet');
  assert.equal(state.snapshot, null);
  assert.equal(state.snapshotAge, null);
  assert.ok(state.now instanceof Date);
  assert.ok(['sim', 'nao'].includes(state.tokenEnv));
});

test('collectState reads the remote URL and the saved PR snapshot', (t) => {
  const root = makeTempRepo(t);
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['remote', 'add', 'origin', 'https://example.invalid/owner/repo.git'], { cwd: root });

  const reportsDir = path.join(root, '.quality-gate', 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  const snapshot = { pr: { number: 42, title: 'Titulo' }, merge: { status: 'ready', blockers: [] } };
  fs.writeFileSync(path.join(reportsDir, 'pr-snapshot.json'), JSON.stringify(snapshot));

  const state = collectState(root);
  assert.equal(state.remote, 'https://example.invalid/owner/repo.git');
  assert.deepEqual(state.snapshot, snapshot);
  assert.ok(state.snapshotAge instanceof Date);
});

test('collectState captures a ratchet error when scripts/quality-gate.js throws', (t) => {
  const root = makeTempRepo(t);
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(
    path.join(root, 'scripts', 'quality-gate.js'),
    "module.exports = { runQualityGate() { throw new Error('boom from gate'); } };\n",
  );

  const state = collectState(root);
  assert.deepEqual(state.ratchet, { error: 'boom from gate' });
});

test('render shows ratchet rows with pass and fail icons and the metric label', () => {
  const output = render(
    '/repo',
    baseState({
      ratchet: {
        rows: [
          { group: 'cov', metric: 'lines', baseline: 80, current: 85, delta: '+5', passed: true },
          { group: 'cov', metric: 'branches', baseline: 70, current: 60, delta: '-10', passed: false },
        ],
      },
    }),
  );

  assert.match(output, /✔ cov\/lines\s+85\s+▲ \+5\s+base 80/);
  assert.match(output, /✖ cov\/branches\s+60\s+▼ -10\s+base 70/);
  assert.match(output, /RATCHET\s+1\/2 passando/);
  assert.doesNotMatch(output, /sem métricas coletadas/);
});

test('render handles empty input: no ratchet rows, no snapshot, unknown branch and remote', () => {
  const output = render(
    '/repo',
    baseState({
      branch: null,
      remote: null,
      ratchet: { rows: [] },
      snapshot: null,
    }),
  );

  assert.match(output, /\(sem métricas coletadas ainda\)/);
  assert.match(output, /nenhum snapshot salvo ainda/);
  assert.match(output, /branch desconhecida → main/);
  assert.match(output, /remoto não configurado/);
});

test('render reports a missing quality-gate script and a ratchet error', () => {
  const missing = render('/repo', baseState({ ratchet: null }));
  assert.match(missing, /scripts\/quality-gate\.js não encontrado neste projeto/);

  const failed = render('/repo', baseState({ ratchet: { error: 'kaboom' } }));
  assert.match(failed, /⚠ kaboom/);
});

test('render shows snapshot status label, PR header and merge blockers', () => {
  const ready = render(
    '/repo',
    baseState({
      snapshot: { pr: { number: 7, title: 'Feature' }, merge: { status: 'ready' } },
      snapshotAge: new Date(Date.now() - 5 * 60 * 1000),
    }),
  );
  assert.match(ready, /PR #7/);
  assert.match(ready, /Feature/);
  assert.match(ready, /pronto para merge/);
  assert.match(ready, /5min atrás/);

  const blocked = render(
    '/repo',
    baseState({
      snapshot: {
        pr: { number: 8, title: 'Bloqueado' },
        merge: { status: 'blocked', blockers: [{ message: 'CI vermelho' }] },
      },
      snapshotAge: new Date(Date.now() - 30 * 1000),
    }),
  );
  assert.match(blocked, /bloqueado/);
  assert.match(blocked, /• CI vermelho/);

  const advisory = render(
    '/repo',
    baseState({
      snapshot: { merge: { status: 'ready_with_advisory' } },
      snapshotAge: new Date(Date.now() - 60 * 1000),
    }),
  );
  assert.match(advisory, /pronto, com avisos/);
  assert.match(advisory, /PR #\?/, 'missing PR number falls back to ?');
});

const { collectChecks, parseRepoSlug, summarizeChecks } = require('./dashboard.cjs');

test('parseRepoSlug reads owner/repo from ssh and https GitHub remotes and rejects others', () => {
  assert.equal(parseRepoSlug('git@github.com:devAndreotti/quality-gate.git'), 'devAndreotti/quality-gate');
  assert.equal(parseRepoSlug('https://github.com/devAndreotti/quality-gate'), 'devAndreotti/quality-gate');
  assert.equal(parseRepoSlug('https://gitlab.com/a/b.git'), null);
  assert.equal(parseRepoSlug(null), null);
});

test('summarizeChecks counts ok, failures, running and other conclusions', () => {
  assert.deepEqual(
    summarizeChecks([
      { status: 'completed', conclusion: 'success' },
      { status: 'completed', conclusion: 'failure' },
      { status: 'in_progress', conclusion: null },
      { status: 'completed', conclusion: 'skipped' },
      { status: 'completed', conclusion: 'timed_out' },
    ]),
    { ok: 1, fail: 2, running: 1, other: 1 },
  );
});

test('collectChecks keeps the last result per check name and reads the main commit', () => {
  const calls = [];
  const exec = (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === 'git') return 'abc1234';
    return [
      'Lint\tcompleted\tfailure\thttps://github.com/x/y/runs/1',
      'Lint\tcompleted\tsuccess\thttps://github.com/x/y/runs/2',
      'CodeQL\tcompleted\tsuccess\t',
    ].join('\n');
  };
  const r = collectChecks('/tmp/none', 'git@github.com:devAndreotti/quality-gate.git', exec);
  assert.equal(r.sha, 'abc1234');
  assert.equal(r.checks.length, 2);
  assert.equal(r.checks.find((c) => c.name === 'Lint').conclusion, 'success');
  assert.ok(
    calls.some(
      ([cmd, args]) =>
        cmd === 'gh' && args.join(' ').includes('repos/devAndreotti/quality-gate/commits/abc1234/check-runs'),
    ),
  );
});

test('collectChecks fails closed with a clear error when gh is unavailable or the remote is not GitHub', () => {
  const noGh = collectChecks('/tmp/none', 'git@github.com:a/b.git', (cmd) => (cmd === 'git' ? 'abc' : null));
  assert.match(noGh.error, /gh indisponível/);
  const notGithub = collectChecks('/tmp/none', 'https://gitlab.com/a/b.git', () => 'x');
  assert.match(notGithub.error, /remoto GitHub não identificado/);
});

test('render lists each check with its status icon, and shows the error when checks fail to load', () => {
  const base = {
    branch: 'main',
    remote: null,
    tokenEnv: 'nao',
    ratchet: null,
    snapshot: null,
    snapshotAge: null,
    now: new Date(),
  };
  const ok = render('/tmp/none', {
    ...base,
    checks: {
      sha: 'abc1234def',
      checks: [
        { name: 'Lint', status: 'completed', conclusion: 'success' },
        { name: 'CodeQL', status: 'completed', conclusion: 'failure' },
        { name: 'Scorecard', status: 'in_progress', conclusion: null },
        { name: 'Dashboard', status: 'completed', conclusion: 'skipped' },
      ],
    },
  });
  assert.match(ok, /commit abc1234 · 4 checks/);
  assert.match(ok, /✔ Lint/);
  assert.match(ok, /✖ CodeQL/);
  assert.match(ok, /◌ Scorecard/);
  assert.match(ok, /○ Dashboard/);
  const failed = render('/tmp/none', { ...base, checks: { error: 'gh indisponível' } });
  assert.match(failed, /gh indisponível/);
  const empty = render('/tmp/none', { ...base, checks: { sha: 'abc1234', checks: [] } });
  assert.match(empty, /nenhum check reportado ainda/);
});

test('keyAction maps q, Ctrl+C and Esc to quit, r to refresh, h to html', () => {
  const { keyAction } = require('./dashboard.cjs');
  for (const key of ['q', String.fromCharCode(3), String.fromCharCode(27)])
    assert.equal(keyAction(key), 'quit');
  assert.equal(keyAction('r'), 'refresh');
  assert.equal(keyAction('h'), 'html');
  assert.equal(keyAction('x'), null);
});

test('openHtml publishes into .quality-gate/reports and opens the file', () => {
  const { openHtml } = require('./dashboard.cjs');
  const opened = [];
  const out = openHtml('/repo', { publish: ({ out: target }) => target, open: (file) => opened.push(file) });
  assert.equal(out, path.join('/repo', '.quality-gate', 'reports', 'dashboard.html'));
  assert.deepEqual(opened, [out]);
});

test('render warns about a run stuck in the queue, below the CI checks', () => {
  const queue = {
    minutes: 180,
    workflow: 'Quality Gate',
    branch: 'feature/x',
    selfHosted: false,
    url: 'https://github.com/o/r/actions/runs/1',
  };
  const out = render('/tmp/none', baseState({ checks: { sha: 'abc1234', checks: [] }, queue }));
  assert.match(out, /⏸ Quality Gate · feature\/x {2}na fila há 3 h — runner offline\?/);
  assert.doesNotMatch(render('/tmp/none', baseState({ checks: { sha: 'abc1234', checks: [] } })), /na fila/);
});

test('collectState has no queue alert without a GitHub remote', (t) => {
  assert.equal(collectState(makeTempRepo(t)).queue, null);
});

// Relatórios de exemplo das quatro ferramentas (formato do --report de cada uma).
const SAMPLE_TOOLS = {
  diff: {
    status: 'failed',
    pct: 80,
    coveredLines: 8,
    totalLines: 10,
    minDiffCoverage: 90,
    coverageReports: [
      { file: 'coverage/lcov.info', format: 'lcov' },
      { file: 'coverage.xml', format: 'cobertura' },
    ],
    byLanguage: {
      js: { totalLines: 6, coveredLines: 6, pct: 100 },
      python: { totalLines: 4, coveredLines: 2, pct: 50 },
    },
  },
  newcode: {
    mode: 'advisory',
    findings: [{ tool: 'eslint', file: 'src/a.ts', line: 3 }],
    tools: [
      { tool: 'eslint', files: 2, status: 'ok' },
      { tool: 'ruff', files: 1, status: 'skipped', reason: 'ruff não instalado' },
      { tool: 'sarif:semgrep.sarif', results: 4, status: 'ok' },
    ],
  },
  secrets: {
    status: 'failed',
    mode: 'all',
    findingsCount: 2,
    findings: [
      { name: 'GitHub token', relFile: 'a.js', line: 1, verification: 'ativo' },
      { name: 'npm token', relFile: 'b.js', line: 2, verification: 'inativo' },
    ],
    warningsCount: 1,
    baselineAcceptedCount: 3,
    rulesCount: 73,
    verification: { ativo: 1, inativo: 1, 'não verificado': 0 },
  },
  rules: {
    status: 'failed',
    results: [
      { id: 'tests', level: 'fail', status: 'violated', message: 'src sem teste', detail: 'src/a.ts' },
      { id: 'size', level: 'warn', status: 'violated', message: 'PR grande' },
      { id: 'title', level: 'warn', status: 'skipped', message: 'título' },
      { id: 'lock', level: 'fail', status: 'passed', message: 'lockfile' },
    ],
    warnings: ['sem dados do PR'],
  },
};

const { toolSummaries, toolsTally, collectLocal } = require('./dashboard.cjs');
const { palette } = require('./lib/console-ui.cjs');

test('toolSummaries: diff com formatos e linguagens, código novo por ferramenta, verify e regras', () => {
  const [diff, newcode, secrets, rules] = toolSummaries(SAMPLE_TOOLS);
  assert.deepEqual([diff.tone, diff.value], ['fail', '80%']);
  assert.deepEqual(
    diff.details.map((d) => d.text),
    [
      'relatórios: coverage/lcov.info (LCOV), coverage.xml (Cobertura)',
      'JS/TS 100% (6/6)',
      'Python 50% (2/4)',
    ],
  );
  assert.equal(diff.details[2].tone, 'fail');
  assert.deepEqual([newcode.tone, newcode.value], ['warn', '1']);
  assert.deepEqual(
    newcode.details.map((d) => d.text),
    [
      'eslint: 1 achado(s) em 2 arquivo(s)',
      'ruff: pulado — ruff não instalado',
      'sarif:semgrep.sarif: 4 resultado(s) lido(s)',
    ],
  );
  assert.equal(secrets.tone, 'fail');
  assert.match(secrets.caption, /73 regras/);
  const texts = secrets.details.map((d) => d.text);
  assert.ok(texts.includes('--verify: 1 ativo · 1 inativo · 0 não verificado'));
  assert.ok(texts.includes('ATIVO: GitHub token em a.js:1 — revogue agora'));
  assert.equal(secrets.details.find((d) => d.text.startsWith('ATIVO')).tone, 'fail');
  assert.deepEqual([rules.tone, rules.value], ['fail', '2/4']);
  assert.equal(rules.caption, 'violadas · 1 fail · 1 warn · 1 puladas');
  assert.deepEqual(
    rules.details.map((d) => [d.tone, d.text]),
    [
      ['fail', 'FAIL tests: src sem teste (src/a.ts)'],
      ['warn', 'WARN size: PR grande'],
      ['warn', 'sem dados do PR'],
    ],
  );
});

test('toolSummaries: sem relatório pede o comando; skipped, erro, baseline e verify ausente', () => {
  const empty = toolSummaries({});
  assert.deepEqual(
    empty.map((s) => s.caption),
    ['rode qg diff', 'rode qg newcode', 'rode qg secrets', 'rode qg rules', 'rode qg testfirst'],
  );
  assert.ok(empty.every((s) => s.tone === 'other' && s.value === '—'));
  const [diff, newcode, secrets, rules] = toolSummaries({
    diff: { status: 'skipped', reason: 'ci.diffCoverage.enabled = false' },
    newcode: { mode: 'block', findings: [{ tool: 'ruff' }], tools: [] },
    secrets: { status: 'baseline-updated', baselineCount: 2, rulesCount: 73 },
    rules: { status: 'error', reason: 'regra inválida' },
  });
  assert.deepEqual([diff.value, diff.caption], ['SKIPPED', 'ci.diffCoverage.enabled = false']);
  assert.equal(newcode.tone, 'fail');
  assert.equal(newcode.details[0].text, 'nada a analisar (sem JS/TS/Python alterado)');
  assert.deepEqual([secrets.value, secrets.caption], ['baseline', '2 aceito(s) · 73 regras']);
  assert.deepEqual([rules.tone, rules.value, rules.caption], ['fail', 'erro', 'regra inválida']);
  const clean = toolSummaries({
    secrets: { status: 'passed', mode: 'diff', findingsCount: 0, rulesCount: 73 },
    diff: {
      status: 'passed',
      pct: 100,
      coveredLines: 1,
      totalLines: 1,
      minDiffCoverage: 90,
      coverageFiles: ['x'],
    },
  });
  assert.ok(!clean[2].details.some((d) => d.text.includes('--verify')));
  assert.equal(clean[2].tone, 'ok');
  assert.equal(clean[0].details[0].text, 'relatórios: x');
  const warned = toolSummaries({
    secrets: { status: 'passed-with-warnings', findingsCount: 0, warningsCount: 1 },
  });
  assert.equal(warned[2].tone, 'warn');
});

test('render mostra a seção Ferramentas e o placar no cabeçalho', () => {
  const out = render('/repo/name', baseState({ tools: SAMPLE_TOOLS }), palette(false), 90);
  assert.match(out, /FERRAMENTAS/);
  assert.match(out, /✖ Cobertura do diff\s+80%/);
  assert.match(out, /relatórios: coverage\/lcov\.info \(LCOV\), coverage\.xml \(Cobertura\)/);
  assert.match(out, /▲ Código novo\s+1/);
  assert.match(out, /ruff: pulado — ruff não instalado/);
  assert.match(out, /ATIVO: GitHub token em a\.js:1 — revogue agora/);
  assert.match(out, /✖ Regras de PR\s+2\/4/);
  assert.match(out, /ferramentas 0\/4/);
  assert.match(render('/repo/name', baseState(), palette(false), 90), /○ Segredos\s+—\s+rode qg secrets/);
});

test('toolsTally: vazio sem relatório; verde, amarelo e vermelho', () => {
  const c = palette(false);
  assert.equal(toolsTally(c, {}), '');
  assert.equal(toolsTally(c, { rules: { status: 'skipped', reason: 'x' } }), 'ferramentas 1/1');
  const colored = palette(true);
  assert.match(toolsTally(colored, { newcode: { findings: [{ tool: 'eslint' }], tools: [] } }), /33m/);
  assert.match(toolsTally(colored, { rules: { status: 'passed', results: [] } }), /32m/);
  assert.match(toolsTally(colored, SAMPLE_TOOLS), /31m/);
});

test('collectLocal lê os relatórios das ferramentas em .quality-gate/reports', (t) => {
  const dir = makeTempRepo(t);
  const reports = path.join(dir, '.quality-gate', 'reports');
  fs.mkdirSync(reports, { recursive: true });
  fs.writeFileSync(path.join(reports, 'pr-rules.json'), JSON.stringify(SAMPLE_TOOLS.rules));
  fs.writeFileSync(path.join(reports, 'secrets.json'), '{quebrado');
  const { tools } = collectLocal(dir);
  assert.equal(tools.rules.status, 'failed');
  assert.equal(tools.secrets, null);
  assert.equal(tools.diff, null);
});

test('TUI em Ink mostra a caixa FERRAMENTAS com os relatórios', (t) => {
  const dir = makeTempRepo(t);
  const reports = path.join(dir, '.quality-gate', 'reports');
  fs.mkdirSync(reports, { recursive: true });
  fs.writeFileSync(path.join(reports, 'secrets.json'), JSON.stringify(SAMPLE_TOOLS.secrets));
  // QG_TUI_ONCE=1: um quadro e sai (sem TTY o Ink só imprime ao desmontar).
  const r = spawnSync(process.execPath, [path.join(__dirname, 'dashboard-tui.mjs'), dir], {
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, QG_TUI_ONCE: '1' },
  });
  assert.match(r.stdout, /FERRAMENTAS/);
  assert.match(r.stdout, /1 ativo · 1 inativo · 0 não verificado/);
  assert.match(r.stdout, /rode qg rules/);
});

test('toolSummaries: Teste antes conta os arquivos com teste depois do código (spec 012)', () => {
  const report = (status, mode) => ({
    status,
    mode,
    counts: { antes: 1, junto: 2, depois: 1, 'sem-teste': 3 },
    files: [
      { file: 'src/a.js', verdict: 'depois' },
      { file: 'src/b.js', verdict: 'antes' },
    ],
  });
  const warned = toolSummaries({ testfirst: report('warned', 'advisory') })[4];
  assert.deepEqual(
    [warned.title, warned.tone, warned.value, warned.caption],
    ['Teste antes', 'warn', '1', 'teste depois do código · antes 1 · junto 2 · advisory'],
  );
  assert.deepEqual(
    warned.details.map((d) => [d.tone, d.text]),
    [
      ['warn', 'src/a.js: teste depois do código'],
      ['other', '3 arquivo(s) sem teste no PR'],
    ],
  );
  const failed = toolSummaries({ testfirst: report('failed', 'block') })[4];
  assert.deepEqual([failed.tone, failed.details[0].tone], ['fail', 'fail']);
  const passed = toolSummaries({ testfirst: { status: 'passed', mode: 'off', files: [] } })[4];
  assert.deepEqual([passed.tone, passed.value, passed.details], ['ok', '0', []]);
  const skipped = toolSummaries({ testfirst: { status: 'skipped', reason: 'nada' } })[4];
  assert.equal(skipped.value, 'SKIPPED');
  const odd = toolSummaries({ testfirst: { status: 'x', mode: 'off' } })[4];
  assert.equal(odd.tone, 'other');
});
