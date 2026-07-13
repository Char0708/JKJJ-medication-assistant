param(
  [ValidateSet('Init', 'Start', 'Stop', 'Status', 'Check', 'Worker')]
  [string]$Action = 'Status',
  [string]$MySqlBase = 'F:\Program Files\MySQL\MySQL Server 8.4'
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'This script requires PowerShell 7 (pwsh).' }

$moduleRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backendRoot = Join-Path $moduleRoot 'backend'
$prototypeRoot = Join-Path $moduleRoot 'prototype'
$manualRoot = Join-Path $moduleRoot 'manual-library'
$miniappRoot = Join-Path $moduleRoot 'miniapp'
$localRoot = Join-Path $backendRoot '.local'
$pidPath = Join-Path $localRoot 'backend.pid'
$stdoutPath = Join-Path $localRoot 'backend.stdout.log'
$stderrPath = Join-Path $localRoot 'backend.stderr.log'
$serverLauncherPath = Join-Path $backendRoot 'scripts\spawn-server.mjs'
$mysqlScript = Join-Path $backendRoot 'scripts\local-mysql.ps1'

function Assert-WorkspacePath([string]$Path) {
  $resolvedModule = [IO.Path]::GetFullPath($moduleRoot).TrimEnd('\') + '\'
  $resolvedPath = [IO.Path]::GetFullPath($Path)
  if (-not $resolvedPath.StartsWith($resolvedModule, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Path escaped medication-assistant workspace: $resolvedPath"
  }
}

function Invoke-Checked([string]$FilePath, [string[]]$Arguments, [string]$WorkingDirectory) {
  Push-Location $WorkingDirectory
  try {
    & $FilePath @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$FilePath failed with exit code $LASTEXITCODE in $WorkingDirectory" }
  } finally { Pop-Location }
}

function Get-BackendProcess {
  if (-not (Test-Path -LiteralPath $pidPath)) { return $null }
  $pidValue = (Get-Content -LiteralPath $pidPath -Raw -Encoding utf8).Trim()
  if ($pidValue -notmatch '^\d+$') { return $null }
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $pidValue" -ErrorAction SilentlyContinue
  if (-not $process) { return $null }
  $expected = [Regex]::Escape($serverLauncherPath)
  if ($process.Name -ne 'node.exe' -or $process.CommandLine -notmatch $expected) { return $null }
  return $process
}

function Get-Port3000Listener {
  try {
    return Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction Stop | Select-Object -First 1
  } catch { return $null }
}

function Wait-ForHealth {
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    try {
      $health = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 2
      if ($health.status -eq 'ok' -and $health.database -eq 'mysql') { return $health }
    } catch { Start-Sleep -Milliseconds 250 }
  }
  $tail = if (Test-Path -LiteralPath $stderrPath) { (Get-Content -LiteralPath $stderrPath -Tail 20) -join "`n" } else { 'No backend stderr log.' }
  throw "Backend health check timed out.`n$tail"
}

function Initialize-Phase1 {
  Write-Output 'Installing locked dependencies for backend, resident page, WeChat mini program and manual library.'
  foreach ($directory in @($backendRoot, $prototypeRoot, $manualRoot, $miniappRoot)) {
    Invoke-Checked 'npm' @('ci') $directory
  }
  Invoke-Checked 'pwsh' @('-NoLogo', '-NoProfile', '-File', $mysqlScript, '-Action', 'Init', '-MySqlBase', $MySqlBase) $backendRoot
  Invoke-Checked 'npm' @('run', 'db:init') $backendRoot
  Invoke-Checked 'npm' @('run', 'build') $prototypeRoot
  Invoke-Checked 'npm' @('run', 'build:mp-weixin') $miniappRoot
  Write-Output 'Phase 1 initialized with deterministic fictional data. No production provider was contacted.'
}

function Start-Phase1 {
  New-Item -ItemType Directory -Path $localRoot -Force | Out-Null
  Assert-WorkspacePath $localRoot
  Invoke-Checked 'pwsh' @('-NoLogo', '-NoProfile', '-File', $mysqlScript, '-Action', 'Start', '-MySqlBase', $MySqlBase) $backendRoot
  if (-not (Test-Path -LiteralPath (Join-Path $prototypeRoot 'dist\index.html'))) {
    Invoke-Checked 'npm' @('run', 'build') $prototypeRoot
  }
  $existing = Get-BackendProcess
  if (-not $existing) {
    if (Test-Path -LiteralPath $pidPath) { Remove-Item -LiteralPath $pidPath -Force }
    $listener = Get-Port3000Listener
    if ($listener) {
      throw "Port 3000 is owned by unrecorded PID $($listener.OwningProcess); stop it explicitly before Phase 1 Start."
    }
    $nodePath = (Get-Command node -ErrorAction Stop).Source
    $commandLine = '"' + $nodePath + '" "' + $serverLauncherPath + '"'
    $created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
      CommandLine = $commandLine
      CurrentDirectory = $backendRoot
    }
    if ($created.ReturnValue -ne 0 -or -not $created.ProcessId) {
      throw "Detached backend launcher failed with Win32 result $($created.ReturnValue)."
    }
    $process = Get-Process -Id ([int]$created.ProcessId) -ErrorAction SilentlyContinue
    if (-not $process) { throw 'Detached backend process exited before its PID could be recorded.' }
    [IO.File]::WriteAllText($pidPath, [string]$process.Id, [Text.UTF8Encoding]::new($false))
    Start-Sleep -Milliseconds 250
    if ($process.HasExited) {
      $tail = if (Test-Path -LiteralPath $stderrPath) { (Get-Content -LiteralPath $stderrPath -Tail 20) -join "`n" } else { 'No backend stderr log.' }
      throw "Backend exited during startup.`n$tail"
    }
  }
  $health = Wait-ForHealth
  Write-Output "Phase 1 running: resident http://127.0.0.1:3000/ ; demo admin http://127.0.0.1:3000/admin/ ; timezone $($health.timezone)."
}

