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
const {
  colorEnabled,
  heading,
  hotkeys,
  nerdIcon,
  palette,
  renderBox,
  spread,
  truncate,
  uiWidth,
} = require('./lib/console-ui.cjs');

const REPORT_HTML = path.join('.quality-gate', 'reports', 'dashboard.html');

// Uma cor por grupo, como as categorias do winh; icon = código Nerd Font (só com QG_NERD=1).
const GROUPS = [
  {
    title: 'Validar',
    color: 'green',
    items: [
      {
        key: 'p',
        name: 'pr',
        icon: 0xf05e0,
        title: 'Validação do PR',
        desc: 'lint, testes, build, ratchet e segredos',
      },
      {
        key: 'c',
        name: 'coverage',
        icon: 0xf0668,
        title: 'Ratchet',
        desc: 'cobertura e tamanho de arquivo x baseline',
      },
      {
        key: 'd',
        name: 'diff',
        icon: 0xf062c,
        title: 'Cobertura do diff',
        desc: 'linhas novas contra a branch base',
      },
      {
        key: 's',
        name: 'secrets',
        icon: 0xf0306,
        title: 'Segredos',
        desc: 'chaves e tokens (--all, --diff, --history)',
      },
      {
        key: 'm',
        name: 'commits',
        icon: 0xf0718,
        title: 'Commits',
        desc: 'mensagens no padrão Conventional Commits',
      },
    ],
  },
  {
    title: 'Painéis',
    color: 'blue',
    items: [
      {
        key: 'v',
        name: 'dashboard',
        icon: 0xf056e,
        title: 'Painel ao vivo',
        desc: 'ratchet, CI e PR no terminal',
      },
      {
        key: 'h',
        name: 'html',
        icon: 0xf031d,
        title: 'Painel HTML',
        desc: 'a mesma visão, aberta no navegador',
      },
      {
        key: 'n',
        name: 'snapshot',
        icon: 0xf0100,
        title: 'Snapshot do PR',
        desc: 'CI, revisões e bloqueios desta branch',
      },
      {
        key: 'e',
        name: 'status',
        icon: 0xf02a2,
        title: 'Status no GitHub',
        desc: 'cobertura, code scanning e Dependabot',
      },
    ],
  },
  {
    title: 'Manutenção',
    color: 'magenta',
    items: [
      {
        key: 'o',
        name: 'doctor',
        icon: 0xf04d9,
        title: 'Doctor',
        desc: 'confere a instalação do gate neste projeto',
      },
      {
        key: 'f',
        name: 'fleet',
        icon: 0xf01e7,
        title: 'Frota',
        desc: 'vários repos do GitHub, com página HTML',
      },
      {
        key: 'i',
        name: 'init',
        icon: 0xf1064,
        title: 'Instalar/atualizar',
        desc: 'rode do checkout do gate',
        menu: false,
      },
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
  fleet: {
    script: 'fleet-github.cjs',
    args: (cwd, extras) =>
      extras.includes('--dashboard')
        ? []
        : ['--dashboard', path.join(cwd, '.quality-gate', 'reports', 'fleet.html'), '--open'],
  },
  doctor: {
    script: 'doctor.cjs',
    args: (cwd, extras) => (extras.includes('--root') ? [] : ['--root', cwd]),
  },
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

// Cabeçalho: moldura com título e versão, projeto e branch, e uma linha de estado opcional.
function header(c, root, info, opts = {}) {
  const width = opts.width || 60;
  const title = `${c.bold(c.cyan('◈ Quality Gate'))}${opts.subtitle ? c.gray(` · ${opts.subtitle}`) : ''}`;
  const lines = [spread(title, c.gray(`v${version(root).slice(0, 7)}`), width - 2)];
  if (info?.project) {
    const where = info.branch
      ? ` ${c.gray('·')} ${c.green(info.branch)} ${c.gray('→')} ${c.yellow(info.base)}`
      : '';
    lines.push(`  ${c.bold(c.white(info.project))}${where}`);
  }
  if (opts.status) lines.push(`  ${opts.status}`);
  return renderBox(lines, { width, paint: c.cyan });
}

// Linha de um comando: [ p ] ícone nome  Título · descrição (cortada na largura).
function itemRow(c, item, color, width, selected = false) {
  const icon = nerdIcon(item.icon);
  const keyCell = selected
    ? c.inverse(c.bold(`[ ${item.key} ]`))
    : `${c.gray('[')} ${c.bold(c.white(item.key))} ${c.gray(']')}`;
  const lead = `${selected ? c.cyan('❯') : ' '} ${keyCell} ${c[color](icon)}${c.gray(item.name.padEnd(10))} `;
  const used = 18 + (icon ? 2 : 0) + item.title.length + 3;
  const desc = truncate(item.desc, Math.max(10, width - used));
  const title = selected ? c.bold(c[color](item.title)) : c[color](item.title);
  return `${lead}${title} ${c.gray(`· ${desc}`)}`;
}

function renderHelp(c, root, info, width = 60) {
  const lines = [header(c, root, info, { width }), ''];
  for (const group of GROUPS) {
    lines.push(heading(c, group.color, group.title, '', width));
    for (const item of group.items) lines.push(itemRow(c, item, group.color, width));
    lines.push('');
  }
  lines.push(heading(c, 'cyan', 'Uso', '', width));
  lines.push(`   ${c.green('qg')}                    ${c.gray('menu interativo')}`);
  lines.push(
    `   ${c.green('qg <comando> [args]')}   ${c.gray('roda direto; argumentos extras passam adiante')}`,
  );
  lines.push(`   ${c.green('qg version')}            ${c.gray('versão instalada')}`);
  lines.push(`   ${c.gray('ex.: qg secrets --all · qg diff --base origin/main · qg html')}`);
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

// opts: width, status (linha de estado no cabeçalho), last (último comando e código).
function renderMenu(c, root, info, index, opts = {}) {
  const width = opts.width || 60;
  const lines = [header(c, root, info, { width, subtitle: 'menu', status: opts.status }), ''];
  for (const group of GROUPS) {
    lines.push(heading(c, group.color, group.title, '', width));
    for (const item of group.items) {
      if (item.menu === false) continue;
      lines.push(itemRow(c, item, group.color, width, MENU_ITEMS[index] === item));
    }
    lines.push('');
  }
  const keys = [
    ['↑↓', 'navegar'],
    ['Enter', 'rodar'],
    ['letra', 'atalho'],
    ['?', 'ajuda'],
    ['q', 'sair'],
  ];
  lines.push(hotkeys(c, keys, width, 5));
  if (opts.last) {
    const mark = opts.last.code === 0 ? c.green('✔') : c.red(`✖ ${opts.last.code}`);
    lines.push(` ${c.gray('último:')} ${c.white(opts.last.name)} ${mark}`);
  }
  lines.push(` ${c.gray('fora do menu: qg <comando> · qg help')}`);
  return lines.join('\n');
}

// Estado rápido para o cabeçalho do menu: ratchet e PR, só com arquivos locais (sem rede).
function quickStatus(c, cwd) {
  const { collectLocal } = require('./dashboard.cjs');
  const { ratchet, snapshot } = collectLocal(cwd);
  const parts = [];
  const rows = ratchet?.rows || [];
  if (rows.length) {
    const passed = rows.filter((row) => row.passed).length;
    const ok = passed === rows.length;
    parts.push(
      `${c.gray('ratchet')} ${(ok ? c.green : c.red)(`${ok ? '✔' : '✖'} ${passed}/${rows.length}`)}`,
    );
  }
  if (snapshot?.pr) {
    const ready = snapshot.merge?.status === 'ready';
    parts.push(
      `${c.gray('PR')} ${c.white(`#${snapshot.pr.number}`)} ${ready ? c.green('pronto') : c.yellow('bloqueado')}`,
    );
  }
  return parts.join(c.gray('  ·  ')) || c.gray('sem medições ainda: rode [c] ratchet ou [n] snapshot');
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
  const width = uiWidth(stdout);
  const status = deps.status || (() => quickStatus(c, process.cwd()));
  let last = null;
  let nextKey = deps.nextKey;
  if (!nextKey) {
    readline.emitKeypressEvents(stdin);
    nextKey = () => readKey(stdin);
  }
  let index = 0;
  let lastCode = 0;
  for (;;) {
    clear(stdout);
    stdout.write(`${renderMenu(c, root, info, index, { width, status: status(), last })}\n`);
    const action = menuAction(await nextKey(), index);
    if (!action) continue;
    if (action.quit) break;
    if (action.move !== undefined) {
      index = action.move;
      continue;
    }
    clear(stdout);
    if (action.help) {
      stdout.write(`${renderHelp(c, root, info, width)}\n`);
    } else {
      index = MENU_ITEMS.indexOf(action.run);
      const group = GROUPS.find((entry) => entry.items.includes(action.run));
      stdout.write(
        `${heading(c, group.color, action.run.title, c.gray(`qg ${action.run.name}`), width)}\n\n`,
      );
      lastCode = run([action.run.name]).code;
      last = { name: action.run.name, code: lastCode };
      const result = lastCode === 0 ? c.green('✔ terminou') : c.red(`✖ saiu com código ${lastCode}`);
      stdout.write(`\n ${c.gray('─'.repeat(width + 2))}\n ${result}\n`);
    }
    const back = [
      ['qualquer tecla', 'volta ao menu'],
      ['q', 'sai'],
    ];
    stdout.write(`${hotkeys(c, back, width, 2)}\n`);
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
      const colored = renderHelp(c, path.resolve(__dirname, '..'), projectInfo(process.cwd()), uiWidth());
      console.log(r.out.replace(HELP, colored));
    }
    process.exitCode = r.code;
  }
}
