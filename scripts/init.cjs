#!/usr/bin/env node
// qg init — instala ou atualiza o Quality Gate num projeto, sem PowerShell.
//
// Uso (a partir do checkout do quality-gate):
//   node scripts/init.cjs --project <dir> [--mode company|personal] [--runs-on self-hosted,label]
//                         [--branches dev,main] [--secret-ignore .agents/] [--with-experimental]
//                         [--agents claude,codex,copilot|none] [--dependabot|--no-dependabot]
//                         [--skip-baseline] [--force] [--dry-run] [--json] [--yes]
//   personal: [--sonar] [--sonar-org ORG] [--repo owner/repo] [--skip-github]
//
// Num terminal (stdin e stdout TTY), sem flag de escolha e sem --yes/--json/--dry-run, vira um
// assistente que pergunta as opções (lib/init-wizard.cjs).
// company (padrão): copia scripts/ e .quality-gate/ e gera o workflow do gate e o dos extras (código
// novo, dependências novas, mutação incremental; no Node). Sem Sonar, sem outros workflows, sem
// agentes nem dependabot por padrão e sem chamada ao GitHub.
// personal: o que o antigo QualityGate.ps1 -Init fazia (inventário no plan.md da spec 005):
// também .github/ (CodeQL, Semgrep e afins), VERSION e CHANGELOG.md se ausentes, Sonar só com
// --sonar e o setup.js (ruleset, branch protection) quando houver token do GitHub.
// Agentes (spec 006): claude e codex recebem a skill babysit-pr; copilot, um bloco no
// .github/copilot-instructions.md. Padrão: personal claude,codex; company nenhum.
// Nenhum modo cria .github/FUNDING.yml: o do gate é do repo dele, e o bootstrap.funding sai desligado.
// Nenhum modo commita. Scripts experimentais (lib/catalog.cjs) só com --with-experimental.
// Rodar de novo atualiza os arquivos do gate e reaproveita as opções gravadas em policy.install.
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { configureProject, detectProjectProfile } = require('./configure-project.cjs');
const { isExperimental } = require('./lib/catalog.cjs');
const wizard = require('./lib/init-wizard.cjs');
const { configureSonarProperties, detectRepoFromRemote } = require('./setup.js');

const TEMPLATE_ROOT = path.resolve(__dirname, '..');
const MODES = ['company', 'personal'];
const COPY_ROOTS = ['scripts', '.quality-gate'];
const AGENTS = ['claude', 'codex', 'copilot'];
const DEFAULT_AGENTS = { company: [], personal: ['claude', 'codex'] };
// A skill do claude é a do codex com outro caminho.
const SKILL_SOURCE = '.codex/';
const SKILL_TARGETS = { claude: '.claude/', codex: '.codex/' };
const COPILOT_FILE = '.github/copilot-instructions.md';
const BLOCK_START = '<!-- quality-gate:start -->';
const BLOCK_END = '<!-- quality-gate:end -->';
// Do projeto depois de criados: o modo personal só grava se não existirem, e não entram no manifesto.
const CREATE_ONLY = ['VERSION', 'CHANGELOG.md'];
// Painéis ink gerados pelo build-tui (~75 mil linhas): o CI não usa, e o company não leva para o repo do cliente.
const TUI_BUNDLES = ['scripts/dashboard-tui.mjs', 'scripts/menu-tui.mjs'];
// Fora da cópia: testes e admin deste repo, dados locais e o que o projeto já tem de seu.
const SKIP = [
  /\.test\.(c?js|ps1)$/,
  /^scripts\/QualityGate\.ps1$/,
  /^scripts\/build-tui\.mjs$/,
  /^scripts\/baseline\.json$/,
  /^scripts\/.*\.example\.json$/,
  /^\.quality-gate\/(policy\.json|state\.json)$/,
  /^\.quality-gate\/reports\//,
  /^\.github\/workflows\/quality-(gate|extras)\.yml$/, // gerados pelo configure-project
  /^\.github\/FUNDING\.yml$/, // link de doação do próprio gate, nunca vai para projeto
  /^\.github\/dependabot\.yml$/, // o do projeto é gerado (ensureDependabot)
  /^\.github\/copilot-instructions\.md$/, // vira bloco (--agents copilot)
];
const GITIGNORE_ENTRIES = ['.quality-gate/state.json', '.quality-gate/reports/'];
const MANIFEST = '.quality-gate/manifest.json';

