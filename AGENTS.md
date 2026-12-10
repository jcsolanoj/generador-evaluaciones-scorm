# AGENTS.md — Generador Universal de Evaluaciones SCORM 1.2

## Stack y Arquitectura
- **Backend local:** Python 3.14 + FastAPI (`app.py`, puerto `8765`).
- **Extracción determinista ($0):** `extractor.py` (`pymupdf`/`fitz`, `python-docx`, `openpyxl`, `xml.etree`, `requests` + `bs4`).
- **Generación IA:** `ai_generator.py` usando `google-genai` Interactions API (`client.interactions.create`) con salida JSON estructurada (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `gemini-4-neon`).
- **Plantilla SCORM 1.2 universal:** `scorm_template/` (HTML/CSS/JS offline, mobile-first, canvas anti-copia, pantalla completa sin falso positivo de viewport, puntaje parcial en `multi`, `match` y `fill`, preguntas `parametric` con variables aleatorias y SVG dinámico, respaldo paralelo en Google Sheets).
- **Empaquetador:** `scorm_builder.py` genera `.zip` SCORM 1.2 válido (`imsmanifest.xml` en raíz) y exporta Moodle XML.
- **UI Web Local:** `web/` (`index.html`, `style.css`, `main.js`).

## Comandos
- Instalación inicial en Windows: ejecutar `Instalar.bat` (crea `.venv`, instala `requirements.txt` y crea acceso directo en el Escritorio).
- Iniciar la aplicación: doble clic en `Iniciar_Generador_SCORM.bat` (o `python -m uvicorn app:app --host 127.0.0.1 --port 8765`).
- Configuración de API: variable de entorno `GEMINI_API_KEY` o archivo local `.env` (ver `.env.example`).
