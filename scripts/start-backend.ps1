# Start the local server in a minimised window. Run it by double-clicking start-backend.bat.
# Plain ASCII on purpose (Windows PowerShell 5.1).

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root '.venv\Scripts\python.exe'
$log = Join-Path $root 'data\backend.log'
$address = if ($env:ACT_HOST) { $env:ACT_HOST } else { '127.0.0.1' }
$port = if ($env:ACT_PORT) { $env:ACT_PORT } else { '8000' }
$health = "http://${address}:$port/health"

function Test-Server {
    try {
        $reply = Invoke-RestMethod -Uri $health -TimeoutSec 2
        return ($reply.status -eq 'ok' -and $null -ne $reply.api_version)
    } catch {
        return $false
    }
}

$model = Join-Path $root 'models\marian-ja-en\model.safetensors'
if (-not (Test-Path -LiteralPath $python) -or -not (Test-Path -LiteralPath $model)) {
    Write-Host 'Setup has not been completed yet. Double-click setup.bat first.' -ForegroundColor Red
    exit 1
}

if (Test-Server) {
    Write-Host "The server is already running at http://${address}:$port"
    exit 0
}

Write-Host 'Starting the server ...'
$server = Start-Process -FilePath $python -ArgumentList '-m', 'backend.serve' -WorkingDirectory $root `
    -WindowStyle Minimized -PassThru

for ($second = 0; $second -lt 180; $second++) {
    if (Test-Server) {
        Write-Host "Ready at http://${address}:$port" -ForegroundColor Green
        Write-Host 'It runs in a minimised window; close that window to stop it.'
        Write-Host "Log: $log"
        exit 0
    }
    if ($server.HasExited) { break }
    Start-Sleep -Seconds 1
}

Write-Host 'The server did not start.' -ForegroundColor Red
if (Test-Path -LiteralPath $log) {
    Write-Host "Last lines of ${log}:"
    Get-Content -LiteralPath $log -Tail 15
}
Write-Host 'Is another program using the port? See docs\TROUBLESHOOTING.md.'
exit 1
