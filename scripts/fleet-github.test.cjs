const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  defaultExec,
  collectRepo,
  countAlerts,
  defaultHistoryPath,
  loadCatalog,
  main,
  parseArgs,
  parseCatalog,
  readCoverage,
  defaultFetchJson,
  readHistory,
  readScorecard,
  renderHtml,
  renderText,
  scoreCell,
  statusOf,
  appendHistory,
} = require('./fleet-github.cjs');
const { palette } = require('./lib/console-ui.cjs');

const NOW = new Date('2026-11-01T12:00:00Z');
const noScore = async () => null;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-gh-'));

// exec falso: respostas por trecho do comando; ausente = erro (como o gh com 404).
function fakeExec(answers) {
  return (file, args) => {
    const key = args.join(' ');
    for (const [needle, value] of answers) {
      if (key.includes(needle)) {
        if (value instanceof Error) throw value;
        return value;
      }
    }
    throw new Error('sem resposta: ' + key);
  };
}

const okRuns = JSON.stringify([
  {
    workflowName: 'CI',
    conclusion: 'success',
    status: 'completed',
    createdAt: '2026-11-01T10:00:00Z',
    headSha: 'abcdef123456',
  },
  {
    workflowName: 'Dependabot Updates',
    conclusion: 'failure',
    status: 'completed',
    createdAt: '2026-11-01T09:00:00Z',
    headSha: '111111',
  },
]);

test('parseCatalog accepts names as strings or objects and applies the default ignore list', () => {
  const c = parseCatalog({ owner: 'alguem', repos: ['a', { name: 'b', coverage: 'scripts/baseline.json' }] });
  assert.equal(c.owner, 'alguem');
  assert.deepEqual(c.repos, [
    { name: 'a', coverage: null },
    { name: 'b', coverage: 'scripts/baseline.json' },
  ]);
  assert.deepEqual(c.ignore, ['Dependabot Updates']);
  assert.deepEqual(parseCatalog({ owner: 'x', repos: [], ignoreWorkflows: ['Y'] }).ignore, ['Y']);
});

test('parseCatalog rejects a missing owner, a missing repos list and an unnamed repo', () => {
  assert.throws(() => parseCatalog({ repos: [] }), /sem "owner"/);
  assert.throws(() => parseCatalog({ owner: 'x' }), /sem lista "repos"/);
  assert.throws(() => parseCatalog({ owner: 'x', repos: [{ coverage: 'a' }] }), /sem "name"/);
  assert.throws(() => parseCatalog({ owner: 'x', repos: ['   '] }), /sem "name"/);
});

test('loadCatalog reports a missing file with a clear code', () => {
  try {
    loadCatalog(path.join(tmp(), 'nao-existe.json'));
    assert.fail('esperava erro');
  } catch (err) {
    assert.equal(err.code, 'NO_CATALOG');
    assert.match(err.message, /fleet-github\.example\.json/);
  }
});

test('statusOf covers error, no runs, failure, ok (with skipped) and partial', () => {
  assert.equal(statusOf({ error: 'x' }), 'erro');
  assert.equal(statusOf({ workflows: [] }), 'sem runs');
  assert.equal(statusOf({ workflows: [{ conclusion: 'failure' }] }), 'falha');
  assert.equal(statusOf({ workflows: [{ conclusion: 'success' }, { conclusion: 'skipped' }] }), 'ok');
  assert.equal(statusOf({ workflows: [{ conclusion: 'cancelled' }] }), 'parcial');
});

test('collectRepo reports an inaccessible repo as error', () => {
  const r = collectRepo('o', { name: 'x' }, [], fakeExec([]), NOW);
  assert.equal(r.error, 'inacessível ou sem permissão');
  assert.equal(statusOf(r), 'erro');
});

