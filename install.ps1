<#
.SYNOPSIS
  Installs the Claude Code Discord Rich Presence for the current Windows user.
.DESCRIPTION
  Copies the app to %LOCALAPPDATA%\claude-discord-rpc\app, adds a sign-in entry under
  HKCU\...\Run (no admin rights needed) and starts it hidden. Claude Code settings are
  not touched. Run uninstall.ps1 to reverse it.
.EXAMPLE
  .\install.ps1 -AssetBaseUrl https://raw.githubusercontent.com/you/claude-rpc-icons/main/
#>
[CmdletBinding()]
param(
    [string]$AssetBaseUrl,
    [switch]$NoAutostart,
    [switch]$NoStart,
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'claude-discord-rpc\app')
)
$ErrorActionPreference = 'Stop'

# The Claude desktop app keeps what it writes under AppData to itself, so changes made from
# inside it (its Terminal panel included) are invisible to Windows at sign-in.
function Test-ClaudeAppSandbox {
    $name = "claude-rpc-probe-$([guid]::NewGuid().ToString('N')).tmp"
    $probe = Join-Path $env:LOCALAPPDATA $name
    Set-Content $probe 'probe'
    try {
        $packages = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Packages') -Directory -Filter 'Claude_*' -ErrorAction SilentlyContinue
        return [bool]($packages | Where-Object { Test-Path (Join-Path $_.FullName "LocalCache\Local\$name") })
    } finally {
        Remove-Item $probe -Force -Confirm:$false
    }
}
if (-not $NoAutostart -and (Test-ClaudeAppSandbox)) {
    throw 'This window runs inside the Claude app. Double-click install.cmd in File Explorer, or run this from a normal PowerShell window.'
}

$node =(Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $node) { throw 'Node.js 20 or newer is required: https://nodejs.org' }
$major = [int]((& $node --version) -replace '^v(\d+)\..*$', '$1')
if ($major -lt 20) { throw "Node.js 20 or newer is required (found version $major)." }

$cli = Join-Path $InstallDir 'src\cli.mjs'
if (Test-Path $cli) {
    & $node $cli stop | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The running presence did not stop. Close it and try again.' }
}

New-Item -ItemType Directory -Force $InstallDir | Out-Null
$sameFolder = (Resolve-Path $InstallDir).Path -eq (Resolve-Path $PSScriptRoot).Path
if (-not $sameFolder) {
    # Copies over the top of an older install; nothing is deleted and config.json is kept.
    foreach ($folder in 'src', 'assets', 'tools') {
        $target = Join-Path $InstallDir $folder
        New-Item -ItemType Directory -Force $target | Out-Null
        Copy-Item (Join-Path $PSScriptRoot "$folder\*") $target -Recurse -Force
    }
    foreach ($file in 'package.json', 'config.example.json', 'README.md', 'install.cmd', 'install.ps1', 'uninstall.ps1') {
        Copy-Item (Join-Path $PSScriptRoot $file) $InstallDir -Force
    }
}

$config = Join-Path $InstallDir 'config.json'
if (-not (Test-Path $config)) {
    $own = Join-Path $PSScriptRoot 'config.json'
    $template = if (Test-Path $own) { $own } else { Join-Path $InstallDir 'config.example.json' }
    Copy-Item $template $config
}
& $node $cli upgrade-config
if ($LASTEXITCODE -ne 0) { throw "Could not update $config. Check that it is valid JSON." }
if ($AssetBaseUrl) {
    & $node $cli set-assets $AssetBaseUrl
    if ($LASTEXITCODE -ne 0) { throw 'AssetBaseUrl must be an https:// folder URL.' }
}

$conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
if (-not $NoAutostart) {
    $command = "`"$conhost`" --headless `"$node`" `"$cli`" start"
    Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ClaudeDiscordRPC' -Value $command
    Write-Host 'Starts automatically when you sign in to Windows.'
}
if (-not $NoStart) {
    Start-Process $conhost -ArgumentList '--headless', "`"$node`"", "`"$cli`"", 'start' -WindowStyle Hidden
    Write-Host 'Presence started.'
}
Write-Host "Installed to $InstallDir"
if (-not $AssetBaseUrl -and -not (Select-String -Path $config -Pattern '"baseUrl":\s*"https' -Quiet)) {
    Write-Warning 'No icon folder set yet, so Discord shows no images. See "Hosting the icons" in README.md.'
}
