const BOOT = JSON.parse(document.getElementById("boot").textContent);
const $ = (id) => document.getElementById(id);
let shareBase = "";
let pollTimer = null;
let projectsById = {};
let editId = null;

const STATUS_LABEL = {
  uploading: "Upload offen",
  encoding: "Wird verarbeitet …",
  ready: "Bereit",
  failed: "Fehler bei Bunny"
};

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

function fmtDateTime(iso) {
  try {
    return new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch (e) { return ""; }
}

function formatBytes(n) {
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + " GB";
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
  return Math.round(n / 1024) + " KB";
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

/* ---------- Upload zu Bunny (TUS) ---------- */

let activeCancel = null;

function showUploadUi() {
  $("upload-progress").hidden = false;
  $("upload-fill").style.width = "0%";
  $("upload-status").textContent = "Verbinde …";
}

function resetUploadUi() {
  $("upload-progress").hidden = true;
  $("upload-fill").style.width = "0%";
  $("upload-status").textContent = "";
  activeCancel = null;
}

function updateUploadUi(done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  $("upload-fill").style.width = pct + "%";
  $("upload-status").textContent = pct + " % · " + formatBytes(done) + " von " + formatBytes(total);
}

$("upload-cancel").addEventListener("click", function () {
  if (activeCancel) activeCancel();
});

/**
 * Lädt die Datei per TUS zu Bunny. Der Fingerprint enthält die Video-ID:
 * Ohne sie würde dieselbe Datei in einem zweiten Review den Upload des
 * ersten fortsetzen und im falschen Video landen.
 */
function tusUpload(file, sig) {
  return new Promise(function (resolve, reject) {
    const upload = new window.tus.Upload(file, {
      endpoint: sig.endpoint,
      retryDelays: [0, 3000, 5000, 10000, 20000, 60000],
      headers: {
        AuthorizationSignature: sig.signature,
        AuthorizationExpire: String(sig.expire),
        LibraryId: String(sig.library_id),
        VideoId: sig.guid
      },
      metadata: { filetype: file.type || "video/mp4", title: file.name },
      fingerprint: function (f) {
        return Promise.resolve(["bunny", sig.guid, f.name, f.size, f.lastModified].join("-"));
      },
      removeFingerprintOnSuccess: true,
      onProgress: updateUploadUi,
      onError: reject,
      onSuccess: resolve
    });
    activeCancel = function () {
      upload.abort();
      const err = new Error("Upload abgebrochen");
      err.name = "AbortError";
      reject(err);
    };
    upload.findPreviousUploads().then(function (previous) {
      if (previous.length) upload.resumeFromPreviousUpload(previous[0]);
      upload.start();
    });
  });
}

/** Upload ausführen und dem Server das Ende melden. */
async function uploadToProject(file, projectId, sig) {
  showUploadUi();
  try {
    await tusUpload(file, sig);
    await api("/admin/projects/" + projectId + "/uploaded", { method: "POST" });
  } finally {
    resetUploadUi();
  }
}

/* ---------- Projektliste ---------- */

function rowActions(p) {
  let html = "";
  if (p.video_status === "ready") {
    html += '<button class="btn btn--quiet" data-copy="' + esc(p.slug) + '">Link kopieren</button>' +
            '<button class="btn btn--quiet" data-open="' + esc(p.slug) + '">Ansehen</button>';
  }
  if (p.video_status === "uploading") {
    html += '<label class="btn btn--quiet">Upload fortsetzen' +
            '<input type="file" hidden data-resume="' + p.id + '"></label>';
  }
  if (p.fps !== null) {
    html += '<a class="btn btn--quiet" href="/admin/projects/' + p.id + '/edl">EDL</a>';
  }
  html += '<button class="btn btn--quiet" data-edit="' + p.id + '">Bearbeiten</button>';
  html += '<button class="btn btn--ghost" data-del="' + p.id + '" data-title="' + esc(p.title) + '">' +
          (p.video_status === "uploading" ? "Verwerfen" : "Löschen") + '</button>';
  return html;
}

function renderProjects() {
  const wrap = $("projects");
  if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }

  return api("/admin/projects").then(function (data) {
    shareBase = data.share_base;
    const projects = data.projects || [];
    projectsById = {};
    projects.forEach(function (p) { projectsById[p.id] = p; });

    if (!projects.length) {
      wrap.innerHTML = '<h2>Reviews</h2><p class="muted">Noch keine Reviews angelegt.</p>';
      return;
    }

    wrap.innerHTML = '<h2>Reviews</h2><table class="table">' +
      '<thead><tr><th>Titel</th><th class="hide-sm">Erstellt</th><th>Status</th><th>Kommentare</th><th class="hide-sm">Aufrufe</th><th></th></tr></thead><tbody>' +
      projects.map(function (p) {
        return '<tr>' +
          '<td><strong>' + esc(p.title) + '</strong>' +
            (p.has_password ? ' <span class="badge">Passwort</span>' : '') + '</td>' +
          '<td class="hide-sm">' + fmtDate(p.created_at) + '</td>' +
          '<td>' + esc(STATUS_LABEL[p.video_status] || p.video_status) + '</td>' +
          '<td>' + p.comment_count +
            (p.open_count ? ' <span class="badge">' + p.open_count + ' offen</span>' : '') + '</td>' +
          '<td class="hide-sm">' + p.view_count +
            (p.last_viewed_at ? '<br><span class="muted">zuletzt ' + esc(fmtDateTime(p.last_viewed_at)) + '</span>' : '') + '</td>' +
          '<td><div class="row-actions">' + rowActions(p) + '</div></td>' +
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

    wrap.querySelectorAll("[data-edit]").forEach(function (b) {
      b.addEventListener("click", function () {
        openEdit(projectsById[b.getAttribute("data-edit")]);
      });
    });

    wrap.querySelectorAll("input[data-resume]").forEach(function (input) {
      input.addEventListener("change", async function () {
        const file = input.files[0];
        if (!file) return;
        const id = input.getAttribute("data-resume");
        try {
          const res = await api("/admin/projects/" + id + "/upload-signature");
          await uploadToProject(file, id, res.upload);
        } catch (e) {
          if (e.name !== "AbortError") window.alert(e.message);
        }
        renderProjects();
      });
    });

    wrap.querySelectorAll("[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (!window.confirm('Review „' + b.getAttribute("data-title") +
            '" samt aller Kommentare löschen?\n\nDas Video wird auch bei Bunny gelöscht.')) return;
        api("/admin/projects/" + b.getAttribute("data-del") + "/delete", { method: "POST" })
          .then(renderProjects)
          .catch(function (e) { window.alert(e.message); });
      });
    });

    // Solange Bunny noch encodet, alle 15 Sekunden nachsehen.
    if (projects.some(function (p) { return p.video_status === "encoding"; })) {
      pollTimer = setTimeout(renderProjects, 15000);
    }
  }).catch(function (e) {
    wrap.innerHTML = '<p class="error">' + esc(e.message) + '</p>';
  });
}

