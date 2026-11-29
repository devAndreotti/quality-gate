# O que muda no repo Scriply (D:\Dev\Scripts) depois da frente 005

Nada aqui foi editado; aplicar depois do merge do gate.

## `linux-layer/config/aliases.zsh` (zsh do Emerald)

1. Apagar o porte do wizard: `_qg_detect_profile`, `_qg_step`, `_qg_item`, `_qg_ok`, `_qg_warn`,
   `_qg_fail`, `_qg_dry`, `_qg_confirm` (linhas ~1379-1437) e o corpo inteiro de `qg-init()`
   (linha ~1448 até o `}` na ~1745). **Manter** `export QUALITY_GATE_ROOT` (~1377) e o bloco
   `qg()`, `qgh`, `qg-doc`, `qg-chk`, `qg-upd`, `qg-rpt`, `qg-dash` (~1438-1446). Conferir com
   `grep -n '_qg_' aliases.zsh` que nada mais usa os helpers.
2. Trocar por atalhos finos para o CLI Node (já existe `qg()`):

   ```zsh
   # Instalação: qg init --mode personal (antigo wizard). Empresa: qg init.
   qg-init() { qg init --mode personal "$@"; }
   qg-fix()  { qg fix "$@"; }
   qg-hook() { qg hook "$@"; }
   ```

   Flags antigas do zsh que mudam: `--yes` e `--skip-commit` deixam de existir (o init não pergunta
   nem commita); `--repo owner/repo`, `--sonar`, `--skip-codex`, `--skip-baseline`, `--skip-github`,
   `--force` e `--dry-run` continuam iguais. Novo: `--sonar-org ORG`, `--with-experimental`.
3. Na ajuda do painel (`_emerald_panel_entry 213 'qg' ...` e a nota de atalhos), acrescentar
   `qg-fix` e `qg-hook` se fizer sentido.

## `config/Microsoft.PowerShell_profile.ps1` (Windows)

Linhas ~2841-2846 ("Ficam no script PowerShell: instalação completa..."):

```powershell
# Instalação (antigo wizard), auto-fix e hooks: tudo no CLI Node.
function qg-init   { qg init --mode personal @args }
function qg-fix    { qg fix @args }
function qg-hook   { qg hook @args }
```

As flags no estilo PowerShell (`qg-init -Sonar -SkipGitHub`) deixam de valer com essa troca; se
quiser manter compatibilidade por um tempo, deixe `qg-init` chamando
`& (Get-ScriplyQualityGateScript) -Init @args`, que agora só delega para `qg init --mode personal`.
`qg-legacy` continua (menu antigo).

## `config/09-Perfil-Global.ps1`

Linha ~565: trocar `'qg-init           Instalacao completa (PowerShell); empresa: qg init'` por
`'qg-init           Instala o gate (qg init --mode personal); empresa: qg init'` e incluir
`qg-fix` / `qg-hook` na lista.

## Depois

`git pull` do gate nas máquinas (Sapphire, Emerald) e `aisync`/`esync-profile` como de costume.
