const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  COMMANDS,
  GROUPS,
  HELP,
  MENU_ITEMS,
  main,
  menuAction,
  quickStatus,
  readKey,
  renderHelp,
  renderMenu,
  resolve,
  runMenu,
} = require('./qg.cjs');
const { palette } = require('./lib/console-ui.cjs');

const QG = path.join(__dirname, 'qg.cjs');
const ROOT = path.join(__dirname, '..');

test('resolve prints help for no command, help, --help and -h', () => {
  for (const args of [[], ['help'], ['--help'], ['-h']]) assert.equal(resolve(args, ROOT).out, HELP);
});

test('resolve prints the package version from VERSION', () => {
  assert.equal(resolve(['version'], ROOT).out, fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim());
  assert.equal(resolve(['--version'], ROOT).code, 0);
  assert.equal(resolve(['version'], path.join(os.tmpdir(), 'nao-existe-qg')).out, 'desconhecida');
});

test('resolve rejects an unknown command with exit 2 and the help text', () => {
  const r = resolve(['nope'], ROOT);
  assert.equal(r.code, 2);
  assert.match(r.out, /comando desconhecido: nope/);
  assert.match(r.out, /qg <comando>/);
});

test('resolve maps every command to its script and default arguments, passing extras through', () => {
  const r = resolve(['pr', '--json'], ROOT);
  assert.equal(r.run.script, path.join(ROOT, 'scripts', 'local-validate.cjs'));
  assert.deepEqual(r.run.args, ['--profile', 'pr', '--json']);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-base-'));
  const diffReport = path.join(tmp, '.quality-gate', 'reports', 'diff-coverage.json');
  assert.deepEqual(resolve(['diff'], ROOT, tmp).run.args, ['--base', 'origin/main', '--report', diffReport]);
  assert.deepEqual(resolve(['diff', '--base', 'origin/x'], ROOT, tmp).run.args, [
    '--report',
    diffReport,
    '--base',
    'origin/x',
  ]);
  assert.deepEqual(resolve(['diff', '--report', 'x.json'], ROOT, tmp).run.args.slice(2), [
    '--report',
    'x.json',
  ]);
  assert.deepEqual(resolve(['snapshot', '--pr', '7'], ROOT, tmp).run.args.slice(0, 1), ['--output']);
  assert.deepEqual(resolve(['html'], ROOT, tmp).run.args.slice(-1), ['--open']);
  assert.deepEqual(resolve(['coverage'], ROOT).run.args, ['check']);
  assert.deepEqual(resolve(['testfirst', '--base', 'main'], ROOT, tmp).run.args, [
    '--report',
    path.join(tmp, '.quality-gate', 'reports', 'test-first.json'),
    '--base',
    'main',
  ]);
  const red = resolve(['red'], ROOT, tmp).run;
  assert.equal(red.script, path.join(ROOT, 'scripts', 'red-check.cjs'));
  assert.deepEqual(red.args, ['--report', path.join(tmp, '.quality-gate', 'reports', 'red-check.json')]);
  assert.deepEqual(resolve(['red', '--base', 'main', '--json'], ROOT, tmp).run.args, [
    '--report',
    path.join(tmp, '.quality-gate', 'reports', 'red-check.json'),
    '--base',
    'main',
    '--json',
  ]);
  assert.deepEqual(resolve(['e2e', '--keep'], ROOT, tmp).run.args, ['--keep']);
  assert.deepEqual(resolve(['coverage', 'update'], ROOT).run.args, ['update']);
  for (const name of Object.keys(COMMANDS)) {
    const argv = name === 'babysit' ? [name, '7'] : [name];
    assert.ok(fs.existsSync(resolve(argv, ROOT).run.script), `script de ${name} existe`);
  }
});

test('main delegates to the script through the injected spawner and returns its exit code', () => {
  const calls = [];
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { status: 3 };
  };
  const r = main(['secrets', '--all'], { root: ROOT, spawn, cwd: ROOT });
  assert.equal(r.code, 3);
  assert.equal(calls[0].cmd, process.execPath);
  assert.deepEqual(calls[0].args, [
    path.join(ROOT, 'scripts', 'secret-scan.cjs'),
    '--report',
    path.join(ROOT, '.quality-gate', 'reports', 'secrets.json'),
    '--all',
  ]);
  assert.equal(calls[0].opts.stdio, 'inherit');
  assert.equal(main(['secrets'], { root: ROOT, spawn: () => ({ status: null }) }).code, 1);
});

