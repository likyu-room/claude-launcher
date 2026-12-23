@echo off
chcp 65001 > nul
cd /d "%~dp0"

echo 진단 모드로 런처를 실행합니다.
echo 앱 창이 닫혀도 이 창은 그대로 열려 있습니다.
echo ----------------------------------------------------------------
echo.

"%~dp0node_modules\electron\dist\electron.exe" . --enable-logging

echo.
echo ----------------------------------------------------------------
echo 종료 코드: %ERRORLEVEL%
pause
