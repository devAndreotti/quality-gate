const assert = require('node:assert/strict');
const test = require('node:test');

const { buildSarif, toSarifUri } = require('./lib/sarif.cjs');

// Esquema mínimo do SARIF 2.1.0 que o upload do GitHub exige (SC-001).
function assertMinimalSarif(log) {
  assert.equal(log.version, '2.1.0');
  assert.match(log.$schema, /sarif-schema-2\.1\.0\.json$/);
  assert.equal(log.runs.length, 1);
  const run = log.runs[0];
  assert.equal(typeof run.tool.driver.name, 'string');
  assert.ok(Array.isArray(run.tool.driver.rules));
  assert.ok(Array.isArray(run.results));
  const ruleIds = new Set(run.tool.driver.rules.map((r) => r.id));
  for (const r of run.results) {
    assert.ok(ruleIds.has(r.ruleId), `ruleId ${r.ruleId} sem rule`);
    assert.ok(['error', 'warning', 'note'].includes(r.level));
    assert.equal(typeof r.message.text, 'string');
    const loc = r.locations[0].physicalLocation;
    assert.equal(typeof loc.artifactLocation.uri, 'string');
    assert.ok(Number.isInteger(loc.region.startLine) && loc.region.startLine >= 1);
  }
}

test('buildSarif monta log 2.1.0 com rules, results e fingerprints', () => {
  const log = buildSarif({
    tool: 'qg-secrets',
    rules: [{ id: 'aws_key', name: 'AWS Access Key ID' }],
    results: [
      {
        ruleId: 'aws_key',
        level: 'error',
        message: 'AWS Access Key ID (valor oculto)',
        uri: 'src\\cfg.js',
        startLine: 3,
        startColumn: 7,
        fingerprint: 'abc',
      },
    ],
  });
  assertMinimalSarif(log);
  const run = log.runs[0];
  assert.equal(run.tool.driver.name, 'qg-secrets');
  assert.equal(run.tool.driver.rules[0].shortDescription.text, 'AWS Access Key ID');
  const [r] = run.results;
  assert.equal(r.locations[0].physicalLocation.artifactLocation.uri, 'src/cfg.js');
  assert.equal(r.locations[0].physicalLocation.region.startColumn, 7);
  assert.deepEqual(r.partialFingerprints, { 'qgFingerprint/v1': 'abc' });
});

test('buildSarif sem achados gera results vazio e válido', () => {
  const log = buildSarif({ tool: 'qg-secrets', rules: [], results: [] });
  assertMinimalSarif(log);
  assert.deepEqual(log.runs[0].results, []);
});

test('buildSarif usa linha 1 quando não há linha e omite coluna e fingerprint ausentes', () => {
  const log = buildSarif({
    tool: 't',
    rules: [{ id: 'r' }],
    results: [{ ruleId: 'r', level: 'warning', message: 'm', uri: 'a.txt' }],
  });
  const [r] = log.runs[0].results;
  assert.deepEqual(r.locations[0].physicalLocation.region, { startLine: 1 });
  assert.equal('partialFingerprints' in r, false);
  assert.equal(log.runs[0].tool.driver.rules[0].shortDescription.text, 'r');
});

test('toSarifUri troca barra invertida e tira ./ do começo', () => {
  assert.equal(toSarifUri('.\\a\\b.js'), 'a/b.js');
  assert.equal(toSarifUri('./x/y'), 'x/y');
});