// "claude,codex" -> lista; "none" -> []. Nome desconhecido é erro de uso.
function parseAgents(value) {
  const names = String(value || '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (names.length === 1 && names[0] === 'none') return [];
  const unknown = names.filter((name) => !AGENTS.includes(name));
  if (unknown.length > 0 || names.length === 0) {
    throw new Error(
      `--agents: ${unknown.join(', ') || 'vazio'} não existe (use claude, codex, copilot ou none)`,
    );
  }
  return names;
}

function parseArgs(argv) {
  const args = {
    project: process.cwd(),
    mode: null, // null = padrão (company), e o assistente sabe que não veio flag
    runsOn: null,
    branches: null,
    secretScanIgnore: null,
    withExperimental: null,
    dependabot: null,
    agents: null,
    yes: false,
    sonar: null,
    sonarOrg: null,
    repo: null,
    skipGithub: false,
    skipCodex: false,
    skipBaseline: false,
    force: false,
    dryRun: false,
    json: false,
  };
  const list = (value) =>
    String(value || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--project') {
      args.project = argv[++index];
    } else if (arg === '--mode') {
      args.mode = argv[++index];
    } else if (arg === '--runs-on') {
      args.runsOn = list(argv[++index]);
    } else if (arg === '--branches') {
      args.branches = list(argv[++index]);
    } else if (arg === '--secret-ignore') {
      args.secretScanIgnore = list(argv[++index]);
    } else if (arg === '--with-experimental') {
      args.withExperimental = true;
    } else if (arg === '--agents') {
      args.agents = parseAgents(argv[++index]);
    } else if (arg === '--yes' || arg === '-y') {
      args.yes = true;
    } else if (arg === '--dependabot' || arg === '--no-dependabot') {
      args.dependabot = arg === '--dependabot';
    } else if (arg === '--sonar') {
      args.sonar = true;
    } else if (arg === '--sonar-org') {
      args.sonarOrg = argv[++index];
    } else if (arg === '--repo') {
      args.repo = argv[++index];
    } else if (arg === '--skip-github') {
      args.skipGithub = true;
    } else if (arg === '--skip-codex') {
      args.skipCodex = true;
    } else if (arg === '--skip-baseline') {
      args.skipBaseline = true;
    } else if (arg === '--force') {
      args.force = true;
    } else if (arg === '--dry-run') {
      args.dryRun = true;
    } else if (arg === '--json') {
      args.json = true;
    } else {
      throw new Error(`argumento desconhecido: ${arg}`);
    }
  }
  return args;
}

function walk(root, relative) {
  const full = path.join(root, relative);
  if (!fs.existsSync(full)) {
    return [];
  }
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const child = `${relative}/${entry.name}`;
    return entry.isDirectory() ? walk(root, child) : [child];
  });
}

// Só arquivos versionados do template: nada de relatório, node_modules ou rascunho local.
// opts.roots: pastas copiadas; opts.experimental: inclui os scripts experimentais do catálogo.
function templateFiles(templateRoot, exec = childProcess.execFileSync, opts = {}) {
  const roots = opts.roots || COPY_ROOTS;
  let files;
  try {
    files = String(exec('git', ['-C', templateRoot, 'ls-files', '--', ...roots], { encoding: 'utf8' }))
      .split('\n')
      .filter(Boolean);
  } catch {
    files = roots.flatMap((dir) => walk(templateRoot, dir));
  }
  return files.filter(
    (file) =>
      !SKIP.some((pattern) => pattern.test(file)) &&
      !CREATE_ONLY.includes(file) &&
      (opts.experimental || !isExperimental(file)),
  );
}

function readPolicy(projectRoot) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectRoot, '.quality-gate', 'policy.json'), 'utf8'));
  } catch {
    return null;
  }
}

function readManifest(projectRoot) {
  try {
    return new Set(JSON.parse(fs.readFileSync(path.join(projectRoot, MANIFEST), 'utf8')).files);
  } catch {
    return new Set();
  }
}

// Arquivo do projeto com o mesmo nome de um do gate, que não veio de instalação anterior.
function findConflicts(templateRoot, projectRoot, files) {
  const installed = readManifest(projectRoot);
  return files.filter((file) => {
    const target = path.join(projectRoot, file);
    if (installed.has(file) || !fs.existsSync(target)) {
      return false;
    }
    return !fs.readFileSync(target).equals(fs.readFileSync(templateSource(templateRoot, file)));
  });
}

