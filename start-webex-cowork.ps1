param(
  [switch]$Check,
  [switch]$Fake,
  [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$nodeDir = 'C:\Program Files\nodejs'
$npmCmd = Join-Path $nodeDir 'npm.cmd'
$defaultProxyUrl = 'http://127.0.0.1:7890'

if (-not (Test-Path -LiteralPath $npmCmd)) {
  throw "npm.cmd was not found at $npmCmd"
}

$env:Path = "$nodeDir;$env:Path"
Set-Location -LiteralPath $projectRoot

if (-not $SkipInstall -and -not (Test-Path -LiteralPath (Join-Path $projectRoot 'node_modules'))) {
  & $npmCmd install
}

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'build\\icon.png'))) {
  & $npmCmd run generate:icon
}

if (-not $Fake -and -not $env:WEBEX_COWORK_PROXY_URL) {
  try {
    if (Test-NetConnection -ComputerName '127.0.0.1' -Port 7890 -InformationLevel Quiet) {
      $env:WEBEX_COWORK_PROXY_URL = $defaultProxyUrl
    }
  } catch {
    # Ignore proxy probing issues and fall back to direct access.
  }
}

if (-not $env:WEBEX_COWORK_MODEL) {
  $env:WEBEX_COWORK_MODEL = 'gpt-5.4'
}

if ($Fake) {
  $env:WEBEX_COWORK_PROVIDER = 'fake'
}

if ($Check) {
  $providerName = if ($env:WEBEX_COWORK_PROVIDER) { $env:WEBEX_COWORK_PROVIDER } else { 'openai' }
  Write-Host "Project root: $projectRoot"
  Write-Host "npm: $npmCmd"
  Write-Host "Provider: $providerName"
  Write-Host "OPENAI_API_KEY configured: $([bool]($env:OPENAI_API_KEY -or $env:WEBEX_COWORK_OPENAI_API_KEY))"
  Write-Host "WEBEX_COWORK_PROXY_URL: $env:WEBEX_COWORK_PROXY_URL"
  Write-Host "WEBEX_COWORK_MODEL: $env:WEBEX_COWORK_MODEL"
  exit 0
}

& $npmCmd start
