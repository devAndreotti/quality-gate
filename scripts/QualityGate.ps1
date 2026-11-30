<#
.SYNOPSIS
    Script auxiliar para o Quality Gate integrado com o perfil local.
.DESCRIPTION
    Este script expõe funções para gerenciar e executar as checagens do Quality Gate.
    Código em inglês; comentários em português do Brasil (regra de global user).
#>

# PositionalBinding=$false: palavra solta (ex.: "help") não pode cair em -Hook e instalar hook;
# vai para $Rest e mostra a ajuda.
[CmdletBinding(PositionalBinding = $false)]
param(
    [switch]$Init,
    [switch]$Doctor,
    [switch]$Check,
    [switch]$Update,
    [switch]$Report,
    [switch]$Dashboard,
    [switch]$Fix,
    [ValidateSet('install', 'uninstall', 'status')]
    [string]$Hook,
    [switch]$Help,

    # Flags do -Init (repassadas para qg init --mode personal)
    [switch]$Sonar,
    [string]$SonarOrg,
    [switch]$SkipCodex,
    [switch]$SkipBaseline,
    [switch]$SkipCommit,
    [switch]$SkipGitHub,
    [switch]$DryRun,
    [switch]$Yes,
    [switch]$Force,
    [string]$Repo,

    # Modo company (qg init --mode company): sem Sonar, sem extras pessoais e sem GitHub
    [switch]$Company,
    [string]$RunsOn,
    [string]$Branches,
    [string]$SecretIgnore,

    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Rest
)

$ErrorActionPreference = 'Stop'

