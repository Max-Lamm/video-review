/* ============================================================
   Bedienleiste des Players im Look der Homepage.

   Nachbau von buildBunnyControls() aus maxlamm.de (assets/js/main.js),
   ergänzt um ein Tempo-Menü und ein Timecode-Feld. Die Leiste liegt unter
   dem Video und überlagert es nicht: oben der Regler, darunter die Marker
   (von app.js), darunter die Bedienzeile. Nur im Vollbild liegt sie über dem
   Bild und blendet sich aus. Die Review-Logik (Pause beim Tippen, Marker,
   Token-Erneuerung) bleibt in app.js. Buchstaben-Kürzel wie auf der
   Homepage (k, m, f) gibt es hier bewusst nicht: Ein Buchstabe startet
   einen Kommentar.
   ============================================================ */
window.ReviewControls = (function () {
  "use strict";

  var SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

  var T = {
    play: "Abspielen", pause: "Pause", mute: "Ton aus", unmute: "Ton an",
    volume: "Lautstärke", seek: "Position", speed: "Tempo", quality: "Qualität",
    auto: "Auto", timecode: "Timecode",
    tcHint: "Timecode eingeben, Enter springt",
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

  /**
   * Aufklappmenü für Tempo und Qualität. name bildet die Klassen
   * (pc__<name>, pc__<name>btn, …) und das Attribut data-<name> an jedem Eintrag.
   * Der Wert eines Eintrags ist immer ein String.
   */
  function menu(name, label, onPick) {
    var attr = "data-" + name;
    var wrap = el("div", "pc__menu pc__" + name);
    var btn = button("pc__menubtn pc__" + name + "btn");
    btn.setAttribute("aria-haspopup", "true");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-label", label);
    var list = el("div", "pc__menulist pc__" + name + "list");
    list.setAttribute("role", "menu");
    list.hidden = true;
    wrap.append(btn, list);

    function items() { return Array.prototype.slice.call(list.querySelectorAll("[" + attr + "]")); }
    function setOpen(open) {
      list.hidden = !open;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        var on = list.querySelector('[aria-checked="true"]') || list.firstChild;
        if (on) on.focus();
      }
    }
    btn.addEventListener("click", function () { setOpen(list.hidden); });
    list.addEventListener("click", function (ev) {
      var b = ev.target.closest("[" + attr + "]");
      if (!b) return;
      onPick(b.getAttribute(attr));
      setOpen(false);
      btn.focus();
    });
    list.addEventListener("keydown", function (ev) {
      var all = items();
      var i = all.indexOf(document.activeElement);
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        var n = ev.key === "ArrowDown" ? Math.min(all.length - 1, i + 1) : Math.max(0, i - 1);
        all[n].focus();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        setOpen(false);
        btn.focus();
      }
    });
    document.addEventListener("pointerdown", function (ev) {
      if (!list.hidden && !wrap.contains(ev.target)) setOpen(false);
    });

    return {
      wrap: wrap,
      btn: btn,
      isOpen: function () { return !list.hidden; },
      // entries: [{ value, text }]
      setItems: function (entries) {
        list.textContent = "";
        entries.forEach(function (x) {
          var item = el("button", "pc__menuitem pc__" + name + "item");
          item.type = "button";
          item.setAttribute("role", "menuitemradio");
          item.setAttribute(attr, x.value);
          item.textContent = x.text;
          list.appendChild(item);
        });
      },
      setChecked: function (value) {
        items().forEach(function (b) {
          b.setAttribute("aria-checked", b.getAttribute(attr) === value ? "true" : "false");
        });
      },
      setItemText: function (value, text) {
        var b = list.querySelector("[" + attr + '="' + value + '"]');
        if (b) b.textContent = text;
      }
    };
  }

  /**
   * Baut die Leiste in opts.bar.
   *   opts.stage    Videofläche, trägt den großen Play-Knopf
   *   opts.bar      Leiste unter dem Video
   *   opts.markers  Marker-Element von app.js, wandert zwischen Regler und Bedienzeile
   *   opts.fsTarget Element, das ins Vollbild geht (Video, Leiste und Marker zusammen)
   *   opts.fps      Framerate oder null
   *   opts.startTc  Start-Timecode der Version (HH:MM:SS:FF) oder null
   *   opts.onQuality Rückruf mit "auto" oder der Höhe ("1080"), wenn der Kunde
   *                 eine Qualität wählt. Das Menü erscheint erst mit setQualities().
   * Ergebnis: { togglePlay, setSpeed, seekTo, setQualities }.
   */
  function build(video, opts) {
    var stage = opts.stage;
    var bar = opts.bar;
    var target = opts.fsTarget;
    var fps = opts.fps || null;
    var startTc = opts.startTc || null;
    var fsRequest = target.requestFullscreen || target.webkitRequestFullscreen;
    var fsElement = function () { return document.fullscreenElement || document.webkitFullscreenElement; };

    var root = el("div", "pc");

    var seekRow = el("div", "pc__seekrow");
    var seek = el("input", "pc__seek");
    seek.type = "range";
    seek.min = "0";
    seek.max = "0";
    seek.step = "any";
    seek.value = "0";
    seek.setAttribute("aria-label", T.seek);
    seekRow.appendChild(seek);
    root.appendChild(seekRow);

    if (opts.markers) root.appendChild(opts.markers);

    var row = el("div", "pc__row");
    root.appendChild(row);
    var left = el("div", "pc__left");
    var middle = el("div", "pc__middle");
    var right = el("div", "pc__right");
    row.append(left, middle, right);

    var playBtn = button("pc__play");
    left.appendChild(playBtn);

    var speedMenu = menu("speed", T.speed, function (v) { setSpeed(Number(v)); });
    speedMenu.setItems(SPEEDS.map(function (r) { return { value: String(r), text: speedLabel(r) }; }));
    left.appendChild(speedMenu.wrap);

    var muteBtn = button("pc__mute");
    left.appendChild(muteBtn);

    var vol = null;
    if (canSetVolume(video)) {
      vol = el("input", "pc__vol");
      vol.type = "range";
      vol.min = "0";
      vol.max = "1";
      vol.step = "0.05";
      vol.setAttribute("aria-label", T.volume);
      left.appendChild(vol);
    }

    var tc = el("input", "pc__tc");
    tc.id = "tc";
    tc.type = "text";
    tc.spellcheck = false;
    tc.autocomplete = "off";
    tc.setAttribute("aria-label", T.timecode);
    tc.title = T.tcHint;
    middle.appendChild(tc);

    // Qualität: unsichtbar, bis app.js die Stufen aus der Playlist meldet.
    var quality = "auto";
    var qualityMenu = menu("quality", T.quality, function (v) {
      setQuality(v);
      if (opts.onQuality) opts.onQuality(v);
    });
    qualityMenu.wrap.hidden = true;
    right.appendChild(qualityMenu.wrap);

    var fsBtn = button("pc__fs");
    right.appendChild(fsBtn);

    // Großer Play-Knopf im Bild, nur bis zum ersten Start.
    var big = el("button", "pc__big");
    big.type = "button";
    big.id = "bigplay";
    big.setAttribute("aria-label", T.play);
    big.innerHTML = ICONS.play;
    stage.appendChild(big);

    bar.appendChild(root);

    /* ----- Zustand in die Leiste spiegeln ----- */
    var setFill = function (e, ratio) {
      e.style.setProperty("--p", (Math.max(0, Math.min(1, ratio)) * 100) + "%");
    };
    var scrubbing = false;

    function duration() { return isFinite(video.duration) ? video.duration : 0; }

    function syncPlay() {
      var paused = video.paused;
      playBtn.innerHTML = paused ? ICONS.play : ICONS.pause;
      playBtn.setAttribute("aria-label", paused ? T.play : T.pause);
    }
    function syncTime() {
      var d = duration();
      var t = video.currentTime || 0;
      var now = window.ReviewTime.format(t, fps, startTc);
      // Während der Eingabe bleibt der getippte Wert stehen.
      if (document.activeElement !== tc) tc.value = now;
      seek.max = String(d);
      if (!scrubbing) seek.value = String(t);
      setFill(seek, d ? t / d : 0);
      seek.setAttribute("aria-valuetext", now + " / " + window.ReviewTime.format(d, fps, startTc));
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
      speedMenu.btn.textContent = speedLabel(r);
      speedMenu.setChecked(String(r));
    }
    // Bei „Auto" zeigt der Eintrag die Stufe, die gerade läuft. Bei Hochkant
    // ist die kurze Seite die Breite, Bunny benennt die Stufen nach ihr.
    function syncQuality() {
      var shortSide = Math.min(video.videoWidth || 0, video.videoHeight || 0);
      qualityMenu.btn.textContent = quality === "auto" ? T.auto : quality + "p";
      qualityMenu.setChecked(quality);
      qualityMenu.setItemText("auto", shortSide ? T.auto + " (" + shortSide + "p)" : T.auto);
    }
    function syncFs() {
      var on = fsElement() === target;
      target.classList.toggle("is-fullscreen", on);
      fsBtn.innerHTML = on ? ICONS.fsExit : ICONS.fs;
      fsBtn.setAttribute("aria-label", on ? T.fsExit : T.fs);
      if (on) activity(); else setIdle(false);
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
        var r = fsRequest.call(target);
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
      var d = duration();
      video.currentTime = Math.max(0, Math.min(d || Infinity, video.currentTime + delta));
    }
    // Ein Frame vor oder zurück, vom angezeigten Frame aus, und die Wiedergabe
    // hält an. Ohne Framerate gilt 1/25 s.
    function stepFrame(dir) {
      var rate = fps || 25;
      video.pause();
      var d = duration();
      var t = (Math.round(video.currentTime * rate) + dir) / rate;
      video.currentTime = Math.max(0, Math.min(d || Infinity, t));
    }
    // Springt zur Stelle und startet die Wiedergabe nicht, wie in Frame.io.
    function seekTo(t) {
      try {
        video.pause();
        video.currentTime = t;
      } catch (e) { /* Metadaten noch nicht geladen */ }
      syncTime();
    }

    function setQuality(v) {
      quality = v;
      syncQuality();
    }
    // heights: verfügbare Stufen absteigend ([1080, 720, 360]), current "auto"
    // oder eine davon. Mit weniger als zwei Stufen bleibt das Menü weg.
    function setQualities(heights, current) {
      qualityMenu.wrap.hidden = heights.length < 2;
      qualityMenu.setItems([{ value: "auto", text: T.auto }].concat(heights.map(function (h) {
        return { value: String(h), text: h + "p" };
      })));
      setQuality(current);
    }

    playBtn.addEventListener("click", togglePlay);
    big.addEventListener("click", togglePlay);
    video.addEventListener("play", function () { big.hidden = true; }, { once: true });
    muteBtn.addEventListener("click", toggleMute);
    fsBtn.addEventListener("click", toggleFullscreen);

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

    /* ----- Timecode-Feld ----- */
    // Fokus pausiert und markiert den Inhalt. Enter springt, Esc und
    // Verlassen stellen die laufende Anzeige wieder her.
    function markBad(bad) {
      tc.classList.toggle("bad", bad);
      if (bad) tc.setAttribute("aria-invalid", "true"); else tc.removeAttribute("aria-invalid");
    }
    tc.addEventListener("focus", function () {
      video.pause();
      tc.select();
    });
    tc.addEventListener("input", function () { markBad(false); });
    tc.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.isComposing) {
        ev.preventDefault();
        var s = window.ReviewTime.parse(tc.value, fps, duration(), startTc);
        if (s === null) { markBad(true); return; }
        markBad(false);
        seekTo(s);
        tc.blur();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        tc.blur();
      }
    });
    tc.addEventListener("blur", function () {
      markBad(false);
      syncTime();
    });

    ["play", "pause", "ended"].forEach(function (e) { video.addEventListener(e, syncPlay); });
    ["timeupdate", "durationchange", "loadedmetadata", "seeked"].forEach(function (e) { video.addEventListener(e, syncTime); });
    video.addEventListener("volumechange", syncVolume);
    video.addEventListener("ratechange", syncSpeed);
    video.addEventListener("resize", syncQuality);
    document.addEventListener("fullscreenchange", syncFs);
    document.addEventListener("webkitfullscreenchange", syncFs);
    // Ersatz für controlslist="nodownload": kein „Video speichern unter".
    video.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });

    /* ----- Klick/Tap auf die Fläche ----- */
    // Touch: ist die Leiste weg (nur im Vollbild), blendet der erste Tap sie nur ein.
    var idle = false;
    var tapOnlyShows = false;
    video.addEventListener("pointerdown", function (e) { tapOnlyShows = idle && e.pointerType === "touch"; });
    video.addEventListener("click", function () {
      if (tapOnlyShows) { tapOnlyShows = false; return; }
      togglePlay();
    });

    /* ----- Ausblenden nach 2,5 s ohne Aktivität (nur im Vollbild und nur bei Wiedergabe) ----- */
    var hideTimer = null;
    var lastPointer = "mouse"; // auf Touch bleibt :hover nach dem Tap hängen
    function setIdle(v) {
      idle = v;
      target.classList.toggle("pc-idle", v);
    }
    function scheduleHide() {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(function () {
        if (fsElement() !== target || video.paused || video.ended || speedMenu.isOpen() || qualityMenu.isOpen()) return;
        if ((lastPointer !== "touch" && root.matches(":hover")) || root.querySelector(":focus-visible")) { scheduleHide(); return; }
        setIdle(true);
      }, 2500);
    }
    function activity(e) {
      if (e && e.pointerType) lastPointer = e.pointerType;
      setIdle(false);
      scheduleHide();
    }
    ["pointermove", "pointerdown", "keydown", "focusin"].forEach(function (e) { target.addEventListener(e, activity); });
    ["play", "pause", "ended"].forEach(function (e) { video.addEventListener(e, activity); });

    /* ----- Tastatur ----- */
    // Leertaste spielt und pausiert, Pfeile springen 1 s, Shift und Pfeil
    // 1 Frame. Das gilt nur, wenn kein Feld und kein Knopf den Fokus hat. Knöpfe
    // lösen per Leertaste selbst aus, am Lautstärkeregler bleiben die Pfeile dort.
    document.addEventListener("keydown", function (ev) {
      if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      // Nach dem Spulen hat der Regler den Fokus. Er ignoriert die Leertaste,
      // also spielt sie dort trotzdem. Die Pfeile gelten am Zeitregler wie überall.
      var onRange = ev.target && ev.target.matches && ev.target.matches("input[type=range]");
      var arrow = ev.key === "ArrowLeft" || ev.key === "ArrowRight";
      if (isField(ev.target) && !(onRange && ev.key === " ") && !(ev.target === seek && arrow)) return;
      var handled = true;
      switch (ev.key) {
        case " ": togglePlay(); break;
        case "ArrowLeft": if (ev.shiftKey) stepFrame(-1); else seekBy(-1); break;
        case "ArrowRight": if (ev.shiftKey) stepFrame(1); else seekBy(1); break;
        default: handled = false;
      }
      if (handled) { ev.preventDefault(); activity(); }
    });

    syncPlay(); syncTime(); syncVolume(); syncSpeed(); syncFs();
    return { togglePlay: togglePlay, setSpeed: setSpeed, seekTo: seekTo, setQualities: setQualities };
  }

  return { build: build, SPEEDS: SPEEDS };
})();
