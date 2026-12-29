@echo off
rem Double-click: stop the Web client (kills the background host.py).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-web.ps1" -Stop
pause