# ── UI compartilhada (porte local do estilo local/winh — sem depender do
# profile em runtime, já que QualityGate.ps1 também pode rodar via -NoProfile
# ou em CI) ─────────────────────────────────────────────────────────────
function Get-QgDisplayWidth {
    param([AllowNull()][string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return 0 }
    $clean = [regex]::Replace($Text, [char]27 + '\[[\d;]*m', '')
    $enumerator = [System.Globalization.StringInfo]::GetTextElementEnumerator($clean)
    $width = 0
    while ($enumerator.MoveNext()) {
        $element = [string]$enumerator.Current
        if ([string]::IsNullOrEmpty($element)) { continue }
        $codePoint = [System.Char]::ConvertToUtf32($element, 0)
        $hasEmojiVariation = ($element.IndexOf([char]0xFE0F) -ge 0)
        if ($codePoint -eq 0xFE0F) { continue }
        if ($codePoint -ge 0xE000 -and $codePoint -le 0xF8FF) { $width++; continue }
        $isPictograph = $codePoint -ge 0x1F300 -and $codePoint -le 0x1FAFF
        $isDingbat = $codePoint -ge 0x2600 -and $codePoint -le 0x27BF
        $isMiscSymbolArrow = $codePoint -ge 0x2B00 -and $codePoint -le 0x2BFF
        if ($isPictograph -or $isDingbat -or $isMiscSymbolArrow -or $hasEmojiVariation) { $width += 2; continue }
        $width++
    }
    return $width
}

function Get-QgBoxLine {
    param([string]$Left, [string]$Right = '', [int]$Width = 60)
    $leftText = if ($null -eq $Left) { '' } else { $Left }
    $rightText = if ($null -eq $Right) { '' } else { $Right }
    $padding = [Math]::Max(1, $Width - (Get-QgDisplayWidth -Text $leftText) - (Get-QgDisplayWidth -Text $rightText))
    $line = $leftText + (' ' * $padding) + $rightText
    while ((Get-QgDisplayWidth -Text $line) -gt $Width -and $leftText.Length -gt 0) {
        $leftText = $leftText.Substring(0, $leftText.Length - 1)
        $padding = [Math]::Max(1, $Width - (Get-QgDisplayWidth -Text $leftText) - (Get-QgDisplayWidth -Text $rightText))
        $line = $leftText + (' ' * $padding) + $rightText
    }
    $tailPadding = [Math]::Max(0, $Width - (Get-QgDisplayWidth -Text $line))
    return $line + (' ' * $tailPadding)
}

function Write-QgHeader {
    param([string]$Title, [string]$Version = '', [string]$Color = 'Blue', [string]$Icon = '◆')
    Write-Host ''
    Write-Host ("  ╭{0}╮" -f ('─' * 60)) -ForegroundColor $Color
    Write-Host ("  │{0}│" -f (Get-QgBoxLine -Left (" {0} {1}" -f $Icon, $Title) -Right $Version)) -ForegroundColor $Color
    Write-Host ("  ╰{0}╯" -f ('─' * 60)) -ForegroundColor $Color
    Write-Host ''
}

function Write-QgSection {
    param([string]$Title, [string]$Color = 'Yellow', [string]$Icon = '◆')
    Write-Host ("  {0} {1}" -f $Icon, $Title.ToUpper()) -ForegroundColor $Color
    Write-Host ("  {0}" -f ('─' * 60)) -ForegroundColor DarkGray
}

function Write-QgEntryList {
    # Larguras de coluna calculadas a partir do conteúdo real de cada seção (como o
    # sres/ssh-ls fazem) em vez de uma largura fixa generosa — evita o espaço
    # alargado entre comando/alias/descrição quando os textos são curtos.
    param([Parameter(Mandatory=$true)][array]$Entries)
    $cmdWidth = 0
    $aliasWidth = 0
    $anyAlias = $false
    foreach ($entry in $Entries) {
        if ($entry.Command.Length -gt $cmdWidth) { $cmdWidth = $entry.Command.Length }
        $aliasValue = if ($entry.Aliases) { $entry.Aliases } else { '-' }
        if ($aliasValue -ne '-') { $anyAlias = $true }
        if ($aliasValue.Length -gt $aliasWidth) { $aliasWidth = $aliasValue.Length }
    }
    foreach ($entry in $Entries) {
        $cmdText = $entry.Command.PadRight($cmdWidth)
        if ($anyAlias) {
            $aliasValue = if ($entry.Aliases) { $entry.Aliases } else { '-' }
            $aliasText = $aliasValue.PadRight($aliasWidth)
            Write-Host ("    {0}  {1}  {2}" -f $cmdText, $aliasText, $entry.Description) -ForegroundColor Gray
        } else {
            Write-Host ("    {0}  {1}" -f $cmdText, $entry.Description) -ForegroundColor Gray
        }
    }
}

function Write-QgKeyValue {
    param([string]$Label, [string]$Value, [string]$Color = 'Gray')
    Write-Host ("    {0,-14} {1}" -f $Label, $Value) -ForegroundColor $Color
}

function Write-QgHint {
    param([string]$Text, [string]$Color = 'DarkGray')
    Write-Host ("  {0}" -f $Text) -ForegroundColor $Color
}

# Função para exibir ajuda amigável
function Show-Help {
    Write-QgHeader -Title 'Quality Gate' -Version 'v1.0' -Color 'Blue' -Icon '◆'

    Write-QgSection -Title 'Comandos' -Color 'Blue' -Icon '▤'
    Write-QgEntryList -Entries @(
        [pscustomobject]@{ Command = 'qg'; Description = 'sem args: abre o menu interativo' }
        [pscustomobject]@{ Command = 'qg-init'; Aliases = 'qg -Init'; Description = 'instala/atualiza (= qg init --mode personal)' }
        [pscustomobject]@{ Command = 'qg-doc'; Aliases = 'qg -Doctor'; Description = 'diagnóstico das ferramentas' }
        [pscustomobject]@{ Command = 'qg-chk'; Aliases = 'qg -Check'; Description = 'gate: falha (exit 1) se métricas regrediram' }
        [pscustomobject]@{ Command = 'qg-upd'; Aliases = 'qg -Update'; Description = 'atualiza o baseline de métricas' }
        [pscustomobject]@{ Command = 'qg-rpt'; Aliases = 'qg -Report'; Description = 'só consulta o relatório, nunca falha' }
        [pscustomobject]@{ Command = 'qg-dash'; Aliases = 'qg -Dashboard'; Description = 'painel ao vivo, refresh a cada 5s ([q] sai)' }
        [pscustomobject]@{ Command = 'qg-fix'; Aliases = 'qg -Fix'; Description = 'linters/formatters em modo fix (= qg fix)' }
        [pscustomobject]@{ Command = 'qg-hook'; Aliases = 'qg -Hook <install|uninstall|status>'; Description = 'hooks git do gate (= qg hook)' }
    )
    Write-Host ''

    Write-QgSection -Title 'Flags do -Init' -Color 'Blue' -Icon '◈'
    Write-QgEntryList -Entries @(
        [pscustomobject]@{ Command = '-Sonar [-SonarOrg <org>]'; Description = 'inclui SonarCloud (org padrão: dono do remoto)' }
        [pscustomobject]@{ Command = '-SkipCodex'; Description = 'pula a cópia da pasta .codex/' }
        [pscustomobject]@{ Command = '-SkipBaseline'; Description = 'pula a captura do baseline inicial' }
        [pscustomobject]@{ Command = '-SkipGitHub'; Description = 'pula branch protection e ruleset remoto' }
        [pscustomobject]@{ Command = '-Company'; Description = 'modo empresa: só gate, sem Sonar/extras (-RunsOn, -Branches, -SecretIgnore)' }
        [pscustomobject]@{ Command = '-DryRun'; Description = 'mostra o que faria, sem gravar' }
        [pscustomobject]@{ Command = '-Force'; Description = 'sobrescreve arquivo do projeto com o mesmo nome' }
        [pscustomobject]@{ Command = '-Repo <owner/repo>'; Description = 'força repositório específico' }
        [pscustomobject]@{ Command = '-SkipCommit, -Yes'; Description = 'ignorados: o init não pergunta nem commita' }
    )
    Write-Host ''

    Write-QgHint -Text 'uso: qg-init | qg-chk | qg-upd | qg-doc | qg-rpt | qg-fix | qg-hook'
    Write-QgHint -Text 'comandos novos (sem PowerShell): qg init --mode personal|company · qg fix · qg hook status'
    Write-Host ''
}

# Helper interativo para escolha de Sim/Pular/Cancelar
function Confirm-Step {
    param(
        [Parameter(Mandatory=$true)]
        [string]$Message,
        [switch]$DefaultYes
    )
    $choices = "[S]im / [P]ular / [C]ancelar"
    if ($DefaultYes) {
        $choices = "[S]im (padrão) / [P]ular / [C]ancelar"
    }
    
    while ($true) {
        $response = Read-Host "$Message ($choices)"
        if ([string]::IsNullOrWhiteSpace($response)) {
            if ($DefaultYes) { return "s" }
            continue
        }
        $r = $response.ToLower().Trim()
        if ($r -eq 's' -or $r -eq 'sim') { return 's' }
        if ($r -eq 'p' -or $r -eq 'pular') { return 'p' }
        if ($r -eq 'c' -or $r -eq 'cancelar') { return 'c' }
        Write-Host "Opção inválida. Escolha S, P ou C." -ForegroundColor Yellow
    }
}

function Write-DryRunPlan {
    param(
        [Parameter(Mandatory=$true)]
        [string]$Message
    )
    Write-Host "    [DryRun] $Message" -ForegroundColor DarkGray
}

function Request-Step {
    param(
        [Parameter(Mandatory=$true)]
        [string]$Message,
        [switch]$DefaultYes
    )
    if ($DryRun) {
        Write-DryRunPlan "$Message -> simulado"
        return 's'
    }
    if ($Yes) {
        Write-InitItem "$Message -> sim" 'DarkGray'
        return 's'
    }
    return Confirm-Step -Message $Message -DefaultYes:$DefaultYes
}

function Get-GhKeyringToken {
    $hadGitHubToken = Test-Path Env:\GITHUB_TOKEN
    $hadGhToken = Test-Path Env:\GH_TOKEN
    $savedGitHubToken = $env:GITHUB_TOKEN
    $savedGhToken = $env:GH_TOKEN

    try {
        Remove-Item Env:\GITHUB_TOKEN -ErrorAction SilentlyContinue
        Remove-Item Env:\GH_TOKEN -ErrorAction SilentlyContinue
        $token = (gh auth token 2>$null)
        if ([string]::IsNullOrWhiteSpace($token)) { return $null }
        return $token.Trim()
    } catch {
        return $null
    } finally {
        if ($hadGitHubToken) { $env:GITHUB_TOKEN = $savedGitHubToken } else { Remove-Item Env:\GITHUB_TOKEN -ErrorAction SilentlyContinue }
        if ($hadGhToken) { $env:GH_TOKEN = $savedGhToken } else { Remove-Item Env:\GH_TOKEN -ErrorAction SilentlyContinue }
    }
}

$script:QgInitSummary = @()

function Write-InitItem {
    param(
        [Parameter(Mandatory=$true)]
        [string]$Message,
        [string]$Color = 'Gray'
    )
    Write-Host ("    {0}" -f $Message) -ForegroundColor $Color
}

function Add-InitSummary {
    param(
        [Parameter(Mandatory=$true)]
        [string]$Step,
        [Parameter(Mandatory=$true)]
        [string]$Status,
        [Parameter(Mandatory=$true)]
        [string]$Detail
    )
    $script:QgInitSummary += [pscustomobject]@{
        Step = $Step
        Status = $Status
        Detail = $Detail
    }
}

function Write-InitSummary {
    Write-Host ''
    Write-Host '   RESUMO' -ForegroundColor Cyan
    Write-Host '  ────────────────────────────────────────────────────────────' -ForegroundColor DarkGray
    foreach ($item in $script:QgInitSummary) {
        $color = 'Gray'
        $marker = '•'
        if ($item.Status -eq 'ok') { $color = 'Green'; $marker = '✓' }
        elseif ($item.Status -eq 'warn') { $color = 'Yellow'; $marker = '!' }
        elseif ($item.Status -eq 'fail') { $color = 'Red'; $marker = 'x' }
        elseif ($item.Status -eq 'skip') { $color = 'DarkGray'; $marker = '-' }
        Write-Host ("    {0} {1,-12} {2}" -f $marker, $item.Step, $item.Detail) -ForegroundColor $color
    }
    Write-Host ''
}

function Get-ProjectProfile {
    param([Parameter(Mandatory=$true)][string]$Root)

    if (Test-Path (Join-Path $Root 'package.json')) {
        return [pscustomobject]@{ Name = 'node'; Detail = 'package.json na raiz' }
    }
    if (Test-Path (Join-Path $Root 'pyproject.toml')) {
        return [pscustomobject]@{ Name = 'python-uv'; Detail = 'pyproject.toml na raiz' }
    }
    if (Test-Path (Join-Path $Root 'pipeline\pyproject.toml')) {
        return [pscustomobject]@{ Name = 'python-uv'; Detail = 'pipeline\pyproject.toml' }
    }
    return [pscustomobject]@{ Name = 'unknown'; Detail = 'stack nao detectada' }
}

# Passo 3 do wizard (GitHub via setup.js), extraído para função porque também
# é chamado isoladamente pelo menu interativo (opção "Setup GitHub remote policy").
function Invoke-GitHubSetupStep {
    if ($SkipGitHub) {
        Write-InitItem 'Setup do GitHub pulado por parâmetro.' 'DarkGray'
        Add-InitSummary -Step 'GitHub' -Status 'skip' -Detail 'pulado por flag'
        return
    }
    $confirm = Request-Step -Message "Deseja rodar o script de setup do GitHub (setup.js)?" -DefaultYes
    if ($confirm -eq 'c') {
        Write-Host "Setup cancelado pelo usuário." -ForegroundColor Red
        return
    }
    if ($confirm -ne 's') {
        Write-InitItem 'Setup do GitHub pulado.' 'DarkGray'
        Add-InitSummary -Step 'GitHub' -Status 'skip' -Detail 'pulado'
        return
    }

    $token = $null
    if ($DryRun) {
        Write-DryRunPlan "Não leria token do GitHub; setup.js rodará com --dry-run"
    } else {
        $envHasGitHubToken = -not [string]::IsNullOrWhiteSpace($env:GITHUB_TOKEN)
        $envHasGhToken = -not [string]::IsNullOrWhiteSpace($env:GH_TOKEN)
        $keyringToken = Get-GhKeyringToken

        if (($envHasGitHubToken -or $envHasGhToken) -and -not [string]::IsNullOrWhiteSpace($keyringToken)) {
            Write-Warning "GITHUB_TOKEN/GH_TOKEN ativo pode sobrescrever o gh keyring. Usando token do gh keyring para esta etapa."
            $token = $keyringToken
        } elseif (-not [string]::IsNullOrWhiteSpace($keyringToken)) {
            $token = $keyringToken
        } elseif ($envHasGitHubToken) {
            Write-Warning "Usando GITHUB_TOKEN do ambiente. Se der 403, rode 'gh auth login' ou limpe GITHUB_TOKEN/GH_TOKEN."
            $token = $env:GITHUB_TOKEN
        } elseif ($envHasGhToken) {
            Write-Warning "Usando GH_TOKEN do ambiente. Se der 403, rode 'gh auth login' ou limpe GITHUB_TOKEN/GH_TOKEN."
            $token = $env:GH_TOKEN
        }

        if ([string]::IsNullOrWhiteSpace($token)) {
            $secureTokenInput = Read-Host "Insira o token do GitHub manualmente (ou dê Enter para pular esta etapa)" -AsSecureString
            if ($secureTokenInput.Length -gt 0) {
                $tokenInput = [System.Net.NetworkCredential]::new('', $secureTokenInput).Password
                if (-not [string]::IsNullOrWhiteSpace($tokenInput)) {
                    $token = $tokenInput.Trim()
                }
            }
        }
    }

    if (-not $DryRun -and [string]::IsNullOrWhiteSpace($token)) {
        Write-Warning "Ignorando configuração do GitHub: GITHUB_TOKEN não fornecido."
        Add-InitSummary -Step 'GitHub' -Status 'skip' -Detail 'sem token'
        return
    }

    $setupArgs = @()
    if ($Repo) {
        $setupArgs += "--repo=$Repo"
    }
    if ($DryRun) {
        $setupArgs += "--dry-run"
    }
    if (-not $Sonar) {
        $setupArgs += "--skip-sonar"
    } elseif (-not $DryRun) {
        $sonarOrg = Read-Host "Insira a Organização do SonarCloud"
        $secureSonarToken = Read-Host "Insira o Token do SonarCloud" -AsSecureString
        $sonarToken = $null
        if ($secureSonarToken.Length -gt 0) {
            $sonarToken = [System.Net.NetworkCredential]::new('', $secureSonarToken).Password
        }
        if ($sonarOrg) { $setupArgs += "--sonar-org=$sonarOrg" }
    }

    $setupJs = if ($DryRun) { Join-Path $TemplateRoot "scripts\setup.js" } else { Join-Path $ProjectRoot "scripts\setup.js" }
    if (-not (Test-Path $setupJs)) {
        Add-InitSummary -Step 'GitHub' -Status 'fail' -Detail 'setup.js ausente'
        Write-InitSummary
        Write-Error "setup.js não foi encontrado no projeto!"
        return
    }

    Write-InitItem 'Executando setup.js...'
    $hadGitHubToken = Test-Path Env:\GITHUB_TOKEN
    $hadGhToken = Test-Path Env:\GH_TOKEN
    $hadSonarToken = Test-Path Env:\QG_SONAR_TOKEN
    $savedGitHubToken = $env:GITHUB_TOKEN
    $savedGhToken = $env:GH_TOKEN
    $savedSonarToken = $env:QG_SONAR_TOKEN
    try {
        if (-not $DryRun) {
            $env:GITHUB_TOKEN = $token
            Remove-Item Env:\GH_TOKEN -ErrorAction SilentlyContinue
            # env var em vez de --sonar-token=... no argv: argumentos de processo ficam
            # visiveis em claro pra qualquer observador local (ps/Get-CimInstance/logs de
            # criacao de processo) pela duracao inteira do `node setup.js`.
            if ($sonarToken) { $env:QG_SONAR_TOKEN = $sonarToken }
        }
        & node $setupJs $setupArgs
        if ($LASTEXITCODE -ne 0) {
            Add-InitSummary -Step 'GitHub' -Status 'fail' -Detail "setup.js retornou $LASTEXITCODE"
            Write-InitSummary
            Write-Error "Falha ao executar o setup.js (código de retorno: $LASTEXITCODE)."
        } else {
            Write-Host '    ✓ GitHub configurado com sucesso.' -ForegroundColor Green
            Add-InitSummary -Step 'GitHub' -Status 'ok' -Detail 'configurado'
        }
    } finally {
        if ($hadGitHubToken) { $env:GITHUB_TOKEN = $savedGitHubToken } else { Remove-Item Env:\GITHUB_TOKEN -ErrorAction SilentlyContinue }
        if ($hadGhToken) { $env:GH_TOKEN = $savedGhToken } else { Remove-Item Env:\GH_TOKEN -ErrorAction SilentlyContinue }
        if ($hadSonarToken) { $env:QG_SONAR_TOKEN = $savedSonarToken } else { Remove-Item Env:\QG_SONAR_TOKEN -ErrorAction SilentlyContinue }
    }
}

# ── Slice 8: diagnóstico de auth e remoto ──────────────────
function Get-QgAuthDiagnostic {
    $envHasGitHubToken = -not [string]::IsNullOrWhiteSpace($env:GITHUB_TOKEN)
    $envHasGhToken = -not [string]::IsNullOrWhiteSpace($env:GH_TOKEN)
    $keyringToken = Get-GhKeyringToken
    $remoteUrl = $null
    try { $remoteUrl = (git remote get-url origin 2>$null) } catch {}
    $remoteHeads = $null
    if ($remoteUrl) {
        try { $remoteHeads = git ls-remote --heads origin 2>$null } catch {}
    }
    $temAuth = $envHasGitHubToken -or $envHasGhToken -or (-not [string]::IsNullOrWhiteSpace($keyringToken))
    $podeEmpurrar = $null
    if ($temAuth -and $remoteUrl) {
        try {
            $permission = (gh repo view --json viewerPermission -q .viewerPermission 2>$null)
            if ($permission) { $podeEmpurrar = $permission -in @('WRITE', 'MAINTAIN', 'ADMIN') }
        } catch {}
    }
    [pscustomobject]@{
        TokenEnvAtivo   = $envHasGitHubToken -or $envHasGhToken
        TokenEnvNome    = if ($envHasGitHubToken) { 'GITHUB_TOKEN' } elseif ($envHasGhToken) { 'GH_TOKEN' } else { $null }
        GhKeyringOk     = -not [string]::IsNullOrWhiteSpace($keyringToken)
        RemotoAusente   = [string]::IsNullOrWhiteSpace($remoteUrl)
        RemotoSemBranch = [bool]($remoteUrl -and -not $remoteHeads)
        PushPermissao   = $podeEmpurrar
    }
}

function Show-QgAuthDiagnostic {
    $diag = Get-QgAuthDiagnostic
    Write-Host ''
    Write-QgSection -Title 'Auth / Remoto' -Color 'Cyan' -Icon '◇'
    if ($diag.TokenEnvAtivo) {
        Write-InitItem "Token de ambiente ativo: $($diag.TokenEnvNome)" 'Yellow'
    } else {
        Write-InitItem 'Token de ambiente: nenhum' 'DarkGray'
    }
    Write-InitItem ("gh keyring: {0}" -f $(if ($diag.GhKeyringOk) { 'disponivel' } else { 'indisponivel' })) $(if ($diag.GhKeyringOk) { 'Green' } else { 'DarkGray' })
    if ($diag.RemotoAusente) {
        Write-InitItem 'Repo remoto: ausente (git remote origin não configurado)' 'Yellow'
    } elseif ($diag.RemotoSemBranch) {
        Write-InitItem 'Repo remoto: sem branch default (nenhum push ainda)' 'Yellow'
    } else {
        Write-InitItem 'Repo remoto: configurado' 'Green'
    }
    if ($null -ne $diag.PushPermissao) {
        if ($diag.PushPermissao) {
            Write-InitItem 'Permissão de push: confirmada (gh repo view)' 'Green'
        } else {
            Write-InitItem 'Permissão de push: ausente (viewerPermission não é WRITE/MAINTAIN/ADMIN)' 'Red'
        }
    } elseif (-not $diag.RemotoAusente) {
        Write-InitItem 'Permissão de push: não verificada (gh indisponível ou sem auth)' 'DarkGray'
    }
    if ($diag.TokenEnvAtivo -and $diag.GhKeyringOk) {
        Write-InitItem 'Token de ambiente pode conflitar com o gh keyring. Para usar o keyring temporariamente:' 'DarkGray'
        Write-InitItem '$env:GITHUB_TOKEN=$null; $env:GH_TOKEN=$null; git push' 'DarkGray'
    }
    Write-Host ''
}

# ── Slice 9: fluxo de PR integrado ao menu ─────────────────
function Resolve-QgPrNumber {
    $inferred = $null
    try { $inferred = (gh pr view --json number -q .number 2>$null) } catch {}
    if ($inferred -match '^\d+$') { return [int]$inferred }
    $manual = Read-Host 'Número do PR (não foi possível inferir da branch atual)'
    if ($manual -match '^\d+$') { return [int]$manual }
    return $null
}

function Show-QgPrSnapshotSummary {
    param([Parameter(Mandatory=$true)]$Snapshot)

    $status = $Snapshot.merge.status
    $label = switch ($status) {
        'ready' { 'ready' }
        'ready_with_advisory' { 'advisory' }
        default { if ($Snapshot.ci.overall -eq 'pending') { 'waiting' } else { 'blocked' } }
    }
    $color = switch ($label) {
        'ready' { 'Green' }
        'advisory' { 'Yellow' }
        'waiting' { 'DarkGray' }
        default { 'Red' }
    }
    $blockers = @($Snapshot.merge.blockers)
    $actions = @($Snapshot.actions)

    Write-Host ''
    Write-Host ("   PR #{0} — {1}" -f $Snapshot.pr.number, $Snapshot.pr.title) -ForegroundColor Cyan
    Write-Host '  ────────────────────────────────────────────────────────────' -ForegroundColor DarkGray
    Write-InitItem ("Status: {0}" -f $label) $color
    if ($blockers.Count -gt 0) {
        Write-InitItem 'Blockers:' 'Yellow'
        foreach ($blocker in $blockers) {
            Write-InitItem ("  - {0}" -f $blocker.message) 'Yellow'
        }
    }
    if ($actions.Count -gt 0) {
        Write-InitItem ("Next: {0}" -f $actions[0]) 'Gray'
    }
    Write-InitItem ("Link: {0}" -f $Snapshot.pr.url) 'DarkGray'
    Write-Host ''
}

# ── Slice 7: menu interativo (`qg` sem flags) ──────────────
function Get-QgMenuState {
    $projectProfile = Get-ProjectProfile -Root $ProjectRoot
    $branch = $null
    try { $branch = (git rev-parse --abbrev-ref HEAD 2>$null) } catch {}
    $remoteUrl = $null
    try { $remoteUrl = (git remote get-url origin 2>$null) } catch {}
    $auth = Get-QgAuthDiagnostic
    $lastReport = $null
    $reportPath = Join-Path $ProjectRoot ".quality-gate\reports\pr-snapshot.json"
    if (Test-Path $reportPath) {
        $lastReport = (Get-Item $reportPath).LastWriteTime
    }
    $prNumber = $null
    try {
        $hasUpstream = git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>$null
        if ($hasUpstream) {
            $inferred = (gh pr view --json number -q .number 2>$null)
            if ($inferred -match '^\d+$') { $prNumber = [int]$inferred }
        }
    } catch {}

    [pscustomobject]@{
        Instalado    = Test-Path (Join-Path $ProjectRoot "scripts\doctor.cjs")
        Perfil       = $projectProfile.Name
        RepoRemoto   = if ($remoteUrl) { $remoteUrl } else { 'não configurado' }
        Branch       = if ($branch) { $branch } else { 'desconhecida' }
        TokenAtivo   = $auth.TokenEnvAtivo
        UltimoReport = $lastReport
        PrDetectado  = $prNumber
    }
}

function Show-QgMenuState {
    param([Parameter(Mandatory=$true)]$State)
    Write-QgHeader -Title 'Quality Gate' -Version 'v1.0' -Color 'Blue' -Icon '◆'
    Write-QgSection -Title 'Estado' -Color 'Cyan' -Icon '◉'
    Write-QgKeyValue -Label 'Perfil' -Value $State.Perfil
    Write-QgKeyValue -Label 'Repo remoto' -Value $State.RepoRemoto
    Write-QgKeyValue -Label 'Branch' -Value $State.Branch
    Write-QgKeyValue -Label 'Token ativo' -Value $(if ($State.TokenAtivo) { 'sim' } else { 'não' })
    Write-QgKeyValue -Label 'Último report' -Value $(if ($State.UltimoReport) { $State.UltimoReport } else { 'nenhum' })
    Write-QgKeyValue -Label 'PR detectado' -Value $(if ($State.PrDetectado) { "#$($State.PrDetectado)" } else { 'nenhum' })
    Write-Host ''
}

function Invoke-QgMenu {
    $state = Get-QgMenuState
    Show-QgMenuState -State $state

    if (-not $state.Instalado) {
        Write-Host '  Quality Gate não está instalado nesta pasta.' -ForegroundColor Yellow
        Write-Host ''
        $items = @(
            [pscustomobject]@{ Opcao = 'I'; Acao = 'Install/repair Quality Gate' }
            [pscustomobject]@{ Opcao = 'H'; Acao = 'Help' }
        )
    } else {
        $items = @(
            [pscustomobject]@{ Opcao = 'I'; Acao = 'Install/repair Quality Gate' }
            [pscustomobject]@{ Opcao = 'D'; Acao = 'Doctor (diagnóstico)' }
            [pscustomobject]@{ Opcao = 'V'; Acao = 'Run local PR validation' }
            [pscustomobject]@{ Opcao = 'U'; Acao = 'Update baseline' }
            [pscustomobject]@{ Opcao = 'G'; Acao = 'Setup GitHub remote policy' }
            [pscustomobject]@{ Opcao = 'S'; Acao = 'PR snapshot' }
            [pscustomobject]@{ Opcao = 'B'; Acao = 'Babysit PR once' }
            [pscustomobject]@{ Opcao = 'F'; Acao = 'Auto-fix (remediação automática)' }
            [pscustomobject]@{ Opcao = 'K'; Acao = 'Git hook pre-push (install/status)' }
            [pscustomobject]@{ Opcao = 'R'; Acao = 'Show report' }
            [pscustomobject]@{ Opcao = 'P'; Acao = 'Painel ao vivo (dashboard)' }
            [pscustomobject]@{ Opcao = 'H'; Acao = 'Help' }
        )
    }

    $selection = $null
    $menuTuiMjs = Join-Path $ProjectRoot "scripts\menu-tui.mjs"
    $hasTty = -not [Console]::IsInputRedirected
    $richMenuAvailable = (Test-Path $menuTuiMjs) -and $hasTty -and (Test-QgNodeSupportsRichTui)

    if ($richMenuAvailable) {
        $itemsJsonPath = [System.IO.Path]::GetTempFileName()
        try {
            $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
            [System.IO.File]::WriteAllText($itemsJsonPath, ($items | ConvertTo-Json), $utf8NoBom)
            $raw = & node $menuTuiMjs $itemsJsonPath 'Quality Gate - escolha uma ação'
            $selectedLine = $raw | Where-Object { $_ -match '^SELECTED:(.+)$' } | Select-Object -Last 1
            if ($selectedLine -match '^SELECTED:(.+)$') { $selection = $Matches[1] }
        } finally {
            Remove-Item -LiteralPath $itemsJsonPath -Force -ErrorAction SilentlyContinue
        }
    } else {
        Write-QgSection -Title 'Escolha uma ação' -Color 'Blue' -Icon '▤'
        foreach ($item in $items) {
            Write-Host ("    [{0}] {1}" -f $item.Opcao, $item.Acao) -ForegroundColor Gray
        }
        Write-Host ''
        $response = Read-Host 'Opção'
        if ($response) { $selection = $response.ToUpper().Trim() }
    }

    if ([string]::IsNullOrWhiteSpace($selection)) {
        Write-Host '  Nenhuma opção selecionada.' -ForegroundColor DarkGray
        return
    }

    switch ($selection) {
        'I' { Invoke-Init }
        'D' {
            Invoke-DoctorAction
            Show-QgAuthDiagnostic
        }
        'V' { Invoke-LocalValidateAction }
        'U' { Invoke-UpdateAction }
        'G' {
            $script:QgInitSummary = @()
            Invoke-GitHubSetupStep
            Write-InitSummary
        }
        'S' {
            $prNumber = if ($state.PrDetectado) { $state.PrDetectado } else { Resolve-QgPrNumber }
            if (-not $prNumber) { Write-Warning 'Número do PR não informado.'; return }
            $snapshotJs = Join-Path $ProjectRoot "scripts\pr-snapshot.cjs"
            if (-not (Test-Path $snapshotJs)) { Show-QgNotInstalled -MissingFile 'pr-snapshot.cjs'; return }
            $outputPath = Join-Path $ProjectRoot ".quality-gate\reports\pr-snapshot.json"
            $raw = & node $snapshotJs --pr $prNumber --json --output $outputPath
            if ($LASTEXITCODE -ne 0) {
                Write-Warning "pr-snapshot.cjs retornou $LASTEXITCODE"
                return
            }
            try {
                $snapshot = ($raw -join "`n") | ConvertFrom-Json
                Show-QgPrSnapshotSummary -Snapshot $snapshot
            } catch {
                Write-Host ($raw -join "`n")
            }
        }
        'B' {
            $prNumber = if ($state.PrDetectado) { $state.PrDetectado } else { Resolve-QgPrNumber }
            if (-not $prNumber) { Write-Warning 'Número do PR não informado.'; return }
            $babysitJs = Join-Path $ProjectRoot "scripts\babysit-loop.cjs"
            if (-not (Test-Path $babysitJs)) { Show-QgNotInstalled -MissingFile 'babysit-loop.cjs'; return }
            & node $babysitJs --pr $prNumber --once
        }
        'R' { Invoke-ReportAction }
        'F' { Invoke-FixAction }
        'K' { Invoke-HookAction -Action 'install' }
        'P' { Invoke-DashboardAction }
        'H' { Show-Help }
        default { Write-Warning "Opção '$selection' inválida." }
    }
}

# Resolve os caminhos importantes
# $PSScriptRoot é C:\caminho\Tooling\quality-gate\scripts. O pai é a raiz do template.
$TemplateRoot = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $TemplateRoot "scripts\setup.js"))) {
    # Fallback caso o localizador dinâmico falhe
    $TemplateRoot = "C:\caminho\Tooling\quality-gate"
}

