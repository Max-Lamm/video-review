# Kundenansicht Player zuerst: Bauplan

> **Für den Ausführenden:** Nutze superpowers:executing-plans, Task für Task. Schritte tragen Checkboxen (`- [ ]`).

**Ziel:** Die Review-Seite zeigt das Video so groß wie möglich, mit Kommentarspalte rechts, Bedienleiste unter dem Video, Timecode-Eingabe und E-Mail-Abfrage.

**Aufbau:** Die Seite wird ein festes `100dvh`-Gitter ohne Seitenscroll. Eine neue Datei `timecode.js` hält Anzeige und Eingabe des Timecodes, damit sie mit `edl.php` übereinstimmt. Die E-Mail kommt als neue Spalte in `comments` und verlässt den Server nur für den Admin.

**Technik:** PHP 8.3, SQLite, Vanilla JS, kein Build-Schritt. Tests: `php server/tests/unit.php`, `server/tests/smoke.sh`, `bash server/tests/e2e.sh` (Playwright, nur Chrome).

**Spec:** `docs/specs/2026-11-06-review-layout-design.md`. Mockup (nur Referenz): `.superpowers/brainstorm/15434-1793964566/content/layout-v2.html`.

## Globale Vorgaben

- Branch `review-layout`. Kein Merge in `main` und kein Deploy vor Task 7 und Max' Freigabe.
- Jeder Task läuft vor dem Commit mit `php server/tests/unit.php`, `./server/tests/smoke.sh` und `bash server/tests/e2e.sh`. Kein Commit mit roten Tests. Ein Task ändert die Tests, die er bricht, im selben Commit.
- CSP ist `script-src 'self'` und `style-src 'self'`. Kein `style="..."` im Markup, keine Inline-Skripte, keine Inline-Handler. Farben und Maße setzt JS per `element.style.setProperty`.
- Kein Google Fonts, keine externen Ressourcen. Schriften nur lokal.
- `base.css` nie ändern. Eigenes steht in `style.css`.
- Alle Texte Deutsch, keine Gedankenstriche (`—`, `–`). Ein normaler Bindestrich ist erlaubt.
- Tool-UI-Regeln aus dem Skill `maxlamm-brand` gelten: ein Primärknopf (`.btn`), `:focus-visible` mit Accent-Ring, mindestens 44 px Touch-Ziele unter `pointer: coarse`, `prefers-reduced-motion` respektieren, kein farbiger Linksrand über 1 px.
- Timecode: Start immer `01:00:00:00`, Non-Drop-Frame, Basis `round(fps)`. Ohne Framerate überall `M:SS`.
- Videofläche bei 1190 x 770 px: mindestens 46 % bei 16:9, 79 % bei 16:9 mit geschlossener Spalte, 25 % bei 9:16.
- Kommentarspalte 320 px. Kopfleiste 44 px. Bedienleiste 44 px. Marker 18 px.
- `localStorage`-Schlüssel: `mgr_name` und `mgr_hide_done` (vorhanden), `mgr_email` und `mgr_side_closed` (neu).

## Review Focus

Diese Fälle nennt die Spec nicht ausdrücklich. Jeder hat einen Test im Task in Klammern.

1. Video ohne Framerate: Anzeige `M:SS`, die Eingabe lehnt einen Frames-Teil ab (Task 1, 3).
2. Material mit 23,976 fps: JS-Anzeige und EDL-Marker nennen denselben Timecode (Task 1).
3. Kunde mit gespeichertem `mgr_name`, aber ohne `mgr_email`: Das Popup erscheint einmal mit vorausgefülltem Namen. Esc oder × schließt es und der Kommentartext bleibt (Task 5).
4. Lostippen bei geschlossener Spalte: Die Spalte öffnet sich, das erste Zeichen steht im Textfeld, das Video pausiert, die Stelle friert ein (Task 4).
5. Tippen im Timecode-Feld startet keinen Kommentar, und Enter dort sendet nichts (Task 3).

## Dateien

