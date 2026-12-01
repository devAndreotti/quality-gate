const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  collectMutants,
  compareBaseline,
  evaluate,
  fileScores,
  formatText,
  parseArgs,
  readMutationPolicy,
  runCli,
  score,
  updateBaseline,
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
  // Só as chaves deste contrato; --baseline/--update-baseline (spec 013) somam chaves novas.
  const { report, base, minScore, mode, json, root } = parseArgs([
    '--min-score',
    '75',
    '--mode',
    'block',
    '--json',
    '--base',
    'main',
  ]);
  assert.deepEqual(
    { report, base, minScore, mode, json, root },
    {
      report: 'reports/mutation/mutation.json',
      base: 'main',
      minScore: 75,
      mode: 'block',
      json: true,
      root: process.cwd(),
    },
  );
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

// ---- US3: ratchet do score por arquivo (spec 013) ----

const RATCHET_REPORT = {
  ...REPORT,
  files: {
    ...REPORT.files,
    'src\\c.js': {
      language: 'javascript',
      source: '',
      mutants: [mutant(1, 'Killed'), mutant(2, 'Killed'), mutant(3, 'Survived'), mutant(4, 'Ignored')],
    },
    'src/d.js': { language: 'javascript', source: '', mutants: [mutant(1, 'CompileError')] },
  },
};

test('fileScores: score de todos os mutantes por arquivo, 2 casas, sem arquivo sem mutante válido', () => {
  assert.deepEqual(fileScores(RATCHET_REPORT), { 'src/a.js': 50, 'src/b.js': 100, 'src/c.js': 66.67 });
  assert.deepEqual(fileScores({ ...REPORT, files: {} }), {});
});

test('compareBaseline: regressão abaixo de baseline - tolerância, melhora acima do baseline', () => {
  const baseline = {
    'src/a.js': { score: 42.74, tests: [] },
    'src/b.js': { score: 42.74, tests: [] },
    'src/c.js': { score: 42.74, tests: [] },
    'src/d.js': { score: 42.74, tests: [] },
    'src/so-baseline.js': { score: 99, tests: [] },
  };
  const scores = {
    'src/a.js': 42.23,
    'src/b.js': 42.24,
    'src/c.js': 42.74,
    'src/d.js': 42.75,
    'src/novo.js': 1,
  };
  assert.deepEqual(compareBaseline(scores, baseline), {
    regressions: [{ file: 'src/a.js', score: 42.23, baseline: 42.74 }],
    improved: [{ file: 'src/d.js', score: 42.75, baseline: 42.74 }],
  });
  assert.deepEqual(compareBaseline(scores, baseline, 0).regressions, [
    { file: 'src/a.js', score: 42.23, baseline: 42.74 },
    { file: 'src/b.js', score: 42.24, baseline: 42.74 },
  ]);
  assert.deepEqual(compareBaseline({}, baseline), { regressions: [], improved: [] });
});

test('updateBaseline: atualiza score só de quem já estava, mantém tests e os outros', () => {
  const baseline = {
    'src/a.js': { score: 40, tests: ['t/a.test.cjs'] },
    'src/c.js': { score: 10, tests: ['t/c.test.cjs'] },
  };
  const copy = JSON.parse(JSON.stringify(baseline));
  assert.deepEqual(updateBaseline(baseline, { 'src/a.js': 45.5, 'src/b.js': 90 }), {
    'src/a.js': { score: 45.5, tests: ['t/a.test.cjs'] },
    'src/c.js': { score: 10, tests: ['t/c.test.cjs'] },
  });
  assert.deepEqual(baseline, copy, 'não altera a entrada');
});

test('runCli --baseline: regressão reprova em block, avisa em advisory; --update-baseline grava', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-mutation-baseline-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const reportPath = path.join(dir, 'mutation.json');
  fs.writeFileSync(reportPath, JSON.stringify(RATCHET_REPORT));
  const baselinePath = path.join(dir, 'mutation-baseline.json');
  const baseline = {
    'src/a.js': { score: 60, tests: ['t/a.test.cjs'] },
    'src/b.js': { score: 90, tests: ['t/b.test.cjs'] },
    'src/fora.js': { score: 10, tests: ['t/fora.test.cjs'] },
  };
  fs.writeFileSync(baselinePath, JSON.stringify(baseline));
  /** @param {string} mode */
  const policy = (mode) => {
    fs.mkdirSync(path.join(dir, '.quality-gate'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.quality-gate', 'policy.json'),
      JSON.stringify({ ci: { mutation: { mode, minScore: 0 } } }),
    );
  };
  const run = (...extra) => {
    const out = [];
    const err = [];
    const code = runCli(['--root', dir, '--report', reportPath, '--baseline', baselinePath, ...extra], {
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
    });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };

  policy('block');
  const block = run();
  assert.equal(block.code, 1, 'regressão de a.js reprova em block');
  const regression = block.out.split('\n').find((l) => l.includes('src/a.js'));
  assert.ok(regression, block.out);
  assert.match(regression, /\b50\b/);
  assert.match(regression, /\b60\b/);
  assert.match(block.out, /--update-baseline/, 'b.js subiu de 90 para 100');

  policy('advisory');
  const advisory = run();
  assert.equal(advisory.code, 0);
  assert.ok(advisory.out.includes('src/a.js'), advisory.out);

  policy('block');
  fs.writeFileSync(baselinePath, JSON.stringify({ 'src/a.js': { score: 50.4, tests: [] } }));
  assert.equal(run().code, 0, 'dentro da tolerância de 0,5');
  fs.writeFileSync(baselinePath, JSON.stringify(baseline));

  assert.equal(run('--update-baseline').code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(baselinePath, 'utf8')), {
    'src/a.js': { score: 50, tests: ['t/a.test.cjs'] },
    'src/b.js': { score: 100, tests: ['t/b.test.cjs'] },
    'src/fora.js': { score: 10, tests: ['t/fora.test.cjs'] },
  });

  const err = [];
  assert.equal(
    runCli(['--root', dir, '--report', reportPath, '--update-baseline'], {
      stdout: () => {},
      stderr: (s) => err.push(s),
    }),
    2,
  );
  assert.match(err.join('\n'), /--baseline/);
});
