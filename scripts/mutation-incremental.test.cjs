const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

// Cenário 4 da US2: a config carrega sem a base (uso local / push na main).
delete process.env.QG_MUTATION_BASE;

const ROOT = path.resolve(__dirname, '..');
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'quality-extras.yml'), 'utf8');

// Bloco de um job do YAML (até o próximo job de mesmo recuo), lido como texto.
function jobBlock(name) {
  const start = WORKFLOW.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `job ${name} existe`);
  const rest = WORKFLOW.slice(start + 1);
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
  assert.match(job, /--mutate "\$MUTATE"/);
  // Passo do Stryker: do último "- name:" antes do `stryker run` até o próximo.
  const runAt = job.indexOf('stryker run');
  const strykerStep = job.slice(job.lastIndexOf('- name:', runAt), job.indexOf('- name:', runAt));
  assert.match(strykerStep, /QG_MUTATION_BASE:/, 'o Stryker recebe a base para escolher as linhas novas');
  assert.match(
    job,
    /node scripts\/mutation-gate\.cjs --report reports\/mutation\/mutation\.json --base origin\/main/,
  );
  assert.match(job, /if: steps\.changed\.outputs\.run == 'true'/, 'sem linha nova com teste, não roda');
  const interpolations = job.match(/\$\{\{ *steps\.changed\.outputs\.mutate *\}\}/g) || [];
  assert.equal(interpolations.length, 1, 'lista de arquivos entra só por env, não interpolada no script');
  assert.match(job, /MUTATE: \$\{\{ steps\.changed\.outputs\.mutate \}\}/);
});

test('cenário 4 da US2: sem QG_MUTATION_BASE a config é o piloto de 2 arquivos e 2 testes', async () => {
  const config = await loadConfig();
  assert.deepEqual(config.mutate, ['scripts/lib/diff-coverage.cjs', 'scripts/lib/console-ui.cjs']);
  assert.equal(
    config.commandRunner.command,
    'node --test scripts/lib-diff-coverage.test.cjs scripts/lib-utilities.test.cjs',
  );
});

test('new code job runs lint and duplication without masking their exit code', () => {
  const job = jobBlock('new-code-findings');
  assert.doesNotMatch(job, /continue-on-error/, 'o modo vem da policy; advisory já sai com 0');
  assert.match(job, /node scripts\/new-code-findings\.cjs --base origin\/main/);
  assert.match(job, /node scripts\/new-code-duplication\.cjs --base origin\/main/);
  assert.equal((job.match(/exit "\$status"/g) || []).length, 2);
});