| Datei | Aufgabe |
|---|---|
| `server/assets/timecode.js` (neu) | `window.ReviewTime`: Sekunden zu Timecode und zurück |
| `server/views/layout_head.php`, `layout_foot.php` | Flag `$bareLayout`: weder Kopfleiste noch Footer |
| `server/views/review.php` | neues Markup: Kopfleiste, Bühne, Leiste, Spalte, Popup |
| `server/assets/style.css` | Gitter, Kopfleiste, Leiste, Spalte, Popup, Handy. Hochkant-CSS fällt weg |
| `server/assets/player.js` | Bedienleiste unter dem Video, Timecode-Feld, Vollbild-Ziel |
| `server/assets/app.js` | Spalte ein/aus, Burger, Chip, Popup, Marker, Hochkant-Code fällt weg |
| `server/migrate.php`, `model.php`, `api.php` | Spalte `comments.email`, Prüfung, Ausgabe nur für Admin |
| `server/tests/e2e.js`, `smoke.sh`, `unit.php` | siehe jeweils im Task |

---

### Task 1: Timecode-Funktionen

**Dateien:**
- Neu: `server/assets/timecode.js`
- Ändern: `server/views/review.php` (Skript vor `player.js` laden, `fps` ins `boot`-JSON), `server/tests/e2e.js` (`readyVersion` bekommt `opts.fps`, Standard 25)
- Test: `server/tests/e2e.js` (neuer Block „Timecode“)

**Schnittstellen:**
- Liefert: `window.ReviewTime.format(t: number, fps: number | null): string`
- Liefert: `window.ReviewTime.parse(input: string, fps: number | null, duration: number): number | null`
- Liefert: `BOOT.fps: number | null` in `app.js`

- [ ] **Schritt 1: Test schreiben.** Ein Video mit 25 und eines mit 23,976 fps anlegen, je zwei Kommentare mit `t = 5.48` und `t = 7.0` posten. Admin-EDL von `/admin/versions/<id>/edl` holen. Für jeden Kommentar prüfen: `ReviewTime.format(t, fps)` (per `page.evaluate`) kommt als Marker-Timecode in der EDL vor. Weitere Prüfungen:
  - `format(0, 25) === '01:00:00:00'`, `format(7, 25) === '01:00:07:00'`
  - `format(7, null) === '0:07'`, `format(3725, null) === '1:02:05'`
  - `parse('01:00:07:12', 25, 60)` ergibt `7.48`
  - `parse('0:31', 25, 60) === 31`, `parse('12', 25, 60) === 12`
  - `parse('01:00:07:12', null, 60) === null`
  - `parse('00:59:00:00', 25, 60) === null` (vor dem Start), `parse('99:00', 25, 60) === null` (nach dem Ende), `parse('01:00:07:25', 25, 60) === null` (Frame-Teil gleich oder größer als die Basis), `parse('abc', 25, 60) === null`
- [ ] **Schritt 2: Test laufen lassen.** `E2E_ONLY=Timecode bash server/tests/e2e.sh`. Erwartet: FAIL, `ReviewTime` fehlt.
- [ ] **Schritt 3: `timecode.js` bauen.** Die Rechnung spiegelt `edl.php`: `frames = Math.round(t * fps)`, `base = Math.round(fps)`, Start `3600 * base` Frames, Stunde modulo 24. Nicht `t * base` rechnen, sonst läuft 23,976 auseinander. `parse` ist die genaue Umkehrung und zieht den Start wieder ab. Die Kurzformen `M:SS` und `S` zählen ab Videostart. Ergebnis immer auf die Zeit eines vollen Frames runden, wenn `fps` gesetzt ist.
- [ ] **Schritt 4: Test laufen lassen.** Erwartet: PASS. Danach alle drei Suiten.
- [ ] **Schritt 5: Commit.** `git add server/assets/timecode.js server/views/review.php server/tests/e2e.js && git commit -m "Timecode-Funktionen, passend zur EDL"`

---

### Task 2: Seitengerüst

**Dateien:**
- Ändern: `server/index.php` (Review-Route übergibt `'bareLayout' => true`), `server/views/layout_head.php`, `server/views/layout_foot.php`, `server/views/review.php`, `server/assets/style.css`, `server/assets/app.js`, `server/tests/e2e.js`
- Test: `server/tests/e2e.js`

**Schnittstellen:**
- Liefert: Markup mit den IDs `#review-top` (Kopfleiste), `#stage` (Videofläche), `#bar` (Leiste unter dem Video), `#side` (Spalte), `#side-toggle`, `#burger`, `#menu`. Die Klasse `is-side-closed` am Element `.review` blendet die Spalte aus.
- Liefert: `setSide(open: boolean): void` in `app.js`, speichert `mgr_side_closed`.
- Erwartet: `$bareLayout` (bool) in beiden Layout-Dateien.

