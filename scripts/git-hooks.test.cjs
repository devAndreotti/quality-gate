const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  HOOK_MARKER,
  getGitHooksDir,
  installHook,
  parseArgs,
  renderPreCommitHook,
  renderPrePushHook,
  uninstallHook,
} = require('./git-hooks.cjs');

function tempGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-hooks-'));
  fs.mkdirSync(path.join(dir, '.git/hooks'), { recursive: true });
  return dir;
}

test('parseArgs supports install, uninstall, dry-run, force, json', () => {
  assert.equal(parseArgs(['install', '--dry-run']).dryRun, true);
  assert.equal(parseArgs(['uninstall', '--force']).action, 'uninstall');
  assert.equal(parseArgs(['--root=/custom/path']).root, '/custom/path');
});

test('installHook creates pre-push hook idempotently', () => {
  const root = tempGitRepo();
  const res = installHook({ root });
  assert.equal(res.status, 'installed');
  assert.ok(fs.existsSync(res.path));
  const content = fs.readFileSync(res.path, 'utf8');
  assert.match(content, new RegExp(HOOK_MARKER));

  // Reinstala sem conflito pois contem o marker
  const res2 = installHook({ root });
  assert.equal(res2.status, 'installed');
});

test('installHook detects custom unmanaged hook conflict unless forced', () => {
  const root = tempGitRepo();
  const hookPath = path.join(root, '.git/hooks/pre-push');
  fs.writeFileSync(hookPath, '#!/bin/sh\necho custom\n');

  const conflict = installHook({ root, force: false });
  assert.equal(conflict.status, 'conflict');

  const forced = installHook({ root, force: true });
  assert.equal(forced.status, 'installed');
});

test('uninstallHook removes managed hook and protects custom hook', () => {
  const root = tempGitRepo();
  installHook({ root });
  const un = uninstallHook({ root });
  assert.equal(un.status, 'uninstalled');
  assert.equal(fs.existsSync(un.path), false);

  // Custom hook
  fs.writeFileSync(un.path, '#!/bin/sh\necho custom\n');
  const conflict = uninstallHook({ root, force: false });
  assert.equal(conflict.status, 'conflict');
  assert.equal(fs.existsSync(un.path), true);
});

test('installHook skips gracefully when no .git folder exists', () => {
  const noGit = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-nogit-'));
  const res = installHook({ root: noGit });
  assert.equal(res.status, 'skipped');
});

test('renderPreCommitHook carries the managed marker and runs secret-scan and prettier', () => {
  const content = renderPreCommitHook();
  assert.ok(content.startsWith('#!/bin/sh\n'));
  assert.match(content, new RegExp(HOOK_MARKER));
  assert.match(content, /node scripts\/secret-scan\.cjs --diff/);
  assert.match(content, /node_modules\/\.bin\/prettier --check/);
  assert.match(content, /git diff --cached --name-only --diff-filter=ACM/);
  assert.doesNotMatch(content, /local-validate/);
});

test('renderPreCommitHook runs eslint with --max-warnings=0 on staged JS files behind an existence guard', () => {
  const content = renderPreCommitHook();
  assert.match(content, /\[ -x "node_modules\/\.bin\/eslint" \]/);
  assert.match(content, /node_modules\/\.bin\/eslint --max-warnings=0/);
  assert.match(content, /\\\.\(cjs\|mjs\|js\)\$/);
  assert.match(content, /ESLint nao instalado/);
});

