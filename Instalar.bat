@echo off
chcp 65001 >nul
title Instalador — Generador Universal de Evaluaciones SCORM 1.2
cd /d "%~dp0"

echo ============================================================
echo   Instalador — Generador Universal de Evaluaciones SCORM 1.2
echo ============================================================
echo.

python --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] No se encontro Python instalado en el PATH.
    echo Descarga Python 3.10 o superior desde https://www.python.org/downloads/
    echo Asegurate de marcar la casilla "Add python.exe to PATH" al instalar.
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo [1/4] Creando entorno virtual .venv ...
    python -m venv .venv
    if errorlevel 1 (
        echo [ERROR] No se pudo crear el entorno virtual.
        pause
        exit /b 1
    )
) else (
    echo [1/4] Entorno virtual .venv ya existe.
)

echo [2/4] Instalando dependencias desde requirements.txt ...
".venv\Scripts\python.exe" -m pip install --upgrade pip >nul
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
    echo [ERROR] Ocurrio un error instalando las dependencias.
    pause
    exit /b 1
)

if not exist ".env" (
    echo [3/4] Creando archivo .env a partir de .env.example ...
    copy /Y ".env.example" ".env" >nul
    echo       IMPORTANTE: Abre el archivo .env con el Bloc de notas y pega tu GEMINI_API_KEY.
) else (
    echo [3/4] Archivo .env ya existe ^(se conserva sin cambios^).
)

echo [4/4] Creando acceso directo en el Escritorio ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $desk = [Environment]::GetFolderPath('Desktop'); $s = $ws.CreateShortcut((Join-Path $desk 'Generador SCORM.lnk')); $s.TargetPath = (Join-Path (Get-Location).Path 'Iniciar_Generador_SCORM.bat'); $s.WorkingDirectory = (Get-Location).Path; $s.Description = 'Generador Universal de Evaluaciones SCORM 1.2 para Moodle'; $s.Save()"

echo.
echo ============================================================
echo   Instalacion completada con exito.
echo   1. Edita el archivo .env y coloca tu GEMINI_API_KEY.
echo   2. Abre "Generador SCORM" desde tu Escritorio o ejecuta
echo      Iniciar_Generador_SCORM.bat.
echo ============================================================
pause
