// Frente 002: baseline, qg:allow, SARIF e entropia/base64 no secret-scan.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { runSecretScan, scanText, scanUnifiedDiff, shannonEntropy } = require('./secret-scan.cjs');

// Valores falsos montados em runtime: este arquivo não pode conter literais que o scanner acusa.
const GH = 'ghp_';
const TOKEN_A = GH + 'Ab12'.repeat(9);
const TOKEN_B = GH + 'Cd34'.repeat(9);
const RAND40 = 'q8Zx3Lp9Vt7Rk2Wm5Nb4Hc6Jd1Fg0Ys8Ua3Ie7Ko';
const SCRIPT = path.join(__dirname, 'secret-scan.cjs');
const BASELINE = path.join('.quality-gate', 'secrets-baseline.json');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qg-sec-f002-'));
}

function cli(dir, ...args) {
  return childProcess.spawnSync('node', [SCRIPT, '--root', dir, ...args], { encoding: 'utf8' });
}

// ── US2: qg:allow ────────────────────────────────────────────────────────────
test('US2 qg:allow em comentário no fim da linha suprime o achado, com ou sem motivo', () => {
  assert.equal(scanText(`const k = "${TOKEN_A}"; // qg:allow fixture`).length, 0);
  assert.equal(scanText(`k = "${TOKEN_A}"  # qg:allow`).length, 0);
  assert.equal(scanText(`<p>${TOKEN_A}</p> <!-- qg:allow doc -->`).length, 0);
});

test('US2 qg:allow em outra linha ou dentro de string não suprime', () => {
  assert.equal(scanText(`// qg:allow fixture\nconst k = "${TOKEN_A}";`).length, 1);
  assert.equal(scanText(`const k = "${TOKEN_A} // qg:allow";`).length, 1);
});

test('US2 qg:allow vale no diff (e portanto no --diff e no --history)', () => {
  const diff = [
    'diff --git a/a.js b/a.js',
    '+++ b/a.js',
    '@@ -0,0 +1,2 @@',
    `+const k = "${TOKEN_A}"; // qg:allow fixture`,
    `+const j = "${TOKEN_B}";`,
  ].join('\n');
  const findings = scanUnifiedDiff(diff);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 2);
});

// ── US1: baseline ────────────────────────────────────────────────────────────
test('US1 --update-baseline grava uma impressão por achado e nunca o segredo', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'fx.js'), `const t = "${TOKEN_A}";\n`);
  const r = cli(dir, '--all', '--update-baseline');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /baseline gravado: 1 achado/);
  const raw = fs.readFileSync(path.join(dir, BASELINE), 'utf8');
  assert.equal(raw.includes(TOKEN_A), false);
  assert.equal(raw.includes('Ab12Ab12'), false);
  const data = JSON.parse(raw);
  assert.equal(data.version, 1);
  assert.equal(data.findings.length, 1);
  assert.match(data.findings[0].fingerprint, /^[0-9a-f]{32}$/);
  assert.deepEqual(
    { id: data.findings[0].id, file: data.findings[0].file },
    { id: 'github_pat', file: 'fx.js' },
  );
});

test('US1 com baseline: aceito passa, novo falha sozinho, linha movida segue aceita, sumido vira obsoleto', () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub', 'fx.js'), `const t = "${TOKEN_A}";\n`);
  fs.writeFileSync(path.join(dir, 'old.js'), `const o = "${TOKEN_B}";\n`);
  assert.equal(cli(dir, '--all', '--update-baseline').status, 0);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, BASELINE), 'utf8'));
  assert.ok(
    saved.findings.some((f) => f.file === 'sub/fx.js'),
    'caminho relativo com /',
  );

  let r = cli(dir, '--all');
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /2 aceito\(s\) pelo baseline/);

  // Linha muda de número, conteúdo igual: continua aceita. old.js some: obsoleto.
  fs.writeFileSync(path.join(dir, 'sub', 'fx.js'), `\n\n  const t = "${TOKEN_A}";\n`);
  fs.rmSync(path.join(dir, 'old.js'));
  r = cli(dir, '--all');
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /1 aceito\(s\) pelo baseline/);
  assert.match(r.stdout, /obsoleto no baseline: old\.js github_pat/);

  // Achado novo: sai 1 e lista só ele.
  fs.writeFileSync(path.join(dir, 'novo.js'), `const n = "${TOKEN_B}";\n`);
  r = cli(dir, '--all');
  assert.equal(r.status, 1);
  const listed = r.stdout.split('\n').filter((l) => l.includes('❌'));
  assert.equal(listed.length, 1);
  assert.match(listed[0], /novo\.js:1/);
});

