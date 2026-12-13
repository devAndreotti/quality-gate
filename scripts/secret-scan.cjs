#!/usr/bin/env node
/**
 * secret-scan.cjs — verificador estatico nativo de credenciais e segredos.
 */
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { buildSarif, writeJson, writeSarif } = require('./lib/sarif.cjs');
const { ACTIVE, INACTIVE, UNVERIFIED, verifyFindings } = require('./lib/secret-verify.cjs');

const { SECRET_PATTERNS } = require('./lib/secret-rules.cjs');

const IGNORED_DIRS = new Set(['node_modules', '.git', 'coverage', 'dist', 'build', '.venv', '.pytest_cache']);
const PLACEHOLDER_PATTERN = /(?:YOUR_|DUMMY|EXAMPLE|TEST_|FAKE|XXXXX|<token>|\b0{10,}\b)/i;
// Prefixo de chave Stripe (sk_test_) contém "TEST_" e não deve tornar a chave um placeholder.
const PROVIDER_PREFIX = /^(?:sk|rk)_(?:live|test)_/;
// SS-5: marcador só vale como comentário no fim da linha (não dentro de string literal).
const SUPPRESS_PATTERN = /(?:\/\/|#|\/\*)\s*(?:nosecret|NOSONAR)\b\s*(?:\*\/)?\s*$/;
// qg:allow [motivo]: mesmo cuidado do SS-5; motivo sem aspas, então "... // qg:allow" dentro de string não vale.
const ALLOW_PATTERN = /(?:\/\/|#|\/\*|<!--)\s*qg:allow\b[^"'`]*$/;
// Entropia: atribuição a nome suspeito com valor entre aspas (ideia do gitleaks, implementação própria).
const ENTROPY_ASSIGNMENT =
  /[\w.-]*(?:secret|token|key|password|passwd|pwd|senha)[\w.-]*["']?\s*[:=]\s*["'`]([A-Za-z0-9+/=_-]{20,200})["'`]/gi;
const ENTROPY_MIN_BITS = 4.0;
const ENTROPY_MAX_LINE = 1000;
const BASE64_TOKEN = /[A-Za-z0-9+/]{24,}={0,2}/g;
const NOT_SECRET_VALUE = [
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, // UUID
  /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})$/i, // md5, sha1/commit, sha256
  /^sha(?:1|256|384|512)-/, // integrity de lockfile
];
const LOCKFILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'Cargo.lock',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'composer.lock',
  'Gemfile.lock',
  'go.sum',
]);
const BASELINE_FILE = path.join('.quality-gate', 'secrets-baseline.json');
// SS-4: arquivos acima deste limite são pulados e registrados como skipped.
const MAX_FILE_BYTES = 2 * 1024 * 1024;
// --history: teto da lista de achados no resultado (o total continua exato) e de linhas impressas.
const HISTORY_MAX_FINDINGS = 500;
const TEXT_MAX_FINDINGS = 100;
const HISTORY_MAX_BUFFER = 256 * 1024 * 1024;
// Cabeçalho "commit <sha>" do git log; dentro de hunk toda linha começa com +, - , espaço ou \.
const COMMIT_HEADER = /^commit ([0-9a-f]{40}|[0-9a-f]{64})\b/;

// Exclusão só por padrão explícito (--ignore). Test/spec/fixtures NÃO são isentos:
// segredos reais costumam vazar justamente nesses arquivos.
function shouldIgnore(filePath, customPatterns = []) {
  if (!filePath) return false;
  const normalized = filePath.replace(/\\/g, '/');
  for (const pat of customPatterns) {
    if (typeof pat === 'string' && normalized.includes(pat)) return true;
    if (pat instanceof RegExp && pat.test(normalized)) return true;
  }
  return false;
}

function isPlaceholder(value) {
  return PLACEHOLDER_PATTERN.test(value);
}

function shannonEntropy(value) {
  const counts = new Map();
  for (const ch of value) counts.set(ch, (counts.get(ch) || 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / value.length) * Math.log2(n / value.length);
  return bits;
}

// Hash da linha normalizada: entra na impressão digital sem carregar o texto (nem o segredo).
function hashLine(line) {
  return crypto.createHash('sha256').update(line.trim().replace(/\s+/g, ' ')).digest('hex');
}

function matchKnownPatterns(text) {
  const matches = [];
  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    let match;
    while ((match = pattern.regex.exec(text)) !== null) {
      if (isPlaceholder(match[0].replace(PROVIDER_PREFIX, ''))) continue;
      matches.push({ pattern, index: match.index, end: match.index + match[0].length });
    }
  }
  return matches;
}

function isHighEntropyValue(value) {
  if (NOT_SECRET_VALUE.some((re) => re.test(value)) || isPlaceholder(value)) return false;
  return /[A-Za-z]/.test(value) && /\d/.test(value) && shannonEntropy(value) >= ENTROPY_MIN_BITS;
}

// US4: achados advisory. Pula o trecho que já casou com uma regra conhecida.
function scanEntropyAndBase64(line, known) {
  const found = [];
  const overlaps = (start, end) => known.some((k) => start < k.end && end > k.index);
  let match;
  ENTROPY_ASSIGNMENT.lastIndex = 0;
  while ((match = ENTROPY_ASSIGNMENT.exec(line)) !== null) {
    const value = match[1];
    const start = match.index + match[0].lastIndexOf(value);
    if (overlaps(start, start + value.length) || !isHighEntropyValue(value)) continue;
    found.push({ id: 'high-entropy', name: 'Alta entropia', column: start + 1 });
  }
  BASE64_TOKEN.lastIndex = 0;
  while ((match = BASE64_TOKEN.exec(line)) !== null) {
    if (overlaps(match.index, match.index + match[0].length)) continue;
    const decoded = Buffer.from(match[0], 'base64').toString('latin1');
    if (!/^[\x20-\x7e]+$/.test(decoded)) continue;
    for (const hit of matchKnownPatterns(decoded)) {
      found.push({ id: hit.pattern.id, name: hit.pattern.name, column: match.index + 1, encoding: 'base64' });
    }
  }
  return found;
}

// options.file: caminho (lockfile não passa pela entropia); options.entropy === false desliga entropia e base64.
function scanText(text, options = {}) {
  const findings = [];
  const lines = String(text || '').split(/\r?\n/);
  const entropyOn =
    options.entropy !== false && !(options.file && LOCKFILES.has(path.basename(String(options.file))));

  for (let lineNum = 1; lineNum <= lines.length; lineNum++) {
    const line = lines[lineNum - 1];
    if (SUPPRESS_PATTERN.test(line) || ALLOW_PATTERN.test(line)) continue;

    const known = matchKnownPatterns(line);
    // captureSecret (só o --verify): o valor fica no achado até o fechamento, que apaga antes de qualquer saída.
    const lineFindings = known.map((k) => ({
      id: k.pattern.id,
      name: k.pattern.name,
      column: k.index + 1,
      severity: 'error',
      ...(options.captureSecret && { secret: line.slice(k.index, k.end) }),
    }));
    if (entropyOn && line.length <= ENTROPY_MAX_LINE) {
      for (const f of scanEntropyAndBase64(line, known)) lineFindings.push({ ...f, severity: 'warning' });
    }
    if (lineFindings.length === 0) continue;
    const lineHash = hashLine(line);
    // SS-7: preview nunca expõe caracteres do segredo.
    for (const f of lineFindings) findings.push({ ...f, line: lineNum, preview: '[valor oculto]', lineHash });
  }

  return findings;
}

function scanFile(filePath, skipped = null, scanOptions = {}) {
  if (!fs.existsSync(filePath)) return [];
  const stat = fs.statSync(filePath);
  if (stat.size > MAX_FILE_BYTES) {
    // SS-4: arquivo grande não é escaneado, mas precisa aparecer no resultado.
    if (skipped) skipped.push({ file: filePath, reason: 'tamanho > 2MB' });
    return [];
  }
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const findings = scanText(content, {
      file: filePath,
      entropy: scanOptions.entropy,
      captureSecret: scanOptions.captureSecret,
    });
    return findings.map((f) => ({ ...f, file: filePath }));
  } catch {
    return []; // ignora binarios
  }
}

function scanDirectory(dir = process.cwd(), results = [], options = {}) {
  const ignorePatterns = options.ignore || [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue; // .git já está em IGNORED_DIRS; dotfiles são escaneados
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanDirectory(fullPath, results, options);
    } else {
      if (shouldIgnore(fullPath, ignorePatterns)) continue;
      const findings = scanFile(fullPath, options.skipped, options);
      results.push(...findings);
    }
  }
  return results;
}

// Ver SS-2: staged (git diff --cached) + untracked (git ls-files --others).
// Falha de git propaga erro: nunca vira lista vazia com status PASSED.
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

// SS-8: git cota caminhos com espaços/unicode/aspas: "b/caf\\303\\251 \\"x\\".txt".
// Remove aspas e desescapa sequências comuns; octais viram bytes UTF-8.
function unquoteGitPath(raw) {
  let value = raw.replace(/\t$/, '');
  if (!(value.length >= 2 && value.startsWith('"') && value.endsWith('"'))) return value;
  const body = value.slice(1, -1);
  const bytes = [];
  const simple = { '\\': 0x5c, '"': 0x22, t: 0x09, n: 0x0a, r: 0x0d };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch !== '\\') {
      bytes.push(...Buffer.from(ch, 'utf8'));
      continue;
    }
    const octal = body.slice(i + 1, i + 4);
    if (/^[0-7]{3}$/.test(octal)) {
      bytes.push(parseInt(octal, 8));
      i += 3;
    } else if (body[i + 1] in simple) {
      bytes.push(simple[body[i + 1]]);
      i += 1;
    } else {
      bytes.push(0x5c);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function headerPath(raw) {
  const unquoted = unquoteGitPath(raw);
  if (unquoted === '/dev/null') return null;
  return unquoted.startsWith('b/') ? unquoted.slice(2) : unquoted;
}

function scanUnifiedDiff(diff, ignorePatterns = [], scanOptions = {}) {
  const findings = [];
  let currentFile = null;
  let currentLine = 0;
  let inPreamble = false;
  let currentCommit = null;

  for (const line of diff.split(/\r?\n/)) {
    // Saída de "git log -p": cada commit começa com "commit <sha>" (só existe no --history).
    const commitMatch = line.match(COMMIT_HEADER);
    if (commitMatch) {
      currentCommit = commitMatch[1];
      currentFile = null;
      inPreamble = false;
      continue;
    }
    // Cabeçalhos só existem no preâmbulo de cada arquivo (entre "diff --git" e "@@").
    // Dentro de hunk, uma linha adicionada "++x" é conteúdo e deve ser escaneada.
    if (line.startsWith('diff --git ')) {
      inPreamble = true;
      continue;
    }
    if (line.startsWith('@@')) inPreamble = false;
    if (inPreamble && line.startsWith('+++ ')) {
      currentFile = headerPath(line.slice(4));
      continue;
    }
    if (currentFile && shouldIgnore(currentFile, ignorePatterns)) {
      continue;
    }
    const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (hunkMatch) {
      currentLine = parseInt(hunkMatch[1], 10);
      continue;
    }
    if (line.startsWith('+')) {
      const text = line.slice(1);
      const lineFindings = scanText(text, {
        file: currentFile,
        entropy: scanOptions.entropy,
        captureSecret: scanOptions.captureSecret,
      });
      for (const f of lineFindings) {
        findings.push({
          ...f,
          file: currentFile,
          line: currentLine,
          ...(currentCommit && { commit: currentCommit }),
        });
      }
      currentLine++;
    } else if (!line.startsWith('-') && !line.startsWith('\\')) {
      currentLine++;
    }
  }
  return findings;
}

function scanGitDiff(cwd = process.cwd(), execFileSync = childProcess.execFileSync, options = {}) {
  const ignorePatterns = options.ignore || [];
  const runGit = (args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: GIT_MAX_BUFFER,
    });

  const staged = runGit(['diff', '--cached', '--no-color', '--no-ext-diff']);
  const findings = scanUnifiedDiff(staged, ignorePatterns, options);

  const untracked = runGit(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  for (const relPath of untracked) {
    if (shouldIgnore(relPath, ignorePatterns)) continue;
    const fileFindings = scanFile(path.join(cwd, relPath), options.skipped, options);
    for (const f of fileFindings) findings.push({ ...f, file: relPath });
  }
  return findings;
}

// --history: varre as linhas adicionadas de todos os commits (git log -p --all).
// Argumentos vão como array (sem shell). Blobs binarios saem como "Binary files ... differ",
// sem linhas "+", entao nao sao escaneados. Falha de git propaga erro.
// --diff-merges=first-parent: sem isso, git log -p não mostra diff de merge e um segredo
// introduzido na resolução de conflito passaria em silêncio.
function scanGitHistory(cwd = process.cwd(), execFileSync = childProcess.execFileSync, options = {}) {
  // Clone raso veria só a ponta e passaria em silêncio: falha fechada.
  const shallow = String(
    execFileSync('git', ['rev-parse', '--is-shallow-repository'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  ).trim();
  if (shallow === 'true') {
    throw new Error('historico raso (shallow clone): use fetch-depth: 0 para varrer o historico completo');
  }
  const log = execFileSync(
    'git',
    [
      'log',
      '-p',
      '--all',
      '--diff-merges=first-parent',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--no-show-signature',
    ],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: HISTORY_MAX_BUFFER,
    },
  );
  return scanUnifiedDiff(log, options.ignore || [], options);
}

// Allowlist do histórico: exceções EXATAS (commit + arquivo + linha + regra), porque o histórico é imutável.
// Um segredo novo, mesmo do mesmo tipo e arquivo, tem outro commit ou outra linha e continua falhando.
// Formato: [{ "commit": "<sha>", "file": "<caminho>", "line": <n>, "id": "<regra>", "motivo": "<texto>" }]
function loadHistoryAllowlist(allowPath) {
  if (!fs.existsSync(allowPath)) return [];
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(allowPath, 'utf8'));
  } catch (err) {
    throw new Error(`allowlist do historico invalida (${allowPath}): ${err.message}`);
  }
  if (!Array.isArray(entries)) throw new Error(`allowlist do historico deve ser um array (${allowPath})`);
  for (const e of entries) {
    if (
      !e ||
      !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(e.commit || '') ||
      typeof e.file !== 'string' ||
      !Number.isInteger(e.line) ||
      typeof e.id !== 'string'
    ) {
      throw new Error(`entrada invalida na allowlist do historico (${allowPath}): ${JSON.stringify(e)}`);
    }
  }
  return entries;
}

function applyHistoryAllowlist(findings, allowlist) {
  const key = (x) => `${x.commit}\u0000${x.file}\u0000${x.line}\u0000${x.id}`;
  const allowKeys = new Set(allowlist.map(key));
  const used = new Set();
  const allowed = [];
  const kept = [];
  for (const f of findings) {
    const k = key(f);
    if (allowKeys.has(k)) {
      used.add(k);
      allowed.push(f);
    } else kept.push(f);
  }
  const unusedAllowed = allowlist.filter((e) => !used.has(key(e)));
  return { findings: kept, allowed, unusedAllowed };
}

// Baseline (US1): achados aceitos por impressão digital. A impressão é
// sha256(versão, regra, arquivo relativo, hash da linha normalizada): sem número de linha
// (mover a linha não reabre o achado) e sem o valor em claro.
function relativeFile(root, file) {
  file = String(file || '');
  const rel = path.isAbsolute(file) ? path.relative(root, file) : file;
  return rel.replace(/\\/g, '/');
}

function fingerprintOf(finding, root) {
  return crypto
    .createHash('sha256')
    .update(['qg-secret/v1', finding.id, relativeFile(root, finding.file), finding.lineHash].join('\0'))
    .digest('hex')
    .slice(0, 32);
}

function loadBaseline(baselinePath) {
  if (!fs.existsSync(baselinePath)) return null;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  } catch (err) {
    throw new Error(`baseline de segredos invalido (${baselinePath}): ${err.message}`);
  }
  const valid =
    data &&
    data.version === 1 &&
    Array.isArray(data.findings) &&
    data.findings.every((e) => e && /^[0-9a-f]{32}$/.test(e.fingerprint || ''));
  if (!valid) {
    throw new Error(
      `baseline de segredos invalido (${baselinePath}): esperado { version: 1, findings: [{ fingerprint, id, file }] }`,
    );
  }
  return data.findings;
}

function writeBaseline(baselinePath, findings) {
  // ponytail: conjunto de impressões; a mesma linha duplicada no mesmo arquivo conta como um achado.
  const byFp = new Map(
    findings.map((f) => [f.fingerprint, { fingerprint: f.fingerprint, id: f.id, file: f.relFile }]),
  );
  const entries = [...byFp.values()].sort((a, b) => a.file.localeCompare(b.file) || a.id.localeCompare(b.id));
  fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
  fs.writeFileSync(baselinePath, `${JSON.stringify({ version: 1, findings: entries }, null, 2)}\n`);
  return entries.length;
}

// Texto da verificação (--verify) no SARIF e na saída de texto. Nunca carrega o segredo.
function verificationNote(f) {
  if (!f.verification) return '';
  if (f.severity === 'critical') return ' [ATIVO: revogue agora]';
  return ` [${f.verification}${f.verificationReason ? `: ${f.verificationReason}` : ''}]`;
}

function sarifFor(findings) {
  const rules = new Map();
  for (const f of findings) rules.set(f.id, { id: f.id, name: f.name });
  return buildSarif({
    tool: 'qg-secrets',
    rules: [...rules.values()],
    results: findings.map((f) => ({
      ruleId: f.id,
      level: f.severity === 'warning' ? 'warning' : 'error',
      message: `${f.name}${f.encoding ? ' (base64)' : ''}: ${f.preview}${verificationNote(f)}`,
      uri: f.relFile,
      startLine: f.line,
      startColumn: f.column,
      fingerprint: f.fingerprint,
    })),
  });
}

function parseLimit(raw, args) {
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 1) return n;
  args.usageError = `--verify-limit precisa de um inteiro >= 1 (recebido: ${raw})`;
  return undefined;
}

const HELP = `Uso: node scripts/secret-scan.cjs [--all|--diff|--history] [opções]

  --all                 varre a árvore (padrão)
  --diff                só o que está em stage e os arquivos novos
  --history             linhas adicionadas em todo o histórico do git
  --json                saída em JSON
  --report <arquivo>    grava o mesmo JSON num arquivo (o qg usa .quality-gate/reports/secrets.json)
  --sarif <arquivo>     grava SARIF (qg-secrets)
  --baseline <arquivo>  baseline (padrão .quality-gate/secrets-baseline.json)
  --update-baseline     aceita os achados atuais (só com --all)
  --ignore <padrão>     pula caminhos que contêm o padrão
  --verify              pergunta ao provedor se cada credencial achada ainda vale
                        (GitHub, Slack, Stripe, OpenAI e npm; o resto fica "não verificado")
  --verify-limit <n>    no máximo n pedidos por execução (padrão 20)

Atenção: --verify manda a credencial achada para o provedor dela (api.github.com,
slack.com, api.stripe.com, api.openai.com, registry.npmjs.org), e para nenhum outro lugar.
É opcional e nunca roda no CI gerado. Um pedido por segredo distinto, timeout de 5 s,
sem retry. O valor nunca é impresso nem gravado. Credencial ativa vira severidade
crítica: revogue agora.`;

function parseArgs(argv = process.argv.slice(2)) {
  const args = { mode: 'all', root: process.cwd(), json: false, ignore: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--update-baseline') args.updateBaseline = true;
    else if (arg === '--baseline') args.baselinePath = argv[++i];
    else if (arg.startsWith('--baseline=')) args.baselinePath = arg.slice('--baseline='.length);
    else if (arg === '--sarif') args.sarif = argv[++i];
    else if (arg.startsWith('--sarif=')) args.sarif = arg.slice('--sarif='.length);
    else if (arg === '--diff') args.mode = 'diff';
    else if (arg === '--all') args.mode = 'all';
    else if (arg === '--history') args.mode = 'history';
    else if (arg === '--json') args.json = true;
    else if (arg === '--report') args.report = argv[++i];
    else if (arg === '--root' || arg === '--project') args.root = argv[++i];
    else if (arg.startsWith('--root=')) args.root = arg.slice('--root='.length);
    else if (arg.startsWith('--project=')) args.root = arg.slice('--project='.length);
    else if (arg === '--ignore') args.ignore.push(argv[++i]);
    else if (arg.startsWith('--ignore=')) args.ignore.push(arg.slice('--ignore='.length));
    else if (arg === '--verify') args.verify = true;
    else if (arg === '--verify-limit') args.verifyLimit = parseLimit(argv[++i], args);
    else if (arg.startsWith('--verify-limit=')) {
      args.verifyLimit = parseLimit(arg.slice('--verify-limit='.length), args);
    } else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

// Coleta: varre, aplica allowlist do histórico e separa o que o baseline já aceita.
// Retorna { result } em erro de uso/ambiente; o fechamento (finishScan) monta o resto.
function collectScan(options) {
  const root = path.resolve(options.root || process.cwd());
  const mode = options.mode || 'all';
  const skipped = [];
  const scanOptions = { ...options, skipped, entropy: options.entropy ?? readEntropyPolicy(root) };
  const baselinePath = path.resolve(root, options.baselinePath || BASELINE_FILE);
  let findings;
  let allowed = [];
  let unusedAllowed = [];
  let baseline = null;
  try {
    if (options.updateBaseline && mode !== 'all') {
      throw new Error('--update-baseline so funciona com --all (o baseline cobre a arvore inteira)');
    }
    if (!options.updateBaseline) baseline = loadBaseline(baselinePath);
    const execFileSync = options.execFileSync || childProcess.execFileSync;
    if (mode === 'diff') findings = scanGitDiff(root, execFileSync, scanOptions);
    else if (mode === 'history') {
      const allowPath =
        options.historyAllowPath || path.join(root, '.quality-gate', 'secret-history-allow.json');
      const applied = applyHistoryAllowlist(
        scanGitHistory(root, execFileSync, scanOptions),
        loadHistoryAllowlist(allowPath),
      );
      findings = applied.findings;
      allowed = applied.allowed;
      unusedAllowed = applied.unusedAllowed;
    } else findings = scanDirectory(root, [], scanOptions);
  } catch (err) {
    const message = String((err && err.message) || err).split(/\r?\n/)[0];
    return {
      result: {
        status: 'error',
        mode,
        root,
        findingsCount: 0,
        findings: [],
        skippedCount: 0,
        skipped: [],
        error: message,
      },
    };
  }
  for (const f of findings) {
    f.relFile = relativeFile(root, f.file);
    f.fingerprint = fingerprintOf(f, root);
  }
  const accepted = new Set((baseline || []).map((e) => e.fingerprint));
  const pending = findings.filter((f) => !accepted.has(f.fingerprint));
  return { root, mode, skipped, baselinePath, baseline, findings, pending, allowed, unusedAllowed };
}

function finishScan(state, options) {
  const { root, mode, skipped, baselinePath, baseline, allowed, unusedAllowed, pending } = state;
  // O segredo capturado pelo --verify nunca sai daqui: some antes do baseline, do SARIF e do retorno.
  for (const f of [...state.findings, ...allowed]) delete f.secret;
  if (options.updateBaseline) {
    const baselineCount = writeBaseline(baselinePath, state.findings);
    return {
      status: 'baseline-updated',
      mode,
      root,
      baselinePath,
      baselineCount,
      findingsCount: 0,
      findings: [],
      skippedCount: skipped.length,
      skipped,
    };
  }
  const seen = new Set(state.findings.map((f) => f.fingerprint));
  // Obsoleto só no --all: --diff e --history veem uma fatia, não a árvore inteira.
  const baselineObsolete = mode === 'all' ? (baseline || []).filter((e) => !seen.has(e.fingerprint)) : [];
  const baselineAcceptedCount = state.findings.length - pending.length;
  if (options.sarif) writeSarif(options.sarif, sarifFor(pending));
  const warnings = pending.filter((f) => f.severity === 'warning');
  let findings = pending.filter((f) => f.severity !== 'warning');
  let status = 'passed';
  if (findings.length > 0) status = 'failed';
  else if (warnings.length > 0) status = 'passed-with-warnings';
  else if (skipped.length > 0) status = 'passed-with-skips';
  // Limite de saída: o total é exato; a lista é cortada no histórico (JSON e texto).
  const findingsCount = findings.length;
  const findingsTruncated = mode === 'history' && findingsCount > HISTORY_MAX_FINDINGS;
  if (findingsTruncated) findings = findings.slice(0, HISTORY_MAX_FINDINGS);
  return {
    status,
    mode,
    root,
    findingsCount,
    findingsTruncated,
    findings,
    warningsCount: warnings.length,
    warnings: warnings.slice(0, HISTORY_MAX_FINDINGS),
    baselineAcceptedCount,
    baselineObsolete,
    allowedCount: allowed.length,
    allowed,
    unusedAllowed,
    skippedCount: skipped.length,
    skipped,
    rulesCount: SECRET_PATTERNS.length,
  };
}

// Contagem do --verify por resultado (ativo, inativo, não verificado), para o texto e o painel.
function countVerification(findings) {
  const counts = { [ACTIVE]: 0, [INACTIVE]: 0, [UNVERIFIED]: 0 };
  for (const f of findings) if (f.verification in counts) counts[f.verification] += 1;
  return counts;
}

function runSecretScan(options = {}) {
  const state = collectScan(options);
  return state.result || finishScan(state, options);
}

// --verify: consulta o provedor de cada achado pendente (não os aceitos pelo baseline nem os avisos).
async function runSecretScanAsync(options = {}) {
  if (!options.verify || options.updateBaseline) return runSecretScan(options);
  const state = collectScan({ ...options, captureSecret: true });
  if (state.result) return state.result;
  let verified;
  try {
    verified = await verifyFindings(
      state.pending.filter((f) => f.severity !== 'warning'),
      { fetch: options.fetch, limit: options.verifyLimit, timeoutMs: options.verifyTimeoutMs },
    );
  } finally {
    for (const f of [...state.findings, ...state.allowed]) delete f.secret;
  }
  return {
    ...finishScan(state, options),
    verifyRequests: verified.requests,
    verification: countVerification(state.pending),
  };
}

// policy.secretScan.entropy === false desliga entropia e base64. Policy ilegível: deixa ligado
// (quem valida a policy é o lib/policy.cjs, não o scanner).
function readEntropyPolicy(root) {
  try {
    const policy = JSON.parse(fs.readFileSync(path.join(root, '.quality-gate', 'policy.json'), 'utf8'));
    return policy?.secretScan?.entropy !== false;
  } catch {
    return true;
  }
}

function verificationText(v) {
  return `${v[ACTIVE] || 0} ativo · ${v[INACTIVE] || 0} inativo · ${v[UNVERIFIED] || 0} não verificado`;
}

// Devolve o código de saída. io.log e io.fetch são injetáveis (testes).
async function main(argv = process.argv.slice(2), io = {}) {
  const log = io.log || console.log;
  const args = parseArgs(argv);
  if (args.help) {
    log(HELP);
    return 0;
  }
  if (args.usageError) {
    log(`erro: ${args.usageError}`);
    return 2;
  }
  const result = args.verify ? await runSecretScanAsync({ ...args, fetch: io.fetch }) : runSecretScan(args);
  if (args.report) writeJson(args.report, result);
  if (args.json) {
    log(JSON.stringify(result, null, 2));
  } else {
    const rules = result.rulesCount ? ` · ${result.rulesCount} regras` : '';
    log(`\nSecret Scan (${result.mode}): ${result.status.toUpperCase()}${rules}`);
    if (result.status === 'error') log(`  erro: ${result.error}`);
    if (result.status === 'baseline-updated') {
      log(`  ✅ baseline gravado: ${result.baselineCount} achado(s) em ${result.baselinePath}`);
    }
    const where = (f) =>
      `${f.relFile || f.file}:${f.line}${f.commit ? ` commit ${f.commit.slice(0, 12)}` : ''}${f.encoding ? ' (base64)' : ''}`;
    for (const f of result.findings.slice(0, TEXT_MAX_FINDINGS)) {
      log(`  ❌ ${f.name} em ${where(f)} (${f.preview})${verificationNote(f)}`);
    }
    for (const f of (result.warnings || []).slice(0, TEXT_MAX_FINDINGS)) {
      log(`  ⚠️  ${f.name} em ${where(f)} (${f.preview}, advisory)`);
    }
    if (result.baselineAcceptedCount) {
      log(`  ℹ️  ${result.baselineAcceptedCount} aceito(s) pelo baseline`);
    }
    for (const e of result.baselineObsolete || []) {
      log(`  ⚠️  obsoleto no baseline: ${e.file} ${e.id} (rode --all --update-baseline)`);
    }
    if (result.findingsCount > TEXT_MAX_FINDINGS) {
      log(
        `  ... mais ${result.findingsCount - TEXT_MAX_FINDINGS} achado(s) omitido(s) na saída (use --json)`,
      );
    }
    for (const s of result.skipped) {
      log(`  ⚠️  nao escaneado: ${s.file} (${s.reason})`);
    }
    if (result.allowedCount)
      log(`  ℹ️  ${result.allowedCount} achado(s) do historico cobertos pela allowlist`);
    for (const u of result.unusedAllowed || []) {
      log(
        `  ⚠️  entrada da allowlist sem achado correspondente (remover): ${u.commit.slice(0, 12)} ${u.file}:${u.line} ${u.id}`,
      );
    }
  }
  if (result.verifyRequests !== undefined) {
    log(`  ℹ️  --verify: ${result.verifyRequests} pedido(s) aos provedores`);
    const v = result.verification || {};
    log(`  ${v[ACTIVE] ? '❌' : 'ℹ️ '} --verify: ${verificationText(v)}`);
  }
  if (result.status === 'error') return 2;
  return result.status === 'failed' ? 1 : 0;
}

if (require.main === module) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error && error.message ? error.message : error);
      process.exitCode = 2;
    },
  );
}

module.exports = {
  HISTORY_MAX_FINDINGS,
  SECRET_PATTERNS,
  isPlaceholder,
  main,
  parseArgs,
  runSecretScan,
  runSecretScanAsync,
  scanDirectory,
  scanFile,
  scanGitDiff,
  scanGitHistory,
  scanText,
  scanUnifiedDiff,
  shannonEntropy,
  shouldIgnore,
};
