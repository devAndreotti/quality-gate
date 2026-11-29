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

const base = (project, extra = {}) => ({
  project,
  templateRoot: TEMPLATE_ROOT,
  skipBaseline: true,
  ...extra,
});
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

const SKILL = 'skills/babysit-pr/SKILL.md';
const COPILOT = '.github/copilot-instructions.md';
const START = '<!-- quality-gate:start -->';

test('agents: claude e copilot instalam .claude/ e o bloco, sem .codex/', () => {
  const root = yarnProject();
  const result = runInit(personal(root, { agents: ['copilot', 'claude'] }));
  assert.deepEqual(result.install.agents, ['claude', 'copilot']);
  assert.deepEqual(policy(root).install.agents, ['claude', 'copilot']);
  assert.equal(read(root, `.claude/${SKILL}`), read(TEMPLATE_ROOT, `.codex/${SKILL}`));
  assert.ok(has(root, '.claude/skills/babysit-pr/references/pr-watcher.md'));
  assert.ok(!has(root, '.codex'));
  const manifest = JSON.parse(read(root, '.quality-gate/manifest.json')).files;
  assert.ok(manifest.includes(`.claude/${SKILL}`));
  const text = read(root, COPILOT);
  assert.ok(text.startsWith(`${START}\n`));
  assert.ok(text.includes(read(TEMPLATE_ROOT, COPILOT).trim()));
  assert.ok(text.trimEnd().endsWith('<!-- quality-gate:end -->'));
});

test('agents: bloco do copilot é idempotente e preserva o texto e o CRLF do projeto', () => {
  const root = yarnProject();
  write(root, COPILOT, '# Regras do projeto\r\n\r\nNada de any.\r\n');
  runInit(personal(root, { agents: ['copilot'] }));
  runInit(personal(root));
  const text = read(root, COPILOT);
  assert.ok(text.startsWith('# Regras do projeto\r\n\r\nNada de any.\r\n'));
  assert.equal(text.split(START).length, 2, 'um bloco só');
  assert.doesNotMatch(text.replace(/\r\n/g, ''), /\n/, 'tudo em CRLF');
  // Bloco desatualizado é trocado, o resto fica.
  fs.writeFileSync(path.join(root, COPILOT), text.replace(/Copilot Review Instructions/, 'velho'));
  runInit(personal(root));
  assert.equal(read(root, COPILOT), text);
});

test('agents: padrões por modo, none, nome inválido e company opt-in', () => {
  const root = yarnProject();
  assert.deepEqual(runInit(personal(root)).install.agents, ['claude', 'codex']);
  assert.ok(has(root, `.codex/${SKILL}`) && has(root, `.claude/${SKILL}`));
  assert.ok(!has(root, COPILOT), 'o copilot-instructions cru do gate não vai mais sem copilot');
  const company = yarnProject();
  assert.deepEqual(runInit(base(company)).install.agents, []);
  assert.ok(!has(company, '.codex') && !has(company, '.claude'));
  const opted = yarnProject();
  runInit(base(opted, { agents: ['codex'] }));
  assert.ok(has(opted, `.codex/${SKILL}`));
  assert.deepEqual(parseArgs(['--agents', 'none']).agents, []);
  assert.deepEqual(parseArgs(['--agents', 'codex, claude']).agents, ['codex', 'claude']);
  assert.equal(parseArgs([]).agents, null);
  assert.throws(() => parseArgs(['--agents', 'claude,gpt']), /gpt/);
});

test('agents: --skip-codex vira atalho depreciado; agente removido fica e avisa', () => {
  const root = yarnProject();
  const skipped = runInit(personal(root, { skipCodex: true }));
  assert.deepEqual(skipped.install.agents, ['claude']);
  assert.ok(skipped.warnings.some((w) => /--skip-codex/.test(w) && /--agents/.test(w)));
  assert.ok(!has(root, '.codex'));

  const again = yarnProject();
  runInit(personal(again, { agents: ['codex', 'copilot'] }));
  write(again, `.codex/${SKILL}`, '# mexido\n');
  const rerun = runInit(personal(again, { agents: ['claude'] }));
  assert.equal(read(again, `.codex/${SKILL}`), '# mexido\n');
  assert.ok(has(again, COPILOT));
  assert.ok(rerun.warnings.some((w) => /codex/.test(w) && w.includes(`.codex/${SKILL}`)));
  assert.ok(rerun.warnings.some((w) => /copilot/.test(w) && w.includes(COPILOT)));
  // Voltar com o codex não vira conflito.
  runInit(personal(again, { agents: ['codex'] }));
  assert.equal(read(again, `.codex/${SKILL}`), read(TEMPLATE_ROOT, `.codex/${SKILL}`));
});

test('doctor: não exige o que o init deixou de fora por --agents e --no-dependabot', () => {
  const { analyzeQualityGate, requiredFiles } = require('./doctor.cjs');
  const files = requiredFiles('personal', { agents: ['claude'], dependabot: false });
  for (const absent of [DEPENDABOT, COPILOT, `.codex/${SKILL}`]) assert.ok(!files.includes(absent), absent);
  assert.ok(requiredFiles('personal', { agents: ['codex', 'copilot'] }).includes(COPILOT));
  assert.ok(requiredFiles('full').includes(`.codex/${SKILL}`), 'instalação antiga sem agents');

  const root = yarnProject();
  runInit(personal(root, { agents: ['claude'], dependabot: false }));
  const checks = analyzeQualityGate({ root }).checks;
  assert.match(checks.find((check) => check.name === 'SKILL.md <= 500 linhas').detail, /linhas/);
  const none = yarnProject();
  runInit(personal(none, { agents: [] }));
  const skill = analyzeQualityGate({ root: none }).checks.find(
    (check) => check.name === 'SKILL.md <= 500 linhas',
  );
  assert.deepEqual([skill.level, skill.detail], ['ok', 'skill não instalada']);
});
