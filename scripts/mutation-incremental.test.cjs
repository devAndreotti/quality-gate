const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

// Cenário 4 da US2: a config carrega sem a base nem o grupo (uso local / push na main).
delete process.env.QG_MUTATION_BASE;
delete process.env.QG_MUTATION_GROUP;
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete process.env[key];

const ROOT = path.resolve(__dirname, '..');
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'quality-extras.yml'), 'utf8');

// Bloco de um job do YAML (até o próximo job de mesmo recuo), lido como texto.
function jobBlock(name, workflow = WORKFLOW) {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `job ${name} existe`);
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

async function loadConfig() {
  const { default: config } = await import(pathToFileURL(path.join(ROOT, 'stryker.pilot.config.mjs')).href);
  return config;
}

test('stryker pilot is incremental with its state file in the ignored reports folder', async () => {
  const config = await loadConfig();
  assert.equal(config.incremental, true);
  assert.match(config.incrementalFile, /^\.quality-gate\/reports\/[\w.-]+\.json$/);
  assert.match(fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8'), /^\.quality-gate\/reports\/$/m);
});

test('mutation job decide pela policy: escopo do mutation-scope, base para o Stryker e mutation-gate', async () => {
  const config = await loadConfig();
  const job = jobBlock('mutation');
  assert.doesNotMatch(job, /continue-on-error/, 'o modo vem de policy.ci.mutation');
  assert.match(job, /fetch-depth: 0/);
  assert.match(job, /uses: actions\/cache@[0-9a-f]{40} # v\d/);
  assert.ok(job.includes(`path: ${config.incrementalFile}`), 'cache aponta para o incrementalFile da config');
  assert.match(job, /restore-keys:/);
  assert.match(job, /scripts\/lib\/mutation-scope\.cjs/);
  assert.doesNotMatch(job, /git diff --name-only/, 'o escopo não vem mais da lista fixa do piloto');
  assert.match(job, /stryker run stryker\.pilot\.config\.mjs/);
  // Passo do Stryker: do último "- name:" antes do `stryker run` até o próximo.
  const runAt = job.search(/^[ \t]+[^#\s].*stryker run/m); // ignora comentários do YAML
  const strykerStep = job.slice(job.lastIndexOf('- name:', runAt), job.indexOf('- name:', runAt));
  assert.match(strykerStep, /QG_MUTATION_BASE/, 'o Stryker recebe a base para escolher as linhas novas');
  assert.match(strykerStep, /QG_MUTATION_GROUP/, 'um stryker run por grupo');
  // PR e push rodam por grupo: nenhum `stryker run` fora do laço com QG_MUTATION_GROUP.
  const runLines = job.split('\n').filter((l) => /stryker run/.test(l) && !/^\s*#/.test(l));
  assert.ok(runLines.length > 0);
  for (const line of runLines) assert.match(line, /QG_MUTATION_GROUP=/, line);
  const merge = job.indexOf('node scripts/lib/mutation-scope.cjs --merge reports/mutation');
  assert.ok(merge >= 0, 'junta os group-*.json');
  const gateLines = job.split('\n').filter((l) => l.includes('node scripts/mutation-gate.cjs'));
  assert.ok(gateLines.length > 0);
  for (const line of gateLines) {
    assert.ok(job.indexOf(line) > merge, 'o mutation-gate roda depois do --merge');
    assert.match(line, /--report reports\/mutation\/mutation\.json/);
    assert.match(line, /--baseline scripts\/mutation-baseline\.json/, line);
  }
  // No PR o gate também olha as linhas novas (direto na linha ou por env, como BASE_ARGS).
  assert.ok(
    job.split('\n').some((l) => !/^\s*#/.test(l) && l.includes('--base origin/main')),
    'no PR o gate também olha as linhas novas',
  );
  // O passo do gate com o baseline roda também no push (não só em pull_request).
  const gateAt = job.indexOf('node scripts/mutation-gate.cjs');
  const gateStep = job.slice(job.lastIndexOf('- name:', gateAt), gateAt);
  assert.doesNotMatch(gateStep, /if:.*pull_request/, gateStep);
  assert.match(job, /if: steps\.changed\.outputs\.run == 'true'/, 'sem linha nova com teste, não roda');
  // Saídas do passo de escopo só entram por env ou em if:, nunca interpoladas dentro de um script.
  for (const line of job.split('\n').filter((l) => l.includes('${{ steps.changed.outputs.')))
    assert.match(line, /^\s*(- )?(if:|[A-Z_]+:)/, line);
});

test('[regressão] cenário 4 da US2: sem QG_MUTATION_BASE a config é o piloto de 2 arquivos e 2 testes', async () => {
  const config = await loadConfig();
  assert.deepEqual(config.mutate, ['scripts/lib/diff-coverage.cjs', 'scripts/lib/console-ui.cjs']);
  assert.equal(
    config.commandRunner.command,
    'node --test scripts/lib-diff-coverage.test.cjs scripts/lib-utilities.test.cjs',
  );
  assert.equal(config.jsonReporter.fileName, 'reports/mutation/mutation.json');
});

test('FR-006: mutation-baseline.json começa com diff-coverage e console-ui e os testes deles', () => {
  const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'mutation-baseline.json'), 'utf8'));
  assert.deepEqual(Object.keys(baseline), ['scripts/lib/diff-coverage.cjs', 'scripts/lib/console-ui.cjs']);
  assert.deepEqual(baseline['scripts/lib/diff-coverage.cjs'].tests, ['scripts/lib-diff-coverage.test.cjs']);
  assert.deepEqual(baseline['scripts/lib/console-ui.cjs'].tests, ['scripts/lib-utilities.test.cjs']);
  for (const { score } of Object.values(baseline)) {
    assert.equal(typeof score, 'number');
    assert.ok(score >= 0 && score <= 100, String(score));
    assert.equal(Math.round(score * 100) / 100, score, 'duas casas');
  }
});

test('FR-005: o job lint roda o typecheck sem continue-on-error', () => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'quality-gate.yml'), 'utf8');
  const job = jobBlock('lint', workflow);
  const at = job.indexOf('npm run -s typecheck');
  assert.ok(at >= 0, 'typecheck no job lint');
  const next = job.indexOf('- name:', at);
  const step = job.slice(job.lastIndexOf('- name:', at), next < 0 ? undefined : next);
  assert.doesNotMatch(step, /continue-on-error/, step);
});

