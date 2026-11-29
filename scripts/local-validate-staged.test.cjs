const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  buildStagedPlan,
  parseArgs,
  resolveToolBin,
  runStagedValidation,
  runStepAsync,
  stagedFiles,
} = require('./local-validate.cjs');

const SCRIPT = path.join(__dirname, 'local-validate.cjs');
const GATE_ROOT = path.resolve(__dirname, '..');

function repoWithStaged(staged, committed = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-staged é-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  for (const file of [...committed, ...staged]) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), 'module.exports = 1;\n');
  }
  if (committed.length) {
    execFileSync('git', ['add', ...committed], { cwd: root });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'base'], {
      cwd: root,
    });
  }
  if (staged.length) execFileSync('git', ['add', ...staged], { cwd: root });
  return root;
}

const fakeBins = (name) => `/bin/${name}.js`;

test('parseArgs reads --staged', () => {
  assert.equal(parseArgs(['--staged']).staged, true);
  assert.equal(parseArgs([]).staged, false);
});

test('stagedFiles lists only the staged files (paths with spaces too)', () => {
  const root = repoWithStaged(['src/a b.cjs', 'README.md'], ['src/old1.cjs', 'src/old2.cjs']);
  assert.deepEqual(stagedFiles(root).sort(), ['README.md', 'src/a b.cjs']);
});

test('buildStagedPlan checks only the staged files: secret-scan, prettier on all, eslint on JS', () => {
  const root = repoWithStaged([]);
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(path.join(root, 'scripts/secret-scan.cjs'), '');
  const plan = buildStagedPlan(root, ['src/a.cjs', 'README.md'], fakeBins);
  assert.deepEqual(
    plan.map((step) => step.name),
    ['secret-scan', 'prettier', 'eslint'],
  );
  const [secret, prettier, eslint] = plan;
  assert.deepEqual(secret.args, [path.join(root, 'scripts/secret-scan.cjs'), '--diff']);
  assert.equal(prettier.file, process.execPath);
  assert.deepEqual(prettier.args, [
    '/bin/prettier.js',
    '--check',
    '--ignore-unknown',
    '--no-error-on-unmatched-pattern',
    'src/a.cjs',
    'README.md',
  ]);
  assert.deepEqual(eslint.args, ['/bin/eslint.js', '--max-warnings=0', 'src/a.cjs']);
});

test('buildStagedPlan drops steps whose tool is not installed or has no file to check', () => {
  const root = repoWithStaged([]);
  assert.deepEqual(
    buildStagedPlan(root, ['README.md'], fakeBins).map((s) => s.name),
    ['prettier'],
  );
  assert.deepEqual(
    buildStagedPlan(root, ['a.cjs'], () => null),
    [],
  );
});

test('runStagedValidation runs independent steps in parallel (total < sum of steps)', async () => {
  const root = repoWithStaged(['a.cjs', 'b.md']);
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(path.join(root, 'scripts/secret-scan.cjs'), '');
  const STEP_MS = 300;
  const seen = [];
  const runStep = (step) =>
    new Promise((resolve) => {
      seen.push(step.name);
      setTimeout(
        () => resolve({ exitCode: step.name === 'eslint' ? 1 : 0, stdout: '', stderr: 'x' }),
        STEP_MS,
      );
    });
  const started = Date.now();
  const result = await runStagedValidation({ projectRoot: root, runStep, resolveBin: fakeBins });
  const elapsed = Date.now() - started;
  assert.deepEqual(seen, ['secret-scan', 'prettier', 'eslint']);
  assert.ok(elapsed < STEP_MS * 3 - 100, `paralelo: ${elapsed}ms para 3 passos de ${STEP_MS}ms`);
  assert.deepEqual(result.files, ['a.cjs', 'b.md']);
  assert.equal(result.status, 'failure');
  assert.deepEqual(
    result.commands.map((c) => [c.name, c.exitCode]),
    [
      ['secret-scan', 0],
      ['prettier', 0],
      ['eslint', 1],
    ],
  );
});

test('runStagedValidation with nothing staged succeeds without running anything', async () => {
  const root = repoWithStaged([], ['a.cjs']);
  const result = await runStagedValidation({
    projectRoot: root,
    runStep: () => assert.fail('nada em stage: não roda passo'),
    resolveBin: fakeBins,
  });
  assert.equal(result.status, 'success');
  assert.deepEqual(result.commands, []);
});

test('runStepAsync runs a real command and reports a spawn failure as exit 1', async () => {
  const ok = await runStepAsync({
    file: process.execPath,
    args: ['-e', 'console.log("oi")'],
    cwd: GATE_ROOT,
  });
  assert.equal(ok.exitCode, 0);
  assert.match(ok.stdout, /oi/);
  const missing = await runStepAsync({ file: 'qg-nao-existe-xyz', args: [], cwd: GATE_ROOT });
  assert.equal(missing.exitCode, 1);
  assert.match(missing.stderr, /ENOENT/);
});

test('resolveToolBin finds prettier and eslint installed in the project', () => {
  assert.match(resolveToolBin(GATE_ROOT, 'prettier'), /prettier/);
  assert.match(resolveToolBin(GATE_ROOT, 'eslint'), /eslint/);
  assert.equal(resolveToolBin(fs.mkdtempSync(path.join(os.tmpdir(), 'qg-nobin-')), 'prettier'), null);
});

test('CLI --staged exits 0 with nothing staged and 1 when a staged file breaks prettier', () => {
  const root = repoWithStaged([]);
  fs.symlinkSync(path.join(GATE_ROOT, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  const empty = spawnSync(process.execPath, [SCRIPT, '--staged', '--project', root], { encoding: 'utf8' });
  assert.equal(empty.status, 0, empty.stdout + empty.stderr);
  assert.match(empty.stdout, /nada em stage/);

  fs.writeFileSync(path.join(root, 'feio.json'), '{"a":1,\n\n\n"b":2}\n');
  execFileSync('git', ['add', 'feio.json'], { cwd: root });
  const bad = spawnSync(process.execPath, [SCRIPT, '--staged', '--project', root], { encoding: 'utf8' });
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /FAIL prettier/);
});
