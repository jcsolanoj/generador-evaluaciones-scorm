import base64
import csv
import io
import os
import re
import shutil
import xml.etree.ElementTree as ET
import zipfile
from typing import Any, Dict, List, Tuple

import docx
import fitz  # PyMuPDF
import openpyxl
import requests
from bs4 import BeautifulSoup

SUPPORTED_EXTS = {
    ".pdf", ".docx", ".xml", ".xlsx", ".csv", ".txt", ".md",
    ".png", ".jpg", ".jpeg", ".webp", ".svg",
}


def _safe_name(name: str) -> str:
    base = re.sub(r"[^a-zA-Z0-9._-]+", "_", name).strip("_")
    return base or "archivo"


def _save_image_bytes(img_bytes: bytes, ext: str, images_dir: str, prefix: str, counter: List[int]) -> str:
    os.makedirs(images_dir, exist_ok=True)
    counter[0] += 1
    ext_clean = ext.lower().lstrip(".")
    if ext_clean == "jpeg":
        ext_clean = "jpg"
    fname = f"{_safe_name(prefix)}_{counter[0]:03d}.{ext_clean}"
    fpath = os.path.join(images_dir, fname)
    with open(fpath, "wb") as f:
        f.write(img_bytes)
    return fname


def extract_pdf(file_bytes: bytes, filename: str, images_dir: str, counter: List[int]) -> Tuple[str, List[Dict[str, str]]]:
    doc = fitz.open(stream=file_bytes, filetype="pdf")
    text_parts = []
    images = []
    seen_xrefs = set()

    for p_idx, page in enumerate(doc):
        txt = page.get_text("text").strip()
        if txt:
            text_parts.append(f"[PDF {filename} - Pág. {p_idx + 1}]\n{txt}")

        for img_info in page.get_images(full=True):
            xref = img_info[0]
            if xref in seen_xrefs:
                continue
            seen_xrefs.add(xref)
            try:
                base_img = doc.extract_image(xref)
                w, h = base_img.get("width", 0), base_img.get("height", 0)
                if w < 70 or h < 70:
                    continue
                ext = base_img.get("ext", "png")
                fname = _save_image_bytes(base_img["image"], ext, images_dir, f"pdf_p{p_idx + 1}", counter)
                images.append({
                    "filename": fname,
                    "source": f"{filename} (Pág. {p_idx + 1})",
                    "size": f"{w}x{h}",
                })
            except Exception:
                continue

    doc.close()
    return "\n\n".join(text_parts), images


def extract_docx(file_bytes: bytes, filename: str, images_dir: str, counter: List[int]) -> Tuple[str, List[Dict[str, str]]]:
    d = docx.Document(io.BytesIO(file_bytes))
    parts = [f"[DOCX {filename}]"]
    for p in d.paragraphs:
        if p.text.strip():
            parts.append(p.text.strip())
    for table in d.tables:
        for row in table.rows:
            cells = [c.text.strip().replace("\n", " ") for c in row.cells]
            if any(cells):
                parts.append(" | ".join(cells))

    images = []
    try:
        with zipfile.ZipFile(io.BytesIO(file_bytes), "r") as zf:
            for item in zf.namelist():
                if item.startswith("word/media/"):
                    ext = os.path.splitext(item)[1].lower().lstrip(".")
                    if ext in {"png", "jpg", "jpeg", "webp"}:
                        data = zf.read(item)
                        if len(data) < 1500:
                            continue
                        fname = _save_image_bytes(data, ext, images_dir, "docx_fig", counter)
                        images.append({"filename": fname, "source": filename, "size": f"{len(data)//1024} KB"})
    except Exception:
        pass

    return "\n".join(parts), images


