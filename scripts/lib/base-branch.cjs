// Branch base do projeto (para onde os PRs vão): a primeira de policy.install.branches,
// gravada pelo qg init; senão o HEAD do origin; senão main.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function gitDefaultBranch(root) {
  try {
    const ref = execFileSync('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return ref.replace(/^origin\//, '') || null;
  } catch {
    return null;
  }
}

function baseBranch(root, deps = {}) {
  try {
    const policy = JSON.parse(fs.readFileSync(path.join(root, '.quality-gate', 'policy.json'), 'utf8'));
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
