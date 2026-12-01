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
const { toolReportPath } = require('./lib/sarif.cjs');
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
        desc: 'lint, testes, build, ratchet, segredos e regras de PR',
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
        desc: 'linhas novas contra a base (LCOV e Cobertura XML)',
      },
      {
        key: 'l',
        name: 'newcode',
        icon: 0xf0c19,
        title: 'Código novo',
        desc: 'lint (ESLint, ruff, SARIF) só nas linhas novas (ci.newCodeFindings)',
      },
      {
        key: 'u',
        name: 'newdup',
        icon: 0xf0c19,
        title: 'Duplicação nova',
        desc: 'clones do jscpd nas linhas novas',
      },
      {
        key: 's',
        name: 'secrets',
        icon: 0xf0306,
        title: 'Segredos',
        desc: '73 regras de chaves e tokens (--all, --diff, --history, --verify)',
      },
      {
        key: 'm',
        name: 'commits',
        icon: 0xf0718,
        title: 'Commits',
        desc: 'mensagens no padrão Conventional Commits',
      },
      {
        key: 'r',
        name: 'rules',
        icon: 0xf0756,
        title: 'Regras de PR',
        desc: 'regras do repo em ci.prRules (arquivos, título, labels)',
      },
      {
        key: 't',
        name: 'testfirst',
        icon: 0xf0668,
        title: 'Teste antes',
        desc: 'o teste chegou antes do código nos commits do PR? (ci.testFirst)',
      },
      {
        key: 'y',
        name: 'red',
        icon: 0xf0668,
        title: 'Prova do vermelho',
        desc: 'o teste novo falha no código antigo? (ci.redCheck)',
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
        desc: 'ratchet, CI, PR e ferramentas no terminal',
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
        key: 'b',
        name: 'babysit',
        icon: 0xf0208,
        title: 'Babysit do PR',
        desc: 'um ciclo de diagnóstico: CI, revisões e próximo passo',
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
        key: 'x',
        name: 'fix',
        icon: 0xf0ad,
        title: 'Corrigir',
        desc: 'linters e formatters em modo fix',
      },
      {
        key: 'k',
        name: 'hook',
        icon: 0xf0841,
        title: 'Hooks git',
        desc: 'pre-push e pre-commit (install, uninstall, status)',
        menu: false,
      },
      {
        key: 'i',
        name: 'init',
        icon: 0xf1064,
        title: 'Instalar/atualizar',
        desc: 'rode do checkout do gate',
        menu: false,
      },
      {
        key: 'g',
        name: 'e2e',
        icon: 0xf0668,
        title: 'Ponta a ponta',
        desc: 'projeto descartável com o gate instalado e os comandos reais (checkout do gate)',
        menu: false,
      },
    ],
  },
];

// --report padrão das ferramentas que o painel mostra (.quality-gate/reports/<ferramenta>.json).
function withReport(key, cwd, extras, args) {
  return extras.includes('--report') ? args : [...args, '--report', toolReportPath(cwd, key)];
}

