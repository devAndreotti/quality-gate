// Assistente do qg init: num terminal e sem flag de escolha, pergunta as opções em ordem,
// explica cada uma, mostra o plano (o mesmo do --dry-run) e pede confirmação.
// Sem dependência: readline e o visual de console-ui.cjs. stdin/stdout injetáveis (testes).
const childProcess = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');
const { colorEnabled, palette, renderBox, uiWidth } = require('./console-ui.cjs');
const { detectPackageManager } = require('./package-manager.cjs');

// Flags que já respondem alguma pergunta: com qualquer uma, o init segue sem assistente.
const CHOICE_FLAGS = [
  'mode',
  'branches',
  'agents',
  'skipCodex',
  'dependabot',
  'sonar',
  'sonarOrg',
  'skipGithub',
  'withExperimental',
];
const AGENT_OPTIONS = [
  ['claude', 'Claude Code, skill babysit-pr em .claude/skills/'],
  ['codex', 'Codex, skill babysit-pr em .codex/skills/'],
  ['copilot', 'GitHub Copilot, bloco do gate em .github/copilot-instructions.md'],
];
const PM_LABEL = { npm: 'npm', pnpm: 'pnpm', yarn: 'yarn 2+', yarn1: 'yarn 1' };
const YES = ['s', 'sim', 'y', 'yes'];
const NO = ['n', 'nao', 'não', 'no'];

class Cancelled extends Error {}

function shouldAsk(args, stdin, stdout) {
  if (args.yes || args.json || args.dryRun) return false;
  if (!stdin?.isTTY || !stdout?.isTTY) return false;
  return !CHOICE_FLAGS.some((key) => args[key] !== null && args[key] !== undefined && args[key] !== false);
}

// Fila de linhas: o que chega antes da pergunta não se perde. Fim da entrada = null.
function lineReader(input) {
  const rl = readline.createInterface({ input, terminal: false });
  const queue = [];
  const waiting = [];
  let closed = false;
  rl.on('line', (line) => (waiting.length ? waiting.shift()(line) : queue.push(line)));
  rl.on('close', () => {
    closed = true;
    while (waiting.length) waiting.shift()(null);
  });
  const next = () => {
    if (queue.length) return Promise.resolve(queue.shift());
    if (closed) return Promise.resolve(null);
    return new Promise((resolve) => waiting.push(resolve));
  };
  return { next, close: () => rl.close() };
}

function git(root, args) {
  try {
    /** @type {import('node:child_process').ExecFileSyncOptions} */
    const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    // git do PATH do usuário, como nos outros scripts do gate (ferramenta local, não serviço)
    return String(childProcess.execFileSync('git', ['-C', root, ...args], options)).trim() || null; // NOSONAR
  } catch {
    return null;
  }
}

function detect(projectRoot, profile, api) {
  const manager = profile.name === 'node' ? PM_LABEL[detectPackageManager(projectRoot)] : 'uv';
  const remote = api.remoteRepo(projectRoot, childProcess.execFileSync);
  return {
    stack: `${profile.name} (${profile.detail})`,
    manager,
    branch: git(projectRoot, ['symbolic-ref', '--short', 'HEAD']) || 'desconhecida',
    remote: remote ? `${remote.owner}/${remote.repo}` : 'sem remoto do GitHub',
    owner: remote?.owner || null,
  };
}