test('collectRepo gathers branch, gate, latest workflow per name and drops ignored workflows', () => {
  const exec = fakeExec([
    ['repos/o/x --jq .default_branch', 'main'],
    ['contents/.quality-gate/policy.json', 'policy.json'],
    ['run list', okRuns],
    ['code-scanning', '3\n2'],
    ['dependabot', '1'],
  ]);
  const r = collectRepo('o', { name: 'x' }, ['Dependabot Updates'], exec, NOW);
  assert.equal(r.branch, 'main');
  assert.equal(r.gate, true);
  assert.deepEqual(r.workflows, [
    { name: 'CI', conclusion: 'success', at: '2026-11-01T10:00:00Z', sha: 'abcdef1' },
  ]);
  assert.equal(r.codeScanningOpen, 5);
  assert.equal(r.dependabotOpen, 1);
  assert.equal(r.coverage, null);
});

test('collectRepo marks gate false when policy.json is absent and tolerates bad run JSON', () => {
  const exec = fakeExec([
    ['repos/o/x --jq .default_branch', 'main'],
    ['contents/.quality-gate/policy.json', new Error('404')],
    ['run list', 'nao-json'],
    ['code-scanning', new Error('sem permissão')],
    ['dependabot', new Error('sem permissão')],
  ]);
  const r = collectRepo('o', { name: 'x' }, [], exec, NOW);
  assert.equal(r.gate, false);
  assert.deepEqual(r.workflows, []);
  assert.equal(r.codeScanningOpen, null);
  assert.equal(r.dependabotOpen, null);
});

test('collectRepo keeps only the most recent completed run per workflow', () => {
  const runs = JSON.stringify([
    {
      workflowName: 'CI',
      conclusion: null,
      status: 'in_progress',
      createdAt: '2026-11-01T11:00:00Z',
      headSha: 'aaaaaaa',
    },
    {
      workflowName: 'CI',
      conclusion: 'failure',
      status: 'completed',
      createdAt: '2026-11-01T10:00:00Z',
      headSha: 'bbbbbbb',
    },
    {
      workflowName: 'CI',
      conclusion: 'success',
      status: 'completed',
      createdAt: '2026-10-31T10:00:00Z',
      headSha: 'ccccccc',
    },
  ]);
  const exec = fakeExec([
    ['repos/o/x --jq .default_branch', 'main'],
    ['policy.json', ''],
    ['run list', runs],
    ['alerts', '0'],
    ['code-scanning', '0'],
    ['dependabot', '0'],
  ]);
  const r = collectRepo('o', { name: 'x' }, [], exec, NOW);
  assert.deepEqual(
    r.workflows.map((w) => [w.conclusion, w.sha]),
    [['failure', 'bbbbbbb']],
  );
});

test('readCoverage reads lines and branches from a base64 baseline and returns null otherwise', () => {
  const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64');
  const good = fakeExec([
    ['contents/scripts/baseline.json', enc({ coverage: { lines: 91.3, branches: 80.9 } })],
  ]);
  assert.deepEqual(readCoverage('o/x', 'main', 'scripts/baseline.json', good), {
    lines: 91.3,
    branches: 80.9,
    functions: null,
  });
  const nested = fakeExec([['contents/b.json', enc({ metrics: { coverage: { lines: 70 } } })]]);
  assert.equal(readCoverage('o/x', 'main', 'b.json', nested).lines, 70);
  assert.equal(readCoverage('o/x', 'main', null, good), null);
  assert.equal(readCoverage('o/x', 'main', 'missing', fakeExec([])), null);
  const broken = fakeExec([['contents/b.json', Buffer.from('nao json').toString('base64')]]);
  assert.equal(readCoverage('o/x', 'main', 'b.json', broken), null);
  const noLines = fakeExec([['contents/b.json', enc({ coverage: { branches: 1 } })]]);
  assert.equal(readCoverage('o/x', 'main', 'b.json', noLines), null);
});

test('countAlerts sums paginated lengths and returns null when the API refuses', () => {
  assert.equal(countAlerts('o/x', 'dependabot/alerts', fakeExec([['dependabot', '2\n3']])), 5);
  assert.equal(countAlerts('o/x', 'dependabot/alerts', fakeExec([['dependabot', new Error('x')]])), null);
});

