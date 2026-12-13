const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { VERIFIERS, verifyFindings } = require('./lib/secret-verify.cjs');
const { SECRET_PATTERNS, main, parseArgs, runSecretScan, runSecretScanAsync } = require('./secret-scan.cjs');

// Tokens montados em tempo de execução (o arquivo não guarda literal que o scanner acusaria).
const BODY = 'Qz7mK2pW9xR4'.repeat(4);
const GH = ['gh', 'p_', BODY.slice(0, 36)].join('');
const GH2 = ['gh', 'p_', BODY.slice(4, 40)].join('');
const NPM = ['np', 'm_', BODY.slice(0, 36)].join('');
const SLACK = ['xo', 'xb-', '1234567890-', BODY.slice(0, 24)].join('');
const STRIPE = ['sk_', 'live_', BODY.slice(0, 24)].join('');
const OPENAI_PROJ = ['sk-', 'proj-', BODY.slice(0, 40)].join('');
const OPENAI_BARE = ['sk-', BODY.slice(0, 40)].join('');
const GITLAB = ['gl', 'pat-', BODY.slice(0, 20)].join('');

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  fn.calls = calls;
  return fn;
}
const reply = (status, body) => ({ status, json: async () => body });

function repo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-verify-'));
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
  return dir;
}

test('200 = ativo, severidade crítica e "revogue agora"; o pedido vai para o provedor certo', async () => {
  const fetch = fakeFetch(() => reply(200, {}));
  const findings = [{ id: 'github_pat', secret: GH }];
  const { requests } = await verifyFindings(findings, { fetch });
  assert.equal(requests, 1);
  assert.equal(findings[0].verification, 'ativo');
  assert.equal(findings[0].severity, 'critical');
  assert.equal(findings[0].recommendation, 'revogue agora');
  assert.equal(fetch.calls[0].url, 'https://api.github.com/user');
  assert.equal(fetch.calls[0].init.headers.Authorization, `token ${GH}`);
  assert.equal(fetch.calls[0].init.redirect, 'error');
});

test('401 = inativo', async () => {
  const findings = [{ id: 'npm_token', secret: NPM, severity: 'error' }];
  await verifyFindings(findings, { fetch: fakeFetch(() => reply(401)) });
  assert.equal(findings[0].verification, 'inativo');
  assert.equal(findings[0].severity, 'error');
});

test('timeout = não verificado, sem retry', async () => {
  const fetch = fakeFetch(
    (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      }),
  );
  const findings = [{ id: 'github_pat', secret: GH }];
  await verifyFindings(findings, { fetch, timeoutMs: 20 });
  assert.equal(findings[0].verification, 'não verificado');
  assert.equal(findings[0].verificationReason, 'timeout');
  assert.equal(fetch.calls.length, 1);
});

test('429 e erro de rede = não verificado; a mensagem do erro não entra no resultado', async () => {
  const limited = [{ id: 'github_pat', secret: GH }];
  await verifyFindings(limited, { fetch: fakeFetch(() => reply(429)) });
  assert.equal(limited[0].verification, 'não verificado');
  assert.equal(limited[0].verificationReason, 'HTTP 429');

  const offline = [{ id: 'github_pat', secret: GH }];
  await verifyFindings(offline, {
    fetch: fakeFetch(() => {
      throw new Error(`falhou com ${GH}`);
    }),
  });
  assert.equal(offline[0].verificationReason, 'rede');
  assert.ok(!JSON.stringify(offline.map((f) => ({ ...f, secret: undefined }))).includes(GH));
});

test('provedor sem verificador e chave sk- ambígua: não verificado, sem pedido', async () => {
  const fetch = fakeFetch(() => reply(200, {}));
  const findings = [
    { id: 'gitlab_pat', secret: GITLAB },
    { id: 'openai_key', secret: OPENAI_BARE },
  ];
  const { requests } = await verifyFindings(findings, { fetch });
  assert.equal(requests, 0);
  assert.equal(findings[0].verificationReason, 'sem verificador');
  assert.equal(findings[1].verificationReason, 'formato ambíguo');
});