test('e2e: qg help runs the real CLI and prints the commands', () => {
  const r = childProcess.spawnSync(process.execPath, [QG, 'help'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /secrets/);
  assert.match(r.stdout, /fleet/);
});

test('e2e: qg nope exits 2 with a clear message', () => {
  const r = childProcess.spawnSync(process.execPath, [QG, 'nope'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stdout, /desconhecido/);
});

test('e2e: qg secrets runs the scanner in a clean repo and exits 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-e2e-'));
  childProcess.execFileSync('git', ['init', '-q', dir]);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'texto normal\n');
  const r = childProcess.spawnSync(process.execPath, [QG, 'secrets', '--all'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PASSED/);
});

test('every command in the help groups exists, hotkeys are unique, and init stays out of the menu', () => {
  const items = GROUPS.flatMap((group) => group.items);
  for (const item of items) assert.ok(COMMANDS[item.name], `comando ${item.name}`);
  assert.equal(new Set(items.map((item) => item.key)).size, items.length);
  assert.ok(!MENU_ITEMS.some((item) => item.name === 'init'));
});

test('menuAction moves with arrows (wrapping), runs by Enter or hotkey, and quits', () => {
  const last = MENU_ITEMS.length - 1;
  assert.deepEqual(menuAction({ name: 'up' }, 0), { move: last });
  assert.deepEqual(menuAction({ name: 'down' }, last), { move: 0 });
  assert.equal(menuAction({ name: 'return' }, 0).run, MENU_ITEMS[0]);
  assert.equal(menuAction({ name: 's' }, 0).run.name, 'secrets');
  assert.ok(menuAction({ name: 'q' }, 0).quit);
  assert.ok(menuAction({ name: 'c', ctrl: true }, 0).quit);
  assert.ok(menuAction({ sequence: '?' }, 0).help);
  assert.equal(menuAction({ name: 'z' }, 0), null);
});

test('renderMenu marks the selected item and lists only menu items', () => {
  const out = renderMenu(palette(false), ROOT, { project: 'demo', branch: 'feat/x', base: 'dev' }, 1);
  assert.ok(out.includes(`❯ [ ${MENU_ITEMS[1].key} ] ${MENU_ITEMS[1].name}`));
  assert.match(out, /demo · feat\/x → dev/);
  assert.doesNotMatch(out, /\[ i \] init/);
});

test('baseBranch prefers policy.install.branches, then origin/HEAD, then main', () => {
  const { baseBranch } = require('./lib/base-branch.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-base-'));
  assert.equal(baseBranch(dir, { gitDefault: () => null }), 'main');
  assert.equal(baseBranch(dir, { gitDefault: () => 'trunk' }), 'trunk');
  fs.mkdirSync(path.join(dir, '.quality-gate'));
  fs.writeFileSync(path.join(dir, '.quality-gate', 'policy.json'), '{"install":{"branches":["dev","main"]}}');
  assert.equal(baseBranch(dir, { gitDefault: () => 'trunk' }), 'dev');
});

test('palette paints only when enabled, and colorEnabled honors NO_COLOR and FORCE_COLOR', () => {
  const { colorEnabled, displayWidth } = require('./lib/console-ui.cjs');
  assert.equal(palette(false).red('x'), 'x');
  assert.notEqual(palette(true).red('x'), 'x');
  assert.equal(displayWidth(palette(true).red('abc')), 3);
  assert.equal(colorEnabled({ isTTY: true }, { NO_COLOR: '1' }), false);
  assert.equal(colorEnabled({ isTTY: false }, { FORCE_COLOR: '1' }), true);
  assert.equal(colorEnabled({ isTTY: true }, {}), true);
});

