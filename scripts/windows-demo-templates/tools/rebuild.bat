@echo off
chcp 65001 > nul
setlocal
cd /d "%~dp0..\server"
set NODE_EXE=%~dp0..\node\node.exe

"%NODE_EXE%" "%~dp0..\messages.js" rebuild-building
"%NODE_EXE%" node_modules\typescript\bin\tsc -p .
if errorlevel 1 goto :end

"%NODE_EXE%" "%~dp0..\messages.js" rebuild-seeding
set DB_DRIVER=sqlite
set SQLITE_PATH=%~dp0..\server\autodocsgen.sqlite3
"%NODE_EXE%" dist\seed.js

"%NODE_EXE%" "%~dp0..\messages.js" rebuild-done

:end
pause
