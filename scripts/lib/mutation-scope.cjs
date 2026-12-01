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

// scripts/x.cjs <-> scripts/x.test.cjs; scripts/lib/y.cjs <-> scripts/lib-y.test.cjs;
// ou o teste cita o módulo entre aspas, relativo a scripts/ ('./lib/y.cjs').
function testCovers(test, file) {
  const rel = file.slice('scripts/'.length);
  const byName = `scripts/${rel.replace(/\.c?js$/, '').replaceAll('/', '-')}.test.cjs`;
  if (test.file === byName) return true;
  return [`'./${rel}'`, `"./${rel}"`].some((needle) => String(test.source).includes(needle));
}

function scopeFromDiff(diffText, testFiles) {
  const mutate = [];
  const tests = new Set();
  const untested = [];
  for (const [file, lines] of parseAddedLines(diffText)) {
    if (!isProduction(file)) continue;
    const added = [...lines].filter(([, content]) => content.trim()).map(([line]) => line);
    if (!added.length) continue;
    const covering = testFiles.filter((test) => testCovers(test, file));
    if (!covering.length) {
      untested.push(file);
      continue;
    }
    for (const [start, end] of addedRanges(added)) mutate.push(`${file}:${start}-${end}`);
    for (const test of covering) tests.add(test.file);
  }
  return { mutate, tests: [...tests].sort(), untested };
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

module.exports = { addedRanges, mutationScope, scopeFromDiff };