// Caminho no template de um arquivo instalado: .claude/skills/x vem de .codex/skills/x.
function templateSource(templateRoot, file) {
  const relative = file.startsWith(SKILL_TARGETS.claude)
    ? SKILL_SOURCE + file.slice(SKILL_TARGETS.claude.length)
    : file;
  return path.join(templateRoot, relative);
}

// Destinos da cópia: a skill do .codex/ vai para o diretório de cada agente escolhido.
function installTargets(files, agents) {
  return files.flatMap((file) => {
    if (!file.startsWith(SKILL_SOURCE)) return [file];
    const rest = file.slice(SKILL_SOURCE.length);
    return ['claude', 'codex']
      .filter((agent) => agents.includes(agent))
      .map((agent) => SKILL_TARGETS[agent] + rest);
  });
}

// Agente dono de um arquivo instalado (null se não for de agente).
function agentOf(file) {
  return Object.keys(SKILL_TARGETS).find((agent) => file.startsWith(SKILL_TARGETS[agent])) || null;
}

// Bloco do gate no copilot-instructions.md do projeto: cria, troca ou acrescenta, sem mexer no resto.
function ensureCopilotBlock(templateRoot, projectRoot, dryRun) {
  const file = path.join(projectRoot, COPILOT_FILE);
  const body = fs.readFileSync(path.join(templateRoot, COPILOT_FILE), 'utf8').replace(/\r\n/g, '\n').trim();
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const eol = current?.includes('\r\n') ? '\r\n' : '\n';
  const block = `${BLOCK_START}\n${body}\n${BLOCK_END}`.replace(/\n/g, eol);
  let next;
  if (current === null) {
    next = `${block}${eol}`;
  } else {
    const start = current.indexOf(BLOCK_START);
    const end = current.indexOf(BLOCK_END, start);
    if (start >= 0 && end > start) {
      next = current.slice(0, start) + block + current.slice(end + BLOCK_END.length);
    } else {
      const sep = current.endsWith(eol) ? eol : `${eol}${eol}`;
      next = `${current}${current ? sep : ''}${block}${eol}`;
    }
  }
  if (next === current) return `${COPILOT_FILE}: bloco do gate em dia`;
  if (!dryRun) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, next);
  }
  if (current === null) return `cria ${COPILOT_FILE} com o bloco do gate`;
  return current.includes(BLOCK_START)
    ? `${COPILOT_FILE}: atualiza só o bloco do gate`
    : `${COPILOT_FILE}: acrescenta o bloco do gate no fim`;
}

// manifest: o que o gate considera seu (files mais o mantido de instalação anterior).
function copyFiles(templateRoot, projectRoot, files, dryRun, manifest = files) {
  let changed = 0;
  if (!dryRun) {
    fs.mkdirSync(path.join(projectRoot, '.quality-gate'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, MANIFEST), `${JSON.stringify({ files: manifest }, null, 2)}\n`);
  }
  for (const file of files) {
    const source = templateSource(templateRoot, file);
    const target = path.join(projectRoot, file);
    const content = fs.readFileSync(source);
    if (fs.existsSync(target) && fs.readFileSync(target).equals(content)) {
      continue;
    }
    changed += 1;
    if (!dryRun) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
  }
  return changed;
}

// Copia do template só o que o projeto ainda não tem; devolve o que foi (ou seria) criado.
function copyMissing(templateRoot, projectRoot, files, dryRun) {
  const created = files.filter(
    (file) => fs.existsSync(path.join(templateRoot, file)) && !fs.existsSync(path.join(projectRoot, file)),
  );
  if (!dryRun) {
    for (const file of created) {
      fs.mkdirSync(path.dirname(path.join(projectRoot, file)), { recursive: true });
      fs.copyFileSync(path.join(templateRoot, file), path.join(projectRoot, file));
    }
  }
  return created;
}

