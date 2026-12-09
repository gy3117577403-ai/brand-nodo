@echo off
cd /d "%~dp0"
where py >nul 2>nul
if not errorlevel 1 (
  py -3 local-tools\start.py %*
  pause
  exit /b
)
where python >nul 2>nul
if errorlevel 1 (
  echo Install Python 3.10 or later from https://www.python.org/
  pause
  exit /b 1
)
python local-tools\start.py %*
pause