test('appendHistory and readHistory round-trip, skip bad lines and return [] when missing', () => {
  const dir = tmp();
  const file = path.join(dir, 'sub', 'h.jsonl');
  assert.deepEqual(readHistory(file), []);
  appendHistory(file, [{ repo: 'a' }, { repo: 'b' }]);
  fs.appendFileSync(file, 'linha quebrada\n');
  assert.deepEqual(
    readHistory(file).map((r) => r.repo),
    ['a', 'b'],
  );
});

test('renderHtml escapes names and shows status, gate, coverage and alerts', () => {
  const html = renderHtml(
    [
      {
        repo: '<script>x</script>',
        gate: true,
        workflows: [{ name: 'CI', conclusion: 'failure' }],
        coverage: { lines: 91.25 },
        codeScanningOpen: 2,
        dependabotOpen: null,
      },
      { repo: 'y', gate: false, workflows: [], error: 'erro' },
    ],
    NOW,
  );
  assert.doesNotMatch(html, /<script>x/);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(html, /falha/);
  assert.match(html, />91\.3%</);
  assert.match(html, /2 \/ n\/d/);
  assert.match(html, /erro/);
  assert.match(html, /<td class="num">n\/d<\/td>/);
});

test('parseArgs reads flags and rejects unknown ones and flags without values', () => {
  const a = parseArgs([
    '--json',
    '--strict',
    '--catalog',
    'c.json',
    '--dashboard',
    'd.html',
    '--history',
    'h.jsonl',
  ]);
  assert.equal(a.json, true);
  assert.equal(a.strict, true);
  assert.equal(a.catalog, 'c.json');
  assert.equal(a.dashboard, 'd.html');
  assert.equal(a.history, 'h.jsonl');
  assert.throws(() => parseArgs(['--nope']), /desconhecido/);
  assert.throws(() => parseArgs(['--catalog']), /precisa de um valor/);
});

test('defaultHistoryPath uses XDG_DATA_HOME when set and the home folder otherwise', () => {
  assert.equal(
    defaultHistoryPath({ XDG_DATA_HOME: '/dados' }),
    path.join('/dados', 'quality-gate', 'fleet-history.jsonl'),
  );
  assert.equal(
    defaultHistoryPath({}),
    path.join(os.homedir(), '.local', 'share', 'quality-gate', 'fleet-history.jsonl'),
  );
});

test('main returns 2 for usage or catalog errors', async () => {
  assert.equal((await main(['--nope'])).code, 2);
  const r = await main(['--catalog', path.join(tmp(), 'x.json')]);
  assert.equal(r.code, 2);
  assert.match(r.out, /catálogo não encontrado/);
  const invalid = path.join(tmp(), 'bad.json');
  fs.writeFileSync(invalid, JSON.stringify({ repos: [] }));
  assert.match((await main(['--catalog', invalid])).out, /^erro: catálogo sem "owner"/);
});

test('main collects, writes history and dashboard, and honours --json and --strict', async () => {
  const dir = tmp();
  const catalog = path.join(dir, 'c.json');
  fs.writeFileSync(catalog, JSON.stringify({ owner: 'o', repos: ['a', 'b'] }));
  const exec = fakeExec([
    ['repos/o/a --jq', 'main'],
    ['repos/o/b --jq', new Error('sem acesso')],
    ['contents/.quality-gate/policy.json', 'policy.json'],
    [
      'run list',
      JSON.stringify([
        { workflowName: 'CI', conclusion: 'failure', status: 'completed', createdAt: 'x', headSha: 'a' },
      ]),
    ],
    ['code-scanning', '0'],
    ['dependabot', '0'],
  ]);
  const history = path.join(dir, 'h.jsonl');
  const dash = path.join(dir, 'd.html');
  const text = await main(['--catalog', catalog, '--history', history, '--dashboard', dash], {
    exec,
    now: NOW,
    fetchJson: noScore,
  });
  assert.equal(text.code, 0);
  assert.match(text.out, /✖ a +falha/);
  assert.match(text.out, /✖ b +erro/);
  assert.match(text.out, /2 repos, 1 em falha/);
  assert.equal(readHistory(history).length, 2);
  assert.match(fs.readFileSync(dash, 'utf8'), /Quality Gate · frota/);
  const strict = await main(['--catalog', catalog, '--history', history, '--strict', '--json'], {
    exec,
    now: NOW,
    fetchJson: noScore,
  });
  assert.equal(strict.code, 1);
  assert.equal(JSON.parse(strict.out)[0].status, 'falha');
});

