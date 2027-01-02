@echo off
rem Starts the camera bridge and restarts it if it ever stops. Output goes to bridge.log.
cd /d "%~dp0"
:again
".venv\Scripts\python.exe" -u anpr_server.py %* >> bridge.log 2>&1
timeout /t 10 /nobreak >nul
goto again
