@echo off
setlocal
cd /d "%~dp0"
set "NODE=node"
if exist "..\node\node.exe" set "NODE=..\node\node.exe"
"%NODE%" standalone.js --open
if errorlevel 1 pause
