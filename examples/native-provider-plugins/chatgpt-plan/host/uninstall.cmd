@echo off
echo Sign out of each account in the extension and revoke access before uninstalling.
echo Close Chrome and Edge before continuing.
choice /c YN /m "Remove the helper from this Windows account"
if errorlevel 2 exit /b 0
"%~dp0kiss-plan-host.exe" --uninstall
if errorlevel 1 (
  echo Uninstall failed.
  pause
  exit /b 1
)
echo Helper removed. Encrypted local account mappings were retained.
pause
