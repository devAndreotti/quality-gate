const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { parseAddedLines } = require('./lib/diff-coverage.cjs');
const {
  collectNewCodeFindings,
  filterFindingsToAddedLines,
  parseArgs,
  readNewCodeMode,
  runCli,
  runEslint,
  runRuff,
  selectFiles,
  toRepoPath,
  UsageError,
} = require('./new-code-findings.cjs');

const ROOT = path.resolve(__dirname, '..');
const FAKE_ROOT = '/repo';

function diffFor(file, addedLines, startLine = 1) {
  const body = addedLines.map((l) => `+${l}`).join('\n');
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${startLine - 1},0 +${startLine},${addedLines.length} @@`,
    body,
  ].join('\n');
}

function eslintResult(file, messages) {
  return { filePath: `${FAKE_ROOT}/${file}`, messages };
}

function msg(line, ruleId = 'no-unused-vars', column = 3) {
  return { ruleId, severity: 2, line, column, message: `problema na linha ${line}` };
}

function addedMap(file, lines) {
  return new Map([[file, new Map(lines.map((n) => [n, 'x']))]]);
}

// Fake de spawnSync: cada handler recebe (command, args) e devolve { status, stdout, stderr }.
function fakeSpawn(handler) {
  const calls = [];
  const spawn = (command, args) => {
    calls.push({ command, args });
    return handler(command, args);
  };
  return { spawn, calls };
}

const ok = (stdout = '', stderr = '') => ({ status: 0, stdout, stderr });

test('selectFiles sends JS/TS to eslint, .py to ruff, and drops other files and excluded folders', () => {
  const picked = selectFiles([
    'scripts/a.cjs',
    'scripts/b.js',
    'scripts/c.mjs',
    'README.md',
    'scripts/d.ts',
    'node_modules/x/index.js',
    'coverage/lcov-report/sorter.js',
    '.semgrep/rules/sample.js',
    'src/e.tsx',
    'src/f.jsx',
    'tool/g.py',
    'node_modules/x/h.py',
    'docs/i.pyc',
  ]);
  assert.deepEqual(picked, {
    eslint: ['scripts/a.cjs', 'scripts/b.js', 'scripts/c.mjs', 'scripts/d.ts', 'src/e.tsx', 'src/f.jsx'],
    python: ['tool/g.py'],
  });
});

test('filterFindingsToAddedLines reports a finding on an added line', () => {
  const added = addedMap('scripts/a.cjs', [5]);
  const r = filterFindingsToAddedLines([eslintResult('scripts/a.cjs', [msg(5)])], added, { root: FAKE_ROOT });
  assert.deepEqual(r.findings, [
    {
      tool: 'eslint',
      file: 'scripts/a.cjs',
      line: 5,
      column: 3,
      ruleId: 'no-unused-vars',
      message: 'problema na linha 5',
    },
  ]);
  assert.equal(r.ignoredOld, 0);
  assert.deepEqual(r.notAnalyzedFiles, []);
});

test('filterFindingsToAddedLines ignores and counts a finding on an old line', () => {
  const added = addedMap('scripts/a.cjs', [5]);
  const r = filterFindingsToAddedLines([eslintResult('scripts/a.cjs', [msg(1), msg(5), msg(9)])], added, {
    root: FAKE_ROOT,
  });
  assert.deepEqual(
    r.findings.map((f) => f.line),
    [5],
  );
  assert.equal(r.ignoredOld, 2);
});

test('filterFindingsToAddedLines counts findings of a file without added lines as old', () => {
  const r = filterFindingsToAddedLines([eslintResult('scripts/untouched.cjs', [msg(1), msg(2)])], new Map(), {
    root: FAKE_ROOT,
  });
  assert.deepEqual(r.findings, []);
  assert.equal(r.ignoredOld, 2);
});

test('filterFindingsToAddedLines keeps relative paths and reports parse errors as fatal', () => {
  const added = addedMap('scripts/rel.cjs', [2]);
  const relative = {
    filePath: 'scripts/rel.cjs',
    messages: [{ ruleId: null, severity: 2, line: 2, column: 1, message: 'Parsing error' }],
  };
  const r = filterFindingsToAddedLines([relative], added, { root: FAKE_ROOT });
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].file, 'scripts/rel.cjs');
  assert.equal(r.findings[0].ruleId, null);
});

test('filterFindingsToAddedLines separates messages without line as not analyzed', () => {
  const r = filterFindingsToAddedLines(
    [
      {
        filePath: `${FAKE_ROOT}/scripts/menu-tui.mjs`,
        messages: [
          { ruleId: null, severity: 1, message: 'File ignored because of a matching ignore pattern.' },
        ],
      },
    ],
    new Map(),
    { root: FAKE_ROOT },
  );
  assert.deepEqual(r.findings, []);
  assert.equal(r.ignoredOld, 0);
  assert.deepEqual(r.notAnalyzedFiles, ['scripts/menu-tui.mjs']);
});

test('filterFindingsToAddedLines works with the parseAddedLines output', () => {
  const diff = diffFor('scripts/x.cjs', ['const a = 1;', 'const b = 2;'], 10);
  const r = filterFindingsToAddedLines(
    [eslintResult('scripts/x.cjs', [msg(10), msg(11), msg(3)])],
    parseAddedLines(diff),
    { root: FAKE_ROOT },
  );
  assert.deepEqual(
    r.findings.map((f) => f.line),
    [10, 11],
  );
  assert.equal(r.ignoredOld, 1);
});

test('parseArgs reads defaults and every supported flag', () => {
  assert.deepEqual(parseArgs([]), { base: 'origin/main', json: false, strict: false, sarif: [] });
  assert.deepEqual(parseArgs(['--base', 'abc', '--json', '--strict']), {
    base: 'abc',
    json: true,
    strict: true,
    sarif: [],
  });
  assert.deepEqual(parseArgs(['--sarif', 'a.sarif', '--sarif=b/c.sarif']).sarif, ['a.sarif', 'b/c.sarif']);
  assert.equal(parseArgs(['--base=feature']).base, 'feature');
});

test('parseArgs rejects a missing or empty base and unknown flags with UsageError', () => {
  assert.throws(() => parseArgs(['--base']), UsageError);
  assert.throws(() => parseArgs(['--base', '--json']), UsageError);
  assert.throws(() => parseArgs(['--base=']), UsageError);
  assert.throws(() => parseArgs(['--what']), UsageError);
  assert.throws(() => parseArgs(['--sarif']), UsageError);
  assert.throws(() => parseArgs(['--sarif', '--json']), UsageError);
  assert.throws(() => parseArgs(['--sarif=']), UsageError);
});

test('runEslint returns the parsed results when eslint exits 0 or 1', () => {
  const results = [eslintResult('scripts/a.cjs', [])];
  const clean = fakeSpawn(() => ok(JSON.stringify(results)));
  assert.deepEqual(runEslint(clean.spawn, FAKE_ROOT, ['scripts/a.cjs']), results);
  assert.equal(clean.calls[0].command, 'npx');
  assert.deepEqual(clean.calls[0].args.slice(0, 4), ['--no-install', 'eslint', '-f', 'json']);

  const withFindings = fakeSpawn(() => ({ status: 1, stdout: JSON.stringify(results), stderr: '' }));
  assert.deepEqual(runEslint(withFindings.spawn, FAKE_ROOT, ['scripts/a.cjs']), results);
});

test('runEslint runs the project eslint bin with the current node when it resolves (no npx shim on Windows)', () => {
  const results = [eslintResult('scripts/a.cjs', [])];
  const { spawn, calls } = fakeSpawn(() => ok(JSON.stringify(results)));
  assert.deepEqual(
    runEslint(spawn, FAKE_ROOT, ['scripts/a.cjs'], () => '/repo/node_modules/eslint/bin/eslint.js'),
    results,
  );
  assert.equal(calls[0].command, process.execPath);
  assert.deepEqual(calls[0].args, ['/repo/node_modules/eslint/bin/eslint.js', '-f', 'json', 'scripts/a.cjs']);
});

test('runEslint throws with a message when eslint exits 2', () => {
  const { spawn } = fakeSpawn(() => ({ status: 2, stdout: '', stderr: 'Oops! Something went wrong\nmais' }));
  assert.throws(() => runEslint(spawn, FAKE_ROOT, ['scripts/a.cjs']), /eslint falhou \(exit 2\): Oops!/);
});

test('runEslint throws when npx cannot run, output is not JSON, or JSON is not an array', () => {
  const missing = fakeSpawn(() => ({ error: new Error('spawn npx ENOENT') }));
  assert.throws(() => runEslint(missing.spawn, FAKE_ROOT, ['a.cjs']), /npx não pôde rodar/);

  const notJson = fakeSpawn(() => ({ status: 0, stdout: 'não é json', stderr: '' }));
  assert.throws(() => runEslint(notJson.spawn, FAKE_ROOT, ['a.cjs']), /eslint não produziu JSON/);

  const notArray = fakeSpawn(() => ({ status: 0, stdout: '{"a":1}', stderr: '' }));
  assert.throws(() => runEslint(notArray.spawn, FAKE_ROOT, ['a.cjs']), /esperado array/);
});

test('runEslint runs the real eslint on a lint-clean file of this repo', () => {
  const results = runEslint(spawnSync, ROOT, ['scripts/diff-coverage-gate.cjs']);
  assert.equal(results.length, 1);
  assert.deepEqual(results[0].messages, []);
});

test('collectNewCodeFindings skips eslint when no JS file changed', () => {
  const { spawn, calls } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('README.md\n.github/workflows/x.yml\n');
    throw new Error(`nao era esperado: ${command} ${args.join(' ')}`);
  });
  const r = collectNewCodeFindings({ root: FAKE_ROOT, base: 'origin/main', spawn });
  assert.deepEqual(r.analyzedFiles, []);
  assert.deepEqual(r.findings, []);
  assert.equal(
    calls.some((c) => c.command === 'npx'),
    false,
  );
});

test('collectNewCodeFindings reports only findings on lines added by the PR', () => {
  const diff = diffFor('scripts/a.cjs', ['const added = 1;'], 7);
  const { spawn } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('scripts/a.cjs\n');
    if (args.includes('--unified=0')) return ok(diff);
    return {
      status: 1,
      stdout: JSON.stringify([eslintResult('scripts/a.cjs', [msg(7), msg(2)])]),
      stderr: '',
    };
  });
  const r = collectNewCodeFindings({ root: FAKE_ROOT, base: 'origin/main', spawn });
  assert.deepEqual(r.analyzedFiles, ['scripts/a.cjs']);
  assert.deepEqual(
    r.findings.map((f) => f.line),
    [7],
  );
  assert.equal(r.ignoredOld, 1);
});

test('collectNewCodeFindings passes git failures on as errors', () => {
  const { spawn } = fakeSpawn(() => ({ status: 128, stdout: '', stderr: 'fatal: bad revision origin/main' }));
  assert.throws(
    () => collectNewCodeFindings({ root: FAKE_ROOT, base: 'origin/main', spawn }),
    /git diff --name-only .* falhou: fatal: bad revision origin\/main\. Em CI, use fetch-depth: 0\./,
  );
});

test('runCli exits 0 in advisory mode with new findings and lists them', () => {
  const diff = diffFor('scripts/a.cjs', ['const added = 1;'], 7);
  const { spawn } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('scripts/a.cjs\n');
    if (args.includes('--unified=0')) return ok(diff);
    return {
      status: 1,
      stdout: JSON.stringify([eslintResult('scripts/a.cjs', [msg(7), msg(2)])]),
      stderr: '',
    };
  });
  const out = [];
  const err = [];
  const code = runCli(['--base', 'origin/main'], {
    spawn,
    root: FAKE_ROOT,
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
  });
  assert.equal(code, 0);
  assert.deepEqual(err, []);
  assert.match(out[0], /Achados novos \(linhas adicionadas contra origin\/main\): 1/);
  assert.match(out[0], /scripts\/a\.cjs:7:3 \[eslint\/no-unused-vars\]/);
  assert.match(out[0], /Achados antigos ignorados \(fora das linhas novas\): 1/);
  assert.match(out[0], /Modo advisory/);
});

test('runCli exits 1 with --strict when there is a new finding', () => {
  const diff = diffFor('scripts/a.cjs', ['x'], 1);
  const { spawn } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('scripts/a.cjs\n');
    if (args.includes('--unified=0')) return ok(diff);
    return { status: 1, stdout: JSON.stringify([eslintResult('scripts/a.cjs', [msg(1)])]), stderr: '' };
  });
  const out = [];
  const code = runCli(['--strict'], { spawn, root: FAKE_ROOT, stdout: (t) => out.push(t), stderr: () => {} });
  assert.equal(code, 1);
  assert.doesNotMatch(out[0], /Modo advisory/);
});

test('runCli exits 0 with --strict when there is no new finding', () => {
  const diff = diffFor('scripts/a.cjs', ['x'], 1);
  const { spawn } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('scripts/a.cjs\n');
    if (args.includes('--unified=0')) return ok(diff);
    return { status: 1, stdout: JSON.stringify([eslintResult('scripts/a.cjs', [msg(9)])]), stderr: '' };
  });
  const out = [];
  const code = runCli(['--strict'], { spawn, root: FAKE_ROOT, stdout: (t) => out.push(t), stderr: () => {} });
  assert.equal(code, 0);
  assert.match(out[0], /: 0\n/);
});

test('runCli prints machine-readable JSON with --json', () => {
  const { spawn } = fakeSpawn((command, args) => ok(args.includes('--name-only') ? 'README.md\n' : ''));
  const out = [];
  const code = runCli(['--json'], {
    spawn,
    root: FAKE_ROOT,
    stdout: (t) => out.push(t),
    stderr: () => {},
  });
  assert.equal(code, 0);
  const parsed = JSON.parse(out[0]);
  assert.equal(parsed.exitCode, 0);
  assert.equal(parsed.strict, false);
  assert.deepEqual(parsed.findings, []);
});

test('runCli lists files that eslint could not analyze', () => {
  const diff = diffFor('scripts/menu-tui.mjs', ['x'], 1);
  const { spawn } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('scripts/menu-tui.mjs\n');
    if (args.includes('--unified=0')) return ok(diff);
    return {
      status: 0,
      stdout: JSON.stringify([
        {
          filePath: `${FAKE_ROOT}/scripts/menu-tui.mjs`,
          messages: [{ ruleId: null, severity: 1, message: 'File ignored' }],
        },
      ]),
      stderr: '',
    };
  });
  const out = [];
  assert.equal(runCli([], { spawn, root: FAKE_ROOT, stdout: (t) => out.push(t), stderr: () => {} }), 0);
  assert.match(out[0], /Não analisado \(fora da config do ESLint\): scripts\/menu-tui\.mjs/);
});

test('runCli exits 2 with a usage message on a bad argument', () => {
  const err = [];
  const code = runCli(['--nope'], { stdout: () => {}, stderr: (t) => err.push(t) });
  assert.equal(code, 2);
  assert.match(err[0], /argumento desconhecido: --nope/);
  assert.match(err[0], /Uso:/);
});

test('runCli exits 2 with a message when eslint fails', () => {
  const diff = diffFor('scripts/a.cjs', ['x'], 1);
  const { spawn } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('scripts/a.cjs\n');
    if (args.includes('--unified=0')) return ok(diff);
    return { status: 2, stdout: '', stderr: 'ESLint: config invalida' };
  });
  const err = [];
  const out = [];
  const code = runCli([], { spawn, root: FAKE_ROOT, stdout: (t) => out.push(t), stderr: (t) => err.push(t) });
  assert.equal(code, 2);
  assert.deepEqual(out, []);
  assert.match(err[0], /new-code-findings: ERRO — eslint falhou \(exit 2\): ESLint: config invalida/);
});

test('runCli runs against the real git repo with no changes and exits 0', () => {
  const out = [];
  const code = runCli(['--base', 'HEAD'], { root: ROOT, stdout: (t) => out.push(t), stderr: () => {} });
  assert.equal(code, 0);
  assert.match(out[0], /Nenhum arquivo JS\/TS\/Python alterado e nenhum --sarif/);
});

function policyReader(policy) {
  return () => {
    if (policy === undefined) throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
    return typeof policy === 'string' ? policy : JSON.stringify(policy);
  };
}

test('readNewCodeMode defaults to advisory without policy file or key', () => {
  assert.equal(readNewCodeMode(FAKE_ROOT, { readFile: policyReader(undefined) }), 'advisory');
  assert.equal(readNewCodeMode(FAKE_ROOT, { readFile: policyReader({ ci: {} }) }), 'advisory');
  assert.equal(readNewCodeMode(FAKE_ROOT, { readFile: policyReader({}) }), 'advisory');
});

test('readNewCodeMode reads block and advisory from ci.newCodeFindings', () => {
  const read = (value) =>
    readNewCodeMode(FAKE_ROOT, { readFile: policyReader({ ci: { newCodeFindings: value } }) });
  assert.equal(read('block'), 'block');
  assert.equal(read('advisory'), 'advisory');
});

test('readNewCodeMode rejects an invalid value or unreadable policy', () => {
  assert.throws(
    () => readNewCodeMode(FAKE_ROOT, { readFile: policyReader({ ci: { newCodeFindings: 'strict' } }) }),
    /ci\.newCodeFindings precisa ser "advisory" ou "block"/,
  );
  assert.throws(
    () => readNewCodeMode(FAKE_ROOT, { readFile: policyReader('{nope') }),
    /policy\.json inválida/,
  );
  assert.throws(
    () =>
      readNewCodeMode(FAKE_ROOT, {
        readFile: () => {
          throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        },
      }),
    /EACCES/,
  );
});

test('readNewCodeMode reads the real policy of this repo', () => {
  assert.equal(readNewCodeMode(ROOT), 'advisory');
});

function oneNewFindingSpawn() {
  const diff = diffFor('scripts/a.cjs', ['x'], 1);
  return fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('scripts/a.cjs\n');
    if (args.includes('--unified=0')) return ok(diff);
    return {
      status: 1,
      stdout: JSON.stringify([eslintResult('scripts/a.cjs', [msg(1), msg(40)])]),
      stderr: '',
    };
  }).spawn;
}

test('runCli exits 1 when the policy sets newCodeFindings to block', () => {
  const out = [];
  const code = runCli(['--json'], {
    spawn: oneNewFindingSpawn(),
    root: FAKE_ROOT,
    readFile: policyReader({ ci: { newCodeFindings: 'block' } }),
    stdout: (t) => out.push(t),
    stderr: () => {},
  });
  assert.equal(code, 1);
  const parsed = JSON.parse(out[0]);
  assert.equal(parsed.mode, 'block');
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.ignoredOld, 1);
});

test('runCli keeps advisory (exit 0, lists the finding) with policy advisory', () => {
  const out = [];
  const code = runCli([], {
    spawn: oneNewFindingSpawn(),
    root: FAKE_ROOT,
    readFile: policyReader({ ci: { newCodeFindings: 'advisory' } }),
    stdout: (t) => out.push(t),
    stderr: () => {},
  });
  assert.equal(code, 0);
  assert.match(out[0], /scripts\/a\.cjs:1:3/);
  assert.match(out[0], /Modo advisory/);
});

test('runCli exits 2 when the policy has an invalid newCodeFindings', () => {
  const err = [];
  const code = runCli([], {
    spawn: oneNewFindingSpawn(),
    root: FAKE_ROOT,
    readFile: policyReader({ ci: { newCodeFindings: 'nope' } }),
    stdout: () => {},
    stderr: (t) => err.push(t),
  });
  assert.equal(code, 2);
  assert.match(err[0], /ci\.newCodeFindings/);
});

// --- G2: TypeScript, ruff e SARIF (spec 008) ---

// Espaço de arquivos falso: readFile e exists leem deste objeto (chave = caminho com "/").
function fakeFs(files) {
  const norm = (p) => String(p).replace(/\\/g, '/');
  return {
    readFile: (p) => {
      const key = norm(p);
      if (key in files) return files[key];
      throw Object.assign(new Error(`ENOENT: ${key}`), { code: 'ENOENT' });
    },
    exists: (p) => norm(p) in files,
  };
}

const RUFF_JSON = JSON.stringify([
  {
    code: 'F401',
    message: 'os imported but unused',
    filename: `${FAKE_ROOT}/tool/app.py`,
    location: { row: 3, column: 8 },
  },
  {
    code: 'E501',
    message: 'Line too long',
    filename: `${FAKE_ROOT}/tool/app.py`,
    location: { row: 40, column: 89 },
  },
  {
    code: null,
    message: 'SyntaxError: invalid syntax',
    filename: 'tool/app.py',
    location: { row: 4, column: 1 },
  },
]);

function sarifLog(name, results) {
  return JSON.stringify({
    version: '2.1.0',
    runs: [
      {
        tool: { driver: { name } },
        results: results.map(([uri, line, ruleId]) => ({
          ruleId,
          message: { text: `${ruleId} em ${line}` },
          locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: line } } }],
        })),
      },
    ],
  });
}

test('toRepoPath handles POSIX, Windows and relative paths against the repo root', () => {
  assert.equal(toRepoPath('/repo/src/a.ts', '/repo'), 'src/a.ts');
  assert.equal(toRepoPath('C:\\repo\\src\\b.ts', 'C:\\repo'), 'src/b.ts');
  assert.equal(toRepoPath('c:/Repo/src/b.ts', 'C:\\repo\\'), 'src/b.ts');
  assert.equal(toRepoPath('./src/c.ts', '/repo'), 'src/c.ts');
  assert.equal(toRepoPath('/repository/x.ts', '/repo'), '/repository/x.ts');
});

test('collectNewCodeFindings lints changed .ts/.tsx with eslint and keeps out-of-config files visible', () => {
  const diff = [diffFor('src/a.ts', ['const a: number = 1;'], 2), diffFor('src/b.tsx', ['x'], 1)].join('\n');
  const { spawn, calls } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('src/a.ts\nsrc/b.tsx\n');
    if (args.includes('--unified=0')) return ok(diff);
    return {
      status: 1,
      stdout: JSON.stringify([
        eslintResult('src/a.ts', [msg(2, '@typescript-eslint/no-explicit-any'), msg(9)]),
        {
          filePath: `${FAKE_ROOT}/src/b.tsx`,
          messages: [{ ruleId: null, severity: 1, message: 'File ignored' }],
        },
      ]),
      stderr: '',
    };
  });
  const r = collectNewCodeFindings({ root: FAKE_ROOT, base: 'origin/main', spawn });
  assert.deepEqual(calls[2].args.slice(-2), ['src/a.ts', 'src/b.tsx']);
  assert.deepEqual(r.findings, [
    {
      tool: 'eslint',
      file: 'src/a.ts',
      line: 2,
      column: 3,
      ruleId: '@typescript-eslint/no-explicit-any',
      message: 'problema na linha 2',
    },
  ]);
  assert.equal(r.ignoredOld, 1);
  assert.deepEqual(r.notAnalyzedFiles, ['src/b.tsx']);
  assert.deepEqual(r.tools, [{ tool: 'eslint', files: 2, status: 'ok' }]);
});

test('collectNewCodeFindings runs the venv ruff on changed .py files and keeps only added lines', () => {
  const diff = diffFor('tool/app.py', ['import os', 'def f(:'], 3);
  const files = fakeFs({ '/repo/.venv/bin/ruff': '' });
  const { spawn, calls } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('tool/app.py\n');
    if (args.includes('--unified=0')) return ok(diff);
    return { status: 1, stdout: RUFF_JSON, stderr: '' };
  });
  const r = collectNewCodeFindings({ root: FAKE_ROOT, base: 'origin/main', spawn, ...files });
  assert.equal(calls[2].command.replace(/\\/g, '/'), '/repo/.venv/bin/ruff');
  assert.deepEqual(calls[2].args, [
    'check',
    '--output-format',
    'json',
    '--no-fix',
    '--force-exclude',
    'tool/app.py',
  ]);
  assert.deepEqual(
    r.findings.map((f) => [f.tool, f.file, f.line, f.ruleId]),
    [
      ['ruff', 'tool/app.py', 3, 'F401'],
      ['ruff', 'tool/app.py', 4, null],
    ],
  );
  assert.equal(r.ignoredOld, 1);
  assert.deepEqual(r.analyzedFiles, ['tool/app.py']);
  assert.deepEqual(r.tools, [{ tool: 'ruff', files: 1, status: 'ok' }]);
});

test('runRuff with ruff in pyproject falls from a broken venv ruff to the PATH ruff, then skips', () => {
  const files = fakeFs({
    '/repo/pyproject.toml': '[tool.ruff]\nline-length = 100\n',
    '/repo/venv/bin/ruff': '',
  });
  const { spawn, calls } = fakeSpawn(() => ({
    error: Object.assign(new Error('spawn ruff ENOENT'), { code: 'ENOENT' }),
  }));
  const r = runRuff(spawn, FAKE_ROOT, ['a.py'], files);
  assert.equal(r.status, 'skipped');
  assert.match(r.reason, /não instalado/);
  assert.deepEqual(
    calls.map((c) => c.command.replace(/\\/g, '/')),
    ['/repo/venv/bin/ruff', 'ruff'],
  );
});

test('runRuff uses the PATH ruff when ruff.toml configures it (no uv run: it would create .venv)', () => {
  const files = fakeFs({ '/repo/ruff.toml': '' });
  const { spawn, calls } = fakeSpawn(() => ok('[]'));
  assert.deepEqual(runRuff(spawn, FAKE_ROOT, ['a.py'], files), { status: 'ok', results: [] });
  assert.deepEqual(
    calls.map((c) => c.command),
    ['ruff'],
  );
});

test('runRuff without venv ruff nor ruff config skips without running anything', () => {
  const files = fakeFs({ '/repo/pyproject.toml': '[project]\nname = "x"\n' });
  const { spawn, calls } = fakeSpawn(() => ok('[]'));
  const r = runRuff(spawn, FAKE_ROOT, ['a.py'], files);
  assert.equal(r.status, 'skipped');
  assert.match(r.reason, /ruff não encontrado/);
  assert.equal(calls.length, 0);
  assert.equal(runRuff(spawn, FAKE_ROOT, ['a.py'], fakeFs({})).status, 'skipped');
});

test('runRuff turns a real ruff error or a broken spawn into an exception', () => {
  const files = fakeFs({ '/repo/.venv/Scripts/ruff.exe': '' });
  const broken = fakeSpawn(() => ({ status: 2, stdout: '', stderr: 'ruff failed: invalid config\nmais' }));
  assert.throws(
    () => runRuff(broken.spawn, FAKE_ROOT, ['a.py'], files),
    /ruff falhou \(exit 2\): ruff failed/,
  );
  const eacces = fakeSpawn(() => ({ error: Object.assign(new Error('EACCES'), { code: 'EACCES' }) }));
  assert.throws(() => runRuff(eacces.spawn, FAKE_ROOT, ['a.py'], files), /não pôde rodar: EACCES/);
  const notJson = fakeSpawn(() => ok('nope'));
  assert.throws(() => runRuff(notJson.spawn, FAKE_ROOT, ['a.py'], files), /ruff não produziu JSON/);
});

test('runCli warns and exits 0 when .py changed and there is no ruff', () => {
  const diff = diffFor('tool/app.py', ['x'], 1);
  const { spawn } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('tool/app.py\n');
    if (args.includes('--unified=0')) return ok(diff);
    throw new Error(`nao era esperado: ${command}`);
  });
  const out = [];
  const code = runCli(['--strict'], { spawn, root: FAKE_ROOT, ...fakeFs({}), stdout: (t) => out.push(t) });
  assert.equal(code, 0);
  assert.match(out[0], /ruff: pulado \(1 arquivo\(s\)\) — ruff não encontrado/);
  assert.match(out[0], /Achados novos .*: 0/);
});

test('runCli filters SARIF results of any tool to added lines and names the tool', () => {
  const diff = [diffFor('src/a.go', ['x', 'y'], 10), diffFor('src/b.py', ['z'], 5)].join('\n');
  const files = fakeFs({
    '/repo/.quality-gate/policy.json': '{}',
    '/repo/reports/semgrep.sarif': sarifLog('Semgrep OSS', [
      ['src/b.py', 5, 'python.eval'],
      ['src/b.py', 80, 'python.old'],
    ]),
    '/repo/reports/golangci.sarif': sarifLog('golangci-lint', [
      ['src/a.go', 11, 'errcheck'],
      ['src/untouched.go', 1, 'errcheck'],
    ]),
  });
  const { spawn } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('README.md\n');
    if (args.includes('--unified=0')) return ok(diff);
    throw new Error(`nao era esperado: ${command}`);
  });
  const out = [];
  const code = runCli(['--sarif', 'reports/semgrep.sarif', '--sarif', 'reports/golangci.sarif', '--json'], {
    spawn,
    root: FAKE_ROOT,
    ...files,
    stdout: (t) => out.push(t),
  });
  assert.equal(code, 0);
  const parsed = JSON.parse(out[0]);
  assert.deepEqual(
    parsed.findings.map((f) => [f.tool, f.file, f.line, f.ruleId]),
    [
      ['Semgrep OSS', 'src/b.py', 5, 'python.eval'],
      ['golangci-lint', 'src/a.go', 11, 'errcheck'],
    ],
  );
  assert.equal(parsed.ignoredOld, 2);
  assert.deepEqual(parsed.tools, [
    { tool: 'sarif:reports/semgrep.sarif', results: 2, status: 'ok' },
    { tool: 'sarif:reports/golangci.sarif', results: 2, status: 'ok' },
  ]);
});

test('runCli maps Windows SARIF uris (file:///C:/... and backslashes) to repo paths and blocks with --strict', () => {
  const root = 'C:\\work\\repo';
  const diff = diffFor('src/a.cs', ['x'], 7);
  const files = fakeFs({
    'C:/work/repo/codeql.sarif': JSON.stringify({
      runs: [
        {
          tool: { driver: { name: 'CodeQL' } },
          results: [
            {
              ruleId: 'cs/sql-injection',
              message: { text: 'SQL montado com entrada' },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: 'file:///C:/work/repo/src/a.cs' },
                    region: { startLine: 7 },
                  },
                },
              ],
            },
            {
              ruleId: 'cs/old',
              message: { text: 'antigo' },
              locations: [
                { physicalLocation: { artifactLocation: { uri: 'src\\a.cs' }, region: { startLine: 1 } } },
              ],
            },
            {
              ruleId: 'cs/file-level',
              message: { text: 'sem linha' },
              locations: [{ physicalLocation: { artifactLocation: { uri: 'src/a.cs' } } }],
            },
          ],
        },
      ],
    }),
  });
  const { spawn } = fakeSpawn((command, args) => ok(args.includes('--unified=0') ? diff : ''));
  const out = [];
  const code = runCli(['--strict', '--sarif=codeql.sarif'], {
    spawn,
    root,
    ...files,
    stdout: (t) => out.push(t),
  });
  assert.equal(code, 1);
  assert.match(out[0], /^ {2}src\/a\.cs:7 \[CodeQL\/cs\/sql-injection\] SQL montado com entrada$/m);
  assert.match(out[0], /Achados antigos ignorados \(fora das linhas novas\): 2/);
  assert.match(out[0], /sarif:codeql\.sarif: 3 result\(s\) lido\(s\)/);
});

test('runCli exits 2 when a --sarif file is missing, is not JSON or is not SARIF', () => {
  const files = fakeFs({ '/repo/bad.sarif': '{nope', '/repo/empty.sarif': '{}' });
  const spawn = fakeSpawn(() => ok('')).spawn;
  /** @type {Array<[string, RegExp]>} */
  const cases = [
    ['missing.sarif', /--sarif missing\.sarif: não deu para ler \(ENOENT\)/],
    ['bad.sarif', /--sarif bad\.sarif: .*JSON/],
    ['empty.sarif', /--sarif empty\.sarif: SARIF sem "runs"/],
  ];
  for (const [file, pattern] of cases) {
    const err = [];
    const code = runCli(['--sarif', file], {
      spawn,
      root: FAKE_ROOT,
      ...files,
      stdout: () => {},
      stderr: (t) => err.push(t),
    });
    assert.equal(code, 2, file);
    assert.match(err[0], pattern);
  }
});

test('runCli --report grava o JSON (com tools) relativo à raiz; --report sem valor é erro de uso', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-newcode-report-'));
  const diff = diffFor('scripts/a.cjs', ['x'], 1);
  const { spawn } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('scripts/a.cjs\n');
    if (args.includes('--unified=0')) return ok(diff);
    const filePath = path.join(root, 'scripts/a.cjs');
    return { status: 1, stdout: JSON.stringify([{ filePath, messages: [msg(1)] }]), stderr: '' };
  });
  const code = runCli(['--report', '.quality-gate/reports/new-code.json'], {
    spawn,
    root,
    stdout: () => {},
    stderr: () => {},
  });
  assert.equal(code, 0);
  const saved = JSON.parse(fs.readFileSync(path.join(root, '.quality-gate/reports/new-code.json'), 'utf8'));
  assert.equal(saved.mode, 'advisory');
  assert.equal(saved.findings.length, 1);
  assert.deepEqual(saved.tools, [{ tool: 'eslint', files: 1, status: 'ok' }]);
  assert.throws(() => parseArgs(['--report']), /--report exige um valor/);
});

test('collectNewCodeFindings pula o eslint ausente (npx ENOENT) com aviso, como o ruff', () => {
  const diff = diffFor('scripts/a.cjs', ['x'], 1);
  const { spawn } = fakeSpawn((command, args) => {
    if (args.includes('--name-only')) return ok('scripts/a.cjs\n');
    if (args.includes('--unified=0')) return ok(diff);
    return { error: new Error('spawn npx ENOENT') };
  });
  const r = collectNewCodeFindings({ root: FAKE_ROOT, base: 'origin/main', spawn, hasEslint: () => false });
  assert.deepEqual(r.tools, [
    {
      tool: 'eslint',
      files: 1,
      status: 'skipped',
      reason: 'eslint não instalado no projeto (npm i -D eslint)',
    },
  ]);
  assert.deepEqual(r.analyzedFiles, []);
  assert.throws(
    () => collectNewCodeFindings({ root: FAKE_ROOT, base: 'origin/main', spawn, hasEslint: () => true }),
    /npx não pôde rodar/,
  );
});
