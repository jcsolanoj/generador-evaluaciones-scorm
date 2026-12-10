@echo off
title Generador Universal de Evaluaciones SCORM 1.2
cd /d "%~dp0"

set "PY_CMD=python"
if exist ".venv\Scripts\python.exe" set "PY_CMD=.venv\Scripts\python.exe"

echo ============================================================
echo   Generador Universal de Evaluaciones SCORM 1.2 (Moodle)
echo   Abriendo interfaz en http://127.0.0.1:8765 ...
echo   (Cierra esta ventana cuando termines de generar tus ZIPs)
echo ============================================================
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:8765"
"%PY_CMD%" -m uvicorn app:app --host 127.0.0.1 --port 8765
pause
