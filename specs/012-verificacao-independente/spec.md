# Feature Specification: Verificação independente do autor

**Feature Branch**: `feat/verificacao-independente`
**Created**: 2026-11-30
**Status**: Draft
**Input**: o gate passou com 949 testes e 97% de diff coverage, e um teste real de ponta a ponta achou 6 bugs: `npx` com ENOENT no Windows (os testes usavam um `spawn` falso), `qg rules` exigindo `origin/main` num repo sem remoto, o ratchet sem ler o `lcov.info`, entre outros. O mesmo autor escreve o código e o teste, e os testes viram espelho do código. O objetivo é uma verificação que não dependa de quem escreveu o código.

## User Scenarios & Testing

### US1 - Teste de ponta a ponta sem dublê (P1)

Quem mexe no gate roda `npm run test:e2e` (ou `qg e2e`) e vê um checklist OK/FAIL dos comandos reais num projeto descartável, no Windows e no Linux, com Node 22 e 26.

**Cenários de aceite**:

1. **Dado** um checkout do gate, **Quando** rodo `npm run test:e2e`, **Então** um projeto novo é criado no diretório temporário, recebe `qg init --yes` e passa por doctor, coverage update, diff, newcode, secrets, rules, testfirst, HTML e painel, e cada passo sai OK ou FAIL com o motivo.
2. **Dado** um passo que sai com um código inesperado, **Quando** o e2e termina, **Então** a saída mostra o código esperado e as últimas linhas, e o exit é 1.
3. **Dado** `--keep`, **Quando** o e2e termina, **Então** a pasta fica e o caminho aparece na última linha; sem `--keep`, a pasta é apagada.
4. **Dado** um token falso no projeto, **Quando** o `qg secrets` roda, **Então** sai 1 com o caminho relativo, sem o token e sem o caminho absoluto da pasta.

### US2 - Mutação bloqueante no código novo (P2)

Quem quer cobrar testes que matam mutantes liga `ci.mutation.mode: "block"` e o job de mutação do Quality Extras gerado reprova abaixo de `minScore`.

**Cenários de aceite**:

1. **Dado** `ci.mutation` ausente, **Quando** rodo `qg init`, **Então** o job de mutação continua advisory (com `continue-on-error`) e nada muda para quem já usa o gate.
2. **Dado** `ci.mutation: { "mode": "block", "minScore": 70 }` e um PR cujos mutantes nas linhas novas morrem em 60%, **Quando** o job roda, **Então** ele falha e lista os sobreviventes.
3. **Dado** um PR sem mutante nas linhas novas, **Quando** o job roda, **Então** sai SKIPPED com 0.

### US3 - Teste antes do código (P2)

Quem revisa um PR roda `qg testfirst` e vê, por arquivo de produção, se o teste chegou antes, junto, depois do código ou não veio.

**Cenários de aceite**:

1. **Dado** um PR em que o teste de `a.js` chegou num commit depois do código, **Quando** rodo `qg testfirst`, **Então** vejo "a.js: teste depois do código" com os dois commits e, em `ci.testFirst: "block"`, o exit é 1.
2. **Dado** `ci.testFirst` ausente, **Quando** rodo `qg pr`, **Então** o passo não roda (padrão `off`); com `advisory`, roda e grava `.quality-gate/reports/test-first.json`.
3. **Dado** um relatório gravado, **Quando** abro o painel, **Então** vejo o cartão "Teste antes" com o número de arquivos com teste depois do código.

## Requirements

- **FR-001**: `scripts/e2e-smoke.cjs` (core) roda git, node e `qg` de verdade, com env sem `GIT_*`, e confere exit code e trechos da saída; funções puras testadas na suíte padrão, o e2e em si fica fora dela.
- **FR-002**: `.github/workflows/e2e.yml` roda o e2e em `ubuntu-latest` e `windows-latest` × Node 22 e 26, em `pull_request` e `push` na `main`, com actions por SHA e `contents: read`. Não entra em `requiredChecks`.
- **FR-003**: `ci.mutation` `{ mode: advisory|block, minScore: 0-100 }`, padrão advisory/60, no schema e no `validatePolicy`.
- **FR-004**: `scripts/mutation-gate.cjs` (core) lê o JSON do Stryker, filtra os mutantes às linhas adicionadas (`--base`) e calcula o score como o Stryker; block abaixo do mínimo sai 1.
- **FR-005**: `ci.testFirst` `off|advisory|block`, padrão off; `scripts/test-first.cjs` (core) com texto, `--json` e `--report`; `qg testfirst` com tecla no menu; cartão no painel, no Ink e no HTML.
- **FR-006**: template de spec com "Cenários de aceite"; skill `babysit-pr` e `AGENTS.md` com a regra de testes escritos só a partir da spec, num commit antes do código.

## Fora de escopo

- Ligar `block` em `ci.mutation` ou `ci.testFirst` neste repo, e pôr o E2E nos checks obrigatórios: decisão do mantenedor.
- Rodar o test-first no workflow gerado do CI (só no `qg pr` e no `qg testfirst`).
