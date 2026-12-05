@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto failed
where pnpm.cmd >nul 2>nul
if errorlevel 1 goto failed
if not exist node_modules\vite\bin\vite.js (
  call pnpm.cmd install --frozen-lockfile
  if errorlevel 1 goto failed
)
call pnpm.cmd run dev --open
if errorlevel 1 goto failed
exit /b 0
:failed
echo SparkCut failed to start. Check the messages above.
pause
exit /b 1
