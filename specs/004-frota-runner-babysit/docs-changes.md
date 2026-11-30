# Mudanças de documentação da frente 004 (o integrador aplica)

## CHANGELOG.md, em `## Unreleased`

```markdown
### Added
- `qg babysit [PR]`: um ciclo de diagnóstico do PR (`babysit-loop.cjs --pr N --once`); PR padrão é o da branch atual, sem PR sai com código 2. Item `[b]` no menu. `babysit-loop.cjs` aceita o número solto (`babysit-loop.cjs 7`) e a saída humana está em pt-BR.
- Frota, painel e HTML do projeto avisam run `queued` há mais de `QG_QUEUE_ALERT_MIN` minutos (padrão 60): situação `parado` (⏸) na frota, "na fila há 3 h — runner offline?" e, com jobs `self-hosted`, os runners do repo (ou o comando para conferir). Campo `queued` no JSON e no histórico.
- Frota mostra a nota do OpenSSF Scorecard (coluna "scorecard", ≥7 verde, ≥4 amarelo, <4 vermelho, `—` sem nota) e, no HTML, os checks abaixo de 5. Timeout de 3 s, em paralelo; `QG_SCORECARD=0` desliga. Campo `scorecard` no JSON e no histórico.
```

## README.md, seção da frota (depois do parágrafo que começa em "`qg fleet` mostra vários repos…", linha ~145)

```markdown
A tabela marca `parado` (⏸) quando um run está na fila há mais de 1 h (`QG_QUEUE_ALERT_MIN` muda o limite, em minutos): quase sempre é runner offline. O painel (`qg dashboard`) e o HTML do projeto (`qg html`) mostram o mesmo aviso para a branch base e a branch atual. A coluna "scorecard" traz a nota pública do [OpenSSF Scorecard](https://scorecard.dev) (repos privados ficam com `—`); `QG_SCORECARD=0` desliga a consulta.
```

## README.md, linha ~200 ("Monitorar com babysit-pr")

Trocar por:

```markdown
- **Monitorar com babysit-pr**: `qg babysit` (ou `qg babysit 7`) roda um ciclo de diagnóstico do PR e diz o próximo passo; o loop contínuo (corrigir, pushar, esperar o CI) é feito pelo agente com a skill babysit-pr.
```
