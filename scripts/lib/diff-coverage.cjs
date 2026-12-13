// diff-coverage.cjs — calcula cobertura sobre linhas alteradas no git diff
const fs = require('node:fs');
const path = require('node:path');

function parseDiffLineNumbers(diffText) {
  const fileChanges = new Map();
  let currentFile = null;
  let currentLineNumber = 0;

  for (const line of String(diffText || '').split(/\r?\n/)) {
    const diffHeader = line.match(/^\+\+\+ b\/(.+)$/);
    if (diffHeader) {
      currentFile = diffHeader[1].replace(/\\/g, '/');
      if (!fileChanges.has(currentFile)) fileChanges.set(currentFile, new Set());
      continue;
    }

    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      currentLineNumber = parseInt(hunk[1], 10);
      continue;
    }

    if (line.startsWith('+') && !line.startsWith('+++')) {
      if (currentFile) fileChanges.get(currentFile).add(currentLineNumber);
      currentLineNumber++;
    } else if (!line.startsWith('-')) {
      currentLineNumber++;
    }
  }

  return fileChanges;
}

function parseLcovCoverageMap(lcovText) {
  const coverageMap = new Map();
  let currentFile = null;

  for (const line of String(lcovText || '').split(/\r?\n/)) {
    if (line.startsWith('SF:')) {
      currentFile = line.slice(3).trim().replace(/\\/g, '/');
      if (!coverageMap.has(currentFile)) coverageMap.set(currentFile, new Map());
      continue;
    }
    if (line.startsWith('DA:')) {
      const [lineNum, hits] = line.slice(3).split(',').map(Number);
      if (currentFile) coverageMap.get(currentFile).set(lineNum, hits);
    }
  }

  return coverageMap;
}

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== '#') return XML_ENTITIES[entity.toLowerCase()] ?? match;
    const code =
      entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return String.fromCodePoint(code);
  });
}

function xmlAttributes(text) {
  const attrs = {};
  for (const match of String(text).matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs[match[1]] = decodeXml(match[2] ?? match[3]);
  }
  return attrs;
}

function slashPath(file) {
  return path.posix.normalize(String(file).trim().replace(/\\/g, '/'));
}

// Lê Cobertura XML (coverage.py/pytest-cov, istanbul "cobertura", etc.) no mesmo formato
// do LCOV: Map<arquivo, Map<linha, hits>>. Com <source>, cada classe gera uma chave
// por source (source/filename); o casamento por limite de diretório resolve caminho
// absoluto do CI e subprojeto. Linha repetida (em <methods> e <lines>) fica com o maior hits.
function parseCoberturaCoverageMap(xmlText) {
  // Repete até estabilizar: um único replace deixaria comentário aninhado ("<!-<!---->-").
  let xml = String(xmlText || '');
  for (let previous; previous !== xml;) {
    previous = xml;
    xml = xml.replace(/<!--[\s\S]*?-->/g, '');
  }
  const sources = [...xml.matchAll(/<source>([\s\S]*?)<\/source>/g)]
    .map((match) => decodeXml(match[1]).trim())
    .filter(Boolean);
  const coverageMap = new Map();

  for (const match of xml.matchAll(/<class\b([^>]*?)(?:\/>|>([\s\S]*?)<\/class>)/g)) {
    const { filename } = xmlAttributes(match[1]);
    if (!filename) continue;
    const isAbsolute = /^(?:[a-z]:)?[\\/]/i.test(filename);
    const keys =
      sources.length && !isAbsolute
        ? sources.map((source) => slashPath(`${source}/${filename}`))
        : [slashPath(filename)];
    for (const key of keys) {
      if (!coverageMap.has(key)) coverageMap.set(key, new Map());
      const hitsMap = coverageMap.get(key);
      for (const line of String(match[2] || '').matchAll(/<line\b([^>]*)>/g)) {
        const { number, hits } = xmlAttributes(line[1]);
        const lineNum = Number(number);
        const count = Number(hits);
        if (!Number.isInteger(lineNum) || !Number.isFinite(count)) continue;
        hitsMap.set(lineNum, Math.max(count, hitsMap.get(lineNum) ?? 0));
      }
    }
  }

  return coverageMap;
}

// Detecta o formato pelo conteúdo. Vazio conta como LCOV vazio (comportamento antigo).
function detectCoverageFormat(text) {
  const body = String(text || '').replace(/^\uFEFF/, '');
  if (body.trim() === '') return 'lcov';
  if (/^\s*</.test(body) && /<coverage\b/.test(body)) return 'cobertura';
  if (/^(?:TN|SF|DA|end_of_record)\b/m.test(body)) return 'lcov';
  return null;
}

