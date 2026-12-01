// Mutação deste repo (Stryker). O runner oficial do Stryker não suporta node:test: usamos o
// test runner "command" embutido no @stryker-mutator/core, que roda `node --test <arquivos>` por
// mutante e considera o mutante morto quando o comando sai com código != 0.
//
// Com QG_MUTATION_BASE (job mutation do quality-extras.yml, no PR): muta só as faixas de linhas
// adicionadas dos scripts de produção (scripts/lib/mutation-scope.cjs, spec 013). Com
// QG_MUTATION_GROUP=<i>, só o arquivo do grupo i e só os testes dele: juntar os testes de todos
// os arquivos num comando só custava horas por PR. Quem decide é o scripts/mutation-gate.cjs,
// pelo modo de policy.ci.mutation. Sem as variáveis (push na main, uso local): o piloto.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const PILOT = {
  mutate: ['scripts/lib/diff-coverage.cjs', 'scripts/lib/console-ui.cjs'],
  tests: ['scripts/lib-diff-coverage.test.cjs', 'scripts/lib-utilities.test.cjs'],
};

const base = process.env.QG_MUTATION_BASE;
const group = process.env.QG_MUTATION_GROUP;
const full = base
  ? require('./scripts/lib/mutation-scope.cjs').mutationScope({ root: process.cwd(), base })
  : PILOT;
const scope = base && group ? full.groups[Number(group)] : full;
if (!scope) throw new Error(`QG_MUTATION_GROUP=${group} fora dos ${full.groups?.length ?? 0} grupos`);
const report = base && group ? `reports/mutation/group-${group}.json` : 'reports/mutation/mutation.json';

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
  jsonReporter: { fileName: report },
  // break: null — quem reprova é o mutation-gate.cjs, só sobre as linhas novas.
  thresholds: { high: 80, low: 60, break: null },
  timeoutMS: 60000,
  tempDirName: '.stryker-tmp',
  // Por grupo, no lugar: a cópia do Stryker não tem .git, e os testes do init (catalog, policy,
  // workflow-templates) precisam dele. O Stryker restaura os arquivos no fim.
  inPlace: Boolean(group),
  cleanTempDir: true,
  // Incremental: reaproveita os resultados de mutantes cujo código e testes não mudaram.
  // O arquivo fica em .quality-gate/reports/ (ignorado) e o CI o guarda com actions/cache.
  // ponytail: por grupo fica sem incremental (um arquivo de estado sobrescreveria o outro);
  // estado por arquivo no cache se o PR repetir muito o mesmo grupo.
  incremental: !group,
  incrementalFile: '.quality-gate/reports/stryker-incremental.json',
};