test('pre-commit hook fails on a staged file with a real lint error and passes a clean one', (t) => {
  const realEslint = path.join(__dirname, '..', 'node_modules', 'eslint', 'bin', 'eslint.js');
  if (!fs.existsSync(realEslint)) {
    t.skip('eslint nao instalado no checkout; rode npm ci');
    return;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-eslint-hook-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  // Config local sem imports: so a regra no-undef, nada de rede nem dependencias.
  fs.writeFileSync(
    path.join(root, 'eslint.config.js'),
    "module.exports = [{ rules: { 'no-undef': 'error' } }];\n",
  );
  fs.mkdirSync(path.join(root, 'node_modules/.bin'), { recursive: true });
  fs.symlinkSync(realEslint, path.join(root, 'node_modules/.bin/eslint'));
  installHook({ root, hook: 'pre-commit' });

  fs.writeFileSync(path.join(root, 'good.cjs'), 'module.exports = 1;\n');
  execFileSync('git', ['add', 'good.cjs'], { cwd: root });
  const ok = spawnSync('sh', [path.join(root, '.git/hooks/pre-commit')], { cwd: root, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);

  fs.writeFileSync(path.join(root, 'bad.cjs'), 'module.exports = missingIdentifier;\n');
  execFileSync('git', ['add', 'bad.cjs'], { cwd: root });
  const bad = spawnSync('sh', [path.join(root, '.git/hooks/pre-commit')], { cwd: root, encoding: 'utf8' });
  assert.notEqual(bad.status, 0, 'hook deve bloquear lint error staged');
  assert.match(bad.stdout + bad.stderr, /no-undef|missingIdentifier/);
});

test('pre-commit hook skips eslint with a message and does not fail when eslint is not installed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-eslint-skip-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  installHook({ root, hook: 'pre-commit' });
  fs.writeFileSync(path.join(root, 'bad.cjs'), 'module.exports = missingIdentifier;\n');
  execFileSync('git', ['add', 'bad.cjs'], { cwd: root });
  const res = spawnSync('sh', [path.join(root, '.git/hooks/pre-commit')], { cwd: root, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout + res.stderr, /ESLint nao instalado/);
});

test('renderPrePushHook keeps the pre-push checks and does not run the pre-commit checks', () => {
  const content = renderPrePushHook();
  assert.match(content, /node scripts\/local-validate\.cjs --profile=pr/);
  assert.doesNotMatch(content, /secret-scan/);
  assert.doesNotMatch(content, /prettier/);
});

test('installHook with hook pre-commit writes pre-commit and leaves pre-push alone', () => {
  const root = tempGitRepo();
  const res = installHook({ root, hook: 'pre-commit' });
  assert.equal(res.status, 'installed');
  assert.equal(path.basename(res.path), 'pre-commit');
  assert.equal(fs.existsSync(path.join(root, '.git/hooks/pre-push')), false);
  const content = fs.readFileSync(res.path, 'utf8');
  assert.equal(content, renderPreCommitHook());
  // NTFS não guarda bit de execução (o stat sempre dá 0o666) e o Git for Windows roda o hook pelo sh
  // sem olhar o modo; o push real do hook no Windows é coberto pelo teste com remoto bare.
  if (process.platform !== 'win32') {
    assert.ok((fs.statSync(res.path).mode & 0o111) !== 0, 'hook deve ser executavel');
  }
});

test('installHook detects custom pre-commit conflict unless forced', () => {
  const root = tempGitRepo();
  const hookPath = path.join(root, '.git/hooks/pre-commit');
  fs.writeFileSync(hookPath, '#!/bin/sh\necho custom\n');

  const conflict = installHook({ root, hook: 'pre-commit' });
  assert.equal(conflict.status, 'conflict');
  assert.match(fs.readFileSync(hookPath, 'utf8'), /echo custom/);

  const forced = installHook({ root, hook: 'pre-commit', force: true });
  assert.equal(forced.status, 'installed');
});

test('uninstallHook with hook pre-commit removes only the managed pre-commit hook', () => {
  const root = tempGitRepo();
  installHook({ root });
  installHook({ root, hook: 'pre-commit' });
  const un = uninstallHook({ root, hook: 'pre-commit' });
  assert.equal(un.status, 'uninstalled');
  assert.equal(path.basename(un.path), 'pre-commit');
  assert.equal(fs.existsSync(un.path), false);
  assert.equal(fs.existsSync(path.join(root, '.git/hooks/pre-push')), true);
});

test('installHook and uninstallHook reject unknown hook names', () => {
  const root = tempGitRepo();
  assert.equal(installHook({ root, hook: 'post-merge' }).status, 'invalid');
  assert.equal(uninstallHook({ root, hook: 'post-merge' }).status, 'invalid');
  assert.equal(fs.existsSync(path.join(root, '.git/hooks/post-merge')), false);
});

test('parseArgs reads --hook in both forms and defaults to pre-push', () => {
  assert.equal(parseArgs(['install']).hook, 'pre-push');
  assert.equal(parseArgs(['install', '--hook=pre-commit']).hook, 'pre-commit');
  assert.equal(parseArgs(['install', '--hook', 'pre-commit']).hook, 'pre-commit');
});

function realGitRepo(prefix = 'qg-hooks-real-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

test('getGitHooksDir follows core.hooksPath (the directory git really reads)', () => {
  const root = realGitRepo();
  execFileSync('git', ['config', 'core.hooksPath', 'meus-hooks'], { cwd: root });
  assert.equal(getGitHooksDir(root), path.join(root, 'meus-hooks'));
  const res = installHook({ root });
  assert.equal(res.status, 'installed');
  assert.equal(res.path, path.join(root, 'meus-hooks', 'pre-push'));
});

test('getGitHooksDir in a linked worktree points to the shared hooks dir, not the ignored per-worktree one', () => {
  const root = realGitRepo();
  execFileSync(
    'git',
    ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x'],
    {
      cwd: root,
    },
  );
  const wt = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qg-hooks-wt-')), 'wt');
  execFileSync('git', ['worktree', 'add', '-q', wt], { cwd: root });
  assert.equal(fs.realpathSync(getGitHooksDir(wt)), fs.realpathSync(path.join(root, '.git', 'hooks')));
});

test('installHook refuses to write into a husky hooksPath and says how to wire the gate', () => {
  const root = realGitRepo();
  execFileSync('git', ['config', 'core.hooksPath', '.husky/_'], { cwd: root });
  const res = installHook({ root });
  assert.equal(res.status, 'husky');
  assert.match(res.reason, /husky/);
  assert.match(res.reason, /\.husky\/pre-push/);
  assert.match(res.reason, /node scripts\/local-validate\.cjs --profile=pr/);
  assert.equal(fs.existsSync(path.join(root, '.husky')), false);
});

test('rendered hooks are LF only (sh breaks on CRLF)', () => {
  assert.doesNotMatch(renderPrePushHook(), /\r/);
  assert.doesNotMatch(renderPreCommitHook(), /\r/);
});

test('pre-push hook pushes to a local bare remote when the gate passes and blocks when it fails', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'qg push é-'));
  const remote = path.join(base, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  const root = path.join(base, 'work');
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: root });
  fs.writeFileSync(
    path.join(root, 'scripts/local-validate.cjs'),
    "if (process.env.QG_FAKE_GATE === 'fail') { console.error('gate reprovou: cobertura caiu'); process.exit(1); }\n",
  );
  const git = (args, env = {}) =>
    spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });
  git(['add', '.']);
  git(['commit', '-q', '-m', 'init']);
  assert.equal(installHook({ root }).status, 'installed');

  const pass = git(['push', remote, 'HEAD:refs/heads/main']);
  assert.equal(pass.status, 0, pass.stdout + pass.stderr);
  assert.match(pass.stdout + pass.stderr, /Quality Gate pre-push/);

  const fail = git(['push', remote, 'HEAD:refs/heads/outra'], { QG_FAKE_GATE: 'fail' });
  assert.notEqual(fail.status, 0);
  assert.match(fail.stdout + fail.stderr, /gate reprovou: cobertura caiu/);
  assert.match(fail.stdout + fail.stderr, /Quality Gate falhou/);
  const refs = execFileSync('git', ['for-each-ref', '--format=%(refname)'], {
    cwd: remote,
    encoding: 'utf8',
  });
  assert.doesNotMatch(refs, /outra/);
});
