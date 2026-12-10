# Resolve-Anbindung: Design

Stand: 2026-12-10, im Chat mit Max abgestimmt (Weg 1 von 3).

**Fertig heißt:** Max rendert die erste Preview eines neuen Jobs aus Resolve und legt dabei im selben Dialog ein neues Projekt in Review an. Danach rendert er eine Timeline als neue Version eines bestehenden Videos. Der Kunde sieht die Version unter dem bekannten Link. Ein zweites Skript setzt die Kommentare als Marker auf die Timeline, jeden am richtigen Frame. Geprüft mit 25 fps, mit 23,976 fps und mit einer Timeline, die nicht bei 01:00:00:00 startet.

**Zieldatum:** offen, Max setzt es.

## Warum

Früher bot Resolve über Frame.io einen Upload direkt aus dem Deliver-Fenster an: rendern in einen Temp-Ordner, das Frame.io-Projekt als Ziel wählen, fertig. Heute läuft der Weg zu Review über den Finder: rendern, Admin öffnen, Datei ziehen, warten. Die Kommentare kommen über den EDL-Export zurück, mit Handarbeit beim Start-Timecode.

Resolve lässt keine fremden Dienste in die Liste „Upload to“ (Preferences → Internet Accounts ist fest eingebaut). Die Scripting API kann aber rendern, den Render-Status abfragen und Marker setzen. Ein Skript im Menü *Workspace → Scripts* deckt damit denselben Ablauf ab.

## Ziele

1. Skript „Review hochladen“: Render-Preset wählen, Ziel in Review wählen, rendern, hochladen, Temp-Datei löschen. Das Ziel ist eine neue Version, ein neues Video in einem bestehenden Projekt, ein neues Video in einem neuen Projekt oder ein Einzelnes Video.
2. Skript „Review Marker holen“: Kommentare einer Version als Marker auf die aktuelle Timeline setzen.
3. Framerate und Start-Timecode kommen aus Resolve. Das Problem mit 23,976 und mit dem Timeline-Start fällt damit weg.
4. Review bekommt einen Zugang per API-Token, ohne Session, CSRF und TOTP.

## Nicht-Ziele

- Erledigt-Status von Resolve zurück zu Review. Das ist Stufe 2 und bekommt eine eigene Spec.
- Workflow-Integration-Panel (Electron). Das ist Weg 2 und nutzt später dieselbe API.
- Upload während des Renderns. Der Upload fängt erst nach dem Rendern an.
- Projekte aus Resolve bearbeiten, umbenennen oder löschen. Das Skript legt nur neue Projekte an.
- Windows und Linux.

## Anti-Ziele

Diese Punkte machen die Anbindung zum Fehlschlag, auch wenn alles andere läuft:

- Das Skript löscht oder ändert Marker, die Max selbst gesetzt hat.
- Ein Upload landet ohne sichtbare Bestätigung in einem anderen Video als gedacht.
- Das Skript löscht die gerenderte Datei, bevor Review den Upload bestätigt hat.
- Das Token steht im Repo, in einer Log-Datei oder im Klartext in der Datenbank.

## Begriffe

Die Begriffe aus der Spec „Projekte und Versionen“ gelten weiter (Projekt, Video, Version, Einzelnes Video). Neu:

| Begriff | Bedeutung |
|---|---|
| **Token** | Ein geheimer Schlüssel, mit dem das Skript die Admin-API ohne Login nutzt. |
| **Verknüpfung** | Die Zuordnung einer Resolve-Timeline zu einem Video in Review. Das Skript speichert sie lokal. |
| **Render-Start** | Der Timecode des ersten gerenderten Frames. Ohne In/Out ist das der Start der Timeline. |

## Server

### Token

- Neue Tabelle `api_tokens`: `id`, `name`, `token_hash` (SHA-256, hex), `created_at`, `last_used_at`, `revoked_at`.
- Ein Token ist 32 zufällige Bytes, hex-kodiert, mit dem Präfix `rvw_`. Die Datenbank speichert nur den Hash.
- Anlegen und Sperren über die Kommandozeile auf dem Server: `php server/token.php create "Resolve Mac"` und `php server/token.php revoke <id>`. `token.php list` zeigt Name, Anlage und letzte Nutzung, nie das Token. Ein eigener Admin-Dialog fehlt bewusst, es gibt nur ein Token.
- Das Skript schickt `Authorization: Bearer rvw_…`.
- `require_admin()` nimmt die Session oder ein gültiges Token. `require_csrf()` lässt Anfragen mit gültigem Token durch. CSRF braucht einen Cookie, den das Token nicht hat.
- Ein falsches Token zählt im bestehenden Rate-Limit (`rate_limit_count('token', …)`), 20 Fehlversuche pro Stunde und IP.
- Das Token darf alles, was der Admin darf. Bei einem Nutzer reicht das, Scopes fallen weg.
- Apache reicht den Header `Authorization` an PHP nur mit einer Zeile in der `.htaccess` weiter (`CGIPassAuth On` oder eine `RewriteRule` mit `E=HTTP_AUTHORIZATION`). Das im ersten Deploy auf dem Uberspace prüfen.