function Stop-Phase1 {
  $process = Get-BackendProcess
  if ($process) {
    Stop-Process -Id $process.ProcessId -ErrorAction Stop
    try { Wait-Process -Id $process.ProcessId -Timeout 10 -ErrorAction SilentlyContinue } catch { }
    Write-Output 'Medication assistant backend stopped.'
  } else { Write-Output 'Medication assistant backend is not running under the recorded workspace PID.' }
  if (Test-Path -LiteralPath $pidPath) { Remove-Item -LiteralPath $pidPath -Force }
  Invoke-Checked 'pwsh' @('-NoLogo', '-NoProfile', '-File', $mysqlScript, '-Action', 'Stop', '-MySqlBase', $MySqlBase) $backendRoot
}

function Check-Phase1 {
  $health = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 5
  $headers = @{ 'X-Demo-Actor-Id' = 'user-self' }
  $adminHeaders = @{ 'X-Demo-Actor-Id' = 'user-admin' }
  $people = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/service-people' -Headers $headers -TimeoutSec 5
  $today = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/subjects/self/today' -Headers $headers -TimeoutSec 5
  $overview = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/admin/overview' -Headers $adminHeaders -TimeoutSec 5
  $resident = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/' -TimeoutSec 5
  $adminPage = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/admin/' -TimeoutSec 5
  if ($health.status -ne 'ok' -or $health.database -ne 'mysql') { throw 'Health contract failed.' }
  if (-not $people.data -or $people.data.Count -lt 1) { throw 'Service people contract failed.' }
  if ($null -eq $today.data) { throw 'Today reminder contract failed.' }
  if (-not $overview.data.simulation) { throw 'Admin overview is missing the simulation boundary.' }
  if ($resident.StatusCode -ne 200 -or $adminPage.StatusCode -ne 200) { throw 'Resident or admin page did not return HTTP 200.' }
  Write-Output "CHECK PASS: health=mysql, servicePeople=$($people.data.Count), todayInstances=$($today.data.Count), simulatedAdmin=true, resident/admin HTTP 200."
}

function Show-Status {
  Invoke-Checked 'pwsh' @('-NoLogo', '-NoProfile', '-File', $mysqlScript, '-Action', 'Status', '-MySqlBase', $MySqlBase) $backendRoot
  $process = Get-BackendProcess
  if ($process) {
    Write-Output "Backend PID $($process.ProcessId) is running."
    try { Check-Phase1 } catch { Write-Output "Backend process exists but health check failed: $($_.Exception.Message)" }
  } else { Write-Output 'Backend is stopped.' }
}

foreach ($path in @($backendRoot, $prototypeRoot, $manualRoot, $miniappRoot, $localRoot, $pidPath)) { Assert-WorkspacePath $path }
switch ($Action) {
  'Init' { Initialize-Phase1 }
  'Start' { Start-Phase1 }
  'Stop' { Stop-Phase1 }
  'Status' { Show-Status }
  'Check' { Check-Phase1 }
  'Worker' { Invoke-Checked 'npm' @('run', 'worker:once') $backendRoot }
}
