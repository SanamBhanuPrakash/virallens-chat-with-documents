@echo off
rem ViralLens themes. Newest: http://localhost:5177/v3/  (earlier rounds: /v2/ and /)
cd /d "%~dp0design-lab"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to serve the lab. Or just double-click design-lab\index.html.
  pause
  exit /b 1
)
start "" "http://localhost:5177/v3/"
node serve.mjs
