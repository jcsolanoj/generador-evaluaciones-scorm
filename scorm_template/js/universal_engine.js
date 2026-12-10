(function (global) {
  "use strict";

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function normText(s) {
    return String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function evalMathExpr(expr, vars) {
    var names = Object.keys(vars);
    var vals = names.map(function (k) { return vars[k]; });
    // Permitir solo caracteres seguros de expresiones matemáticas + Math.*
    var clean = String(expr || "0");
    var fn = new Function("Math", names.join(","), "return (" + clean + ");");
    var res = fn.apply(null, [Math].concat(vals));
    if (typeof res !== "number" || !isFinite(res)) return NaN;
    return res;
  }

  function formatNum(val, decimals, unit) {
    var factor = Math.pow(10, decimals != null ? decimals : 2);
    var rounded = Math.round(val * factor) / factor;
    return String(rounded) + (unit ? " " + unit : "");
  }

  function replaceVars(str, vars) {
    return String(str || "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, function (_, name) {
      return vars[name] !== undefined ? String(vars[name]) : "{{" + name + "}}";
    });
  }

  function instantiateQuestion(rawQ) {
    var q = JSON.parse(JSON.stringify(rawQ));
    q.visualHtml = "";

    if (q.type === "parametric") {
      var chosenVars = {};
      var varsDef = q.variables || [];
      for (var i = 0; i < varsDef.length; i++) {
        var list = varsDef[i].values || [1];
        chosenVars[varsDef[i].name] = list[Math.floor(Math.random() * list.length)];
      }
      q.prompt = replaceVars(q.prompt, chosenVars);
      if (q.svg) q.svg = replaceVars(q.svg, chosenVars);

      var ansVal = evalMathExpr(q.formula, chosenVars);
      if (isNaN(ansVal)) ansVal = 0;
      var dec = q.decimals != null ? q.decimals : 2;
      var unit = q.unit || "";
      var correctStr = formatNum(ansVal, dec, unit);

      var seen = {};
      seen[correctStr] = true;
      var opts = [correctStr];
      var dforms = q.distractor_formulas || [];
      for (var d = 0; d < dforms.length; d++) {
        try {
          var dv = evalMathExpr(dforms[d], chosenVars);
          if (!isNaN(dv)) {
            var ds = formatNum(dv, dec, unit);
            if (!seen[ds]) {
              seen[ds] = true;
              opts.push(ds);
            }
          }
        } catch (e) { /* skip invalid distractor */ }
      }
      var step = Math.max(1, Math.round(Math.abs(ansVal) * 0.25) || 2);
      var guard = 1;
      while (opts.length < 4 && guard < 20) {
        var altStr = formatNum(ansVal + step * guard, dec, unit);
        if (!seen[altStr]) {
          seen[altStr] = true;
          opts.push(altStr);
        }
        guard++;
      }
      q.runtimeType = "single";
      q.options = shuffle(opts.slice(0, 4));
      q._correctAnswers = [correctStr];
    } else if (q.type === "single" || q.type === "multi") {
      var origOpts = q.options || [];
      var corrSet = {};
      (q.correct_indices || [0]).forEach(function (ci) {
        if (origOpts[ci] !== undefined) corrSet[origOpts[ci]] = true;
      });
      q.runtimeType = q.type;
      q.options = shuffle(origOpts);
      q._correctAnswers = Object.keys(corrSet);
    } else if (q.type === "tf") {
      q.runtimeType = "tf";
      q.options = ["Verdadero", "Falso"];
      q._correctAnswers = [q.correct_bool ? "Verdadero" : "Falso"];
    } else if (q.type === "match") {
      var pairs = q.pairs || [];
      q.runtimeType = "match";
      q.leftItems = pairs.map(function (p) { return p.left; });
      q.rightChoices = shuffle(pairs.map(function (p) { return p.right; }));
      q._pairMap = {};
      pairs.forEach(function (p) { q._pairMap[p.left] = p.right; });
    } else if (q.type === "fill") {
      q.runtimeType = "fill";
      q.blanks = q.blanks || [{ accepted: [""], numeric_tol: 0 }];
    }

    if (q.image_path) {
      q.visualHtml += '<div class="q-img-wrap"><img src="' + q.image_path + '" alt="Figura" draggable="false"/></div>';
    }
    if (q.svg) {
      q.visualHtml += '<div class="q-svg-wrap">' + q.svg + "</div>";
    }
    return q;
  }

  function selectQuestions(bundle) {
    var cfg = bundle.config || {};
    var bank = bundle.bank || [];
    var total = Math.min(bank.length, cfg.TOTAL_QUESTIONS || bank.length);
    var quotas = cfg.DIFFICULTY_QUOTAS || {};
    var qSum = (quotas.facil || 0) + (quotas.media || 0) + (quotas.dificil || 0);

    var selected = [];
    var usedIdx = {};

    if (qSum > 0) {
      ["facil", "media", "dificil"].forEach(function (lvl) {
        var need = quotas[lvl] || 0;
        if (need <= 0) return;
        var pool = [];
        bank.forEach(function (item, idx) {
          if ((item.difficulty || "media") === lvl) pool.push(idx);
        });
        shuffle(pool).slice(0, need).forEach(function (idx) {
          if (!usedIdx[idx] && selected.length < total) {
            usedIdx[idx] = true;
            selected.push(bank[idx]);
          }
        });
      });
    }

    if (selected.length < total) {
      var remaining = [];
      bank.forEach(function (item, idx) {
        if (!usedIdx[idx]) remaining.push(item);
      });
      shuffle(remaining).slice(0, total - selected.length).forEach(function (item) {
        selected.push(item);
      });
    }

    return shuffle(selected).map(instantiateQuestion);
  }

  function gradeQuestion(q, response, partialCredit) {
    var usePartial = partialCredit !== false;

    if (q.runtimeType === "single" || q.runtimeType === "tf") {
      var chosen = Array.isArray(response) ? (response[0] || "") : String(response || "");
      var correct = q._correctAnswers[0] || "";
      var ok = chosen === correct;
      return {
        fraction: ok ? 1 : 0,
        studentText: chosen || "(Sin responder)",
        correctText: correct
      };
    }

    if (q.runtimeType === "multi") {
      var chosenArr = Array.isArray(response) ? response : [];
      var corrArr = q._correctAnswers || [];
      var corrLookup = {};
      corrArr.forEach(function (c) { corrLookup[c] = true; });
      var hits = 0;
      var wrong = 0;
      chosenArr.forEach(function (ch) {
        if (corrLookup[ch]) hits++;
        else wrong++;
      });
      var frac = 0;
      if (usePartial) {
        frac = Math.max(0, (hits - wrong) / Math.max(1, corrArr.length));
      } else {
        frac = (hits === corrArr.length && wrong === 0) ? 1 : 0;
      }
      return {
        fraction: Math.round(frac * 1000) / 1000,
        studentText: chosenArr.length ? chosenArr.join(" | ") : "(Sin responder)",
        correctText: corrArr.join(" | ")
      };
    }

    if (q.runtimeType === "match") {
      var mapResp = response && typeof response === "object" ? response : {};
      var lefts = q.leftItems || [];
      var okPairs = 0;
      var stuParts = [];
      var corParts = [];
      lefts.forEach(function (l) {
        var rChosen = mapResp[l] || "(vacío)";
        var rCorrect = q._pairMap[l] || "";
        if (rChosen === rCorrect) okPairs++;
        stuParts.push(l + " → " + rChosen);
        corParts.push(l + " → " + rCorrect);
      });
      var fracM = usePartial
        ? (okPairs / Math.max(1, lefts.length))
        : (okPairs === lefts.length ? 1 : 0);
      return {
        fraction: Math.round(fracM * 1000) / 1000,
        studentText: stuParts.join(" ; "),
        correctText: corParts.join(" ; ")
      };
    }

    if (q.runtimeType === "fill") {
      var respArr = Array.isArray(response) ? response : [];
      var blanks = q.blanks || [];
      var okBlanks = 0;
      var corLabels = [];
      blanks.forEach(function (b, idx) {
        var userVal = String(respArr[idx] || "").trim();
        var accList = b.accepted || [];
        corLabels.push(accList[0] || "");
        var matched = false;
        var uNorm = normText(userVal);
        var uNum = parseFloat(userVal.replace(",", "."));
        for (var k = 0; k < accList.length; k++) {
          if (uNorm && uNorm === normText(accList[k])) {
            matched = true;
            break;
          }
          if (!isNaN(uNum)) {
            var aNum = parseFloat(String(accList[k]).replace(",", "."));
            var tol = b.numeric_tol != null ? Number(b.numeric_tol) : 0;
            if (!isNaN(aNum) && Math.abs(uNum - aNum) <= Math.max(tol, 1e-6)) {
              matched = true;
              break;
            }
          }
        }
        if (matched) okBlanks++;
      });
      var fracF = usePartial
        ? (okBlanks / Math.max(1, blanks.length))
        : (okBlanks === blanks.length ? 1 : 0);
      return {
        fraction: Math.round(fracF * 1000) / 1000,
        studentText: respArr.some(Boolean) ? respArr.map(function (v) { return v || "(vacío)"; }).join(" | ") : "(Sin responder)",
        correctText: corLabels.join(" | ")
      };
    }

    return { fraction: 0, studentText: "(Sin responder)", correctText: "" };
  }

  global.UniversalExamEngine = {
    selectQuestions: selectQuestions,
    gradeQuestion: gradeQuestion
  };
})(window);
