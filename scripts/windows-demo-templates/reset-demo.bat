@echo off
chcp 65001 > nul
setlocal
cd /d "%~dp0"

"%~dp0node\node.exe" "%~dp0messages.js" reset-confirm

choice /m "Continue"
if errorlevel 2 goto :end

if exist "%~dp0server\autodocsgen.sqlite3-wal" del "%~dp0server\autodocsgen.sqlite3-wal"
if exist "%~dp0server\autodocsgen.sqlite3-shm" del "%~dp0server\autodocsgen.sqlite3-shm"
copy /Y "%~dp0server\autodocsgen.seed.sqlite3" "%~dp0server\autodocsgen.sqlite3" >nul

"%~dp0node\node.exe" "%~dp0messages.js" reset-done

:end
pause
