/* ============================================================
   Timecode für die Kundenansicht.

   Die Rechnung spiegelt edl.php (tc_base, tc_from_frames): Frames sind
   round(t * fps), die Zählbasis ist round(fps), Non-Drop-Frame. Der Start
   ist der start_tc der Version (aus Resolve), ohne Angabe 01:00:00:00. So
   zeigt die Seite denselben Timecode wie der EDL-Marker in Resolve. Nicht
   t * Basis rechnen, sonst läuft 23,976 auseinander.

   Ohne Framerate gibt es nur M:SS (ab einer Stunde H:MM:SS).
   ============================================================ */
window.ReviewTime = (function () {
  "use strict";

  /** Start-Timecode als Frames. Ungültige Werte zählen als 01:00:00:00. */
  function startFrames(start, base) {
    var m = String(start == null ? "" : start).match(/^(\d{2}):(\d{2}):(\d{2}):(\d{2})$/);
    if (!m || +m[2] > 59 || +m[3] > 59 || +m[4] >= base) return 3600 * base;
    return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * base + +m[4];
  }

  function pad(n) { return String(n).padStart(2, "0"); }

  function plain(sec) {
    sec = Math.floor(sec + 1e-6);
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    return h > 0 ? h + ":" + pad(m) + ":" + pad(s) : m + ":" + pad(s);
  }

  /** Sekunden als Timecode ab start (HH:MM:SS:FF). Ohne Framerate als M:SS. */
  function format(t, fps, start) {
    t = Number(t);
    if (!isFinite(t) || t < 0) t = 0;
    if (!fps) return plain(t);
    var base = Math.max(1, Math.round(fps));
    var frames = Math.round(t * fps) + startFrames(start, base);
    var s = Math.floor(frames / base);
    return pad(Math.floor(s / 3600) % 24) + ":" + pad(Math.floor(s / 60) % 60) + ":" +
      pad(s % 60) + ":" + pad(frames % base);
  }

  /**
   * Eingabe als Sekunden ab Videostart. Erlaubt sind HH:MM:SS:FF (nur mit
   * Framerate, gezählt ab start), H:MM:SS, M:SS und reine Sekunden. Null bei
   * Unsinn, vor dem Start und hinter dem Ende.
   */
  function parse(input, fps, duration, start) {
    var v = String(input == null ? "" : input).trim();
    var m, sec;
    if ((m = v.match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})[:;.](\d{1,2})$/))) {
      if (!fps) return null;
      var base = Math.max(1, Math.round(fps));
      if (+m[2] > 59 || +m[3] > 59 || +m[4] >= base) return null;
      var frames = ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * base + +m[4] - startFrames(start, base);
      if (frames < 0) return null;
      sec = frames / fps;
    } else if ((m = v.match(/^(\d{1,2}):([0-5]\d):([0-5]\d)$/))) {
      sec = +m[1] * 3600 + +m[2] * 60 + +m[3];
    } else if ((m = v.match(/^(\d{1,3}):([0-5]\d)$/))) {
      sec = +m[1] * 60 + +m[2];
    } else if (/^\d{1,5}$/.test(v)) {
      sec = +v;
    } else {
      return null;
    }
    if (!isFinite(sec) || sec < 0) return null;
    if (duration > 0 && sec > duration + 1e-6) return null;
    return sec;
  }

  return { format: format, parse: parse };
})();
