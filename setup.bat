@echo off
rem One-time setup. The work is in scripts\setup.ps1; docs\SETUP_DETAILS.md explains it.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1" %*
set "code=%errorlevel%"
if not defined ACT_NO_PAUSE pause
exit /b %code%