$ProjectRoot = $pwd.Path

# Palavra solta (ex.: "qg help"): ajuda; desconhecida: ajuda e exit 2. Nunca vira -Hook.
if ($Rest) {
    $isHelp = $Rest[0] -in @('help', '-h', '--help', '/?', 'ajuda')
    if (-not $isHelp) {
        Write-Host ("  argumento desconhecido: {0}" -f ($Rest -join ' ')) -ForegroundColor Yellow
    }
    Show-Help
    if ($isHelp) { return }
    exit 2
}

if ($Help) {
    Show-Help
    return
}

function Write-QgNewCommand {
    param([Parameter(Mandatory=$true)][string]$Command)
    Write-QgHint -Text ("-> comando novo, sem PowerShell: {0}" -f $Command) -Color 'Yellow'
}

# -Init delega para o qg init em Node (scripts/init.cjs): o wizard antigo virou --mode personal.
# Inventário e paridade em specs/005-instalador-unico-poda/plan.md.
function Invoke-Init {
    $mode = if ($Company) { 'company' } else { 'personal' }
    $initArgs = @('init', '--mode', $mode, '--project', $ProjectRoot)
    if ($Company) {
        if ($RunsOn) { $initArgs += @('--runs-on', $RunsOn) }
        if ($Branches) { $initArgs += @('--branches', $Branches) }
        if ($SecretIgnore) { $initArgs += @('--secret-ignore', $SecretIgnore) }
    } else {
        if ($Sonar) { $initArgs += '--sonar' }
        if ($SonarOrg) { $initArgs += @('--sonar-org', $SonarOrg) }
        if ($Repo) { $initArgs += @('--repo', $Repo) }
        if ($SkipCodex) { $initArgs += '--skip-codex' }
        if ($SkipGitHub) { $initArgs += '--skip-github' }
    }
    if ($SkipBaseline) { $initArgs += '--skip-baseline' }
    if ($DryRun) { $initArgs += '--dry-run' }
    if ($Force) { $initArgs += '--force' }
    Write-QgNewCommand ("qg {0}" -f (($initArgs | Where-Object { $_ -ne $ProjectRoot -and $_ -ne '--project' }) -join ' '))
    & node (Join-Path $TemplateRoot 'scripts\qg.cjs') @initArgs
    $script:QgInitExit = $LASTEXITCODE
    if ($script:QgInitExit -eq 0 -and -not $DryRun -and -not $SkipCommit) {
        Write-QgHint -Text 'o init não commita: revise com git status e commite.'
    }
}

