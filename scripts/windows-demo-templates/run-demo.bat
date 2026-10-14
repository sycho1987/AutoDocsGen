@echo off
setlocal
cd /d "%~dp0"

set NODE_EXE=%~dp0node\node.exe
set PORT=3001
set WEB_DIST_DIR=%~dp0web
set DB_DRIVER=sqlite
set SQLITE_PATH=%~dp0server\autodocsgen.sqlite3
set CORS_ORIGIN=http://localhost:%PORT%

rem 고정 비밀값을 패키지에 넣지 않고, 실행할 때마다 새로 만든다(windows-standalone.md 5장 권고).
for /f %%A in ('"%NODE_EXE%" -e "console.log(require(\"crypto\").randomBytes(24).toString(\"hex\"))"') do set JWT_SECRET=%%A

echo AutoDocsGen 데모를 시작합니다...
echo 준비되면 브라우저가 자동으로 열립니다.
echo   로그인: dev@autodocsgen.local / dev1234
echo   검증용 프로젝트 데모 계정(비밀번호 demo-pass-1234):
echo     demo.author@example.com (작성자) · demo.reviewer1@example.com / demo.reviewer2@example.com (검토자)
echo     demo.approver@example.com (승인자) · demo.committee@example.com (위원) · demo.requester@example.com (요청자)
echo 이 창을 닫으면 서버가 종료됩니다.
echo.

start "" /min cmd /c "timeout /t 3 >nul && start http://localhost:%PORT%"

"%NODE_EXE%" "%~dp0server\dist\app.js"

echo.
echo 서버가 종료되었습니다.
pause
