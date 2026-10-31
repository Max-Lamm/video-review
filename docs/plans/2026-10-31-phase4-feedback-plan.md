# Phase 4: Feedback vom 2026-10-31 einpflegen (Nachtlauf)

Quelle: Vault `archiv/Feedback review.md`, Backlog auf `wiki/projekte/Video-Review-Kit.md`.
Entscheidungen: Chat mit Max am 2026-10-31 abends.

**Fertig heißt:** Alle Punkte unten sind deployt und von Max in Chrome, Safari und am iPhone abgenommen.
**Zieldatum:** 2026-11-07.

Start: Max schreibt „los“ in der Planungs-Session. Der Lauf ruft zuerst `request_keep_awake` auf. Der Mac bleibt am Strom und aufgeklappt.

Dieser Plan läuft ohne Max. Jede Entscheidung steht hier. Wenn eine Frage auftaucht, die hier nicht beantwortet ist, nimm die einfachste Lösung, die zum Bestand passt, und schreib sie in den Morgenbericht.

## Leitplanken

1. Arbeite auf dem Branch `phase4-feedback`, abgezweigt von `main` (`32cf113`).
2. Ein Commit pro Punkt, Nachricht auf Deutsch wie im Bestand.
3. Kein `./deploy.sh`, kein `ssh`, kein `git push`, kein Merge nach `main`.
4. Keine Änderung in anderen Repos (`transfer`, `maxlamm.de`, `tools/maxlamm-ui`). Dort nur lesen.
5. `server/assets/base.css` nie ändern. Neue Regeln gehören in `style.css`.
6. `server/config.php` nie ändern oder committen.
7. `main` hat 2 Commits, die noch nicht gepusht sind (`994222c`, `32cf113`). Nicht anfassen.
8. Migrationen nur additiv (`ALTER TABLE … ADD COLUMN` mit Default). Bestehende Daten und die `legacy_*`-Tabellen bleiben, wie sie sind.
9. Wenn ein Punkt nach drei Anläufen die Tests nicht besteht: Commits des Punkts mit `git revert` zurücknehmen, Grund im Bericht notieren, mit dem nächsten Punkt weitermachen.
10. Nach jedem Punkt laufen alle drei Testarten (siehe unten). Ein Punkt ist erst fertig, wenn alle grün sind.
11. Der Lauf fragt nichts. Kein `AskUserQuestion`, keine Prozess-Skills, die auf Antworten warten (Brainstorming und ähnliche), kein blockierendes Wrap-up.
12. Streng der Reihe nach. Keine parallelen Sessions, Worktrees oder schreibenden Subagents, denn die Punkte 1 und 3 bis 7 ändern dieselben Dateien (`app.js`, `review.php`, `style.css`).
13. Erster Commit auf `phase4-feedback`: dieser Plan.
14. Nach jedem Punkt den Bericht (siehe unten) fortschreiben und mitcommitten. Oben im Bericht steht immer „Stand: weiter bei Punkt N“. Nach einem Absturz oder einer Kontext-Zusammenfassung geht es dort weiter.
15. Ausnahme zu Leitplanke 4: Am Ende ein Eintrag in `~/Code/BRAIN/log.md`. Sonst nichts im Vault.
16. Testserver mit `run_in_background` starten, nicht mit `&`. Vor jedem Testlauf alte Server auf den Ports 8080 und 8091 beenden (`lsof -ti:8080,8091 | xargs kill`).

## Testlauf (nach jedem Punkt)

```bash
php server/tests/unit.php
```

```bash
rm -rf "$(php -r 'echo sys_get_temp_dir();')/review-smoke"
php -S localhost:8091 server/tests/fake_bunny.php &
REVIEW_CONFIG="$PWD/server/tests/config.test.php" php -S localhost:8080 -t server server/index.php &
ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh
```

Danach `server/tests/e2e.sh` (entsteht in Punkt 0). Server danach immer beenden.

Baseline am 2026-10-31: 164 Unit-Tests, 342 Smoke-Tests, alle grün.

## Punkt 0: Browser-Tests einrichten

Die meisten Punkte sind UI. Ohne Browser-Test lässt sich nachts nichts prüfen.

