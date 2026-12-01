// Catálogo dos scripts do gate: core (o init copia sempre) ou experimental (só com
// --with-experimental ou policy.install.experimental). Script novo sem entrada aqui
// derruba o catalog.test.cjs.
const CORE = [
  'babysit-loop.cjs',
  'bootstrap-repo.cjs',
  'build-tui.mjs',
  'check-syntax.cjs',
  'ci-diagnose.cjs',
  'commit-lint.cjs',
  'configure-project.cjs',
  'dashboard-publish.cjs',
  'dashboard-tui.mjs',
  'dashboard.cjs',
  'dependabot-consolidate.cjs',
  'diff-coverage-gate.cjs',
  'docker-gate.cjs',
  'doctor.cjs',
  'e2e-smoke.cjs',
  'flaky-detect.cjs',
  'fleet-github.cjs',
  'fleet.cjs',
  'git-hooks.cjs',
  'hook.cjs',
  'init.cjs',
  'install-scripts-audit.cjs',
  'license-audit.cjs',
  'local-validate.cjs',
  'lockfile-new-deps.cjs',
  'menu-tui.mjs',
  'metrics-snapshot.cjs',
  'mutation-gate.cjs',
  'new-code-duplication.cjs',
  'new-code-findings.cjs',
  'pr-ai-review.cjs',
  'pr-comment.js',
  'pr-inline-suggest.cjs',
  'pr-rules.cjs',
  'pr-size.cjs',
  'pr-snapshot.cjs',
  'qg-status.cjs',
  'qg.cjs',
  'quality-gate.js',
  'red-check.cjs',
  'secret-scan.cjs',
  'setup.js',
  'test-coverage-ci.cjs',
  'test-first.cjs',
];

// Nenhum workflow, script core ou o doctor usa estes (ver specs/005-instalador-unico-poda/plan.md).
const EXPERIMENTAL = ['ai-evals-gate.cjs', 'ast-graph.cjs', 'boundary-gate.cjs', 'eval-sample.cjs'];

// Arquivos de apoio usados só pelos experimentais.
const SUPPORT = [
  'scripts/lib/ast-parser.cjs',
  'scripts/lib/boundary-rules.cjs',
  '.quality-gate/evals/golden-dataset.json',
];

const SCRIPTS = Object.fromEntries([
  ...CORE.map((file) => [file, 'core']),
  ...EXPERIMENTAL.map((file) => [file, 'experimental']),
]);

// file: caminho relativo à raiz do gate, com barra normal.
function isExperimental(file) {
  if (SUPPORT.includes(file)) return true;
  const match = file.match(/^scripts\/([^/]+)$/);
  return Boolean(match && SCRIPTS[match[1]] === 'experimental');
}

module.exports = { SCRIPTS, SUPPORT, isExperimental };
