@echo off
"%~dp0kiss-plan-host.exe" --install
if errorlevel 1 (
  echo Install failed. Close Chrome / Edge and retry.
  pause
  exit /b 1
)
echo Import provider.json in the KISS Native Provider core, then add the service.
pause
