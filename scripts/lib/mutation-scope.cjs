// Escopo da mutação no código novo deste repo (spec 013): faixas de linhas adicionadas nos
// scripts de produção e os testes que exercitam esses arquivos. Lido pelo stryker.pilot.config.mjs
// quando QG_MUTATION_BASE está definido (job mutation do quality-extras.yml).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { parseAddedLines } = require('./diff-coverage.cjs');

const PRODUCTION = /^scripts\/(?:[^/]+\/)*[^/]+\.c?js$/;
const isProduction = (file) => PRODUCTION.test(file) && !/\.(?:test|spec)\.[^/]+$/.test(file);

function addedRanges(lines) {
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  const ranges = [];
  for (const line of sorted) {
    const last = ranges.at(-1);
    if (last && line === last[1] + 1) last[1] = line;
    else ranges.push([line, line]);
  }
  return ranges;
}

// O teste de mesmo nome (scripts/x.cjs <-> scripts/x.test.cjs; scripts/lib/y.cjs <->
// scripts/lib-y.test.cjs); sem ele, os que citam o módulo entre aspas ('./lib/y.cjs').
// *.e2e.test.cjs nunca: lento demais para rodar a cada mutante.
function testsFor(file, testFiles) {
  const rel = file.slice('scripts/'.length);
  const usable = testFiles.filter((test) => !test.file.endsWith('.e2e.test.cjs'));
  const byName = `scripts/${rel.replace(/\.c?js$/, '').replaceAll('/', '-')}.test.cjs`;
  if (usable.some((test) => test.file === byName)) return [byName];
  const needles = [`'./${rel}'`, `"./${rel}"`];
  return usable
    .filter((test) => needles.some((needle) => String(test.source).includes(needle)))
    .map((test) => test.file);
}

function scopeFromDiff(diffText, testFiles) {
  const groups = [];
  const untested = [];
  for (const [file, lines] of parseAddedLines(diffText)) {
    if (!isProduction(file)) continue;
    const added = [...lines].filter(([, content]) => content.trim()).map(([line]) => line);
    if (!added.length) continue;
    const tests = testsFor(file, testFiles).sort();
    if (!tests.length) {
      untested.push(file);
      continue;
    }
    const mutate = addedRanges(added).map(([start, end]) => `${file}:${start}-${end}`);
    groups.push({ file, mutate, tests });
  }
  return {
    mutate: groups.flatMap((group) => group.mutate),
    tests: [...new Set(groups.flatMap((group) => group.tests))].sort(),
    untested,
    groups,
  };
}

// Um relatório do Stryker por grupo -> um só, para o mutation-gate (files de todos).
function mergeReports(reports) {
  const [first = {}] = reports;
  return { ...first, files: Object.assign({}, ...reports.map((report) => report.files || {})) };
}

// node scripts/lib/mutation-scope.cjs --merge <dir>: junta <dir>/group-*.json em <dir>/mutation.json.
function mergeDir(dir) {
  const reports = fs
    .readdirSync(dir)
    .filter((name) => /^group-\d+\.json$/.test(name))
    .sort()
    .map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
  fs.writeFileSync(path.join(dir, 'mutation.json'), `${JSON.stringify(mergeReports(reports))}\n`);
  return reports.length;
}

function mutationScope({ root, base }) {
  const git = (args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const diff = git(['diff', '--unified=0', '--no-renames', `${base}...HEAD`]);
  const testFiles = git(['ls-files', 'scripts/*.test.cjs'])
    .split(/\r?\n/)
    .filter(Boolean)
    .map((file) => ({ file, source: fs.readFileSync(path.join(root, file), 'utf8') }));
  return scopeFromDiff(diff, testFiles);
}

if (require.main === module) {
  const [flag, dir] = process.argv.slice(2);
  if (flag === '--merge' && dir) {
    console.log(`mutation-scope: ${mergeDir(dir)} relatório(s) em ${path.join(dir, 'mutation.json')}`);
  } else {
    console.error('Uso: node scripts/lib/mutation-scope.cjs --merge <pasta>');
    process.exitCode = 2;
  }
}

module.exports = { addedRanges, mergeReports, mutationScope, scopeFromDiff };
