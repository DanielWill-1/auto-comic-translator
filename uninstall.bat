@echo off
rem Removes the environment, models and cache that setup created in this folder.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\uninstall.ps1" %*
set "code=%errorlevel%"
if not defined ACT_NO_PAUSE pause
exit /b %code%
