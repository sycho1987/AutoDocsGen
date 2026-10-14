@echo off
setlocal
cd /d "%~dp0"

echo 데모 데이터를 초기(검증용 프로젝트 포함) 상태로 되돌립니다.
echo 지금까지 이 PC에서 입력한 내용은 사라집니다.
echo.
choice /m "계속할까요"
if errorlevel 2 goto :end

if exist "%~dp0server\autodocsgen.sqlite3-wal" del "%~dp0server\autodocsgen.sqlite3-wal"
if exist "%~dp0server\autodocsgen.sqlite3-shm" del "%~dp0server\autodocsgen.sqlite3-shm"
copy /Y "%~dp0server\autodocsgen.seed.sqlite3" "%~dp0server\autodocsgen.sqlite3" >nul

echo.
echo 초기화 완료. run-demo.bat으로 다시 실행하세요.

:end
pause
