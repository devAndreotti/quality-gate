# Mudanças de documentação da frente 009 (para o integrador)

## CHANGELOG.md — em `## Unreleased`

```md
- Secret scan: 73 rules (was 13), now in `scripts/lib/secret-rules.cjs`: GitHub fine-grained PATs, GitLab deploy/runner/trigger tokens, AWS secret keys, Google OAuth client secrets, Azure AD client secrets and storage keys, Slack app/config tokens, Stripe restricted keys and webhook secrets, Twilio, SendGrid, Mailgun, Mailchimp, Brevo, Anthropic, Hugging Face, Groq, Perplexity, xAI, Replicate, PyPI, RubyGems, NuGet, Docker Hub, Discord, Telegram, Shopify, Square, Heroku, DigitalOcean, Cloudflare, PuTTY and age keys, Atlassian, Bitbucket, Linear, Notion, Postman, Databricks, Doppler, Pulumi, Grafana, New Relic, Sentry, Vault, Terraform Cloud, Fly.io, Render, Supabase, PlanetScale, Alibaba, Mapbox and Teams webhooks. Rule patterns are inspired by gitleaks (MIT, Zachary Rice). Existing rule ids are unchanged, so baselines and SARIF keep working. Keys starting with `sk-ant-` are now reported as `anthropic_api_key` instead of `openai_key` (a baselined Anthropic key shows up once as new + stale: run `--update-baseline`).
- Secret scan: `--verify` (opt-in, never in the generated CI) asks the provider whether each pending credential is still live, through a read-only endpoint: GitHub (`/user`), Slack (`auth.test`), Stripe (`/v1/balance`), OpenAI (`/v1/models`) and npm (`/-/whoami`). Each finding gets `verification: ativo | inativo | não verificado`; a live one becomes `severity: critical` with "revogue agora". One request per distinct secret, 5 s timeout, no retry, at most `--verify-limit` (default 20) requests. The credential is sent only to its own provider (redirects refused) and is never printed or written: text, JSON, SARIF and baseline stay masked.
```

## README.md — na seção de segredos

```md
### Segredos: regras e verificação ativa

- O scan tem 73 regras dos provedores mais comuns (GitHub, GitLab, AWS, GCP, Azure, Slack, Stripe, OpenAI, Anthropic, Hugging Face, npm, PyPI, Docker Hub, chaves privadas e outras). Os padrões das regras são inspirados no [gitleaks](https://github.com/gitleaks/gitleaks) (MIT, Zachary Rice).
- `qg secrets --verify` pergunta ao provedor se cada credencial achada ainda vale (GitHub, Slack, Stripe, OpenAI e npm) e marca o achado como `ativo`, `inativo` ou `não verificado`. Ativo vira severidade crítica: revogue agora. **Atenção:** `--verify` manda a credencial para o provedor dela, e para nenhum outro lugar. É opcional, nunca roda no CI gerado, faz um pedido por segredo distinto (timeout de 5 s, sem retry, no máximo `--verify-limit`, padrão 20) e nunca imprime nem grava o valor.
```

## README.en.md — na seção de segredos

```md
### Secrets: rules and live verification

- The scan ships 73 rules for the most common providers (GitHub, GitLab, AWS, GCP, Azure, Slack, Stripe, OpenAI, Anthropic, Hugging Face, npm, PyPI, Docker Hub, private keys and more). Rule patterns are inspired by [gitleaks](https://github.com/gitleaks/gitleaks) (MIT, Zachary Rice).
- `qg secrets --verify` asks the provider whether each credential found is still live (GitHub, Slack, Stripe, OpenAI and npm) and marks the finding `ativo` (live), `inativo` (revoked) or `não verificado` (unverified). A live one becomes critical: revoke it now. **Warning:** `--verify` sends the credential to its own provider, and nowhere else. It is opt-in, never runs in the generated CI, makes one request per distinct secret (5 s timeout, no retry, at most `--verify-limit`, default 20) and never prints or stores the value.
```

## Atribuição

`scripts/lib/secret-rules.cjs` já tem no topo: "Padrões inspirados no gitleaks (config/gitleaks.toml),
MIT, Zachary Rice." Se o README tiver seção de créditos/terceiros, acrescentar a mesma linha. O
trufflehog (AGPL) não foi lido: só a ideia da verificação ativa; a implementação é original.
