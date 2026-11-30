# Mudanças de documentação (para o integrador)

O `scripts/qg.cjs` já foi alterado nesta branch (descrições, ajuda, `--report` padrão e cabeçalho do menu). Falta só a documentação.

## CHANGELOG.md (`## Unreleased`)

```
- Painel (`qg dashboard`, TUI em Ink e `qg html`) mostra o último resultado de cada ferramenta: cobertura do diff com os relatórios lidos (LCOV/Cobertura) e o resultado por linguagem, código novo por ferramenta (ferramenta pulada aparece com o motivo), segredos com o número de regras e, se o `--verify` rodou, ativo/inativo/não verificado com o ativo em destaque, e regras de PR (violadas fail/warn e puladas).
- `qg diff`, `qg newcode`, `qg secrets` e `qg rules` gravam o JSON em `.quality-gate/reports/` (`--report <arquivo>` nos scripts).
- `qg pr` roda as regras de PR (`pr-rules`, SKIPPED sem `ci.prRules`).
- `qg doctor` ganhou o check informativo "Ferramentas".
```

## README.md (seção do painel)

Depois da frase que descreve o `qg dashboard`, acrescentar:

```
O painel também mostra o último `qg diff`, `qg newcode`, `qg secrets` e `qg rules` (lidos de `.quality-gate/reports/`): relatórios de cobertura e resultado por linguagem, achados por ferramenta, regras de segredo e o resultado do `--verify`, e as regras de PR violadas.
```

## README.en.md

```
The dashboard also shows the latest `qg diff`, `qg newcode`, `qg secrets` and `qg rules` results (read from `.quality-gate/reports/`): coverage reports and per-language result, findings per tool, secret rules and the `--verify` outcome, and violated PR rules.
```

## docs/guia.html

Na seção do painel, a mesma frase do README.
