param(
  [ValidateSet('Init', 'Start', 'Stop', 'Status')]
  [string]$Action = 'Status',
  [string]$MySqlBase = 'F:\Program Files\MySQL\MySQL Server 8.4',
  [int]$Port = 3307
)

$ErrorActionPreference = 'Stop'
$backendRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$localRoot = Join-Path $backendRoot '.local'
$dataDir = Join-Path $localRoot 'mysql-data'
$iniPath = Join-Path $localRoot 'my.ini'
$pidPath = Join-Path $localRoot 'mysql.pid'
$logPath = Join-Path $localRoot 'mysql-error.log'
$envPath = Join-Path $backendRoot '.env'
$mysqld = Join-Path $MySqlBase 'bin\mysqld.exe'
$mysql = Join-Path $MySqlBase 'bin\mysql.exe'
$mysqladmin = Join-Path $MySqlBase 'bin\mysqladmin.exe'

function Assert-Paths {
  if (-not (Test-Path -LiteralPath $mysqld)) { throw "mysqld.exe not found: $mysqld" }
  New-Item -ItemType Directory -Path $localRoot -Force | Out-Null
  $resolvedBackend = [IO.Path]::GetFullPath($backendRoot).TrimEnd('\') + '\'
  $resolvedLocal = [IO.Path]::GetFullPath($localRoot).TrimEnd('\') + '\'
  if (-not $resolvedLocal.StartsWith($resolvedBackend, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Local MySQL directory escaped the backend workspace.'
  }
}

function Write-Ini {
  $base = $MySqlBase.Replace('\', '/')
  $data = $dataDir.Replace('\', '/')
  $pidFile = $pidPath.Replace('\', '/')
  $log = $logPath.Replace('\', '/')
  $content = @"
[mysqld]
basedir=$base
datadir=$data
port=$Port
bind-address=127.0.0.1
mysqlx=0
character-set-server=utf8mb4
collation-server=utf8mb4_0900_ai_ci
default-time-zone=+00:00
max-connections=50
local-infile=0
pid-file=$pidFile
log-error=$log
"@
  [IO.File]::WriteAllText($iniPath, $content, [Text.UTF8Encoding]::new($false))
}

function Test-Running {
  try {
    $listener = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop | Select-Object -First 1
    return $null -ne $listener
  } catch { return $false }
}

function Start-LocalMySql {
  if (Test-Running) { return }
  if (-not (Test-Path -LiteralPath (Join-Path $dataDir 'mysql'))) {
    throw 'MySQL data directory is not initialized. Run with -Action Init.'
  }
  $argument = "--defaults-file=`"$iniPath`""
  Start-Process -FilePath $mysqld -ArgumentList $argument -WorkingDirectory $MySqlBase -WindowStyle Hidden | Out-Null
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    if (Test-Running) { return }
    Start-Sleep -Milliseconds 250
  }
  $tail = if (Test-Path -LiteralPath $logPath) { (Get-Content -LiteralPath $logPath -Tail 20) -join "`n" } else { 'No error log.' }
  throw "MySQL failed to start.`n$tail"
}

function Get-EnvMap {
  $map = @{}
  if (Test-Path -LiteralPath $envPath) {
    foreach ($line in Get-Content -LiteralPath $envPath -Encoding utf8) {
      if ($line -match '^([^#=]+)=(.*)$') { $map[$matches[1].Trim()] = $matches[2] }
    }
  }
  return $map
}

function New-Secret {
  $bytes = [byte[]]::new(24)
  [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
  return [Convert]::ToHexString($bytes).ToLowerInvariant()
}

function Initialize-LocalMySql {
  Assert-Paths
  Write-Ini
  if (-not (Test-Path -LiteralPath (Join-Path $dataDir 'mysql'))) {
    New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
    & $mysqld "--defaults-file=$iniPath" --initialize-insecure --console
    if ($LASTEXITCODE -ne 0) { throw "MySQL initialization failed with exit code $LASTEXITCODE" }
  }
  Start-LocalMySql
  $existing = Get-EnvMap
  $appPassword = if ($existing.DB_PASSWORD) { $existing.DB_PASSWORD } else { New-Secret }
  $adminPassword = if ($existing.DB_ADMIN_PASSWORD) { $existing.DB_ADMIN_PASSWORD } else { New-Secret }
  $rootArgs = @('--protocol=tcp', '--host=localhost', "--port=$Port", '--user=root', '--batch', '--skip-column-names')
  $sql = @"
CREATE DATABASE IF NOT EXISTS jkjj_medication_assistant CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'jkjj_medication'@'127.0.0.1' IDENTIFIED BY '$appPassword';
ALTER USER 'jkjj_medication'@'127.0.0.1' IDENTIFIED BY '$appPassword';
GRANT ALL PRIVILEGES ON jkjj_medication_assistant.* TO 'jkjj_medication'@'127.0.0.1';
ALTER USER 'root'@'localhost' IDENTIFIED BY '$adminPassword';
FLUSH PRIVILEGES;
"@
  $previousMysqlPwd = $env:MYSQL_PWD
  try {
    if ($existing.DB_ADMIN_PASSWORD) { $env:MYSQL_PWD = $existing.DB_ADMIN_PASSWORD } else { $env:MYSQL_PWD = $null }
    $sql | & $mysql @rootArgs
    if ($LASTEXITCODE -ne 0) { throw "MySQL bootstrap SQL failed with exit code $LASTEXITCODE" }
  } finally {
    $env:MYSQL_PWD = $previousMysqlPwd
  }

  $showApiBase = if ($existing.SHOWAPI_DRUG_API_BASE_URL) { $existing.SHOWAPI_DRUG_API_BASE_URL } else { 'https://route.showapi.com' }
  $showApiKey = if ($existing.SHOWAPI_DRUG_API_APPKEY) { $existing.SHOWAPI_DRUG_API_APPKEY } else { '' }
  $prototypeEnv = Join-Path $backendRoot '..\prototype\.env.local'
  if (-not $showApiKey -and (Test-Path -LiteralPath $prototypeEnv)) {
    foreach ($line in Get-Content -LiteralPath $prototypeEnv -Encoding utf8) {
      if ($line -match '^SHOWAPI_DRUG_API_APPKEY=(.+)$') { $showApiKey = $matches[1].Trim() }
      if ($line -match '^SHOWAPI_DRUG_API_BASE_URL=(.+)$') { $showApiBase = $matches[1].Trim() }
    }
  }
  $envContent = @"
NODE_ENV=development
PORT=3000
APP_TIMEZONE=Asia/Shanghai
DEMO_ACTOR_ID=user-self
DB_HOST=127.0.0.1
DB_PORT=$Port
DB_NAME=jkjj_medication_assistant
DB_USER=jkjj_medication
DB_PASSWORD=$appPassword
DB_ADMIN_PASSWORD=$adminPassword
DB_CONNECTION_LIMIT=10
OUTBOX_POLL_MS=5000
OUTBOX_MAX_ATTEMPTS=3
OUTBOX_RETRY_BASE_SECONDS=2
REMINDER_GENERATION_DAYS=35
SHOWAPI_DRUG_API_BASE_URL=$showApiBase
SHOWAPI_DRUG_API_APPKEY=$showApiKey
"@
  [IO.File]::WriteAllText($envPath, $envContent, [Text.UTF8Encoding]::new($false))
  Write-Output "Local MySQL initialized on 127.0.0.1:$Port; credentials stored in ignored backend/.env."
}

function Stop-LocalMySql {
  if (-not (Test-Running)) { Write-Output 'Local MySQL is not running.'; return }
  $mysqlPid = $null
  if (Test-Path -LiteralPath $pidPath) {
    $pidValue = (Get-Content -LiteralPath $pidPath -Raw -Encoding utf8).Trim()
    if ($pidValue -match '^\d+$') { $mysqlPid = [int]$pidValue }
  }
  $envMap = Get-EnvMap
  if (-not $envMap.DB_ADMIN_PASSWORD) { throw 'DB_ADMIN_PASSWORD is missing from backend/.env.' }
  $previousMysqlPwd = $env:MYSQL_PWD
  try {
    $env:MYSQL_PWD = $envMap.DB_ADMIN_PASSWORD
    & $mysqladmin --protocol=tcp --host=localhost "--port=$Port" --user=root shutdown
    if ($LASTEXITCODE -ne 0) { throw "MySQL shutdown failed with exit code $LASTEXITCODE" }
  } finally {
    $env:MYSQL_PWD = $previousMysqlPwd
  }
  if ($mysqlPid) {
    try { Wait-Process -Id $mysqlPid -Timeout 30 -ErrorAction SilentlyContinue } catch { }
  }
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline -and (Test-Running)) { Start-Sleep -Milliseconds 250 }
  if (Test-Running) { throw 'MySQL shutdown timed out; refusing an unsafe immediate restart.' }
  Write-Output 'Local MySQL stopped.'
}

Assert-Paths
switch ($Action) {
  'Init' { Initialize-LocalMySql }
  'Start' { Write-Ini; Start-LocalMySql; Write-Output "Local MySQL started on 127.0.0.1:$Port." }
  'Stop' { Stop-LocalMySql }
  'Status' {
    if (Test-Running) { Write-Output "Local MySQL is listening on 127.0.0.1:$Port." }
    else { Write-Output 'Local MySQL is stopped.' }
  }
}
