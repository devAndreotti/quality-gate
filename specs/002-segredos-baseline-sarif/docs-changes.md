# Mudanças de documentação da frente 002 (para o integrador)

## CHANGELOG.md — em `## Unreleased`

```md
- Secret scan: accepted findings live in `.quality-gate/secrets-baseline.json` (one fingerprint per finding: rule + file + hash of the normalized line, never the secret). `--all --update-baseline` (or `qg secrets --update-baseline`) writes it; the scan then fails only on new findings, reports "N accepted by the baseline" and flags stale entries. Moving a line keeps it accepted. A corrupt baseline exits 2.
- Secret scan: a `qg:allow [reason]` comment at the end of a line (`//`, `#`, `/*`, `<!--`) ignores that line in `--all`, `--diff` and `--history`.
- SARIF 2.1.0 output: `secret-scan.cjs --sarif <file>` (`qg-secrets`, masked values, `partialFingerprints` equal to the baseline fingerprint) and `quality-gate.js check --sarif <file>` (`qg-ratchet`, one result per regressed metric). The gate workflows and the installed workflow template upload them with `github/codeql-action/upload-sarif` pinned by SHA, with `continue-on-error` so repos without code scanning are not broken.
- Secret scan: high-entropy values assigned to suspicious names (`secret`, `token`, `key`, `password`, `senha`…) and known tokens encoded in base64 are reported as advisory warnings (`passed-with-warnings`, exit 0). UUIDs, hex hashes, `sha*-` integrity values, lockfiles and lines over 1000 characters are skipped. `policy.secretScan.entropy: false` turns both off.
```

## README.md — na seção de segredos (ou junto do `qg secrets`)

```md
### Segredos: baseline, qg:allow e SARIF

- `qg secrets --update-baseline` aceita os achados atuais (fixtures antigas) em `.quality-gate/secrets-baseline.json`. Versione o arquivo: ele guarda só impressões digitais, nunca o segredo. Depois disso o scan falha só em vazamento novo; entradas que sumiram aparecem como "obsoleto" (rode `--update-baseline` de novo para limpar).
- Para um falso positivo pontual, comente no fim da linha: `const k = "..." // qg:allow fixture de teste`.
- `--sarif <arquivo>` (segredos e `quality-gate.js check`) gera SARIF 2.1.0. No CI o arquivo sobe para o code scanning do GitHub; sem code scanning habilitado o passo falha em silêncio (`continue-on-error`).
- Alta entropia e tokens em base64 são avisos (não reprovam). Para desligar: `"secretScan": { "entropy": false }` na `policy.json`.
```