if ($Init) {
    Invoke-Init
    exit $script:QgInitExit
}

# ── Ações de rotina ───────────────────────────────────────
$doctorJs = Join-Path $ProjectRoot "scripts\doctor.cjs"
$gateJs   = Join-Path $ProjectRoot "scripts\quality-gate.js"

# Write-Error sob $ErrorActionPreference = 'Stop' (topo do arquivo) não é um aviso —
# vira exceção terminante e despeja stack trace completo no usuário. Esse indicativo
# usa só Write-Host (não-terminante) com o mesmo kit visual do resto do qg.
function Show-QgNotInstalled {
    param([Parameter(Mandatory=$true)][string]$MissingFile)
    Write-QgHeader -Title 'Quality Gate não encontrado aqui' -Color 'Yellow' -Icon '⚠'
    Write-QgKeyValue -Label 'Pasta atual' -Value $ProjectRoot -Color 'Gray'
    Write-QgKeyValue -Label 'Ausente' -Value ("scripts/{0}" -f $MissingFile) -Color 'DarkGray'
    Write-Host ''
    Write-QgHint -Text 'Rode qg-init aqui para instalar, ou cd até um projeto já instalado.' -Color 'Yellow'
    Write-Host ''
}

# Extraídas em funções para serem reusadas tanto pelas flags (-Doctor/-Check/-Update/-Report)
# quanto pelo menu interativo (Invoke-QgMenu) sem duplicar o header colorido de cada ação.
function Invoke-DoctorAction {
    if (-not (Test-Path $doctorJs)) {
        Show-QgNotInstalled -MissingFile 'doctor.cjs'
        return
    }
    Write-Host "🔍 Executando diagnóstico (doctor.cjs --dry-run)..." -ForegroundColor Cyan
    & node $doctorJs --dry-run
}

