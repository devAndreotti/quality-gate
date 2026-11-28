#!/usr/bin/env node
// qg — entrada única do Quality Gate. Sem argumentos, num terminal, abre o menu interativo;
// com um comando, despacha para o script correspondente repassando os argumentos.
//
// Uso: qg [comando] [argumentos]   (qg help lista os comandos)
// Exit: o do script chamado; 2 para comando desconhecido.

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { baseBranch } = require('./lib/base-branch.cjs');
const { colorEnabled, palette, renderBox, spread } = require('./lib/console-ui.cjs');

const REPORT_HTML = path.join('.quality-gate', 'reports', 'dashboard.html');

const GROUPS = [
  {
    title: 'Validar',
    icon: '◆',
    items: [
      { key: 'p', name: 'pr', desc: 'validação completa do PR (lint, testes, build, ratchet...)' },
      { key: 'c', name: 'coverage', desc: 'ratchet: cobertura e tamanho de arquivo x baseline' },
      { key: 'd', name: 'diff', desc: 'cobertura das linhas novas contra a branch base' },
      { key: 's', name: 'secrets', desc: 'varredura de segredos (--all, --diff, --history)' },
      { key: 'm', name: 'commits', desc: 'mensagens de commit (Conventional Commits)' },
    ],
  },
  {
    title: 'Painéis',
    icon: '◈',
    items: [
      { key: 'v', name: 'dashboard', desc: 'painel ao vivo no terminal' },
      { key: 'h', name: 'html', desc: 'painel em HTML, abre no navegador' },
      { key: 'n', name: 'snapshot', desc: 'estado do PR desta branch (CI, revisões, bloqueios)' },
      { key: 'e', name: 'status', desc: 'cobertura, code scanning e Dependabot (--json)' },
    ],
  },
  {
    title: 'Manutenção',
    icon: '◇',
    items: [
      { key: 'o', name: 'doctor', desc: 'confere a instalação do gate' },
      { key: 'i', name: 'init', desc: 'instala/atualiza num projeto (do checkout do gate)', menu: false },
      { key: 'f', name: 'fleet', desc: 'estado de vários repos do GitHub', menu: false },
    ],
  },
];

// args: fixos ou função (cwd, extras) -> argumentos padrão.
const COMMANDS = {
  init: { script: 'init.cjs', args: [] },
  dashboard: { script: 'dashboard.cjs', args: [] },
  html: {
    script: 'dashboard-publish.cjs',
    args: (cwd) => ['--root', cwd, '--out', path.join(cwd, REPORT_HTML), '--open'],
  },
  pr: { script: 'local-validate.cjs', args: ['--profile', 'pr'] },
  snapshot: {
    script: 'pr-snapshot.cjs',
    args: (cwd, extras) => [
      ...(extras.some((arg) => arg.startsWith('--pr'))
        ? []
        : ['--pr', git(cwd, 'gh', ['pr', 'view', '--json', 'number', '-q', '.number']) || '0']),
      '--output',
      path.join(cwd, '.quality-gate', 'reports', 'pr-snapshot.json'),
    ],
  },
  secrets: { script: 'secret-scan.cjs', args: [] },
  coverage: { script: 'quality-gate.js', args: ['check'] },
  diff: {
    script: 'diff-coverage-gate.cjs',
    args: (cwd, extras) => (extras.includes('--base') ? [] : ['--base', `origin/${baseBranch(cwd)}`]),
  },
  commits: { script: 'commit-lint.cjs', args: [] },
  fleet: { script: 'fleet-github.cjs', args: [] },
  doctor: { script: 'doctor.cjs', args: [] },
  status: { script: 'qg-status.cjs', args: [] },
};

// Checkout do gate: VERSION na raiz. Projeto instalado pelo init: .quality-gate/VERSION.
function version(root) {
  for (const file of ['VERSION', '.quality-gate/VERSION']) {
    try {
      return fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/)[0].trim();
    } catch {
      continue;
    }
  }
  return 'desconhecida';
}

