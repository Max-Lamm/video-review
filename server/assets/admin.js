import { uploadFile, abortUpload, formatBytes } from "./upload.js";

const BOOT = JSON.parse(document.getElementById("boot").textContent);
const $ = (id) => document.getElementById(id);
let shareBase = "";

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function fmtDate(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  } catch (e) { return ""; }
}

function api(path, opts) {
  opts = opts || {};
  return fetch(path, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": BOOT.csrf },
    credentials: "same-origin",
    body: opts.body ? JSON.stringify(opts.body) : undefined
  }).then(function (r) {
    if (r.status === 401) {
      window.location.href = "/admin";
      throw new Error("Sitzung abgelaufen");
    }
    if (r.status === 204) return null;
    return r.json().catch(function () { return {}; }).then(function (data) {
      if (!r.ok) throw new Error(data.error || ("Fehler " + r.status));
      return data;
    });
  });
}

/* ---------- Projektliste ---------- */

function renderProjects() {
  const wrap = $("projects");
  return api("/admin/projects").then(function (data) {
    shareBase = data.share_base;
    const projects = data.projects || [];

    if (!projects.length) {
      wrap.innerHTML = '<h2>Reviews</h2><p class="muted">Noch keine Reviews angelegt.</p>';
      return;
    }

    wrap.innerHTML = '<h2>Reviews</h2><table class="table">' +
      '<thead><tr><th>Titel</th><th class="hide-sm">Erstellt</th><th>Kommentare</th><th></th></tr></thead><tbody>' +
      projects.map(function (p) {
        return '<tr>' +
          '<td><strong>' + esc(p.title) + '</strong></td>' +
          '<td class="hide-sm">' + fmtDate(p.created_at) + '</td>' +
          '<td>' + p.comment_count +
            (p.open_count ? ' <span class="badge">' + p.open_count + ' offen</span>' : '') + '</td>' +
          '<td><div class="row-actions">' +
            '<button class="btn btn--quiet" data-copy="' + esc(p.slug) + '">Link kopieren</button>' +
            '<button class="btn btn--quiet" data-open="' + esc(p.slug) + '">Ansehen</button>' +
            '<label class="check" title="Video-Download für den Kunden an- oder ausschalten">' +
              '<input type="checkbox" data-dl="' + p.id + '"' + (p.allow_download ? " checked" : "") + '> Download' +
            '</label>' +
            '<button class="btn btn--ghost" data-del="' + p.id + '" data-title="' + esc(p.title) + '">Löschen</button>' +
          '</div></td>' +
        '</tr>';
      }).join("") +
      '</tbody></table>';

    wrap.querySelectorAll("[data-copy]").forEach(function (b) {
      b.addEventListener("click", function () {
        const link = shareBase + "/r/" + b.getAttribute("data-copy");
        (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject())
          .then(function () {
            b.textContent = "Kopiert";
            setTimeout(function () { b.textContent = "Link kopieren"; }, 1600);
          })
          .catch(function () { window.prompt("Link zum Kopieren:", link); });
      });
    });

    wrap.querySelectorAll("[data-open]").forEach(function (b) {
      b.addEventListener("click", function () {
        window.open("/r/" + b.getAttribute("data-open"), "_blank", "noopener");
      });
    });

    wrap.querySelectorAll("input[data-dl]").forEach(function (b) {
      b.addEventListener("change", function () {
        api("/admin/projects/" + b.getAttribute("data-dl") + "/download", {
          method: "POST",
          body: { allow_download: b.checked }
        }).catch(function (e) {
          b.checked = !b.checked;
          window.alert(e.message);
        });
      });
    });

    wrap.querySelectorAll("[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (!window.confirm('Review „' + b.getAttribute("data-title") +
            '" samt aller Kommentare löschen?\n\nDie Videodatei bleibt auf dem Server liegen.')) return;
        api("/admin/projects/" + b.getAttribute("data-del") + "/delete", { method: "POST" })
          .then(renderProjects)
          .catch(function (e) { window.alert(e.message); });
      });
    });
  }).catch(function (e) {
    wrap.innerHTML = '<p class="error">' + esc(e.message) + '</p>';
  });
}