test('US1 baseline aplica no --diff e não marca obsoleto fora do --all', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'fx.js'), `const t = "${TOKEN_A}";\n`);
  assert.equal(cli(dir, '--all', '--update-baseline').status, 0);
  fs.rmSync(path.join(dir, 'fx.js'));
  const diff = [
    'diff --git a/fx.js b/fx.js',
    '+++ b/fx.js',
    '@@ -0,0 +1 @@',
    `+const t = "${TOKEN_A}";`,
  ].join('\n');
  const fakeGit = (cmd, args) => (args[0] === 'diff' ? diff : '');
  const res = runSecretScan({ root: dir, mode: 'diff', execFileSync: fakeGit });
  assert.equal(res.status, 'passed');
  assert.equal(res.baselineAcceptedCount, 1);
  assert.deepEqual(res.baselineObsolete, []);
});

test('US1 baseline corrompido é erro claro com saída 2', () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, '.quality-gate'));
  fs.writeFileSync(path.join(dir, BASELINE), '{ nao e json');
  let r = cli(dir, '--all');
  assert.equal(r.status, 2);
  assert.match(r.stdout, /baseline de segredos invalido/);
  fs.writeFileSync(path.join(dir, BASELINE), JSON.stringify({ version: 1, findings: [{ id: 'x' }] }));
  r = cli(dir, '--all');
  assert.equal(r.status, 2);
  assert.match(r.stdout, /baseline de segredos invalido/);
});

test('US1 --update-baseline fora do --all é uso errado (saída 2)', () => {
  const r = cli(tempDir(), '--diff', '--update-baseline');
  assert.equal(r.status, 2);
  assert.match(r.stdout, /--update-baseline so funciona com --all/);
});

test('US1 --baseline aponta outro arquivo e --json traz as contagens', () => {
  const dir = tempDir();
  const custom = path.join(dir, 'b.json');
  fs.writeFileSync(path.join(dir, 'fx.js'), `const t = "${TOKEN_A}";\n`);
  assert.equal(cli(dir, '--all', '--update-baseline', '--baseline', custom).status, 0);
  const r = cli(dir, '--all', '--json', `--baseline=${custom}`);
  assert.equal(r.status, 0);
  const json = JSON.parse(r.stdout);
  assert.equal(json.baselineAcceptedCount, 1);
  assert.equal(json.findingsCount, 0);
});

// ── US3: SARIF ───────────────────────────────────────────────────────────────
test('US3 --sarif grava SARIF com regra por tipo, uri relativo, fingerprint do baseline e valor mascarado', () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), `x\nconst t = "${TOKEN_A}";\nconst u = "${TOKEN_B}";\n`);
  const out = path.join(dir, '.quality-gate', 'reports', 'secrets.sarif');
  assert.equal(cli(dir, '--all', '--update-baseline', '--baseline', path.join(dir, 'b.json')).status, 0);
  const fps = JSON.parse(fs.readFileSync(path.join(dir, 'b.json'), 'utf8')).findings.map(
    (f) => f.fingerprint,
  );
  const r = cli(dir, '--all', '--sarif', out);
  assert.equal(r.status, 1);
  const raw = fs.readFileSync(out, 'utf8');
  assert.equal(raw.includes('Ab12Ab12'), false);
  const run = JSON.parse(raw).runs[0];
  assert.equal(run.tool.driver.name, 'qg-secrets');
  assert.deepEqual(
    run.tool.driver.rules.map((x) => x.id),
    ['github_pat'],
  );
  assert.equal(run.results.length, 2);
  const [first] = run.results;
  assert.equal(first.ruleId, 'github_pat');
  assert.equal(first.level, 'error');
  assert.equal(first.locations[0].physicalLocation.artifactLocation.uri, 'src/a.js');
  assert.equal(first.locations[0].physicalLocation.region.startLine, 2);
  assert.match(first.message.text, /valor oculto/);
  assert.deepEqual(run.results.map((x) => x.partialFingerprints['qgFingerprint/v1']).sort(), [...fps].sort());
});