/** @returns {{ format: string, map: Map<string, Map<number, number>> }} */
function parseCoverageReport(text, label = 'relatorio de cobertura') {
  const format = detectCoverageFormat(text);
  if (format === 'cobertura') return { format, map: parseCoberturaCoverageMap(text) };
  if (format === 'lcov') return { format, map: parseLcovCoverageMap(text) };
  const error = new Error(
    `formato de cobertura desconhecido em ${label}: esperado LCOV (lcov.info) ou Cobertura XML (coverage.xml)`,
  );
  /** @type {any} */ (error).code = 2;
  throw error;
}

// Soma mapas de cobertura (projeto misto JS + Python); mesma linha fica com o maior hits.
function mergeCoverageMaps(maps) {
  const merged = new Map();
  for (const map of maps) {
    for (const [file, hitsMap] of map.entries()) {
      if (!merged.has(file)) merged.set(file, new Map());
      const target = merged.get(file);
      for (const [lineNum, hits] of hitsMap.entries()) {
        target.set(lineNum, Math.max(hits, target.get(lineNum) ?? 0));
      }
    }
  }
  return merged;
}

function calculateDiffCoverage({ diffText, lcovText, minDiffCoverage = 80 }) {
  const diffMap = parseDiffLineNumbers(diffText);
  const lcovMap = parseLcovCoverageMap(lcovText);

  let totalChangedExecutableLines = 0;
  let coveredChangedLines = 0;
  const details = [];

  for (const [diffFile, changedLines] of diffMap.entries()) {
    // Tenta casar nome de arquivo exato ou sufixo
    let fileCoverage = null;
    for (const [lcovFile, hitsMap] of lcovMap.entries()) {
      if (lcovFile === diffFile || lcovFile.endsWith(diffFile) || diffFile.endsWith(lcovFile)) {
        fileCoverage = hitsMap;
        break;
      }
    }

    if (!fileCoverage) continue;

    for (const lineNum of changedLines) {
      if (fileCoverage.has(lineNum)) {
        totalChangedExecutableLines++;
        const hits = fileCoverage.get(lineNum);
        if (hits > 0) {
          coveredChangedLines++;
        } else {
          details.push({ file: diffFile, line: lineNum, status: 'uncovered' });
        }
      }
    }
  }

  const pct =
    totalChangedExecutableLines === 0
      ? 100
      : Number(((coveredChangedLines / totalChangedExecutableLines) * 100).toFixed(2));

  return {
    pct,
    totalLines: totalChangedExecutableLines,
    coveredLines: coveredChangedLines,
    passed: pct >= minDiffCoverage,
    minDiffCoverage,
    uncovered: details,
  };
}

// Arquivos de código de produção que entram no gate. Testes e artefatos ficam de fora.
const GATED_SOURCE_PATTERN = /\.(?:c|m)?js$|\.(?:ts|tsx|jsx|py)$/;
// .semgrep/ guarda amostras vulneráveis de propósito (fixtures de regra), não código de produção.
const EXCLUDED_PATH_PATTERN =
  /(?:(?:^|\/)(?:node_modules|coverage|dist|build|\.semgrep|\.venv|venv|__pycache__)\/)|(?:\.(?:test|spec)\.[a-zA-Z0-9]+$)/;
// Testes Python (convenções do pytest): test_*.py, *_test.py, conftest.py e tudo sob tests/.
const PYTHON_TEST_PATTERN = /(?:^|\/)(?:tests\/.*|test_[^/]*|[^/]*_test|conftest)\.py$/;

// Arquivo gerado (bundle, código de protobuf etc.) não tem teste próprio: quem cobre é a fonte.
// Convenção do Go e do GitHub Linguist: marcador nas primeiras linhas do arquivo.
const GENERATED_MARKER = /@generated\b|\bDO NOT EDIT\b|\bGERADO\b/;

function isGeneratedFile(absolutePath, fsImpl = require('node:fs')) {
  try {
    // Só as primeiras linhas: um "GERADO" no meio do código não marca o arquivo.
    const head = fsImpl
      .readFileSync(absolutePath, 'utf8')
      .slice(0, 1024)
      .split(/\r?\n/)
      .slice(0, 5)
      .join(' ');
    return GENERATED_MARKER.test(head);
  } catch {
    return false;
  }
}

function isGatedSource(file) {
  return (
    GATED_SOURCE_PATTERN.test(file) && !EXCLUDED_PATH_PATTERN.test(file) && !PYTHON_TEST_PATTERN.test(file)
  );
}