/* ---------- Neues Review: Modus-Umschalter (Upload / Link) ---------- */

function currentMode() {
  return document.querySelector('input[name="video-mode"]:checked').value;
}

function applyMode() {
  const upload = currentMode() === "upload";
  $("upload-panel").hidden = !upload;
  $("url-panel").hidden = upload;
}
document.querySelectorAll('input[name="video-mode"]').forEach(function (r) {
  r.addEventListener("change", applyMode);
});
applyMode();

/* ---------- Neues Review: Upload-Fortschritt ---------- */

let activeUploadController = null;
let activeUploadToken = null;

function showUploadUi() {
  $("upload-progress").hidden = false;
  $("new-file").disabled = true;
  $("upload-fill").style.width = "0%";
  $("upload-status").textContent = "Verbinde …";
}

function resetUploadUi() {
  $("upload-progress").hidden = true;
  $("new-file").disabled = false;
  $("upload-fill").style.width = "0%";
  $("upload-status").textContent = "";
  activeUploadController = null;
  activeUploadToken = null;
}

function updateUploadUi(p) {
  const pct = p.bytesTotal ? Math.round((p.bytesDone / p.bytesTotal) * 100) : 0;
  $("upload-fill").style.width = pct + "%";
  $("upload-status").textContent =
    pct + " % · " + formatBytes(p.bytesDone) + " von " + formatBytes(p.bytesTotal);
}

$("upload-cancel").addEventListener("click", function () {
  if (activeUploadController) activeUploadController.abort();
  const token = activeUploadToken;
  const csrf = BOOT.csrf;
  resetUploadUi();
  abortUpload(token, csrf);
});

/**
 * Lädt die gewählte Datei chunked hoch und liefert den fertigen
 * /video/…-Pfad. Wirft bei Abbruch oder Fehler — der Aufrufer entscheidet,
 * wie die Fehlermeldung dargestellt wird.
 */
function runUpload(file) {
  activeUploadController = new AbortController();
  showUploadUi();
  return uploadFile(file, {
    csrf: BOOT.csrf,
    signal: activeUploadController.signal,
    onToken: function (token) { activeUploadToken = token; },
    onProgress: updateUploadUi
  }).then(function (result) {
    resetUploadUi();
    return result.videoUrl;
  });
}

/* ---------- Neues Review anlegen ---------- */

function resetCreateForm() {
  $("new-title").value = "";
  $("new-video").value = "";
  $("new-file").value = "";
  $("new-dl").checked = false;
}

$("create").addEventListener("click", async function () {
  const errEl = $("new-error");
  const btn = $("create");
  errEl.textContent = "";

  const title = $("new-title").value.trim();
  const mode = currentMode();
  let videoUrl;

  if (mode === "upload") {
    const file = $("new-file").files[0];
    if (!file) { errEl.textContent = "Bitte eine Videodatei auswählen."; return; }
    btn.disabled = true;
    try {
      videoUrl = await runUpload(file);
    } catch (e) {
      resetUploadUi();
      btn.disabled = false;
      if (e.name !== "AbortError") errEl.textContent = e.message;
      return;
    }
  } else {
    videoUrl = $("new-video").value.trim();
  }

  btn.disabled = true;
  api("/admin/projects", {
    method: "POST",
    body: { title: title, video_url: videoUrl, allow_download: $("new-dl").checked }
  }).then(function () {
    resetCreateForm();
    return renderProjects();
  }).catch(function (e) {
    errEl.textContent = e.message;
  }).finally(function () {
    btn.disabled = false;
  });
});

$("logout").addEventListener("click", function () {
  api("/admin/logout", { method: "POST" }).finally(function () {
    window.location.href = "/admin";
  });
});

renderProjects();
