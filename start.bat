@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules\vite call npm install
call npm run build
if errorlevel 1 goto end
node server/index.ts --open
:end
pause
