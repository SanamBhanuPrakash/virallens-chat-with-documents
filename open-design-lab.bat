@echo off
rem ViralLens product templates: http://localhost:5177/v4/  (older rounds: /v3/ /v2/ /)
cd /d "%~dp0design-lab"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to serve the lab. Or just double-click design-lab\index.html.
  pause
  exit /b 1
)
start "" "http://localhost:5177/v4/"
node serve.mjs