const withBase = (cwd, extras) => (extras.includes('--base') ? [] : ['--base', `origin/${baseBranch(cwd)}`]);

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
  // Um ciclo do babysit-loop; o PR padrão é o da branch (gh pr view). Sem PR: código 2.
  babysit: {
    script: 'babysit-loop.cjs',
    args: (cwd, extras, exec) => {
      if (extras.some((arg) => arg.startsWith('--pr') || /^\d+$/.test(arg))) return ['--once'];
      const pr = exec(cwd, 'gh', ['pr', 'view', '--json', 'number', '-q', '.number']);
      if (!pr) return { code: 2, out: 'esta branch não tem PR; passe o número: qg babysit 7' };
      return ['--pr', pr, '--once'];
    },
  },
  secrets: { script: 'secret-scan.cjs', args: (cwd, extras) => withReport('secrets', cwd, extras, []) },
  coverage: {
    script: 'quality-gate.js',
    args: (cwd, extras) => (['check', 'report', 'update', 'init'].includes(extras[0]) ? [] : ['check']),
  },
  diff: {
    script: 'diff-coverage-gate.cjs',
    args: (cwd, extras) => withReport('diff', cwd, extras, withBase(cwd, extras)),
  },
  newcode: {
    script: 'new-code-findings.cjs',
    args: (cwd, extras) => withReport('newcode', cwd, extras, withBase(cwd, extras)),
  },
  newdup: { script: 'new-code-duplication.cjs', args: withBase },
  commits: { script: 'commit-lint.cjs', args: [] },
  // Base padrão: --base, BASE_SHA ou origin/<policy.install.branches[0]> (resolvida no script).
  rules: { script: 'pr-rules.cjs', args: (cwd, extras) => withReport('rules', cwd, extras, []) },
  testfirst: { script: 'test-first.cjs', args: (cwd, extras) => withReport('testfirst', cwd, extras, []) },
  red: { script: 'red-check.cjs', args: (cwd, extras) => withReport('red', cwd, extras, []) },
  e2e: { script: 'e2e-smoke.cjs', args: [] },
  fleet: {
    script: 'fleet-github.cjs',
    args: (cwd, extras) =>
      extras.includes('--dashboard') || extras[0] === 'open'
        ? []
        : ['--dashboard', require('./fleet-github.cjs').defaultDashboardPath(), '--open'],
  },
  doctor: {
    script: 'doctor.cjs',
    args: (cwd, extras) => (extras.includes('--root') ? [] : ['--root', cwd]),
  },
  status: { script: 'qg-status.cjs', args: [] },
  fix: { script: 'local-validate.cjs', args: ['--fix'] },
  // hook.cjs exige a ação primeiro e recusa ação desconhecida com exit 2 (o git-hooks.cjs
  // trataria "status" como install). Sem defaults: o --root padrão é o cwd.
  hook: { script: 'hook.cjs', args: [] },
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

// Commit do gate gravado pelo init em .quality-gate/VERSION ("commit <sha>"), ou null.
function installedCommit(root) {
  try {
    const text = fs.readFileSync(path.join(root, '.quality-gate', 'VERSION'), 'utf8');
    return text.match(/commit\s+([0-9a-f]{7,40})/)?.[1] || null;
  } catch {
    return null;
  }
}

// Saída de um comando (git, gh) ou null se falhar ou passar de 3 s (menu sem rede não trava).
function git(cwd, cmd, args) {
  try {
    return execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
  } catch {
    return null;
  }
}

// Comandos que precisam do gate instalado no projeto.
const NEEDS_PROJECT = new Set([
  'menu',
  'dashboard',
  'html',
  'pr',
  'snapshot',
  'babysit',
  'coverage',
  'diff',
  'newcode',
  'newdup',
  'rules',
  'testfirst',
  'red',
  'doctor',
  'status',
  'fix',
  'hook',
]);

function samePath(a, b) {
  const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(a) === norm(b);
}

// Decide qual cópia do gate roda. A do projeto ganha (é a que o CI usa); o checkout só instala.
// Devolve { delegate, warn } para repassar ao projeto, { block } se faltar o gate, ou {}.
// QG_USE_CHECKOUT=1 força o checkout (testar uma versão do gate antes de instalá-la).
function locate(name, cwd, selfRoot, exec = git, env = process.env) {
  // e2e instala o gate do checkout num projeto descartável: roda sempre do checkout.
  if (['init', 'fleet', 'e2e'].includes(name) || env.QG_USE_CHECKOUT === '1') return {};
  const top = exec(cwd, 'git', ['rev-parse', '--show-toplevel']);
  const project = path.resolve(top || cwd);
  if (samePath(project, selfRoot)) return {};
  const installed =
    fs.existsSync(path.join(project, 'scripts', 'qg.cjs')) &&
    fs.existsSync(path.join(project, '.quality-gate', 'policy.json'));
  if (installed) {
    const mine = exec(selfRoot, 'git', ['rev-parse', 'HEAD']);
    const theirs = installedCommit(project);
    const stale = Boolean(mine && theirs && !mine.startsWith(theirs.slice(0, 7)));
    const warn = stale
      ? `a cópia do gate neste projeto (${theirs.slice(0, 7)}) é diferente do checkout (${mine.slice(0, 7)}); para atualizar: qg init`
      : null;
    return { delegate: path.join(project, 'scripts', 'qg.cjs'), warn };
  }
  if (NEEDS_PROJECT.has(name)) {
    return {
      block: `${path.basename(project)} não tem o quality gate instalado. Para instalar, rode de dentro dele: qg init`,
    };
  }
  return {};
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
  const commit = installedCommit(root);
  const tag = `v${version(root).slice(0, 7)}${commit ? ` · ${commit.slice(0, 7)}` : ''}`;
  const lines = [spread(title, c.gray(tag), width - 2)];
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
  lines.push(`   ${c.green('qg help <comando>')}     ${c.gray('detalhes e exemplos de um comando')}`);
  lines.push(`   ${c.green('qg version')}            ${c.gray('versão instalada')}`);
  lines.push(`   ${c.gray('saída: 0 ok · 1 o gate reprovou · 2 uso errado ou gate não instalado')}`);
  return lines.join('\n');
}