test('Slack: ok true ativo, invalid_auth inativo, outro erro não verificado, corpo inválido', async () => {
  const cases = [
    [{ ok: true }, 'ativo'],
    [{ ok: false, error: 'invalid_auth' }, 'inativo'],
    [{ ok: false, error: 'ratelimited' }, 'não verificado'],
  ];
  for (const [body, expected] of cases) {
    const f = [{ id: 'slack_token', secret: SLACK }];
    await verifyFindings(f, { fetch: fakeFetch(() => reply(200, body)) });
    assert.equal(f[0].verification, expected, JSON.stringify(body));
  }
  const bad = [{ id: 'slack_token', secret: SLACK }];
  const fetch = fakeFetch(() => ({
    status: 200,
    json: async () => {
      throw new SyntaxError('x');
    },
  }));
  await verifyFindings(bad, { fetch });
  assert.equal(bad[0].verificationReason, 'resposta inválida');
  assert.equal(fetch.calls[0].init.method, 'POST');
  assert.equal(fetch.calls[0].url, 'https://slack.com/api/auth.test');
});

test('endpoints e credenciais de Stripe, OpenAI e npm; outro status = não verificado', async () => {
  const fetch = fakeFetch(() => reply(403));
  const findings = [
    { id: 'stripe_key', secret: STRIPE },
    { id: 'openai_key', secret: OPENAI_PROJ },
    { id: 'npm_token', secret: NPM },
  ];
  await verifyFindings(findings, { fetch });
  assert.deepEqual(
    fetch.calls.map((c) => c.url),
    [
      'https://api.stripe.com/v1/balance',
      'https://api.openai.com/v1/models',
      'https://registry.npmjs.org/-/whoami',
    ],
  );
  assert.equal(
    fetch.calls[0].init.headers.Authorization,
    `Basic ${Buffer.from(`${STRIPE}:`).toString('base64')}`,
  );
  assert.equal(fetch.calls[1].init.headers.Authorization, `Bearer ${OPENAI_PROJ}`);
  assert.ok(findings.every((f) => f.verificationReason === 'HTTP 403'));
  assert.deepEqual(Object.keys(VERIFIERS).sort(), [
    'github_fine_grained_pat',
    'github_pat',
    'npm_token',
    'openai_key',
    'slack_token',
    'stripe_key',
  ]);
});

test('um pedido por segredo distinto e no máximo limit pedidos', async () => {
  const fetch = fakeFetch(() => reply(200, {}));
  const findings = [
    { id: 'github_pat', secret: GH },
    { id: 'github_pat', secret: GH },
    { id: 'github_pat', secret: GH2 },
    { id: 'npm_token', secret: NPM },
    { id: 'github_pat' }, // sem segredo capturado: ignorado
  ];
  const { requests } = await verifyFindings(findings, { fetch, limit: 2 });
  assert.equal(requests, 2);
  assert.deepEqual(
    findings.map((f) => f.verification),
    ['ativo', 'ativo', 'ativo', 'não verificado', undefined],
  );
  assert.equal(findings[3].verificationReason, 'limite de pedidos');
});

test('--verify no scan: segredo nunca no JSON, no texto nem no SARIF; baseline e avisos não verificados', async () => {
  const dir = repo({
    'a.js': `const t = "${GH}";\nconst u = "${GH}";\n`,
    'b.js': `const n = "${NPM}";\n`,
  });
  const sarif = path.join(dir, 'out.sarif');
  const fetch = fakeFetch((url) => reply(url.includes('github') ? 200 : 401));
  const result = await runSecretScanAsync({ root: dir, verify: true, fetch, sarif });
  assert.equal(result.status, 'failed');
  assert.equal(result.verifyRequests, 2);
  const byFile = Object.fromEntries(result.findings.map((f) => [f.relFile, f]));
  assert.equal(byFile['a.js'].severity, 'critical');
  assert.equal(byFile['b.js'].verification, 'inativo');
  const json = JSON.stringify(result);
  const sarifText = fs.readFileSync(sarif, 'utf8');
  for (const text of [json, sarifText]) {
    assert.ok(!text.includes(GH) && !text.includes(NPM));
  }
  assert.match(sarifText, /ATIVO: revogue agora/);
  assert.match(sarifText, /\[inativo\]/);

  const lines = [];
  const code = await main(['--root', dir, '--verify'], { log: (l) => lines.push(l), fetch });
  assert.equal(code, 1);
  const out = lines.join('\n');
  assert.ok(!out.includes(GH) && !out.includes(NPM));
  assert.match(out, /ATIVO: revogue agora/);
  assert.match(out, /2 pedido\(s\)/);

  // Aceito pelo baseline: não é pendente, não é verificado.
  runSecretScan({ root: dir, updateBaseline: true });
  const none = fakeFetch(() => reply(200, {}));
  const accepted = await runSecretScanAsync({ root: dir, verify: true, fetch: none });
  assert.equal(accepted.status, 'passed');
  assert.equal(none.calls.length, 0);
  assert.ok(!fs.readFileSync(path.join(dir, '.quality-gate', 'secrets-baseline.json'), 'utf8').includes(GH));
});