test('runMenu navigates, runs the chosen command, shows help and quits with the last exit code', async () => {
  const { EventEmitter } = require('node:events');
  const keys = [
    { name: 'down' },
    { name: 'z' },
    { name: 'return' },
    { name: 'x' },
    { sequence: '?' },
    { name: 'x' },
    { name: 's' },
    { name: 'q' },
  ];
  let out = '';
  const ran = [];
  const code = await runMenu(
    { stdin: new EventEmitter(), stdout: { isTTY: false, write: (text) => (out += text) } },
    {
      root: ROOT,
      info: { project: 'demo', branch: 'b', base: 'dev' },
      nextKey: async () => keys.shift(),
      run: (argv) => {
        ran.push(argv[0]);
        return { code: argv[0] === 'secrets' ? 4 : 0 };
      },
    },
  );
  assert.deepEqual(ran, [MENU_ITEMS[1].name, 'secrets']);
  assert.equal(code, 4);
  assert.match(out, /✔ terminou/);
  assert.match(out, /✖ saiu com código 4/);
  assert.match(out, /qg <comando>/, 'mostrou a ajuda');
  const quitAtMenu = await runMenu(
    { stdin: new EventEmitter(), stdout: { write() {} } },
    { root: ROOT, info: {}, nextKey: async () => ({ name: 'escape' }), run: () => ({ code: 0 }) },
  );
  assert.equal(quitAtMenu, 0);
});

test('readKey toggles raw mode around a single keypress', async () => {
  const { EventEmitter } = require('node:events');
  /** @type {any} */
  const stdin = new EventEmitter();
  const modes = [];
  stdin.setRawMode = (on) => modes.push(on);
  stdin.resume = () => {};
  stdin.pause = () => {};
  const pending = readKey(stdin);
  stdin.emit('keypress', 'a', { name: 'a' });
  assert.deepEqual(await pending, { name: 'a', sequence: 'a' });
  assert.deepEqual(modes, [true, false]);
});

test('renderMenu shows the status line and the last command result; help lists init', () => {
  const c = palette(false);
  const info = { project: 'demo', branch: 'b', base: 'dev' };
  const ok = renderMenu(c, ROOT, info, 0, {
    width: 80,
    status: 'ratchet ✔ 5/5',
    last: { name: 'doctor', code: 0 },
  });
  assert.match(ok, /ratchet ✔ 5\/5/);
  assert.match(ok, /último: doctor ✔/);
  assert.match(renderMenu(c, ROOT, info, 0, { last: { name: 'pr', code: 2 } }), /último: pr ✖ 2/);
  assert.match(renderHelp(c, ROOT, info, 80), /\[ i \] init/);
});

test('qg help <comando> details a command; unknown names get a typo suggestion', () => {
  assert.match(resolve(['help', 'diff'], ROOT).out, /qg diff --base origin\/main/);
  assert.equal(resolve(['help', 'nada'], ROOT).code, 2);
  const typo = resolve(['docter'], ROOT);
  assert.equal(typo.code, 2);
  assert.match(typo.out, /Você quis dizer qg doctor\?/);
  const { suggest } = require('./qg.cjs');
  assert.equal(suggest('xyzzyq'), null);
  const { DETAILS } = require('./qg.cjs');
  for (const name of Object.keys(COMMANDS)) assert.ok(DETAILS[name], `ajuda de ${name}`);
});

test('locate prefers the project copy, warns when stale, blocks without the gate', () => {
  const { locate } = require('./qg.cjs');
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-loc-'));
  const exec = (cwd, cmd, args) => (args[0] === 'rev-parse' && args[1] === 'HEAD' ? 'bbbbbbbcafe' : project);
  assert.match(locate('coverage', project, ROOT, exec, {}).block, /não tem o quality gate instalado/);
  assert.deepEqual(locate('secrets', project, ROOT, exec, {}), {});
  assert.deepEqual(locate('init', project, ROOT, exec, {}), {});
  assert.match(locate('testfirst', project, ROOT, exec, {}).block, /não tem o quality gate/);
  fs.mkdirSync(path.join(project, 'scripts'));
  fs.mkdirSync(path.join(project, '.quality-gate'));
  fs.writeFileSync(path.join(project, 'scripts', 'qg.cjs'), '');
  fs.writeFileSync(path.join(project, '.quality-gate', 'policy.json'), '{}');
  fs.writeFileSync(path.join(project, '.quality-gate', 'VERSION'), '1.0.0\ncommit aaaaaaa\n');
  const stale = locate('coverage', project, ROOT, exec, {});
  assert.equal(stale.delegate, path.join(project, 'scripts', 'qg.cjs'));
  assert.match(stale.warn, /aaaaaaa.*bbbbbbb/);
  fs.writeFileSync(path.join(project, '.quality-gate', 'VERSION'), '1.0.0\ncommit bbbbbbb\n');
  assert.equal(locate('coverage', project, ROOT, exec, {}).warn, null);
  assert.deepEqual(locate('coverage', project, ROOT, exec, { QG_USE_CHECKOUT: '1' }), {});
  // e2e instala o gate do checkout: nunca delega para a cópia do projeto.
  assert.deepEqual(locate('e2e', project, ROOT, exec, {}), {});
  assert.deepEqual(
    locate('coverage', ROOT, ROOT, () => ROOT, {}),
    {},
  );
});

