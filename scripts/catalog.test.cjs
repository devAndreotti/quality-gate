const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { SCRIPTS, isExperimental } = require('./lib/catalog.cjs');

test('catálogo classifica todo script de scripts/ (falha com script novo sem classificação)', () => {
  const scripts = fs
    .readdirSync(__dirname)
    .filter((file) => /\.(c?js|mjs)$/.test(file) && !/\.test\./.test(file));
  const missing = scripts.filter((file) => !SCRIPTS[file]);
  assert.deepEqual(missing, [], 'classifique em scripts/lib/catalog.cjs');
  const gone = Object.keys(SCRIPTS).filter((file) => !scripts.includes(file));
  assert.deepEqual(gone, [], 'script removido continua no catálogo');
  for (const [file, kind] of Object.entries(SCRIPTS)) {
    assert.ok(['core', 'experimental'].includes(kind), `${file}: ${kind}`);
  }
});

test('isExperimental cobre os scripts experimentais e os arquivos de apoio deles', () => {
  for (const file of [
    'scripts/ai-evals-gate.cjs',
    'scripts/ast-graph.cjs',
    'scripts/boundary-gate.cjs',
    'scripts/eval-sample.cjs',
    'scripts/lib/ast-parser.cjs',
    'scripts/lib/boundary-rules.cjs',
    '.quality-gate/evals/golden-dataset.json',
  ]) {
    assert.ok(isExperimental(file), file);
  }
  for (const file of ['scripts/qg.cjs', 'scripts/lib/policy.cjs', '.quality-gate/policy.schema.json']) {
    assert.ok(!isExperimental(file), file);
  }
});

test('arquivo de apoio experimental existe e nenhum script core depende de experimental', () => {
  const root = path.resolve(__dirname, '..');
  const { SUPPORT } = require('./lib/catalog.cjs');
  for (const file of SUPPORT) assert.ok(fs.existsSync(path.join(root, file)), file);
  const experimental = [...Object.keys(SCRIPTS).filter((f) => SCRIPTS[f] === 'experimental'), ...SUPPORT];
  for (const [file, kind] of Object.entries(SCRIPTS)) {
    if (kind !== 'core') continue;
    const text = fs.readFileSync(path.join(__dirname, file), 'utf8');
    for (const other of experimental) {
      assert.ok(!text.includes(path.basename(other)), `${file} usa ${other}`);
    }
  }
});
