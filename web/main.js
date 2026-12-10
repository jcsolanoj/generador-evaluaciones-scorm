(function () {
  "use strict";

  const state = {
    sessionId: "ses_" + Math.random().toString(36).slice(2, 10),
    queuedFiles: [],
    extractedImages: [],
    questions: [],
  };

  const $ = (id) => document.getElementById(id);

  const TYPE_LABELS = {
    single: "Opción única",
    multi: "Varias correctas (Parcial)",
    tf: "Verdadero / Falso",
    match: "Emparejar / Enlazar (Parcial)",
    fill: "Rellenar / Completar (Parcial)",
    parametric: "Parametrizada (Valores distintos)",
  };

  async function init() {
    try {
      const r = await fetch("/api/health");
      const d = await r.json();
      const pill = $("apiStatusPill");
      if (d.has_gemini_key) {
        pill.className = "pill pill-ok";
        pill.textContent = "Gemini API lista ✓";
      } else {
        pill.className = "pill pill-err";
        pill.textContent = "Falta GEMINI_API_KEY";
      }
      if (d.default_sheets_url && $("inpSheetsUrl") && !$("inpSheetsUrl").value.trim()) {
        $("inpSheetsUrl").value = d.default_sheets_url;
      }
    } catch {
      $("apiStatusPill").textContent = "Servidor desconectado";
    }

    setupDropZone();
    setupTypeCounters();
    $("btnExtract").addEventListener("click", doExtract);
    $("btnClearSession").addEventListener("click", doClear);
    $("btnGenerateAI").addEventListener("click", doGenerateAI);
    $("btnAddManual").addEventListener("click", addManualQuestion);
    $("btnBuildScorm").addEventListener("click", doBuildScorm);
    $("btnExportXml").addEventListener("click", doExportXml);

    $("btnShowScript").addEventListener("click", async () => {
      const r = await fetch("/api/apps-script");
      $("txtAppsScript").value = await r.text();
      $("scriptModal").classList.remove("hidden");
    });
    $("btnCloseScript").addEventListener("click", () => $("scriptModal").classList.add("hidden"));
    $("btnCopyScript").addEventListener("click", () => {
      $("txtAppsScript").select();
      navigator.clipboard.writeText($("txtAppsScript").value);
      $("btnCopyScript").textContent = "✓ Copiado";
      setTimeout(() => { $("btnCopyScript").textContent = "📋 Copiar código"; }, 1800);
    });
  }

  function setupDropZone() {
    const dz = $("dropZone");
    const fi = $("fileInput");
    dz.addEventListener("click", () => fi.click());
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("dragover");
      addFiles(e.dataTransfer.files);
    });
    fi.addEventListener("change", () => { addFiles(fi.files); fi.value = ""; });
  }

  function addFiles(fileList) {
    for (const f of fileList) state.queuedFiles.push(f);
    renderQueuedFiles();
  }

  function renderQueuedFiles() {
    const box = $("queuedFiles");
    box.innerHTML = "";
    state.queuedFiles.forEach((f, idx) => {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.innerHTML = `${f.name} <button type="button" style="border:none;background:none;cursor:pointer;font-weight:700;color:#0369a1;">×</button>`;
      chip.querySelector("button").addEventListener("click", () => {
        state.queuedFiles.splice(idx, 1);
        renderQueuedFiles();
      });
      box.appendChild(chip);
    });
  }

  function getTypesMap() {
    const map = {};
    let total = 0;
    document.querySelectorAll(".type-qty").forEach((inp) => {
      const v = Math.max(0, parseInt(inp.value || "0", 10));
      map[inp.dataset.type] = v;
      total += v;
    });
    return { map, total };
  }

  function setupTypeCounters() {
    const sync = () => {
      const { total } = getTypesMap();
      $("lblTotalTypes").textContent = "Total: " + total;
      $("inpPerStudent").value = total || 10;
      const dSum = (+$("inpEasy").value || 0) + (+$("inpMedium").value || 0) + (+$("inpHard").value || 0);
      $("diffWarn").classList.toggle("hidden", dSum === total);
    };
    document.querySelectorAll(".type-qty, .diff-qty").forEach((el) => el.addEventListener("input", sync));
    sync();
  }

  async function doExtract() {
    const fd = new FormData();
    fd.append("session_id", state.sessionId);
    fd.append("folder_path", $("inpFolderPath").value.trim());
    fd.append("urls", $("inpUrls").value.trim());
    state.queuedFiles.forEach((f) => fd.append("files", f));

    $("btnExtract").disabled = true;
    $("extractSummary").textContent = "Extrayendo archivos...";
    try {
      const r = await fetch("/api/extract", { method: "POST", body: fd });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Error en extracción");
      state.queuedFiles = [];
      renderQueuedFiles();
      state.extractedImages = d.images || [];
      renderGallery();
      const warnTxt = d.warnings && d.warnings.length ? ` | Avisos: ${d.warnings.join("; ")}` : "";
      $("extractSummary").textContent = `✓ Extraído: ${d.text_chars.toLocaleString()} caracteres y ${state.extractedImages.length} imágenes.${warnTxt}`;
    } catch (err) {
      $("extractSummary").textContent = "Error: " + err.message;
    } finally {
      $("btnExtract").disabled = false;
    }
  }

  async function doClear() {
    await fetch(`/api/session/${state.sessionId}/clear`, { method: "POST" });
    state.queuedFiles = [];
    state.extractedImages = [];
    renderQueuedFiles();
    renderGallery();
    $("extractSummary").textContent = "Fuentes limpiadas.";
  }

  function renderGallery() {
    const wrap = $("galleryWrap");
    const gal = $("imageGallery");
    if (!state.extractedImages.length) {
      wrap.classList.add("hidden");
      gal.innerHTML = "";
      return;
    }
    wrap.classList.remove("hidden");
    gal.innerHTML = state.extractedImages.map((im) => `
      <div class="img-card">
        <img src="${im.url}" alt="${im.filename}" />
        <div class="cap"><strong>${im.filename}</strong><br/>${im.source || ""}</div>
      </div>
    `).join("");
  }

  async function doGenerateAI() {
    // Si hay archivos en cola sin extraer, extráelos primero automáticamente
    if (state.queuedFiles.length > 0 || $("inpFolderPath").value.trim() || $("inpUrls").value.trim()) {
      await doExtract();
      $("inpFolderPath").value = "";
      $("inpUrls").value = "";
    }

    const { map, total } = getTypesMap();
    if (total <= 0) {
      alert("Indica al menos 1 pregunta en la distribución por tipo.");
      return;
    }

    const payload = {
      session_id: state.sessionId,
      topic_prompt: $("inpTopicPrompt").value.trim(),
      subject: $("inpSubject").value.trim() || "General",
      model: $("selModel").value,
      total_questions: total,
      easy: +$("inpEasy").value || 0,
      medium: +$("inpMedium").value || 0,
      hard: +$("inpHard").value || 0,
      multi_correct_count: +$("inpMultiCount").value || 2,
      include_svg: $("chkSvg").checked,
      types: map,
    };

    $("btnGenerateAI").disabled = true;
    $("genStatus").textContent = "⏳ Generando preguntas y gráficos con Gemini... (puede tomar 10–25 segundos)";
    try {
      const r = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Error generando con IA");
      state.questions = d.questions || [];
      const tok = d.usage && d.usage.total_tokens ? ` (${d.usage.total_tokens} tokens)` : "";
      $("genStatus").textContent = `✓ ${state.questions.length} preguntas generadas con ${d.model}${tok}. Revísalas abajo antes de empacar.`;
      $("panelEditor").classList.remove("hidden");
      renderEditor();
      $("panelEditor").scrollIntoView({ behavior: "smooth" });
    } catch (err) {
      $("genStatus").textContent = "❌ " + err.message;
    } finally {
      $("btnGenerateAI").disabled = false;
    }
  }

  function addManualQuestion() {
    state.questions.push({
      id: "Q_" + (state.questions.length + 1),
      type: "single",
      difficulty: "media",
      topic: $("inpSubject").value.trim() || "General",
      prompt: "Escribe aquí el enunciado de la pregunta...",
      options: ["Opción correcta", "Distractor 1", "Distractor 2", "Distractor 3"],
      correct_indices: [0],
      svg: "",
      image_ref: "",
      explanation: "",
    });
    $("panelEditor").classList.remove("hidden");
    renderEditor();
  }

  function renderEditor() {
    const list = $("questionsList");
    list.innerHTML = "";

    state.questions.forEach((q, idx) => {
      const card = document.createElement("div");
      card.className = "q-card";

      const imgOpts = ['<option value="">(Sin imagen de documento)</option>'].concat(
        state.extractedImages.map((im) =>
          `<option value="${im.filename}" ${q.image_ref === im.filename ? "selected" : ""}>${im.filename} (${im.source || ""})</option>`
        )
      ).join("");

      card.innerHTML = `
        <div class="q-card-top">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <span class="q-tag">#${idx + 1} • ${TYPE_LABELS[q.type] || q.type}</span>
            <select class="ed-diff" style="padding:4px 8px;border-radius:6px;border:1px solid #cbd5e1;font-size:12px;">
              <option value="facil" ${q.difficulty === "facil" ? "selected" : ""}>Fácil</option>
              <option value="media" ${q.difficulty === "media" ? "selected" : ""}>Media</option>
              <option value="dificil" ${q.difficulty === "dificil" ? "selected" : ""}>Difícil</option>
            </select>
            <input class="ed-topic" type="text" value="${escapeAttr(q.topic || "")}" placeholder="Tema" style="padding:4px 8px;border-radius:6px;border:1px solid #cbd5e1;font-size:12px;width:160px;" />
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-secondary btn-sm ed-gen-svg">🎨 Generar SVG IA</button>
            <button type="button" class="btn btn-ghost-danger btn-sm ed-del">🗑 Eliminar</button>
          </div>
        </div>

        <div class="field">
          <label>Enunciado ${q.type === "fill" ? "(usa ___ para cada espacio)" : (q.type === "parametric" ? "(usa {{variable}})" : "")}</label>
          <textarea class="ed-prompt" rows="2">${escapeHtml(q.prompt || "")}</textarea>
        </div>

        <div class="ed-body" style="margin-top:10px;"></div>

        <div class="grid-2" style="margin-top:10px;">
          <div class="field">
            <label>Imagen extraída de tus documentos</label>
            <select class="ed-img">${imgOpts}</select>
          </div>
          <div class="field">
            <label>Código SVG (opcional, editable)</label>
            <input class="ed-svg" type="text" value="${escapeAttr(q.svg || "")}" placeholder="<svg ...>...</svg>" />
          </div>
        </div>
        <div class="q-preview-visual ${(!q.image_ref && !q.svg) ? "hidden" : ""}"></div>
      `;

      // Bind common fields
      card.querySelector(".ed-diff").addEventListener("change", (e) => { q.difficulty = e.target.value; });
      card.querySelector(".ed-topic").addEventListener("input", (e) => { q.topic = e.target.value; });
      card.querySelector(".ed-prompt").addEventListener("input", (e) => { q.prompt = e.target.value; });
      card.querySelector(".ed-del").addEventListener("click", () => { state.questions.splice(idx, 1); renderEditor(); });

      const previewBox = card.querySelector(".q-preview-visual");
      const updateVisualPreview = () => {
        let html = "";
        if (q.image_ref) {
          const found = state.extractedImages.find((im) => im.filename === q.image_ref);
          if (found) html += `<img src="${found.url}" alt="preview"/>`;
        }
        if (q.svg) html += `<div>${q.svg}</div>`;
        previewBox.innerHTML = html;
        previewBox.classList.toggle("hidden", !html);
      };
      updateVisualPreview();

      card.querySelector(".ed-img").addEventListener("change", (e) => { q.image_ref = e.target.value; updateVisualPreview(); });
      card.querySelector(".ed-svg").addEventListener("input", (e) => { q.svg = e.target.value; updateVisualPreview(); });

      card.querySelector(".ed-gen-svg").addEventListener("click", async (e) => {
        const btn = e.target;
        btn.disabled = true;
        btn.textContent = "⏳...";
        try {
          const r = await fetch("/api/generate-svg", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prompt: q.prompt, topic: q.topic || "", model: $("selModel").value }),
          });
          const d = await r.json();
          if (d.svg) {
            q.svg = d.svg;
            card.querySelector(".ed-svg").value = d.svg;
            updateVisualPreview();
          }
        } finally {
          btn.disabled = false;
          btn.textContent = "🎨 Generar SVG IA";
        }
      });

      renderTypeSpecificEditor(q, card.querySelector(".ed-body"));
      list.appendChild(card);
    });
  }

  function renderTypeSpecificEditor(q, container) {
    if (q.type === "single" || q.type === "multi") {
      const opts = q.options || [];
      const corr = new Set(q.correct_indices || [0]);
      container.innerHTML = `<div class="muted" style="margin-bottom:6px;">Marca las respuestas correctas (${q.type === "multi" ? "varias permitidas" : "una sola"}):</div>`;
      opts.forEach((optText, oi) => {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:6px;";
        const chk = document.createElement("input");
        chk.type = q.type === "multi" ? "checkbox" : "radio";
        chk.name = "corr_" + q.id + "_" + Math.random().toString(36).slice(2, 6);
        chk.checked = corr.has(oi);
        chk.addEventListener("change", () => {
          if (q.type === "single") q.correct_indices = [oi];
          else {
            const set = new Set(q.correct_indices || []);
            if (chk.checked) set.add(oi); else set.delete(oi);
            q.correct_indices = Array.from(set).sort((a, b) => a - b);
          }
        });
        const inp = document.createElement("input");
        inp.type = "text";
        inp.value = optText;
        inp.style.cssText = "flex:1;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;";
        inp.addEventListener("input", () => { q.options[oi] = inp.value; });
        row.appendChild(chk);
        row.appendChild(inp);
        container.appendChild(row);
      });
    } else if (q.type === "tf") {
      container.innerHTML = `
        <label style="font-size:13px;font-weight:700;">Respuesta correcta: </label>
        <select class="ed-tf" style="padding:5px 10px;border-radius:6px;border:1px solid #cbd5e1;">
          <option value="true" ${q.correct_bool ? "selected" : ""}>Verdadero</option>
          <option value="false" ${!q.correct_bool ? "selected" : ""}>Falso</option>
        </select>
      `;
      container.querySelector(".ed-tf").addEventListener("change", (e) => { q.correct_bool = e.target.value === "true"; });
    } else if (q.type === "match") {
      container.innerHTML = `<div class="muted" style="margin-bottom:6px;">Pares correctos (Izquierda ↔ Derecha):</div>`;
      (q.pairs || []).forEach((p, pi) => {
        const row = document.createElement("div");
        row.className = "grid-2";
        row.style.marginBottom = "6px";
        row.innerHTML = `<input type="text" value="${escapeAttr(p.left)}" /><input type="text" value="${escapeAttr(p.right)}" />`;
        const [i1, i2] = row.querySelectorAll("input");
        i1.addEventListener("input", () => { q.pairs[pi].left = i1.value; });
        i2.addEventListener("input", () => { q.pairs[pi].right = i2.value; });
        container.appendChild(row);
      });
    } else if (q.type === "fill") {
      container.innerHTML = `<div class="muted" style="margin-bottom:6px;">Respuestas aceptadas por cada hueco ___ (separadas por coma):</div>`;
      (q.blanks || []).forEach((b, bi) => {
        const row = document.createElement("div");
        row.style.marginBottom = "6px";
        row.innerHTML = `<input type="text" value="${escapeAttr((b.accepted || []).join(", "))}" placeholder="respuesta1, sinonimo" style="width:100%;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;" />`;
        row.querySelector("input").addEventListener("input", (e) => {
          q.blanks[bi].accepted = e.target.value.split(",").map((s) => s.trim()).filter(Boolean);
        });
        container.appendChild(row);
      });
    } else if (q.type === "parametric") {
      const varsTxt = (q.variables || []).map((v) => `${v.name}=${(v.values || []).join(",")}`).join(" ; ");
      container.innerHTML = `
        <div class="grid-3">
          <div class="field"><label>Variables (ej. V=12,24 ; R=4,6)</label><input class="ed-pvars" type="text" value="${escapeAttr(varsTxt)}" /></div>
          <div class="field"><label>Fórmula JS (ej. V / R)</label><input class="ed-pform" type="text" value="${escapeAttr(q.formula || "")}" /></div>
          <div class="field"><label>Unidad (ej. A, Ω, m/s)</label><input class="ed-punit" type="text" value="${escapeAttr(q.unit || "")}" /></div>
        </div>
      `;
      container.querySelector(".ed-pvars").addEventListener("input", (e) => {
        q.variables = e.target.value.split(";").map((seg) => {
          const [name, vals] = seg.split("=");
          if (!name || !vals) return null;
          return { name: name.trim(), values: vals.split(",").map((x) => parseFloat(x.trim())).filter((n) => !isNaN(n)) };
        }).filter(Boolean);
      });
      container.querySelector(".ed-pform").addEventListener("input", (e) => { q.formula = e.target.value; });
      container.querySelector(".ed-punit").addEventListener("input", (e) => { q.unit = e.target.value; });
    }
  }

  function collectExamConfig() {
    return {
      title: $("inpTitle").value.trim() || "Evaluación SCORM",
      subject: $("inpSubject").value.trim() || "Asignatura",
      schedule: $("inpSchedule").value.trim(),
      questions_per_student: +$("inpPerStudent").value || state.questions.length,
      duration_minutes: +$("inpDuration").value || 30,
      points_max: +$("inpPointsMax").value || 10,
      max_warnings: +$("inpMaxWarnings").value || 2,
      sheets_url: $("inpSheetsUrl").value.trim(),
      partial_credit: $("chkPartial").checked,
      show_review: $("chkReview").checked,
      sequential: true,
      quota_easy: +$("inpEasy").value || 0,
      quota_medium: +$("inpMedium").value || 0,
      quota_hard: +$("inpHard").value || 0,
    };
  }

  async function doBuildScorm() {
    if (!state.questions.length) { alert("No hay preguntas en el banco."); return; }
    $("btnBuildScorm").disabled = true;
    try {
      const r = await fetch("/api/build-scorm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: state.sessionId,
          exam_config: collectExamConfig(),
          questions: state.questions,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Error creando ZIP");
      const box = $("buildResult");
      box.classList.remove("hidden");
      box.innerHTML = `
        <div>
          <strong>✅ Paquete SCORM 1.2 listo:</strong> <code>${d.zip_filename}</code> (${d.size_kb} KB, ${d.file_count} archivos)<br/>
          <span class="muted">Guardado en: ${d.zip_path}</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a class="btn btn-secondary" href="${d.preview_url}" target="_blank">👁 Vista previa estudiante</a>
          <a class="btn btn-primary" href="${d.download_url}" download>⬇ Descargar .ZIP</a>
        </div>
      `;
    } catch (err) {
      alert("Error: " + err.message);
    } finally {
      $("btnBuildScorm").disabled = false;
    }
  }

  async function doExportXml() {
    if (!state.questions.length) { alert("No hay preguntas en el banco."); return; }
    const r = await fetch("/api/export-xml", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: state.sessionId,
        exam_config: collectExamConfig(),
        questions: state.questions,
      }),
    });
    const xml = await r.text();
    const blob = new Blob([xml], { type: "application/xml" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "banco_moodle.xml";
    a.click();
  }

  function escapeHtml(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function escapeAttr(s) { return escapeHtml(s).replace(/"/g, "&quot;"); }

  document.addEventListener("DOMContentLoaded", init);
})();
