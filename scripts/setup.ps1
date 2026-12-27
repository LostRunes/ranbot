# Installs everything Ranbot needs inside this folder. Safe to run again: finished parts are skipped.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1 [-NoShortcut] [-Opener]
# -Opener also installs the background watcher that opens Ranbot with Ctrl+Alt+Shift; it starts with Windows.
param([switch]$NoShortcut, [switch]$Opener)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path $PSScriptRoot
Set-Location $root
function Step($t) { Write-Host "`n== $t" }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" } }

Step 'Checking Node and .NET'
$missing = @()
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node -or [int]((node -v) -replace '^v(\d+).*', '$1') -lt 20) { $missing += 'Node 20 or newer:  winget install OpenJS.NodeJS.LTS' }
$dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
if (-not $dotnet -or -not (dotnet --list-sdks | Where-Object { [int]($_ -split '\.')[0] -ge 10 })) { $missing += '.NET 10 SDK:  winget install Microsoft.DotNet.SDK.10' }
if ($missing) {
  Write-Host 'MISSING. Install these, open a new terminal, then run this script again:'
  $missing | ForEach-Object { Write-Host "  $_" }
  exit 2
}
Write-Host 'OK'

Step 'Installing packages'
npm.cmd ci --no-fund --no-audit
Check 'npm ci'

Step 'Speech model (about 464 MB to download, once)'
$name = 'sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25'
$sha = '78e2b79fcf7271553a74402a76b771b09ea40117a39566a79f52235b23db6358'
if (Test-Path "models\$name\tokens.txt") { Write-Host 'Already there' }
else {
  New-Item -ItemType Directory -Force models | Out-Null
  $file = "models\$name.tar.bz2"
  curl.exe -L --fail --retry 3 -C - -sS -o $file "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$name.tar.bz2"
  Check 'Download'
  if ((Get-FileHash $file -Algorithm SHA256).Hash -ne $sha) { Remove-Item $file; throw 'The downloaded speech model is damaged. Run this script again.' }
  $part = 'models\unpacking'
  if (Test-Path $part) { Remove-Item $part -Recurse -Force }
  New-Item -ItemType Directory $part | Out-Null
  & "$env:SystemRoot\System32\tar.exe" -xf $file -C $part
  Check 'Unpacking'
  Move-Item "$part\$name" "models\$name"
  Remove-Item $part, $file -Recurse -Force
}

Step 'Building the Windows helper'
npm.cmd run build
Check 'Build (is Ranbot still running? Quit it first)'

Step 'Tests'
npm.cmd test
Check 'Tests'

if (-not $NoShortcut) {
  Step 'Shortcuts'
  $shell = New-Object -ComObject WScript.Shell
  foreach ($to in $root, [Environment]::GetFolderPath('Desktop')) {
    $s = $shell.CreateShortcut((Join-Path $to 'Ranbot.lnk'))
    $s.TargetPath = Join-Path $root 'node_modules\electron\dist\electron.exe'
    $s.Arguments = "`"$root`""
    $s.WorkingDirectory = $root
    $s.Save()
  }
  Write-Host 'Ranbot is on the desktop'
}
if ($Opener) {
  Step 'Ctrl+Alt+Shift opener'
  $exe = Join-Path $root 'opener\bin\RanbotOpener.exe'
  Get-Process RanbotOpener -ErrorAction SilentlyContinue | Where-Object Path -eq $exe | Stop-Process -Force
  Start-Sleep -Milliseconds 500
  npm.cmd run build:opener
  Check 'Building the opener'
  $link = Join-Path ([Environment]::GetFolderPath('Startup')) 'Ranbot opener.lnk'
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
  $s.TargetPath = $exe
  $s.WorkingDirectory = $root
  $s.Save()
  explorer.exe $link # started by Explorer, so it doesn't inherit this terminal's settings
  Write-Host 'Ctrl+Alt+Shift now opens Ranbot'
}
Write-Host "`nSETUP DONE. Next: npm run check"
exit 0