const HELP = renderHelp(palette(false), path.resolve(__dirname, '..'));

// Detalhes de cada comando para `qg help <comando>`: o que lê, o que grava e exemplos.
const DETAILS = {
  pr: [
    'Roda a validação local do PR: install, lint, testes, build, ratchet, segredos e regras de PR (policy.ci.prRules; SKIPPED sem regras). Com --staged, só os arquivos em stage: secret-scan, prettier e eslint em paralelo (sai 0 se nada estiver em stage).',
    'grava .quality-gate/reports/local-validation.json, secrets.json e pr-rules.json (o --staged não grava relatório)',
    ['qg pr', 'qg pr --staged   # rápido, para o pre-commit'],
  ],
  coverage: [
    'Compara cobertura e tamanho de arquivo com scripts/baseline.json. --sarif <arquivo> grava as regressões em SARIF (qg-ratchet).',
    'lê coverage/ (rode os testes com coverage antes)',
    [
      'qg coverage',
      'qg coverage report',
      'qg coverage update   # aceita os números atuais como novo baseline',
      'qg coverage check --sarif .quality-gate/reports/ratchet.sarif',
    ],
  ],
  diff: [
    'Cobertura só das linhas que mudaram, contra a branch base (policy.install.branches[0]). JS/TS e Python.',
    'lê LCOV ou Cobertura XML (coverage/lcov.info, coverage.xml, coverage/coverage.xml, coverage/cobertura-coverage.xml; todos os que existirem) e o git diff; formato desconhecido sai com 2; grava .quality-gate/reports/diff-coverage.json (relatórios usados e resultado por linguagem) para o painel',
    ['qg diff', 'qg diff --base origin/main', 'qg diff --coverage coverage.xml'],
  ],
  newcode: [
    'Achados só nas linhas que o PR adicionou, de várias ferramentas, com o nome da ferramenta em cada achado. ESLint nos .js/.cjs/.mjs/.jsx/.ts/.tsx alterados (a config do projeto decide o que é lintado). Ruff nos .py alterados: usa o ruff do .venv/ ou venv/ do projeto (inclusive o criado pelo uv) e, se o pyproject.toml cita ruff ou há ruff.toml, o ruff do PATH; sem ruff, pula com aviso e não falha. --sarif <arquivo> (repetível) filtra o SARIF de qualquer ferramenta (Semgrep, CodeQL, golangci-lint...). Modo em ci.newCodeFindings: advisory (padrão, sai 0) ou block (sai 1).',
    'lê o git diff, roda o eslint e o ruff do projeto e lê os SARIF passados (caminho relativo à raiz do repo); grava .quality-gate/reports/new-code.json para o painel',
    [
      'qg newcode',
      'qg newcode --base origin/main --json',
      'qg newcode --strict   # bloqueia mesmo com a policy em advisory',
      'qg newcode --sarif semgrep.sarif',
      'qg newcode --sarif codeql/csharp.sarif --sarif golangci.sarif --json',
    ],
  ],
  newdup: [
    'Clones do jscpd que envolvem linhas adicionadas pelo PR. Mesmo modo (ci.newCodeFindings). Sem jscpd no projeto, pula com aviso.',
    'lê o git diff e roda o jscpd do projeto (relatório em .quality-gate/reports/jscpd/)',
    ['qg newdup', 'qg newdup --report .quality-gate/reports/jscpd/jscpd-report.json', 'qg newdup --strict'],
  ],
  secrets: [
    'Procura chaves, tokens e senhas (73 regras: GitHub, GitLab, AWS, GCP, Azure, Slack, Stripe, OpenAI, Anthropic, Hugging Face, npm, PyPI, Docker Hub, chaves privadas e outras). Falha só em achado novo: os aceitos ficam em .quality-gate/secrets-baseline.json (impressão digital, sem o segredo). Comentário "qg:allow <motivo>" no fim da linha ignora aquela linha. Alta entropia e tokens em base64 saem como aviso (desliga com policy.secretScan.entropy: false). --verify (opcional, nunca no CI gerado) pergunta ao provedor se cada credencial achada ainda vale (GitHub, Slack, Stripe, OpenAI e npm): ativo vira severidade crítica, "revogue agora"; o resto fica inativo ou não verificado. Atenção: --verify manda a credencial para o provedor dela, e para nenhum outro lugar; o valor nunca é impresso nem gravado.',
    'lê os arquivos do repo (ou o diff, ou o histórico); --update-baseline grava o baseline; --sarif grava SARIF (qg-secrets); só com --verify faz pedidos de rede (um por segredo distinto, timeout de 5 s, sem retry, no máximo --verify-limit, padrão 20); grava .quality-gate/reports/secrets.json para o painel (sem o segredo)',
    [
      'qg secrets --all',
      'qg secrets --diff',
      'qg secrets --history',
      'qg secrets --update-baseline   # aceita os achados atuais',
      'qg secrets --all --sarif .quality-gate/reports/secrets.sarif',
      'qg secrets --verify   # manda cada credencial achada ao provedor dela',
      'qg secrets --verify --verify-limit 5',
    ],
  ],
  commits: ['Valida as mensagens de commit no padrão Conventional Commits.', 'lê o git log', ['qg commits']],
  rules: [
    'Avalia as regras declarativas de policy.ci.prRules contra o diff da branch base: arquivos alterados (changed, notChanged, whenChanged + requireChanged, forbidChanged), maxFiles, maxLines e, com PR, titlePattern, bodyRequired e labelsRequired. Nenhum código do projeto é executado. Regra fail que dispara sai com 1; warn só avisa; regra ou regex inválida sai com 2. Sem prRules: SKIPPED.',
    'lê .quality-gate/policy.json, o git diff e o PR pelo gh pr view (sem gh, pula as regras de título, corpo e labels com aviso); grava .quality-gate/reports/pr-rules.json para o painel',
    [
      'qg rules',
      'qg rules --base origin/main --json',
      'qg rules --sarif .quality-gate/reports/pr-rules.sarif',
    ],
  ],
  testfirst: [
    'Verificação independente (spec 012): lê os commits do PR (base..HEAD, sem merges) e, para cada arquivo de produção alterado, procura o teste de mesmo nome (x.test.cjs, lib-x.test.cjs, test_x.py). Veredito: antes, junto, depois (o teste só chegou num commit posterior ao código) ou sem teste. Só "depois" é violação. Modo em ci.testFirst: off (padrão; fora do qg pr), advisory ou block (sai 1 com teste depois do código).',
    'lê o git log contra a base (--base, BASE_SHA ou origin/<base>, com a branch local quando não há remoto); grava .quality-gate/reports/test-first.json para o painel',
    ['qg testfirst', 'qg testfirst --base main --json'],
  ],
  red: [
    'Prova do vermelho (spec 013): num worktree temporário, o código de produção alterado pelo PR volta para a base e os testes alterados rodam na versão do PR (node --test ou pytest com JUnit; outro runner via ci.redCheck.command). Teste novo que passa no código antigo não verifica a mudança. Só cobra PR com commit feat/fix. Modo em ci.redCheck.mode: off (o passo do CI não roda; à mão roda como advisory), advisory ou block (sai 1 com teste verde no código antigo).',
    'cria e remove um git worktree temporário; não muda o checkout; grava .quality-gate/reports/red-check.json para o painel',
    ['qg red', 'qg red --base main --json'],
  ],
  e2e: [
    'Teste de ponta a ponta sem dublê: cria um projeto descartável no diretório temporário, roda qg init --yes deste checkout e os comandos reais (doctor, coverage update, diff, newcode, secrets, rules, testfirst, HTML e painel), conferindo exit code e saída. Imprime um checklist OK/FAIL. Lento: fica fora da suíte padrão (npm run test:e2e; no CI, o workflow e2e.yml).',
    'grava só no diretório temporário, apagado no fim (--keep mantém); roda do checkout do gate',
    ['qg e2e', 'qg e2e --keep'],
  ],
  dashboard: [
    'Painel ao vivo no terminal: ratchet, CI da branch base, PR e o último resultado de cada ferramenta (cobertura do diff com os relatórios e o resultado por linguagem, código novo por ferramenta, segredos com as regras e o --verify, regras de PR). Teclas: r atualiza, h abre o HTML, q sai.',
    'lê coverage/, o snapshot do PR, os relatórios em .quality-gate/reports/ (qg diff, newcode, secrets, rules, testfirst) e o GitHub (gh)',
    ['qg dashboard'],
  ],
  html: [
    'Gera o painel em HTML e abre no navegador: os mesmos cartões do painel, com um por ferramenta.',
    'grava .quality-gate/reports/dashboard.html (ignorado pelo git)',
    ['qg html'],
  ],
  snapshot: [
    'Estado do PR desta branch: CI, revisões e bloqueios. O painel lê esse arquivo.',
    'grava .quality-gate/reports/pr-snapshot.json',
    ['qg snapshot', 'qg snapshot --pr 5'],
  ],
  babysit: [
    'Roda um ciclo de diagnóstico do PR (babysit-loop --once): CI, revisões, bloqueios e o próximo passo. O loop contínuo (corrigir, pushar, esperar) é feito pelo agente, com a skill babysit-pr.',
    'lê o PR no GitHub (gh); PR padrão: o da branch atual',
    ['qg babysit', 'qg babysit 7', 'qg babysit --json'],
  ],
  status: [
    'Cobertura, code scanning e Dependabot do repo no GitHub.',
    'lê o GitHub (gh)',
    ['qg status', 'qg status --json'],
  ],
  doctor: [
    'Confere se a instalação do gate neste projeto está completa.',
    'lê scripts/, .quality-gate/ e o workflow',
    ['qg doctor', 'qg doctor --json'],
  ],
  fleet: [
    'Estado de vários repos: tabela no terminal e página HTML fora de qualquer repo.',
    'lê ~/.config/quality-gate/fleet-github.json; grava ~/.local/share/quality-gate/',
    ['qg fleet', 'qg fleet open   # reabre o HTML sem consultar o GitHub'],
  ],
  init: [
    'Instala ou atualiza o gate num projeto. Num terminal e sem flags de escolha, abre um assistente que explica e pergunta cada opção (--yes pula). company (padrão): só o gate, sem Sonar nem extras. personal: o antigo qg-init (workflows extras, Sonar com --sonar, setup.js do GitHub). --agents claude,codex,copilot|none (padrão: personal claude,codex; company none) e --dependabot/--no-dependabot (padrão: ligado só no personal). Nenhum modo commita; scripts experimentais só com --with-experimental.',
    'grava scripts/, .quality-gate/, o workflow, o script "qg" do package.json e, por opção, skills de agente e .github/dependabot.yml',
    [
      'node <checkout-do-gate>/scripts/qg.cjs init   # assistente',
      'qg init --branches dev,main --yes',
      'qg init --mode personal --sonar --skip-github --agents claude,copilot',
      'qg init --mode company --dependabot --agents codex',
      'qg init --with-experimental   # inclui ai-evals-gate, ast-graph, boundary-gate, eval-sample',
    ],
  ],
  fix: [
    'Roda os linters e formatters do projeto em modo fix (local-validate --fix).',
    'altera os arquivos do projeto',
    ['qg fix'],
  ],
  hook: [
    'Instala, remove ou mostra os hooks git do gate. status respeita core.hooksPath.',
    'grava onde o git lê os hooks (core.hooksPath ou .git/hooks): pre-push, pre-commit',
    ['qg hook status', 'qg hook install', 'qg hook install --hook pre-commit', 'qg hook uninstall'],
  ],
};

