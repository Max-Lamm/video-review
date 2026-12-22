# Resolve-Anbindung Stufe 2: Erledigt-Status zurück an Review

Stand: 2026-12-22. Tasks 1 bis 5 sind fertig. Offen: Task 6 (Deploy) und die Handabnahme.
Baut auf `docs/specs/2026-12-10-resolve-anbindung-design.md` auf. Die Begriffe dort gelten weiter.

**Fertig heißt:** Max färbt einen Review-Marker in Resolve grün und klickt „Abgleichen“. Der Kommentar steht danach in Review auf erledigt, der Kunde sieht das unter seinem Link. Rot öffnet den Kommentar wieder. Geprüft an einer echten Timeline mit eigenen Markern und mit zwei Kommentaren auf einem Frame.

**Zieldatum:** 2026-12-22.

## Ablauf für Max

1. Marker holen wie bisher.
2. Korrektur umsetzen, den Marker auf Grün stellen.
3. Das Skript „Review Marker holen“ öffnen. Das Fenster zeigt vor dem Senden, was sich ändert: „3 Kommentare werden erledigt, 1 wird wieder offen.“
4. „Abgleichen“ klicken. Das Skript sendet zuerst den Status und holt dann die Marker neu.

Ein drittes Skript entsteht nicht. Der Knopf „Marker setzen“ heißt künftig „Abgleichen“.

## Warum erst senden, dann holen

`apply_markers()` löscht heute alle Review-Marker und setzt sie nach dem Stand auf dem Server neu. Ein grüner Marker, den Review noch nicht kennt, wird dabei wieder rot. Holen ohne Senden darf es deshalb nicht mehr geben. Scheitert das Senden, bricht das Skript ab, bevor es einen Marker löscht.

## Regeln

| Marker in Resolve | Wirkung in Review |
|---|---|
| beim Holen rot, jetzt grün | alle Kommentare des Markers erledigt |
| beim Holen grün, jetzt rot | alle Kommentare des Markers wieder offen |
| Farbe wie beim Holen | nichts, Review gewinnt |
| andere Farbe (z. B. Blau) | nichts, das Fenster nennt die Anzahl |
| gelöscht | nichts, der Marker kommt beim Abgleich wieder |
| ohne `customData` mit `review:` | gehört Max, das Skript fasst ihn nicht an |

- Das Skript sendet nur Änderungen seit dem letzten Holen. Ein Haken aus dem Browser wird so nicht von einem alten Marker überschrieben.
- Mehrere Kommentare auf einem Frame teilen sich einen Marker. Einzeln abhaken geht dort nur im Browser.
- Ein Kommentar, der nach dem Holen auf demselben Frame dazukam, bleibt offen. Der Marker kennt seine Id nicht.
- Kommentare ohne Timecode haben keinen Marker und bleiben im Browser.

## Technik

### Marker merkt sich Kommentare und Farbe

`customData` ist heute `review:<version_id>`. Neu: `review:<version_id>:<r|g>:<id>,<id>`, z. B. `review:7:r:41,42`. `r` und `g` stehen für die Farbe beim Holen.

- Die Daten liegen im Resolve-Projekt. Sie bleiben beim Duplizieren der Timeline voraussichtlich erhalten (Task 1 prüft das).
- Der Anfang `review:` bleibt, `is_review_marker()` ändert sich nicht.
- Marker im alten Format haben keine Ids. Sind sie nicht mehr in der Farbe, die Review erwartet, lässt sich das nicht zuordnen. Das Fenster warnt vor dem ersten Abgleich, dass Farbänderungen an alten Markern verloren gehen.

### Endpunkt

`POST /admin/versions/<id>/comments/done` mit `require_admin()` und `require_csrf()` (das Token erfüllt beide).

```json
{"changes": [{"id": 41, "done": true}, {"id": 42, "done": true}]}
```

Antwort: `{"ok": true, "updated": [41, 42], "missing": []}`

- Eine Transaktion, `WHERE id = :id AND version_id = :vid`. Eine Id aus einer anderen Version landet in `missing`.
- 422 bei leerer Liste, mehr als 500 Einträgen, einer Id, die keine positive Ganzzahl ist, oder `done`, das kein Boolean ist.
- Ein gelöschter Kommentar steht in `missing` und bricht nichts ab.
- Keine Migration, die Spalte `comments.done` gibt es schon. Die Kundenseite fragt alle 15 Sekunden nach und braucht keine Änderung.

### Version aus dem Marker, nicht aus der Auswahl

Auf der Timeline liegen oft noch Marker von v1, während im Fenster schon v2 gewählt ist. Das Skript sendet deshalb an die Version aus `customData`, gruppiert nach Version. Danach holt es die gewählte Version.

### Fehler

- Netzfehler, 401, 429, 5xx: Abbruch, alle Marker bleiben stehen, die Meldung nennt den Grund.
- 404 auf die Version (gelöscht): Diese Änderungen verfallen, das Fenster nennt sie, der Abgleich läuft weiter.
- Nach dem Senden schreibt das Skript die neue Farbe per `UpdateMarkerCustomData` in den Marker. Scheitert danach das Holen, stimmt der Stand trotzdem.