Hinweis: `layout_head.php` berechnet `$withFooter` aus `$brandLink` und ignoriert, was die Route übergibt. Beide Layout-Dateien müssen `$bareLayout` selbst prüfen.

- [ ] **Schritt 1: Alte Tests ersetzen.** Die Prüfungen zur Versionsauswahl über dem Video (`e2e.js` ab Zeile 222) und den Hochkant-Block (ab Zeile 591) löschen. Neue Tests dafür:
  - Bei 1190 x 770 hat `document.documentElement.scrollHeight <= 770`, nur `#comments` scrollt.
  - Videofläche (`#stage video`, Boxfläche) erfüllt die Messlatte bei 16:9, 9:16 und bei geschlossener Spalte.
  - Auf der Review-Seite gibt es kein `footer.site-footer` und keine `header.topbar`, auf `/admin` und `/p/<slug>` bleiben beide.
  - `#menu` enthält die Links zu maxlamm.de, Impressum, Datenschutz und AGB mit denselben Zielen wie `footer.php`.
  - Version: Bei einer Version steht ein Label, bei mehreren `#version-select` in `#review-top`, und `?v=1` wählt die alte Version.
  - Spalte ausblenden: Nach Klick auf `#side-toggle` ist `#side` unsichtbar und der Zustand bleibt nach Neuladen.
- [ ] **Schritt 2: Tests laufen lassen.** Erwartet: FAIL.
- [ ] **Schritt 3: Umbauen.**
  - `review.php`: neues Markup nach der Spec, alter Titelblock und `.review__bar` entfallen. Das Textfeld wandert unten in `#side`. `#author` und `#as` bleiben in diesem Task wie sie sind.
  - `layout_head.php`, `layout_foot.php`: bei `$bareLayout` weder `.topbar` noch Footer.
  - `style.css`: Gitter mit `grid-template-columns: minmax(0, 1fr) 320px`. Das `<video>` füllt die Bühne mit `object-fit: contain`. Hochkant-Regeln (`.is-portrait`, `.review-grid__main`-Breite) löschen.
  - `app.js`: `placeComposer()` und `applyRatio()`-Hochkant-Zweig löschen. `applyRatio()` setzt nur noch `--ratio`. Burger-Menü mit Schließen per Außenklick und Esc.
- [ ] **Schritt 3a: Prüfen.** Alle drei Suiten. Erwartet: PASS.
- [ ] **Schritt 4: Commit.** `git add -A server && git commit -m "Review: Seitengerüst mit fester Höhe, Kopfleiste, Spalte, Burger-Menü"`

---

### Task 3: Bedienleiste unter dem Video

**Dateien:**
- Ändern: `server/assets/player.js`, `server/assets/app.js`, `server/assets/style.css`, `server/views/review.php`, `server/tests/e2e.js`
- Test: `server/tests/e2e.js`

**Schnittstellen:**
- Erwartet: `ReviewTime.format`, `ReviewTime.parse`, `BOOT.fps` (Task 1), `#bar` und `#stage` (Task 2).
- Liefert: `ReviewControls.build(video: HTMLVideoElement, opts: { stage: HTMLElement, bar: HTMLElement, markers: HTMLElement, fsTarget: HTMLElement, fps: number | null }): { togglePlay(): void, setSpeed(r: number): void, seekTo(t: number): void }`
- Liefert: Eingabefeld `#tc`.

- [ ] **Schritt 1: Tests schreiben.**
  - `#bar` liegt unter dem Video und überlagert es nicht (`bar.y >= video.y + video.height`) außer im Vollbild.
  - Reihenfolge in `#bar`: Seek-Zeile, `#markers`, Bedienzeile.
  - Marker stehen bündig zur Position: Für einen Kommentar bei `t` liegt die Mitte des Markers höchstens 2 px neben `seek.left + seek.width * t / duration`.
  - `#tc` zeigt beim Laden `01:00:00:00`.
  - Eingabe `01:00:03:00` plus Enter: `video.currentTime` ist 3, `video.paused` ist wahr, kein Autoplay.
  - Eingabe `0:31`, `12`: springt. Eingabe `abc`, Position hinter dem Ende: Klasse `bad`, kein Sprung.
  - Esc im Feld stellt den alten Wert wieder her.
  - Ohne Framerate (zweites Video mit `framerate: 0`): `#tc` zeigt `0:00`, `01:00:03:00` wird abgelehnt.
  - Review Focus 5: `page.fill('#tc', ...)` startet keinen Kommentar, `#body` bleibt leer, Enter im Feld legt keinen Kommentar an.
  - Der große Play-Knopf `#bigplay` ist vor dem ersten Start sichtbar und nach dem ersten Pausieren nicht.
  - Vollbild: `fsTarget` ist die linke Spalte. Außerhalb des Vollbilds blendet die Leiste nie aus (kein `pc-idle`).
