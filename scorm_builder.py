import json
import os
import re
import shutil
import xml.etree.ElementTree as ET
import zipfile
from typing import Any, Dict, List
from xml.sax.saxutils import escape

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
TEMPLATE_DIR = os.path.join(BASE_DIR, "scorm_template")


def _slug(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "_", text or "Evaluacion_SCORM").strip("_")
    return s[:48] or "Evaluacion_SCORM"


def build_scorm_zip(
    exam_config: Dict[str, Any],
    questions: List[Dict[str, Any]],
    images_dir: str,
    output_dir: str,
) -> Dict[str, Any]:
    os.makedirs(output_dir, exist_ok=True)
    slug = _slug(exam_config.get("title", "Evaluacion_SCORM"))
    stage_dir = os.path.join(output_dir, f"stage_{slug}")
    if os.path.exists(stage_dir):
        shutil.rmtree(stage_dir)
    shutil.copytree(TEMPLATE_DIR, stage_dir)

    assets_dir = os.path.join(stage_dir, "assets")
    os.makedirs(assets_dir, exist_ok=True)

    # Copiar solo las imágenes realmente referenciadas en las preguntas
    used_assets = set()
    clean_questions = []
    for idx, q in enumerate(questions):
        q_copy = dict(q)
        q_copy["id"] = q_copy.get("id") or f"Q_{idx + 1:02d}"
        img_ref = (q_copy.get("image_ref") or "").strip()
        if img_ref and images_dir:
            src_img = os.path.join(images_dir, os.path.basename(img_ref))
            if os.path.isfile(src_img):
                dst_name = os.path.basename(img_ref)
                shutil.copy2(src_img, os.path.join(assets_dir, dst_name))
                q_copy["image_path"] = f"assets/{dst_name}"
                used_assets.add(f"assets/{dst_name}")
            else:
                q_copy["image_path"] = ""
        else:
            q_copy["image_path"] = ""
        clean_questions.append(q_copy)

    total_to_serve = min(
        len(clean_questions),
        max(1, int(exam_config.get("questions_per_student", len(clean_questions)))),
    )

    payload = {
        "config": {
            "EXAM_TITLE": exam_config.get("title") or "Evaluación SCORM",
            "COURSE_NAME": exam_config.get("subject") or "Asignatura",
            "SCHEDULE_LABEL": exam_config.get("schedule") or f"{int(exam_config.get('duration_minutes', 30))} minutos",
            "TOTAL_QUESTIONS": total_to_serve,
            "POINTS_MAX": float(exam_config.get("points_max", 10)),
            "DURATION_MINUTES": int(exam_config.get("duration_minutes", 30)),
            "MAX_WARNINGS": int(exam_config.get("max_warnings", 2)),
            "SEQUENTIAL": bool(exam_config.get("sequential", True)),
            "PARTIAL_CREDIT": bool(exam_config.get("partial_credit", True)),
            "SHOW_REVIEW": bool(exam_config.get("show_review", True)),
            "SHEETS_WEBAPP_URL": (exam_config.get("sheets_url") or "").strip(),
            "DIFFICULTY_QUOTAS": {
                "facil": int(exam_config.get("quota_easy", 0)),
                "media": int(exam_config.get("quota_medium", 0)),
                "dificil": int(exam_config.get("quota_hard", 0)),
            },
        },
        "bank": clean_questions,
    }

    data_js_path = os.path.join(stage_dir, "js", "exam_data.js")
    with open(data_js_path, "w", encoding="utf-8") as f:
        f.write("window.EXAM_BUNDLE = " + json.dumps(payload, ensure_ascii=False, indent=2) + ";\n")

    # Recolectar todos los archivos del paquete para imsmanifest.xml
    rel_files = []
    for dirpath, _, filenames in os.walk(stage_dir):
        for fname in sorted(filenames):
            if fname == "imsmanifest.xml":
                continue
            full = os.path.join(dirpath, fname)
            rel_files.append(os.path.relpath(full, stage_dir).replace(os.sep, "/"))

    file_tags = "\n".join(f'      <file href="{escape(rf)}"/>' for rf in sorted(rel_files))
    mastery = round(float(exam_config.get("points_max", 10)) * 0.7, 2)
    manifest_xml = f"""<?xml version="1.0" standalone="no" ?>
<manifest identifier="SCORM_{escape(slug)}" version="1.0"
          xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
          xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2"
          xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
          xsi:schemaLocation="http://www.imsproject.org/xsd/imscp_rootv1p1p2 imscp_rootv1p1p2.xsd
                              http://www.adlnet.org/xsd/adlcp_rootv1p2 adlcp_rootv1p2.xsd">
  <metadata>
    <schema>ADL SCORM</schema>
    <schemaversion>1.2</schemaversion>
  </metadata>
  <organizations default="ORG_{escape(slug)}">
    <organization identifier="ORG_{escape(slug)}">
      <title>{escape(exam_config.get("title") or "Evaluación SCORM")}</title>
      <item identifier="ITEM_1" identifierref="RES_1">
        <title>{escape(exam_config.get("title") or "Evaluación SCORM")}</title>
        <adlcp:masteryscore>{mastery}</adlcp:masteryscore>
      </item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="RES_1" type="webcontent" adlcp:scormtype="sco" href="index.html">
{file_tags}
    </resource>
  </resources>
</manifest>
"""
    manifest_path = os.path.join(stage_dir, "imsmanifest.xml")
    with open(manifest_path, "w", encoding="utf-8") as f:
        f.write(manifest_xml)

    # Validar XML del manifiesto
    ET.parse(manifest_path)

    zip_filename = f"SCORM_{slug}.zip"
    zip_path = os.path.join(output_dir, zip_filename)
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(manifest_path, "imsmanifest.xml")
        for rf in sorted(rel_files):
            zf.write(os.path.join(stage_dir, rf.replace("/", os.sep)), rf)

    # Validación final del ZIP
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = set(zf.namelist())
        assert "imsmanifest.xml" in names, "Falta imsmanifest.xml en la raíz del ZIP"
        assert "index.html" in names, "Falta index.html en la raíz del ZIP"

    return {
        "zip_path": zip_path,
        "zip_filename": zip_filename,
        "stage_dir": stage_dir,
        "size_kb": round(os.path.getsize(zip_path) / 1024.0, 1),
        "file_count": len(rel_files) + 1,
        "used_assets": sorted(list(used_assets)),
    }


