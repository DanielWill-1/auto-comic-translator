# Remove what setup created in this folder. Run it by double-clicking uninstall.bat.
# uv itself is not removed: other programs may use it (docs\SETUP_DETAILS.md says how).
# Plain ASCII on purpose (Windows PowerShell 5.1).

param(
    # Do not ask for confirmation.
    [switch]$Yes
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# Refuse to delete anything unless this really is the project folder.
if (-not (Test-Path -LiteralPath (Join-Path $root 'backend\main.py')) -or
    -not (Test-Path -LiteralPath (Join-Path $root 'requirements.txt'))) {
    Write-Host "This does not look like the Auto Comic Translator folder: $root" -ForegroundColor Red
    exit 1
}

# Anything running from this folder's environment holds its files open.
$environment = (Join-Path $root '.venv\').ToLowerInvariant()
$running = Get-CimInstance Win32_Process -Filter "Name LIKE 'python%'" |
    Where-Object { $_.ExecutablePath -and $_.ExecutablePath.ToLowerInvariant().StartsWith($environment) }
if ($running) {
    Write-Host 'The server is running. Close its window first, then run uninstall.bat again.' -ForegroundColor Red
    exit 1
}

$targets = @()
foreach ($name in @('.venv', 'models\marian-ja-en', 'models\marian-ko-en', 'models\marian-zh-en',
                    'models\paddlex', 'models\.download-cache', 'data\cache.sqlite3',
                    'data\cache.sqlite3-wal', 'data\cache.sqlite3-shm', 'data\backend.log',
                    'data\backend.log.1', 'data\backend.log.2')) {
    $path = Join-Path $root $name
    if (Test-Path -LiteralPath $path) { $targets += $path }
}

# The sign-in shortcut, only if it points into this folder.
$shortcutPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'Auto Comic Translator.lnk'
if (Test-Path -LiteralPath $shortcutPath) {
    $target = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath).TargetPath
    if ($target -eq (Join-Path $root 'start-backend.bat')) { $targets += $shortcutPath }
}

if ($targets.Count -eq 0) {
    Write-Host 'There is nothing to remove.'
    exit 0
}

Write-Host 'This removes:'
$targets | ForEach-Object { Write-Host "  $_" }
if (-not $Yes) {
    $answer = Read-Host 'Delete these? [y/N]'
    if ($answer -notmatch '^\s*(y|yes)\s*$') {
        Write-Host 'Nothing was removed.'
        exit 0
    }
}

$left = @()
foreach ($path in $targets) {
    try {
        Remove-Item -LiteralPath $path -Recurse -Force
    } catch {
        $left += $path
    }
}
foreach ($name in @('models', 'data')) {
    $folder = Join-Path $root $name
    if ((Test-Path -LiteralPath $folder) -and -not (Get-ChildItem -LiteralPath $folder -Force)) {
        Remove-Item -LiteralPath $folder -Force
    }
}

if ($left.Count -gt 0) {
    Write-Host 'Could not remove (close any program using them and run this again):' -ForegroundColor Red
    $left | ForEach-Object { Write-Host "  $_" }
    exit 1
}
Write-Host 'Removed.' -ForegroundColor Green
Write-Host 'To finish: remove the extension in your browser, then delete this folder.'
exit 0
