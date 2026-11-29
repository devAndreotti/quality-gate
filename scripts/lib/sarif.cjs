/**
 * sarif.cjs — SARIF 2.1.0 mínimo aceito pelo upload de code scanning do GitHub.
 * Usado pelo secret-scan (qg-secrets) e pelo ratchet (qg-ratchet).
 */
const fs = require('node:fs');
const path = require('node:path');

const SARIF_SCHEMA =
  'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json';
const INFORMATION_URI = 'https://github.com/devAndreotti/quality-gate';

// URI relativo à raiz do repo, sempre com "/" (o Windows entrega "\").
function toSarifUri(filePath) {
  return String(filePath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

/**
 * @param {{ tool: string, rules: Array<{id: string, name?: string}>, results: Array<{
 *   ruleId: string, level: string, message: string, uri: string,
 *   startLine?: number, startColumn?: number, fingerprint?: string }> }} input
 */
function buildSarif({ tool, rules, results }) {
  return {
    $schema: SARIF_SCHEMA,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: tool,
            informationUri: INFORMATION_URI,
            rules: rules.map((rule) => ({
              id: rule.id,
              name: rule.name || rule.id,
              shortDescription: { text: rule.name || rule.id },
            })),
          },
        },
        results: results.map((r) => {
          const region = { startLine: r.startLine || 1 };
          if (r.startColumn) region.startColumn = r.startColumn;
          return {
            ruleId: r.ruleId,
            level: r.level,
            message: { text: r.message },
            locations: [{ physicalLocation: { artifactLocation: { uri: toSarifUri(r.uri) }, region } }],
            ...(r.fingerprint && { partialFingerprints: { 'qgFingerprint/v1': r.fingerprint } }),
          };
        }),
      },
    ],
  };
}

function writeSarif(filePath, log) {
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(log, null, 2)}\n`);
}

module.exports = { buildSarif, toSarifUri, writeSarif };
