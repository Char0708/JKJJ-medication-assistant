param(
  [string]$EvidenceDirectory = '',
  [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'This script requires PowerShell 7 (pwsh).' }
$moduleRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$evidenceRoot = if ($EvidenceDirectory) {
  [IO.Path]::GetFullPath($EvidenceDirectory)
} else {
  Join-Path $moduleRoot ('acceptance-evidence\' + (Get-Date -Format 'yyyy-MM-dd-HHmmss'))
}
$resolvedModule = [IO.Path]::GetFullPath($moduleRoot).TrimEnd('\') + '\'
if (-not $evidenceRoot.StartsWith($resolvedModule, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Evidence directory must stay inside medication-assistant.'
}
New-Item -ItemType Directory -Path $evidenceRoot -Force | Out-Null
Get-ChildItem -LiteralPath $evidenceRoot -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Extension -eq '.txt' -or $_.Name -eq 'manifest.json' } |
  Remove-Item -Force

function Invoke-Evidence([string]$Name, [string]$WorkingDirectory, [string]$FilePath, [string[]]$Arguments) {
  $outputPath = Join-Path $evidenceRoot "$Name.txt"
  Push-Location $WorkingDirectory
  try {
    & $FilePath @Arguments 2>&1 | Tee-Object -FilePath $outputPath
    if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE" }
  } finally { Pop-Location }
}

function Invoke-LifecycleEvidence([string]$Name, [string]$WorkingDirectory, [string]$FilePath, [string[]]$Arguments) {
  # Do not pipe a command that intentionally launches a background process into
  # Tee-Object. On Windows the background child can retain the anonymous pipe
  # handle and keep the acceptance runner waiting for EOF even after the
  # lifecycle command itself has exited. A file redirection has no such EOF
  # dependency and still provides complete evidence.
  $outputPath = Join-Path $evidenceRoot "$Name.txt"
  Push-Location $WorkingDirectory
  try {
    & $FilePath @Arguments *> $outputPath
    $exitCode = $LASTEXITCODE
    Get-Content -LiteralPath $outputPath -Encoding utf8
    if ($exitCode -ne 0) { throw "$Name failed with exit code $exitCode" }
  } finally { Pop-Location }
}

$phase1 = Join-Path $moduleRoot 'scripts\phase1.ps1'
$backend = Join-Path $moduleRoot 'backend'
$prototype = Join-Path $moduleRoot 'prototype'
$manual = Join-Path $moduleRoot 'manual-library'
$miniapp = Join-Path $moduleRoot 'miniapp'

if (-not $SkipInstall) { Invoke-Evidence '00-init' $moduleRoot 'pwsh' @('-NoLogo', '-NoProfile', '-File', $phase1, '-Action', 'Init') }
else { Invoke-Evidence '00-db-reset' $backend 'npm' @('run', 'db:init') }
Invoke-Evidence '01-backend-state-machine' $backend 'npm' @('run', 'test:unit')
Invoke-Evidence '02-backend-safety' $backend 'npm' @('run', 'test:safety')
Invoke-Evidence '03-backend-integration-17' $backend 'npm' @('run', 'test:integration')
Invoke-Evidence '04-phase1-security-acceptance' $backend 'npm' @('run', 'test:acceptance')
Invoke-Evidence '05-requirements-a01-a15' $backend 'npm' @('run', 'test:requirements')
Invoke-Evidence '06-requirements-s16-s17' $backend 'npm' @('run', 'test:supplemental')
Invoke-Evidence '07-openapi-contract' $backend 'npm' @('run', 'test:openapi')
Invoke-Evidence '08-frontend-tests' $prototype 'npm' @('test')
Invoke-Evidence '09-frontend-production-build' $prototype 'npm' @('run', 'build')
Invoke-Evidence '09a-miniapp-source-contract' $miniapp 'npm' @('test')
Invoke-Evidence '09b-miniapp-weixin-build' $miniapp 'npm' @('run', 'build:mp-weixin')
Invoke-Evidence '10-manual-library-tests' $manual 'npm' @('test')
Invoke-Evidence '11-showapi-pilot-10-of-10' $manual 'npm' @('run', 'validate')
Invoke-Evidence '12-legacy-pdf-evidence' $manual 'npm' @('run', 'validate:legacy-pdf')
Invoke-Evidence '13-worker-once' $backend 'npm' @('run', 'worker:once')
Invoke-Evidence '14-backend-audit' $backend 'npm' @('audit', '--audit-level=high')
Invoke-Evidence '15-frontend-audit' $prototype 'npm' @('audit', '--audit-level=high')
Invoke-Evidence '16-manual-audit' $manual 'npm' @('audit', '--audit-level=high')
Invoke-Evidence '16a-miniapp-runtime-audit' $miniapp 'npm' @('run', 'audit:runtime')
Invoke-Evidence '17-credential-scan' $backend 'pwsh' @('-NoLogo', '-NoProfile', '-File', (Join-Path $backend 'scripts\credential-scan.ps1'))
Invoke-Evidence '18-sensitive-log-scan' $backend 'npm' @('run', 'scan:sensitive-logs')
Invoke-Evidence '19-runtime-seed-reset' $backend 'npm' @('run', 'db:init')
Invoke-LifecycleEvidence '20-start' $moduleRoot 'pwsh' @('-NoLogo', '-NoProfile', '-File', $phase1, '-Action', 'Start')
Invoke-LifecycleEvidence '21-runtime-check' $moduleRoot 'pwsh' @('-NoLogo', '-NoProfile', '-File', $phase1, '-Action', 'Check')
Invoke-LifecycleEvidence '22-clean-stop' $moduleRoot 'pwsh' @('-NoLogo', '-NoProfile', '-File', $phase1, '-Action', 'Stop')
Invoke-LifecycleEvidence '23-restart' $moduleRoot 'pwsh' @('-NoLogo', '-NoProfile', '-File', $phase1, '-Action', 'Start')
Invoke-LifecycleEvidence '24-post-restart-check' $moduleRoot 'pwsh' @('-NoLogo', '-NoProfile', '-File', $phase1, '-Action', 'Check')

$manifest = @{
  generatedAt = (Get-Date).ToString('o')
  fictionalDataOnly = $true
  moduleRoot = '.'
  evidenceFiles = (Get-ChildItem -LiteralPath $evidenceRoot -File | Select-Object -ExpandProperty Name)
}
[IO.File]::WriteAllText((Join-Path $evidenceRoot 'manifest.json'), ($manifest | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
Write-Output "PHASE1 VERIFY PASS. Evidence: $evidenceRoot"
