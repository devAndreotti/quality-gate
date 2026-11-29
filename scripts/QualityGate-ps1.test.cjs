// QualityGate.ps1 (wrapper legado): ajuda, bug do posicional e delegação para o qg.cjs.
// Roda só onde houver pwsh (PowerShell 7); sem ele os testes são pulados.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const SCRIPT = path.join(__dirname, 'QualityGate.ps1');
const hasPwsh = childProcess.spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0;
const skip = hasPwsh ? false : 'pwsh não instalado';

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-ps1-'));
  childProcess.execFileSync('git', ['init', '-q'], { cwd: root });
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.mkdirSync(path.join(root, 'scripts'));
  // O git-hooks.cjs real: com o bug, "help" virava -Hook help e ele instalava o pre-push.
  fs.copyFileSync(path.join(__dirname, 'git-hooks.cjs'), path.join(root, 'scripts', 'git-hooks.cjs'));
  return root;
}

// qg.cjs falso no projeto: grava o argv que recebeu.
function fakeQg(root) {
  const log = path.join(root, 'qg-argv.json');
  const body = `require('fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));\n`;
  fs.writeFileSync(path.join(root, 'scripts', 'qg.cjs'), body);
  return () => JSON.parse(fs.readFileSync(log, 'utf8'));
}

function ps(root, args) {
  const result = childProcess.spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', SCRIPT, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60000,
  });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

test('posicional "help" mostra a ajuda e não instala hook', { skip }, () => {
  const root = project();
  for (const args of [['help'], ['-Help'], ['qualquer']]) {
    const { code, out } = ps(root, args);
    assert.match(out, /COMANDOS/i, args.join(' '));
    assert.equal(code, args[0] === 'qualquer' ? 2 : 0, out);
  }
  assert.ok(!fs.existsSync(path.join(root, '.git', 'hooks', 'pre-push')), 'instalou hook');
  const bad = ps(root, ['-Hook', 'help']);
  assert.notEqual(bad.code, 0);
  assert.ok(!fs.existsSync(path.join(root, '.git', 'hooks', 'pre-push')), 'instalou hook');
});

test('-Fix e -Hook delegam para o qg.cjs do projeto e avisam o comando novo', { skip }, () => {
  const root = project();
  const argv = fakeQg(root);
  const fix = ps(root, ['-Fix']);
  assert.equal(fix.code, 0, fix.out);
  assert.deepEqual(argv(), ['fix']);
  assert.match(fix.out, /qg fix/);
  const hook = ps(root, ['-Hook', 'status']);
  assert.equal(hook.code, 0, hook.out);
  assert.deepEqual(argv().slice(0, 2), ['hook', 'status']);
  assert.match(hook.out, /qg hook status/);
});

test('-Init delega para qg init --mode personal (e -Company para company)', { skip }, () => {
  const root = project();
  const personal = ps(root, ['-Init', '-DryRun', '-SkipGitHub', '-SkipCommit']);
  assert.equal(personal.code, 0, personal.out);
  assert.match(personal.out, /qg init --mode personal/);
  assert.match(personal.out, /Quality Gate init \(personal\) — dry-run/);
  const company = ps(root, ['-Init', '-Company', '-DryRun', '-Branches', 'dev,main']);
  assert.equal(company.code, 0, company.out);
  assert.match(company.out, /Quality Gate init \(company\) — dry-run/);
  assert.ok(!fs.existsSync(path.join(root, '.quality-gate')), 'dry-run gravou');
});
