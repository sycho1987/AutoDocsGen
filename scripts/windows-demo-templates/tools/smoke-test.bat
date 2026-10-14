@echo off
chcp 65001 > nul
setlocal
cd /d "%~dp0..\server"

"%~dp0..\node\node.exe" "%~dp0..\messages.js" smoke

"%~dp0..\python\python.exe" scripts\smoke_test.py

pause