- `server/tests/e2e.sh` und `server/tests/e2e.js` nach dem Muster von `~/Code/transfer/server/tests/`. Playwright liegt global (`NODE_PATH=$(npm root -g)`), Chromium ist installiert.
- `e2e.sh` erzeugt mit `ffmpeg` einen Testclip (10 s, 25 fps, 640×360, Testbild mit Ton) als HLS in ein Temp-Verzeichnis.
- `bunny_cdn_url()` baut immer `https://<BUNNY_CDN_HOST>/…` (`bunny.php` Zeile 168). Deshalb fängt `e2e.js` alle Anfragen an `https://vz-fake.b-cdn.net/**` mit `page.route()` ab und liefert den Clip aus dem Temp-Verzeichnis. Kein Eingriff in den Produktivcode.
- Geprüft am 2026-10-31: `chromium.launch()` mit `NODE_PATH=$(npm root -g)` läuft (Chromium 156).
- Erster Test: Login, Projekt mit einem Video anlegen, `/r/<slug>` öffnen, Video spielt, Kommentar mit Timecode senden.
- `deploy.sh` schließt `tests/` schon aus. Prüfen, dass das so bleibt.

## Punkt 1: Tippen fokussiert das Textfeld

Heute muss der Kunde erst ins Textfeld klicken.

- Ein `keydown` auf `document` in der Kundensicht: Wenn kein Eingabefeld, kein Dialog und kein Menü den Fokus hat, bekommt `#body` den Fokus. Das Video pausiert, der Timecode friert ein wie beim Tippen im Feld.
- Das erste Zeichen muss im Feld landen. Nicht `preventDefault` auf dem Zeichen, sondern den Fokus vor der Eingabe setzen und das Zeichen bei Bedarf selbst einfügen. Im Test prüfen.
- Ignorieren: Tasten mit Cmd, Ctrl oder Alt, Tasten ohne druckbares Zeichen (`ev.key.length !== 1`), Leertaste (Play/Pause bleibt), Escape.
- Fokus in Name-Feld, Passwortfeld, Download-Menü oder Dialog: nichts tun.
- Bestehende Handler in `app.js` (Zeile 558, 610, 617) nicht brechen.
- Test: Seite laden, ohne Klick „a“ tippen, dann prüfen: Feld hat Fokus, Wert ist „a“, Video ist pausiert, Chip zeigt den Timecode.

## Punkt 2: Kommentatoren-Kreise färben

- Farbe aus dem Namen ableiten (Hash über den normalisierten Namen, kleingeschrieben und getrimmt), damit dieselbe Person auf jedem Gerät dieselbe Farbe hat.
- Palette mit 8 Farben als CSS-Tokens in `style.css`. Farben aus dem Skill `maxlamm-brand` ableiten. Kontrast der Initiale auf der Farbe mindestens 4.5:1.
- Gilt für Kommentarkarten und, wenn vorhanden, die Sprechblase an der Timeline.
- Test: zwei Autoren bekommen verschiedene Klassen, derselbe Autor dieselbe.

## Punkt 3: Versionsauswahl mittig über dem Video

- Die Versionsauswahl steht zentriert direkt über dem Player.
- Bei nur einer Version: kein Auswahlfeld, nur der Datumsstempel aus Punkt 4.
- Am Handy (unter 600 px) bleibt sie zentriert und bricht nicht um.

## Punkt 4: Datumsstempel in der Kundensicht

- Über dem Video, neben der Versionsauswahl: „Version 2 · hochgeladen am 30.10.2026“. Quelle ist `created_at` der Version.
- Beim Wechsel der Version wechselt der Stempel mit.
- Datumsformat deutsch (`TT.MM.JJJJ`), keine Uhrzeit.
- Test: zwei Versionen mit verschiedenen Daten, Wechsel prüfen.

## Punkt 5: Erledigt-Haken nur für den Admin

Entscheidung: nur Admin, auch serverseitig. Das dreht die Entscheidung im Kommentar über `handle_set_done` in `api.php` um. Den Kommentar dort anpassen.

- `POST /api/review/<slug>/comments/<id>/done` verlangt `is_admin()`. Ohne Login: 403 als JSON.
- Der Endpunkt ist dann ein Admin-Schreibzugriff per Cookie und braucht `require_csrf()` (`auth.php` Zeile 77). Das Session-Cookie `mgr_admin` gilt für `/`, `is_admin()` funktioniert also auf Kundenseiten. `views/review.php` gibt `csrf` schon in `BOOT` mit, `app.js` schickt es als `X-CSRF-Token`. Prüfen, dass der Token für den eingeloggten Admin auf der Kundenseite derselbe ist wie im Admin.
- Die bestehenden Smoke-Tests für Erledigt (`smoke.sh` Zeile 482, 483, 586) setzen heute ohne Login. Sie schlagen nach diesem Punkt absichtlich fehl. Umschreiben auf: ohne Login 403, mit Login und CSRF 200, falsche Version weiter 404. Das ist kein Grund für Leitplanke 9.
- Die Kundensicht rendert den Haken nur, wenn der Admin eingeloggt ist. `is_admin()` an die Seite geben, wie es zum Bestand passt.
- Erledigte Kommentare bleiben für Kunden sichtbar als erledigt markiert (z. B. durchgestrichen oder grünes Häkchen ohne Knopf).
- Smoke-Test: Done ohne Login gibt 403, mit Login 200. E2E: Kunde sieht keinen Haken-Knopf, Admin schon.