function renderCommandHelp(c, name) {
  const [what, io, examples] = DETAILS[name];
  const item = GROUPS.flatMap((group) => group.items).find((entry) => entry.name === name);
  return [
    ` ${c.cyan('◈')} ${c.bold(c.white(`qg ${name}`))}${item ? c.gray(`  ·  ${item.title}`) : ''}`,
    `   ${what}`,
    `   ${c.gray(io)}`,
    '',
    ...examples.map((example) => `   ${c.green(example)}`),
  ].join('\n');
}

// Distância de edição, para sugerir o comando certo num erro de digitação.
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

function suggest(name) {
  const best = Object.keys(COMMANDS)
    .map((command) => ({ command, cost: distance(name, command) }))
    .sort((x, y) => x.cost - y.cost)[0];
  return best && best.cost <= 2 ? best.command : null;
}

// Decide o que fazer sem executar nada: { code, out } ou { run: {script, args} }.
// exec(cwd, cmd, args): saída de git/gh ou null (testes injetam).
function resolve(argv, root, cwd = process.cwd(), exec = git) {
  const [name, ...rest] = argv;
  if ((name === 'help' || name === '--help' || name === '-h') && rest[0]) {
    if (DETAILS[rest[0]]) return { code: 0, out: renderCommandHelp(palette(false), rest[0]) };
    return { code: 2, out: `comando desconhecido: ${rest[0]}; veja qg help` };
  }
  if (!name || name === 'help' || name === '--help' || name === '-h') return { code: 0, out: HELP };
  if (name === 'version' || name === '--version') return { code: 0, out: version(root) };
  if (name === 'menu') return { code: 2, out: 'o menu precisa de um terminal interativo; veja qg help' };
  const cmd = COMMANDS[name];
  if (!cmd) {
    const hint = suggest(name);
    return {
      code: 2,
      out: hint
        ? `comando desconhecido: ${name}. Você quis dizer qg ${hint}?`
        : `comando desconhecido: ${name}\n\n${HELP}`,
    };
  }
  const defaults = typeof cmd.args === 'function' ? cmd.args(cwd, rest, exec) : cmd.args;
  if (!Array.isArray(defaults)) return defaults;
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
  const { collectLocal, toolsTally } = require('./dashboard.cjs');
  const { ratchet, snapshot, tools } = collectLocal(cwd);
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
  const tally = toolsTally(c, tools);
  if (tally) parts.push(tally);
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
/**
 * @param {{ stdin: any, stdout: any }} [io]
 * @param {Record<string, any>} [deps]
 */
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
  DETAILS,
  distance,
  installedCommit,
  locate,
  quickStatus,
  renderCommandHelp,
  resolve,
  runMenu,
  suggest,
};

