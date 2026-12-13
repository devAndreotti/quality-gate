# Mudanças fora do escopo da frente 009 (para o integrador)

## 1. `scripts/qg.cjs` — ajuda (`DETAILS`)

`qg secrets --verify` e `--verify-limit` já funcionam sem mudar o `qg` (os argumentos extras são
repassados ao `secret-scan.cjs`). Só a ajuda muda. Substituir a entrada `secrets` de `DETAILS` por:

```js
  secrets: [
    'Procura chaves, tokens e senhas (73 regras: GitHub, GitLab, AWS, GCP, Azure, Slack, Stripe, OpenAI, Anthropic, Hugging Face, npm, PyPI, Docker Hub, chaves privadas e outras). Falha só em achado novo: os aceitos ficam em .quality-gate/secrets-baseline.json (impressão digital, sem o segredo). Comentário "qg:allow <motivo>" no fim da linha ignora aquela linha. Alta entropia e tokens em base64 saem como aviso (desliga com policy.secretScan.entropy: false). --verify (opcional, nunca no CI gerado) pergunta ao provedor se cada credencial achada ainda vale (GitHub, Slack, Stripe, OpenAI e npm): ativo vira severidade crítica, "revogue agora"; o resto fica inativo ou não verificado. Atenção: --verify manda a credencial para o provedor dela, e para nenhum outro lugar; o valor nunca é impresso nem gravado.',
    'lê os arquivos do repo (ou o diff, ou o histórico); --update-baseline grava o baseline; --sarif grava SARIF (qg-secrets); só com --verify faz pedidos de rede (um por segredo distinto, timeout de 5 s, sem retry, no máximo --verify-limit, padrão 20)',
    [
      'qg secrets --all',
      'qg secrets --diff',
      'qg secrets --history',
      'qg secrets --update-baseline   # aceita os achados atuais',
      'qg secrets --all --sarif .quality-gate/reports/secrets.sarif',
      'qg secrets --verify   # manda cada credencial achada ao provedor dela',
      'qg secrets --verify --verify-limit 5',
    ],
  ],
```

## 2. Catálogo (`scripts/lib/catalog.cjs`)

Nada a fazer. Nenhum script novo em `scripts/`; os módulos novos (`scripts/lib/secret-rules.cjs`,
`scripts/lib/secret-verify.cjs`) são core e o `init` já copia a árvore `scripts/` inteira
(`COPY_ROOTS`), como faz com `scripts/lib/sarif.cjs`.

## 3. Policy

Nenhuma chave nova. `--verify` é só flag de linha de comando, de propósito: não pode ser ligado por
policy nem pelo CI gerado.