function createPrompter(stdin, stdout, c) {
  const lines = lineReader(stdin);
  const write = (text) => stdout.write(`${text}\n`);
  let count = 0;
  // Repete até parse devolver algo diferente de undefined.
  // title null: pergunta solta (a confirmação), sem número nem explicação.
  async function ask(title, explain, hint, parse) {
    if (title) {
      count += 1;
      write(`\n  ${c.cyan('◆')} ${c.bold(`${count}. ${title}`)}`);
      for (const line of explain) write(`    ${c.gray(line)}`);
    }
    for (;;) {
      stdout.write(`  ${c.yellow('›')} ${hint} `);
      const answer = await lines.next();
      if (answer === null) throw new Cancelled('entrada encerrada');
      const value = parse(answer.trim());
      if (value !== undefined) return value;
      write(`    ${c.red('resposta inválida')}: ${answer.trim() || '(vazio)'}`);
    }
  }
  async function yesNo(title, explain, fallback, prefix = '') {
    const hint = `${prefix}${fallback ? '[S/n]' : '[s/N]'}`;
    return ask(title, explain, hint, (answer) => {
      const value = answer.toLowerCase();
      if (!value) return fallback;
      if (YES.includes(value)) return true;
      return NO.includes(value) ? false : undefined;
    });
  }
  return { ask, yesNo, write, lines };
}

// "1,3", "claude,copilot", "0" ou "nenhum" (nenhum) e Enter (padrão).
function parseAgentAnswer(answer, fallback) {
  const value = answer.toLowerCase();
  if (!value) return fallback;
  if (['0', 'nenhum', 'none'].includes(value)) return [];
  const names = value.split(/[,\s]+/).filter(Boolean);
  const picked = names.map((name) => (/^\d+$/.test(name) ? AGENT_OPTIONS[Number(name) - 1]?.[0] : name));
  if (picked.some((name) => !AGENT_OPTIONS.some(([agent]) => agent === name))) return undefined;
  return AGENT_OPTIONS.map(([agent]) => agent).filter((agent) => picked.includes(agent));
}

async function askChoices(p, c, info, previous, api) {
  const modes = [
    ['company', 'só o gate (scripts/, .quality-gate/, workflow do gate e extras), sem Sonar e sem GitHub'],
    [
      'personal',
      'o gate mais .github/ (CodeQL, Semgrep, Scorecard, secret scan), Sonar e proteção da branch',
    ],
  ];
  const modeDefault = modes.findIndex(([name]) => name === previous.mode) >= 0 ? previous.mode : 'company';
  const mode = await p.ask(
    'Modo',
    [
      'company para repo de cliente ou da empresa (nada pessoal); personal para repo seu.',
      ...modes.map(([name, text], i) => `${i + 1}) ${name} — ${text}`),
    ],
    `[${modeDefault}]`,
    (answer) => {
      const value = answer.toLowerCase();
      if (!value) return modeDefault;
      const found = modes.find(([name], i) => value === String(i + 1) || name.startsWith(value));
      return found?.[0];
    },
  );
  const personal = mode === 'personal';

  const mainBranch = ['main', 'master', 'dev', 'develop'].includes(info.branch) ? info.branch : 'main';
  const branchDefault = previous.branches?.length ? previous.branches : [mainBranch];
  const branches = await p.ask(
    'Branches',
    [
      'Branches que disparam o workflow, separadas por vírgula. A primeira é a base dos PRs (qg diff, painel).',
    ],
    `[${branchDefault.join(',')}]`,
    (answer) => {
      if (!answer) return branchDefault;
      const list = answer.split(',').map((item) => item.trim());
      return list.every((item) => /^[\w./-]+$/.test(item)) ? list : undefined;
    },
  );

  const agentDefault = previous.agents ?? api.DEFAULT_AGENTS[mode];
  const agents = await p.ask(
    'Agentes de IA',
    [
      'Ensina o agente a acompanhar o PR até o gate passar. Números ou nomes separados por vírgula; 0 = nenhum.',
      ...AGENT_OPTIONS.map(
        ([name, text], i) => `${agentDefault.includes(name) ? '[x]' : '[ ]'} ${i + 1}) ${name} — ${text}`,
      ),
    ],
    `[${agentDefault.join(',') || 'nenhum'}]`,
    (answer) => parseAgentAnswer(answer, agentDefault),
  );

  const dependabot = await p.yesNo(
    'Dependabot',
    [
      `Cria .github/dependabot.yml (semanal) para ${info.manager === 'uv' ? 'uv' : 'npm'} e GitHub Actions, se ainda não existir.`,
    ],
    previous.dependabot ?? personal,
  );

  const choices = { mode, branches, agents, dependabot };
  if (personal) {
    choices.sonar = await p.yesNo(
      'SonarCloud',
      [
        'Job do SonarCloud no CI e sonar-project.properties.',
        'Precisa de conta em sonarcloud.io e do secret SONAR_TOKEN no repositório.',
      ],
      previous.sonar ?? false,
    );
    if (choices.sonar) {
      const orgDefault = previous.sonarOrg || info.owner;
      choices.sonarOrg = await p.ask(
        'Organização no SonarCloud',
        ['A organização (key) da sua conta no SonarCloud.'],
        orgDefault ? `[${orgDefault}]` : '',
        (answer) => answer || orgDefault || undefined,
      );
    }
    const protect = await p.yesNo(
      'Proteger a branch no GitHub',
      [
        'Cria o ruleset "PR obrigatório" e a proteção da branch: checks verdes para mergear,',
        'sem force-push, conversas resolvidas; admins podem passar por cima.',
        'Sem isso o CI fica vermelho, mas o merge continua permitido. Precisa de token de admin',
        '(GITHUB_TOKEN, GH_TOKEN ou gh auth login).',
      ],
      true,
    );
    choices.skipGithub = !protect;
  }
  choices.withExperimental = await p.yesNo(
    'Scripts experimentais',
    ['ai-evals-gate, ast-graph, boundary-gate e eval-sample: fora do núcleo, nenhum workflow usa.'],
    previous.experimental ?? false,
  );
  return choices;
}