test('defaultExec runs a command and returns its trimmed output, without touching the network', () => {
  assert.equal(defaultExec(process.execPath, ['-e', 'process.stdout.write("  ok  ")']), 'ok');
});

test('parseCatalog accepts owner/name entries without a top-level owner, and collectRepo uses them', () => {
  const c = parseCatalog({ repos: ['a/x', { name: 'b/y' }] });
  assert.equal(c.owner, '');
  const calls = [];
  const r = collectRepo(
    c.owner,
    c.repos[0],
    [],
    (cmd, args) => {
      calls.push(args.join(' '));
      return null;
    },
    NOW,
  );
  assert.equal(r.full, 'a/x');
  assert.match(calls[0], /repos\/a\/x/);
  assert.throws(() => parseCatalog({ repos: ['solto'] }), /sem "owner"/);
});

test('resolveCatalog falls back to the user catalog only when the project default is missing', () => {
  const { resolveCatalog, userCatalogPath } = require('./fleet-github.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-cfg-'));
  const env = { XDG_CONFIG_HOME: dir };
  assert.equal(resolveCatalog('outro.json', env), 'outro.json');
  assert.equal(resolveCatalog('.quality-gate/fleet-github.json', env), '.quality-gate/fleet-github.json');
  fs.mkdirSync(path.dirname(userCatalogPath(env)), { recursive: true });
  fs.writeFileSync(userCatalogPath(env), '{}');
  assert.equal(resolveCatalog('.quality-gate/fleet-github.json', env), userCatalogPath(env));
});

test('main writes the dashboard and opens it with --open', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-open-'));
  const catalog = path.join(dir, 'c.json');
  fs.writeFileSync(catalog, JSON.stringify({ owner: 'o', repos: ['x'] }));
  const opened = [];
  const out = path.join(dir, 'sub', 'f.html');
  const r = await main(
    ['--catalog', catalog, '--dashboard', out, '--open', '--history', path.join(dir, 'h.jsonl')],
    {
      exec: () => {
        throw new Error('offline');
      },
      now: NOW,
      fetchJson: noScore,
      open: (file) => opened.push(file),
    },
  );
  assert.equal(r.code, 0);
  assert.ok(fs.existsSync(out));
  assert.deepEqual(opened, [path.resolve(out)]);
});

test('fleet HTML defaults to the user data dir, next to the history, never inside a repo', () => {
  const { defaultDashboardPath, defaultHistoryPath } = require('./fleet-github.cjs');
  const env = { XDG_DATA_HOME: path.join(os.tmpdir(), 'dados') };
  assert.equal(path.dirname(defaultDashboardPath(env)), path.dirname(defaultHistoryPath(env)));
  assert.equal(path.basename(defaultDashboardPath(env)), 'fleet.html');
  const { resolve } = require('./qg.cjs');
  assert.ok(!resolve(['fleet'], path.join(__dirname, '..'), os.tmpdir()).run.args[1].startsWith(os.tmpdir()));
});

test('fleet open reopens the last page without querying GitHub', async () => {
  const opened = [];
  const exec = () => assert.fail('não consulta o GitHub');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qg-open-')), 'fleet.html');
  assert.equal((await main(['open', file], { exec, open: (f) => opened.push(f) })).code, 2);
  fs.writeFileSync(file, '<html>');
  assert.equal((await main(['open', file], { exec, open: (f) => opened.push(f) })).code, 0);
  assert.deepEqual(opened, [path.resolve(file)]);
});

