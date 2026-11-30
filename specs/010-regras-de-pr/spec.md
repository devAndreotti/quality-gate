# Feature Specification: Regras de PR declarativas

**Feature Branch**: `feat/gaps-g5`
**Created**: 2026-11-29
**Status**: Draft
**Input**: gap G5 da auditoria competitiva (GAP-125531, "Sem regras de PR próprias do repo", parcial, `lib/policy.cjs:5` só aceita chaves fixas). O danger-js (MIT, só ideias) permite regras como "mudou src/ sem teste", "faltou CHANGELOG" e "PR grande demais", mas roda JS arbitrário. Aqui as regras são declarativas: nenhum código do projeto é executado.

## User Scenarios & Testing

### User Story 1 - Regras sobre os arquivos alterados (Priority: P1)

O mantenedor escreve em `policy.ci.prRules` uma lista de regras (`id`, `level` `warn` | `fail`, `message` e condições). `node scripts/pr-rules.cjs` lê o diff contra a base (`--base` ou `origin/<policy.install.branches[0]>`) e avalia cada regra. Todas as condições de uma regra precisam valer para ela disparar (E lógico).

Condições de arquivo:
- `changed`: algum arquivo alterado casa com um dos globs;
- `notChanged`: nenhum arquivo alterado casa com os globs;
- `whenChanged` + `requireChanged` (sempre juntos): algum arquivo casa com `whenChanged` e nenhum casa com `requireChanged`;
- `forbidChanged`: algum arquivo alterado casa (o relatório lista quais);
- `maxFiles`: mais arquivos alterados que o limite;
- `maxLines`: mais linhas (adicionadas + removidas) que o limite, sem contar os arquivos que o `pr-size` exclui (lockfiles, `dist/`, `coverage/`...).

Glob próprio: `**` atravessa diretórios, `*` não, e o padrão casa o caminho inteiro a partir da raiz (`CHANGELOG.md` só na raiz; `**/package.json` em qualquer nível).

**Acceptance Scenarios**:
1. **Given** `whenChanged: ["src/**"]`, `requireChanged: ["**/*.test.*"]` e um diff só com `src/a.js`, **Then** a regra dispara; com `src/a.test.js` junto, não.
2. **Given** `forbidChanged: ["dist/**"]` e `dist/x.js` alterado, **Then** dispara e cita `dist/x.js`.
3. **Given** `maxFiles: 2` e 3 arquivos, **Then** dispara; `maxLines: 10` com 11 linhas, dispara.
4. **Given** regra `fail` violada, **Then** exit 1; só `warn` violada, exit 0 com aviso.
5. **Given** policy sem `prRules` ou com lista vazia, **Then** `SKIPPED`, exit 0, sem chamar o git.

### User Story 2 - Regras sobre o PR (Priority: P1)

- `titlePattern`: o título precisa casar com a regex; senão dispara;
- `bodyRequired: true`: dispara com corpo vazio ou só espaços;
- `labelsRequired`: dispara se faltar alguma das labels.

Título, corpo e labels vêm das variáveis `PR_TITLE`, `PR_BODY` e `PR_LABELS` (JSON ou lista separada por vírgula), que o workflow preenche a partir do evento; sem elas, do `gh pr view --json title,body,labels`. Sem `gh` (ou sem PR), as regras que usam essas condições são puladas com aviso, e as outras rodam.

**Acceptance Scenarios**:
1. **Given** `titlePattern: "^(feat|fix)"` e título `docs: x`, **Then** dispara.
2. **Given** `gh` ausente, **Then** regra com `labelsRequired` vira `skipped` com aviso, exit 0.
3. **Given** `titlePattern: "("`, **Then** exit 2 com `regex invalida`.

### User Story 3 - Saídas e CI (Priority: P2)

Texto (padrão), `--json` e `--sarif <arquivo>` (via `scripts/lib/sarif.cjs`, ferramenta `qg-pr-rules`, `fail` = `error`, `warn` = `warning`). O workflow do repo e o template gerado ganham o passo "Regras de PR", só em `pull_request`; o script pula sozinho quando `prRules` não existe ou está vazio.

## Requirements

- **FR-001**: nenhuma regra executa código do projeto; só globs, números, regex e listas.
- **FR-002**: regra inválida (chave desconhecida, sem condição, `level` fora de `warn`/`fail`, `id` repetido, regex inválida, `whenChanged` sem `requireChanged`) sai com código 2 e mensagem clara.
- **FR-003**: `validatePrRules` exportado para o `validatePolicy` (o integrador liga).
- **FR-004**: sem dependência nova.

## Success Criteria

- **SC-001**: cada tipo de condição tem teste; diff coverage ≥ 90%.
