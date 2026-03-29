param(
  [ValidateSet('win', 'mac')]
  [string]$Target = 'win',
  [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$nodeDir = 'C:\Program Files\nodejs'
$npmCmd = Join-Path $nodeDir 'npm.cmd'

if (-not (Test-Path -LiteralPath $npmCmd)) {
  throw "npm.cmd was not found at $npmCmd"
}

$env:Path = "$nodeDir;$env:Path"
Set-Location -LiteralPath $projectRoot

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'node_modules'))) {
  & $npmCmd install
}

& $npmCmd run generate:icon

if (-not $SkipTests) {
  & $npmCmd test
}

if ($Target -eq 'mac' -and -not $IsMacOS) {
  throw 'DMG packaging must be run on macOS. Use npm run dist:mac on a Mac or the GitHub Actions workflow in this repo.'
}

if ($Target -eq 'win') {
  & $npmCmd run dist:win
  exit $LASTEXITCODE
}

& $npmCmd run dist:mac
