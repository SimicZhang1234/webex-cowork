@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-webex-cowork.ps1" %*