def extract_moodle_xml(file_bytes: bytes, filename: str, images_dir: str, counter: List[int]) -> Tuple[str, List[Dict[str, str]]]:
    root = ET.fromstring(file_bytes)
    parts = [f"[Moodle XML {filename}]"]
    images = []
    q_num = 0
    for q in root.findall("question"):
        qtype = q.attrib.get("type", "")
        if qtype == "category":
            cat_el = q.find(".//text")
            if cat_el is not None and cat_el.text:
                parts.append(f"\n--- Categoría: {cat_el.text} ---")
            continue
        q_num += 1
        qt_el = q.find("questiontext/text")
        qt_raw = (qt_el.text or "") if qt_el is not None else ""
        img_refs = []
        for ext, b64 in re.findall(r'data:image/([^;]+);base64,([^"]+)', qt_raw):
            try:
                raw_img = base64.b64decode(b64)
                fname = _save_image_bytes(raw_img, ext, images_dir, f"xml_q{q_num}", counter)
                images.append({"filename": fname, "source": f"{filename} (Pregunta {q_num})", "size": f"{len(raw_img)//1024} KB"})
                img_refs.append(fname)
            except Exception:
                pass
        qt_clean = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", qt_raw)).strip()
        ans_lines = []
        for a in q.findall("answer"):
            frac = a.attrib.get("fraction", "0")
            atxt_el = a.find("text")
            atxt = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", (atxt_el.text or "") if atxt_el is not None else "")).strip()
            ans_lines.append(f"  [{frac}%] {atxt}")
        img_note = f" [IMAGENES: {', '.join(img_refs)}]" if img_refs else ""
        parts.append(f"Q{q_num} ({qtype}){img_note}: {qt_clean}\n" + "\n".join(ans_lines))

    return "\n".join(parts), images


def extract_spreadsheet(file_bytes: bytes, filename: str) -> str:
    ext = os.path.splitext(filename)[1].lower()
    parts = [f"[Tabla {filename}]"]
    if ext == ".csv":
        text = file_bytes.decode("utf-8-sig", errors="replace")
        for row in csv.reader(io.StringIO(text)):
            if any(c.strip() for c in row):
                parts.append(" | ".join(c.strip() for c in row))
    else:
        wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
        for name in wb.sheetnames:
            ws = wb[name]
            parts.append(f"--- Hoja: {name} ---")
            for row in ws.iter_rows(values_only=True):
                vals = [str(v).strip() for v in row if v is not None and str(v).strip()]
                if vals:
                    parts.append(" | ".join(vals))
    return "\n".join(parts)


def extract_url(url: str) -> str:
    resp = requests.get(url.strip(), timeout=15, headers={"User-Agent": "Mozilla/5.0"})
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "html.parser")
    for tag in soup(["script", "style", "nav", "footer", "header", "noscript", "aside"]):
        tag.decompose()
    title = soup.title.string.strip() if soup.title and soup.title.string else url
    text = re.sub(r"\n{3,}", "\n\n", soup.get_text("\n")).strip()
    return f"[Web: {title} ({url})]\n{text[:25000]}"


def extract_file_bytes(file_bytes: bytes, filename: str, images_dir: str, counter: List[int]) -> Tuple[str, List[Dict[str, str]]]:
    ext = os.path.splitext(filename)[1].lower()
    if ext == ".pdf":
        return extract_pdf(file_bytes, filename, images_dir, counter)
    if ext == ".docx":
        return extract_docx(file_bytes, filename, images_dir, counter)
    if ext == ".xml":
        return extract_moodle_xml(file_bytes, filename, images_dir, counter)
    if ext in {".xlsx", ".csv"}:
        return extract_spreadsheet(file_bytes, filename), []
    if ext in {".txt", ".md"}:
        return f"[Texto {filename}]\n" + file_bytes.decode("utf-8-sig", errors="replace"), []
    if ext in {".png", ".jpg", ".jpeg", ".webp", ".svg"}:
        fname = _save_image_bytes(file_bytes, ext, images_dir, os.path.splitext(filename)[0], counter)
        return "", [{"filename": fname, "source": filename, "size": f"{max(1, len(file_bytes)//1024)} KB"}]
    return "", []


def extract_folder(folder_path: str, images_dir: str, counter: List[int]) -> Dict[str, Any]:
    if not os.path.isdir(folder_path):
        raise ValueError(f"La carpeta no existe: {folder_path}")
    texts = []
    images = []
    processed = []
    for entry in sorted(os.listdir(folder_path)):
        full = os.path.join(folder_path, entry)
        if not os.path.isfile(full):
            continue
        ext = os.path.splitext(entry)[1].lower()
        if ext not in SUPPORTED_EXTS:
            continue
        with open(full, "rb") as f:
            raw = f.read()
        txt, imgs = extract_file_bytes(raw, entry, images_dir, counter)
        if txt:
            texts.append(txt)
        images.extend(imgs)
        processed.append(entry)
    return {
        "text": "\n\n".join(texts),
        "images": images,
        "files": processed,
    }