function writeVersion(templateRoot, projectRoot, dryRun) {
  const version = fs.readFileSync(path.join(templateRoot, 'VERSION'), 'utf8').trim();
  let commit = null;
  try {
    // git do PATH, como no resto do gate (lib/github.cjs): ferramenta de dev, binário fixo.
    const args = ['-C', templateRoot, 'rev-parse', '--short', 'HEAD'];
    /** @type {import('node:child_process').ExecFileSyncOptions} */
    const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    commit = String(childProcess.execFileSync('git', args, options)).trim(); // NOSONAR
  } catch {
    // Template fora de um checkout git: grava só a versão.
  }
  if (!dryRun) {
    const text = commit ? `${version}\ncommit ${commit}\n` : `${version}\n`;
    fs.writeFileSync(path.join(projectRoot, '.quality-gate', 'VERSION'), text);
  }
  return commit ? `${version} (${commit})` : version;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// O que o projeto já definiu ganha; o template só preenche o que falta.
function mergeDefaults(current, defaults) {
  const merged = { ...defaults };
  for (const [key, value] of Object.entries(current)) {
    merged[key] =
      isPlainObject(value) && isPlainObject(defaults[key]) ? mergeDefaults(value, defaults[key]) : value;
  }
  return merged;
}

// Policy existente e incompleta (escrita à mão, ou de versão antiga) não passa no validador.
function completePolicy(templateRoot, projectRoot, dryRun) {
  const current = readPolicy(projectRoot);
  if (!current || dryRun) {
    return;
  }
  const { buildProjectPolicy } = require('./bootstrap-repo.cjs');
  const template = JSON.parse(
    fs.readFileSync(path.join(templateRoot, '.quality-gate', 'policy.json'), 'utf8'),
  );
  const merged = mergeDefaults(current, buildProjectPolicy(template, projectRoot));
  fs.writeFileSync(
    path.join(projectRoot, '.quality-gate', 'policy.json'),
    `${JSON.stringify(merged, null, 2)}\n`,
  );
}

// Grava policy.install. Nenhum modo cria FUNDING (bootstrap.funding desligado nos dois);
// company também não leva README nem LICENSE; o dependabot do setup.js segue install.dependabot.
function applyInstallPolicy(projectRoot, install) {
  const policyPath = path.join(projectRoot, '.quality-gate', 'policy.json');
  const policy = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
  policy.bootstrap.funding.enabled = false;
  // O validador exige o campo; o valor do template é a conta pessoal do mantenedor.
  policy.bootstrap.funding.buyMeACoffee = 'disabled';
  policy.bootstrap.dependabot.enabled = install.dependabot;
  if (install.mode === 'company') {
    for (const key of ['license', 'readme']) {
      policy.bootstrap[key].enabled = false;
    }
    policy.github.copilotReview = false;
  }
  policy.install = install;
  fs.writeFileSync(policyPath, `${JSON.stringify(policy, null, 2)}\n`);
}

// owner/repo do remoto origin, ou null (repo sem remoto do GitHub).
function remoteRepo(projectRoot, exec) {
  try {
    const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    return detectRepoFromRemote(exec('git', ['-C', projectRoot, 'remote', 'get-url', 'origin'], options));
  } catch {
    return null;
  }
}

function githubToken(env, exec) {
  if (env.GITHUB_TOKEN || env.GH_TOKEN) return env.GITHUB_TOKEN || env.GH_TOKEN;
  try {
    const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 };
    return String(exec('gh', ['auth', 'token'], options)).trim() || null;
  } catch {
    return null;
  }
}

// Ruleset, branch protection e secret do Sonar pelo setup.js do projeto. Sem token não falha:
// pula com aviso. O token vai só no ambiente do filho, nunca no argv.
function runGitHubSetup(projectRoot, options, install, warnings) {
  if (options.skipGithub) return 'pulado (--skip-github)';
  if (options.dryRun) return 'setup.js rodaria com token do GitHub (dry-run)';
  const env = options.env || process.env;
  const token = githubToken(env, options.exec || childProcess.execFileSync);
  if (!token) {
    warnings.push(
      'GitHub pulado: sem GITHUB_TOKEN, GH_TOKEN nem `gh auth token`; depois rode `node scripts/setup.js` com GITHUB_TOKEN definido',
    );
    return 'pulado: sem token';
  }
  const args = [
    path.join(projectRoot, 'scripts', 'setup.js'),
    ...(options.repo ? [`--repo=${options.repo}`] : []),
    ...(install.sonar ? [`--sonar-org=${install.sonarOrg}`] : ['--skip-sonar']),
  ];
  const spawn = options.spawn || childProcess.spawnSync;
  const result = spawn(process.execPath, args, {
    cwd: projectRoot,
    stdio: 'inherit',
    env: { ...env, GITHUB_TOKEN: token },
  });
  if (result.status === 0) return 'configurado (setup.js)';
  warnings.push(`setup.js saiu com ${result.status}; corrija e rode de novo: node scripts/setup.js`);
  return `falhou: setup.js saiu com ${result.status}`;
}

