@echo off
rem Double-click to install for the current user. The window stays open so you can read the result.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
echo.
pause
