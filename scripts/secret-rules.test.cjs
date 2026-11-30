const assert = require('node:assert/strict');
const test = require('node:test');

const { SECRET_PATTERNS } = require('./lib/secret-rules.cjs');
const { scanText } = require('./secret-scan.cjs');

// Tokens sintéticos montados em tempo de execução: o arquivo não guarda nenhum literal que o
// próprio scanner acusaria. Gerador determinístico (Park-Miller) para o teste ser estável.
const AN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const HEX = '0123456789abcdef';
const LOW = 'abcdefghijklmnopqrstuvwxyz0123456789';
const UP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const DIG = '0123456789';
const BECH = 'QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L';
let seed = 7;
function r(charset, n) {
  let out = '';
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    out += charset[(seed >> 8) % charset.length];
  }
  return out;
}
const j = (...parts) => parts.join('');

// [id, positivo, falso positivo comum]. Sem falso positivo explícito: o positivo cortado ao meio.
/** @type {Array<[string, () => string, (string | (() => string))?]>} */
const CASES = [
  ['openai_key', () => j('sk-', 'proj-', r(AN, 48)), 'pip install sk-learn'],
  ['github_pat', () => j('ghp', '_', r(AN, 36)), () => j('ghp', '_', r(AN, 20))],
  ['private_key', () => j('-----BEGIN ', 'RSA PRIVATE KEY-----'), j('-----BEGIN ', 'PUBLIC KEY-----')],
  ['aws_key', () => j('AK', 'IA', r(UP, 16)), () => j('AK', 'IA', r('abcdefghijklmnop', 16))],
  [
    'jwt_token',
    () => j('ey', 'J', r(AN, 20), '.ey', 'J', r(AN, 30), '.', r(AN, 30)),
    () => j('ey', 'J', r(AN, 40)),
  ],
  [
    'slack_webhook',
    () => j('https://hooks.', 'slack.com/services/T', r(UP, 8), '/B', r(UP, 8), '/', r(AN, 24)),
    'https://api.slack.com/apps',
  ],
  ['stripe_key', () => j('sk_', 'live_', r(AN, 24)), () => j('sk_', 'live_', r(AN, 10))],
  ['google_api_key', () => j('AI', 'za', r(AN, 35)), () => j('AI', 'za', r(AN, 10))],
  ['slack_token', () => j('xo', 'xb-', r(DIG, 12), '-', r(AN, 24)), 'hugs and xoxo-forever'],
  ['npm_token', () => j('np', 'm_', r(AN, 36)), 'npm_config_registry_url_for_the_ci_runner'],
  ['gitlab_pat', () => j('gl', 'pat-', r(AN, 20)), () => j('gl', 'pat-', r(AN, 8))],
  [
    'pgp_private_key',
    () => j('-----BEGIN PGP ', 'PRIVATE KEY BLOCK-----'),
    j('-----BEGIN PGP ', 'PUBLIC KEY BLOCK-----'),
  ],
  ['db_uri_password', () => j('postgres://app:', r(AN, 12), '@db.local/app'), 'postgres://app@db.local/app'],
  ['github_fine_grained_pat', () => j('github', '_pat_', r(AN, 82)), () => j('github', '_pat_', r(AN, 30))],
  ['gitlab_deploy_token', () => j('gl', 'dt-', r(AN, 20))],
  ['gitlab_runner_token', () => j('gl', 'rt-', r(AN, 20))],
  [
    'gitlab_pipeline_trigger_token',
    () => j('gl', 'ptt-', r(HEX, 40)),
    () => j('gl', 'ptt-', r('ghijklmnop', 40)),
  ],
  ['gitlab_runner_registration_token', () => j('GR13', '48941', r(AN, 20))],
  [
    'aws_secret_key',
    () => j('AWS_SECRET', '_ACCESS_KEY="', r(AN, 40), '"'),
    () => j('aws_secret', '_access_key = os.environ["AWS_SECRET_ACCESS_KEY"]'),
  ],
  ['google_oauth_client_secret', () => j('GOC', 'SPX-', r(AN, 28))],
  ['azure_ad_client_secret', () => j(r(AN, 3), '8Q', '~', r(AN, 34)), 'path/~/a8Q~b'],
  [
    'azure_storage_key',
    () => j('Account', 'Key=', r(AN, 86), '=='),
    'AccountKey=;EndpointSuffix=core.windows.net',
  ],
  ['slack_app_token', () => j('xa', 'pp-1-', r(UP, 11), '-', r(DIG, 13), '-', r(LOW, 64))],
  ['slack_config_token', () => j('xo', 'xe.xoxp-1-', r(AN, 163))],
  ['stripe_restricted_key', () => j('rk_', 'live_', r(AN, 24))],
  ['stripe_webhook_secret', () => j('wh', 'sec_', r(AN, 32))],
  ['twilio_api_key', () => j('S', 'K', r(HEX, 32)), () => j('S', 'K', r(HEX, 16))],
  ['sendgrid_api_key', () => j('S', 'G.', r(AN, 22), '.', r(AN, 43))],
  ['mailgun_api_key', () => j('ke', 'y-', r(HEX, 32)), 'key-value store'],
  ['mailchimp_api_key', () => j(r(HEX, 32), '-us', '14'), () => j(r(HEX, 32), '-user')],
  ['brevo_api_key', () => j('xkey', 'sib-', r(HEX, 64), '-', r(AN, 16))],
  ['anthropic_api_key', () => j('sk-', 'ant-api03-', r(AN, 93)), () => j('sk-', 'ant-', r(AN, 8))],
  ['huggingface_token', () => j('h', 'f_', r(ALPHA, 34)), 'def hf_hub_download(repo):'],
  ['groq_api_key', () => j('gs', 'k_', r(AN, 52))],
  ['perplexity_api_key', () => j('pp', 'lx-', r(AN, 48))],
  ['xai_api_key', () => j('xa', 'i-', r(AN, 80)), 'xai-sdk'],
  ['replicate_api_token', () => j('r', '8_', r(AN, 37))],
  ['pypi_token', () => j('pypi-', 'AgEIcHlwaS5vcmc', r(AN, 60)), 'pypi-simple-index'],
  ['rubygems_api_key', () => j('ruby', 'gems_', r(HEX, 48))],
  ['nuget_api_key', () => j('o', 'y2', r(LOW, 43))],
  ['dockerhub_pat', () => j('dc', 'kr_pat_', r(AN, 27))],
  ['discord_bot_token', () => j('M', r(AN, 23), '.', r(AN, 6), '.', r(AN, 27)), 'Math.random.toFixed'],
  ['telegram_bot_token', () => j(r(DIG, 10), ':A', 'A', r(AN, 33)), 'agenda 12:30 AA reunião'],
  ['shopify_token', () => j('sh', 'pat_', r(HEX, 32))],
  ['square_access_token', () => j('EA', 'AA', r(AN, 60))],
  ['square_oauth_secret', () => j('sq0', 'csp-', r(AN, 43))],
  ['heroku_api_key', () => j('HR', 'KU-', r(AN, 60))],
  ['digitalocean_token', () => j('do', 'p_v1_', r(HEX, 64))],
  [
    'cloudflare_api_token',
    () => j('CLOUDFLARE', '_API_TOKEN=', r(AN, 40)),
    'CLOUDFLARE_API_TOKEN=${{ secrets.CLOUDFLARE_API_TOKEN }}',
  ],
  ['cloudflare_origin_ca_key', () => j('v1', '.0-', r(HEX, 24), '-', r(HEX, 146)), 'v1.0-beta'],
  ['putty_private_key', () => j('PuTTY-User', '-Key-File-3: ssh-ed25519'), 'PuTTY-User-Key-File'],
  ['age_secret_key', () => j('AGE-SECRET', '-KEY-1', r(BECH, 58))],
  ['atlassian_api_token', () => j('ATA', 'TT3', r(AN, 186))],
  ['bitbucket_app_password', () => j('AT', 'BB', r(AN, 32))],
  ['linear_api_key', () => j('lin', '_api_', r(AN, 40))],
  ['notion_token', () => j('nt', 'n_', r(DIG, 11), r(AN, 35))],
  ['postman_api_key', () => j('PM', 'AK-', r(HEX, 24), '-', r(HEX, 34))],
  ['databricks_token', () => j('da', 'pi', r(HEX, 32)), 'dapi_version'],
  ['doppler_token', () => j('dp', '.pt.', r(LOW, 43))],
  ['pulumi_token', () => j('pu', 'l-', r(HEX, 40))],
  ['grafana_cloud_token', () => j('gl', 'c_', r(AN, 40))],
  ['grafana_service_account_token', () => j('gl', 'sa_', r(AN, 32), '_', r(HEX, 8))],
  ['newrelic_user_key', () => j('NR', 'AK-', r(UP, 27))],
  ['sentry_token', () => j('sntr', 'yu_', r(HEX, 64))],
  ['vault_token', () => j('hv', 's.', r(AN, 95))],
  ['terraform_cloud_token', () => j(r(AN, 14), '.atlas', 'v1.', r(AN, 64))],
  ['flyio_token', () => j('f', 'o1_', r(AN, 43))],
  ['render_api_key', () => j('rn', 'd_', r(AN, 32))],
  ['supabase_token', () => j('sb', 'p_', r(HEX, 40))],
  ['planetscale_token', () => j('pscale', '_tkn_', r(AN, 43))],
  ['alibaba_access_key', () => j('LT', 'AI', r(AN, 20))],
  ['mapbox_secret_token', () => j('s', 'k.ey', 'J', r(AN, 20), '.', r(AN, 22)), 'mask.eyJson'],
  [
    'teams_webhook',
    () => j('https://acme.', 'webhook.office.com/webhookb2/', r(HEX, 8), '-', r(HEX, 4), '@', r(HEX, 8)),
    'https://outlook.office.com/mail',
  ],
];