// .github/dependabot.yml gerado para o projeto (npm/yarn/pnpm, uv, github-actions), só se faltar.
function ensureDependabot(projectRoot, enabled, dryRun) {
  if (!enabled) return 'desligado (--dependabot liga)';
  const file = path.join(projectRoot, '.github', 'dependabot.yml');
  if (fs.existsSync(file)) return 'mantido (já existe)';
  if (!dryRun) {
    const { dependabotContent, detectProjectInfo } = require('./bootstrap-repo.cjs');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, dependabotContent(detectProjectInfo(projectRoot)));
  }
  return 'cria .github/dependabot.yml';
}

function updateGitignore(projectRoot, dryRun) {
  const gitignore = path.join(projectRoot, '.gitignore');
  const current = fs.existsSync(gitignore) ? fs.readFileSync(gitignore, 'utf8') : '';
  const lines = current.split(/\r?\n/).map((line) => line.trim());
  const missing = GITIGNORE_ENTRIES.filter((entry) => !lines.includes(entry));
  if (missing.length > 0 && !dryRun) {
    const eol = current.includes('\r\n') ? '\r\n' : '\n';
    const prefix = current && !current.endsWith('\n') ? eol : '';
    fs.writeFileSync(gitignore, `${current}${prefix}${eol}# Quality Gate${eol}${missing.join(eol)}${eol}`);
  }
  return missing;
}

