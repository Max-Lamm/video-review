/* ============================================================
   Kundenansicht.

   Portiert aus dem Original-Kit (Base64-Block in
   ARCHIV-original/einbett-code.html). Das Video kommt als HLS-Playlist von
   Bunny Stream. Safari spielt HLS selbst, alle anderen Browser über
   hls.js (assets/vendor). Die Playlist-URL ist signiert und läuft ab.
   Meldet Bunny einen 403, holt die Seite still eine neue URL.
   ============================================================ */
(function () {
  "use strict";

  var BOOT = JSON.parse(document.getElementById("boot").textContent);
  var LS_NAME = "mgr_name";
  var LS_EMAIL = "mgr_email";
  var LS_HIDE_DONE = "mgr_hide_done";
  var LS_SIDE_CLOSED = "mgr_side_closed";
  var LS_QUALITY = "mgr_quality";

  var state = {
    comments: [],
    videoEl: null,
    hls: null,
    nativeHls: false,
    controls: null,              // Rückgabe von ReviewControls.build()
    quality: loadQuality(),      // "auto" oder die Höhe der Stufe ("1080")
    masterUrl: null,             // nur Safari: aktuelle Master-Playlist
    variants: [],                // nur Safari: [{ h, uri }] aus der Master-Playlist
    refreshing: false,
    lastRefreshAt: 0,
    renewAt: 0,                  // nur Safari: Zeitpunkt der vorzeitigen Erneuerung
    renewTimer: null,
    currentTime: 0,
    duration: 0,
    composerTime: null,          // null = allgemeiner Kommentar ohne Zeitstempel
    stamped: false,              // Zeitstempel für den aktuellen Entwurf schon gesetzt
    wasPlaying: false,           // lief das Video, bevor der Kunde zu tippen anfing?
    bubbleFor: null,             // Kommentar-ID, deren Sprechblase gerade offen ist
    lastPointer: "mouse",        // "touch": erster Tipp zeigt die Sprechblase, zweiter springt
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

  // Timecode wie im Player und in der EDL, ohne Framerate M:SS.
  function fmtTime(sec) {
    return window.ReviewTime.format(sec, BOOT.fps);
  }

  function fmtDate(iso) {
    try {
      var d = new Date(iso);
      return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }) +
        ", " + d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  }

  // Jede Person bekommt eine Farbe für ihren Kreis. Der Startwert hängt am
  // Namen. Ist die Farbe im Video schon vergeben, nimmt die Person die nächste
  // freie. Wer zuerst kommentiert hat, wählt zuerst, so bleibt die Zuordnung
  // beim Neuladen gleich. Erst ab neun Personen wiederholt sich eine Farbe.
  var AVATAR_COLORS = 8;
  function avatarKey(name) {
    return String(name || "").trim().toLowerCase();
  }
  function avatarHash(key) {
    var h = 0;
    for (var i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    return h % AVATAR_COLORS;
  }
  function avatarColors(comments) {
    var map = {}, used = {}, count = 0;
    comments.slice().sort(function (a, b) { return a.id - b.id; }).forEach(function (c) {
      var key = avatarKey(c.author);
      if (key in map) return;
      var col = avatarHash(key);
      if (count < AVATAR_COLORS) {
        while (used[col]) col = (col + 1) % AVATAR_COLORS;
      }
      map[key] = col;
      used[col] = true;
      count++;
    });
    return map;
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

  // Alle Aufrufe gelten für die Version, die diese Seite zeigt. So landet ein
  // Kommentar auch dann bei ihr, wenn inzwischen eine neuere erschienen ist.
  function reviewUrl(suffix) {
    return "/api/review/" + BOOT.slug + (suffix || "") + "?v=" + BOOT.version;
  }

  function loadReview(silent) {
    return api(reviewUrl()).then(function (data) {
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

  function loadQuality() {
    var q = null;
    try { q = localStorage.getItem(LS_QUALITY); } catch (e) { /* Standard: Auto */ }
    return q && /^\d{3,4}$/.test(q) ? q : "auto";
  }

  /* ---------- Qualität ----------
     Die Wahl gilt für den Browser, nicht für ein Video. Hat ein Video die
     gewählte Stufe nicht, läuft es auf Auto. Die Wahl bleibt trotzdem gespeichert.
     hls.js schaltet die Stufe im laufenden Video um. Safari kennt keine Stufen,
     dort lädt die Seite die Playlist der Stufe direkt, an derselben Stelle.
     Stufen heißen nach der kurzen Bildseite wie bei Bunny (Hochkant 1080 × 1920
     ist 1080p). */

  function sortedHeights(list) {
    var seen = {};
    return list.map(function (x) { return x.h; })
      .filter(function (h) { if (!h || seen[h]) return false; seen[h] = true; return true; })
      .sort(function (a, b) { return b - a; });
  }

  function showQualities(heights) {
    if (!state.controls) return;
    var current = heights.indexOf(Number(state.quality)) >= 0 ? state.quality : "auto";
    state.controls.setQualities(heights, current);
  }

  // Index der Stufe mit dieser Höhe in hls.levels, bei gleicher Höhe die mit
  // der höchsten Bitrate. -1 heißt Auto.
  function hlsLevelFor(q) {
    var best = -1;
    if (q === "auto" || !state.hls) return best;
    state.hls.levels.forEach(function (l, i) {
      if (Math.min(l.width, l.height) !== Number(q)) return;
      if (best < 0 || l.bitrate > state.hls.levels[best].bitrate) best = i;
    });
    return best;
  }

  function applyHlsQuality() {
    var heights = sortedHeights(state.hls.levels.map(function (l) { return { h: Math.min(l.width, l.height) }; }));
    showQualities(heights);
    var idx = hlsLevelFor(state.quality);
    if (idx >= 0) state.hls.currentLevel = idx;
  }

  // Master-Playlist von Bunny: auf jede #EXT-X-STREAM-INF-Zeile folgt die URI
  // der Stufe. Mit einer eigenen Tonspur (#EXT-X-MEDIA) hätte die Stufe allein
  // keinen Ton. Dann gibt es in Safari keine Auswahl.
  function parseMaster(text) {
    if (/^#EXT-X-MEDIA:.*TYPE=AUDIO/m.test(text)) return [];
    var out = [];
    var lines = text.split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var m = /^#EXT-X-STREAM-INF:.*RESOLUTION=(\d+)x(\d+)/.exec(lines[i]);
      if (!m) continue;
      var uri = (lines[i + 1] || "").trim();
      if (uri && uri.charAt(0) !== "#") out.push({ h: Math.min(Number(m[1]), Number(m[2])), uri: uri });
    }
    return out;
  }

  function loadVariants() {
    return fetch(state.masterUrl)
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then(function (text) {
        state.variants = parseMaster(text);
        showQualities(sortedHeights(state.variants));
      })
      .catch(function () { state.variants = []; });
  }

  // Safari: Playlist der gewählten Stufe, sonst die Master-Playlist (Auto).
  // Die Stufen liegen relativ zur Master-Playlist unter demselben Verzeichnis-Token.
  function nativeUrl() {
    var q = Number(state.quality);
    var v = null;
    state.variants.forEach(function (x) { if (x.h === q) v = x; });
    return v ? new URL(v.uri, state.masterUrl).href : state.masterUrl;
  }

  function pickQuality(q) {
    state.quality = q;
    try { localStorage.setItem(LS_QUALITY, q); } catch (e) { /* gilt dann nur bis zum Neuladen */ }
    var v = state.videoEl;
    if (state.hls) {
      state.hls.currentLevel = hlsLevelFor(q);
    } else if (state.nativeHls) {
      attachSource(nativeUrl(), v.currentTime || 0, !v.paused);
    }
  }

  function loadHlsScript() {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = "/assets/vendor/hls.light.min.js";
      s.onload = resolve;
      s.onerror = function () { reject(new Error("Player konnte nicht geladen werden.")); };
      document.head.appendChild(s);
    });
  }

  function showPlayerError() {
    var box = $("player-error");
    if (box) box.hidden = false;
  }

  // Lädt eine Playlist. resumeAt/resume stellen nach einer Erneuerung die
  // alte Position wieder her; die Wiedergabe läuft nur weiter, wenn sie vorher lief.
  function attachSource(url, resumeAt, resume) {
    var v = state.videoEl;
    if (resumeAt != null) {
      v.addEventListener("loadedmetadata", function once() {
        v.removeEventListener("loadedmetadata", once);
        try { v.currentTime = resumeAt; } catch (e) { /* zu früh */ }
        if (resume) v.play().catch(function () {});
      });
    }
    if (state.nativeHls) {
      v.src = url;
      return;
    }
    if (state.hls) state.hls.destroy();
    var Hls = window.Hls;
    state.hls = new Hls();
    state.hls.on(Hls.Events.MANIFEST_PARSED, applyHlsQuality);
    state.hls.on(Hls.Events.ERROR, function (ev, data) {
      var code = data.response && data.response.code;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && code === 403) {
        refreshSource();
      } else if (data.fatal) {
        showPlayerError();
      }
    });
    state.hls.loadSource(url);
    state.hls.attachMedia(v);
  }

  // Signierte URL abgelaufen: neue holen und an derselben Stelle weiter.
  // Ein zweiter Fehler innerhalb von 30 Sekunden heißt, dass es nicht am
  // Ablauf liegt. Dann eine Meldung statt einer Endlosschleife. Die
  // vorzeitige Erneuerung (proactive) ist kein Fehler und zählt nicht dazu.
  function refreshSource(proactive) {
    if (state.refreshing) return;
    var now = Date.now();
    if (!proactive && now - state.lastRefreshAt < 30000) {
      showPlayerError();
      return;
    }
    state.refreshing = true;
    state.lastRefreshAt = now;
    var v = state.videoEl;
    var at = v.currentTime || 0;
    var wasPlaying = !v.paused;
    api(reviewUrl("/video-url"))
      .then(function (d) {
        state.masterUrl = d.url;
        attachSource(state.nativeHls ? nativeUrl() : d.url, at, wasPlaying);
        scheduleRenewal(d.ttl);
      })
      .catch(showPlayerError)
      .finally(function () { state.refreshing = false; });
  }

  // Safari spielt HLS selbst und bleibt bei einem 403 auf ein Segment still
  // stehen, ohne error-Ereignis (Live-Test 2026-10-09: Sprung zu einem
  // Kommentar außerhalb des Puffers hing). Deshalb erneuert die Seite dort
  // vor dem Ablauf, nach 80 % der Gültigkeit. Die Gültigkeit kommt vom
  // Server, nicht aus der URL, damit eine falsch gestellte Uhr nicht stört.
  function scheduleRenewal(ttl) {
    if (!state.nativeHls || !ttl) return;
    clearTimeout(state.renewTimer);
    var ms = ttl * 1000 * 0.8;
    state.renewAt = Date.now() + ms;
    state.renewTimer = setTimeout(function () { refreshSource(true); }, ms);
  }

  // iOS hält Timer im Hintergrund an. Vor Play und Sprung deshalb selbst
  // prüfen, ob die Erneuerung schon fällig war.
  function renewIfDue() {
    if (state.nativeHls && state.renewAt && Date.now() >= state.renewAt) refreshSource(true);
  }

  function initPlayer() {
    var v = $("player");
    if (!v) return;
    state.videoEl = v;
    if (window.ReviewControls) {
      state.controls = window.ReviewControls.build(v, {
        stage: $("stage"),
        bar: $("bar"),
        markers: $("markers"),
        fsTarget: document.querySelector(".review-main"),
        fps: BOOT.fps,
        onQuality: pickQuality
      });
    }
    applyPosterAspect(v);
    v.addEventListener("loadedmetadata", function () {
      state.duration = v.duration || 0;
      applyAspect(v);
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
      if (!state.stamped) renderChip();
    });

    state.nativeHls = v.canPlayType("application/vnd.apple.mpegurl") !== "";
    if (state.nativeHls) {
      // Safari meldet keinen HTTP-Status. Netzwerk- und Quellfehler (2, 4)
      // bekommen deshalb genau einen Erneuerungsversuch.
      v.addEventListener("error", function () {
        if (v.error && (v.error.code === 2 || v.error.code === 4)) refreshSource();
      });
      v.addEventListener("play", renewIfDue);
      v.addEventListener("seeking", renewIfDue);
      state.masterUrl = BOOT.videoUrl;
      scheduleRenewal(BOOT.videoTtl);
      // Mit Auto startet das Video sofort, die Auswahl kommt danach. Mit einer
      // festen Stufe braucht die Seite die Stufen vorher.
      if (state.quality === "auto") {
        attachSource(BOOT.videoUrl, null, false);
        loadVariants();
      } else {
        loadVariants().then(function () { attachSource(nativeUrl(), null, false); });
      }
      return;
    }
    loadHlsScript().then(function () {
      if (!window.Hls || !window.Hls.isSupported()) {
        showPlayerError();
        return;
      }
      attachSource(BOOT.videoUrl, null, false);
    }).catch(showPlayerError);
  }

  // Am Desktop füllt das Video die Bühne, ob 16:9 oder 9:16. Nur das
  // Handy-Layout braucht das Seitenverhältnis, die Bühne bekommt daraus ihre Höhe.
  function applyAspect(v) {
    applyRatio(v.videoWidth, v.videoHeight);
  }
  // iOS lädt die Metadaten oft erst beim Start. Das Posterbild hat dasselbe
  // Seitenverhältnis wie das Video, so steht die Höhe schon vorher fest.
  function applyPosterAspect(v) {
    if (!v.poster) return;
    var img = new Image();
    img.onload = function () {
      if (!v.videoWidth) applyRatio(img.naturalWidth, img.naturalHeight);
    };
    img.src = v.poster;
  }
  function applyRatio(w, h) {
    if (!w || !h) return;
    var page = document.querySelector(".review");
    if (page) page.style.setProperty("--ratio", String(w / h));
  }

  /* ---------- Spalte und Menü ---------- */

  function isSideOpen() {
    return !$("review").classList.contains("is-side-closed");
  }

  function applySide(open) {
    var btn = $("side-toggle");
    $("review").classList.toggle("is-side-closed", !open);
    btn.classList.toggle("is-on", open);
    btn.setAttribute("aria-pressed", open ? "true" : "false");
    btn.setAttribute("aria-label", open ? "Kommentare ausblenden" : "Kommentare einblenden");
  }

  function setSide(open) {
    applySide(open);
    try { localStorage.setItem(LS_SIDE_CLOSED, open ? "0" : "1"); } catch (e) { /* ohne Speicher bleibt es beim Standard */ }
  }

  function initSide() {
    var closed = false;
    try { closed = localStorage.getItem(LS_SIDE_CLOSED) === "1"; } catch (e) { /* Standard: offen */ }
    applySide(!closed);
    $("side-toggle").addEventListener("click", function () { setSide(!isSideOpen()); });
  }

  function initMenu() {
    var btn = $("burger");
    var menu = $("menu");
    function setOpen(open) {
      menu.hidden = !open;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    }
    btn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      setOpen(menu.hidden);
    });
    document.addEventListener("click", function (ev) {
      if (!menu.hidden && !ev.target.closest("#menu")) setOpen(false);
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && !menu.hidden) {
        setOpen(false);
        btn.focus();
      }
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
      wrap.innerHTML = '<p class="muted">Noch keine Kommentare. Spiel das Video ab und schreib unten ' +
        'los. Das Video hält an der Stelle an, an der du zu tippen anfängst.</p>';
    } else if (!list.length) {
      wrap.innerHTML = '<p class="muted">Alle Kommentare sind erledigt.</p>';
    } else {
      var colors = avatarColors(state.comments);
      wrap.innerHTML = list.map(function (c) {
        var initial = esc((c.author || "?").trim().charAt(0).toUpperCase());
        var expanded = !!state.expanded[c.id];
        return '<article class="comment' + (c.done ? " is-done" : "") + (c.t != null ? " is-seekable" : "") +
          '" data-id="' + c.id + '"' + (c.t != null ? ' data-t="' + Number(c.t) + '"' : '') + '>' +
          '<div class="comment__avatar avatar--c' + colors[avatarKey(c.author)] + '">' + initial + '</div>' +
          '<div class="comment__main">' +
            '<div class="comment__head">' +
              (c.t != null ? '<button class="seek" data-seek="' + Number(c.t) + '">' + fmtTime(c.t) + '</button>' : '') +
              (BOOT.isAdmin && c.email
                ? '<a class="comment__author" href="mailto:' + esc(c.email) + '">' + esc(c.author) + '</a>'
                : '<span class="comment__author">' + esc(c.author) + '</span>') +
              '<span class="comment__date">' + fmtDate(c.created_at) + '</span>' +
            '</div>' +
            '<div class="comment__body' + (expanded ? '' : ' is-clamped') + '">' + esc(c.body) + '</div>' +
          '</div>' +
          '<div class="comment__actions">' +
            // Abhaken darf nur der Betreiber. Der Kunde sieht nur den Stand.
            (BOOT.isAdmin
              ? '<button class="donebtn' + (c.done ? " is-done" : "") + '" data-done="' + c.id + '" title="' +
                  (c.done ? "Als offen markieren" : "Als erledigt markieren") + '">' +
                  (c.done ? "✓ Erledigt" : "✓") + '</button>'
              : (c.done ? '<span class="donemark">✓ Erledigt</span>' : '')) +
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

    // Die ganze Karte springt zur Stelle. Knöpfe behalten ihre eigene Aufgabe,
    // und wer Text markiert, will kopieren, nicht springen.
    wrap.querySelectorAll(".comment[data-t]").forEach(function (card) {
      card.addEventListener("click", function (ev) {
        if (ev.target.closest("button, a")) return;
        var sel = window.getSelection && window.getSelection();
        if (sel && !sel.isCollapsed && card.contains(sel.anchorNode)) return;
        seekTo(Number(card.getAttribute("data-t")));
      });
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
    api(reviewUrl("/comments/" + id + "/done"), {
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
    hideBubble();
    bar.querySelectorAll(".marker").forEach(function (m) { m.remove(); });
    if (!state.duration) return;

    var colors = avatarColors(state.comments);
    state.comments.forEach(function (c) {
      if (c.t == null) return;
      if (state.hideDone && c.done) return;
      var pct = Math.min(100, Math.max(0, (Number(c.t) / state.duration) * 100));
      var dot = document.createElement("button");
      dot.className = "marker avatar--c" + colors[avatarKey(c.author)] + (c.done ? " is-done" : "");
      dot.textContent = (c.author || "?").trim().charAt(0).toUpperCase();
      dot.style.left = pct + "%";
      dot.setAttribute("aria-label", fmtTime(c.t) + ", " + (c.author || ""));

      // Hover nur mit Maus oder Stift. Touch löst auch pointerenter aus,
      // dort übernimmt der Klick-Handler die Sprechblase.
      dot.addEventListener("pointerenter", function (ev) {
        if (ev.pointerType !== "touch") showBubble(c, dot);
      });
      dot.addEventListener("pointerleave", function (ev) {
        if (ev.pointerType !== "touch") hideBubble();
      });
      dot.addEventListener("pointerdown", function (ev) { state.lastPointer = ev.pointerType; });
      // Nur Tastatur-Fokus zeigt die Sprechblase. Ein Tipp fokussiert in
      // Chrome auch, dann wäre der erste Tipp schon der Sprung.
      dot.addEventListener("focus", function () {
        if (dot.matches(":focus-visible")) showBubble(c, dot);
      });
      dot.addEventListener("blur", hideBubble);

      dot.addEventListener("click", function () {
        if (state.lastPointer === "touch" && state.bubbleFor !== c.id) {
          showBubble(c, dot);
          return;
        }
        state.lastPointer = "mouse";
        hideBubble();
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

  // Die Sprechblase steht unter der Leiste, nicht über dem Bild. Sie bleibt
  // innerhalb der Leiste, auch bei Punkten ganz am Rand.
  function showBubble(c, dot) {
    var bubble = $("bubble");
    var bar = $("markers");
    if (!bubble || !bar) return;
    var text = String(c.body || "");
    if (text.length > 80) text = text.slice(0, 80).trim() + " …";
    bubble.innerHTML = '<span class="bubble__head"><strong>' + fmtTime(c.t) + '</strong> ' +
      esc(c.author) + '</span>' + esc(text);
    bubble.hidden = false;
    var barW = bar.clientWidth;
    var x = dot.offsetLeft;
    var w = bubble.offsetWidth;
    var left = Math.min(Math.max(0, x - w / 2), Math.max(0, barW - w));
    bubble.style.left = left + "px";
    bubble.style.setProperty("--arrow-x", (x - left) + "px");
    state.bubbleFor = c.id;
  }

  function hideBubble() {
    var bubble = $("bubble");
    if (bubble) bubble.hidden = true;
    state.bubbleFor = null;
  }

  /* ---------- Composer ---------- */

  // Der erste Tastendruck hält das Video an und friert die Stelle ein.
  function stampIfNeeded() {
    var hasText = $("body").value.trim() !== "";
    if (!hasText) {
      // Feld wieder leer: der nächste Entwurf bekommt eine neue Stelle.
      if (state.stamped) resetDraft();
      return;
    }
    if (state.stamped) return;
    state.stamped = true;
    var v = state.videoEl;
    state.wasPlaying = !!(v && !v.paused && !v.ended);
    if (v) { try { v.pause(); } catch (e) { /* noch nicht bereit */ } }
    setComposerTime(v ? (v.currentTime || 0) : 0);
  }

  // Der Browser stellt den Text eines Entwurfs nach Neuladen oder „Zurück" ohne
  // input-Ereignis wieder her. Die alte Stelle ist dann unbekannt, also sagt der
  // Chip „Allgemein", statt eine falsche Position anzuzeigen.
  function adoptDraft() {
    if (state.stamped || $("body").value.trim() === "") return;
    state.stamped = true;
    state.composerTime = null;
    renderChip();
  }

  // Wer irgendwo auf der Seite lostippt, schreibt einen Kommentar. Der Fokus
  // wechselt noch im keydown, deshalb landet schon das erste Zeichen im Feld,
  // und dessen input-Ereignis hält das Video an. Leertaste bleibt Play/Pause,
  // Tastenkürzel und Tasten ohne Zeichen bleiben beim Browser.
  function initTypeToComment() {
    document.addEventListener("keydown", function (ev) {
      if (ev.defaultPrevented || ev.isComposing) return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key.length !== 1 || ev.key === " ") return;
      var t = ev.target;
      // Regler der Player-Leiste zählen nicht als Feld: Chrome fokussiert sie
      // beim Spulen, danach soll Tippen trotzdem einen Kommentar starten.
      if (t && t.closest && t.closest("input:not([type=range]), textarea, select, [contenteditable], dialog, .dlmenu")) return;
      // Ist die Spalte zu, öffnet Lostippen sie, sonst ließe sich das Feld nicht fokussieren.
      // Das gilt nur für diese Sitzung, gespeichert wird es nicht.
      if (!isSideOpen()) applySide(true);
      $("body").focus();
    });
  }

  // Die Stelle wird auf einen vollen Frame gerundet, ohne Framerate auf die Millisekunde.
  function snapTime(t) {
    return BOOT.fps ? Math.round(t * BOOT.fps) / BOOT.fps : Math.round(t * 1000) / 1000;
  }

  // Der Chip zeigt die laufende Position. Beim ersten Tastendruck friert er
  // ein, das × macht daraus einen allgemeinen Kommentar.
  function renderChip() {
    var chip = $("chip");
    chip.hidden = false;
    chip.classList.toggle("is-frozen", state.stamped);
    var label = !state.stamped ? fmtTime(state.currentTime)
      : (state.composerTime == null ? "Allgemein" : fmtTime(state.composerTime));
    var canClear = state.stamped && state.composerTime != null;
    chip.innerHTML = '<span class="timechip__t">' + esc(label) + '</span>' +
      (canClear ? ' <button type="button" title="Ohne Zeitstempel senden" id="chip-x">×</button>' : '');
    if (canClear) {
      $("chip-x").addEventListener("click", function () {
        state.composerTime = null;
        renderChip();
        $("body").focus();
      });
    }
  }

  function setComposerTime(t) {
    state.composerTime = (t == null ? null : snapTime(t));
    renderChip();
  }

  function resetDraft() {
    state.stamped = false;
    state.wasPlaying = false;
    state.composerTime = null;
    renderChip();
  }

  /* ---------- Name und E-Mail ---------- */

  function stored(key) {
    try { return localStorage.getItem(key) || ""; } catch (e) { return ""; }
  }
  function store(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* ohne Speicher fragt das Popup erneut */ }
  }
  // Nur das grobe Format. Der Server prüft strenger, der Browser soll nur Tippfehler fangen.
  function validEmail(v) {
    return v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  }

  // Zeigt die Zeile „als Max" unter dem Textfeld und im Menü.
  function showName() {
    var name = stored(LS_NAME);
    $("as").hidden = !name;
    $("as-name").textContent = name;
    $("menu-who").textContent = name ? "Du kommentierst als " + name : "Noch kein Name";
  }

  var whoResolve = null;

  function whoError(msg) {
    var box = $("who-error");
    box.textContent = msg || "";
    box.hidden = !msg;
  }

  // Fragt nach Name und E-Mail. mode "send" beschriftet den Knopf mit „Senden",
  // mode "edit" mit „Speichern". Ergebnis: { name, email } oder null bei Abbruch.
  function askWho(mode, note) {
    if (whoResolve) closeWho(null);
    return new Promise(function (resolve) {
      whoResolve = resolve;
      // Bei zugeklappter Spalte wäre das Popup unsichtbar. Das Öffnen gilt nur für diese Sitzung.
      if (!isSideOpen()) applySide(true);
      $("who-save").textContent = mode === "send" ? "Senden" : "Speichern";
      $("who-name").value = stored(LS_NAME);
      $("who-email").value = stored(LS_EMAIL);
      whoError(note || "");
      $("who").hidden = false;
      ($("who-name").value ? $("who-email") : $("who-name")).focus();
    });
  }

  function closeWho(result) {
    $("who").hidden = true;
    var done = whoResolve;
    whoResolve = null;
    if (done) done(result);
  }

  function saveWho() {
    var name = $("who-name").value.trim();
    var email = $("who-email").value.trim();
    if (!name) { whoError("Bitte Namen angeben."); $("who-name").focus(); return; }
    if (!validEmail(email)) { whoError("Bitte prüfe die E-Mail-Adresse."); $("who-email").focus(); return; }
    store(LS_NAME, name);
    store(LS_EMAIL, email);
    showName();
    closeWho({ name: name, email: email });
  }

  function initWho() {
    $("who-save").addEventListener("click", saveWho);
    $("who-close").addEventListener("click", function () { closeWho(null); $("body").focus(); });
    $("who-email").addEventListener("input", function () { whoError(""); });
    $("who").addEventListener("keydown", function (ev) {
      if (ev.isComposing) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeWho(null);
        $("body").focus();
      } else if (ev.key === "Enter" && ev.target.tagName === "INPUT") {
        ev.preventDefault();
        if (ev.target.id === "who-name" && !$("who-email").value.trim()) $("who-email").focus();
        else saveWho();
      }
    });
    $("menu-edit").addEventListener("click", function () {
      $("menu").hidden = true;
      $("burger").setAttribute("aria-expanded", "false");
      askWho("edit");
    });
  }

  var sentTimer = null;
  function flashSent() {
    var el = $("sent");
    el.textContent = "Gesendet ✓";
    el.classList.add("is-visible");
    clearTimeout(sentTimer);
    sentTimer = setTimeout(function () { el.classList.remove("is-visible"); }, 2000);
  }

  function submitComment() {
    var errEl = $("form-error");
    if (!$("body").value.trim()) { errEl.textContent = "Bitte einen Kommentar schreiben."; return; }
    adoptDraft();
    if (!$("who").hidden) { $("who-name").focus(); return; }
    errEl.textContent = "";
    var name = stored(LS_NAME);
    var email = stored(LS_EMAIL);
    if (!name || !validEmail(email)) {
      askWho("send").then(function (who) {
        if (who) sendComment(who.name, who.email);
      });
      return;
    }
    sendComment(name, email);
  }

  function sendComment(name, email) {
    var sent = $("body").value;
    var text = sent.trim();
    var errEl = $("form-error");
    var btn = $("send");
    if (!text || btn.disabled) return;
    btn.disabled = true;

    api(reviewUrl("/comments"), {
      method: "POST",
      body: { author: name, email: email, t: state.composerTime, body: text }
    }).then(function (c) {
      showName();
      state.comments.push(c);
      sortComments();
      renderComments();
      var resume = state.wasPlaying;
      // Was während des Sendens dazukam, bleibt als neuer Entwurf im Feld.
      var now = $("body").value;
      var rest = now.indexOf(sent) === 0 ? now.slice(sent.length).replace(/^\s+/, "") : now;
      $("body").value = rest;
      resetDraft();
      flashSent();
      if (rest.trim()) {
        stampIfNeeded();
        state.wasPlaying = resume;
      } else if (resume && state.videoEl) {
        state.videoEl.play().catch(function () {});
      }
    }).catch(function (e) {
      // Hat der Server die E-Mail abgelehnt, ist die gespeicherte unbrauchbar. Das Popup fragt neu.
      if (/E-Mail/.test(e.message)) {
        store(LS_EMAIL, "");
        askWho("send", e.message).then(function (who) {
          if (who) sendComment(who.name, who.email);
        });
        return;
      }
      errEl.textContent = e.message;
    }).finally(function () {
      btn.disabled = false;
    });
  }

  /* ---------- Download-Menü ---------- */

  function initDownloadMenu() {
    var toggle = $("dl-toggle");
    var list = $("dl-list");
    if (!toggle || !list) return;
    function setOpen(open) {
      list.hidden = !open;
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    }
    toggle.addEventListener("click", function () { setOpen(list.hidden); });
    list.addEventListener("click", function (ev) {
      if (ev.target.closest("a")) setOpen(false);
    });
    document.addEventListener("click", function (ev) {
      if (!list.hidden && !ev.target.closest(".dlmenu")) setOpen(false);
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && !list.hidden) {
        setOpen(false);
        toggle.focus();
      }
    });
  }

  /* ---------- Polling ---------- */

  function startPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(function () {
      if (document.visibilityState !== "visible") return;
      // Nicht neu zeichnen, während jemand tippt. Sonst springt die Liste
      // unter den Händen, und eine offene Sprechblase verschwindet.
      var typing = $("body").value.trim() !== "";
      loadReview(true).then(function (changed) {
        if (changed && !typing) renderComments();
      });
    }, 15000);
  }

  /* ---------- Start ---------- */

  // Der Wert jeder Option ist die fertige Abfrage: leer für die aktuelle
  // Version, sonst ?v=N.
  function initVersionSelect() {
    var sel = $("version-select");
    if (!sel) return;
    sel.addEventListener("change", function () {
      window.location.href = window.location.pathname + sel.value;
    });
  }

  function init() {
    showName();
    initSide();
    initMenu();
    initWho();
    renderChip();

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

    var body = $("body");
    body.addEventListener("input", stampIfNeeded);
    adoptDraft();
    window.addEventListener("pageshow", adoptDraft);
    body.addEventListener("keydown", function (ev) {
      // isComposing: Enter bestätigt bei Umlaut- und IME-Eingabe nur das Zeichen.
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        submitComment();
      }
    });
    $("send").addEventListener("click", submitComment);
    initTypeToComment();
    // Ein Tipp neben die Leiste schließt die Sprechblase auf Touch-Geräten.
    document.addEventListener("pointerdown", function (ev) {
      if (state.bubbleFor != null && !ev.target.closest(".marker")) hideBubble();
    });
    initDownloadMenu();
    initVersionSelect();

    initPlayer();
    loadReview(false)
      .then(function () { renderComments(); startPolling(); })
      .catch(function (e) {
        $("comments").innerHTML = '<p class="error">' + esc(e.message) + '</p>';
      });
  }

  init();
})();
