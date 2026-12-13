@echo off
setlocal
set "PSModulePath="
%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install.ps1" %*
set "HUST_INSTALL_RESULT=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %HUST_INSTALL_RESULT%
