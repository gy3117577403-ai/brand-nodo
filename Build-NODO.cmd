@echo off
setlocal
where.exe npm.cmd >nul 2>&1
if errorlevel 1 (
    echo Building React components requires Node.js with npm. See README.md.
    if not defined NODO_NONINTERACTIVE pause
    exit /b 1
)
pushd "%~dp0" || exit /b 1
call local-tools\run-python.cmd local-tools\build-office-sales.py %*
set "result=%errorlevel%"
popd
if not "%result%"=="0" if not defined NODO_NONINTERACTIVE pause
exit /b %result%