test('assertNotTracked refuses HTML inside a repo unless the path is git-ignored', () => {
  const { assertNotTracked } = require('./lib/html-theme.cjs');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-track-'));
  childProcess.execFileSync('git', ['init', '-q', repo]);
  fs.writeFileSync(path.join(repo, '.gitignore'), 'reports/\n');
  assert.throws(() => assertNotTracked(path.join(repo, 'dashboard', 'index.html')), /não está no .gitignore/);
  assert.doesNotThrow(() => assertNotTracked(path.join(repo, 'reports', 'x.html')));
  assert.doesNotThrow(() => assertNotTracked(path.join(os.tmpdir(), 'qg-fora', 'x.html')));
});

// ── Fila parada (US1) e Scorecard (US2) ───────────────────────────────────────

const queuedRun = (createdAt) =>
  JSON.stringify([
    {
      databaseId: 9,
      workflowName: 'Quality Gate',
      headBranch: 'feat/x',
      status: 'queued',
      createdAt,
      url: 'https://github.com/o/x/actions/runs/9',
    },
  ]);

function queueExec(createdAt) {
  return fakeExec([
    ['repos/o/x --jq .default_branch', 'main'],
    ['contents/.quality-gate/policy.json', 'policy.json'],
    ['--status queued', queuedRun(createdAt)],
    ['run list', okRuns],
    ['runs/9/jobs', 'self-hosted'],
    ['code-scanning', '0'],
    ['dependabot', '0'],
  ]);
}

test('a run queued for 3 h marks the repo as parado, sorted with the problems', () => {
  const stuck = collectRepo(
    'o',
    { name: 'x' },
    ['Dependabot Updates'],
    queueExec('2026-11-01T09:00:00Z'),
    NOW,
  );
  assert.equal(stuck.queued.minutes, 180);
  assert.equal(stuck.queued.selfHosted, true);
  assert.equal(statusOf(stuck), 'parado');
  assert.equal(statusOf({ ...stuck, workflows: [{ conclusion: 'failure' }] }), 'falha');
  const fresh = collectRepo(
    'o',
    { name: 'x' },
    ['Dependabot Updates'],
    queueExec('2026-11-01T11:50:00Z'),
    NOW,
  );
  assert.equal(fresh.queued, null);
  assert.equal(statusOf(fresh), 'ok');
  const ok = { ...fresh, repo: 'a-verde' };
  const text = renderText([ok, stuck], 0, { history: 'h.jsonl' }, palette(false), 60);
  assert.ok(text.indexOf('⏸ x') < text.indexOf('a-verde'), text);
  assert.match(
    text,
    /⏸ x +parado .*na fila há 3 h — runner offline\? \(self-hosted: confira gh api repos\/o\/x\/actions\/runners\)/,
  );
  const html = renderHtml([stuck], NOW);
  assert.match(html, /<span class="chip running">parado<\/span>/);
  assert.match(
    html,
    /<a class="chip warn" href="https:\/\/github.com\/o\/x\/actions\/runs\/9">na fila há 3 h — runner offline\?/,
  );
});

test('scoreCell and the HTML colour the Scorecard note and list checks below 5', () => {
  const c = palette(false);
  assert.match(scoreCell(c, { score: 7.4 }), /^7\.4/);
  assert.match(scoreCell(c, null), /^—/);
  const colors = { ...c, green: (s) => `G${s}`, yellow: (s) => `Y${s}`, red: (s) => `R${s}` };
  assert.match(scoreCell(colors, { score: 7 }), /^G7\.0/);
  assert.match(scoreCell(colors, { score: 4.5 }), /^Y4\.5/);
  assert.match(scoreCell(colors, { score: 2 }), /^R2\.0/);
  const html = renderHtml(
    [
      {
        repo: 'x',
        workflows: [],
        scorecard: { score: 3.9, low: [{ name: 'Code-Review', score: 0 }] },
      },
      { repo: 'y', workflows: [], scorecard: null },
    ],
    NOW,
  );
  assert.match(html, /<span class="chip fail">3\.9<\/span>/);
  assert.match(html, /Code-Review 0/);
  assert.match(html, /<td class="num">—<\/td>/);
});