if (require.main === module) {
  const argv = process.argv.slice(2);
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  const wantsMenu = interactive && (argv.length === 0 || argv[0] === 'menu');
  const isHelp = argv.length === 0 || ['help', '--help', '-h'].includes(argv[0]);
  const where =
    isHelp && !wantsMenu
      ? {}
      : locate(wantsMenu ? 'menu' : argv[0], process.cwd(), path.resolve(__dirname, '..'));
  const c = palette(colorEnabled());
  if (where.warn) console.error(c.yellow(`▲ ${where.warn}`));
  if (where.block) {
    console.error(c.red(`✖ ${where.block}`));
    process.exitCode = 2;
  } else if (where.delegate) {
    process.exitCode =
      spawnSync(process.execPath, [where.delegate, ...argv], { stdio: 'inherit' }).status ?? 1;
  } else if (wantsMenu) {
    runMenu()
      .then((code) => {
        process.exitCode = code;
      })
      .catch((err) => {
        console.error(c.red(`✖ ${err.message}`));
        process.exitCode = 1;
      });
  } else {
    const r = main(argv);
    if (r.out !== undefined) {
      const detail = isHelp && DETAILS[argv[1]];
      const colored = renderHelp(c, path.resolve(__dirname, '..'), projectInfo(process.cwd()), uiWidth());
      console.log(detail ? renderCommandHelp(c, argv[1]) : r.out.replace(HELP, colored));
    }
    process.exitCode = r.code;
  }
}