- [ ] **Schritt 2: Tests laufen lassen.** Erwartet: FAIL.
- [ ] **Schritt 3: Umbauen.**
  - `player.js`: Die bisherige Zeile `pc__row` wird in zwei Zeilen geteilt, Seek oben über volle Breite, Bedienzeile dreiteilig (links Play, Tempo, Ton mit Lautstärke, Mitte `#tc`, rechts Vollbild). `pc__time` mit Gesamtlänge entfällt. `build()` setzt `opts.markers` zwischen die beiden Zeilen.
  - Das Timecode-Feld pausiert bei Fokus, markiert den Inhalt, hält die Anzeige an und nutzt `ReviewTime.parse` bei Enter. Der Fokus verlässt das Feld nach gültiger Eingabe.
  - Anzeige während der Wiedergabe über `requestVideoFrameCallback`, wenn vorhanden, sonst `timeupdate` (Baumeister entscheidet).
  - Ausblenden nach 2,5 s nur, wenn `document.fullscreenElement === opts.fsTarget`.
  - Das Bild zeigt `#bigplay` bis zum ersten `play`-Ereignis.
  - `app.js`: `renderMarkers()` hängt Marker an `#markers` in `#bar`. Marker werden Kreise mit Initiale und Personenfarbe aus `avatarColors()`. Erledigte Marker sind transparent.
- [ ] **Schritt 4: Alle drei Suiten.** Erwartet: PASS.
- [ ] **Schritt 5: Commit.** `git add -A server && git commit -m "Review: Bedienleiste unter dem Video, Timecode-Eingabe, Marker an der Timeline"`

---

### Task 4: Textfeld, Chip und Timecode in Kommentaren

**Dateien:**
- Ändern: `server/assets/app.js`, `server/assets/style.css`, `server/tests/e2e.js`
- Test: `server/tests/e2e.js`

**Schnittstellen:**
- Erwartet: `ReviewTime.format`, `BOOT.fps`, `setSide(open)` (Task 2).
- Liefert: `setComposerTime(t: number | null): void`. Mit `fps` speichert sie `Math.round(t * fps) / fps`, ohne `fps` `Math.round(t * 1000) / 1000`. Das alte `Math.floor` entfällt.

- [ ] **Schritt 1: Tests anpassen und schreiben.**
  - Alle Prüfungen auf `bei 0:00` (Zeilen um 161 und 344) und `#chip` auf das neue Format umstellen.
  - Der Chip `#chip` ist ab dem Laden sichtbar und läuft mit der Position mit.
  - Der erste Tastendruck im Textfeld pausiert das Video und friert den Chip ein (Klasse `is-frozen`). Danach ändert sich der Chip nicht mehr, auch wenn die Position springt.
  - × im Chip macht daraus einen allgemeinen Kommentar (Text „Allgemein“, `t` ist `null` im POST).
  - Ein gesendeter Kommentar trägt framegenau `t`: Bei `fps` 25 ist `t * 25` ganzzahlig (Abweichung kleiner als `1e-6`).
  - Kommentarkarten und Sprechblase zeigen den neuen Timecode.
  - Review Focus 4: Bei geschlossener Spalte tippt der Kunde `x` ohne Fokus auf einem Feld. Danach ist die Spalte offen, `#body` hat den Wert `x`, das Video ist pausiert, der Chip ist eingefroren.
  - Ein Klick auf einen Marker öffnet die geschlossene Spalte nicht.
  - Nach dem Senden läuft die Wiedergabe weiter, wenn sie vorher lief (bestehender Test bleibt grün).
- [ ] **Schritt 2: Tests laufen lassen.** Erwartet: FAIL.
- [ ] **Schritt 3: Umbauen.** `initTypeToComment()` ruft bei geschlossener Spalte `setSide(true)` vor dem Fokus. Die Kommentar-Chips und `showBubble()` nutzen `ReviewTime.format(c.t, BOOT.fps)`. Die Zeile unter dem Textfeld zeigt Chip, `als <Name>`, Status und den Knopf „Senden“.
- [ ] **Schritt 4: Alle drei Suiten.** Erwartet: PASS.
- [ ] **Schritt 5: Commit.** `git add -A server && git commit -m "Review: Zeit-Chip läuft mit, framegenaue Stelle, Timecode in Kommentaren"`

