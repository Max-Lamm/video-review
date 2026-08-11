/* ============================================================
   Kundenansicht.

   Portiert aus dem Original-Kit (Base64-Block in
   ARCHIV-original/einbett-code.html). Verhalten unverändert; entfallen sind
   der Supabase-Client, der Bunny-Stream-Zweig samt playerjs von
   assets.mediadelivery.net und der Konfigurationsblock im Markup.
   ============================================================ */
(function () {
  "use strict";

  var BOOT = JSON.parse(document.getElementById("boot").textContent);
  var LS_NAME = "mgr_name";
  var LS_HIDE_DONE = "mgr_hide_done";

  var state = {
    comments: [],
    videoEl: null,
    currentTime: 0,
    duration: 0,
    composerTime: null,          // null = allgemeiner Kommentar ohne Zeitstempel
    pollTimer: null,
    hideDone: localStorage.getItem(LS_HIDE_DONE) === "1",
    expanded: {}                 // Kommentar-IDs, die ausgeklappt sind
  };

  var $ = function (id) { return document.getElementById(id); };

  /* ---------- Helfer ---------- */

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var mm = String(m).padStart(2, "0");
    var ss = String(s).padStart(2, "0");
    return h > 0 ? h + ":" + mm + ":" + ss : m + ":" + ss;
  }

  function fmtDate(iso) {
    try {
      var d = new Date(iso);
      return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }) +
        ", " + d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = { "Content-Type": "application/json" };
    if (BOOT.csrf) headers["X-CSRF-Token"] = BOOT.csrf;
    return fetch(path, {
      method: opts.method || "GET",
      headers: headers,
      credentials: "same-origin",
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      if (r.status === 204) return null;
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) throw new Error(data.error || ("Fehler " + r.status));
        return data;
      });
    });
  }

  /* ---------- Laden ---------- */

  function loadReview(silent) {
    return api("/api/review/" + BOOT.slug).then(function (data) {
      var changed = JSON.stringify(state.comments) !== JSON.stringify(data.comments);
      state.comments = data.comments || [];
      return changed;
    }).catch(function (e) {
      if (!silent) throw e;
      return false;
    });
  }

  function sortComments() {
    state.comments.sort(function (a, b) {
      var ta = a.t == null ? -1 : Number(a.t);
      var tb = b.t == null ? -1 : Number(b.t);
      if (ta !== tb) return ta - tb;
      return new Date(a.created_at) - new Date(b.created_at);
    });
  }

  /* ---------- Player ---------- */

  function initPlayer() {
    var v = $("player");
    if (!v) return;
    state.videoEl = v;
    v.addEventListener("loadedmetadata", function () {
      state.duration = v.duration || 0;
      renderMarkers();
    });
    v.addEventListener("durationchange", function () {
      if (v.duration && isFinite(v.duration)) {
        state.duration = v.duration;
        renderMarkers();
      }
    });
    v.addEventListener("timeupdate", function () {
      state.currentTime = v.currentTime || 0;
    });
  }

  // Springt zur Stelle, startet die Wiedergabe aber NICHT — wie in Frame.io.
  function seekTo(t) {
    if (!state.videoEl) return;
    try {
      state.videoEl.pause();
      state.videoEl.currentTime = t;
    } catch (e) { /* Metadaten noch nicht geladen */ }
  }

  /* ---------- Kommentare ---------- */

  function renderComments() {
    var wrap = $("comments");
    if (!wrap) return;

    var openCount = state.comments.filter(function (c) { return !c.done; }).length;
    var doneCount = state.comments.length - openCount;
    $("count").textContent = openCount + " offen · " + doneCount + " erledigt";

    var list = state.hideDone
      ? state.comments.filter(function (c) { return !c.done; })
      : state.comments;

    if (!state.comments.length) {
      wrap.innerHTML = '<p class="muted">Noch keine Kommentare. Spiel das Video ab und klicke ' +
        '„Kommentar an aktueller Stelle", um Feedback zu geben.</p>';
    } else if (!list.length) {
      wrap.innerHTML = '<p class="muted">Alle Kommentare sind erledigt.</p>';
    } else {
      wrap.innerHTML = list.map(function (c) {
        var initial = esc((c.author || "?").trim().charAt(0).toUpperCase());
        var expanded = !!state.expanded[c.id];
        return '<article class="comment' + (c.done ? " is-done" : "") + '" data-id="' + c.id + '">' +
          '<div class="comment__avatar">' + initial + '</div>' +
          '<div class="comment__main">' +
            '<div class="comment__head">' +
              (c.t != null ? '<button class="seek" data-seek="' + Number(c.t) + '">' + fmtTime(c.t) + '</button>' : '') +
              '<span class="comment__author">' + esc(c.author) + '</span>' +
              '<span class="comment__date">' + fmtDate(c.created_at) + '</span>' +
            '</div>' +
            '<div class="comment__body' + (expanded ? '' : ' is-clamped') + '">' + esc(c.body) + '</div>' +
          '</div>' +
          '<div class="comment__actions">' +
            '<button class="donebtn' + (c.done ? " is-done" : "") + '" data-done="' + c.id + '" title="' +
              (c.done ? "Als offen markieren" : "Als erledigt markieren") + '">' +
              (c.done ? "✓ Erledigt" : "✓") + '</button>' +
            (BOOT.isAdmin ? '<button class="donebtn" data-del="' + c.id + '" title="Kommentar löschen">✕</button>' : '') +
          '</div>' +
        '</article>';
      }).join("");
    }

    // „Mehr anzeigen" nur dort, wo der Text tatsächlich abgeschnitten ist.
    wrap.querySelectorAll(".comment").forEach(function (card) {
      var id = card.getAttribute("data-id");
      var body = card.querySelector(".comment__body");
      if (!body) return;
      var isExpanded = !!state.expanded[id];
      if (!isExpanded && body.scrollHeight <= body.clientHeight + 2) return;
      var btn = document.createElement("button");
      btn.className = "comment__more";
      btn.textContent = isExpanded ? "Weniger anzeigen" : "Mehr anzeigen";
      btn.addEventListener("click", function () {
        if (isExpanded) delete state.expanded[id];
        else state.expanded[id] = true;
        renderComments();
      });
      body.insertAdjacentElement("afterend", btn);
    });

    wrap.querySelectorAll("[data-seek]").forEach(function (b) {
      b.addEventListener("click", function () { seekTo(Number(b.getAttribute("data-seek"))); });
    });
    wrap.querySelectorAll("[data-done]").forEach(function (b) {
      b.addEventListener("click", function () { toggleDone(Number(b.getAttribute("data-done"))); });
    });
    wrap.querySelectorAll("[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (!window.confirm("Diesen Kommentar wirklich löschen?")) return;
        api("/admin/comments/" + b.getAttribute("data-del") + "/delete", { method: "POST" })
          .then(function () { return loadReview(true); })
          .then(function () { renderComments(); })
          .catch(function (e) { window.alert(e.message); });
      });
    });

    renderMarkers();
  }

  function toggleDone(id) {
    var c = state.comments.find(function (x) { return x.id === id; });
    if (!c) return;
    var next = !c.done;
    // Optimistisch umschalten und bei Fehler zurückdrehen — das Häkchen soll
    // sich sofort anfühlen, auch bei träger Verbindung.
    c.done = next;
    renderComments();
    api("/api/review/" + BOOT.slug + "/comments/" + id + "/done", {
      method: "POST",
      body: { done: next }
    }).catch(function () {
      c.done = !next;
      renderComments();
    });
  }

  function renderMarkers() {
    var bar = $("markers");
    if (!bar) return;
    bar.querySelectorAll(".marker").forEach(function (m) { m.remove(); });
    if (!state.duration) return;

    state.comments.forEach(function (c) {
      if (c.t == null) return;
      if (state.hideDone && c.done) return;
      var pct = Math.min(100, Math.max(0, (Number(c.t) / state.duration) * 100));
      var dot = document.createElement("button");
      dot.className = "marker" + (c.done ? " is-done" : "");
      dot.style.left = pct + "%";
      dot.title = fmtTime(c.t) + " – " + (c.author || "");
      dot.addEventListener("click", function () {
        seekTo(Number(c.t));
        var card = document.querySelector('.comment[data-id="' + c.id + '"]');
        var cont = $("comments");
        if (!card || !cont) return;
        if (cont.scrollHeight > cont.clientHeight) {
          // Die Kommentarspalte hat einen eigenen Scrollbereich; nur dort
          // scrollen, damit die Seite unter dem Player stehen bleibt.
          cont.scrollTo({ top: Math.max(0, card.offsetTop - 10), behavior: "smooth" });
        } else {
          card.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        card.classList.add("is-flash");
        setTimeout(function () { card.classList.remove("is-flash"); }, 1200);
      });
      bar.appendChild(dot);
    });
  }

  /* ---------- Composer ---------- */

  function openComposer(t) {
    state.composerTime = (t == null ? null : Math.floor(t));
    var chip = $("chip");
    if (state.composerTime == null) {
      chip.hidden = true;
    } else {
      chip.hidden = false;
      chip.innerHTML = "bei " + fmtTime(state.composerTime) +
        ' <button type="button" title="Zeitstempel entfernen" id="chip-x">×</button>';
      $("chip-x").addEventListener("click", function () {
        state.composerTime = null;
        chip.hidden = true;
      });
    }
    $("form").hidden = false;
    $("form-error").textContent = "";
    var name = $("author");
    (name.value ? $("body") : name).focus();
  }

  function closeComposer() {
    $("form").hidden = true;
    $("body").value = "";
    $("form-error").textContent = "";
  }

  function submitComment() {
    var name = $("author").value.trim();
    var text = $("body").value.trim();
    var errEl = $("form-error");
    if (!name) { errEl.textContent = "Bitte Namen angeben."; return; }
    if (!text) { errEl.textContent = "Bitte einen Kommentar schreiben."; return; }

    localStorage.setItem(LS_NAME, name);
    var btn = $("send");
    btn.disabled = true;
    errEl.textContent = "";

    api("/api/review/" + BOOT.slug + "/comments", {
      method: "POST",
      body: { author: name, t: state.composerTime, body: text }
    }).then(function (c) {
      state.comments.push(c);
      sortComments();
      closeComposer();
      renderComments();
    }).catch(function (e) {
      errEl.textContent = e.message;
    }).finally(function () {
      btn.disabled = false;
    });
  }

  /* ---------- Download ---------- */

  function isSameOrigin(url) {
    try {
      return new URL(url, window.location.href).origin === window.location.origin;
    } catch (e) { return false; }
  }

  function downloadVideo(btn) {
    var url = BOOT.videoUrl;
    var name = (url.split("/").pop() || "video.mp4").split("?")[0];

    // Liegt das Video auf demselben Server, macht der Browser das selbst:
    // Apache streamt, der Fortschritt landet in der Download-Leiste. Der
    // fetch-Weg unten puffert die ganze Datei im Speicher und lässt den Tab
    // bei großen Dateien kippen — er bleibt deshalb dem Fremd-Host vorbehalten,
    // wo ein `download`-Attribut wirkungslos wäre.
    if (isSameOrigin(url)) {
      var a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    btn.disabled = true;
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error("Download fehlgeschlagen (" + r.status + ")");
      var total = Number(r.headers.get("content-length")) || 0;
      var reader = r.body.getReader();
      var chunks = [];
      var received = 0;
      function pump() {
        return reader.read().then(function (res) {
          if (res.done) return;
          chunks.push(res.value);
          received += res.value.length;
          btn.textContent = total
            ? "Lädt … " + Math.round(received / total * 100) + " %"
            : "Lädt … " + Math.round(received / 1048576) + " MB";
          return pump();
        });
      }
      return pump().then(function () {
        var blobUrl = URL.createObjectURL(new Blob(chunks, { type: "video/mp4" }));
        var a = document.createElement("a");
        a.href = blobUrl;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(blobUrl); }, 60000);
      });
    }).catch(function (e) {
      window.alert(e.message);
    }).finally(function () {
      btn.disabled = false;
      btn.textContent = "Video herunterladen";
    });
  }

  /* ---------- Polling ---------- */

  function startPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(function () {
      if (document.visibilityState !== "visible") return;
      // Nicht neu zeichnen, während jemand tippt — sonst verschwindet der
      // halbfertige Kommentar unter den Händen.
      var formOpen = !$("form").hidden;
      loadReview(true).then(function (changed) {
        if (changed && !formOpen) renderComments();
      });
    }, 15000);
  }

  /* ---------- Start ---------- */

  function init() {
    $("author").value = localStorage.getItem(LS_NAME) || "";

    var toggleBtn = $("toggle-done");
    function updateToggle() {
      toggleBtn.textContent = state.hideDone ? "Erledigte einblenden" : "Erledigte ausblenden";
    }
    toggleBtn.addEventListener("click", function () {
      state.hideDone = !state.hideDone;
      localStorage.setItem(LS_HIDE_DONE, state.hideDone ? "1" : "0");
      updateToggle();
      renderComments();
    });
    updateToggle();

    $("add-at").addEventListener("click", function () {
      if (state.videoEl) { try { state.videoEl.pause(); } catch (e) {} }
      openComposer(state.currentTime);
    });
    $("add-general").addEventListener("click", function () { openComposer(null); });
    $("cancel").addEventListener("click", closeComposer);
    $("send").addEventListener("click", submitComment);

    var dl = $("download");
    if (dl) dl.addEventListener("click", function () { downloadVideo(dl); });

    initPlayer();
    loadReview(false)
      .then(function () { renderComments(); startPolling(); })
      .catch(function (e) {
        $("comments").innerHTML = '<p class="error">' + esc(e.message) + '</p>';
      });
  }

  init();
})();
