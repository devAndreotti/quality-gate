// Branch base do projeto (para onde os PRs vão): a primeira de policy.install.branches,
// gravada pelo qg init; senão o HEAD do origin; senão main.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function gitDefaultBranch(root) {
  try {
    // git do PATH, comando fixo, como no resto do gate (lib/github.cjs).
    const args = ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'];
    /** @type {import('node:child_process').ExecFileSyncOptions} */
    const options = { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    const ref = String(execFileSync('git', args, options)).trim(); // NOSONAR
    return ref.replace(/^origin\//, '') || null;
  } catch {
    return null;
  }
}

function baseBranch(root, deps = {}) {
  try {
    const policy = JSON.parse(fs.readFileSync(path.join(root, '.quality-gate', 'policy.json'), 'utf8')); // NOSONAR
    const first = policy?.install?.branches?.[0];
    if (typeof first === 'string' && first.trim()) {
      return first.trim();
    }
  } catch {
    // sem policy: cai no git
  }
  return (deps.gitDefault || gitDefaultBranch)(root) || 'main';
}

module.exports = { baseBranch };
