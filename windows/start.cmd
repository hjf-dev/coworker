@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
if exist "runtime\node.exe" (
  "runtime\node.exe" start.mjs %*
) else (
  where node.exe >nul 2>&1 || goto :neednode
  node.exe start.mjs %*
)
if errorlevel 1 goto :failed
exit /b 0
:neednode
echo Install Node.js 22.12+ with npm, or extract the complete portable ZIP.
:failed
pause
exit /b 1
