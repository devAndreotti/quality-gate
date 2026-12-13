/**
 * secret-rules.cjs — regras de segredo do secret-scan.
 *
 * Padrões inspirados no gitleaks (config/gitleaks.toml), MIT, Zachary Rice.
 * Regex reescritas para o motor do JS; nada do código do gitleaks foi copiado.
 *
 * O id é estável: entra na impressão digital do baseline e no ruleId do SARIF.
 * Nunca renomeie um id; regra nova ganha id novo. Os 13 primeiros são anteriores à frente 009.
 */
const rule = (id, name, regex) => ({ id, name, regex });
// slack_token ganhou (?<!\.) na 009 para não casar dentro do slack_config_token (xoxe.xoxp-…).

const SECRET_PATTERNS = [
  // sk-ant- é da Anthropic (anthropic_api_key): o --verify não pode mandar essa chave para a OpenAI.
  rule('openai_key', 'OpenAI API Key', /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{20,}\b/g),
  rule('github_pat', 'GitHub Personal Access Token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{36,}\b/g),
  rule('private_key', 'Private Key', /-----BEGIN (?:[A-Z0-9_-]+ )?PRIVATE KEY-----/g),
  rule('aws_key', 'AWS Access Key ID', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g),
  rule(
    'jwt_token',
    'JSON Web Token',
    /\beyJ[A-Za-z0-9\-_=]+\.eyJ[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_.+/=]{10,}\b/g,
  ),
  rule(
    'slack_webhook',
    'Slack/Discord Webhook',
    /https:\/\/(?:hooks\.slack\.com|discord(?:app)?\.com\/api\/webhooks)\/[A-Za-z0-9/_.-]+/g,
  ),
  rule('stripe_key', 'Stripe API Key', /\bsk_(?:live|test)_[A-Za-z0-9]{24,}\b/g),
  rule('google_api_key', 'Google API Key', /\bAIza[0-9A-Za-z\-_]{35}\b/g),
  rule('slack_token', 'Slack Token', /(?<!\.)\bxox[baprs]-[A-Za-z0-9-]{10,}/g),
  rule('npm_token', 'npm Access Token', /\bnpm_[A-Za-z0-9]{36}\b/g),
  rule('gitlab_pat', 'GitLab Personal Access Token', /\bglpat-[A-Za-z0-9_-]{20}\b/g),
  rule('pgp_private_key', 'PGP Private Key Block', /-----BEGIN PGP (?:PRIVATE KEY BLOCK)-----/g),
  rule('db_uri_password', 'URI Password', /\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s:/@]+:([^\s@]{4,})@/g),

  // Frente 009.
  rule('github_fine_grained_pat', 'GitHub Fine-grained PAT', /\bgithub_pat_[A-Za-z0-9_]{82}\b/g),
  rule('gitlab_deploy_token', 'GitLab Deploy Token', /\bgldt-[A-Za-z0-9_-]{20}\b/g),
  rule('gitlab_runner_token', 'GitLab Runner Token', /\bglrt-[A-Za-z0-9_-]{20}\b/g),
  rule('gitlab_pipeline_trigger_token', 'GitLab Pipeline Trigger Token', /\bglptt-[0-9a-f]{40}\b/g),
  rule(
    'gitlab_runner_registration_token',
    'GitLab Runner Registration Token',
    /\bGR1348941[A-Za-z0-9_-]{20}\b/g,
  ),
  rule(
    'aws_secret_key',
    'AWS Secret Access Key',
    /aws_?secret_?(?:access_?)?key["']?\s*[:=]\s*["']?[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])/gi,
  ),
  rule('google_oauth_client_secret', 'Google OAuth Client Secret', /\bGOCSPX-[A-Za-z0-9_-]{28}\b/g),
  rule(
    'azure_ad_client_secret',
    'Azure AD Client Secret',
    /(?<![A-Za-z0-9_~.-])[A-Za-z0-9_~.]{3}\dQ~[A-Za-z0-9_~.-]{31,34}(?![A-Za-z0-9_~.-])/g,
  ),
  rule('azure_storage_key', 'Azure Storage Account Key', /\bAccountKey=[A-Za-z0-9+/]{86}==/g),
  rule('slack_app_token', 'Slack App Token', /\bxapp-\d-[A-Za-z0-9]+-\d+-[A-Za-z0-9]{20,}\b/g),
  rule('slack_config_token', 'Slack Configuration Token', /\bxoxe(?:\.xox[bp])?-\d-[A-Za-z0-9]{160,170}\b/g),
  rule('stripe_restricted_key', 'Stripe Restricted Key', /\brk_(?:live|test)_[A-Za-z0-9]{24,}\b/g),
  rule('stripe_webhook_secret', 'Stripe Webhook Secret', /\bwhsec_[A-Za-z0-9+/]{32,}\b/g),
  rule('twilio_api_key', 'Twilio API Key', /\bSK[0-9a-fA-F]{32}\b/g),
  rule('sendgrid_api_key', 'SendGrid API Key', /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g),
  rule('mailgun_api_key', 'Mailgun API Key', /\bkey-[0-9a-f]{32}\b/g),
  rule('mailchimp_api_key', 'Mailchimp API Key', /\b[0-9a-f]{32}-us\d{1,2}\b/g),
  rule('brevo_api_key', 'Brevo (Sendinblue) API Key', /\bxkeysib-[0-9a-f]{64}-[A-Za-z0-9]{16}\b/g),
  rule('anthropic_api_key', 'Anthropic API Key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g),
  rule('huggingface_token', 'Hugging Face Token', /\bhf_[A-Za-z]{34}\b/g),
  rule('groq_api_key', 'Groq API Key', /\bgsk_[A-Za-z0-9]{52}\b/g),
  rule('perplexity_api_key', 'Perplexity API Key', /\bpplx-[A-Za-z0-9]{48}\b/g),
  rule('xai_api_key', 'xAI API Key', /\bxai-[A-Za-z0-9]{80}\b/g),
  rule('replicate_api_token', 'Replicate API Token', /\br8_[A-Za-z0-9]{37}\b/g),
  rule('pypi_token', 'PyPI Upload Token', /\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}\b/g),
  rule('rubygems_api_key', 'RubyGems API Key', /\brubygems_[0-9a-f]{48}\b/g),
  rule('nuget_api_key', 'NuGet API Key', /\boy2[a-z0-9]{43}\b/g),
  rule('dockerhub_pat', 'Docker Hub Access Token', /\bdckr_(?:pat|oat)_[A-Za-z0-9_-]{27,}\b/g),
  rule(
    'discord_bot_token',
    'Discord Bot Token',
    /\b[MN][A-Za-z0-9]{23,25}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,38}\b/g,
  ),
  rule('telegram_bot_token', 'Telegram Bot Token', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g),
  rule('shopify_token', 'Shopify Token', /\bshp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}\b/g),
  rule(
    'square_access_token',
    'Square Access Token',
    /\b(?:EAAA[A-Za-z0-9_-]{60}|sq0atp-[A-Za-z0-9_-]{22})\b/g,
  ),
  rule('square_oauth_secret', 'Square OAuth Secret', /\bsq0csp-[A-Za-z0-9_-]{43}\b/g),
  rule('heroku_api_key', 'Heroku API Key', /\bHRKU-[A-Za-z0-9_-]{60}\b/g),
  rule('digitalocean_token', 'DigitalOcean Token', /\bdo[opr]_v1_[a-f0-9]{64}\b/g),
  rule(
    'cloudflare_api_token',
    'Cloudflare API Token',
    /cloudflare[\w.-]*["']?\s*[:=]\s*["']?[A-Za-z0-9_-]{40}(?![A-Za-z0-9_-])/gi,
  ),
  rule('cloudflare_origin_ca_key', 'Cloudflare Origin CA Key', /\bv1\.0-[a-f0-9]{24}-[a-f0-9]{146}\b/g),
  rule('putty_private_key', 'PuTTY Private Key', /PuTTY-User-Key-File-\d: /g),
  rule('age_secret_key', 'age Secret Key', /\bAGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}\b/g),
  rule('atlassian_api_token', 'Atlassian API Token', /\bATATT3[A-Za-z0-9_\-=]{186}/g),
  rule('bitbucket_app_password', 'Bitbucket App Password', /\bATBB[A-Za-z0-9_=.-]{32}/g),
  rule('linear_api_key', 'Linear API Key', /\blin_api_[A-Za-z0-9]{40}\b/g),
  rule('notion_token', 'Notion Integration Token', /\bntn_[0-9]{11}[A-Za-z0-9]{35}\b/g),
  rule('postman_api_key', 'Postman API Key', /\bPMAK-[a-f0-9]{24}-[a-f0-9]{34}\b/g),
  rule('databricks_token', 'Databricks Token', /\bdapi[a-f0-9]{32}(?:-\d)?\b/g),
  rule('doppler_token', 'Doppler Token', /\bdp\.pt\.[a-z0-9]{43}\b/gi),
  rule('pulumi_token', 'Pulumi Access Token', /\bpul-[a-f0-9]{40}\b/g),
  rule('grafana_cloud_token', 'Grafana Cloud Token', /\bglc_[A-Za-z0-9+/]{32,400}={0,2}/g),
  rule(
    'grafana_service_account_token',
    'Grafana Service Account Token',
    /\bglsa_[A-Za-z0-9]{32}_[A-Fa-f0-9]{8}\b/g,
  ),
  rule('newrelic_user_key', 'New Relic User API Key', /\bNRAK-[A-Z0-9]{27}\b/g),
  rule('sentry_token', 'Sentry Token', /\b(?:sntrys_eyJ[A-Za-z0-9+/=_-]{40,}|sntryu_[a-f0-9]{64})/g),
  rule('vault_token', 'HashiCorp Vault Token', /\bhv[sb]\.[A-Za-z0-9_-]{90,}\b/g),
  rule(
    'terraform_cloud_token',
    'Terraform Cloud Token',
    /\b[A-Za-z0-9]{14}\.atlasv1\.[A-Za-z0-9_\-=]{60,70}/g,
  ),
  rule('flyio_token', 'Fly.io Token', /\bfo1_[A-Za-z0-9_-]{43}\b/g),
  rule('render_api_key', 'Render API Key', /\brnd_[A-Za-z0-9]{32}\b/g),
  rule('supabase_token', 'Supabase Token', /\b(?:sbp_[a-f0-9]{40}|sb_secret_[A-Za-z0-9_-]{31,})\b/g),
  rule('planetscale_token', 'PlanetScale Token', /\bpscale_(?:tkn|pw|oauth)_[A-Za-z0-9_\-.]{32,64}/g),
  rule('alibaba_access_key', 'Alibaba Cloud AccessKey ID', /\bLTAI[A-Za-z0-9]{20}\b/g),
  rule('mapbox_secret_token', 'Mapbox Secret Token', /\bsk\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{22,}\b/g),
  rule(
    'teams_webhook',
    'Microsoft Teams Webhook',
    /https:\/\/[a-z0-9-]+\.webhook\.office\.com\/webhookb2\/[A-Za-z0-9@\-/]+/g,
  ),
];

module.exports = { SECRET_PATTERNS };