## Punkt 6: EDL-Knopf in der Kundensicht für den Admin

- Wenn der Admin eingeloggt ist, zeigt `/r/<slug>` einen Knopf „EDL“. Er zeigt auf `/admin/versions/<id>/edl` der gerade gewählten Version.
- Kunden sehen ihn nie. Die Route ist schon durch `require_admin` geschützt, prüfen.
- Test: Knopf nur mit Login sichtbar, Download liefert 200.

## Punkt 7: Player im Homepage-Look mit Playback-Speed

Entscheidung: Look und Speed. Die Logik des Review-Players bleibt.

- Vorbild: `.bunny-controls` in `~/Code/maxlamm.de/assets/js/main.js` (ab Zeile 270) und `assets/css/style.css` (ab Zeile 1234). Nur lesen, Markup und Regeln in dieses Repo übernehmen und anpassen.
- Native `controls` am `<video>` entfernen, eigene Leiste: Play/Pause, Zeit, Fortschritt, Lautstärke, Speed, Vollbild.
- Speed-Menü: 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2. Standard 1. Die Wahl gilt bis zum Neuladen.
- Muss erhalten bleiben: Pause beim Tippen, Kommentar-Marker und Sprechblase an der Timeline, Sprung beim Klick auf eine Kommentarkarte, stille Token-Erneuerung bei 403, `controlslist="nodownload"`-Wirkung (kein Download über das Kontextmenü), Vollbild auf dem iPhone (`webkitEnterFullscreen`).
- Tastatur: Leertaste spielt und pausiert, wenn das Textfeld keinen Fokus hat.
- Test: Speed auf 2 setzen, `video.playbackRate === 2`. Marker sind sichtbar. Klick auf Karte springt.
- Nicht nachts prüfbar: Safari und iPhone. In den Bericht.

## Punkt 8: Download pro Video mit voller Wahl

Entscheidung: volle Wahl pro Video.

- Heute: `effective_download()` in `model.php` (Zeile 78) nutzt `videos.download` ohne Projekt und `no_download` plus `projects.download` mit Projekt.
- Neu für Videos im Projekt: Wert `inherit` (wie Projekt), `off`, `view`, `original`, `both`. Die tatsächlichen Werte-Namen aus dem Bestand übernehmen.
- Migration additiv: neue Spalte `download_override TEXT NOT NULL DEFAULT 'inherit'`. Bestehende Videos mit `no_download = 1` bekommen `off`. `no_download` bleibt in der Tabelle, wird aber nicht mehr gelesen. Die Migration muss zweimal hintereinander ohne Fehler laufen.
- Bearbeiten-Dialog des Videos: Auswahl mit „Wie Projekt (beides)“ als erster Option, der Projektwert steht in Klammern.
- Papierkorb-Wiederherstellen (`model.php` Zeile 341) setzt den neuen Wert passend zurück.
- Verschieben: `download_override` bleibt beim Verschieben zwischen Projekten erhalten (passt zu „Move ohne Neuanwendung“, `66ff91e`). Wenn ein Video aus dem Projekt herausfällt, gilt wie heute `videos.download`. Wenn ein Einzelvideo in ein Projekt kommt, startet es mit `inherit`.
- Migration gegen eine echte Alt-Datenbank testen: Mit dem Code von `main` (`git worktree add /tmp/… main` oder `git stash`) eine Test-DB mit Projekt, Videos und `no_download = 1` anlegen. Dann den neuen Code darauf starten und die Werte prüfen. Eine frische Test-DB beweist nichts über die Live-DB.
- Unit-Tests für alle Kombinationen Projekt × Video. Smoke-Test: Video mit `original` in einem Projekt mit `both` liefert nur den Original-Link.

## Punkt 9: Aktionen als Dropdown im Admin

