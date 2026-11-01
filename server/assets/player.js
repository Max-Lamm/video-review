/* ============================================================
   Bedienleiste des Players im Look der Homepage.

   Nachbau von buildBunnyControls() aus maxlamm.de (assets/js/main.js),
   ergänzt um ein Tempo-Menü. Die Review-Logik (Pause beim Tippen, Marker,
   Token-Erneuerung) bleibt in app.js. Buchstaben-Kürzel wie auf der
   Homepage (k, m, f) gibt es hier bewusst nicht: Ein Buchstabe startet
   einen Kommentar.
   ============================================================ */
window.ReviewControls = (function () {
  "use strict";

  var SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

  var T = {
    play: "Abspielen", pause: "Pause", mute: "Ton aus", unmute: "Ton an",
    volume: "Lautstärke", seek: "Position", speed: "Tempo",
    fs: "Vollbild", fsExit: "Vollbild beenden"
  };

  var ICONS = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/></svg>',
    volume: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    muted: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    fs: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    fsExit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  function fmt(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    sec = Math.floor(sec);
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var ss = String(sec % 60).padStart(2, "0");
    return h > 0 ? h + ":" + String(m).padStart(2, "0") + ":" + ss : m + ":" + ss;
  }

  function speedLabel(r) {
    return String(r).replace(".", ",") + "×";
  }

  // Lautstärke per JS setzbar? Auf iOS bleibt volume immer 1.
  function canSetVolume(video) {
    try {
      var old = video.volume;
      video.volume = 0.5;
      var ok = Math.abs(video.volume - 0.5) < 0.01;
      video.volume = old;
      return ok;
    } catch (e) { return false; }
  }

  function el(tag, cls) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
  }

  function button(cls) {
    var b = el("button", "pc__btn " + cls);
    b.type = "button";
    return b;
  }

  function isField(t) {
    return !!(t && t.closest && t.closest("input, textarea, select, button, a, [contenteditable], dialog"));
  }

  /** Baut die Leiste in wrapper. Ergebnis: { togglePlay, setSpeed }. */
  function build(video, wrapper) {
    var fsRequest = wrapper.requestFullscreen || wrapper.webkitRequestFullscreen;
    var fsElement = function () { return document.fullscreenElement || document.webkitFullscreenElement; };

    var root = el("div", "pc");
    var row = el("div", "pc__row");
    root.appendChild(row);

    var playBtn = button("pc__play");
    row.appendChild(playBtn);

    var time = el("span", "pc__time");
    var cur = el("span");
    var total = el("span", "pc__total");
    time.append(cur, total);
    row.appendChild(time);

    var seek = el("input", "pc__seek");
    seek.type = "range";
    seek.min = "0";
    seek.max = "0";
    seek.step = "any";
    seek.value = "0";
    seek.setAttribute("aria-label", T.seek);
    row.appendChild(seek);

    var speedWrap = el("div", "pc__speed");
    var speedBtn = button("pc__speedbtn");
    speedBtn.setAttribute("aria-haspopup", "true");
    speedBtn.setAttribute("aria-expanded", "false");
    speedBtn.setAttribute("aria-label", T.speed);
    var speedList = el("div", "pc__speedlist");
    speedList.setAttribute("role", "menu");
    speedList.hidden = true;
    SPEEDS.forEach(function (r) {
      var item = el("button", "pc__speeditem");
      item.type = "button";
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("data-speed", String(r));
      item.textContent = speedLabel(r);
      speedList.appendChild(item);
    });
    speedWrap.append(speedBtn, speedList);
    row.appendChild(speedWrap);

    var muteBtn = button("pc__mute");
    row.appendChild(muteBtn);

    var vol = null;
    if (canSetVolume(video)) {
      vol = el("input", "pc__vol");
      vol.type = "range";
      vol.min = "0";
      vol.max = "1";
      vol.step = "0.05";
      vol.setAttribute("aria-label", T.volume);
      row.appendChild(vol);
    }

    var fsBtn = button("pc__fs");
    row.appendChild(fsBtn);

    wrapper.appendChild(root);

    /* ----- Zustand in die Leiste spiegeln ----- */
    var setFill = function (e, ratio) {
      e.style.setProperty("--p", (Math.max(0, Math.min(1, ratio)) * 100) + "%");
    };
    var scrubbing = false;

    function syncPlay() {
      var paused = video.paused;
      playBtn.innerHTML = paused ? ICONS.play : ICONS.pause;
      playBtn.setAttribute("aria-label", paused ? T.play : T.pause);
    }
    function syncTime() {
      var d = isFinite(video.duration) ? video.duration : 0;
      var t = video.currentTime || 0;
      cur.textContent = fmt(t);
      total.textContent = " / " + fmt(d);
      seek.max = String(d);
      if (!scrubbing) seek.value = String(t);
      setFill(seek, d ? t / d : 0);
      seek.setAttribute("aria-valuetext", fmt(t) + " / " + fmt(d));
    }
    function syncVolume() {
      var silent = video.muted || video.volume === 0;
      muteBtn.innerHTML = silent ? ICONS.muted : ICONS.volume;
      muteBtn.setAttribute("aria-label", silent ? T.unmute : T.mute);
      if (vol) {
        var v = silent ? 0 : video.volume;
        vol.value = String(v);
        setFill(vol, v);
      }
    }
    function syncSpeed() {
      var r = video.playbackRate;
      speedBtn.textContent = speedLabel(r);
      speedList.querySelectorAll("[data-speed]").forEach(function (b) {
        b.setAttribute("aria-checked", Number(b.getAttribute("data-speed")) === r ? "true" : "false");
      });
    }
    function syncFs() {
      var on = fsElement() === wrapper;
      wrapper.classList.toggle("is-fullscreen", on);
      fsBtn.innerHTML = on ? ICONS.fsExit : ICONS.fs;
      fsBtn.setAttribute("aria-label", on ? T.fsExit : T.fs);
    }

    /* ----- Aktionen ----- */
    function togglePlay() {
      if (video.paused) video.play().catch(function () {}); else video.pause();
    }
    function toggleMute() {
      if (video.muted || video.volume === 0) {
        video.muted = false;
        if (video.volume === 0) video.volume = 0.5;
      } else {
        video.muted = true;
      }
    }
    function toggleFullscreen() {
      if (fsElement()) {
        var x = (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        if (x && x.catch) x.catch(function () {});
      } else if (fsRequest) {
        var r = fsRequest.call(wrapper);
        if (r && r.catch) r.catch(function () {});
      } else if (video.webkitEnterFullscreen) {
        video.webkitEnterFullscreen(); // iPhone: Apples Player übernimmt
      }
    }
    // defaultPlaybackRate überlebt das Neuladen der Quelle nach einer
    // Token-Erneuerung, playbackRate allein nicht.
    function setSpeed(r) {
      video.defaultPlaybackRate = r;
      video.playbackRate = r;
      syncSpeed();
    }
    function seekBy(delta) {
      var d = isFinite(video.duration) ? video.duration : 0;
      video.currentTime = Math.max(0, Math.min(d || Infinity, video.currentTime + delta));
    }

    function setSpeedOpen(open) {
      speedList.hidden = !open;
      speedBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        var on = speedList.querySelector('[aria-checked="true"]') || speedList.firstChild;
        on.focus();
      }
    }

    playBtn.addEventListener("click", togglePlay);
    muteBtn.addEventListener("click", toggleMute);
    fsBtn.addEventListener("click", toggleFullscreen);
    speedBtn.addEventListener("click", function () { setSpeedOpen(speedList.hidden); });
    speedList.addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-speed]");
      if (!b) return;
      setSpeed(Number(b.getAttribute("data-speed")));
      setSpeedOpen(false);
      speedBtn.focus();
    });
    speedList.addEventListener("keydown", function (ev) {
      var items = Array.prototype.slice.call(speedList.querySelectorAll("[data-speed]"));
      var i = items.indexOf(document.activeElement);
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        var n = ev.key === "ArrowDown" ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
        items[n].focus();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        setSpeedOpen(false);
        speedBtn.focus();
      }
    });
    document.addEventListener("pointerdown", function (ev) {
      if (!speedList.hidden && !ev.target.closest(".pc__speed")) setSpeedOpen(false);
    });

    seek.addEventListener("input", function () {
      scrubbing = true;
      video.currentTime = parseFloat(seek.value) || 0;
      syncTime();
    });
    seek.addEventListener("change", function () { scrubbing = false; });
    seek.addEventListener("pointerup", function () { scrubbing = false; });
    seek.addEventListener("pointercancel", function () { scrubbing = false; });
    if (vol) {
      vol.addEventListener("input", function () {
        var v = parseFloat(vol.value) || 0;
        video.volume = v;
        video.muted = v === 0;
      });
    }

    ["play", "pause", "ended"].forEach(function (e) { video.addEventListener(e, syncPlay); });
    ["timeupdate", "durationchange", "loadedmetadata", "seeked"].forEach(function (e) { video.addEventListener(e, syncTime); });
    video.addEventListener("volumechange", syncVolume);
    video.addEventListener("ratechange", syncSpeed);
    document.addEventListener("fullscreenchange", syncFs);
    document.addEventListener("webkitfullscreenchange", syncFs);
    // Ersatz für controlslist="nodownload": kein „Video speichern unter".
    video.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });

    /* ----- Klick/Tap auf die Fläche ----- */
    // Touch: ist die Leiste weg, blendet der erste Tap sie nur ein.
    var idle = false;
    var tapOnlyShows = false;
    video.addEventListener("pointerdown", function (e) { tapOnlyShows = idle && e.pointerType === "touch"; });
    video.addEventListener("click", function () {
      if (tapOnlyShows) { tapOnlyShows = false; return; }
      togglePlay();
    });

    /* ----- Ausblenden nach 2,5 s ohne Aktivität (nur während der Wiedergabe) ----- */
    var hideTimer = null;
    var lastPointer = "mouse"; // auf Touch bleibt :hover nach dem Tap hängen
    function setIdle(v) {
      idle = v;
      wrapper.classList.toggle("pc-idle", v);
    }
    function scheduleHide() {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(function () {
        if (video.paused || video.ended || !speedList.hidden) return;
        if ((lastPointer !== "touch" && root.matches(":hover")) || root.querySelector(":focus-visible")) { scheduleHide(); return; }
        setIdle(true);
      }, 2500);
    }
    function activity(e) {
      if (e && e.pointerType) lastPointer = e.pointerType;
      setIdle(false);
      scheduleHide();
    }
    ["pointermove", "pointerdown", "keydown", "focusin"].forEach(function (e) { wrapper.addEventListener(e, activity); });
    ["play", "pause", "ended"].forEach(function (e) { video.addEventListener(e, activity); });

    /* ----- Tastatur ----- */
    // Leertaste spielt und pausiert, Pfeile springen 5 s. Beides nur, wenn
    // kein Feld und kein Knopf den Fokus hat. Knöpfe lösen per Leertaste
    // selbst aus, am Regler gehören die Pfeile dem Regler.
    document.addEventListener("keydown", function (ev) {
      if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      // Nach dem Spulen hat der Regler den Fokus. Er ignoriert die Leertaste,
      // also spielt sie dort trotzdem. Die Pfeile bleiben beim Regler.
      var onRange = ev.target && ev.target.matches && ev.target.matches("input[type=range]");
      if (isField(ev.target) && !(onRange && ev.key === " ")) return;
      var handled = true;
      switch (ev.key) {
        case " ": togglePlay(); break;
        case "ArrowLeft": seekBy(-5); break;
        case "ArrowRight": seekBy(5); break;
        default: handled = false;
      }
      if (handled) { ev.preventDefault(); activity(); }
    });

    syncPlay(); syncTime(); syncVolume(); syncSpeed(); syncFs();
    return { togglePlay: togglePlay, setSpeed: setSpeed };
  }

  return { build: build, SPEEDS: SPEEDS };
})();
