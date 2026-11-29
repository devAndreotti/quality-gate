#!/usr/bin/env node
// qg hook — instala, remove ou mostra os hooks git do gate (pre-push, pre-commit).
//
// Uso: node scripts/hook.cjs <install|uninstall|status> [--root DIR] [--hook pre-push|pre-commit]
//                            [--force] [--dry-run] [--json]
// install/uninstall chamam o git-hooks.cjs; status lê a pasta que o git usa de fato
// (core.hooksPath, se definido). Sem ação ou com ação desconhecida: exit 2, nada é instalado.
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const gitHooks = require('./git-hooks.cjs');

const ACTIONS = ['install', 'uninstall', 'status'];
const USAGE = 'uso: qg hook <install|uninstall|status> [--hook pre-push|pre-commit] [--force] [--dry-run]';

function hooksPath(root, exec) {
  try {
    const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    return String(exec('git', ['-C', root, 'config', '--get', 'core.hooksPath'], options)).trim() || null;
  } catch {
    return null;
  }
}

function hookStatus(root, exec = childProcess.execFileSync) {
  const custom = hooksPath(root, exec);
  const dir = custom ? path.resolve(root, custom) : gitHooks.getGitHooksDir(root);
  if (!dir) return { status: 'skipped', reason: 'pasta .git nao encontrada', hooksPath: null, hooks: [] };
  const hooks = gitHooks.HOOK_NAMES.map((name) => {
    const file = path.join(dir, name);
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    let state = 'customizado';
    if (text === null) state = 'ausente';
    else if (text.includes(gitHooks.HOOK_MARKER)) state = 'gerenciado';
    return { name, path: file, state };
  });
  return { status: 'ok', hooksPath: custom, dir, hooks };
}

function hooksPathNote(custom) {
  return `core.hooksPath=${custom}: o git roda os hooks dessa pasta, não os de .git/hooks`;
}

// Devolve o exit code; deps.log recebe cada linha (testes).
function run(argv, deps = {}) {
  const log = deps.log || console.log;
  const [action, ...rest] = argv;
  if (!ACTIONS.includes(action)) {
    log(action ? `ação desconhecida: ${action}\n${USAGE}` : USAGE);
    return 2;
  }
  const args = gitHooks.parseArgs(rest);
  const root = path.resolve(args.root);
  if (action === 'status') {
    const status = hookStatus(root, deps.exec);
    if (args.json) log(JSON.stringify(status, null, 2));
    else if (status.status !== 'ok') log(`git hook: ${status.reason}`);
    else {
      log(`hooks em ${status.dir}`);
      if (status.hooksPath) log(hooksPathNote(status.hooksPath));
      for (const hook of status.hooks) log(`  ${hook.name.padEnd(11)} ${hook.state}`);
    }
    return 0;
  }
  const result = action === 'uninstall' ? gitHooks.uninstallHook(args) : gitHooks.installHook(args);
  if (args.json) log(JSON.stringify(result, null, 2));
  else log(`git hook: ${result.status} (${result.path || result.reason})`);
  const custom = hooksPath(root, deps.exec || childProcess.execFileSync);
  if (custom && !args.json) log(`aviso: ${hooksPathNote(custom)}`);
  return result.status === 'conflict' || result.status === 'invalid' ? 1 : 0;
}

if (require.main === module) process.exitCode = run(process.argv.slice(2));

module.exports = { hookStatus, run };