test('readScorecard keeps the score and checks below 5, and returns null on 404 or timeout', async () => {
  const urls = [];
  const fetchJson = async (url) => {
    urls.push(url);
    return {
      score: 7.44,
      checks: [
        { name: 'Code-Review', score: 0 },
        { name: 'Pinned-Dependencies', score: -1 },
        { name: 'License', score: 10 },
      ],
    };
  };
  assert.deepEqual(await readScorecard('o/x', fetchJson), {
    score: 7.4,
    low: [{ name: 'Code-Review', score: 0 }],
  });
  assert.equal(urls[0], 'https://api.securityscorecards.dev/projects/github.com/o/x');
  assert.equal(await readScorecard('o/x', async () => null), null);
  assert.equal(await readScorecard('o/x', async () => ({ score: 'x' })), null);
  assert.equal(
    await readScorecard('o/x', async () => {
      throw new Error('timeout');
    }),
    null,
  );
});

test('defaultFetchJson reads JSON, returns null on 404 and gives up after the timeout', async () => {
  const http = require('node:http');
  const server = http.createServer((req, res) => {
    if (req.url === '/ok') return res.end('{"score":5}');
    if (req.url === '/slow') return setTimeout(() => res.end('{}'), 500);
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  try {
    assert.deepEqual(await defaultFetchJson(`${base}/ok`), { score: 5 });
    assert.equal(await defaultFetchJson(`${base}/nada`), null);
    const started = Date.now();
    assert.equal(await defaultFetchJson(`${base}/slow`, 100), null);
    assert.ok(Date.now() - started < 450);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('main fetches the Scorecard once per repo, writes it to history and skips it with QG_SCORECARD=0', async () => {
  const dir = tmp();
  const catalog = path.join(dir, 'c.json');
  fs.writeFileSync(catalog, JSON.stringify({ owner: 'o', repos: ['x', 'x', 'bad'] }));
  const exec = fakeExec([
    ['repos/o/bad', new Error('404')],
    ['repos/o/x --jq .default_branch', 'main'],
    ['contents/.quality-gate/policy.json', 'policy.json'],
    ['run list', okRuns],
    ['code-scanning', '0'],
    ['dependabot', '0'],
  ]);
  const calls = [];
  const fetchJson = async (url) => {
    calls.push(url);
    return { score: 8, checks: [] };
  };
  const history = path.join(dir, 'h.jsonl');
  const r = await main(['--catalog', catalog, '--history', history, '--json'], { exec, now: NOW, fetchJson });
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(r.out)[0].scorecard.score, 8);
  assert.equal(readHistory(history)[1].scorecard.score, 8);
  const text = await main(['--catalog', catalog, '--history', history], { exec, now: NOW, fetchJson });
  assert.match(text.out, /scorecard/);
  assert.match(text.out, /✔ x +ok .* 8\.0 /);
  const off = await main(['--catalog', catalog, '--history', history, '--json'], {
    exec,
    now: NOW,
    fetchJson,
    env: { QG_SCORECARD: '0' },
  });
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(off.out)[0].scorecard, null);
});

test('ghInvocation honors QG_GH and runs a .cjs gh with the current node', () => {
  const { ghInvocation } = require('./fleet-github.cjs');
  assert.deepEqual(ghInvocation('gh', ['api', 'x'], {}), { file: 'gh', args: ['api', 'x'] });
  assert.deepEqual(ghInvocation('gh', ['api'], { QG_GH: '/opt/gh/bin/gh' }), {
    file: '/opt/gh/bin/gh',
    args: ['api'],
  });
  assert.deepEqual(ghInvocation('gh', ['api'], { QG_GH: '/t/gh.cjs' }), {
    file: process.execPath,
    args: ['/t/gh.cjs', 'api'],
  });
  assert.deepEqual(ghInvocation('git', ['log'], { QG_GH: '/t/gh.cjs' }), { file: 'git', args: ['log'] });
});
