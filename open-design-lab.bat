@echo off
rem ViralLens design lab: ten complete, different art directions for the same workspace.
cd /d "%~dp0design-lab"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to serve the lab. Or just double-click design-lab\index.html.
  pause
  exit /b 1
)
start "" "http://localhost:5177/"
node serve.mjs
