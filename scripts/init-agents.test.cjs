// Frente 006: dependabot opcional, --agents e o assistente do init.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { parseArgs, runInit } = require('./init.cjs');

const TEMPLATE_ROOT = path.resolve(__dirname, '..');
const DEPENDABOT = '.github/dependabot.yml';

function write(root, file, content) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
}

const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');
const has = (root, file) => fs.existsSync(path.join(root, file));
const policy = (root) => JSON.parse(read(root, '.quality-gate/policy.json'));

function gitProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-init6-'));
  childProcess.execFileSync('git', ['init', '-q'], { cwd: root });
  return root;
}

function yarnProject() {
  const root = gitProject();
  write(root, 'package.json', JSON.stringify({ name: 'app', scripts: { test: 'jest' } }));
  write(root, 'yarn.lock', '');
  return root;
}

const base = (project, extra = {}) => ({ project, templateRoot: TEMPLATE_ROOT, skipBaseline: true, ...extra });
const personal = (project, extra = {}) => base(project, { mode: 'personal', skipGithub: true, ...extra });

test('dependabot: personal gera para o projeto; company só com --dependabot', () => {
  const root = yarnProject();
  const result = runInit(personal(root));
  const text = read(root, DEPENDABOT);
  assert.match(text, /package-ecosystem: "npm"/);
  assert.match(text, /package-ecosystem: "github-actions"/);
  assert.notEqual(text, read(TEMPLATE_ROOT, DEPENDABOT), 'não é a cópia crua do gate');
  assert.equal(result.install.dependabot, true);
  assert.equal(policy(root).install.dependabot, true);
  assert.equal(policy(root).bootstrap.dependabot.enabled, true);

  const company = yarnProject();
  runInit(base(company));
  assert.ok(!has(company, DEPENDABOT));
  assert.equal(policy(company).install.dependabot, false);
  const opted = yarnProject();
  runInit(base(opted, { dependabot: true }));
  assert.match(read(opted, DEPENDABOT), /"npm"/);
});

test('dependabot: --no-dependabot desliga, existente nunca é sobrescrito, uv no python', () => {
  const off = yarnProject();
  runInit(personal(off, { dependabot: false }));
  assert.ok(!has(off, DEPENDABOT));
  assert.equal(policy(off).bootstrap.dependabot.enabled, false);
  // Reexecução segue a policy gravada.
  assert.equal(runInit(personal(off)).install.dependabot, false);

  const own = yarnProject();
  write(own, DEPENDABOT, '# do projeto\n');
  runInit(personal(own, { force: true }));
  assert.equal(read(own, DEPENDABOT), '# do projeto\n');

  const py = gitProject();
  write(py, 'pipeline/pyproject.toml', '[project]\nname = "x"\n');
  runInit(personal(py));
  const text = read(py, DEPENDABOT);
  assert.match(text, /package-ecosystem: "uv"\n {4}directory: "\/pipeline"/);
  assert.doesNotMatch(text, /"npm"/);

  assert.equal(parseArgs(['--dependabot']).dependabot, true);
  assert.equal(parseArgs(['--no-dependabot']).dependabot, false);
  assert.equal(parseArgs([]).dependabot, null);
});
