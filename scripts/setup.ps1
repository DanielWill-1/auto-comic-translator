# Auto Comic Translator - one-time setup for Windows. Run it by double-clicking setup.bat.
# Every step is explained, with the same commands to type by hand, in docs\SETUP_DETAILS.md.
# Running it again is safe: it repairs what is missing and skips what is done.
#
# This file is deliberately plain ASCII (Windows PowerShell 5.1 reads it that way).

param(
    # Do not offer to start the server when you sign in to Windows.
    [switch]$NoStartup
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$python = Join-Path $root '.venv\Scripts\python.exe'

function Write-Step([int]$Number, [string]$Text) {
    Write-Host ''
    Write-Host "[$Number/5] $Text" -ForegroundColor Cyan
}

function Confirm-Choice([string]$Question) {
    $answer = Read-Host "$Question [y/N]"
    return $answer -match '^\s*(y|yes)\s*$'
}

# Run a program and stop the setup if it reports failure. Programs may write progress to
# the error stream, which must not count as a failure by itself.
function Invoke-Checked([string]$What, [scriptblock]$Command) {
    $ErrorActionPreference = 'Continue'
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)." }
}

function Find-Uv {
    $command = Get-Command uv -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    $default = Join-Path $env:USERPROFILE '.local\bin\uv.exe'
    if (Test-Path -LiteralPath $default) { return $default }
    return $null
}

function Test-Environment {
    if (-not (Test-Path -LiteralPath $python)) { return $false }
    $ErrorActionPreference = 'Continue'
    & $python -c "import sys; sys.exit(0 if sys.version_info[:2] == (3, 13) else 1)"
    return $LASTEXITCODE -eq 0
}

try {
    Write-Host 'Auto Comic Translator setup'
    Write-Host "Folder: $root"
    Write-Host 'This needs the internet once, downloads about 2 GB and uses about 3 GB of disk.'
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'A 64-bit version of Windows is required.' }

    Write-Step 1 'uv, the tool that fetches Python and the packages'
    $uv = Find-Uv
    if (-not $uv) {
        Write-Host 'uv is not installed. It is free and open source (https://docs.astral.sh/uv/).'
        Write-Host 'It will be installed for your user account with its official installer.'
        if (-not (Confirm-Choice 'Install uv now?')) { throw 'uv is needed. Nothing was changed.' }
        Invoke-Checked 'Installing uv' {
            powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://astral.sh/uv/install.ps1 | iex"
        }
        $uv = Find-Uv
        if (-not $uv) { throw 'uv was installed but cannot be found. Close this window and run setup.bat again.' }
    }
    Write-Host "Using $uv"

    Write-Step 2 'Python 3.13 and the packages, inside this folder (.venv)'
    if (Test-Environment) {
        Write-Host 'The environment already exists.'
    } elseif (Test-Path -LiteralPath (Join-Path $root '.venv')) {
        Write-Host 'The existing environment is broken or has another Python version; rebuilding it.'
        Invoke-Checked 'Rebuilding the environment' { & $uv venv --clear --python 3.13 .venv }
    } else {
        Invoke-Checked 'Creating the environment' { & $uv venv --python 3.13 .venv }
    }
    Invoke-Checked 'Installing the packages' { & $uv pip install --python $python -r requirements.txt }

    Write-Step 3 'Translation models (Japanese, Korean, Chinese to English)'
    Write-Host 'If a download stops moving, press Ctrl+C and run setup.bat again; it continues.'
    Invoke-Checked 'Downloading the translation models' { & $python -m backend.install.download_models }

    Write-Step 4 'Text recognition models'
    Invoke-Checked 'Downloading the OCR models' { & $python -m backend.install.download_ocr_models --fast }

    Write-Step 5 'Self-test: reading and translating a sample in each language'
    Invoke-Checked 'The self-test' { & $python -m backend.install.self_test }

    if (-not $NoStartup) {
        Write-Host ''
        if (Confirm-Choice 'Start the translator automatically when you sign in to Windows?') {
            $shortcutPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'Auto Comic Translator.lnk'
            $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
            $shortcut.TargetPath = Join-Path $root 'start-backend.bat'
            $shortcut.WorkingDirectory = $root
            $shortcut.WindowStyle = 7
            $shortcut.Save()
            Write-Host "Added: $shortcutPath (delete it to undo)."
        }
    }

    Write-Host ''
    Write-Host 'Setup finished.' -ForegroundColor Green
    Write-Host '  1. Double-click start-backend.bat.'
    Write-Host '  2. Load the "extension" folder in your browser (see docs\INSTALL.md).'
    exit 0
} catch {
    Write-Host ''
    Write-Host "Setup stopped: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Fix the problem and run setup.bat again; it continues where it stopped.'
    Write-Host 'Help: docs\TROUBLESHOOTING.md'
    exit 1
}
