$ErrorActionPreference = 'Stop'
$moduleRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$allowedSecretFiles = @(
  (Join-Path $moduleRoot 'backend\.env'),
  (Join-Path $moduleRoot 'prototype\.env.local')
)
$secretValues = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
foreach ($file in $allowedSecretFiles) {
  if (-not (Test-Path -LiteralPath $file)) { continue }
  foreach ($line in Get-Content -LiteralPath $file -Encoding utf8) {
    if ($line -match '^(DB_PASSWORD|DB_ADMIN_PASSWORD|SHOWAPI_DRUG_API_APPKEY)=(.+)$' -and $matches[2].Length -ge 8) {
      [void]$secretValues.Add($matches[2])
    }
  }
}

$extensions = @('.js','.mjs','.vue','.json','.md','.html','.css','.sql','.ps1','.env','.example','.txt')
$violations = @()
$files = Get-ChildItem -LiteralPath $moduleRoot -Recurse -File | Where-Object {
  $_.FullName -notmatch '[\\/](node_modules|\.local)[\\/]' -and
  $_.FullName -notin $allowedSecretFiles -and
  ($extensions -contains $_.Extension -or $_.Name -like '.env*')
}
foreach ($file in $files) {
  $content = [IO.File]::ReadAllText($file.FullName)
  foreach ($secret in $secretValues) {
    if ($content.Contains($secret, [StringComparison]::Ordinal)) {
      $violations += $file.FullName
      break
    }
  }
  if ($content -match '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----') {
    $violations += $file.FullName
  }
}
if ($violations.Count) {
  $violations | Sort-Object -Unique | ForEach-Object { Write-Error "Credential material detected outside allowed local env files: $_" }
  exit 1
}
Write-Output "Credential scan passed: $($files.Count) source/build/document files checked; local env files excluded."
