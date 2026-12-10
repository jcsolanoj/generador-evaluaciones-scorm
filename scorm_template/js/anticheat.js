(function (global) {
  "use strict";

  function renderQuestionToCanvas(canvasEl, text, watermarkText) {
    if (!canvasEl) return;
    var ctx = canvasEl.getContext("2d");
    var containerWidth = canvasEl.parentElement ? canvasEl.parentElement.clientWidth : 700;
    var cssWidth = Math.max(250, Math.min(760, containerWidth - 2));
    var dpr = Math.min(3, window.devicePixelRatio || 1);

    var isNarrow = cssWidth < 480;
    var fontSize = isNarrow ? 15.5 : 17.5;
    var lineHeight = Math.round(fontSize * 1.46);
    var padX = isNarrow ? 12 : 16;
    var padY = isNarrow ? 12 : 16;
    var maxTextW = cssWidth - padX * 2;

    ctx.font = "600 " + fontSize + "px 'Segoe UI', system-ui, -apple-system, sans-serif";
    var paragraphs = String(text || "").split(/\n+/);
    var lines = [];

    for (var p = 0; p < paragraphs.length; p++) {
      var words = paragraphs[p].split(/\s+/);
      var current = "";
      for (var i = 0; i < words.length; i++) {
        var testLine = current ? current + " " + words[i] : words[i];
        if (ctx.measureText(testLine).width > maxTextW && current) {
          lines.push(current);
          current = words[i];
        } else {
          current = testLine;
        }
      }
      if (current) lines.push(current);
    }

    var cssHeight = Math.max(60, padY * 2 + lines.length * lineHeight);
    canvasEl.width = Math.round(cssWidth * dpr);
    canvasEl.height = Math.round(cssHeight * dpr);
    canvasEl.style.width = cssWidth + "px";
    canvasEl.style.height = cssHeight + "px";

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    if (watermarkText) {
      ctx.save();
      ctx.globalAlpha = 0.065;
      ctx.fillStyle = "#0f172a";
      ctx.font = "700 12px 'Segoe UI', sans-serif";
      ctx.translate(cssWidth / 2, cssHeight / 2);
      ctx.rotate(-0.18);
      ctx.textAlign = "center";
      ctx.fillText(watermarkText + " • NO COPIAR", 0, 4);
      ctx.restore();
    }

    ctx.fillStyle = "#0f172a";
    ctx.font = "600 " + fontSize + "px 'Segoe UI', system-ui, -apple-system, sans-serif";
    ctx.textBaseline = "top";
    for (var j = 0; j < lines.length; j++) {
      ctx.fillText(lines[j], padX, padY + j * lineHeight);
    }
  }

  function createGuard(opts) {
    var active = false;
    var strikes = 0;
    var maxWarnings = opts.maxWarnings != null ? opts.maxWarnings : 2;
    var logs = [];
    var lastStrikeAt = 0;
    var startedAt = 0;
    var leftAt = null;
    var wasFullscreen = false;
    var isMobile = (navigator.maxTouchPoints > 0 && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) ||
      (window.innerWidth <= 820 && navigator.maxTouchPoints > 0);

    function nowClock() {
      var d = new Date();
      function p(n) { return n < 10 ? "0" + n : String(n); }
      return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    }

    function registerStrike(type, detail) {
      if (!active) return;
      var now = Date.now();
      if (now - startedAt < 2000) return;
      if (now - lastStrikeAt < 1500) return;
      lastStrikeAt = now;

      strikes++;
      var entry = { strike: strikes, time: nowClock(), type: type, detail: detail || type };
      logs.push(entry);

      if (typeof opts.onAlert === "function") opts.onAlert(entry, strikes, maxWarnings);

      if (strikes > maxWarnings) {
        stop();
        if (typeof opts.onAutoSubmit === "function") {
          opts.onAutoSubmit("CERRADO_POR_ALERTAS", logs.slice());
        }
      }
    }

    function onVisibilityChange() {
      if (!active) return;
      if (document.hidden) {
        leftAt = Date.now();
        registerStrike("CAMBIO_PESTANA", "Ocultó o cambió de pestaña del navegador");
      } else if (leftAt) {
        var secs = Math.max(1, Math.round((Date.now() - leftAt) / 1000));
        leftAt = null;
        if (logs.length > 0) logs[logs.length - 1].detail += " (ausente " + secs + " s)";
      }
    }

    function onWindowBlur() {
      if (!active || isMobile) return;
      if (!document.hidden) {
        leftAt = leftAt || Date.now();
        registerStrike("PERDIDA_FOCO", "Cambió el foco fuera de la ventana del examen");
      }
    }

    function onWindowFocus() {
      if (!active || !leftAt) return;
      var secs = Math.max(1, Math.round((Date.now() - leftAt) / 1000));
      leftAt = null;
      if (logs.length > 0 && logs[logs.length - 1].detail.indexOf("ausente") === -1) {
        logs[logs.length - 1].detail += " (ausente " + secs + " s)";
      }
    }

    function onFullscreenChange() {
      if (!active) return;
      var isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      if (wasFullscreen && !isFs) {
        registerStrike("SALIO_PANTALLA_COMPLETA", "Salió del modo pantalla completa");
      }
      wasFullscreen = isFs;
    }

    function onCopyOrSelect(e) {
      if (!active) return;
      // Permitir escribir/seleccionar dentro de inputs de tipo texto en preguntas de completar
      var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
      if (e.type === "selectstart" && (tag === "input" || tag === "textarea")) return true;
      e.preventDefault();
      if (e.type === "copy" || e.type === "cut") {
        registerStrike("INTENTO_COPIA", "Intentó copiar o cortar contenido (" + e.type + ")");
      }
      return false;
    }

    function onContextMenu(e) {
      if (!active) return;
      e.preventDefault();
      return false;
    }

    function onKeyDown(e) {
      if (!active) return;
      var k = (e.key || "").toLowerCase();
      var ctrl = e.ctrlKey || e.metaKey;
      var shift = e.shiftKey;

      if (
        e.key === "F12" ||
        (ctrl && shift && (k === "i" || k === "j" || k === "c" || k === "k")) ||
        (ctrl && k === "u")
      ) {
        e.preventDefault();
        registerStrike("INTENTO_CONSOLA", "Intentó abrir la consola/herramientas de desarrollador");
        return false;
      }

      if (ctrl && (k === "c" || k === "x" || k === "v" || k === "p" || k === "s" || k === "a")) {
        e.preventDefault();
        if (k === "c" || k === "x" || k === "p") {
          registerStrike("ATAJO_BLOQUEADO", "Intentó usar atajo bloqueado (Ctrl+" + k.toUpperCase() + ")");
        }
        return false;
      }

      if (e.key === "PrintScreen") {
        e.preventDefault();
        registerStrike("CAPTURA_PANTALLA", "Presionó Imprimir Pantalla");
        return false;
      }
    }

    function onBeforeUnload(e) {
      if (!active) return;
      e.preventDefault();
      e.returnValue = "La evaluación está en curso.";
      return e.returnValue;
    }

    function requestFs() {
      var el = document.documentElement;
      try {
        var fn = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
        if (fn) {
          var p = fn.call(el);
          if (p && typeof p.then === "function") {
            p.then(function () { wasFullscreen = true; }).catch(function () {});
          }
        }
      } catch (err) { /* ignore */ }
    }

    function exitFs() {
      try {
        if (document.fullscreenElement || document.webkitFullscreenElement) {
          var fn = document.exitFullscreen || document.webkitExitFullscreen;
          if (fn) {
            var p = fn.call(document);
            if (p && typeof p.catch === "function") p.catch(function () {});
          }
        }
      } catch (err) { /* ignore */ }
    }

    function start() {
      active = true;
      strikes = 0;
      logs = [];
      startedAt = Date.now();
      document.addEventListener("visibilitychange", onVisibilityChange);
      window.addEventListener("blur", onWindowBlur);
      window.addEventListener("focus", onWindowFocus);
      document.addEventListener("fullscreenchange", onFullscreenChange);
      document.addEventListener("webkitfullscreenchange", onFullscreenChange);
      document.addEventListener("copy", onCopyOrSelect);
      document.addEventListener("cut", onCopyOrSelect);
      document.addEventListener("selectstart", onCopyOrSelect);
      document.addEventListener("dragstart", onCopyOrSelect);
      document.addEventListener("contextmenu", onContextMenu);
      document.addEventListener("keydown", onKeyDown, true);
      window.addEventListener("beforeunload", onBeforeUnload);
      requestFs();
    }

    function stop() {
      active = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
      document.removeEventListener("copy", onCopyOrSelect);
      document.removeEventListener("cut", onCopyOrSelect);
      document.removeEventListener("selectstart", onCopyOrSelect);
      document.removeEventListener("dragstart", onCopyOrSelect);
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("beforeunload", onBeforeUnload);
    }

    return {
      start: start,
      stop: stop,
      requestFs: requestFs,
      exitFs: exitFs,
      getStrikes: function () { return strikes; },
      getLogs: function () { return logs.slice(); },
      getSummary: function () {
        if (logs.length === 0) return "Sin alertas";
        return logs.map(function (l) {
          return "[" + l.time + "] #" + l.strike + " " + l.type + ": " + l.detail;
        }).join(" | ");
      }
    };
  }

  global.AntiCheat = {
    renderQuestionToCanvas: renderQuestionToCanvas,
    createGuard: createGuard
  };
})(window);
