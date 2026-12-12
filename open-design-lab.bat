@echo off
rem ViralLens designs: http://localhost:5177/v5/  (older rounds: /v4/ /v3/ /v2/ /)
cd /d "%~dp0design-lab"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to serve the lab. Or just double-click design-lab\v5\index.html.
  pause
  exit /b 1
)
start "" "http://localhost:5177/v5/"
node serve.mjs
pause
