@echo off
rem Double-click: start the Web client (host.py) and open the browser.
rem Requires Python 3.10+ with pyserial in PATH.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-web.ps1"
if errorlevel 1 pause