const errorIds = (text) =>
  scanText(text, { entropy: false })
    .filter((f) => f.severity === 'error')
    .map((f) => f.id);

test('catálogo tem entre 60 e 80 regras, ids únicos e estáveis', () => {
  const ids = SECRET_PATTERNS.map((p) => p.id);
  assert.ok(ids.length >= 60 && ids.length <= 80, `${ids.length} regras`);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z0-9_]+$/);
  // Ids anteriores à frente 009: baseline e SARIF dependem deles.
  for (const id of [
    'openai_key',
    'github_pat',
    'private_key',
    'aws_key',
    'jwt_token',
    'slack_webhook',
    'stripe_key',
    'google_api_key',
    'slack_token',
    'npm_token',
    'gitlab_pat',
    'pgp_private_key',
    'db_uri_password',
  ]) {
    assert.ok(ids.includes(id), id);
  }
});

test('toda regra tem caso de teste', () => {
  assert.deepEqual(
    SECRET_PATTERNS.map((p) => p.id).filter((id) => !CASES.some(([caseId]) => caseId === id)),
    [],
  );
});

for (const [id, positive, falsePositive] of CASES) {
  test(`regra ${id}: positivo gera só ela; falso positivo comum não`, () => {
    const ok = positive();
    assert.deepEqual(errorIds(`const v = "${ok}";`), [id], ok.slice(0, 12));
    let fp;
    if (typeof falsePositive === 'function') fp = falsePositive();
    else if (typeof falsePositive === 'string') fp = falsePositive;
    else fp = ok.slice(0, Math.ceil(ok.length / 2));
    assert.ok(!errorIds(`const v = "${fp}";`).includes(id), fp);
  });
}

test('chave sk-ant- é anthropic_api_key, não openai_key', () => {
  assert.deepEqual(errorIds(j('sk-', 'ant-', r(AN, 40))), ['anthropic_api_key']);
});
