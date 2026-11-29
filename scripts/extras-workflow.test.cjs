// Quality Extras gerado pelo template (company e personal), no lugar do quality-extras.yml do gate.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { runInit } = require('./init.cjs');
const { shellCommands } = require('./lib/package-manager.cjs');
const { nodeExtrasWorkflow } = require('./lib/workflow-templates.cjs');

const TEMPLATE_ROOT = path.resolve(__dirname, '..');
const extras = (pm, extra = {}) =>
  nodeExtrasWorkflow('.', { packageManager: pm, commands: shellCommands(pm), ...extra });

function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-extras-'));
  childProcess.execFileSync('git', ['init', '-q'], { cwd: root });
  for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(root, file), content);
  return root;
}

test('extras usam o install do gerenciador do projeto e nunca o job do Pages', () => {
  const npm = extras('npm');
  assert.match(npm, /run: npm ci$/m);
  assert.match(npm, /lockfile-new-deps\.cjs --base "\$BASE"/);
  const yarn = extras('yarn');
  assert.match(yarn, /run: yarn install --immutable$/m);
  assert.match(yarn, /COREPACK_ENABLE_DOWNLOAD_PROMPT/);
  const pnpm = extras('pnpm');
  assert.match(pnpm, /run: pnpm install --frozen-lockfile$/m);
  for (const text of [yarn, pnpm]) {
    assert.doesNotMatch(text, /npm ci/);
    assert.doesNotMatch(text, /lockfile-new-deps\.cjs/);
    assert.match(text, /só lê package-lock\.json/);
  }
  for (const text of [npm, yarn, pnpm]) {
    assert.doesNotMatch(text, /pages|dashboard/i);
    assert.match(text, /new-code-findings\.cjs --base "\$BASE"/);
    assert.match(text, /new-code-duplication\.cjs --base "\$BASE"/);
    assert.match(text, /BASE: origin\/\$\{\{ github\.base_ref \}\}/);
    assert.doesNotMatch(text, /\t/);
  }
});

test('extras seguem branches e runner self-hosted (com guarda de fork)', () => {
  const text = extras('npm', { branches: ['dev', 'main'], runsOn: ['self-hosted', 'x'] });
  assert.match(text, /branches: \[dev, main\]/);
  assert.match(text, /runs-on: \[self-hosted, x\]/);
  assert.match(text, /head\.repo\.full_name == github\.repository/);
  assert.match(extras('npm', { nodeVersionFile: '.nvmrc' }), /node-version-file: \.nvmrc/);
});

test('mutação: sem config do Stryker termina verde com uma linha; com config roda incremental', () => {
  const without = extras('npm');
  // Em bloco literal: "texto: pulado" numa linha plana é YAML inválido.
  assert.match(without, /- run: \|\n {10}echo "Sem config do Stryker no projeto/);
  assert.doesNotMatch(without, /stryker run/);
  const withConfig = extras('pnpm', { strykerConfig: 'stryker.config.mjs', branches: ['dev'] });
  assert.match(withConfig, /pnpm exec stryker run stryker\.config\.mjs --incremental/);
  assert.match(withConfig, /stryker-incremental-refs\/heads\/dev-/);
  assert.match(
    extras('yarn', { strykerConfig: 'stryker.conf.json' }),
    /run: yarn stryker run stryker\.conf\.json/,
  );
});

test('qg init company grava quality-extras.yml do template (yarn, sem npm ci); personal não copia o do gate', () => {
  const root = project({ 'package.json': '{"scripts":{"lint":"eslint ."}}', 'yarn.lock': '' });
  runInit({ project: root, templateRoot: TEMPLATE_ROOT, branches: ['main'], skipBaseline: true });
  const text = fs.readFileSync(path.join(root, '.github/workflows/quality-extras.yml'), 'utf8');
  assert.match(text, /^# quality-gate:managed-workflow/);
  assert.doesNotMatch(text, /npm ci/);
  assert.match(text, /Sem config do Stryker/);

  const own = project({ 'package.json': '{}', 'stryker.config.mjs': 'export default {};\n' });
  runInit({
    project: own,
    templateRoot: TEMPLATE_ROOT,
    mode: 'personal',
    skipGithub: true,
    skipBaseline: true,
  });
  const personal = fs.readFileSync(path.join(own, '.github/workflows/quality-extras.yml'), 'utf8');
  assert.doesNotMatch(personal, /stryker\.pilot|deploy-pages/);
  assert.match(personal, /npx --no-install stryker run stryker\.config\.mjs/);
});
