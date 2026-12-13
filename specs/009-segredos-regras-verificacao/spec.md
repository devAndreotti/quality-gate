# Feature Specification: Mais regras de segredo e verificação ativa opcional

**Feature Branch**: `feat/gaps-g34` (frentes G3 e G4 da auditoria competitiva)
**Created**: 2026-11-29
**Status**: Draft
**Input**: "G3: o scan só tem 13 regras de segredo; o gitleaks tem 222. Ampliar para 60 a 80 regras dos provedores mais comuns, com id estável. G4: o scan não verifica se a credencial está ativa. `--verify` opt-in, para poucos provedores com endpoint de leitura, nunca no CI gerado, nunca imprimindo o segredo."

Provas (auditoria `cgm2`): GAP-B78216 (`secret-scan.cjs:11-45`, 13 regras, contra 222 `[[rules]]` no `config/gitleaks.toml`, MIT) e GAP-9CA98A (scan só estático; o trufflehog verifica, mas é AGPL: só a ideia, implementação do zero).

## User Scenarios & Testing

### User Story 1 - Regras dos provedores comuns (Priority: P1)

O dev cola sem querer um token do Hugging Face, do SendGrid ou um PAT fino do GitHub e o `qg secrets` pega, com o id da regra no texto, no JSON, no baseline e no SARIF.

**Independent Test**: para cada regra, um token sintético montado em tempo de execução gera exatamente um achado com o id da regra; um falso positivo comum (corpo curto, charset errado, valor sem a palavra-chave) não gera.

**Acceptance Scenarios**:
1. **Given** um token de qualquer provedor da lista, **Then** sai 1 com o id da regra.
2. **Given** um dos 13 ids atuais, **Then** o id é o mesmo de antes (baseline e SARIF não mudam).
3. **Given** uma chave `sk-ant-…`, **Then** o achado é `anthropic_api_key` (antes caía em `openai_key`).
4. **Given** o próprio repo, **When** `secret-scan --all`, **Then** passa sem baseline novo.

### User Story 2 - Verificação ativa opt-in (Priority: P2)

O dev achou um token e quer saber se ainda vale: `qg secrets --verify` consulta o provedor e marca o achado como `ativo`, `inativo` ou `não verificado`. Ativo vira severidade máxima (`critical`) com "revogue agora".

**Independent Test**: `fetch` injetado; nenhuma chamada real.

**Acceptance Scenarios**:
1. **Given** resposta 200, **Then** `ativo`, `severity: critical`, recomendação "revogue agora".
2. **Given** 401 (ou `ok: false` com erro de autenticação no Slack), **Then** `inativo`.
3. **Given** timeout de 5 s, erro de rede ou 429, **Then** `não verificado` com o motivo.
4. **Given** regra sem verificador, **Then** `não verificado` sem pedido.
5. **Given** o mesmo segredo em 3 linhas, **Then** um único pedido.
6. **Given** mais segredos distintos que o limite (`--verify-limit`, padrão 20), **Then** os excedentes ficam `não verificado` sem pedido.
7. **Given** qualquer saída (texto, JSON, SARIF), **Then** o valor do segredo não aparece.
8. **Given** sem `--verify`, **Then** nenhum pedido de rede e o resultado de sempre.

### Edge Cases
- Chave `sk-…` sem marca de OpenAI (`sk-proj-`, `sk-svcacct-`, `sk-admin-` ou `T3BlbkFJ`) não é enviada: outros provedores usam `sk-` e o segredo iria para o lugar errado.
- Achado aceito pelo baseline não é verificado (não está pendente).
- Avisos (entropia, base64) não são verificados.

## Requirements
- **FR-001**: regras em `scripts/lib/secret-rules.cjs`, ids estáveis, atribuição ao gitleaks (MIT).
- **FR-002**: um teste por regra, positivo gerado em tempo de execução e um falso positivo.
- **FR-003**: `scripts/lib/secret-verify.cjs` com GitHub (`/user`), Slack (`auth.test`), Stripe (`/v1/balance`), OpenAI (`/v1/models`) e npm (`/-/whoami`); `fetch` do Node, timeout de 5 s, sem retry.
- **FR-004**: `--verify` e `--verify-limit <n>` no `secret-scan.cjs`; nunca no CI gerado nem nos hooks.
- **FR-005**: ajuda (`--help` do script e `qg help secrets`) avisa que `--verify` manda a credencial para o provedor dela, e para nenhum outro lugar.

## Success Criteria
- **SC-001**: 60 a 80 regras; suíte verde; diff coverage ≥ 90%.
- **SC-002**: `node scripts/secret-scan.cjs --all` do repo passa sem baseline.
