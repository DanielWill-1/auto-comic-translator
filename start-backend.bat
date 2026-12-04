@echo off
rem Starts the local translation server in a minimised window.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-backend.ps1"
set "code=%errorlevel%"
if defined ACT_NO_PAUSE exit /b %code%
if "%code%"=="0" (timeout /t 5 >nul) else (pause)
exit /b %code%
