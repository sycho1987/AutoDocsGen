@echo off
chcp 65001 > nul
setlocal
cd /d "%~dp0"

set NODE_EXE=%~dp0node\node.exe
set PORT=3001
set WEB_DIST_DIR=%~dp0web
set DB_DRIVER=sqlite
set SQLITE_PATH=%~dp0server\autodocsgen.sqlite3
set CORS_ORIGIN=http://localhost:%PORT%

"%NODE_EXE%" "%~dp0gen-secret.js" > "%TEMP%\autodocsgen-jwt.tmp"
set /p JWT_SECRET=<"%TEMP%\autodocsgen-jwt.tmp"
del "%TEMP%\autodocsgen-jwt.tmp" >nul 2>&1

"%NODE_EXE%" "%~dp0messages.js" run

start "" /min cmd /c "timeout /t 3 >nul && start http://localhost:%PORT%"

"%NODE_EXE%" "%~dp0server\dist\app.js"

"%NODE_EXE%" "%~dp0messages.js" run-ended
pause
