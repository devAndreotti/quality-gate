/**
 * sarif.cjs — SARIF 2.1.0 mínimo aceito pelo upload de code scanning do GitHub.
 * Usado pelo secret-scan (qg-secrets) e pelo ratchet (qg-ratchet), que escrevem SARIF,
 * e pelo new-code-findings (qg newcode), que lê o SARIF de outras ferramentas.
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

// Grava JSON indentado criando a pasta (SARIF e os relatórios --report das ferramentas).
function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`);
}
const writeSarif = writeJson;

// Último resultado de cada ferramenta (--report), lido pelo painel, pelo TUI e pelo HTML.
const TOOL_REPORTS = {
  diff: 'diff-coverage.json',
  newcode: 'new-code.json',
  secrets: 'secrets.json',
  rules: 'pr-rules.json',
  testfirst: 'test-first.json',
  red: 'red-check.json',
};

function toolReportPath(root, key) {
  return path.join(root, '.quality-gate', 'reports', TOOL_REPORTS[key]);
}

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

// artifactLocation.uri -> caminho com "/". Aceita relativo, file:///C:/..., file:///home/... e "\".
// Não tira a raiz do repo (quem chama sabe qual é). uriBaseId não é resolvido: uri relativa já é
// relativa à raiz no Semgrep, no CodeQL e no golangci-lint.
function sarifUriToPath(uri) {
  let p = String(uri || '').replace(/\\/g, '/');
  if (/^file:/i.test(p)) {
    p = p.replace(/^file:(?:\/\/[^/]*)?/i, '');
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
  }
  return safeDecode(p);
}

// Achados de um log SARIF 2.1.0: um item por result com local físico. Sem startLine, line fica
// undefined (o chamador decide o que fazer). Result sem local nenhum é descartado.
/**
 * @param {any} log
 * @returns {Array<{ tool: string, file: string, line: number|undefined, column: number|undefined,
 *   ruleId: string|null, message: string }>}
 */
function readSarifFindings(log) {
  if (!log || !Array.isArray(log.runs)) throw new Error('SARIF sem "runs" (esperado SARIF 2.1.0)');
  const items = [];
  for (const run of log.runs) {
    const tool = run?.tool?.driver?.name || 'sarif';
    for (const result of run?.results || []) {
      const location = result?.locations?.[0]?.physicalLocation;
      const uri = location?.artifactLocation?.uri;
      if (!uri) continue;
      items.push({
        tool,
        file: sarifUriToPath(uri),
        line: location.region?.startLine,
        column: location.region?.startColumn,
        ruleId: result.ruleId ?? result.rule?.id ?? null,
        message: result.message?.text ?? '',
      });
    }
  }
  return items;
}

module.exports = {
  TOOL_REPORTS,
  buildSarif,
  readSarifFindings,
  sarifUriToPath,
  toSarifUri,
  toolReportPath,
  writeJson,
  writeSarif,
};
