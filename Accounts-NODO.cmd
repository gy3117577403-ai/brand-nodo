@echo off
setlocal
pushd "%~dp0" || exit /b 1
call local-tools\run-python.cmd local-tools\dev_server.py --accounts %*
set "result=%errorlevel%"
popd
if not "%result%"=="0" if not defined NODO_NONINTERACTIVE pause
exit /b %result%