- Vorbild: Kontextmenü `.ctx` in `~/Code/transfer/server/assets/admin.js` (ab Zeile 382 und 963) und `style.css` (ab Zeile 107). Regeln in die `style.css` dieses Repos übernehmen.
- Pro Zeile und Kachel ein Knopf „⋯“, der ein Menü mit allen Aktionen öffnet. Rechtsklick öffnet dasselbe Menü.
- Die Icon-Buttons in der Auswahlleiste bleiben wie heute.
- Tastatur: Escape schließt, Pfeiltasten wählen, Enter führt aus. Klick daneben schließt.
- Gefährliche Aktionen (Papierkorb) in Rot wie in Transfer.
- E2E: Menü öffnen, „Umbenennen“ oder „Bearbeiten“ führt zum selben Dialog wie bisher.

## Punkt 10: Ansicht aller Links

- Vorbild: `#/links` in Transfer (`views/admin.php` Zeile 25).
- Neuer Bereich im Admin: alle Projekt-Links `/p/<slug>` und Video-Links `/r/<slug>` als Liste. Spalten: Titel, Art (Projekt oder Video), Projekt, Passwort ja/nein, Download, Aufrufe, zuletzt geöffnet, Knopf „Kopieren“.
- Videos im Papierkorb erscheinen nicht.
- Smoke-Test für den API-Endpunkt (nur mit Login). E2E: Liste zeigt die angelegten Links, Kopieren schreibt in die Zwischenablage.

## Punkt 11: Besucher-Count auf dem Video-Thumb

- Die Aufrufe gibt es schon (Summe pro Video). Auf der Kachel im Admin unten rechts als kleines Badge mit Augen-Icon und Zahl.
- Nur im Admin, nie auf der Projektseite für Kunden.
- Bei 0 Aufrufen kein Badge.

## Punkt 12: Entwurf Hochkant-Layout (9:16 und 4:5)

Entscheidung: nur als Entwurf. Max entscheidet morgen.

- Eigener Branch `phase4-hochkant`, abgezweigt vom Stand nach Punkt 11. Nicht in `phase4-feedback`.
- Erkennung über das Seitenverhältnis des Videos (Bunny-Metadaten oder `videoWidth`/`videoHeight`).
- Desktop: Video links mit fester Höhe (Viewport minus Kopf), Kommentare rechts daneben. Handy: wie heute untereinander.
- 16:9 bleibt exakt wie heute. Das prüft ein E2E-Test mit Screenshot-Vergleich der Maße.
- Danach zurück auf `phase4-feedback` wechseln.

## Punkt 13: Videos per Drag & Drop verschieben

Im Umbau vom 2026-10-31 war das ein Nicht-Ziel. Max hat es am Abend freigegeben, als letzten Punkt.

- Eine Video-Kachel oder -Zeile lässt sich auf eine Projekt-Kachel ziehen. Das löst dieselbe Aktion aus wie „Verschieben“ in der Auswahlleiste, inklusive der bestehenden Verschieben-Warnung.
- Der Drop-Handler trennt interne Drags von Dateien: `dataTransfer.types` enthält `Files` nur beim Upload. Ein interner Drag setzt einen eigenen Typ (`application/x-review-video`).
- Upload per Datei-Drop muss unverändert gehen. Das prüft der E2E-Test zuerst.
- Bei Mehrfachauswahl zieht ein Drag alle ausgewählten Videos.
- Wenn das nach drei Anläufen nicht stabil läuft: zurücknehmen (Leitplanke 9).

## Nicht in diesem Lauf

- **Umami:** betrifft alle Tools, braucht ein externes Konto und eine Änderung der Datenschutzerklärung. Eigene Session.

## Morgenbericht

`docs/plans/2026-10-31-phase4-bericht.md` nach jedem Punkt fortschreiben und committen (Leitplanke 14). Am Ende enthält er:

1. Pro Punkt: Status (fertig, zurückgenommen, offen), Commit-Hash, wie geprüft.
2. Entscheidungen, die nachts ohne Max gefallen sind.
3. Was Max von Hand prüfen muss: Safari, iPhone (Touch, Vollbild, Tippen ohne Tastatur), echte Bunny-Wiedergabe, Speed am iPhone.
4. Deploy-Checkliste: `main` mit den 2 alten Commits pushen, `phase4-feedback` nach `main` mergen, `./deploy.sh --dry-run`, `./deploy.sh`, einmal `/admin` aufrufen (Migration Punkt 8), ein Test-Review mit Kunde-Sicht im privaten Fenster.
5. Einen Eintrag in `~/Code/BRAIN/log.md` anhängen (Format wie die bestehenden Einträge). Die Projektseite im Vault nicht ändern.
