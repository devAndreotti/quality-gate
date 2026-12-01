// Mutação deste repo (Stryker). O runner oficial do Stryker não suporta node:test: usamos o
// test runner "command" embutido no @stryker-mutator/core, que roda `node --test <arquivos>` por
// mutante e considera o mutante morto quando o comando sai com código != 0.
//
// Com QG_MUTATION_BASE (job mutation do quality-extras.yml, no PR): muta só as faixas de linhas
// adicionadas dos scripts de produção e roda só os testes que exercitam esses arquivos
// (scripts/lib/mutation-scope.cjs, spec 013). Quem decide é o scripts/mutation-gate.cjs, pelo
// modo de policy.ci.mutation. Sem a variável (push na main, uso local): o piloto de 2 arquivos.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const PILOT = {
  mutate: ['scripts/lib/diff-coverage.cjs', 'scripts/lib/console-ui.cjs'],
  tests: ['scripts/lib-diff-coverage.test.cjs', 'scripts/lib-utilities.test.cjs'],
};

const base = process.env.QG_MUTATION_BASE;
const scope = base
  ? require('./scripts/lib/mutation-scope.cjs').mutationScope({ root: process.cwd(), base })
  : PILOT;

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'npm',
  testRunner: 'command',
  commandRunner: {
    command: `node --test ${scope.tests.join(' ')}`,
  },
  coverageAnalysis: 'off',
  mutate: scope.mutate,
  reporters: ['clear-text', 'json'],
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  // break: null — quem reprova é o mutation-gate.cjs, só sobre as linhas novas.
  thresholds: { high: 80, low: 60, break: null },
  timeoutMS: 60000,
  tempDirName: '.stryker-tmp',
  cleanTempDir: true,
  // Incremental: reaproveita os resultados de mutantes cujo código e testes não mudaram.
  // O arquivo fica em .quality-gate/reports/ (ignorado) e o CI o guarda com actions/cache.
  incremental: true,
  incrementalFile: '.quality-gate/reports/stryker-incremental.json',
};
