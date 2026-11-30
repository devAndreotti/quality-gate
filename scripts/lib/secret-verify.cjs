/**
 * secret-verify.cjs — verificação ativa opcional (secret-scan --verify).
 *
 * Pergunta ao próprio provedor, por um endpoint de leitura, se a credencial ainda vale.
 * Implementação original (a ideia vem do trufflehog, que é AGPL: o código dele não foi lido).
 *
 * Regras: a credencial vai só para o provedor dela (sem redirect); timeout de 5 s; sem retry;
 * um pedido por segredo distinto; no máximo `limit` pedidos por execução. O valor do segredo
 * nunca entra no resultado: os motivos são textos fixos, nunca a mensagem de erro do fetch.
 */
const crypto = require('node:crypto');

const VERIFY_TIMEOUT_MS = 5000;
const DEFAULT_VERIFY_LIMIT = 20;
const ACTIVE = 'ativo';
const INACTIVE = 'inativo';
const UNVERIFIED = 'não verificado';

// Outros provedores também usam "sk-": só vai para a OpenAI a chave com marca da OpenAI.
const OPENAI_MARK = /(?:^sk-(?:proj|svcacct|admin)-)|(?:T3BlbkFJ)/;
const SLACK_INACTIVE = new Set([
  'invalid_auth',
  'not_authed',
  'account_inactive',
  'token_revoked',
  'token_expired',
]);

const bearer = (secret) => ({ Authorization: `Bearer ${secret}` });
const github = (secret) => ({
  url: 'https://api.github.com/user',
  init: {
    headers: {
      Authorization: `token ${secret}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'qg-secrets',
    },
  },
});

// id da regra -> pedido. null = formato ambíguo (não envia).
const VERIFIERS = {
  github_pat: github,
  github_fine_grained_pat: github,
  slack_token: (secret) => ({
    url: 'https://slack.com/api/auth.test',
    init: { method: 'POST', headers: bearer(secret) },
    slack: true,
  }),
  stripe_key: (secret) => ({
    url: 'https://api.stripe.com/v1/balance',
    init: { headers: { Authorization: `Basic ${Buffer.from(`${secret}:`).toString('base64')}` } },
  }),
  openai_key: (secret) =>
    OPENAI_MARK.test(secret)
      ? { url: 'https://api.openai.com/v1/models', init: { headers: bearer(secret) } }
      : null,
  npm_token: (secret) => ({ url: 'https://registry.npmjs.org/-/whoami', init: { headers: bearer(secret) } }),
};

function requestFor(id, secret) {
  const build = VERIFIERS[id];
  if (!build) return { skip: 'sem verificador' };
  return build(secret) || { skip: 'formato ambíguo' };
}

async function send(req, fetchImpl, timeoutMs) {
  let res;
  // Timer comum (com ref), não AbortSignal.timeout: aquele não segura o event loop e o
  // processo pode sair antes do timeout disparar.
  const controller = new globalThis.AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    res = await fetchImpl(req.url, { ...req.init, redirect: 'error', signal: controller.signal });
  } catch (err) {
    const timedOut = controller.signal.aborted || (err && err.name === 'TimeoutError');
    return { status: UNVERIFIED, reason: timedOut ? 'timeout' : 'rede' };
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) return { status: INACTIVE };
  if (res.status < 200 || res.status >= 300) return { status: UNVERIFIED, reason: `HTTP ${res.status}` };
  if (!req.slack) return { status: ACTIVE };
  // O Slack responde 200 também para token ruim; o veredito está no corpo.
  let body;
  try {
    body = await res.json();
  } catch {
    return { status: UNVERIFIED, reason: 'resposta inválida' };
  }
  if (body && body.ok === true) return { status: ACTIVE };
  if (body && SLACK_INACTIVE.has(body.error)) return { status: INACTIVE };
  return { status: UNVERIFIED, reason: 'resposta do slack' };
}

/**
 * Anota cada achado que tem `secret` com `verification` (ativo | inativo | não verificado),
 * `verificationReason` quando não verificado e, se ativo, `severity: critical` e "revogue agora".
 * @param {Array<any>} findings
 * @param {{ fetch?: Function, limit?: number, timeoutMs?: number }} [options]
 */
async function verifyFindings(findings, options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  const limit = options.limit ?? DEFAULT_VERIFY_LIMIT;
  const timeoutMs = options.timeoutMs ?? VERIFY_TIMEOUT_MS;
  const cache = new Map();
  let requests = 0;
  // ponytail: pedidos em série (no pior caso limit × 5 s); paralelizar se o limite crescer.
  for (const f of findings) {
    if (typeof f.secret !== 'string') continue;
    const key = crypto.createHash('sha256').update(`${f.id}\0${f.secret}`).digest('hex');
    if (!cache.has(key)) {
      const req = requestFor(f.id, f.secret);
      let outcome;
      if (req.skip) outcome = { status: UNVERIFIED, reason: req.skip };
      else if (requests >= limit) outcome = { status: UNVERIFIED, reason: 'limite de pedidos' };
      else {
        requests++;
        outcome = await send(req, fetchImpl, timeoutMs);
      }
      cache.set(key, outcome);
    }
    const outcome = cache.get(key);
    f.verification = outcome.status;
    if (outcome.reason) f.verificationReason = outcome.reason;
    if (outcome.status === ACTIVE) {
      f.severity = 'critical';
      f.recommendation = 'revogue agora';
    }
  }
  return { requests };
}

module.exports = {
  ACTIVE,
  DEFAULT_VERIFY_LIMIT,
  INACTIVE,
  UNVERIFIED,
  VERIFIERS,
  VERIFY_TIMEOUT_MS,
  verifyFindings,
};
