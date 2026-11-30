const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { buildHtml, publishDashboard, renderTools, scrubPaths } = require('./dashboard-publish.cjs');

const SCRIPT = path.join(__dirname, 'dashboard-publish.cjs');

function makeTempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-dashboard-publish-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('publishDashboard cria dashboard/index.html dentro da raiz temporária', (t) => {
  const root = makeTempRoot(t);
  const target = publishDashboard({ root });
  assert.equal(target, path.join(root, '.quality-gate', 'reports', 'dashboard.html'));
  assert.ok(fs.existsSync(target), 'arquivo HTML deve existir');
});

test('o HTML gerado é estruturalmente válido (html de abertura e fechamento)', (t) => {
  const root = makeTempRoot(t);
  const html = fs.readFileSync(publishDashboard({ root }), 'utf8');
  assert.match(html, /^<!doctype html>/i);
  assert.ok(html.includes('<html'), 'deve conter <html');
  assert.ok(html.includes('</html>'), 'deve conter </html>');
  assert.ok(html.includes('<title>Quality Gate Dashboard</title>'));
});

test('o HTML não contém caminho absoluto da máquina', (t) => {
  const root = makeTempRoot(t);
  const html = fs.readFileSync(publishDashboard({ root }), 'utf8');
  assert.ok(!html.includes(root), 'raiz temporária não pode aparecer no HTML');
  assert.ok(!html.includes(os.homedir()), 'home do usuário não pode aparecer no HTML');
  assert.doesNotMatch(html, /\/(?:home|Users|root)\//);
});

test('scrubPaths remove raiz, home e caminhos típicos de erro', () => {
  const root = '/srv/projetos/meu-repo';
  const text = `falhou em ${root}/scripts/x.js e em /home/alguem/arquivo e em C:\\Users\\alguem\\y`;
  const out = scrubPaths(text, root);
  assert.ok(!out.includes(root));
  assert.ok(!out.includes('/home/alguem'));
  assert.ok(!out.includes('C:\\Users'));
  assert.ok(out.includes('<repo>'));
});

test('CLI aceita --root e --out e grava o arquivo no caminho pedido', (t) => {
  const root = makeTempRoot(t);
  const out = path.join(root, 'saida', 'painel.html');
  execFileSync(process.execPath, [SCRIPT, '--root', root, '--out', out], { stdio: 'ignore' });
  assert.ok(fs.existsSync(out));
});

test('renderChecks shows counts, a row per check with status, and escapes names', () => {
  const { renderChecks } = require('./dashboard-publish.cjs');
  const html = renderChecks({
    sha: 'abc1234567',
    counts: { ok: 1, fail: 1, running: 0, other: 0 },
    checks: [
      { name: 'Lint', status: 'completed', conclusion: 'success', url: 'https://github.com/a/b/runs/1' },
      { name: '<script>x</script>', status: 'completed', conclusion: 'failure', url: 'javascript:alert(1)' },
    ],
  });
  assert.match(html, /abc1234/);
  assert.match(html, /<tr class="ok">/);
  assert.match(html, /<tr class="fail">/);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>x/);
  assert.doesNotMatch(html, /href="javascript:/);
});

test('renderChecks shows the error message when checks could not be collected', () => {
  const { renderChecks } = require('./dashboard-publish.cjs');
  assert.match(renderChecks({ error: 'gh indisponível' }), /gh indisponível/);
});

test('renderChecks marks checks still running and says when none are reported yet', () => {
  const { renderChecks } = require('./dashboard-publish.cjs');
  const html = renderChecks({
    sha: 'abc1234567',
    counts: { ok: 0, fail: 0, running: 1, other: 0 },
    checks: [{ name: 'Scorecard', status: 'in_progress', conclusion: null, url: null }],
  });
  assert.match(html, /<tr class="running">/);
  assert.match(html, /em andamento/);
  assert.match(renderChecks({ sha: 'abc1234', counts: {}, checks: [] }), /Nenhum check reportado ainda/);
});

test('openCommand picks the platform opener and openFile spawns it detached', () => {
  const { openCommand, openFile } = require('./dashboard-publish.cjs');
  assert.deepEqual(openCommand('a.html', 'win32'), ['explorer.exe', ['a.html']]);
  assert.deepEqual(openCommand('a.html', 'darwin'), ['open', ['a.html']]);
  assert.deepEqual(openCommand('a.html', 'linux'), ['xdg-open', ['a.html']]);
  const calls = [];
  openFile('a.html', (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { on() {}, unref() {} };
  });
  assert.equal(calls[0].opts.detached, true);
});

test('renderCards colors ratchet, CI and PR by their state', () => {
  const { renderCards } = require('./dashboard-publish.cjs');
  const html = renderCards({
    ratchet: { rows: [{ passed: true }, { passed: false }] },
    checks: { counts: { ok: 2, fail: 0, running: 1 }, checks: [{}, {}, {}] },
    snapshot: { pr: { number: 5 }, merge: { status: 'ready' } },
  });
  assert.match(html, /card fail[^]*1\/2/);
  assert.match(html, /card running[^]*2\/3/);
  assert.match(html, /card ok[^]*pronto[^]*PR #5/);
  const empty = renderCards({ ratchet: null, checks: { counts: {}, checks: [] }, snapshot: null });
  assert.match(empty, /nenhum check na base/);
  assert.match(empty, /sem snapshot/);
});

test('renderChecks adds a chip for a run stuck in the queue, linking to the run', () => {
  const { renderChecks } = require('./dashboard-publish.cjs');
  const queue = {
    minutes: 90,
    workflow: 'CI',
    branch: 'main',
    selfHosted: false,
    url: 'https://github.com/o/r/actions/runs/1',
  };
  const html = renderChecks({ sha: 'abc1234', checks: [], counts: {} }, 'main', queue);
  assert.match(
    html,
    /<a class="chip warn" href="https:\/\/github.com\/o\/r\/actions\/runs\/1">na fila há 1 h — runner offline\?<\/a> CI · main/,
  );
  assert.match(renderChecks({ error: 'gh indisponível' }, 'main', queue), /na fila há 1 h/);
  assert.doesNotMatch(renderChecks({ sha: 'a', checks: [], counts: {} }, 'main'), /na fila/);
});

test('renderTools: um cartão por ferramenta, cor pelo resultado, detalhes escapados e sem caminho absoluto', () => {
  const html = renderTools(
    {
      diff: {
        status: 'passed',
        pct: 95,
        coveredLines: 19,
        totalLines: 20,
        minDiffCoverage: 90,
        coverageReports: [{ file: 'coverage.xml', format: 'cobertura' }],
        byLanguage: { python: { totalLines: 20, coveredLines: 19, pct: 95 } },
      },
      newcode: {
        mode: 'advisory',
        findings: [{ tool: 'eslint' }],
        tools: [{ tool: 'ruff', files: 1, status: 'skipped', reason: 'ruff <não> instalado' }],
      },
      secrets: {
        status: 'failed',
        mode: 'all',
        findingsCount: 1,
        rulesCount: 73,
        findings: [{ name: 'GitHub token', relFile: 'a.js', line: 1, verification: 'ativo' }],
        verification: { ativo: 1, inativo: 0, 'não verificado': 0 },
      },
      rules: { status: 'error', reason: 'git diff falhou em /home/x/repo' },
    },
    '/repo',
  );
  assert.equal((html.match(/<div class="card /g) || []).length, 5);
  assert.match(
    html,
    /<div class="card ok"><div class="card-title">Cobertura do diff<\/div><div class="card-value">95%/,
  );
  assert.match(html, /coverage\.xml \(Cobertura\)/);
  assert.match(html, /<li class="ok">Python 95% \(19\/20\)<\/li>/);
  assert.match(html, /<div class="card running"><div class="card-title">Código novo/);
  assert.match(html, /<li class="warn">ruff: pulado — ruff &lt;não&gt; instalado<\/li>/);
  assert.match(html, /<li class="fail">--verify: 1 ativo · 0 inativo · 0 não verificado<\/li>/);
  assert.match(html, /<li class="fail">ATIVO: GitHub token em a\.js:1 — revogue agora<\/li>/);
  assert.match(html, /73 regras/);
  assert.match(
    html,
    /<div class="card fail"><div class="card-title">Regras de PR<\/div><div class="card-value">erro/,
  );
  assert.doesNotMatch(html, /\/home\/x/);
  assert.match(renderTools({}, '/repo'), /rode qg rules/);
});

test('buildHtml traz a seção de ferramentas', () => {
  const html = buildHtml({ branch: 'b', tokenEnv: 'nao', now: new Date(0), tools: {} }, '/repo');
  assert.match(html, /<h2>Ferramentas · último relatório<\/h2>/);
  assert.match(html, /class="cards tools"/);
});
