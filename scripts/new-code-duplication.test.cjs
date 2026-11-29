const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  filterClonesToAddedLines,
  parseArgs,
  resolveJscpdBin,
  runCli,
} = require('./new-code-duplication.cjs');

const ROOT = path.resolve(__dirname, '..');

function side(name, start, end) {
  return { name, start, end, startLoc: { line: start, column: 1 }, endLoc: { line: end, column: 1 } };
}

// Formato do relatório JSON do jscpd 5 (reporter "json").
const REPORT = {
  duplicates: [
    {
      format: 'javascript',
      lines: 20,
      tokens: 200,
      firstFile: side('scripts/a.cjs', 10, 29),
      secondFile: side('scripts/b.cjs', 40, 59),
    },
    {
      format: 'javascript',
      lines: 15,
      tokens: 150,
      firstFile: side('./scripts/c.cjs', 1, 15),
      secondFile: side('scripts\\d.cjs', 100, 114),
    },
  ],
  statistics: {},
};

function added(entries) {
  return new Map(entries.map(([file, lines]) => [file, new Map(lines.map((n) => [n, 'x']))]));
}

function diffFor(file, startLine, count) {
  const body = Array.from({ length: count }, (_, i) => `+linha ${i}`).join('\n');
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${startLine - 1},0 +${startLine},${count} @@`,
    body,
  ].join('\n');
}

function collect() {
  const out = [];
  const err = [];
  return { out, err, stdout: (t) => out.push(t), stderr: (t) => err.push(t) };
}

const noPolicy = () => {
  throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
};
const policy = (mode) => () => JSON.stringify({ ci: { newCodeFindings: mode } });

function tmpReport(report) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-dup-'));
  const file = path.join(dir, 'jscpd-report.json');
  fs.writeFileSync(file, JSON.stringify(report));
  return file;
}

function gitOnly(diff) {
  return (command) => {
    if (command === 'git') return { status: 0, stdout: diff, stderr: '' };
    throw new Error(`não devia rodar ${command}`);
  };
}

test('filterClonesToAddedLines keeps only clones whose range crosses an added line', () => {
  const r = filterClonesToAddedLines(REPORT, added([['scripts/b.cjs', [59]]]));
  assert.equal(r.clones.length, 1);
  assert.equal(r.ignoredOld, 1);
  assert.deepEqual(r.clones[0], {
    format: 'javascript',
    lines: 20,
    tokens: 200,
    first: { file: 'scripts/a.cjs', start: 10, end: 29 },
    second: { file: 'scripts/b.cjs', start: 40, end: 59 },
    newLines: 1,
  });
});

test('filterClonesToAddedLines ignores clones on old lines and normalizes jscpd paths', () => {
  assert.equal(filterClonesToAddedLines(REPORT, added([['scripts/a.cjs', [9, 30]]])).clones.length, 0);
  const r = filterClonesToAddedLines(
    REPORT,
    added([
      ['scripts/d.cjs', [100, 101]],
      ['scripts/c.cjs', [15]],
    ]),
  );
  assert.equal(r.clones.length, 1);
  assert.equal(r.clones[0].first.file, 'scripts/c.cjs');
  assert.equal(r.clones[0].second.file, 'scripts/d.cjs');
  assert.equal(r.clones[0].newLines, 3);
});

test('filterClonesToAddedLines falls back to start/end and tolerates a report without duplicates', () => {
  const report = {
    duplicates: [
      {
        lines: 5,
        firstFile: { name: 'x.js', start: 1, end: 5 },
        secondFile: { name: 'y.js', start: 1, end: 5 },
      },
    ],
  };
  assert.equal(filterClonesToAddedLines(report, added([['y.js', [5]]])).clones.length, 1);
  assert.deepEqual(filterClonesToAddedLines({}, added([])), { clones: [], ignoredOld: 0 });
});

test('parseArgs reads flags and rejects bad ones', () => {
  assert.deepEqual(parseArgs([]), { base: 'origin/main', report: null, json: false, strict: false });
  assert.deepEqual(parseArgs(['--base=main', '--report', 'r.json', '--json', '--strict']), {
    base: 'main',
    report: 'r.json',
    json: true,
    strict: true,
  });
  assert.equal(parseArgs(['--report=x.json']).report, 'x.json');
  assert.throws(() => parseArgs(['--report']), /--report exige/);
  assert.throws(() => parseArgs(['--base']), /--base exige/);
  assert.throws(() => parseArgs(['--nope']), /argumento desconhecido/);
});

test('resolveJscpdBin finds the jscpd of this repo and returns null when absent', () => {
  const bin = resolveJscpdBin(ROOT);
  assert.ok(bin && fs.existsSync(bin), `bin do jscpd: ${bin}`);
  assert.equal(resolveJscpdBin(fs.mkdtempSync(path.join(os.tmpdir(), 'qg-nojscpd-'))), null);
});

test('runCli with --report lists new clones and stays advisory by default (exit 0)', () => {
  const io = collect();
  const code = runCli(['--report', tmpReport(REPORT)], {
    root: ROOT,
    spawn: gitOnly(diffFor('scripts/a.cjs', 12, 2)),
    readFile: noPolicy,
    ...io,
  });
  assert.equal(code, 0);
  assert.match(io.out[0], /Clones novos \(envolvendo linhas adicionadas contra origin\/main\): 1/);
  assert.match(io.out[0], /scripts\/a\.cjs:10-29 <-> scripts\/b\.cjs:40-59 \(20 linhas\)/);
  assert.match(io.out[0], /Clones antigos ignorados: 1/);
  assert.match(io.out[0], /Modo advisory/);
});

test('runCli exits 1 when the policy is block and a clone touches new lines', () => {
  const io = collect();
  const code = runCli(['--json', '--report', tmpReport(REPORT)], {
    root: ROOT,
    spawn: gitOnly(diffFor('scripts/a.cjs', 12, 2)),
    readFile: policy('block'),
    ...io,
  });
  assert.equal(code, 1);
  const parsed = JSON.parse(io.out[0]);
  assert.equal(parsed.mode, 'block');
  assert.equal(parsed.clones.length, 1);
  assert.equal(parsed.exitCode, 1);
});

test('runCli exits 0 in block mode when clones only touch old lines', () => {
  const io = collect();
  const code = runCli(['--strict', '--report', tmpReport(REPORT)], {
    root: ROOT,
    spawn: gitOnly(diffFor('scripts/a.cjs', 1, 2)),
    readFile: noPolicy,
    ...io,
  });
  assert.equal(code, 0);
  assert.match(io.out[0], /: 0\n/);
});

test('runCli skips with a warning when jscpd is not installed', () => {
  const io = collect();
  const code = runCli([], {
    root: ROOT,
    spawn: gitOnly(diffFor('scripts/a.cjs', 1, 2)),
    readFile: noPolicy,
    resolveBin: () => null,
    ...io,
  });
  assert.equal(code, 0);
  assert.match(io.err[0], /jscpd não encontrado/);
  assert.match(io.out[0], /pulado/);
});

test('runCli skips jscpd when the PR adds no line', () => {
  const io = collect();
  const code = runCli([], {
    root: ROOT,
    spawn: gitOnly(''),
    readFile: noPolicy,
    resolveBin: () => '/x',
    ...io,
  });
  assert.equal(code, 0);
  assert.match(io.out[0], /Nenhuma linha adicionada/);
});

test('runCli runs jscpd with the JSON reporter and reads its report', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-dup-root-'));
  fs.writeFileSync(path.join(root, '.jscpd.json'), '{}');
  const calls = [];
  const spawn = (command, args) => {
    calls.push({ command, args });
    if (command === 'git') return { status: 0, stdout: diffFor('scripts/b.cjs', 50, 1), stderr: '' };
    const out = args[args.indexOf('--output') + 1];
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'jscpd-report.json'), JSON.stringify(REPORT));
    return { status: 1, stdout: '', stderr: 'too many duplicates' };
  };
  const io = collect();
  const code = runCli(['--strict'], {
    root,
    spawn,
    readFile: noPolicy,
    resolveBin: () => '/bin/jscpd.js',
    ...io,
  });
  assert.equal(code, 1);
  const jscpd = calls.find((c) => c.command === process.execPath);
  assert.ok(jscpd, 'jscpd rodou pelo node atual');
  assert.equal(jscpd.args[0], '/bin/jscpd.js');
  assert.ok(jscpd.args.includes('--config'));
  assert.deepEqual(
    jscpd.args.slice(jscpd.args.indexOf('--reporters'), jscpd.args.indexOf('--reporters') + 2),
    ['--reporters', 'json'],
  );
  assert.match(io.out[0], /scripts\/b\.cjs:40-59/);
});

test('runCli exits 2 when jscpd writes no report, or the report is not JSON', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-dup-root-'));
  const spawn = (command) =>
    command === 'git'
      ? { status: 0, stdout: diffFor('a.js', 1, 1), stderr: '' }
      : { status: 2, stdout: '', stderr: 'jscpd: erro de config' };
  const io = collect();
  assert.equal(runCli([], { root, spawn, readFile: noPolicy, resolveBin: () => '/j', ...io }), 2);
  assert.match(
    io.err[0],
    /new-code-duplication: ERRO — jscpd não gerou relatório \(exit 2\): jscpd: erro de config/,
  );

  const bad = path.join(root, 'bad.json');
  fs.writeFileSync(bad, '{nope');
  const io2 = collect();
  assert.equal(runCli(['--report', bad], { root, spawn, readFile: noPolicy, ...io2 }), 2);
  assert.match(io2.err[0], /relatório do jscpd ilegível/);
});

test('runCli exits 2 with usage on a bad argument and on an invalid policy', () => {
  const io = collect();
  assert.equal(runCli(['--nope'], io), 2);
  assert.match(io.err[0], /Uso:/);
  const io2 = collect();
  assert.equal(runCli([], { root: ROOT, spawn: gitOnly(''), readFile: policy('x'), ...io2 }), 2);
  assert.match(io2.err[0], /ci\.newCodeFindings/);
});

test('runCli runs against the real git repo with no changes and exits 0', () => {
  const io = collect();
  assert.equal(runCli(['--base', 'HEAD'], { root: ROOT, ...io }), 0);
  assert.match(io.out[0], /Nenhuma linha adicionada/);
});