test('com QG_MUTATION_BASE e QG_MUTATION_GROUP a config usa só o grupo; sem o grupo, a união', (t) => {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'qg-test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'qg-test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-mutgroup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args) => childProcess.execFileSync('git', args, { cwd: dir, encoding: 'utf8', env });
  /** @param {Record<string, string>} files */
  const write = (files) => {
    for (const [rel, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), content);
    }
  };
  git('init', '-q', '-b', 'main');
  write({
    'scripts/a.cjs': 'module.exports = 1;\n',
    'scripts/a.test.cjs': '// a\n',
    'scripts/b.cjs': 'module.exports = 2;\n',
    'scripts/b.test.cjs': '// b\n',
    // Baseline com arquivos que o PR não toca: não muda o escopo do PR, só o de sem base.
    'scripts/c.cjs': 'module.exports = 3;\n',
    'scripts/d.cjs': 'module.exports = 4;\n',
    'scripts/mutation-baseline.json': JSON.stringify({
      'scripts/c.cjs': { score: 10, tests: ['scripts/c.test.cjs'] },
      'scripts/d.cjs': { score: 20, tests: ['scripts/d.test.cjs', 'scripts/c.test.cjs'] },
    }),
  });
  git('add', '-A');
  git('commit', '-q', '-m', 'chore: base');
  git('checkout', '-q', '-b', 'pr');
  write({
    'scripts/a.cjs': 'module.exports = 1;\nmodule.exports.x = 1;\n',
    'scripts/b.cjs': 'module.exports = 2;\nmodule.exports.y = 2;\n',
  });
  git('add', '-A');
  git('commit', '-q', '-m', 'feat: muda');
  const configUrl = pathToFileURL(path.join(ROOT, 'stryker.pilot.config.mjs')).href;
  const load = (/** @type {Record<string, string>} */ extra) =>
    JSON.parse(
      childProcess.execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `const { default: c } = await import(${JSON.stringify(configUrl)}); console.log(JSON.stringify(c));`,
        ],
        { cwd: dir, encoding: 'utf8', env: { ...env, ...extra } },
      ),
    );
  const group = load({ QG_MUTATION_BASE: 'main', QG_MUTATION_GROUP: '1' });
  assert.deepEqual(group.mutate, ['scripts/b.cjs:2-2']);
  assert.equal(group.commandRunner.command, 'node --test scripts/b.test.cjs');
  assert.equal(group.jsonReporter.fileName, 'reports/mutation/group-1.json');
  const union = load({ QG_MUTATION_BASE: 'main' });
  assert.deepEqual(union.mutate, ['scripts/a.cjs:2-2', 'scripts/b.cjs:2-2']);
  assert.equal(union.commandRunner.command, 'node --test scripts/a.test.cjs scripts/b.test.cjs');
  assert.equal(union.jsonReporter.fileName, 'reports/mutation/mutation.json');

  // Sem base (push na main, US3): os arquivos do baseline inteiros, por grupo ou unidos.
  const pushGroup = load({ QG_MUTATION_GROUP: '1' });
  assert.deepEqual(pushGroup.mutate, ['scripts/d.cjs']);
  assert.equal(pushGroup.commandRunner.command, 'node --test scripts/d.test.cjs scripts/c.test.cjs');
  assert.equal(pushGroup.jsonReporter.fileName, 'reports/mutation/group-1.json');
  const pushAll = load({});
  assert.deepEqual(pushAll.mutate, ['scripts/c.cjs', 'scripts/d.cjs']);
  assert.equal(pushAll.commandRunner.command, 'node --test scripts/c.test.cjs scripts/d.test.cjs');
});

test('new code job runs lint and duplication without masking their exit code', () => {
  const job = jobBlock('new-code-findings');
  assert.doesNotMatch(job, /continue-on-error/, 'o modo vem da policy; advisory já sai com 0');
  assert.match(job, /node scripts\/new-code-findings\.cjs --base origin\/main/);
  assert.match(job, /node scripts\/new-code-duplication\.cjs --base origin\/main/);
  assert.equal((job.match(/exit "\$status"/g) || []).length, 2);
});
