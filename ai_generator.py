import json
import re
from typing import Any, Dict, List, Optional

from google import genai

DEFAULT_MODEL = "gemini-4-hydrogen"
AVAILABLE_MODELS = {
    "gemini-4-hydrogen": "Gemini 4 Hydrogen (Equilibrado y rápido — Recomendado)",
    "gemini-3.5-flash-lite": "Gemini 3.5 Flash-Lite (Más económico / ultrarrápido)",
    "gemini-4-neon": "Gemini 4 Neon (Máxima calidad en ciencias/SVG complejos)",
}

QUESTION_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "questions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "type": {
                        "type": "string",
                        "enum": ["single", "multi", "tf", "match", "fill", "parametric"],
                    },
                    "difficulty": {
                        "type": "string",
                        "enum": ["facil", "media", "dificil"],
                    },
                    "topic": {"type": "string"},
                    "prompt": {"type": "string"},
                    "options": {"type": "array", "items": {"type": "string"}},
                    "correct_indices": {"type": "array", "items": {"type": "integer"}},
                    "correct_bool": {"type": "boolean"},
                    "pairs": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "left": {"type": "string"},
                                "right": {"type": "string"},
                            },
                            "required": ["left", "right"],
                        },
                    },
                    "blanks": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "accepted": {"type": "array", "items": {"type": "string"}},
                                "numeric_tol": {"type": "number"},
                            },
                            "required": ["accepted"],
                        },
                    },
                    "variables": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "name": {"type": "string"},
                                "values": {"type": "array", "items": {"type": "number"}},
                            },
                            "required": ["name", "values"],
                        },
                    },
                    "formula": {"type": "string"},
                    "distractor_formulas": {"type": "array", "items": {"type": "string"}},
                    "unit": {"type": "string"},
                    "decimals": {"type": "integer"},
                    "svg": {"type": "string"},
                    "image_ref": {"type": "string"},
                    "explanation": {"type": "string"},
                },
                "required": ["type", "difficulty", "topic", "prompt"],
            },
        }
    },
    "required": ["questions"],
}


def _sanitize_svg(svg: str) -> str:
    if not svg or "<svg" not in svg.lower():
        return ""
    cleaned = re.sub(r"<script[\s\S]*?</script>", "", svg, flags=re.IGNORECASE)
    cleaned = re.sub(r"\son\w+\s*=\s*(['\"]).*?\1", "", cleaned, flags=re.IGNORECASE)
    return cleaned.strip()


def _normalize_question(q: Dict[str, Any], idx: int, valid_images: set) -> Dict[str, Any]:
    qtype = q.get("type", "single")
    out: Dict[str, Any] = {
        "id": f"Q_{idx + 1:02d}",
        "type": qtype,
        "difficulty": q.get("difficulty", "media"),
        "topic": (q.get("topic") or "General").strip(),
        "prompt": (q.get("prompt") or "").strip(),
        "svg": _sanitize_svg(q.get("svg") or ""),
        "image_ref": q.get("image_ref") if q.get("image_ref") in valid_images else "",
        "explanation": (q.get("explanation") or "").strip(),
    }

    if qtype in ("single", "multi"):
        opts = [str(o).strip() for o in (q.get("options") or []) if str(o).strip()]
        if len(opts) < 2:
            opts = ["Opción A", "Opción B", "Opción C", "Opción D"]
        c_idx = [i for i in (q.get("correct_indices") or [0]) if isinstance(i, int) and 0 <= i < len(opts)]
        if not c_idx:
            c_idx = [0]
        if qtype == "single":
            c_idx = [c_idx[0]]
        out["options"] = opts
        out["correct_indices"] = sorted(list(set(c_idx)))

    elif qtype == "tf":
        out["correct_bool"] = bool(q.get("correct_bool", True))

    elif qtype == "match":
        pairs = [
            {"left": str(p.get("left", "")).strip(), "right": str(p.get("right", "")).strip()}
            for p in (q.get("pairs") or [])
            if str(p.get("left", "")).strip() and str(p.get("right", "")).strip()
        ]
        if len(pairs) < 2:
            pairs = [{"left": "Concepto 1", "right": "Definición 1"}, {"left": "Concepto 2", "right": "Definición 2"}]
        out["pairs"] = pairs

    elif qtype == "fill":
        blanks = []
        for b in (q.get("blanks") or []):
            acc = [str(a).strip() for a in (b.get("accepted") or []) if str(a).strip()]
            if acc:
                blanks.append({"accepted": acc, "numeric_tol": float(b.get("numeric_tol") or 0)})
        # Asegurar que existan tantos ___ como blanks
        count_slots = out["prompt"].count("___")
        if count_slots == 0 and blanks:
            out["prompt"] = out["prompt"] + " ___"
            count_slots = 1
        if not blanks:
            blanks = [{"accepted": ["respuesta"], "numeric_tol": 0}]
        out["blanks"] = blanks[:max(1, count_slots)]

    elif qtype == "parametric":
        variables = []
        for v in (q.get("variables") or []):
            vname = re.sub(r"[^a-zA-Z0-9_]", "", str(v.get("name", "")))
            vals = [float(x) for x in (v.get("values") or []) if isinstance(x, (int, float))]
            if vname and vals:
                variables.append({"name": vname, "values": vals})
        if not variables:
            variables = [{"name": "x", "values": [2, 4, 6, 8]}]
        out["variables"] = variables
        out["formula"] = (q.get("formula") or variables[0]["name"]).strip()
        dforms = [str(d).strip() for d in (q.get("distractor_formulas") or []) if str(d).strip()]
        while len(dforms) < 3:
            dforms.append(f"({out['formula']}) + {len(dforms) + 2}")
        out["distractor_formulas"] = dforms[:3]
        out["unit"] = (q.get("unit") or "").strip()
        out["decimals"] = max(0, min(4, int(q.get("decimals", 2))))

    return out


