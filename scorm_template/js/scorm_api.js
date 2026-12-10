(function (global) {
  "use strict";

  var apiHandle = null;
  var initialized = false;
  var finished = false;

  function findAPI(win) {
    var tries = 0;
    while (win && !win.API && win.parent && win.parent !== win) {
      tries++;
      if (tries > 10) return null;
      win = win.parent;
    }
    return win ? win.API || null : null;
  }

  function getAPI() {
    if (apiHandle) return apiHandle;
    apiHandle = findAPI(window);
    if (!apiHandle && window.opener) apiHandle = findAPI(window.opener);
    return apiHandle;
  }

  function formatScormTime(totalSeconds) {
    var s = Math.max(0, Math.floor(totalSeconds));
    var hrs = Math.floor(s / 3600);
    var mins = Math.floor((s % 3600) / 60);
    var secs = s % 60;
    function pad(n) { return n < 10 ? "0" + n : String(n); }
    return pad(hrs) + ":" + pad(mins) + ":" + pad(secs);
  }

  function init() {
    var api = getAPI();
    if (!api) return false;
    if (!initialized) {
      var res = api.LMSInitialize("");
      initialized = (res === "true" || res === true);
    }
    return initialized;
  }

  function getStudentInfo() {
    var api = getAPI();
    if (!api || !initialized) return { name: "", id: "", inMoodle: false };
    return {
      name: String(api.LMSGetValue("cmi.core.student_name") || "").trim(),
      id: String(api.LMSGetValue("cmi.core.student_id") || "").trim(),
      inMoodle: true
    };
  }

  function recordInteraction(index, id, type, studentResp, correctResp, fraction, weighting) {
    var api = getAPI();
    if (!api || !initialized || finished) return;
    var prefix = "cmi.interactions." + index + ".";
    api.LMSSetValue(prefix + "id", String(id).slice(0, 250));
    api.LMSSetValue(prefix + "type", type || "choice");
    api.LMSSetValue(prefix + "student_response", String(studentResp || "").slice(0, 250));
    api.LMSSetValue(prefix + "correct_responses.0.pattern", String(correctResp || "").slice(0, 250));
    api.LMSSetValue(prefix + "result", fraction >= 0.999 ? "correct" : (fraction > 0 ? String(Math.round(fraction * 100) / 100) : "wrong"));
    api.LMSSetValue(prefix + "weighting", String(weighting != null ? weighting : 0.5));
  }

  function finishExam(data) {
    var api = getAPI();
    if (api && initialized && !finished) {
      var maxPts = data.pointsMax != null ? Number(data.pointsMax) : 10;
      api.LMSSetValue("cmi.core.score.min", "0");
      api.LMSSetValue("cmi.core.score.max", String(maxPts));
      api.LMSSetValue("cmi.core.score.raw", Number(data.scoreRaw).toFixed(2));
      api.LMSSetValue("cmi.core.lesson_status", "completed");
      api.LMSSetValue("cmi.core.session_time", formatScormTime(data.durationSec || 0));
      if (data.comments) api.LMSSetValue("cmi.comments", String(data.comments).slice(0, 4000));
      if (data.suspendData) api.LMSSetValue("cmi.suspend_data", String(data.suspendData).slice(0, 4000));
      api.LMSCommit("");
      api.LMSFinish("");
      finished = true;
      return true;
    }
    return false;
  }

  function sendToSheets(url, payload, useBeacon) {
    if (!url || !url.trim()) return Promise.resolve(false);
    var body = JSON.stringify(payload);
    if (useBeacon && navigator.sendBeacon) {
      try {
        var blob = new Blob([body], { type: "text/plain;charset=utf-8" });
        return Promise.resolve(navigator.sendBeacon(url, blob));
      } catch (e) { /* fallback */ }
    }
    return fetch(url, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: body
    }).then(function () { return true; }).catch(function () { return false; });
  }

  global.ScormBridge = {
    init: init,
    isConnected: function () { return Boolean(getAPI() && initialized); },
    getStudentInfo: getStudentInfo,
    recordInteraction: recordInteraction,
    finishExam: finishExam,
    sendToSheets: sendToSheets,
    formatScormTime: formatScormTime
  };
})(window);