// Script "qg" no package.json: `yarn qg` / `npm run qg` sem caminho nem atalho pessoal.
// Não mexe se já existir; mantém a ordem das chaves, a indentação e o fim de linha.
function addPackageScript(projectRoot, dryRun) {
  const file = path.join(projectRoot, 'package.json');
  if (!fs.existsSync(file)) return 'sem package.json';
  const text = fs.readFileSync(file, 'utf8');
  const pkg = JSON.parse(text);
  if (pkg.scripts?.qg) return 'já tem o script qg';
  pkg.scripts = { ...pkg.scripts, qg: 'node scripts/qg.cjs' };
  if (!dryRun) {
    const indent = text.match(/^[ \t]+(?=")/m)?.[0] || '  ';
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    fs.writeFileSync(file, `${JSON.stringify(pkg, null, indent).replace(/\n/g, eol)}${eol}`);
  }
  return 'adiciona o script qg (yarn qg, npm run qg)';
}

function captureBaseline(projectRoot, dryRun) {
  if (fs.existsSync(path.join(projectRoot, 'scripts', 'baseline.json'))) {
    return 'mantido';
  }
  if (dryRun) {
    return 'seria gerado';
  }
  const result = childProcess.spawnSync(process.execPath, ['scripts/quality-gate.js', 'init'], {
    cwd: projectRoot,
    encoding: 'utf8',
  });
  return result.status === 0
    ? 'gerado'
    : 'sem coverage: rode os testes com coverage e depois `qg coverage update`';
}

// --agents > policy > padrão do modo; --skip-codex (depreciado) só tira o codex. Ordem fixa na policy.
function agentsFor(options, previous, mode) {
  const chosen = options.agents ?? previous.agents ?? DEFAULT_AGENTS[mode];
  return AGENTS.filter((agent) => chosen.includes(agent) && !(options.skipCodex && agent === 'codex'));
}

function resolveInstall(projectRoot, options, previous, mode, exec) {
  const install = {
    mode,
    runsOn: options.runsOn || previous.runsOn || [],
    branches: options.branches || previous.branches || ['main'],
    secretScanIgnore: options.secretScanIgnore || previous.secretScanIgnore || [],
    experimental: options.withExperimental ?? previous.experimental ?? false,
    dependabot: options.dependabot ?? previous.dependabot ?? mode === 'personal',
    agents: agentsFor(options, previous, mode),
  };
  if (mode !== 'personal') {
    if (options.sonar) throw new Error('--sonar só existe no modo personal (--mode personal)');
    return install;
  }
  install.sonar = options.sonar ?? previous.sonar ?? false;
  if (install.sonar) {
    const org = options.sonarOrg || previous.sonarOrg || remoteRepo(projectRoot, exec)?.owner;
    if (!org) throw new Error('--sonar precisa de --sonar-org ORG (ou de um remoto origin no GitHub)');
    install.sonarOrg = org;
  }
  return install;
}

// Projeto onde o init pode rodar; devolve o perfil (node ou python-uv). Também usado pelo assistente.
function checkProject(templateRoot, projectRoot) {
  if (projectRoot === templateRoot) {
    throw new Error(
      'o projeto é o próprio checkout do quality-gate: rode o init do checkout do gate, de dentro do projeto',
    );
  }
  if (!fs.existsSync(path.join(projectRoot, '.git'))) {
    throw new Error(`${projectRoot} não é a raiz de um repositório git`);
  }
  const profile = detectProjectProfile(projectRoot);
  if (!['node', 'python-uv'].includes(profile.name)) {
    throw new Error(`stack ${profile.name} não suportada (node ou python-uv)`);
  }
  return profile;
}

function runInit(options = {}) {
  const templateRoot = path.resolve(options.templateRoot || TEMPLATE_ROOT);
  const projectRoot = path.resolve(options.project || process.cwd());
  const dryRun = Boolean(options.dryRun);
  // Sem --mode, reaproveita o modo gravado na última instalação (policy.install.mode).
  const mode = options.mode || readPolicy(projectRoot)?.install?.mode || 'company';
  const exec = options.exec || childProcess.execFileSync;
  if (!MODES.includes(mode)) {
    throw new Error(
      `modo ${mode} não existe: use --mode company ou --mode personal (o antigo qg-init virou --mode personal)`,
    );
  }
  const profile = checkProject(templateRoot, projectRoot);

  const install = resolveInstall(projectRoot, options, readPolicy(projectRoot)?.install || {}, mode, exec);
  const personal = mode === 'personal';
  const skill = install.agents.some((agent) => agent in SKILL_TARGETS);
  const roots = [...COPY_ROOTS, ...(personal ? ['.github'] : []), ...(skill ? ['.codex'] : [])];
  const files = installTargets(
    templateFiles(templateRoot, options.exec, { roots, experimental: install.experimental }),
    install.agents,
  ).filter((file) => personal || !TUI_BUNDLES.includes(file));
  const conflicts = findConflicts(templateRoot, projectRoot, files);
  if (conflicts.length > 0 && !options.force) {
    throw new Error(
      `o projeto já tem arquivos com esses nomes (use --force para sobrescrever): ${conflicts.join(', ')}`,
    );
  }
  const warnings = [];
  if (options.skipCodex) {
    warnings.push('--skip-codex está depreciado: use --agents (ex.: --agents claude)');
  }
  // Experimental ou de agente fora da lista, de instalação anterior: não apaga nem atualiza, e segue no manifesto.
  const kept = [...readManifest(projectRoot)].filter(
    (file) =>
      (isExperimental(file) || agentOf(file)) &&
      !files.includes(file) &&
      fs.existsSync(path.join(projectRoot, file)),
  );
  const keptExperimental = kept.filter((file) => isExperimental(file));
  if (keptExperimental.length > 0) {
    warnings.push(
      `scripts experimentais mantidos sem atualizar (use --with-experimental para atualizar): ${keptExperimental.join(', ')}`,
    );
  }
  for (const agent of Object.keys(SKILL_TARGETS)) {
    const own = kept.filter((file) => agentOf(file) === agent);
    if (own.length > 0) {
      warnings.push(
        `agente ${agent} fora de --agents: mantidos sem atualizar (não apagados): ${own.join(', ')}`,
      );
    }
  }
  const steps = [];
  const changed = copyFiles(templateRoot, projectRoot, files, dryRun, [...files, ...kept]);
  steps.push({ step: 'Arquivos', detail: `${changed} de ${files.length} alterados` });
  if (personal) {
    const extra = install.sonar ? ['sonar-project.properties'] : [];
    const created = copyMissing(templateRoot, projectRoot, [...CREATE_ONLY, ...extra], dryRun);
    steps.push({ step: 'Só se ausentes', detail: created.length ? created.join(', ') : 'nada a criar' });
  }
  steps.push({ step: 'Dependabot', detail: ensureDependabot(projectRoot, install.dependabot, dryRun) });
  steps.push({ step: 'Agentes', detail: install.agents.length ? install.agents.join(', ') : 'nenhum' });
  if (install.agents.includes('copilot')) {
    steps.push({ step: 'Copilot', detail: ensureCopilotBlock(templateRoot, projectRoot, dryRun) });
  } else if (fs.existsSync(path.join(projectRoot, COPILOT_FILE))) {
    if (fs.readFileSync(path.join(projectRoot, COPILOT_FILE), 'utf8').includes(BLOCK_START)) {
      warnings.push(
        `agente copilot fora de --agents: bloco do gate em ${COPILOT_FILE} mantido sem atualizar`,
      );
    }
  }
  steps.push({ step: 'Versão', detail: writeVersion(templateRoot, projectRoot, dryRun) });

  completePolicy(templateRoot, projectRoot, dryRun);
  const configured = configureProject({
    projectRoot,
    templateRoot,
    dryRun,
    skipSonar: !install.sonar,
    runsOn: install.runsOn,
    branches: install.branches,
    secretScan: !personal, // no personal, o secret-scan.yml copiado já cobre
    secretScanIgnore: install.secretScanIgnore,
    installMode: mode,
  });
  steps.push({ step: 'Workflow e policy', detail: configured.steps.map((s) => s.detail).join('; ') });
  if (install.sonar) {
    const sonar = configureSonarProperties({
      projectRoot,
      owner: install.sonarOrg,
      repo: remoteRepo(projectRoot, exec)?.repo || path.basename(projectRoot),
      sonarOrg: install.sonarOrg,
      dryRun,
    });
    steps.push({ step: 'Sonar', detail: sonar.detail });
  }
  if (!dryRun) {
    applyInstallPolicy(projectRoot, install);
  }

  const ignored = updateGitignore(projectRoot, dryRun);
  steps.push({
    step: '.gitignore',
    detail: ignored.length ? `adiciona ${ignored.join(', ')}` : 'já configurado',
  });
  steps.push({ step: 'package.json', detail: addPackageScript(projectRoot, dryRun) });
  if (personal) {
    steps.push({ step: 'GitHub', detail: runGitHubSetup(projectRoot, options, install, warnings) });
  }
  steps.push({
    step: 'Baseline',
    detail: options.skipBaseline ? 'pulado' : captureBaseline(projectRoot, dryRun),
  });

  return { projectRoot, templateRoot, dryRun, profile: profile.name, install, steps, warnings };
}

// Caminho e mensagem vêm do argv: CR/LF escapado impede linha de log forjada.
function oneLine(text) {
  return String(text).replace(/\r/g, '\\r').replace(/\n/g, '\\n');
}

// write: console.log ou a saída do assistente; plan: só o plano, sem o "Próximo".
function printResult(result, write = console.log, plan = false) {
  const dry = result.dryRun && !plan ? ' — dry-run, nada gravado' : '';
  write(`\nQuality Gate init (${result.install.mode})${dry}`);
  write(`Projeto: ${oneLine(result.projectRoot)} (${result.profile})`);
  for (const step of result.steps) {
    write(`  ${step.step.padEnd(18)} ${oneLine(step.detail)}`);
  }
  for (const warning of result.warnings) {
    write(`  aviso: ${oneLine(warning)}`);
  }
  if (!plan) {
    write(
      '\nPróximo: revise o diff (git status), rode `qg doctor` (ou `node scripts/qg.cjs doctor`) e commite. Sem baseline, o doctor acusa até você rodar os testes com cobertura e `qg coverage update`.',
    );
  }
}

// deps (testes): env, exec, spawn, stdin e stdout injetados, sem rede nem gh de verdade.
// Com o assistente, devolve uma Promise (resultado, ou null se cancelado).
function main(argv = process.argv.slice(2), deps = {}) {
  const args = parseArgs(argv);
  const stdin = deps.stdin || process.stdin;
  const stdout = deps.stdout || process.stdout;
  if (wizard.shouldAsk(args, stdin, stdout)) {
    const api = { runInit, printResult, checkProject, readPolicy, remoteRepo, DEFAULT_AGENTS };
    return wizard.runWizard({ args, deps, stdin, stdout, templateRoot: TEMPLATE_ROOT, api });
  }
  const result = runInit({ ...args, ...deps });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printResult(result);
  }
  return result;
}

if (require.main === module) {
  Promise.resolve()
    .then(() => main())
    .catch((error) => {
      console.error(`qg init: ${oneLine(error.message)}`);
      process.exitCode = 1;
    });
}

module.exports = { addPackageScript, main, oneLine, parseArgs, runInit, templateFiles };
