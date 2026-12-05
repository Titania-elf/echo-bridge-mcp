@echo off
chcp 65001 >nul
title Echo Bridge MCP
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-windows.ps1" %*
if errorlevel 1 (
    echo.
    pause
)