### Endpunkte

Das Skript nutzt die bestehenden Admin-Endpunkte. Neu oder erweitert sind nur drei:

| Endpunkt | Änderung |
|---|---|
| `POST /admin/videos` und `POST /admin/videos/<id>/versions` | Nehmen optional `fps` und `start_tc` an. Die Prüfung ist dieselbe wie in `handle_update_version()`. Fehlen die Werte, bleibt alles wie heute. |
| `GET /admin/videos/<id>` | Liefert pro Version auch `start_tc`. |
| `GET /admin/versions/<id>/comments` (neu) | Liefert `version_comments(<id>)` plus `fps` und `start_tc` der Version. |

`refresh_version_status()` und `backfill_fps()` überschreiben eine Framerate nicht, die schon gesetzt ist. Die Framerate aus Resolve bleibt damit stehen, Bunny füllt nur Lücken.

Für die Auswahl im Skript reichen `GET /admin/library` (Projekte und Einzelne Videos) und `GET /admin/projects/<id>` (Videos eines Projekts). Ein neues Projekt legt das Skript über den bestehenden Endpunkt `POST /admin/projects` an (`title`, optional `download` und `password`).

## Skript „Review hochladen“

### Ort und Abhängigkeiten

- Quelle im Repo unter `resolve/`, installiert nach `~/Library/Application Support/Blackmagic Design/DaVinci Resolve/Fusion/Scripts/Utility/`. Der Ordner `Utility` erscheint auf allen Seiten von Resolve.
- `resolve/install.sh` kopiert die Skripte dorthin.
- Nur Python-Standardbibliothek (`urllib`, `json`, `subprocess`). Kein `pip`, keine fremden Pakete.
- Das Token liest das Skript aus dem macOS-Schlüsselbund: `security find-generic-password -s review.maxlamm.de -a resolve -w`.
- Die Basis-URL steht in `~/Library/Application Support/review-resolve/config.json`. Standard: `https://review.maxlamm.de`.

### Dialog

Ein Fenster über den UIManager von Resolve:

1. **Ziel:** Auswahl „Neue Version von …“ oder „Neues Video“.
   - Hat die aktuelle Timeline eine Verknüpfung, steht „Neue Version von <Video>“ vorne und ist gewählt.
   - Ohne Verknüpfung steht „Neues Video“ vorne. Das ist der Fall beim ersten Rendern einer Preview. Darunter:
     - **Projekt:** Liste mit „Neues Projekt …“ ganz oben, danach die bestehenden Projekte (neuestes zuerst), am Ende „Einzelnes Video“.
     - **Neues Projekt:** Felder für den Projekttitel, Download (Aus, MP4, Original, beides, Standard Aus) und ein optionales Passwort. Der Projekttitel ist mit dem Namen des Resolve-Projekts vorbelegt.
     - **Videotitel:** mit dem Namen der Timeline vorbelegt.
   - Das Skript merkt sich das Resolve-Projekt und das Review-Projekt. Rendert Max eine zweite Timeline aus demselben Resolve-Projekt, ist das Review-Projekt schon gewählt.
   - „Neue Version von …“ ohne Verknüpfung zeigt eine Liste aller Videos, gruppiert nach Projekt.
2. **Render-Preset:** Liste aus `GetRenderPresetList()`. Das Skript merkt sich die letzte Wahl.
3. **Zusammenfassung:** eine Zeile, z. B. „Turbogrün / Spot 20s, wird v3“ oder „Neues Projekt Turbogrün / Spot 20s, wird v1“. Der Knopf „Rendern und hochladen“ steht darunter. Das erfüllt das Anti-Ziel zur sichtbaren Bestätigung.

### Ablauf

1. Preset laden (`LoadRenderPreset`), dann `SetRenderSettings` mit `TargetDir` auf einen neuen Ordner unter `~/Library/Caches/review-resolve/` und `CustomName` auf „<Titel> v<n>“.
2. `AddRenderJob`, dann `StartRendering([jobId])`. Das Fenster zeigt den Fortschritt aus `GetRenderJobStatus`.
3. Nach dem Rendern den Render-Start berechnen: Start-Timecode der Timeline plus `MarkIn` aus der Render-Job-Info.
4. Bei „Neues Projekt“ zuerst das Projekt anlegen (`POST /admin/projects`). Das Projekt entsteht erst nach einem erfolgreichen Rendern, damit ein Abbruch kein leeres Projekt hinterlässt.
5. Video oder Version anlegen (`POST /admin/videos` oder `POST /admin/videos/<id>/versions`) mit `filename`, `fps` (aus den Timeline-Einstellungen) und `start_tc` (Render-Start).
6. Datei per TUS zu Bunny hochladen, mit der Signatur aus der Antwort. TUS baut das Skript selbst: ein `POST` legt den Upload an, danach `PATCH` in Stücken zu 32 MB. Bei einem Fehler fragt ein `HEAD` den Stand ab und der Upload setzt dort fort. Nach drei Fehlversuchen hintereinander bricht das Skript ab.
7. `POST /admin/versions/<id>/uploaded`.
8. Render-Job aus der Queue löschen (`DeleteRenderJob`). Temp-Ordner löschen.
9. Verknüpfung speichern und den Link des Videos anzeigen, mit Knopf „Link kopieren“.