async function runWizard({ args, deps, stdin, stdout, templateRoot, api }) {
  const env = deps.env || process.env;
  const c = palette(colorEnabled(stdout, env));
  const width = uiWidth(stdout, env);
  const projectRoot = path.resolve(args.project || process.cwd());
  const profile = api.checkProject(path.resolve(templateRoot), projectRoot);
  const previous = api.readPolicy(projectRoot)?.install || {};
  const info = detect(projectRoot, profile, api);
  const p = createPrompter(stdin, stdout, c);
  try {
    p.write('');
    p.write(
      renderBox(
        [
          c.bold('◆ Quality Gate · qg init'),
          '',
          `Detectado   stack ${info.stack}`,
          `            gerenciador ${info.manager}`,
          `            branch ${info.branch}`,
          `            remoto ${info.remote}`,
          '',
          c.gray('Enter aceita o padrão (entre colchetes); números ou letras escolhem.'),
        ],
        { width, paint: c.cyan },
      ),
    );
    const choices = await askChoices(p, c, info, previous, api);
    const options = { ...args, ...deps, ...choices };
    p.write(`\n  ${c.cyan('◆')} ${c.bold('Plano (o mesmo do --dry-run, nada gravado ainda)')}`);
    api.printResult(api.runInit({ ...options, dryRun: true }), p.write, true);
    p.write(`\n  ${c.gray('Grava os arquivos acima. Nenhum modo commita: revise com git status depois.')}`);
    const confirmed = await p.yesNo(null, [], false, 'Confirmar? ');
    if (!confirmed) {
      p.write(`\n  ${c.yellow('Cancelado')}: nada foi gravado.`);
      return null;
    }
    const result = api.runInit({ ...options, dryRun: false });
    api.printResult(result, p.write);
    return result;
  } catch (error) {
    if (!(error instanceof Cancelled)) throw error;
    p.write(`\n\n  ${c.yellow('Cancelado')}: nada foi gravado (${error.message}).`);
    return null;
  } finally {
    p.lines.close();
  }
}

module.exports = { CHOICE_FLAGS, parseAgentAnswer, runWizard, shouldAsk };