## Tasks

Branch `resolve-rueckkanal`. Ein Task ist fertig, wenn seine Tests grün sind.

### Task 1: Annahmen in Resolve prüfen (vor allem Code)

- [x] Testmarker mit `customData` im neuen Format und 50 Ids setzen, zurücklesen: kommt der Text ungekürzt zurück?
- [x] Farbe in der Oberfläche von Rot auf Grün stellen: bleibt `customData` stehen, meldet `GetMarkers()` „Green“?
- [x] Marker in der Oberfläche verschieben und Timeline duplizieren: bleibt `customData` stehen?
- [x] (nicht eingetreten) Geht `customData` beim Umfärben verloren, stoppt der Plan hier. Ersatzweg: Zuordnung lokal in `links.json` über Timeline-Id, Frame und Name.

### Task 2: Server

- [x] `model.php`: `set_comments_done(int $versionId, array $changes): array`.
- [x] `admin.php`: `handle_set_comments_done()` mit den Prüfungen oben. `index.php`: Route.
- [x] Unit: erledigt, wieder offen, fremde Version, gelöschte Id, doppelter Aufruf ohne Wirkung.
- [x] Smoke: mit Token 200, ohne Token 401, mit Session ohne CSRF 401, leere Liste 422.

### Task 3: Rechnung in `review_core.py`

- [x] `group_markers()` schreibt das neue `customData`.
- [x] `parse_custom_data(text)`: neues Format, altes Format, unlesbar.
- [x] `status_changes(markers)`: Änderungen pro Version, dazu Anzahl anderer Farben und alter Marker. Ohne Netz.
- [x] Tests zu jeder Zeile der Regeltabelle, zu zwei Kommentaren auf einem Frame und zu Markern aus zwei Versionen.

### Task 4: Client und Skript

- [x] `review_api.py`: `set_comments_done(version_id, changes)`.
- [x] Ablauf „senden, `customData` anpassen, holen“ als Funktion in `review_core.py`, damit ein Fake-Client ihn testen kann.
- [x] Test: Der Fake-Client wirft einen Fehler, danach sind alle Marker unverändert.
- [x] `Review Marker holen.py`: Vorschau beim Öffnen, Knopf „Abgleichen“, Ergebnis im Fenster.

### Task 5: Doku und Tests

- [x] README, Abschnitt Resolve-Anbindung: Regeln und Ablauf. CLAUDE.md: Ergebnisse aus Task 1.
- [x] Alle Tests: `unit.php`, `smoke.sh`, `e2e.sh`, Python mit 3.13 und ResolvePython 3.14. Zwei Smoke-Fehler sind bekannt („trash_days“, „Projektseite ohne Skript“), weitere sind neu.

### Task 6: Deploy (nur auf Max' Wort)

- [ ] DB-Backup auf dem Server, dann Merge in `main` und `./deploy.sh`.
- [ ] Erst danach `resolve/install.sh`. Das neue Skript braucht den neuen Endpunkt.
- [ ] Mit einem Testprojekt prüfen, nicht mit einem Kunden-Review. Danach das Testprojekt in den Papierkorb.

## Handabnahme durch Max

- Marker umfärben und abgleichen. Achte darauf, dass die Vorschau die richtige Anzahl nennt.
- Review im Browser öffnen. Achte darauf, dass genau diese Kommentare erledigt sind.
- Eigene Marker auf derselben Timeline. Achte darauf, dass keiner fehlt.
- WLAN aus, dann abgleichen. Achte darauf, dass die grünen Marker grün bleiben.

## Nicht-Ziele

- Automatischer Abgleich im Hintergrund.
- Kommentare in Resolve schreiben, beantworten oder löschen.
- Einzelne Kommentare eines gemeinsamen Markers in Resolve abhaken.

## Entscheidungen (Max, 2026-12-22)

1. Grün ist das Signal für „erledigt“. Ein gelöschter Marker ändert nichts.
2. „Review hochladen“ sendet in dieser Stufe keinen Status.

## Ergebnis

- `customData` übersteht Umfärben und Verschieben in der Oberfläche und das Duplizieren der Timeline (Resolve 21.2.2, 360 Zeichen).
- Durchlauf auf einer echten Timeline gegen einen lokalen Server: holen, umfärben, Server weg, abgleichen, wieder öffnen. Eigene Marker blieben stehen. Das Umfärben lief dabei per Skript.
- Der Dialog lief nur mit einer Attrappe des UIManagers. Das echte Fenster gehört zur Handabnahme.
- Tests: `unit.php` 237, `smoke.sh` 401 (plus die 2 bekannten Fehler), `e2e.sh` 384, Python 76 (System-Python und ResolvePython).
- Ein 404 vom Server gilt nur dann als „Version gelöscht“, wenn auch die Kommentare der Version 404 liefern. Sonst bricht der Abgleich ab. So löscht ein alter Server ohne den Endpunkt keine Marker.