### Fehler

- Rendern scheitert oder Max bricht ab: kein Eintrag in Review, Temp-Ordner weg.
- Upload scheitert: Die Datei bleibt liegen, das Fenster zeigt den Pfad. Die Version steht in Review auf „uploading“. Ein zweiter Lauf des Skripts bietet „Upload fortsetzen“ an und holt eine neue Signatur über `GET /admin/versions/<id>/upload-signature`.
- Token fehlt oder ist falsch: Meldung mit dem Befehl zum Eintragen ins Schlüsselbund.

### Verknüpfung

- Datei `~/Library/Application Support/review-resolve/links.json`.
- Timeline: Schlüssel ist `GetUniqueId()` der Timeline, Wert ist `video_id` plus Titel zur Anzeige.
- Projekt: Schlüssel ist `GetUniqueId()` des Resolve-Projekts, Wert ist `project_id` des Review-Projekts.
- Liegt das Video in Review im Papierkorb, verwirft das Skript die Verknüpfung und startet mit „Neues Video“.

## Skript „Review Marker holen“

1. Version wählen: Standard ist die neueste Version des verknüpften Videos. Ohne Verknüpfung zeigt das Skript die Liste aller Videos.
2. `GET /admin/versions/<id>/comments` holen.
3. Den Frame pro Kommentar berechnen: Render-Start der Version minus Start der aktuellen Timeline, plus `round(t × fps)`. Die Rechnung ist Non-Drop-Frame wie in `edl.php`.
4. Gruppieren wie die EDL: Mehrere Kommentare auf einem Frame werden ein Marker, rot sobald einer offen ist, sonst grün. Name „Review: <Autor>“ oder „Review: 3 Kommentare“. Die Notiz enthält alle Texte als „Autor: Text“.
5. Jeder Marker trägt `customData` = `review:<version_id>`.
6. Vor dem Setzen löscht das Skript nur Marker mit `customData`, das mit `review:` anfängt. Marker von Max bleiben stehen. Das erfüllt das Anti-Ziel zu fremden Markern.
7. Liegt auf einem Frame schon ein Marker von Max, rückt der Review-Marker einen Frame weiter. Das Fenster nennt die Anzahl dieser Fälle.
8. Kommentare ohne Timecode werden kein Marker. Das Fenster zeigt sie als Liste.
9. Weicht die Framerate der Timeline von der Framerate der Version ab, warnt das Fenster und bricht ab.

## Offene Punkte für den ersten Test

- Zählt `frameId` in `Timeline.AddMarker` ab dem Start der Timeline oder als absoluter Frame? Die Doku sagt es nicht klar. Der erste Test mit einer Timeline ab 00:59:50:00 klärt das.
- Liefert die Render-Job-Info `MarkIn` als Frame relativ zur Timeline oder absolut? Gleicher Test.
- Läuft `security` aus dem Python von Resolve ohne Rückfrage? Beim ersten Aufruf fragt macOS evtl. einmal nach dem Zugriff.

## Tests

- **Unit (PHP):** Token prüfen (gültig, gesperrt, falsch, Rate-Limit), `fps` und `start_tc` beim Anlegen (gültig, Frames passen nicht zur Framerate), neuer Endpunkt für Kommentare.
- **Smoke:** Ein Aufruf mit Token gegen `/admin/library` liefert 200, ohne Token 401.
- **Python, außerhalb von Resolve:** Die Rechnung für Timecode, Render-Start und Marker-Gruppen liegt in `resolve/review_core.py` ohne Resolve-Import. `python3 -m unittest` prüft sie, auch mit 23,976 und 29,97 Non-Drop-Frame.
- **TUS:** gegen `fake_bunny.php`, wenn der Fake TUS kann. Sonst im Handtest mit echtem Bunny.
- **Handabnahme in Resolve:** siehe „Fertig heißt“ oben, dazu ein Upload-Abbruch (WLAN aus) mit Fortsetzen.

## Einrichten (Kurzfassung für die README)

1. Auf dem Server ein Token anlegen: `php server/token.php create "Resolve Mac"`.
2. Das Token ins Schlüsselbund legen: `security add-generic-password -s review.maxlamm.de -a resolve -w`.
3. `resolve/install.sh` ausführen.
4. Resolve neu starten. Die Skripte stehen unter *Workspace → Scripts → Utility*.
