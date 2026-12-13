# Implementation Plan: Mais regras de segredo e verificação ativa opcional

**Branch**: `feat/gaps-g34` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

## Summary

As regras saem do `secret-scan.cjs` para `scripts/lib/secret-rules.cjs` (13 atuais com o mesmo id,
mais cerca de 60 novas, padrões inspirados no gitleaks, MIT). A verificação ativa fica em
`scripts/lib/secret-verify.cjs`, escrita do zero (o trufflehog é AGPL e não foi aberto). O
`runSecretScan` se divide em coleta e fechamento; `runSecretScanAsync` verifica entre os dois.

## Decisões

| Tema | Decisão |
|---|---|
| Ids | Os 13 ids ficam. `openai_key` deixa de casar `sk-ant-` (vira `anthropic_api_key`), porque o `--verify` mandaria a chave da Anthropic para a OpenAI |
| Sobreposição | Teste garante que cada exemplo positivo gera exatamente um achado: regras novas não se sobrepõem |
| Segredo em memória | `scanText` só guarda o valor com `captureSecret` (interno, ligado pelo `--verify`). O fechamento apaga o campo de todos os achados antes do SARIF e do retorno |
| Pedidos | Um por segredo distinto (cache por sha256), no máximo `--verify-limit` (padrão 20), timeout de 5 s com `AbortSignal.timeout`, sem retry |
| Estados | 2xx = `ativo` (Slack: `ok: true`); 401 = `inativo` (Slack: `invalid_auth`, `not_authed`, `account_inactive`, `token_revoked`); resto = `não verificado` com motivo fixo (nunca a mensagem do erro) |
| Severidade | Ativo = `severity: critical`, `recommendation: "revogue agora"`; SARIF `error` com "ATIVO: revogue agora" na mensagem |
| OpenAI | Só envia chave com marca de OpenAI; o resto fica `não verificado (formato ambíguo)` |
| CI | Nenhum template, workflow ou hook usa `--verify` (teste lê os arquivos) |

## Constitution Check

- I (PC = CI): `--verify` é opt-in; sem ele, nada muda. OK.
- II (ratchet): ids estáveis, baseline vale como antes. Regra nova pode acusar fixture antiga: o baseline aceita. OK.
- III: `fetch` e `AbortSignal` são do Node 22; nenhuma dependência. Trufflehog (AGPL) não foi lido. Padrões do gitleaks com atribuição. OK.
- IV: ajuda no `qg help secrets` (via integrador) e `--help` no script; textos em pt-BR. OK.
- V: o segredo nunca é gravado nem impresso. OK.

## Project Structure

```text
scripts/lib/secret-rules.cjs        # novo: regras
scripts/lib/secret-verify.cjs       # novo: verificadores
scripts/secret-scan.cjs             # usa as regras; --verify, --verify-limit, --help
scripts/secret-rules.test.cjs       # novo: um teste por regra
scripts/secret-verify.test.cjs      # novo: fetch injetado
```
