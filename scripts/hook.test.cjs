const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { hookStatus, run } = require('./hook.cjs');

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-hook-'));
  childProcess.execFileSync('git', ['init', '-q'], { cwd: root });
  return root;
}

const quietRun = (argv) => {
  const lines = [];
  const code = run(argv, { log: (line) => lines.push(line) });
  return { code, out: lines.join('\n') };
};

test('ação desconhecida ou ausente não instala nada (exit 2)', () => {
  const root = repo();
  for (const argv of [[], ['help'], ['--root', root], ['statuss', '--root', root]]) {
    assert.equal(quietRun(argv).code, 2, argv.join(' '));
  }
  assert.ok(!fs.existsSync(path.join(root, '.git/hooks/pre-push')));
});

test('status mostra o hook gerenciado, o customizado e o ausente', () => {
  const root = repo();
  assert.equal(quietRun(['install', '--root', root]).code, 0);
  fs.writeFileSync(path.join(root, '.git/hooks/pre-commit'), '#!/bin/sh\necho meu\n');
  const status = hookStatus(root);
  assert.equal(status.hooksPath, null);
  assert.deepEqual(
    status.hooks.map((hook) => [hook.name, hook.state]),
    [
      ['pre-push', 'gerenciado'],
      ['pre-commit', 'customizado'],
    ],
  );
  const { code, out } = quietRun(['status', '--root', root]);
  assert.equal(code, 0);
  assert.match(out, /pre-push\s+gerenciado/);
  assert.equal(quietRun(['install', '--root', root, '--hook', 'pre-commit']).code, 1, 'conflito');
  assert.equal(quietRun(['uninstall', '--root', root]).code, 0);
  assert.equal(hookStatus(root).hooks[0].state, 'ausente');
  assert.equal(JSON.parse(quietRun(['status', '--root', root, '--json']).out).hooks.length, 2);
});

test('status respeita core.hooksPath e o install grava nessa pasta sem pisar hook do projeto', () => {
  const root = repo();
  childProcess.execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root });
  fs.mkdirSync(path.join(root, '.githooks'));
  fs.writeFileSync(path.join(root, '.githooks/pre-push'), '#!/bin/sh\n');
  const status = hookStatus(root);
  assert.equal(status.hooksPath, '.githooks');
  assert.equal(status.dir, path.join(root, '.githooks'));
  assert.equal(status.hooks[0].state, 'customizado');
  const conflict = quietRun(['install', '--root', root]);
  assert.equal(conflict.code, 1);
  assert.match(conflict.out, /conflict .*\.githooks/);
  fs.rmSync(path.join(root, '.githooks/pre-push'));
  const { code, out } = quietRun(['install', '--root', root]);
  assert.equal(code, 0);
  assert.match(out, /installed .*\.githooks/);
  assert.equal(hookStatus(root).hooks[0].state, 'gerenciado');
  assert.match(quietRun(['status', '--root', root]).out, /core\.hooksPath/);
});

test('fora de um repositório git', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-hook-'));
  const status = hookStatus(dir, () => {
    throw new Error('sem git');
  });
  assert.equal(status.status, 'skipped');
  assert.match(quietRun(['status', '--root', dir]).out, /\.git/);
});
