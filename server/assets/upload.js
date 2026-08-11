/* ============================================================
   Chunked Browser-Upload.

   Zerlegt eine Datei in feste Stücke (8 MB, muss zu UPLOAD_CHUNK_SIZE in
   admin.php passen) und lädt sie einzeln hoch. Bricht die Verbindung
   mitten in einem großen Export ab, wiederholt sendChunk() nur das
   aktuelle Stück (bis zu dreimal) — nicht den ganzen Upload. Reicht eine
   Wiederholung nicht (Server länger nicht erreichbar, Tab geschlossen),
   kann derselbe Upload später mit resumeToken fortgesetzt werden: der
   Server merkt sich, welche Stücke schon angekommen sind.

   Eigenständiges Modul statt Teil von admin.js, damit die Chunk-Logik
   admin.js nicht aufbläht — admin.js verdrahtet nur das Formular.
   ============================================================ */

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

export function formatBytes(n) {
  if (n >= 1073741824) return (n / 1073741824).toFixed(1) + " GB";
  if (n >= 1048576) return (n / 1048576).toFixed(0) + " MB";
  if (n >= 1024) return (n / 1024).toFixed(0) + " KB";
  return n + " B";
}

async function sendChunk(url, blob, csrf, signal) {
  var maxAttempts = 3;
  for (var attempt = 1; attempt <= maxAttempts; attempt++) {
    var res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-CSRF-Token": csrf },
        credentials: "same-origin",
        body: blob,
        signal: signal
      });
    } catch (networkErr) {
      // AbortError kommt vom "Abbrechen"-Button — nicht wiederholen.
      if (networkErr.name === "AbortError" || attempt === maxAttempts) throw networkErr;
      await sleep(attempt * 1000);
      continue;
    }
    if (res.ok) return;

    var data = await res.json().catch(function () { return {}; });
    var err = new Error(data.error || ("Fehler " + res.status));
    // 4xx (außer 429, Rate-Limit) sind keine Netzwerkprobleme — ein Retry
    // ändert am Ergebnis nichts, nur ein 5xx oder 429 ist es wert.
    var retryable = res.status >= 500 || res.status === 429;
    if (!retryable || attempt === maxAttempts) throw err;
    await sleep(attempt * 1000);
  }
}

/**
 * @param {File} file
 * @param {object} opts
 * @param {string} opts.csrf
 * @param {(p: {chunksDone:number, totalChunks:number, bytesDone:number, bytesTotal:number}) => void} [opts.onProgress]
 * @param {AbortSignal} [opts.signal]
 * @param {string} [opts.resumeToken] — Token eines zuvor begonnenen, nicht abgeschlossenen Uploads
 * @returns {Promise<{videoUrl: string, token: string}>}
 */
export async function uploadFile(file, opts) {
  opts = opts || {};
  var csrf = opts.csrf;
  var signal = opts.signal;
  var token, chunkSize, totalChunks, received;

  if (opts.resumeToken) {
    var statusRes = await fetch("/admin/uploads/" + opts.resumeToken, { credentials: "same-origin", signal: signal });
    if (!statusRes.ok) throw new Error("Unterbrochener Upload nicht mehr auffindbar, bitte neu starten.");
    var meta = await statusRes.json();
    if (meta.size !== file.size) throw new Error("Diese Datei passt nicht zum unterbrochenen Upload.");
    token = opts.resumeToken;
    chunkSize = meta.chunk_size;
    totalChunks = meta.total_chunks;
    received = new Set(meta.received);
  } else {
    var initRes = await fetch("/admin/uploads", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      credentials: "same-origin",
      signal: signal,
      body: JSON.stringify({ filename: file.name, size: file.size })
    });
    var initData = await initRes.json().catch(function () { return {}; });
    if (!initRes.ok) throw new Error(initData.error || ("Fehler " + initRes.status));
    token = initData.token;
    chunkSize = initData.chunk_size;
    totalChunks = initData.total_chunks;
    received = new Set();
  }

  // Vor dem ersten Chunk melden, nicht erst am Ende: der "Abbrechen"-Button
  // braucht den Token schon, während noch gar kein Stück angekommen ist.
  if (opts.onToken) opts.onToken(token);

  for (var index = 0; index < totalChunks; index++) {
    if (received.has(index)) continue; // schon angekommen — Wiederaufnahme
    var start = index * chunkSize;
    var blob = file.slice(start, Math.min(start + chunkSize, file.size));
    await sendChunk("/admin/uploads/" + token + "/chunks/" + index, blob, csrf, signal);
    received.add(index);
    if (opts.onProgress) {
      opts.onProgress({
        chunksDone: received.size,
        totalChunks: totalChunks,
        bytesDone: Math.min(received.size * chunkSize, file.size),
        bytesTotal: file.size
      });
    }
  }

  var completeRes = await fetch("/admin/uploads/" + token + "/complete", {
    method: "POST",
    headers: { "X-CSRF-Token": csrf },
    credentials: "same-origin",
    signal: signal
  });
  var completeData = await completeRes.json().catch(function () { return {}; });
  if (!completeRes.ok) throw new Error(completeData.error || ("Fehler " + completeRes.status));

  return { videoUrl: completeData.video_url, token: token };
}

export function abortUpload(token, csrf) {
  if (!token) return Promise.resolve();
  return fetch("/admin/uploads/" + token + "/abort", {
    method: "POST",
    headers: { "X-CSRF-Token": csrf },
    credentials: "same-origin"
  }).catch(function () { /* bestenfalls aufräumen, kein harter Fehler */ });
}
