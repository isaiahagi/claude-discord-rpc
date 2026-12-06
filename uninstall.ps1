<#
.SYNOPSIS
  Stops the presence and removes what install.ps1 added.
.PARAMETER Purge
  Also delete the cost history and logs.
#>
[CmdletBinding()]
param(
    [switch]$Purge,
    [switch]$KeepAutostart,
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'claude-discord-rpc\app')
)
$ErrorActionPreference = 'Stop'

# Changes made from inside the Claude desktop app stay private to it (see install.ps1).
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
if (-not $KeepAutostart -and (Test-ClaudeAppSandbox)) {
    throw 'This window runs inside the Claude app. Run this from a normal PowerShell window.'
}

$cli =Join-Path $InstallDir 'src\cli.mjs'
$node = (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if ($node -and (Test-Path $cli)) {
    & $node $cli stop | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The running presence did not stop. Close it and try again.' }
}

if (-not $KeepAutostart) {
    Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ClaudeDiscordRPC' -ErrorAction SilentlyContinue
}

# Only delete a folder that is verifiably this app.
$manifest = Join-Path $InstallDir 'package.json'
if ((Test-Path $manifest) -and ((Get-Content $manifest -Raw | ConvertFrom-Json).name -eq 'claude-discord-rpc')) {
    Set-Location $env:TEMP
    Remove-Item $InstallDir -Recurse -Force
    Write-Host "Removed $InstallDir"
}

if ($Purge) {
    $data = Join-Path $env:LOCALAPPDATA 'claude-discord-rpc\data'
    if (Test-Path $data) {
        Remove-Item $data -Recurse -Force
        Write-Host "Removed $data"
    }
}
Write-Host 'Uninstalled.'