// Como parseDiffLineNumbers, mas guarda também o conteúdo de cada linha adicionada
// para ignorar linhas em branco (que não são executáveis).
function parseAddedLines(diffText) {
  const fileChanges = new Map();
  let currentFile = null;
  let currentLineNumber = 0;

  for (const line of String(diffText || '').split(/\r?\n/)) {
    const diffHeader = line.match(/^\+\+\+ b\/(.+)$/);
    if (diffHeader) {
      currentFile = diffHeader[1].replace(/\\/g, '/');
      if (!fileChanges.has(currentFile)) fileChanges.set(currentFile, new Map());
      continue;
    }

    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      currentLineNumber = parseInt(hunk[1], 10);
      continue;
    }

    if (line.startsWith('+') && !line.startsWith('+++')) {
      if (currentFile) fileChanges.get(currentFile).set(currentLineNumber, line.slice(1));
      currentLineNumber++;
    } else if (!line.startsWith('-')) {
      currentLineNumber++;
    }
  }

  return fileChanges;
}

// Casa caminho do diff com caminho do LCOV por limite de diretório, evitando
// que "x.cjs" case com "scripts/x.cjs" por acidente de sufixo.
function findCoverageForFile(lcovMap, diffFile) {
  for (const [lcovFile, hitsMap] of lcovMap.entries()) {
    if (lcovFile === diffFile || lcovFile.endsWith('/' + diffFile) || diffFile.endsWith('/' + lcovFile)) {
      return hitsMap;
    }
  }
  return null;
}

// Avalia o gate de diff coverage.
// - Linha adicionada em arquivo de produção e executável: precisa de hits > 0.
// - Arquivo de produção alterado que não aparece no LCOV: nenhum teste o carregou,
//   então todas as linhas não em branco adicionadas contam como descobertas.
// coverageMap (opcional) vem de parseCoverageReport/mergeCoverageMaps; sem ele, lê lcovText.
/**
 * @param {{ diffText: string, lcovText?: string, coverageMap?: Map<string, Map<number, number>>,
 *   minDiffCoverage?: number, include?: string[], isGenerated?: (file: string) => boolean }} options
 */
function evaluateDiffCoverage({
  diffText,
  lcovText,
  coverageMap,
  minDiffCoverage = 90,
  include = [],
  isGenerated = () => false,
}) {
  const addedLines = parseAddedLines(diffText);
  const lcovMap = coverageMap || parseLcovCoverageMap(lcovText);

  let totalLines = 0;
  let coveredLines = 0;
  const uncovered = [];
  const untestedFiles = [];
  // Linhas novas por linguagem (JS/TS e Python), para o painel mostrar onde falta teste.
  const byLanguage = {};

  for (const [file, lines] of addedLines.entries()) {
    if (!isGatedSource(file) || isGenerated(file)) continue;
    if (include.length && !include.some((prefix) => file.startsWith(prefix))) continue;
    const lang = file.endsWith('.py') ? 'python' : 'js';
    byLanguage[lang] ||= { totalLines: 0, coveredLines: 0 };
    const before = { total: totalLines, covered: coveredLines };

    const fileCoverage = findCoverageForFile(lcovMap, file);
    if (!fileCoverage) {
      const meaningful = [...lines.entries()].filter(([, content]) => content.trim() !== '');
      if (meaningful.length === 0) continue;
      untestedFiles.push(file);
      totalLines += meaningful.length;
      for (const [lineNum] of meaningful)
        uncovered.push({ file, line: lineNum, status: 'no-coverage-record' });
    } else {
      for (const lineNum of lines.keys()) {
        if (!fileCoverage.has(lineNum)) continue;
        totalLines++;
        if (fileCoverage.get(lineNum) > 0) {
          coveredLines++;
        } else {
          uncovered.push({ file, line: lineNum, status: 'uncovered' });
        }
      }
    }
    byLanguage[lang].totalLines += totalLines - before.total;
    byLanguage[lang].coveredLines += coveredLines - before.covered;
  }
  for (const [lang, stats] of Object.entries(byLanguage)) {
    if (stats.totalLines === 0) delete byLanguage[lang];
    else stats.pct = Number(((stats.coveredLines / stats.totalLines) * 100).toFixed(2));
  }

  const pct = totalLines === 0 ? 100 : Number(((coveredLines / totalLines) * 100).toFixed(2));

  return {
    pct,
    totalLines,
    coveredLines,
    passed: pct >= minDiffCoverage,
    minDiffCoverage,
    untestedFiles,
    uncovered,
    byLanguage,
  };
}

module.exports = {
  calculateDiffCoverage,
  detectCoverageFormat,
  evaluateDiffCoverage,
  isGatedSource,
  isGeneratedFile,
  mergeCoverageMaps,
  parseAddedLines,
  parseCoberturaCoverageMap,
  parseCoverageReport,
  parseDiffLineNumbers,
  parseLcovCoverageMap,
};
