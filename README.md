# Generador Universal de Evaluaciones SCORM 1.2 (Moodle)

Aplicación web local para docentes que permite crear evaluaciones interactivas en formato **SCORM 1.2 (`.zip`)** listas para subir a **Moodle** (y también exportar bancos en **Moodle XML**), a partir de tus propios documentos, carpetas, enlaces web o un tema libre.

## Características principales

- **Extracción local gratuita ($0):** arrastra archivos **PDF, DOCX, Moodle XML, Excel (`.xlsx`), CSV, TXT, Markdown o imágenes**, carga una carpeta completa o pega URLs. Extrae automáticamente el texto y **conserva las imágenes reales** de tus PDFs/DOCX/XML en una galería reutilizable.
- **6 tipos de pregunta con puntaje parcial:**
  - Opción múltiple (1 correcta)
  - Selección múltiple (N correctas, con **puntaje parcial**)
  - Verdadero / Falso
  - Emparejar / Enlazar (con **puntaje parcial**)
  - Rellenar / Completar espacios (con **puntaje parcial**)
  - **Paramétricas (valores aleatorios por estudiante):** define rangos de variables y fórmula de cálculo para que cada estudiante reciba datos distintos y, si aplica, un **diagrama SVG dinámico** actualizado con sus valores.
- **Gráficos reales y diagramas SVG con IA:** reutiliza figuras extraídas de tus apuntes o genera/regenera diagramas SVG vectoriales limpios por pregunta usando Google Gemini.
- **Paquete SCORM 1.2 optimizado para celular y Moodle:**
  - Navegación secuencial, cronómetro (tiempo transcurrido + restante) y botón de entrega anticipada.
  - Medidas disuasorias anti-copia: enunciados renderizados en `<canvas>` con marca de agua del estudiante, bloqueo de clic derecho/selección/atajos de consola, modo pantalla completa y contador configurable de advertencias por cambio de pestaña.
  - Revisión detallada de aciertos y errores al finalizar (opcional).
- **Respaldo en Google Sheets (100% opcional):** si deseas recibir además una hoja de cálculo propia con notas, respuestas detalladas para recalificación y log de alertas, incluye la plantilla lista `google_apps_script_Code.gs` para conectarla con tu propia cuenta de Google. Si lo dejas en blanco, el SCORM funciona solo con Moodle sin ningún problema.

---

## Requisitos

- **Python 3.10 o superior** ([descargar aquí](https://www.python.org/downloads/) — en Windows marca **"Add python.exe to PATH"**).
- **Clave API de Google Gemini** (`GEMINI_API_KEY`) si deseas generar preguntas o gráficos SVG con IA (puedes obtener una en [Google AI Studio](https://aistudio.google.com/apikey)).
  - *Nota:* también puedes usar la app en modo manual (`Agregar pregunta manual`) sin clave de API.

---

## Instalación rápida en Windows (recomendada)

1. Descarga el proyecto:
   - Haz clic en el botón verde **Code -> Download ZIP** en GitHub y descomprímelo en una carpeta (por ejemplo `C:\Generador_SCORM`), **o** clónalo con Git:
     ```bash
     git clone https://github.com/jcsolanoj/generador-evaluaciones-scorm.git
     cd generador-evaluaciones-scorm
     ```
2. Haz doble clic en **`Instalar.bat`**:
   - Creará un entorno virtual aislado (`.venv`).
   - Instalará todas las librerías de `requirements.txt`.
   - Creará el archivo `.env` a partir de `.env.example`.
   - Creará un acceso directo **`Generador SCORM`** en tu Escritorio.
3. Abre el archivo **`.env`** con el Bloc de notas y pega tu clave:
   ```env
   GEMINI_API_KEY=tu_clave_real_aqui
   ```
4. Haz doble clic en el acceso directo **`Generador SCORM`** del Escritorio (o en `Iniciar_Generador_SCORM.bat`). Se abrirá automáticamente en tu navegador en `http://127.0.0.1:8765`.

---

## Instalación en macOS / Linux (o terminal manual)

```bash
git clone https://github.com/jcsolanoj/generador-evaluaciones-scorm.git
cd generador-evaluaciones-scorm
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Edita .env y agrega tu GEMINI_API_KEY
python3 -m uvicorn app:app --host 127.0.0.1 --port 8765
```

Luego abre `http://127.0.0.1:8765` en tu navegador.

---

## Configuración opcional de respaldo en Google Sheets

Este paso es **totalmente opcional**. Si dejas el campo **URL Google Sheets Apps Script** vacío, el paquete SCORM enviará la calificación normalmente a Moodle.

Si quieres además un registro externo propio (útil para auditoría de recalificaciones y alertas anti-trampa):

1. Crea una hoja de cálculo nueva en tu cuenta de Google Drive / Google Sheets.
2. Ve al menú **Extensiones -> Apps Script**.
3. Borra el código inicial y pega todo el contenido del archivo `google_apps_script_Code.gs` (también puedes copiarlo desde el botón **Ver script de Google Sheets** dentro de la interfaz web).
4. Guarda (`Ctrl+S`) y haz clic en **Implementar -> Nueva implementación -> Aplicación web**:
   - **Ejecutar como:** `Yo`
   - **Quién tiene acceso:** `Cualquier persona`
5. Autoriza los permisos y copia la URL terminada en `/exec`.
6. Pega esa URL en el campo **URL Google Sheets Apps Script** del Paso 2 antes de generar tu `.zip`.

El script creará automáticamente 3 pestañas en tu hoja: `Resumen_Notas`, `Detalle_Respuestas` y `Alertas_Antitrampa`.

---

## Cómo subir el paquete `.zip` a Moodle

1. En tu curso de Moodle, activa edición y agrega una actividad **Paquete SCORM**.
2. Sube el archivo `.zip` generado por la aplicación.
3. Configuración recomendada en Moodle:
   - **Apariencia -> Mostrar paquete:** `Ventana actual` (recomendado para estudiantes en celular).
   - **Calificación -> Método de calificación:** `Calificación más alta` (Calificación máxima: `10`, o la escala que hayas configurado).
   - **Gestión de intentos:** `1 intento` (o `2 intentos` con `Intento más alto` si deseas dar una segunda oportunidad) y **Bloquear después último intento:** `Sí`.
   - **Disponibilidad:** configura la fecha y hora exacta de inicio y cierre del examen.

---

## Estructura del proyecto

```text
generador-evaluaciones-scorm/
├── app.py                        # Servidor local FastAPI (puerto 8765)
├── extractor.py                  # Extracción determinista ($0) de texto e imágenes
├── ai_generator.py               # Generación estructurada de preguntas y SVG con Gemini
├── scorm_builder.py              # Empaquetador SCORM 1.2 (.zip) y exportador Moodle XML
├── google_apps_script_Code.gs    # Plantilla opcional para respaldo en Google Sheets
├── scorm_template/               # Plantilla HTML/CSS/JS offline del examen SCORM
├── web/                          # Interfaz web local del estudio docente
├── Instalar.bat                  # Instalador automático 1 clic (Windows)
├── Iniciar_Generador_SCORM.bat   # Lanzador local (Windows)
├── requirements.txt              # Dependencias de Python
└── .env.example                  # Plantilla de configuración de API key
```

## Licencia

Distribuido bajo licencia **MIT**. Consulta el archivo [`LICENSE`](LICENSE) para más detalles.