test('sem --verify: nenhum pedido e nenhum campo de verificação; --update-baseline ignora --verify', async () => {
  const dir = repo({ 'a.js': `const t = "${GH}";\n` });
  const fetch = fakeFetch(() => reply(200, {}));
  const plain = await runSecretScanAsync({ root: dir, fetch });
  assert.equal(fetch.calls.length, 0);
  assert.equal(plain.findings[0].verification, undefined);
  assert.equal(plain.findings[0].secret, undefined);
  const updated = await runSecretScanAsync({ root: dir, verify: true, updateBaseline: true, fetch });
  assert.equal(updated.status, 'baseline-updated');
  assert.equal(fetch.calls.length, 0);
  const errored = await runSecretScanAsync({
    root: dir,
    verify: true,
    mode: 'diff',
    updateBaseline: false,
    fetch,
    execFileSync: () => {
      throw new Error('sem git');
    },
  });
  assert.equal(errored.status, 'error');
});

test('parseArgs e main: --verify, --verify-limit, --help e limite inválido', async () => {
  assert.equal(parseArgs(['--verify']).verify, true);
  assert.equal(parseArgs(['--verify-limit', '5']).verifyLimit, 5);
  assert.equal(parseArgs(['--verify-limit=7']).verifyLimit, 7);
  assert.match(parseArgs(['--verify-limit', 'x']).usageError, /inteiro/);
  const lines = [];
  assert.equal(await main(['--help'], { log: (l) => lines.push(l) }), 0);
  assert.match(lines.join('\n'), /--verify manda a credencial achada para o provedor dela/);
  assert.match(lines.join('\n'), /nenhum outro lugar/);
  assert.equal(await main(['--verify-limit=0'], { log: () => {} }), 2);
});

test('nenhum workflow, template, hook ou validação local chama o scan com --verify', () => {
  const root = path.resolve(__dirname, '..');
  const files = [
    'scripts/lib/workflow-templates.cjs',
    'scripts/git-hooks.cjs',
    'scripts/hook.cjs',
    'scripts/local-validate.cjs',
    'scripts/init.cjs',
    ...fs.readdirSync(path.join(root, '.github', 'workflows')).map((f) => `.github/workflows/${f}`),
  ];
  for (const file of files) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, 'utf8');
    assert.doesNotMatch(text, /(?:secret-scan|qg secrets|secretArgs)[^\n]*--verify\b/, file);
    assert.doesNotMatch(text, /['"]--verify['"]/, file);
  }
});

test('--verify conta ativo/inativo/não verificado no JSON, no texto e no --report; sem --verify, nada', async () => {
  const dir = repo({ 'a.js': `const t = "${GH}";\n`, 'b.js': `const n = "${NPM}";\n` });
  const fetch = fakeFetch((url) => reply(url.includes('github') ? 200 : 401));
  const result = await runSecretScanAsync({ root: dir, verify: true, fetch });
  assert.deepEqual(result.verification, { ativo: 1, inativo: 1, 'não verificado': 0 });
  assert.equal(result.rulesCount, SECRET_PATTERNS.length);

  const report = path.join(dir, '.quality-gate', 'reports', 'secrets.json');
  const lines = [];
  await main(['--root', dir, '--verify', '--report', report], { log: (l) => lines.push(l), fetch });
  const out = lines.join('\n');
  assert.match(out, new RegExp(`FAILED · ${SECRET_PATTERNS.length} regras`));
  assert.match(out, /❌ --verify: 1 ativo · 1 inativo · 0 não verificado/);
  const saved = fs.readFileSync(report, 'utf8');
  assert.ok(!saved.includes(GH) && !saved.includes(NPM));
  assert.equal(JSON.parse(saved).verification.ativo, 1);

  const plain = runSecretScan({ root: dir });
  assert.equal(plain.verification, undefined);
  assert.equal(plain.rulesCount, SECRET_PATTERNS.length);
});