---

### Task 5: E-Mail von der Datenbank bis zum Popup

Ein Task, weil der Server die E-Mail erst verlangen darf, wenn das Popup sie schickt. Sonst ist die Suite rot.

**Dateien:**
- Ändern: `server/migrate.php`, `server/model.php`, `server/api.php`, `server/admin.php` (EDL-Aufruf bleibt ohne E-Mail), `server/views/review.php`, `server/assets/app.js`, `server/assets/style.css`
- Tests: `server/tests/unit.php`, `server/tests/smoke.sh` (Zeilen um 99, 495, 496, 497, 609), `server/tests/e2e.js` (`addComment`, Zeilen um 136, 171 bis 173)

**Schnittstellen:**
- Liefert: `db_add_comment_email(SQLite3 $conn): void` in `migrate.php`, nach dem Muster von `db_add_download_override()`. Wird nach dieser Funktion im Schema-Aufbau aufgerufen.
- Liefert: `version_comments(int $versionId, bool $withEmail = false): array`. Nur bei `$withEmail` steht `email` in jeder Zeile. `handle_get_review` in `api.php` übergibt `is_admin()`. Das Modell ruft `is_admin()` nicht selbst auf.
- Liefert: `POST /api/review/<slug>/comments` verlangt `email`. Ungültig oder fehlend: 422, Meldung „E-Mail fehlt oder ist ungültig“. Die Antwort enthält keine E-Mail.
- Liefert: Popup `#who` mit den Feldern `#who-name`, `#who-email`, Fehlerzeile `#who-error` und Knopf `#who-save`. Funktion `askWho(mode: 'send' | 'edit'): Promise<{ name: string, email: string } | null>` in `app.js`. `null` heißt abgebrochen.

- [ ] **Schritt 1: Tests schreiben.**
  - `unit.php`: Die Migration legt `comments.email` an, läuft ein zweites Mal ohne Fehler, und alte Zeilen haben `NULL`. `version_comments($id)` enthält kein Feld `email`, `version_comments($id, true)` enthält es.
  - `smoke.sh`: Alle Kommentar-POSTs, die 201 erwarten, bekommen `"email":"kunde@example.com"`. Neu: ohne `email` und mit `kunde@kein` je 422. Die E-Mail steht in der Antwort auf das Anlegen nicht.
  - `e2e.js`: `addComment(ctx, slug, author, t, body, email = 'kunde@example.com')`. Neu:
    - Der Kunde sieht in `GET /api/review/<slug>` keine E-Mail, der Admin sieht sie. Das Wort `kunde@example.com` kommt in der Kundenantwort nicht vor.
    - Senden ohne gespeicherte Daten öffnet `#who`, die E-Mail `max@kein` zeigt `#who-error` und schickt nichts. Ein gültiger Wert sendet den Kommentar direkt aus dem Popup.
    - Review Focus 3: Mit `mgr_name` im `localStorage`, aber ohne `mgr_email`, erscheint das Popup beim Senden mit vorausgefülltem Namen. Esc schließt es, der Text in `#body` bleibt. Nach einem erfolgreichen Senden erscheint das Popup nicht mehr.
    - Aus dem Burger-Menü heißt der Knopf „Speichern“ und sendet nichts. Eine Änderung gilt nur für neue Kommentare.
    - Als Admin ist der Autorenname ein `mailto:`-Link, für den Kunden nicht. Die EDL enthält keine E-Mail.
    - `#author` und `#as-edit` gibt es nicht mehr.
- [ ] **Schritt 2: Tests laufen lassen.** Erwartet: FAIL.
- [ ] **Schritt 3: Umbauen.**
  - Server: Migration, Prüfung mit `filter_var($email, FILTER_VALIDATE_EMAIL)` und höchstens 254 Zeichen, Spalte in `INSERT`, Ausgabe nach `$withEmail`.
  - Client: Popup nach dem Mockup. Es ist ein `div` mit `role="dialog"` und Fokus auf dem ersten leeren Feld. Hinweistext: „Der Name steht an deinen Kommentaren. Die E-Mail sieht nur Max.“ mit Link zum Datenschutz. Die Browser-Prüfung ist grob, die Server-Prüfung entscheidet. `submitComment()` ruft `askWho('send')`, wenn `mgr_name` oder `mgr_email` fehlt. `mgr_email` liegt neben `mgr_name`. Das Burger-Menü zeigt „Du kommentierst als …“ und „Name und E-Mail ändern“.
  - Alle `style="..."`-Attribute aus dem Mockup durch Klassen ersetzen (CSP).