def generate_questions_with_ai(
    source_text: str,
    topic_prompt: str,
    spec: Dict[str, Any],
    available_images: List[Dict[str, str]],
) -> Dict[str, Any]:
    model = spec.get("model") or DEFAULT_MODEL
    if model not in AVAILABLE_MODELS:
        model = DEFAULT_MODEL

    total = int(spec.get("total_questions", 10))
    diff_easy = int(spec.get("easy", 4))
    diff_med = int(spec.get("medium", 4))
    diff_hard = int(spec.get("hard", 2))
    if diff_easy + diff_med + diff_hard != total:
        diff_easy = round(total * 0.4)
        diff_med = round(total * 0.4)
        diff_hard = max(0, total - diff_easy - diff_med)

    types_cfg = spec.get("types") or {}
    multi_correct_count = int(spec.get("multi_correct_count", 2))
    include_svg = bool(spec.get("include_svg", True))
    subject = (spec.get("subject") or "General").strip()

    type_lines = []
    for t_key, t_label in [
        ("single", "Opción múltiple (1 sola correcta)"),
        ("multi", f"Opción múltiple con VARIAS correctas (exactamente {multi_correct_count} correctas de 4-5 opciones)"),
        ("tf", "Verdadero / Falso"),
        ("match", "Emparejar / Enlazar (3 a 4 pares concepto-definición)"),
        ("fill", "Rellenar / Completar espacios en blanco (usa '___' en el enunciado para cada hueco)"),
        ("parametric", "Parametrizada con valores aleatorios diferentes por estudiante (usa {{var}} en prompt y fórmula JS válida)"),
    ]:
        cnt = int(types_cfg.get(t_key, 0))
        if cnt > 0:
            type_lines.append(f"- {t_key}: {cnt} preguntas ({t_label})")

    if not type_lines:
        type_lines.append(f"- single: {total} preguntas (Opción múltiple con 1 sola correcta)")

    img_list_txt = "Ninguna imagen extraída."
    if available_images:
        img_list_txt = "\n".join(
            f"- {im['filename']} (origen: {im.get('source', '')})" for im in available_images[:30]
        )

    svg_instruction = (
        "Cuando una pregunta sea visual, de cálculo, esquema, diagrama, gráfica o parametrizada, genera un campo 'svg' con un diagrama <svg viewBox='0 0 420 210' xmlns='http://www.w3.org/2000/svg'> limpio, claro, fondo #f8fafc, texto legible (>=13px) y SIN etiquetas <script>. En preguntas 'parametric', usa los mismos marcadores {{var}} dentro del SVG para que los valores del dibujo cambien automáticamente para cada estudiante."
        if include_svg
        else "Deja el campo 'svg' vacío salvo que sea estrictamente indispensable."
    )

    system_prompt = f"""Eres un diseñador pedagógico universitario experto en la asignatura '{subject}'.
Tu tarea es generar EXACTAMENTE {total} preguntas académicas rigurosas en español, verificadas matemática y conceptualmente, en formato JSON estricto.

REGLAS ESTRICTAS:
1. Total exacto: {total} preguntas.
2. Distribución de dificultad:
   - facil: {diff_easy}
   - media: {diff_med}
   - dificil: {diff_hard}
3. Distribución exacta por tipo:
{chr(10).join(type_lines)}
4. Detalles por tipo:
   - 'single': 4 opciones claras y distintas, 'correct_indices' con exactamente 1 entero (ej. [0]).
   - 'multi': 4 o 5 opciones, 'correct_indices' con exactamente {multi_correct_count} enteros correctos.
   - 'tf': 'correct_bool' booleano true o false.
   - 'match': 'pairs' con 3 o 4 pares claros ('left' y 'right' distintos).
   - 'fill': coloca '___' en 'prompt' donde va cada respuesta (1 a 3 huecos); en 'blanks' pon un objeto por cada hueco con 'accepted' (lista de respuestas válidas/sinónimos cortos).
   - 'parametric': en 'prompt' usa marcadores como {{V}} o {{R}}; en 'variables' da listas de 4 a 6 números limpios que produzcan resultados exactos sin divisiones por cero; en 'formula' pon una expresión matemática JS simple (ej. 'V / R', 'Math.pow(I, 2) * R'); en 'distractor_formulas' pon 3 expresiones JS que NUNCA den el mismo resultado que 'formula'; define 'unit' y 'decimals'.
5. Imágenes de los documentos base disponibles (si el texto menciona una figura de estas, puedes poner su nombre exacto en 'image_ref'):
{img_list_txt}
6. Gráficos SVG: {svg_instruction}
7. Incluye una breve 'explanation' en cada pregunta para retroalimentación y recalificación.
"""

    user_content = f"Tema o instrucciones del docente:\n{topic_prompt or 'Basarse en el material adjunto.'}\n\n"
    if source_text.strip():
        # Recorte seguro a ~45,000 caracteres para mantener costos mínimos y respuesta rápida
        user_content += "MATERIAL BASE EXTRAÍDO DE LOS DOCUMENTOS:\n" + source_text[:45000]

    client = genai.Client()
    interaction = client.interactions.create(
        model=model,
        system_instruction=system_prompt,
        input=user_content,
        response_format=QUESTION_SCHEMA,
    )

    raw_text = interaction.output_text or "{}"
    parsed = json.loads(raw_text)
    valid_imgs = {im["filename"] for im in available_images}
    normalized = [
        _normalize_question(q, idx, valid_imgs)
        for idx, q in enumerate(parsed.get("questions") or [])
    ]

    usage_info = {}
    if getattr(interaction, "usage", None):
        u = interaction.usage
        usage_info = {
            "total_tokens": getattr(u, "total_tokens", None),
            "input_tokens": getattr(u, "total_input_tokens", None),
            "output_tokens": getattr(u, "total_output_tokens", None),
        }

    return {
        "model": model,
        "questions": normalized,
        "usage": usage_info,
    }


def generate_svg_for_question(prompt_text: str, topic: str, model: str = DEFAULT_MODEL) -> str:
    if model not in AVAILABLE_MODELS:
        model = DEFAULT_MODEL
    schema = {
        "type": "object",
        "properties": {"svg": {"type": "string"}},
        "required": ["svg"],
    }
    client = genai.Client()
    interaction = client.interactions.create(
        model=model,
        system_instruction=(
            "Genera únicamente un diagrama educativo vectorial limpio en SVG "
            "(viewBox='0 0 420 210', fondo #f8fafc, trazos nítidos, texto >=13px, sin <script>) "
            "que ilustre la pregunta académica dada. Si la pregunta tiene marcadores {{var}}, úsalos en las etiquetas del SVG."
        ),
        input=f"Tema: {topic}\nPregunta: {prompt_text}",
        response_format=schema,
    )
    data = json.loads(interaction.output_text or "{}")
    return _sanitize_svg(data.get("svg", ""))
