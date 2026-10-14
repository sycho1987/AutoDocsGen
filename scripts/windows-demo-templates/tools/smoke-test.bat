@echo off
setlocal
cd /d "%~dp0..\server"

echo run-demo.bat으로 데모 서버가 이미 켜져 있어야 합니다(다른 창에서).
echo 스모크 테스트는 자체 프로젝트를 만들어 검증한 뒤 그 프로젝트만 지웁니다(기존 데모 데이터는 건드리지 않음).
echo.
"%~dp0..\python\python.exe" scripts\smoke_test.py

echo.
pause