test('US3 --sarif sem achados grava results vazio', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'ok.js'), 'console.log(1);\n');
  const out = path.join(dir, 'out.sarif');
  assert.equal(cli(dir, '--all', `--sarif=${out}`).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).runs[0].results, []);
});

// ── US4: entropia e base64 ───────────────────────────────────────────────────
test('US4 atribuição suspeita com valor de alta entropia vira high-entropy (warning)', () => {
  const findings = scanText(`const apiToken = "${RAND40}";`);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, 'high-entropy');
  assert.equal(findings[0].severity, 'warning');
  assert.ok(shannonEntropy(RAND40) > 4);
});

test('US4 UUID, hex de commit, integrity, valor sem dígito e lockfile não são achados', () => {
  const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
  const sha = 'a3f1'.repeat(10);
  const lines = [
    `secret_id = "${uuid}"`,
    `commitKey: "${sha}"`,
    `"integrity": "sha512-${RAND40}${RAND40}"`,
    `password = "correcthorsebatterystaplecorrecthorse"`,
    `token = "${'x'.repeat(30)}"`,
  ];
  assert.deepEqual(scanText(lines.join('\n')), []);
  assert.deepEqual(scanText(`apiToken = "${RAND40}"`, { file: 'sub/package-lock.json' }), []);
  assert.deepEqual(scanText(`apiToken = "${RAND40}" ${'y'.repeat(1001)}`), []);
});

test('US4 token conhecido em base64 vira achado da regra original com encoding base64', () => {
  const b64 = Buffer.from(TOKEN_A).toString('base64');
  const findings = scanText(`data: ${b64}`);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, 'github_pat');
  assert.equal(findings[0].encoding, 'base64');
  assert.equal(findings[0].severity, 'warning');
  assert.equal(
    scanText(`data: ${Buffer.from('apenas texto comum sem segredo').toString('base64')}`).length,
    0,
  );
});

test('US4 warnings não reprovam, aparecem no texto e no SARIF como warning', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'cfg.js'), `const apiToken = "${RAND40}";\n`);
  const out = path.join(dir, 'o.sarif');
  const r = cli(dir, '--all', '--sarif', out);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /PASSED-WITH-WARNINGS/);
  assert.match(r.stdout, /⚠️ {2}Alta entropia em .*cfg\.js:1/);
  const [res] = JSON.parse(fs.readFileSync(out, 'utf8')).runs[0].results;
  assert.equal(res.level, 'warning');
  assert.equal(res.ruleId, 'high-entropy');
});

test('US4 policy.secretScan.entropy false desliga entropia e base64', () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, '.quality-gate'));
  fs.writeFileSync(
    path.join(dir, '.quality-gate', 'policy.json'),
    JSON.stringify({ secretScan: { entropy: false } }),
  );
  const b64 = Buffer.from(TOKEN_A).toString('base64');
  fs.writeFileSync(path.join(dir, 'cfg.js'), `const apiToken = "${RAND40}";\nconst d = "${b64}";\n`);
  const res = runSecretScan({ root: dir, mode: 'all' });
  assert.equal(res.status, 'passed');
  assert.equal(res.findingsCount, 0);
  assert.equal(scanText(`apiToken = "${RAND40}"`, { entropy: false }).length, 0);
});
