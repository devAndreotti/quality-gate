const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  collectMutants,
  evaluate,
  formatText,
  parseArgs,
  readMutationPolicy,
  runCli,
  score,
} = require('./mutation-gate.cjs');

// Relatório de fixture no formato do Stryker (mutation-testing-report-schema), sem rodar o Stryker.
const mutant = (line, status, mutatorName = 'ConditionalExpression') => ({
  id: `${line}-${status}`,
  mutatorName,
  location: { start: { line, column: 1 }, end: { line, column: 5 } },
  status,
});
const REPORT = {
  schemaVersion: '2',
  thresholds: { high: 80, low: 60 },
  files: {
    'src/a.js': {
      language: 'javascript',
      source: '',
      mutants: [mutant(1, 'Killed'), mutant(2, 'Survived'), mutant(3, 'Timeout'), mutant(4, 'NoCoverage')],
    },
    'src\\b.js': {
      language: 'javascript',
      source: '',
      mutants: [mutant(1, 'Killed'), mutant(2, 'CompileError')],
    },
  },
};
// Diff do PR: em a.js só as linhas 2 e 3 são novas; b.js não mudou.
const DIFF = [
  'diff --git a/app/src/a.js b/app/src/a.js',
  '+++ b/app/src/a.js',
  '@@ -1,0 +2,2 @@',
  '+x',
  '+y',
  '',
].join('\n');

test('score: (Killed + Timeout) / válidos, ignorando erro de compilação', () => {
  const all = collectMutants(REPORT);
  assert.equal(all.length, 6);
  assert.deepEqual(score(all), { detected: 3, undetected: 2, valid: 5, pct: 60 });
  assert.deepEqual(score([]), { detected: 0, undetected: 0, valid: 0, pct: null });
});

test('collectMutants com o diff: só mutantes em linhas novas, casando o caminho do relatório pelo sufixo', () => {
  const { parseAddedLines } = require('./lib/diff-coverage.cjs');
  const added = collectMutants(REPORT, parseAddedLines(DIFF));
  assert.deepEqual(
    added.map((m) => [m.file, m.line, m.status]),
    [
      ['src/a.js', 2, 'Survived'],
      ['src/a.js', 3, 'Timeout'],
    ],
  );
  assert.throws(() => collectMutants({}), /não é JSON do Stryker/);
});

test('evaluate: block abaixo do mínimo sai 1; advisory sai 0; sem mutante é SKIPPED', () => {
  const mutants = collectMutants(REPORT);
  const block = evaluate({ mutants, mode: 'block', minScore: 70, base: 'origin/main' });
  assert.deepEqual([block.status, block.exitCode, block.pct], ['failed', 1, 60]);
  assert.equal(block.survivors.length, 2);
  const advisory = evaluate({ mutants, mode: 'advisory', minScore: 70 });
  assert.deepEqual([advisory.status, advisory.exitCode], ['advisory', 0]);
  assert.equal(evaluate({ mutants, mode: 'block', minScore: 60 }).status, 'passed');
  const none = evaluate({ mutants: [], mode: 'block', minScore: 60 });
  assert.deepEqual([none.status, none.exitCode], ['skipped', 0]);
});

test('formatText mostra score, mínimo, modo e os sobreviventes', () => {
  const mutants = collectMutants(REPORT);
  const text = formatText(evaluate({ mutants, mode: 'block', minScore: 70, base: 'origin/main' }));
  assert.match(
    text,
    /^Mutação \(código novo contra origin\/main\): FAILED — 60% \(3\/5 mutantes mortos, mínimo 70%, block\)/,
  );
  assert.match(text, /sobreviveu: src\/a\.js:2 ConditionalExpression \(Survived\)/);
  assert.match(text, /sobreviveu: src\/a\.js:4 ConditionalExpression \(NoCoverage\)/);
  assert.match(
    formatText(evaluate({ mutants: [], mode: 'advisory', minScore: 60 })),
    /relatório inteiro\): SKIPPED/,
  );
  const many = Array.from({ length: 25 }, (_, i) => ({ file: 'x.js', line: i, status: 'Survived' }));
  assert.match(formatText(evaluate({ mutants: many, mode: 'advisory', minScore: 60 })), /\.\.\. e mais 5$/);
});

test('parseArgs e readMutationPolicy: flags, padrões da policy e erros', () => {
  assert.deepEqual(parseArgs(['--min-score', '75', '--mode', 'block', '--json', '--base', 'main']), {
    report: 'reports/mutation/mutation.json',
    base: 'main',
    minScore: 75,
    mode: 'block',
    json: true,
    root: process.cwd(),
  });
  assert.throws(() => parseArgs(['--mode', 'strict']), /--mode precisa ser/);
  assert.throws(() => parseArgs(['--min-score', '200']), /--min-score precisa ser/);
  assert.throws(() => parseArgs(['--report']), /exige um valor/);
  assert.throws(() => parseArgs(['--x']), /argumento desconhecido/);
  const reader = (policy) => () => JSON.stringify(policy);
  assert.deepEqual(readMutationPolicy('/r', reader({ ci: {} })), { mode: 'advisory', minScore: 60 });
  assert.deepEqual(readMutationPolicy('/r', reader({ ci: { mutation: { mode: 'block' } } })), {
    mode: 'block',
    minScore: 60,
  });
  assert.throws(
    () => readMutationPolicy('/r', reader({ ci: { mutation: { mode: 'x' } } })),
    /ci\.mutation\.mode/,
  );
});

test('runCli lê o relatório e a policy do disco; o diff vem do git injetado', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-mutation-'));
  fs.mkdirSync(path.join(dir, 'reports', 'mutation'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'reports', 'mutation', 'mutation.json'), JSON.stringify(REPORT));
  fs.mkdirSync(path.join(dir, '.quality-gate'));
  fs.writeFileSync(
    path.join(dir, '.quality-gate', 'policy.json'),
    JSON.stringify({ ci: { mutation: { mode: 'block', minScore: 70 } } }),
  );
  const out = [];
  const err = [];
  const io = { stdout: (t) => out.push(t), stderr: (t) => err.push(t) };
  assert.equal(runCli(['--root', dir], io), 1);
  assert.match(out[0], /FAILED — 60%/);
  const calls = [];
  const exec = (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    return DIFF;
  };
  // Linhas novas: 1 morto (Timeout) e 1 sobrevivente = 50%.
  assert.equal(runCli(['--root', dir, '--base', 'origin/main', '--json'], { ...io, exec }), 1);
  assert.equal(JSON.parse(out[1]).pct, 50);
  assert.match(calls[0], /^git diff --unified=0 --no-color origin\/main\.\.\.HEAD/);
  assert.equal(runCli(['--root', dir, '--mode', 'advisory'], io), 0);
  assert.equal(runCli(['--root', dir, '--report', 'nada.json'], io), 2);
  assert.match(err.at(-1), /relatório do Stryker ilegível \(nada\.json\)/);
  assert.equal(runCli(['--mode'], io), 2);
  assert.match(err.at(-1), /Uso: node scripts\/mutation-gate\.cjs/);
  fs.rmSync(dir, { recursive: true, force: true });
});
