@echo off
"%~dp0kiss-plan-host.exe" --install
if errorlevel 1 (
  echo Install failed. Close Chrome / Edge and retry.
  pause
  exit /b 1
)
echo Open KISS Plan Translator settings to continue with ChatGPT.
pause
