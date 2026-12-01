@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul 2>nul
set PYTHONIOENCODING=utf-8

set "PY="
where python >nul 2>nul
if not errorlevel 1 set "PY=python"
if not defined PY (
  where py >nul 2>nul
  if not errorlevel 1 set "PY=py -3"
)
if not defined PY (
  echo [ERROR] python not found in PATH. Install Python 3 or add it to PATH.
  pause
  exit /b 1
)

%PY% "%~dp0patch-index.py" --restore
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%