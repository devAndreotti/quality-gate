#!/usr/bin/env node
/**
 * doctor.cjs — auditor deterministico do pacote Quality Gate.
 *
 * Read-only: valida consistencia entre workflow, setup e arquivos base.
 * Usa CommonJS de proposito para rodar mesmo sem package.json com "type":"module".
 */

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { buildSpawnInvocation } = require('./local-validate.cjs');
const { detectPackageManager } = require('./lib/package-manager.cjs');
const { DEFAULT_COVERAGE_FILES } = require('./diff-coverage-gate.cjs');
const { detectCoverageFormat } = require('./lib/diff-coverage.cjs');
const { SECRET_PATTERNS } = require('./lib/secret-rules.cjs');

const {
  POLICY_PATH,
  SCHEMA_PATH,
  buildState,
  hasPolicyFiles,
  loadPolicy,
  writeState,
} = require('./lib/policy.cjs');

const {
  findMissingRequiredContexts,
  parseSetupRequiredContexts,
  parseWorkflowJobNames,
} = require('./lib/workflow.cjs');

const {
  colorEnabled,
  displayWidth,
  heading,
  padEnd,
  palette,
  renderBox,
  spread,
  truncate,
  uiWidth,
} = require('./lib/console-ui.cjs');

const DEFAULT_ROOT = path.resolve(__dirname, '..');

const REQUIRED_FILES = [
  'VERSION',
  'CHANGELOG.md',
  POLICY_PATH,
  SCHEMA_PATH,
  '.github/copilot-instructions.md',
  '.github/dependabot.yml',
  '.github/workflows/quality-gate.yml',
  'scripts/baseline.json',
  'scripts/babysit-loop.cjs',
  'scripts/bootstrap-repo.cjs',
  'scripts/check-syntax.cjs',
  'scripts/ci-diagnose.cjs',
  'scripts/configure-project.cjs',
  'scripts/dependabot-consolidate.cjs',
  'scripts/doctor.cjs',
  'scripts/docker-gate.cjs',
  'scripts/local-validate.cjs',
  'scripts/pr-snapshot.cjs',
  'scripts/quality-gate.js',
  'scripts/test-coverage-ci.cjs',
  'scripts/pr-comment.js',
  'scripts/setup.js',
  'scripts/lib/docker-detect.cjs',
  'scripts/lib/policy.cjs',
  'scripts/lib/workflow.cjs',
  'sonar-project.properties',
  '.codex/skills/babysit-pr/SKILL.md',
  '.codex/skills/babysit-pr/references/pr-watcher.md',
  '.codex/skills/babysit-pr/references/fix-playbook.md',
];