// Saída de um comando (git, gh) ou null se falhar.
function git(cwd, cmd, args) {
  try {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

// Projeto, branch e base para o cabeçalho.
function projectInfo(cwd) {
  const remote = git(cwd, 'git', ['remote', 'get-url', 'origin']) || '';
  const name = remote.match(/([^/:]+?)(?:\.git)?$/)?.[1];
  return {
    project: name || path.basename(cwd),
    branch: git(cwd, 'git', ['rev-parse', '--abbrev-ref', 'HEAD']),
    base: baseBranch(cwd),
  };
}

function header(c, root, info, subtitle) {
  const short = version(root).slice(0, 7);
  const lines = [
    spread(
      `${c.bold(c.cyan('◈ Quality Gate'))}${subtitle ? c.gray(` · ${subtitle}`) : ''}`,
      c.gray(`v${short}`),
      60,
    ),
  ];
  if (info?.project) {
    const where = info.branch ? `${c.green(info.branch)} ${c.gray('→')} ${c.yellow(info.base)}` : '';
    lines.push(`  ${c.bold(info.project)}  ${where}`);
  }
  return renderBox(lines, { paint: c.cyan });
}

function renderHelp(c, root, info) {
  const lines = [header(c, root, info), ''];
  for (const group of GROUPS) {
    lines.push(`  ${c.cyan(group.icon)} ${c.bold(c.cyan(group.title.toUpperCase()))}`);
    for (const item of group.items) {
      lines.push(`    ${c.yellow(`[${item.key}]`)} ${c.green(item.name.padEnd(10))} ${c.gray(item.desc)}`);
    }
    lines.push('');
  }
  lines.push(`  ${c.bold('uso')}   ${c.green('qg')}                 ${c.gray('abre o menu interativo')}`);
  lines.push(
    `        ${c.green('qg <comando> [args]')} ${c.gray('roda direto; argumentos extras passam adiante')}`,
  );
  lines.push(`        ${c.green('qg version')}         ${c.gray('versão instalada')}`);
  lines.push(`  ${c.bold('ex.')}   ${c.gray('qg secrets --all · qg diff --base origin/main · qg html')}`);
  return lines.join('\n');
}

const HELP = renderHelp(palette(false), path.resolve(__dirname, '..'));

// Decide o que fazer sem executar nada: { code, out } ou { run: {script, args} }.
function resolve(argv, root, cwd = process.cwd()) {
  const [name, ...rest] = argv;
  if (!name || name === 'help' || name === '--help' || name === '-h') return { code: 0, out: HELP };
  if (name === 'version' || name === '--version') return { code: 0, out: version(root) };
  if (name === 'menu') return { code: 2, out: 'o menu precisa de um terminal interativo; veja qg help' };
  const cmd = COMMANDS[name];
  if (!cmd) return { code: 2, out: `comando desconhecido: ${name}\n\n${HELP}` };
  const defaults = typeof cmd.args === 'function' ? cmd.args(cwd, rest) : cmd.args;
  return { run: { script: path.join(root, 'scripts', cmd.script), args: [...defaults, ...rest] } };
}

function main(argv, deps = {}) {
  const root = deps.root || path.resolve(__dirname, '..');
  const plan = resolve(argv, root, deps.cwd);
  if (plan.run) {
    const result = (deps.spawn || spawnSync)(process.execPath, [plan.run.script, ...plan.run.args], {
      stdio: 'inherit',
    });
    return { code: result.status ?? 1 };
  }
  return plan;
}

// ── Menu interativo ────────────────────────────────────────────────────────────

const MENU_ITEMS = GROUPS.flatMap((group) => group.items.filter((item) => item.menu !== false));

// Tecla -> próxima ação: { move }, { run: item }, { help }, { quit } ou null.
function menuAction(key, index) {
  const name = key?.name;
  const count = MENU_ITEMS.length;
  if (key?.ctrl && name === 'c') return { quit: true };
  if (name === 'q' || name === 'escape') return { quit: true };
  if (name === 'up' || name === 'k') return { move: (index - 1 + count) % count };
  if (name === 'down' || name === 'j' || name === 'tab') return { move: (index + 1) % count };
  if (name === 'return' || name === 'enter') return { run: MENU_ITEMS[index] };
  if (key?.sequence === '?') return { help: true };
  const item = MENU_ITEMS.find((entry) => entry.key === name);
  return item ? { run: item } : null;
}

function renderMenu(c, root, info, index) {
  const lines = [header(c, root, info, 'menu'), ''];
  for (const group of GROUPS) {
    lines.push(`  ${c.cyan(group.icon)} ${c.bold(c.cyan(group.title.toUpperCase()))}`);
    for (const item of group.items) {
      if (item.menu === false) continue;
      const selected = MENU_ITEMS[index] === item;
      const label = `[${item.key}] ${item.name.padEnd(10)} `;
      const row = selected
        ? `  ${c.cyan('❯')} ${c.inverse(c.bold(label))} ${item.desc}`
        : `    ${c.yellow(`[${item.key}]`)} ${c.green(item.name.padEnd(10))}  ${c.gray(item.desc)}`;
      lines.push(row);
    }
    lines.push('');
  }
  lines.push(`  ${c.gray('↑↓ navega · Enter roda · letra = atalho · ? ajuda · q sai')}`);
  return lines.join('\n');
}

function readKey(stdin) {
  return new Promise((done) => {
    stdin.setRawMode(true);
    stdin.resume();
    stdin.once('keypress', (sequence, key) => {
      stdin.setRawMode(false);
      stdin.pause();
      done({ ...key, sequence });
    });
  });
}

function clear(stdout) {
  stdout.write('\x1Bc');
}

// deps (testes): nextKey() devolve a próxima tecla, run(argv) roda um comando, info e root fixos.
async function runMenu(io = process, deps = {}) {
  const { stdin, stdout } = io;
  const c = palette(colorEnabled(stdout));
  const root = deps.root || path.resolve(__dirname, '..');
  const info = deps.info || projectInfo(process.cwd());
  const run = deps.run || main;
  let nextKey = deps.nextKey;
  if (!nextKey) {
    readline.emitKeypressEvents(stdin);
    nextKey = () => readKey(stdin);
  }
  let index = 0;
  let lastCode = 0;
  for (;;) {
    clear(stdout);
    stdout.write(`${renderMenu(c, root, info, index)}\n`);
    const action = menuAction(await nextKey(), index);
    if (!action) continue;
    if (action.quit) break;
    if (action.move !== undefined) {
      index = action.move;
      continue;
    }
    clear(stdout);
    if (action.help) {
      stdout.write(`${renderHelp(c, root, info)}\n`);
    } else {
      index = MENU_ITEMS.indexOf(action.run);
      stdout.write(`  ${c.cyan('▶')} ${c.bold(`qg ${action.run.name}`)}\n\n`);
      lastCode = run([action.run.name]).code;
      const status = lastCode === 0 ? c.green('✔ terminou') : c.red(`✖ saiu com código ${lastCode}`);
      stdout.write(`\n  ${status}\n`);
    }
    stdout.write(`  ${c.gray('qualquer tecla volta ao menu · q sai')}\n`);
    const next = await nextKey();
    if (next.name === 'q' || (next.ctrl && next.name === 'c')) break;
  }
  clear(stdout);
  return lastCode;
}

module.exports = {
  COMMANDS,
  GROUPS,
  HELP,
  MENU_ITEMS,
  main,
  menuAction,
  readKey,
  renderHelp,
  renderMenu,
  resolve,
  runMenu,
};

if (require.main === module) {
  const argv = process.argv.slice(2);
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  if (interactive && (argv.length === 0 || argv[0] === 'menu')) {
    runMenu().then((code) => {
      process.exitCode = code;
    });
  } else {
    const r = main(argv);
    if (r.out !== undefined) {
      const c = palette(colorEnabled());
      const colored = renderHelp(c, path.resolve(__dirname, '..'), projectInfo(process.cwd()));
      console.log(r.out.replace(HELP, colored));
    }
    process.exitCode = r.code;
  }
}
