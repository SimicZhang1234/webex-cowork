@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-webex-cowork.ps1" %*