function readText(root, relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function exists(root, relativePath) {
  return fs.existsSync(path.join(root, relativePath));
}

function lineCount(text) {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

function hasEsmSyntax(text) {
  return /^\s*import\s.+from\s+['"].+['"];?/m.test(text) || /^\s*import\s*\(/m.test(text);
}

// Modo company (qg init --mode company) não instala os extras pessoais nem o Sonar,
// e guarda a versão em .quality-gate/VERSION para não pisar arquivos do projeto.
const COMPANY_SKIPPED = new Set([
  'VERSION',
  'CHANGELOG.md',
  '.github/copilot-instructions.md',
  '.github/dependabot.yml',
  'sonar-project.properties',
  '.codex/skills/babysit-pr/SKILL.md',
  '.codex/skills/babysit-pr/references/pr-watcher.md',
  '.codex/skills/babysit-pr/references/fix-playbook.md',
]);

function installOptions(root) {
  try {
    return JSON.parse(readText(root, POLICY_PATH)).install || {};
  } catch {
    return {};
  }
}

function installMode(root) {
  return installOptions(root).mode || 'full';
}

// O que o init deixou de fora por opção (policy.install) não é exigido: sonar-project.properties
// sem --sonar, dependabot.yml com --no-dependabot, e .codex/ e copilot-instructions.md fora de --agents.
function requiredFiles(mode, install = {}) {
  if (mode !== 'company') {
    const agents = Array.isArray(install.agents) ? install.agents : null;
    const skipped = (file) =>
      (install.sonar === false && file === 'sonar-project.properties') ||
      (install.dependabot === false && file === '.github/dependabot.yml') ||
      (agents && !agents.includes('codex') && file.startsWith('.codex/')) ||
      (agents && !agents.includes('copilot') && file === '.github/copilot-instructions.md');
    return REQUIRED_FILES.filter((file) => !skipped(file));
  }
  return [...REQUIRED_FILES.filter((file) => !COMPANY_SKIPPED.has(file)), '.quality-gate/VERSION'];
}

function checkRequiredFiles(root, mode = 'full', install = installOptions(root)) {
  const files = requiredFiles(mode, install);
  const missing = files.filter((file) => !exists(root, file));
  return {
    level: missing.length ? 'fail' : 'ok',
    name: 'Arquivos obrigatorios',
    detail: missing.length
      ? `faltando: ${missing.join(', ')}`
      : `${files.length} arquivos encontrados (${mode})`,
  };
}

function checkPolicy(root) {
  if (!hasPolicyFiles(root)) {
    return {
      level: 'fail',
      name: 'Policy machine-readable',
      detail: `${POLICY_PATH} ou ${SCHEMA_PATH} ausente`,
    };
  }

  try {
    const policy = loadPolicy(root);
    return {
      level: 'ok',
      name: 'Policy machine-readable',
      detail: `${policy.profile}; ${policy.ci.requiredChecks.length} checks requeridos`,
      data: { policy },
    };
  } catch (error) {
    return {
      level: 'fail',
      name: 'Policy machine-readable',
      detail: error.message,
    };
  }
}

function detectProjectSurfaces(root) {
  const surfaces = [];
  if (exists(root, 'pipeline/pyproject.toml')) surfaces.push({ type: 'python-uv', root: 'pipeline' });
  if (exists(root, 'package.json')) surfaces.push({ type: 'node', root: '.' });
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    if (exists(root, `${entry.name}/package.json`)) surfaces.push({ type: 'node', root: entry.name });
  }
  return surfaces;
}

function checkProjectSurfaces(root, policy) {
  const detected = detectProjectSurfaces(root);
  const declared = policy?.project?.surfaces || [];
  const declaredKeys = new Set(
    declared.map((surface) => `${surface.type}:${surface.root.replace(/\\/g, '/')}`),
  );
  const missing = detected
    .map((surface) => `${surface.type}:${surface.root}`)
    .filter((key) => !declaredKeys.has(key));

  return {
    level: missing.length ? 'warn' : 'ok',
    name: 'Project surfaces',
    detail: missing.length
      ? `surfaces detectadas sem declaracao na policy: ${missing.join(', ')}`
      : detected.length
        ? 'surfaces detectadas estao declaradas'
        : 'nenhuma surface Python/Node detectada',
    data: { detected, declared },
  };
}

function checkWorkflowSurfaces(workflowText, policy) {
  const names = parseWorkflowJobNames(workflowText);
  const surfaces = policy?.project?.surfaces || [];
  const missing = [];
  if (
    surfaces.some((surface) => surface.type === 'python-uv' && surface.required) &&
    !names.includes('Python validation')
  ) {
    missing.push('Python validation');
  }
  const hasNodeWorkflow = names.includes('UI validation') || names.includes('Tests & ratchet');
  if (surfaces.some((surface) => surface.type === 'node' && surface.required) && !hasNodeWorkflow) {
    missing.push('UI validation');
  }
  return {
    level: missing.length ? 'fail' : 'ok',
    name: 'Workflow surfaces',
    detail: missing.length
      ? `workflow sem job requerido: ${missing.join(', ')}`
      : 'workflow cobre surfaces requeridas',
  };
}

function checkPolicyRequiredChecks(root, policy) {
  const workflow = readText(root, '.github/workflows/quality-gate.yml');
  const missing = findMissingRequiredContexts(policy.ci.requiredChecks, parseWorkflowJobNames(workflow));

  return {
    level: missing.length ? 'fail' : 'ok',
    name: 'Policy vs workflow',
    detail: missing.length
      ? `policy exige checks sem job correspondente: ${missing.join(', ')}`
      : 'requiredChecks batem com jobs do workflow',
  };
}

function checkPolicyBranchProtection(root, policy) {
  const setup = readText(root, 'scripts/setup.js');
  const usesPolicyRequiredChecks =
    /loadRequiredStatusChecks\(projectRoot\)/.test(setup) &&
    /branchProtectionBody\(plan\.requiredStatusChecks\)/.test(setup);
  if (usesPolicyRequiredChecks) {
    return {
      level: 'ok',
      name: 'Policy vs setup branch protection',
      detail: 'setup.js le requiredChecks da policy em tempo de execucao',
    };
  }
  const setupContexts = parseSetupRequiredContexts(setup);
  const missing = findMissingRequiredContexts(policy.ci.requiredChecks, setupContexts);
  const extra = findMissingRequiredContexts(setupContexts, policy.ci.requiredChecks);

  return {
    level: missing.length || extra.length ? 'fail' : 'ok',
    name: 'Policy vs setup branch protection',
    detail:
      missing.length || extra.length
        ? `faltando no setup: ${missing.join(', ') || 'nenhum'}; extra no setup: ${extra.join(', ') || 'nenhum'}`
        : 'setup.js usa os mesmos requiredChecks da policy',
  };
}

function checkSkillSize(root, mode = 'full') {
  // A skill vai para .codex/ e/ou .claude/ conforme policy.install.agents; o arquivo exigido fica no checkRequiredFiles.
  const file = ['.codex', '.claude']
    .map((dir) => `${dir}/skills/babysit-pr/SKILL.md`)
    .find((candidate) => exists(root, candidate));
  if (!file) {
    const detail = mode === 'company' ? 'skill não instalada no modo company' : 'skill não instalada';
    return { level: 'ok', name: 'SKILL.md <= 500 linhas', detail };
  }
  const skill = readText(root, file);
  const lines = lineCount(skill);
  return {
    level: lines <= 500 ? 'ok' : 'fail',
    name: 'SKILL.md <= 500 linhas',
    detail: `${lines} linhas`,
  };
}

function checkSonarConfigured(root, policy) {
  if (!policy?.ci?.requiredChecks?.includes('SonarCloud')) {
    return {
      level: 'ok',
      name: 'SonarCloud configurado',
      detail: 'desativado na policy',
    };
  }
  const props = readText(root, 'sonar-project.properties');
  const placeholders = ['YOUR_ORG', 'YOUR_REPO'].filter((token) => props.includes(token));
  return {
    level: placeholders.length ? 'warn' : 'ok',
    name: 'SonarCloud configurado',
    detail: placeholders.length
      ? `placeholders ainda presentes: ${placeholders.join(', ')}`
      : 'sem placeholders',
  };
}

function checkBaseline(root) {
  const raw = readText(root, 'scripts/baseline.json');
  const baseline = JSON.parse(raw);
  const values = [
    baseline.coverage?.lines,
    baseline.coverage?.statements,
    baseline.coverage?.functions,
    baseline.coverage?.branches,
  ];
  const hasRealCoverage = values.some((value) => Number(value) > 0);

  return {
    level: hasRealCoverage ? 'ok' : 'warn',
    name: 'baseline.json real',
    detail: hasRealCoverage
      ? 'coverage inicial capturado'
      : 'coverage ainda zerado; rode quality-gate.js init no repo alvo',
  };
}

const COVERAGE_FORMATS = { lcov: 'LCOV', cobertura: 'Cobertura' };

// Informativo (sempre ok): o que as ferramentas do gate vão usar neste projeto.
function checkTools(root, policy) {
  const rules = policy?.ci?.prRules;
  const coverage = DEFAULT_COVERAGE_FILES.filter((file) => fs.existsSync(path.join(root, file))).map(
    (file) => {
      const format = detectCoverageFormat(readText(root, file));
      return `${file} (${COVERAGE_FORMATS[format] || 'desconhecido'})`;
    },
  );
  return {
    level: 'ok',
    name: 'Ferramentas',
    detail: [
      `segredos: ${SECRET_PATTERNS.length} regras`,
      `regras de PR: ${Array.isArray(rules) && rules.length ? rules.length : 'nenhuma em ci.prRules'}`,
      `cobertura: ${coverage.length ? coverage.join(', ') : 'nenhum relatório ainda'}`,
    ].join(' · '),
  };
}

function checkModuleMode(root) {
  const packagePath = path.join(root, 'package.json');
  const packageJson = fs.existsSync(packagePath) ? JSON.parse(fs.readFileSync(packagePath, 'utf8')) : null;
  const moduleType = packageJson?.type === 'module';
  const esmScripts = ['scripts/quality-gate.js', 'scripts/pr-comment.js', 'scripts/setup.js'].filter(
    (file) => exists(root, file) && hasEsmSyntax(readText(root, file)),
  );
  let detail;
  if (moduleType) {
    detail = 'package.json declara type=module';
  } else if (esmScripts.length === 0) {
    detail = 'scripts .js rodam sem package.json type=module';
  } else {
    detail = `${esmScripts.length} scripts usam ESM; repo alvo precisa de type=module ou extensao .mjs`;
  }

  return {
    level: moduleType || esmScripts.length === 0 ? 'ok' : 'warn',
    name: 'Modo de modulo Node',
    detail,
    data: { esmScripts, packageType: packageJson?.type ?? null },
  };
}

function checkRichTui(root, mode) {
  if (mode === 'company') {
    return { level: 'ok', name: 'TUI rico (ink)', detail: 'modo company: só o modo texto (painéis ink ficam fora do repo)' };
  }
  const bundles = ['dashboard-tui.mjs', 'menu-tui.mjs'];
  const missing = bundles.filter((file) => !exists(root, `scripts/${file}`));
  const hasFallback = exists(root, 'scripts/dashboard.cjs');
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const nodeOk = nodeMajor >= 22;

  if (!hasFallback) {
    return { level: 'warn', name: 'TUI rico (ink)', detail: 'dashboard.cjs ausente' };
  }
  if (missing.length) {
    return {
      level: 'warn',
      name: 'TUI rico (ink)',
      detail: `modo texto apenas (${missing.join(', ')} ausente); rode "node scripts/build-tui.mjs" pra gerar`,
    };
  }
  return {
    level: nodeOk ? 'ok' : 'warn',
    name: 'TUI rico (ink)',
    detail: nodeOk
      ? `qg-dash e o menu (qg) disponiveis em modo rico (Node ${process.versions.node})`
      : `bundles presentes mas Node ${process.versions.node} < 22; cai pro modo texto`,
  };
}

function checkDryRunSupport(root) {
  const setup = readText(root, 'scripts/setup.js');
  const qualityGate = readText(root, 'scripts/quality-gate.js');
  const setupHasDryRun = setup.includes('--dry-run') && /dryRun/i.test(setup);
  const qualityGateMutates = /command === 'update'/.test(qualityGate) && /dryRun/.test(qualityGate);

  return {
    level: setupHasDryRun && qualityGateMutates ? 'ok' : 'warn',
    name: 'Dry-run de scripts mutaveis',
    detail: setupHasDryRun
      ? 'setup.js suporta --dry-run; quality-gate update ainda e comando explicito'
      : 'setup.js nao mostra suporte claro a --dry-run',
  };
}

// yarn/pnpm vêm pelo corepack, que o Node 25+ não traz mais: `yarn` quebra com
// "Cannot find module ...corepack/dist/yarn.js". npm vem com o Node e não é testado.
function defaultRunPackageManager(bin, args) {
  const call = buildSpawnInvocation({ file: bin, args });
  return childProcess.spawnSync(call.file, call.args, { encoding: 'utf8', timeout: 30000 });
}

function packageManagerOf(root) {
  const packagePath = path.join(root, 'package.json');
  if (!fs.existsSync(packagePath)) return null;
  const declared = /^(npm|pnpm|yarn)@/.exec(
    JSON.parse(fs.readFileSync(packagePath, 'utf8')).packageManager || '',
  );
  return declared ? declared[1] : detectPackageManager(root).replace('yarn1', 'yarn');
}

/** @param {Function} [run] */
function checkPackageManager(root, run = defaultRunPackageManager) {
  const name = 'Gerenciador de pacotes';
  const pm = packageManagerOf(root);
  if (!pm) return { level: 'ok', name, detail: 'sem package.json', data: { packageManager: null } };
  if (pm === 'npm')
    return { level: 'ok', name, detail: 'npm (vem com o Node)', data: { packageManager: pm } };
  const res = run(pm, ['--version']);
  if (!res.error && res.status === 0) {
    return { level: 'ok', name, detail: `${pm} ${String(res.stdout).trim()}`, data: { packageManager: pm } };
  }
  // A linha útil do stack do node é a do erro ("Error: Cannot find module ..."), não a primeira.
  const lines = res.error
    ? [res.error.message]
    : String(res.stderr || res.stdout || `exit ${res.status}`).split(/\r?\n/);
  const reason = lines.find((line) => /error/i.test(line)) || lines.find((line) => line.trim());
  return {
    level: 'warn',
    name,
    detail: `${pm} --version falhou (${reason}); rode "corepack ${pm} ...", instale o corepack com "npm i -g corepack" ou use o shim do ${pm}`,
    data: { packageManager: pm, error: reason },
  };
}

function checkReleaseReadiness(checks) {
  const blockers = checks.filter((check) => check.level !== 'ok').map((check) => check.name);
  return {
    level: blockers.length ? 'fail' : 'ok',
    name: 'Release readiness',
    detail: blockers.length ? `bloqueado por: ${blockers.join(', ')}` : 'sem blockers de release',
  };
}

function safeCheck(name, fn) {
  try {
    return fn();
  } catch (error) {
    return { level: 'fail', name, detail: `erro ao rodar checagem: ${error.message}` };
  }
}

function analyzeQualityGate(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const checks = [];
  let policy = null;
  const mode = installMode(root);

  checks.push(checkRequiredFiles(root, mode));

  const policyCheck = safeCheck('Policy machine-readable', () => checkPolicy(root));
  checks.push(policyCheck);
  policy = policyCheck.data?.policy ?? null;
  if (policy) {
    checks.push(safeCheck('Policy vs workflow', () => checkPolicyRequiredChecks(root, policy)));
    checks.push(
      safeCheck('Policy vs setup branch protection', () => checkPolicyBranchProtection(root, policy)),
    );
    checks.push(safeCheck('Project surfaces', () => checkProjectSurfaces(root, policy)));
    checks.push(
      safeCheck('Workflow surfaces', () =>
        checkWorkflowSurfaces(readText(root, '.github/workflows/quality-gate.yml'), policy),
      ),
    );
  }
  checks.push(
    safeCheck('SKILL.md <= 500 linhas', () => checkSkillSize(root, mode)),
    safeCheck('SonarCloud configurado', () => checkSonarConfigured(root, policy)),
    safeCheck('baseline.json real', () => checkBaseline(root)),
    safeCheck('Modo de modulo Node', () => checkModuleMode(root)),
    safeCheck('Dry-run de scripts mutaveis', () => checkDryRunSupport(root)),
    safeCheck('TUI rico (ink)', () => checkRichTui(root, mode)),
    safeCheck('Gerenciador de pacotes', () => checkPackageManager(root, options.runPackageManager)),
    safeCheck('Ferramentas', () => checkTools(root, policy)),
  );
  if (options.release) {
    checks.push(checkReleaseReadiness(checks));
  }

  const summary = {
    ok: checks.filter((check) => check.level === 'ok').length,
    warn: checks.filter((check) => check.level === 'warn').length,
    fail: checks.filter((check) => check.level === 'fail').length,
  };

  return { root, mode, checks, summary, policy };
}

const LEVELS = { ok: ['green', '✔'], warn: ['yellow', '▲'], fail: ['red', '✖'] };

// Relatório no estilo do menu do qg: moldura com o placar, uma linha por check.
function renderReport(result, options = {}, c = palette(false), width = 60) {
  const { ok, warn, fail } = result.summary;
  const score = `${c.green(`${ok} ok`)} ${c.gray('·')} ${(warn ? c.yellow : c.gray)(`${warn} avisos`)} ${c.gray('·')} ${(fail ? c.red : c.gray)(`${fail} falhas`)}`;
  const lines = [
    renderBox(
      [
        spread(`${c.bold(c.cyan('◈ Quality Gate'))} ${c.gray('· doctor')}`, score, width - 2),
        `  ${c.gray(`instalação em ${path.basename(result.root || '')}`)}`,
      ],
      { width, paint: c.cyan },
    ),
    '',
  ];
  if (options.dryRun) {
    lines.push(` ${c.yellow('▲')} ${c.gray('--dry-run: auditoria só de leitura, nada seria alterado')}`, '');
  }
  const color = fail ? 'red' : warn ? 'yellow' : 'green';
  lines.push(heading(c, color, 'Checks', '', width));
  const nameWidth = Math.max(0, ...result.checks.map((check) => displayWidth(check.name)));
  for (const check of result.checks) {
    const [tone, mark] = LEVELS[check.level] || LEVELS.fail;
    const detail = truncate(check.detail, Math.max(10, width - nameWidth - 5));
    lines.push(`   ${c[tone](mark)} ${padEnd(c.white(check.name), nameWidth)}  ${c.gray(detail)}`);
  }
  lines.push('', ` ${c.gray('─'.repeat(width + 2))}`);
  if (fail) lines.push(` ${c.red(`✖ ${fail} falha(s): corrija antes de abrir o PR`)}`);
  else if (warn) lines.push(` ${c.yellow(`▲ ${warn} aviso(s), nenhuma falha`)}`);
  else lines.push(` ${c.green('✔ instalação completa, nada a corrigir')}`);
  return lines.join('\n');
}

function printReport(result, options = {}) {
  console.log(renderReport(result, options, palette(colorEnabled()), uiWidth()));
}

function main(argv = process.argv.slice(2)) {
  const rootIndex = argv.indexOf('--root');
  const options = {
    dryRun: argv.includes('--dry-run'),
    json: argv.includes('--json'),
    strict: argv.includes('--strict'),
    release: argv.includes('--release'),
    writeState: argv.includes('--write-state'),
    root: rootIndex !== -1 ? argv[rootIndex + 1] : null,
  };

  const result = analyzeQualityGate({
    release: options.release,
    root: options.root ? path.resolve(options.root) : undefined,
  });
  if (options.writeState && result.policy) {
    const state = buildState(result);
    result.statePath = path.relative(result.root, writeState(result.root, state));
  }
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printReport(result, options);
  }

  const shouldFail = result.summary.fail > 0 || (options.strict && result.summary.warn > 0);
  process.exitCode = shouldFail ? 1 : 0;
}

if (require.main === module) {
  main();
}

module.exports = {
  checkTools,
  checkPackageManager,
  defaultRunPackageManager,
  renderReport,
  analyzeQualityGate,
  checkProjectSurfaces,
  requiredFiles,
  checkWorkflowSurfaces,
  detectProjectSurfaces,
  findMissingRequiredContexts,
  parseSetupRequiredContexts,
  parseWorkflowJobNames,
};