function Invoke-CheckAction {
    if (-not (Test-Path $gateJs)) {
        Show-QgNotInstalled -MissingFile 'quality-gate.js'
        return
    }
    Write-Host "⚖️  Comparando métricas com o baseline..." -ForegroundColor Cyan
    & node $gateJs check
}

function Invoke-UpdateAction {
    if (-not (Test-Path $gateJs)) {
        Show-QgNotInstalled -MissingFile 'quality-gate.js'
        return
    }
    Write-Host "🔄 Atualizando baseline com métricas do projeto atual..." -ForegroundColor Cyan
    & node $gateJs update
}

function Invoke-ReportAction {
    if (-not (Test-Path $gateJs)) {
        Show-QgNotInstalled -MissingFile 'quality-gate.js'
        return
    }
    Write-Host "📊 Exibindo relatório de qualidade..." -ForegroundColor Cyan
    & node $gateJs report
}

function Invoke-QgProjectCli {
    param([Parameter(Mandatory=$true)][string[]]$Arguments)
    $qgJs = Join-Path $ProjectRoot 'scripts\qg.cjs'
    if (-not (Test-Path $qgJs)) {
        Show-QgNotInstalled -MissingFile 'qg.cjs'
        return
    }
    Write-QgNewCommand ("qg {0}" -f ($Arguments -join ' '))
    & node $qgJs @Arguments
}

