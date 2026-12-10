/**
 * Google Apps Script Universal para Evaluaciones SCORM (con soporte de Puntaje Parcial)
 *
 * PASOS RÁPIDOS (30 segundos):
 * 1. Crea una Hoja de cálculo en Google Sheets.
 * 2. Menú: Extensiones -> Apps Script.
 * 3. Borra el código inicial y pega TODO este archivo. Guarda (Ctrl+S).
 * 4. Implementar -> Nueva implementación -> Aplicación web:
 *    - Ejecutar como: "Yo"
 *    - Quién tiene acceso: "Cualquier persona"
 * 5. Copia la URL (/exec) y pégala en el campo "URL Google Sheets" del Generador SCORM.
 */

var SHEETS_CONFIG = {
  resumen: {
    name: "Resumen_Notas",
    headers: [
      "Fecha_Hora", "Codigo_Comprobante", "Estudiante", "ID_Moodle",
      "Nota", "Aciertos_Completos", "Total_Preguntas", "Tiempo_Empleado",
      "Estado", "Total_Alertas", "Nivel_Riesgo", "Detalle_Alertas"
    ]
  },
  detalle: {
    name: "Detalle_Respuestas",
    headers: [
      "Fecha_Hora", "Codigo_Comprobante", "Estudiante", "ID_Moodle",
      "Num_Pregunta", "Tema", "Enunciado_y_Valores", "Respuesta_Estudiante",
      "Respuesta_Correcta", "Fraccion_Acierto", "Puntaje_Obtenido"
    ]
  },
  alertas: {
    name: "Alertas_Antitrampa",
    headers: [
      "Fecha_Hora", "Codigo_Comprobante", "Estudiante", "ID_Moodle",
      "Strike_Num", "Tipo_Alerta", "Detalle", "Pregunta_Actual"
    ]
  }
};

function ensureSheet_(ss, cfg) {
  var sheet = ss.getSheetByName(cfg.name);
  if (!sheet) sheet = ss.insertSheet(cfg.name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(cfg.headers);
    var r = sheet.getRange(1, 1, 1, cfg.headers.length);
    r.setFontWeight("bold").setBackground("#1E3A5F").setFontColor("#FFFFFF");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ status: "ok", service: "Generador SCORM Universal" }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var data = JSON.parse(e && e.postData && e.postData.contents ? e.postData.contents : "{}");
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "America/Guayaquil", "yyyy-MM-dd HH:mm:ss");

    if (data.type === "alert") {
      var shA = ensureSheet_(ss, SHEETS_CONFIG.alertas);
      shA.appendRow([
        data.timestamp || nowStr, data.receiptCode || "", data.studentName || "", data.studentId || "",
        data.strike || 1, data.alertType || "ALERTA", data.detail || "", data.questionNum || ""
      ]);
      return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
    }

    if (data.type === "submission") {
      var shR = ensureSheet_(ss, SHEETS_CONFIG.resumen);
      var shD = ensureSheet_(ss, SHEETS_CONFIG.detalle);
      var ac = Number(data.totalAlerts || 0);
      var riesgo = ac === 0 ? "LIMPIO" : (ac <= 2 ? "ADVERTENCIA" : "CRITICO");

      shR.appendRow([
        data.timestamp || nowStr, data.receiptCode || "", data.studentName || "", data.studentId || "",
        Number(data.score10 || 0), Number(data.correctCount || 0), Number(data.totalQuestions || 0),
        data.durationText || "", data.status || "COMPLETADO", ac, riesgo, data.alertsSummary || "Sin alertas"
      ]);

      var answers = Array.isArray(data.answers) ? data.answers : [];
      if (answers.length > 0) {
        var rows = answers.map(function (a, i) {
          return [
            data.timestamp || nowStr, data.receiptCode || "", data.studentName || "", data.studentId || "",
            i + 1, a.topic || "", a.prompt || "", a.studentAnswer || "(Sin responder)",
            a.correctAnswer || "", Number(a.fraction != null ? a.fraction : (a.isCorrect ? 1 : 0)),
            Number(a.earned != null ? a.earned : 0)
          ];
        });
        shD.getRange(shD.getLastRow() + 1, 1, rows.length, SHEETS_CONFIG.detalle.headers.length).setValues(rows);
      }
      return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({ ok: false })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}
