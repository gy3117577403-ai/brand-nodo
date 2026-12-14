@echo off
setlocal
set "options=-I -B -u -X utf8"
if exist ".nodo-runtime\python.exe" goto bundled
where.exe python.exe 2>nul | findstr.exe /V /I /L /C:"Microsoft\WindowsApps\python.exe" >nul
if not errorlevel 1 (
    python.exe -I -B -c "import sys,sqlite3; sys.exit(sys.version_info[:2] < (3,12))" >nul 2>&1
    if not errorlevel 1 goto standard
)
where.exe py.exe >nul 2>&1
if not errorlevel 1 (
    py.exe -3 -I -B -c "import sys,sqlite3; sys.exit(sys.version_info[:2] < (3,12))" >nul 2>&1
    if not errorlevel 1 goto launcher
)
echo NODO requires Python 3.12+ with SQLite. The offline Windows x64 kit includes Python.
if defined NODO_NONINTERACTIVE exit /b 1
choice /C YN /M "Download Python 3.14.11 x64 from www.python.org into this folder only"
if errorlevel 2 exit /b 1
if not errorlevel 1 exit /b 1
powershell.exe -NoLogo -NoProfile -Command ^
 "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue';" ^
 "$p=Join-Path (Get-Location).Path ('.nodo-runtime-'+[guid]::NewGuid()); $zip=Join-Path $p 'python.zip';" ^
 "New-Item -ItemType Directory -Path $p | Out-Null;" ^
 "Invoke-WebRequest -UseBasicParsing -Uri 'https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip' -OutFile $zip;" ^
 "$hash=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($zip))).Replace('-','');" ^
 "if ($hash -ne '52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964') { throw 'Python checksum mismatch' };" ^
 "Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($zip,$p); Remove-Item -LiteralPath $zip; Rename-Item -LiteralPath $p -NewName '.nodo-runtime'"
if errorlevel 1 exit /b 1
:bundled
".nodo-runtime\python.exe" %options% %*
exit /b %errorlevel%
:standard
python.exe %options% %*
exit /b %errorlevel%
:launcher
py.exe -3 %options% %*
exit /b %errorlevel%
