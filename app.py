import json
import os
import shutil
import uuid
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import ai_generator
import extractor
import scorm_builder

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def _load_dotenv() -> None:
    env_path = os.path.join(BASE_DIR, ".env")
    if not os.path.isfile(env_path):
        return
    with open(env_path, "r", encoding="utf-8") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key:
                os.environ.setdefault(key, val)


_load_dotenv()
PROJECTS_DIR = os.path.join(BASE_DIR, "projects")
WEB_DIR = os.path.join(BASE_DIR, "web")
APPS_SCRIPT_PATH = os.path.join(BASE_DIR, "google_apps_script_Code.gs")

os.makedirs(PROJECTS_DIR, exist_ok=True)

app = FastAPI(title="Generador Universal de Evaluaciones SCORM 1.2")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _session_dir(session_id: str) -> str:
    safe_id = "".join(c for c in session_id if c.isalnum() or c in "-_")
    if not safe_id:
        safe_id = uuid.uuid4().hex[:10]
    p = os.path.join(PROJECTS_DIR, safe_id)
    os.makedirs(os.path.join(p, "extracted_images"), exist_ok=True)
    return p


@app.get("/api/health")
def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "has_gemini_key": bool(os.environ.get("GEMINI_API_KEY")),
        "default_sheets_url": os.environ.get("DEFAULT_SHEETS_URL", "").strip(),
        "models": ai_generator.AVAILABLE_MODELS,
    }


@app.get("/api/apps-script")
def get_apps_script() -> PlainTextResponse:
    if os.path.isfile(APPS_SCRIPT_PATH):
        with open(APPS_SCRIPT_PATH, "r", encoding="utf-8") as f:
            return PlainTextResponse(f.read())
    return PlainTextResponse("// Archivo google_apps_script_Code.gs no encontrado")


@app.post("/api/extract")
async def api_extract(
    session_id: str = Form(""),
    folder_path: str = Form(""),
    urls: str = Form(""),
    files: Optional[List[UploadFile]] = File(None),
) -> Dict[str, Any]:
    sid = session_id.strip() or uuid.uuid4().hex[:10]
    sdir = _session_dir(sid)
    img_dir = os.path.join(sdir, "extracted_images")
    counter = [len(os.listdir(img_dir))]

    texts: List[str] = []
    images: List[Dict[str, str]] = []
    processed_sources: List[str] = []
    warnings: List[str] = []

    if files:
        for uf in files:
            if not uf.filename:
                continue
            raw = await uf.read()
            try:
                txt, imgs = extractor.extract_file_bytes(raw, uf.filename, img_dir, counter)
                if txt:
                    texts.append(txt)
                images.extend(imgs)
                processed_sources.append(uf.filename)
            except Exception as e:
                warnings.append(f"Error leyendo {uf.filename}: {e}")

    if folder_path.strip():
        try:
            res = extractor.extract_folder(folder_path.strip(), img_dir, counter)
            if res["text"]:
                texts.append(res["text"])
            images.extend(res["images"])
            processed_sources.extend(res["files"])
        except Exception as e:
            warnings.append(f"Carpeta: {e}")

    if urls.strip():
        for line in urls.strip().splitlines():
            u = line.strip()
            if not u:
                continue
            if not (u.startswith("http://") or u.startswith("https://")):
                u = "https://" + u
            try:
                texts.append(extractor.extract_url(u))
                processed_sources.append(u)
            except Exception as e:
                warnings.append(f"URL {u}: {e}")

    # Guardar texto acumulado de la sesión
    txt_file = os.path.join(sdir, "source_text.txt")
    existing_txt = ""
    if os.path.isfile(txt_file):
        with open(txt_file, "r", encoding="utf-8") as f:
            existing_txt = f.read()
    combined_txt = (existing_txt + "\n\n" + "\n\n".join(texts)).strip()
    with open(txt_file, "w", encoding="utf-8") as f:
        f.write(combined_txt)

    # Listar todas las imágenes disponibles en la sesión
    meta_file = os.path.join(sdir, "images_meta.json")
    existing_imgs = []
    if os.path.isfile(meta_file):
        with open(meta_file, "r", encoding="utf-8") as f:
            existing_imgs = json.load(f)
    all_imgs = existing_imgs + images
    with open(meta_file, "w", encoding="utf-8") as f:
        json.dump(all_imgs, f, ensure_ascii=False, indent=2)

    return {
        "session_id": sid,
        "processed_sources": processed_sources,
        "warnings": warnings,
        "text_chars": len(combined_txt),
        "text_preview": combined_txt[:1200],
        "images": [
            {**im, "url": f"/projects/{sid}/extracted_images/{im['filename']}"}
            for im in all_imgs
        ],
    }