def export_moodle_xml(title: str, questions: List[Dict[str, Any]]) -> str:
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', "<quiz>"]
    lines.append('  <question type="category">')
    lines.append(f"    <category><text>$course$/top/{escape(title or 'Evaluacion')}</text></category>")
    lines.append("  </question>")

    for idx, q in enumerate(questions, start=1):
        qtype = q.get("type", "single")
        name = escape(f"P{idx:02d}_{q.get('topic', 'Tema')}")
        prompt = q.get("prompt", "")
        svg = q.get("svg", "")
        html_body = f"<p>{escape(prompt)}</p>" + (f"<div>{svg}</div>" if svg else "")

        if qtype in ("single", "multi"):
            opts = q.get("options") or []
            c_idx = set(q.get("correct_indices") or [0])
            pos_frac = round(100.0 / max(1, len(c_idx)), 5)
            neg_frac = -round(100.0 / max(1, len(opts) - len(c_idx)), 5) if qtype == "multi" and len(opts) > len(c_idx) else 0
            lines.append('  <question type="multichoice">')
            lines.append(f"    <name><text>{name}</text></name>")
            lines.append(f'    <questiontext format="html"><text><![CDATA[{html_body}]]></text></questiontext>')
            lines.append(f"    <single>{'true' if qtype == 'single' else 'false'}</single>")
            lines.append("    <shuffleanswers>true</shuffleanswers>")
            for i, opt in enumerate(opts):
                frac = pos_frac if i in c_idx else neg_frac
                lines.append(f'    <answer fraction="{frac}" format="html"><text><![CDATA[{opt}]]></text></answer>')
            lines.append("  </question>")
        elif qtype == "tf":
            is_true = bool(q.get("correct_bool", True))
            lines.append('  <question type="truefalse">')
            lines.append(f"    <name><text>{name}</text></name>")
            lines.append(f'    <questiontext format="html"><text><![CDATA[{html_body}]]></text></questiontext>')
            lines.append(f'    <answer fraction="{100 if is_true else 0}" format="moodle_auto_format"><text>true</text></answer>')
            lines.append(f'    <answer fraction="{0 if is_true else 100}" format="moodle_auto_format"><text>false</text></answer>')
            lines.append("  </question>")
        elif qtype == "match":
            lines.append('  <question type="matching">')
            lines.append(f"    <name><text>{name}</text></name>")
            lines.append(f'    <questiontext format="html"><text><![CDATA[{html_body}]]></text></questiontext>')
            lines.append("    <shuffleanswers>true</shuffleanswers>")
            for p in (q.get("pairs") or []):
                lines.append(f'    <subquestion format="html"><text><![CDATA[{p.get("left", "")}]]></text><answer><text>{escape(p.get("right", ""))}</text></answer></subquestion>')
            lines.append("  </question>")
        elif qtype == "fill":
            # Exportar como shortanswer del primer hueco (o Cloze simple)
            blanks = q.get("blanks") or []
            cloze_text = prompt
            for b in blanks:
                acc = b.get("accepted") or ["respuesta"]
                opts_str = "~".join(f"={a}" for a in acc)
                cloze_text = cloze_text.replace("___", f"{{1:SHORTANSWER:{opts_str}}}", 1)
            lines.append('  <question type="cloze">')
            lines.append(f"    <name><text>{name}</text></name>")
            lines.append(f'    <questiontext format="html"><text><![CDATA[<p>{cloze_text}</p>]]></text></questiontext>')
            lines.append("  </question>")

    lines.append("</quiz>")
    return "\n".join(lines)
