@echo off
setlocal
cd /d "%~dp0..\server"
set NODE_EXE=%~dp0..\node\node.exe

echo server\src 코드를 다시 컴파일합니다(수정한 내용이 있을 때)...
"%NODE_EXE%" node_modules\typescript\bin\tsc -p .
if errorlevel 1 goto :end

echo.
echo 문서 종류·절 규칙(server\src\seed-data)을 지금 DB에 다시 반영합니다(기존 프로젝트 데이터는 지우지 않음)...
set DB_DRIVER=sqlite
set SQLITE_PATH=%~dp0..\server\autodocsgen.sqlite3
"%NODE_EXE%" dist\seed.js

echo.
echo 다시 빌드·반영 완료. run-demo.bat으로 실행하세요.

:end
pause