function Invoke-HookAction {
    param([string]$Action = 'install')
    $hookArgs = @('hook', $Action, '--root', $ProjectRoot)
    if ($Force) { $hookArgs += '--force' }
    Invoke-QgProjectCli -Arguments $hookArgs
}

function Invoke-FixAction {
    Invoke-QgProjectCli -Arguments @('fix')
}

function Invoke-LocalValidateAction {
    $localValidate = Join-Path $ProjectRoot "scripts\local-validate.cjs"
    if (-not (Test-Path $localValidate)) {
        Show-QgNotInstalled -MissingFile 'local-validate.cjs'
        return
    }
    Write-Host "🧪 Rodando validação local de PR (local-validate.cjs)..." -ForegroundColor Cyan
    & node $localValidate --project $ProjectRoot --profile pr --json
}

function Test-QgNodeSupportsRichTui {
    try {
        $version = (& node --version) -replace '^v', ''
        $major = [int]($version -split '\.')[0]
        return $major -ge 22
    } catch {
        return $false
    }
}

function Invoke-DashboardAction {
    $dashboardJs = Join-Path $ProjectRoot "scripts\dashboard.cjs"
    if (-not (Test-Path $dashboardJs)) {
        Show-QgNotInstalled -MissingFile 'dashboard.cjs'
        return
    }

    # Modo rico (ink/React, ver dashboard-src/app.jsx) só quando o bundle existe, o Node
    # é >=22 (exigencia do ink) e ha um TTY de verdade (raw mode nao funciona em pipe/CI —
    # cai pro modo texto de qualquer forma nesses casos, sem erro visivel ao usuario).
    $dashboardTuiMjs = Join-Path $ProjectRoot "scripts\dashboard-tui.mjs"
    $hasTty = -not [Console]::IsInputRedirected
    if ((Test-Path $dashboardTuiMjs) -and $hasTty -and (Test-QgNodeSupportsRichTui)) {
        & node $dashboardTuiMjs $ProjectRoot
        return
    }

    # Sem -Cyan/Write-Host aqui: dashboard.cjs assume a tela (console.clear() a cada refresh),
    # uma linha de intro antes so ficaria visivel por um instante e some no primeiro clear.
    & node $dashboardJs $ProjectRoot
}

if ($Fix) { Invoke-FixAction; exit $LASTEXITCODE }
if ($Hook) { Invoke-HookAction -Action $Hook; exit $LASTEXITCODE }
if ($Doctor) { Invoke-DoctorAction; return }
if ($Check) { Invoke-CheckAction; return }
if ($Update) { Invoke-UpdateAction; return }
if ($Dashboard) { Invoke-DashboardAction; return }
if ($Report) {
    Invoke-ReportAction
    return
}

# Se nenhuma flag de ação for passada, abre o menu interativo (Slice 7)
Invoke-QgMenu