@app.post("/api/session/{session_id}/clear")
def clear_session(session_id: str) -> Dict[str, Any]:
    sdir = _session_dir(session_id)
    if os.path.isdir(sdir):
        shutil.rmtree(sdir)
    _session_dir(session_id)
    return {"ok": True}


class GenerateRequest(BaseModel):
    session_id: str = ""
    topic_prompt: str = ""
    subject: str = "General"
    model: str = ai_generator.DEFAULT_MODEL
    total_questions: int = 10
    easy: int = 4
    medium: int = 4
    hard: int = 2
    multi_correct_count: int = 2
    include_svg: bool = True
    types: Dict[str, int] = {}


@app.post("/api/generate")
def api_generate(req: GenerateRequest) -> Dict[str, Any]:
    if not os.environ.get("GEMINI_API_KEY"):
        raise HTTPException(
            status_code=400,
            detail="Falta GEMINI_API_KEY. Agrégala en el archivo .env de la carpeta del proyecto o como variable de entorno del sistema.",
        )

    sid = req.session_id.strip() or uuid.uuid4().hex[:10]
    sdir = _session_dir(sid)
    txt_file = os.path.join(sdir, "source_text.txt")
    meta_file = os.path.join(sdir, "images_meta.json")

    source_text = ""
    if os.path.isfile(txt_file):
        with open(txt_file, "r", encoding="utf-8") as f:
            source_text = f.read()

    avail_images = []
    if os.path.isfile(meta_file):
        with open(meta_file, "r", encoding="utf-8") as f:
            avail_images = json.load(f)

    if not source_text.strip() and not req.topic_prompt.strip():
        raise HTTPException(status_code=400, detail="Debes cargar archivos/URLs o escribir un tema primero.")

    try:
        res = ai_generator.generate_questions_with_ai(
            source_text=source_text,
            topic_prompt=req.topic_prompt,
            spec=req.model_dump(),
            available_images=avail_images,
        )
        return {"session_id": sid, **res}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error al generar con Gemini: {e}")


class SvgRequest(BaseModel):
    prompt: str
    topic: str = "General"
    model: str = ai_generator.DEFAULT_MODEL


@app.post("/api/generate-svg")
def api_generate_svg(req: SvgRequest) -> Dict[str, str]:
    if not os.environ.get("GEMINI_API_KEY"):
        raise HTTPException(
            status_code=400,
            detail="Falta GEMINI_API_KEY. Agrégala en el archivo .env o como variable de entorno del sistema.",
        )
    try:
        svg = ai_generator.generate_svg_for_question(req.prompt, req.topic, req.model)
        return {"svg": svg}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error generando SVG: {e}")


class BuildRequest(BaseModel):
    session_id: str = ""
    exam_config: Dict[str, Any]
    questions: List[Dict[str, Any]]


@app.post("/api/build-scorm")
def api_build_scorm(req: BuildRequest) -> Dict[str, Any]:
    if not req.questions:
        raise HTTPException(status_code=400, detail="No hay preguntas para empaquetar.")
    sid = req.session_id.strip() or uuid.uuid4().hex[:10]
    sdir = _session_dir(sid)
    img_dir = os.path.join(sdir, "extracted_images")
    out_dir = os.path.join(sdir, "output")

    try:
        info = scorm_builder.build_scorm_zip(req.exam_config, req.questions, img_dir, out_dir)
        stage_name = os.path.basename(info["stage_dir"])
        return {
            "ok": True,
            "session_id": sid,
            "zip_filename": info["zip_filename"],
            "zip_path": info["zip_path"],
            "size_kb": info["size_kb"],
            "file_count": info["file_count"],
            "download_url": f"/api/download/{sid}/{info['zip_filename']}",
            "preview_url": f"/projects/{sid}/output/{stage_name}/index.html",
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error empaquetando SCORM: {e}")


@app.post("/api/export-xml")
def api_export_xml(req: BuildRequest) -> PlainTextResponse:
    xml_str = scorm_builder.export_moodle_xml(req.exam_config.get("title", "Evaluacion"), req.questions)
    return PlainTextResponse(xml_str, media_type="application/xml")


@app.get("/api/download/{session_id}/{filename}")
def download_zip(session_id: str, filename: str) -> FileResponse:
    sdir = _session_dir(session_id)
    safe_name = os.path.basename(filename)
    fpath = os.path.join(sdir, "output", safe_name)
    if not os.path.isfile(fpath):
        raise HTTPException(status_code=404, detail="Archivo ZIP no encontrado.")
    return FileResponse(fpath, filename=safe_name, media_type="application/zip")


app.mount("/projects", StaticFiles(directory=PROJECTS_DIR), name="projects")
app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