test('qg babysit runs one diagnosis cycle for the branch PR, a given PR, and refuses without a PR', () => {
  const calls = [];
  const withPr = (cwd, cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    return '7';
  };
  const r = resolve(['babysit', '--json'], ROOT, os.tmpdir(), withPr);
  assert.equal(path.basename(r.run.script), 'babysit-loop.cjs');
  assert.deepEqual(r.run.args, ['--pr', '7', '--once', '--json']);
  assert.match(calls[0], /^gh pr view/);
  const never = () => assert.fail('não consulta o gh');
  assert.deepEqual(resolve(['babysit', '12'], ROOT, os.tmpdir(), never).run.args, ['--once', '12']);
  assert.deepEqual(resolve(['babysit', '--pr', '5'], ROOT, os.tmpdir(), never).run.args, [
    '--once',
    '--pr',
    '5',
  ]);
  const none = resolve(['babysit'], ROOT, os.tmpdir(), () => null);
  assert.equal(none.code, 2);
  assert.match(none.out, /esta branch não tem PR; passe o número/);
});

test('qg babysit is in the menu and its help says the continuous loop belongs to the agent', () => {
  const item = MENU_ITEMS.find((entry) => entry.name === 'babysit');
  assert.equal(item.key, 'b');
  const help = resolve(['help', 'babysit'], ROOT).out;
  assert.match(help, /skill babysit-pr/);
  assert.match(help, /um ciclo/);
  assert.match(help, /qg babysit 7/);
});

test('qg newcode e qg newdup resolvem o script certo e injetam --base origin/<base> quando ausente', () => {
  for (const [name, script] of [
    ['newcode', 'new-code-findings.cjs'],
    ['newdup', 'new-code-duplication.cjs'],
  ]) {
    const run = resolve([name, '--json'], ROOT).run;
    assert.equal(path.basename(run.script), script);
    assert.equal(run.args[0], '--base');
    assert.match(run.args[1], /^origin\//);
    const args = resolve([name, '--base', 'origin/dev'], ROOT).run.args;
    assert.deepEqual(args.slice(-2), ['--base', 'origin/dev']);
    // Só o newcode grava relatório para o painel; o newdup não aparece nele.
    assert.equal(args.includes('--report'), name === 'newcode');
    assert.match(resolve(['help', name], ROOT).out, new RegExp(`qg ${name} --strict`));
  }
});

test('qg fix e qg hook resolvem para local-validate --fix e hook.cjs', () => {
  assert.deepEqual(resolve(['fix'], ROOT).run.args, ['--fix']);
  const hook = resolve(['hook', 'status'], ROOT).run;
  assert.match(hook.script, /hook\.cjs$/);
  assert.deepEqual(hook.args, ['status']);
  assert.match(resolve(['help', 'pr'], ROOT).out, /qg pr --staged/);
  assert.match(resolve(['help', 'init'], ROOT).out, /--mode personal/);
  assert.ok(!MENU_ITEMS.some((item) => item.name === 'hook'));
});

test('menu e ajuda citam as ferramentas novas; o cabeçalho do menu mostra o placar das ferramentas', () => {
  const wide = renderHelp(palette(false), ROOT, null, 160);
  assert.match(wide, /LCOV e Cobertura XML/);
  assert.match(wide, /73 regras/);
  assert.match(wide, /segredos e regras de PR/);
  assert.match(resolve(['help', 'dashboard'], ROOT).out, /último resultado de cada ferramenta/);
  assert.match(resolve(['help', 'pr'], ROOT).out, /pr-rules\.json/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-quick-'));
  const c = palette(false);
  assert.equal(quickStatus(c, dir), 'sem medições ainda: rode [c] ratchet ou [n] snapshot');
  fs.mkdirSync(path.join(dir, '.quality-gate', 'reports'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.quality-gate', 'reports', 'pr-rules.json'),
    JSON.stringify({
      status: 'warned',
      results: [{ id: 'a', level: 'warn', status: 'violated', message: 'm' }],
    }),
  );
  assert.equal(quickStatus(c, dir), 'ferramentas 0/1');
});
