(function (global) {
  "use strict";

  var bundle = global.EXAM_BUNDLE || { config: {}, bank: [] };
  var cfg = bundle.config || {};
  var scorm = global.ScormBridge;
  var engine = global.UniversalExamEngine;
  var ac = global.AntiCheat;

  var state = {
    studentName: "",
    studentId: "",
    receiptCode: "",
    questions: [],
    currentIndex: 0,
    answers: [],
    currentResponse: null,
    startTimeMs: 0,
    timerHandle: null,
    finished: false,
    guard: null
  };

  function $(id) { return document.getElementById(id); }

  function formatMMSS(totalSeconds) {
    var s = Math.max(0, Math.floor(totalSeconds));
    var m = Math.floor(s / 60);
    var sec = s % 60;
    return (m < 10 ? "0" + m : String(m)) + ":" + (sec < 10 ? "0" + sec : String(sec));
  }

  function generateReceipt() {
    var d = new Date();
    var p = function (n) { return n < 10 ? "0" + n : String(n); };
    var rnd = Math.random().toString(36).substring(2, 6).toUpperCase();
    return "EV-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + rnd;
  }

  function pointsPerQuestion() {
    var maxP = Number(cfg.POINTS_MAX || 10);
    var n = Math.max(1, state.questions.length || cfg.TOTAL_QUESTIONS || 1);
    return maxP / n;
  }

  function initWelcome() {
    scorm.init();
    var info = scorm.getStudentInfo();
    var maxP = Number(cfg.POINTS_MAX || 10);
    var totalQ = cfg.TOTAL_QUESTIONS || (bundle.bank ? bundle.bank.length : 10);

    $("lblCourseBadge").textContent = "Evaluación SCORM 1.2 • " + (cfg.COURSE_NAME || "Asignatura");
    $("lblExamTitle").textContent = cfg.EXAM_TITLE || "Evaluación SCORM";
    $("lblSchedule").textContent = cfg.SCHEDULE_LABEL || ((cfg.DURATION_MINUTES || 30) + " minutos");
    $("specQuestions").textContent = totalQ + " preguntas";
    $("specScore").textContent = maxP.toFixed(2) + " pts (" + (maxP / Math.max(1, totalQ)).toFixed(2) + " c/u)";
    $("specDuration").textContent = (cfg.DURATION_MINUTES || 30) + " minutos";
    $("specNav").textContent = cfg.SEQUENTIAL !== false ? "Secuencial (sin retorno)" : "Secuencial";
    $("lblMaxWarningsRule").textContent = String(cfg.MAX_WARNINGS != null ? cfg.MAX_WARNINGS : 2);
    $("lblMaxWarningsNext").textContent = String((cfg.MAX_WARNINGS != null ? cfg.MAX_WARNINGS : 2) + 1);

    var inpName = $("inpStudentName");
    var inpId = $("inpStudentId");
    if (info.inMoodle && info.name) {
      inpName.value = info.name;
      inpName.readOnly = true;
      inpId.value = info.id || "Moodle-ID";
      inpId.readOnly = true;
    }

    $("btnStartExam").addEventListener("click", startExam);
    $("btnNext").addEventListener("click", confirmAndNext);
    $("btnFinishEarly").addEventListener("click", function () {
      if (state.finished) return;
      $("finishModalMsg").textContent =
        "Llevas " + state.answers.length + " de " + state.questions.length +
        " preguntas confirmadas. Las preguntas sin responder quedarán con 0.00 puntos. ¿Deseas finalizar y enviar ahora?";
      $("finishModal").classList.remove("hidden");
    });
    $("btnCancelFinish").addEventListener("click", function () {
      $("finishModal").classList.add("hidden");
    });
    $("btnConfirmFinish").addEventListener("click", function () {
      $("finishModal").classList.add("hidden");
      finishAll("ENTREGADO_ANTICIPADO");
    });
    $("btnAckAlert").addEventListener("click", function () {
      $("alertModal").classList.add("hidden");
      if (state.guard) state.guard.requestFs();
    });

    var resizeTimer = null;
    window.addEventListener("resize", function () {
      if (state.finished || !state.questions.length || $("viewExam").classList.contains("hidden")) return;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        var q = state.questions[state.currentIndex];
        if (q) {
          ac.renderQuestionToCanvas($("questionCanvas"), q.prompt, state.studentName + " (" + state.studentId + ")");
        }
      }, 180);
    });
  }

  function startExam() {
    var name = $("inpStudentName").value.trim();
    var id = $("inpStudentId").value.trim();
    if (!name) {
      alert("Por favor ingresa tus Apellidos y Nombres antes de iniciar.");
      return;
    }

    state.studentName = name;
    state.studentId = id || "SIN-ID";
    state.receiptCode = generateReceipt();
    state.questions = engine.selectQuestions(bundle);
    state.currentIndex = 0;
    state.answers = [];
    state.currentResponse = null;
    state.startTimeMs = Date.now();
    state.finished = false;

    $("lblAlerts").textContent = "0 / " + (cfg.MAX_WARNINGS != null ? cfg.MAX_WARNINGS : 2);
    $("viewWelcome").classList.add("hidden");
    $("examTopbar").classList.remove("hidden");
    $("viewExam").classList.remove("hidden");

    state.guard = ac.createGuard({
      maxWarnings: cfg.MAX_WARNINGS != null ? cfg.MAX_WARNINGS : 2,
      onAlert: handleAlert,
      onAutoSubmit: function (reason) { finishAll(reason); }
    });
    state.guard.start();

    startTimers();
    renderQuestion();
  }

  function handleAlert(entry, strikes, maxWarnings) {
    $("lblAlerts").textContent = Math.min(strikes, maxWarnings) + " / " + maxWarnings;
    var pill = $("pillAlerts");
    pill.classList.remove("pill-warn", "pill-danger");
    if (strikes === 1) pill.classList.add("pill-warn");
    if (strikes >= 2) pill.classList.add("pill-danger");

    scorm.sendToSheets(cfg.SHEETS_WEBAPP_URL, {
      type: "alert",
      receiptCode: state.receiptCode,
      studentName: state.studentName,
      studentId: state.studentId,
      strike: strikes,
      alertType: entry.type,
      detail: entry.detail,
      questionNum: state.currentIndex + 1
    }, false);

    if (strikes <= maxWarnings) {
      $("modalTitle").textContent = "Advertencia de Seguridad (" + strikes + " / " + maxWarnings + ")";
      $("modalMsg").textContent =
        entry.detail + ". Este evento quedó registrado para el docente. " +
        (strikes === maxWarnings
          ? "¡ÚLTIMO AVISO! Una infracción más cerrará y enviará tu evaluación automáticamente."
          : "Mantente dentro del examen sin cambiar de pestaña.");
      $("alertModal").classList.remove("hidden");
    }
  }

  function startTimers() {
    var totalSec = (cfg.DURATION_MINUTES || 30) * 60;
    function tick() {
      if (state.finished) return;
      var elapsed = Math.floor((Date.now() - state.startTimeMs) / 1000);
      var remaining = Math.max(0, totalSec - elapsed);
      $("lblElapsed").textContent = formatMMSS(elapsed);
      $("lblRemaining").textContent = formatMMSS(remaining);
      var pillRem = $("pillRemaining");
      pillRem.classList.remove("pill-warn", "pill-danger");
      if (remaining <= 120) pillRem.classList.add("pill-danger");
      else if (remaining <= 300) pillRem.classList.add("pill-warn");
      if (remaining <= 0) finishAll("TIEMPO_AGOTADO");
    }
    tick();
    state.timerHandle = window.setInterval(tick, 1000);
  }

  function checkReady(q) {
    var btn = $("btnNext");
    if (q.runtimeType === "single" || q.runtimeType === "tf" || q.runtimeType === "multi") {
      btn.disabled = !(Array.isArray(state.currentResponse) && state.currentResponse.length > 0);
    } else if (q.runtimeType === "match") {
      var m = state.currentResponse || {};
      var allPicked = (q.leftItems || []).every(function (l) { return Boolean(m[l]); });
      btn.disabled = !allPicked;
    } else if (q.runtimeType === "fill") {
      var arr = Array.isArray(state.currentResponse) ? state.currentResponse : [];
      var anyFilled = arr.some(function (v) { return String(v || "").trim().length > 0; });
      btn.disabled = !anyFilled;
    }
  }

  function renderQuestion() {
    var q = state.questions[state.currentIndex];
    var total = state.questions.length;
    var pts = pointsPerQuestion();

    $("lblProgress").textContent = (state.currentIndex + 1) + " / " + total;
    $("progressFill").style.width = Math.round(((state.currentIndex + 1) / total) * 100) + "%";
    $("lblTopic").textContent = q.topic || "General";
    $("lblDiffBadge").textContent = (q.difficulty || "media").toUpperCase();
    $("lblQPoints").textContent = "Valor: " + pts.toFixed(2) + " pts";

    ac.renderQuestionToCanvas($("questionCanvas"), q.prompt, state.studentName + " (" + state.studentId + ")");

    var vis = $("questionVisual");
    if (q.visualHtml) {
      vis.innerHTML = q.visualHtml;
      vis.classList.remove("hidden");
    } else {
      vis.innerHTML = "";
      vis.classList.add("hidden");
    }

    var hintEl = $("typeHint");
    var container = $("optionsContainer");
    container.innerHTML = "";

    if (q.runtimeType === "single" || q.runtimeType === "tf" || q.runtimeType === "multi") {
      var isMulti = q.runtimeType === "multi";
      state.currentResponse = [];
      if (isMulti) {
        hintEl.textContent = "Selecciona TODAS las opciones correctas (se aplica puntaje parcial):";
        hintEl.classList.remove("hidden");
      } else {
        hintEl.classList.add("hidden");
      }

      (q.options || []).forEach(function (optText) {
        var label = document.createElement("label");
        label.className = "opt-item";
        var input = document.createElement("input");
        input.type = isMulti ? "checkbox" : "radio";
        input.name = "q_opt";
        input.value = optText;
        input.addEventListener("change", function () {
          if (isMulti) {
            var checked = container.querySelectorAll("input:checked");
            state.currentResponse = Array.prototype.map.call(checked, function (el) { return el.value; });
            label.classList.toggle("selected", input.checked);
          } else {
            state.currentResponse = [input.value];
            var allL = container.querySelectorAll(".opt-item");
            for (var i = 0; i < allL.length; i++) allL[i].classList.remove("selected");
            label.classList.add("selected");
          }
          checkReady(q);
        });
        var span = document.createElement("span");
        span.className = "opt-text";
        span.textContent = optText;
        label.appendChild(input);
        label.appendChild(span);
        container.appendChild(label);
      });
    } else if (q.runtimeType === "match") {
      state.currentResponse = {};
      hintEl.textContent = "Enlaza cada concepto de la izquierda con su pareja correcta (puntaje parcial):";
      hintEl.classList.remove("hidden");
      (q.leftItems || []).forEach(function (leftTxt) {
        var row = document.createElement("div");
        row.className = "match-row";
        var lbl = document.createElement("div");
        lbl.className = "match-left";
        lbl.textContent = leftTxt;
        var sel = document.createElement("select");
        sel.className = "match-select";
        var opt0 = document.createElement("option");
        opt0.value = "";
        opt0.textContent = "— Selecciona una opción —";
        sel.appendChild(opt0);
        (q.rightChoices || []).forEach(function (rTxt) {
          var o = document.createElement("option");
          o.value = rTxt;
          o.textContent = rTxt;
          sel.appendChild(o);
        });
        sel.addEventListener("change", function () {
          state.currentResponse[leftTxt] = sel.value;
          checkReady(q);
        });
        row.appendChild(lbl);
        row.appendChild(sel);
        container.appendChild(row);
      });
    } else if (q.runtimeType === "fill") {
      var blanks = q.blanks || [];
      state.currentResponse = blanks.map(function () { return ""; });
      hintEl.textContent = "Completa cada espacio en blanco (___) en orden (puntaje parcial):";
      hintEl.classList.remove("hidden");
      blanks.forEach(function (_, idx) {
        var row = document.createElement("div");
        row.className = "fill-row";
        var lbl = document.createElement("label");
        lbl.textContent = "Espacio #" + (idx + 1) + ":";
        var inp = document.createElement("input");
        inp.type = "text";
        inp.className = "fill-input";
        inp.placeholder = "Escribe tu respuesta...";
        inp.autocomplete = "off";
        inp.addEventListener("input", function () {
          state.currentResponse[idx] = inp.value;
          checkReady(q);
        });
        row.appendChild(lbl);
        row.appendChild(inp);
        container.appendChild(row);
      });
    }

    var btnNext = $("btnNext");
    btnNext.disabled = true;
    btnNext.textContent = state.currentIndex === total - 1 ? "Finalizar y Enviar Evaluación" : "Confirmar y Continuar →";
  }

  function scormTypeOf(rt) {
    if (rt === "tf") return "true-false";
    if (rt === "match") return "matching";
    if (rt === "fill") return "fill-in";
    return "choice";
  }

  function confirmAndNext() {
    if (state.finished) return;
    var q = state.questions[state.currentIndex];
    var res = engine.gradeQuestion(q, state.currentResponse, cfg.PARTIAL_CREDIT !== false);
    var ptsQ = pointsPerQuestion();
    var earned = Math.round(res.fraction * ptsQ * 1000) / 1000;

    state.answers.push({
      id: q.id,
      topic: q.topic || "General",
      prompt: q.prompt,
      studentAnswer: res.studentText,
      correctAnswer: res.correctText,
      fraction: res.fraction,
      earned: earned,
      isCorrect: res.fraction >= 0.999,
      explanation: q.explanation || ""
    });

    scorm.recordInteraction(
      state.currentIndex,
      q.id + "_" + (state.currentIndex + 1),
      scormTypeOf(q.runtimeType),
      res.studentText,
      res.correctText,
      res.fraction,
      Math.round(ptsQ * 100) / 100
    );

    if (state.currentIndex < state.questions.length - 1) {
      state.currentIndex++;
      renderQuestion();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      finishAll("COMPLETADO");
    }
  }

  function finishAll(status) {
    if (state.finished) return;
    state.finished = true;

    if (state.timerHandle) { clearInterval(state.timerHandle); state.timerHandle = null; }
    if (state.guard) { state.guard.stop(); state.guard.exitFs(); }
    $("alertModal").classList.add("hidden");
    $("finishModal").classList.add("hidden");

    var ptsQ = pointsPerQuestion();
    for (var i = state.answers.length; i < state.questions.length; i++) {
      var q = state.questions[i];
      var res = engine.gradeQuestion(q, null, cfg.PARTIAL_CREDIT !== false);
      state.answers.push({
        id: q.id,
        topic: q.topic || "General",
        prompt: q.prompt,
        studentAnswer: "(Sin responder)",
        correctAnswer: res.correctText,
        fraction: 0,
        earned: 0,
        isCorrect: false,
        explanation: q.explanation || ""
      });
      scorm.recordInteraction(i, q.id + "_" + (i + 1), scormTypeOf(q.runtimeType), "SIN_RESPONDER", res.correctText, 0, Math.round(ptsQ * 100) / 100);
    }

    var totalEarned = state.answers.reduce(function (acc, a) { return acc + a.earned; }, 0);
    var maxPts = Number(cfg.POINTS_MAX || 10);
    var scoreFinal = Math.min(maxPts, Math.round(totalEarned * 100) / 100);
    var fullCorrectCount = state.answers.filter(function (a) { return a.fraction >= 0.999; }).length;
    var elapsedSec = Math.floor((Date.now() - state.startTimeMs) / 1000);
    var durationText = formatMMSS(elapsedSec);
    var logs = state.guard ? state.guard.getLogs() : [];
    var alertsSummary = state.guard ? state.guard.getSummary() : "Sin alertas";

    var scormSaved = scorm.finishExam({
      scoreRaw: scoreFinal,
      pointsMax: maxPts,
      durationSec: elapsedSec,
      comments: "Estado=" + status + " | Comprobante=" + state.receiptCode + " | Alertas=" + logs.length + " | " + alertsSummary,
      suspendData: JSON.stringify({ receipt: state.receiptCode, status: status, alerts: logs.length, score: scoreFinal })
    });

    scorm.sendToSheets(cfg.SHEETS_WEBAPP_URL, {
      type: "submission",
      receiptCode: state.receiptCode,
      studentName: state.studentName,
      studentId: state.studentId,
      score10: scoreFinal,
      correctCount: fullCorrectCount,
      totalQuestions: state.questions.length,
      durationText: durationText,
      status: status,
      totalAlerts: logs.length,
      alertsSummary: alertsSummary,
      answers: state.answers
    }, status === "CERRADO_POR_ALERTAS");

    renderResults(scoreFinal, maxPts, fullCorrectCount, durationText, status, logs, scormSaved);
  }

  function renderResults(scoreFinal, maxPts, fullCorrectCount, durationText, status, logs, scormSaved) {
    $("examTopbar").classList.add("hidden");
    $("viewExam").classList.add("hidden");
    $("viewResults").classList.remove("hidden");

    $("resStudent").textContent = state.studentName + " (" + state.studentId + ")";
    $("resReceipt").textContent = state.receiptCode;
    $("resScore").innerHTML = scoreFinal.toFixed(2) + " <span>/ " + maxPts.toFixed(2) + "</span>";
    $("resCorrect").textContent = fullCorrectCount + " completas de " + state.questions.length;
    $("resDuration").textContent = durationText;

    var badge = $("resStatusBadge");
    badge.className = "status-badge";
    if (status === "COMPLETADO") { badge.classList.add("badge-ok"); badge.textContent = "COMPLETADO"; }
    else if (status === "ENTREGADO_ANTICIPADO") { badge.classList.add("badge-warn"); badge.textContent = "ENTREGADO ANTICIPADAMENTE"; }
    else if (status === "TIEMPO_AGOTADO") { badge.classList.add("badge-warn"); badge.textContent = "TIEMPO AGOTADO"; }
    else { badge.classList.add("badge-bad"); badge.textContent = "CERRADO POR ALERTAS"; }

    var syncMsgs = [scormSaved ? "Moodle SCORM: Guardado ✓" : "Vista previa local"];
    if (cfg.SHEETS_WEBAPP_URL) syncMsgs.push("Respaldo Sheets: Enviado ✓");
    $("resSyncInfo").textContent = syncMsgs.join(" • ");

    if (logs.length > 0) {
      $("resAlertsBox").classList.remove("hidden");
      $("resAlertsList").innerHTML = logs.map(function (l) {
        return "<div>• <strong>[" + l.time + "] Strike #" + l.strike + "</strong> (" + l.type + "): " + l.detail + "</div>";
      }).join("");
    }

    if (cfg.SHOW_REVIEW === false) {
      $("reviewSection").classList.add("hidden");
      return;
    }

    var tbody = $("reviewBody");
    tbody.innerHTML = "";
    state.answers.forEach(function (a, i) {
      var tr = document.createElement("tr");
      tr.className = a.fraction >= 0.999 ? "row-ok" : (a.fraction > 0 ? "row-partial" : "row-err");

      function td(txt, label, bold) {
        var c = document.createElement("td");
        c.setAttribute("data-label", label);
        if (bold) { var s = document.createElement("strong"); s.textContent = txt; c.appendChild(s); }
        else c.textContent = txt;
        return c;
      }

      var statusLbl = a.fraction >= 0.999
        ? "✓ +" + a.earned.toFixed(2)
        : (a.fraction > 0 ? "◐ +" + a.earned.toFixed(2) : "✗ 0.00");

      tr.appendChild(td(String(i + 1), "#", true));
      tr.appendChild(td(a.topic, "Tema"));
      tr.appendChild(td(a.prompt.length > 95 ? a.prompt.slice(0, 92) + "..." : a.prompt, "Pregunta"));
      tr.appendChild(td(a.studentAnswer, "Tu respuesta"));
      tr.appendChild(td(a.correctAnswer, "Correcta"));
      tr.appendChild(td(statusLbl, "Puntaje", true));
      tbody.appendChild(tr);
    });
  }

  document.addEventListener("DOMContentLoaded", initWelcome);
})(window);