/* ---------- Review bearbeiten ---------- */

function openEdit(p) {
  editId = p.id;
  $("edit-title").value = p.title;
  $("edit-dl").value = p.download;
  $("edit-tc").value = p.start_tc;
  $("edit-fps").value = "";
  $("edit-fps-row").hidden = p.fps !== null;
  $("edit-pw-action").value = "keep";
  $("edit-pw").value = "";
  $("edit-pw").hidden = true;
  $("edit-error").textContent = "";
  $("edit").showModal();
}

$("edit-pw-action").addEventListener("change", function () {
  $("edit-pw").hidden = $("edit-pw-action").value !== "set";
  if (!$("edit-pw").hidden) $("edit-pw").focus();
});

$("edit-cancel").addEventListener("click", function () { $("edit").close(); });

$("edit-form").addEventListener("submit", async function (ev) {
  ev.preventDefault();
  const body = {
    title: $("edit-title").value.trim(),
    download: $("edit-dl").value,
    start_tc: $("edit-tc").value.trim(),
    password_action: $("edit-pw-action").value,
    password: $("edit-pw").value
  };
  const fps = $("edit-fps").value.trim().replace(",", ".");
  if (!$("edit-fps-row").hidden && fps !== "") body.fps = fps;

  $("edit-save").disabled = true;
  $("edit-error").textContent = "";
  try {
    await api("/admin/projects/" + editId, { method: "POST", body: body });
    $("edit").close();
    renderProjects();
  } catch (e) {
    $("edit-error").textContent = e.message;
  } finally {
    $("edit-save").disabled = false;
  }
});

/* ---------- Neues Review anlegen ---------- */

function resetCreateForm() {
  $("new-title").value = "";
  $("new-file").value = "";
  $("new-dl").value = "off";
  $("new-pw").value = "";
}

$("create").addEventListener("click", async function () {
  const errEl = $("new-error");
  const btn = $("create");
  errEl.textContent = "";

  const file = $("new-file").files[0];
  if (!file) { errEl.textContent = "Bitte eine Videodatei auswählen."; return; }

  btn.disabled = true;
  try {
    const res = await api("/admin/projects", {
      method: "POST",
      body: { title: $("new-title").value.trim(), download: $("new-dl").value, password: $("new-pw").value, filename: file.name }
    });
    renderProjects();
    await uploadToProject(file, res.id, res.upload);
    resetCreateForm();
  } catch (e) {
    if (e.name !== "AbortError") errEl.textContent = e.message;
  } finally {
    btn.disabled = false;
    renderProjects();
  }
});

$("logout").addEventListener("click", function () {
  api("/admin/logout", { method: "POST" }).finally(function () {
    window.location.href = "/admin";
  });
});

renderProjects();
