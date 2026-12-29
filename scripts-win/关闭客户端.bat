@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-web.ps1" -Stop
set "rc=%ERRORLEVEL%"
if not "%rc%"=="0" pause
exit /b %rc%