- [ ] **Schritt 4: Alle drei Suiten.** Erwartet: PASS.
- [ ] **Schritt 5: Commit.** `git add -A server && git commit -m "Review: E-Mail pro Kommentar, Popup, Ausgabe nur für den Admin"`

---

### Task 6: Handy

**Dateien:**
- Ändern: `server/assets/style.css`, `server/assets/app.js` (nur bei Bedarf), `server/tests/e2e.js`
- Test: `server/tests/e2e.js`

**Schnittstellen:** keine neuen. Gilt unter 760 px Breite.

- [ ] **Schritt 1: Tests schreiben.** Kontext mit `viewport 375 x 800`, `hasTouch: true`, `isMobile: true`.
  - Kein seitliches Scrollen (`scrollWidth <= 375`).
  - Das Textfeld `#body` liegt vollständig im Fenster.
  - Die Videohöhe ist höchstens `42dvh`.
  - Reihenfolge: Kopfleiste, Video, Leiste, Filter, Liste, Textfeld. Das Textfeld ist unten fest.
  - In der Kopfleiste gibt es Videoname, Version, Download-Symbol, Burger. Logo, Zurück-Link und Datum sind verborgen, der Zurück-Link steht im Menü. `#side-toggle` und die Lautstärke sind verborgen.
  - Knöpfe und Felder sind mindestens 44 px hoch.
  - Das Popup passt ins Fenster, die Felder haben `autocomplete` für Name und E-Mail.
- [ ] **Schritt 2: Tests laufen lassen.** Erwartet: FAIL.
- [ ] **Schritt 3: Umbauen.** Reines CSS plus Schalter für den Zurück-Link im Menü. Videohöhe `min(100vw / var(--ratio), 42dvh)`.
- [ ] **Schritt 4: Alle drei Suiten.** Erwartet: PASS.
- [ ] **Schritt 5: Commit.** `git add -A server && git commit -m "Review: Handy-Layout"`

**Risiko:** Die iOS-Tastatur verkleinert `100dvh` nicht. Wenn das Textfeld am echten iPhone verdeckt wird, führt `visualViewport` die Höhe nach. Das lässt sich nur am Gerät prüfen und steht in Task 7.

---

### Task 7: Bericht und Übergabe

**Dateien:**
- Neu: `docs/plans/2026-11-06-review-layout-bericht.md`
- Ändern: `README.md` (Abschnitt zur Kundenansicht und zum Tastaturverhalten, falls er das alte Layout beschreibt)

- [ ] **Schritt 1: Alle drei Suiten und Sichtprüfung.** `E2E_SHOTS=<Ordner> bash server/tests/e2e.sh`. Die Bildschirmfotos für 16:9, 9:16, geschlossene Spalte, Popup und Handy prüfen und mit dem Mockup vergleichen.
- [ ] **Schritt 2: Bericht schreiben.** Er enthält:
  - was gebaut ist und was von der Spec abweicht
  - die Deploy-Checkliste: Backup der Datenbank (`review-data/review-bunny.sqlite.vor-layout-<Datum>`), `./deploy.sh`, einmal `/admin` aufrufen, damit die Migration läuft
  - den Entwurf für den Abschnitt zur E-Mail-Erhebung in der Datenschutzerklärung auf maxlamm.de (Zweck: Zuordnung von Rückfragen, Empfänger: nur der Betreiber, Speicherdauer wie der Kommentar, Löschung mit dem Review). Die rechtliche Bewertung bleibt bei Max.
  - die Liste für die Handabnahme: Safari am Mac, iPhone (auch Tastatur und 9:16), ein per Timecode angesprungener Frame gegen den EDL-Marker in Resolve (höchstens 1 Frame Abweichung)
- [ ] **Schritt 3: Commit.** `git add docs README.md && git commit -m "Bericht und Deploy-Checkliste zum Review-Layout"`
- [ ] **Schritt 4: Stopp.** Kein Merge, kein Deploy. Max prüft den Bericht, gibt den Datenschutztext frei und nimmt am Gerät ab.
