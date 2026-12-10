# Resolve-Anbindung: Umsetzungsplan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. Ein Task ist erst fertig, wenn seine Tests grün sind.

**Goal:** Zwei Skripte im Menü *Workspace → Scripts → Utility* von Resolve. „Review hochladen“ rendert eine Timeline und lädt sie als neue Version, als neues Video oder in ein neues Projekt zu Review. „Review Marker holen“ setzt die Kommentare einer Version als Marker auf die Timeline.

**Architecture:** Review bekommt API-Tokens. `require_admin()` nimmt die Session oder ein Token, die bestehenden Admin-Endpunkte bleiben die API. Auf dem Mac liegt die Logik in drei Python-Modulen ohne Resolve-Import (Rechnung, API mit TUS, lokaler Zustand). Die beiden Skripte in Resolve sind nur Dialog und Ablauf.

**Tech Stack:** PHP 8.3, SQLite3, Bunny Stream (TUS), Python 3 nur mit Standardbibliothek, Resolve Scripting API und UIManager (Resolve Studio 21.2).

**Spec:** `docs/specs/2026-12-10-resolve-anbindung-design.md`

## Global Constraints

- Begriffe wie in der Spec: **Projekt**, **Video**, **Version**, **Einzelnes Video**, **Token**, **Verknüpfung**, **Render-Start**.
- Das Token steht nie im Repo, nie in einer Log-Ausgabe, nie im Chat. Die Datenbank speichert nur den SHA-256-Hash.
- Neue Admin-Endpunkte: `require_admin()`, schreibende zusätzlich `require_csrf()`. Mit Token gilt `require_csrf()` als erfüllt.
- Kein Build-Step, kein neues Drittskript im Browser. CSP bleibt unverändert, die Kundenseite ändert sich nicht.
- Python nur mit Standardbibliothek. Kein `pip`.
- Das Skript löscht nur Marker mit `customData`, das mit `review:` anfängt.
- Arbeit auf dem Branch `resolve-anbindung`. Commit-Nachrichten auf Deutsch, Ende mit `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Deploy auf den Uberspace und Push nur auf Max' ausdrückliches Wort. Review hat kein Staging.

## Review Focus

1. **Session-Endpunkte bleiben dicht:** Eine Anfrage ohne Session und ohne Token liefert weiter 401. Eine Anfrage mit Session, aber ohne CSRF-Header liefert weiter 401. Smoke-Test in Task 2.
2. **Falsches Token bremst:** Nach 20 Fehlversuchen pro Stunde liefert auch ein richtiges Token 429. Unit-Test in Task 2.
3. **Marker am richtigen Frame:** Render-Start 00:59:50:00, Timeline-Start 00:59:50:00, Kommentar bei 10,0 s, 25 fps ergibt Frame-Offset 250. Mit 23,976 fps ergibt es 240. Unit-Test in Task 5, Handtest in Task 11.
4. **Fremde Marker bleiben:** Ein Marker von Max auf Frame 250 bleibt stehen, der Review-Marker rückt auf 251. Unit-Test in Task 5, Handtest in Task 11.
5. **Kein Datenverlust beim Upload-Fehler:** Bricht der TUS-Upload ab, bleibt die Datei liegen und die Version steht auf `uploading`. Test gegen den Fake in Task 6.

---

## Dateistruktur

| Datei | Aufgabe |
|---|---|
| `server/migrate.php` | Neue Tabelle `api_tokens` in `db_create_schema()` (mit `IF NOT EXISTS`, also auch für bestehende Datenbanken). |
| `server/auth.php` | Token erzeugen, prüfen, sperren. `require_admin()` und `require_csrf()` kennen das Token. |
| `server/token.php` (neu) | Kommandozeile: `create`, `list`, `revoke`. Bricht im Web ab. |
| `server/admin.php` | `fps` und `start_tc` beim Anlegen, `start_tc` in der Videoansicht, neuer Handler für Kommentare. |
| `server/index.php` | Neue Route `GET /admin/versions/<id>/comments`. |
| `server/.htaccess` | Header `Authorization` an PHP weiterreichen, `token.php` sperren. |
| `resolve/review_core.py` (neu) | Timecode, Render-Start, Marker-Gruppen, Ausweichen bei belegtem Frame. Kein Netz, kein Resolve. |
| `resolve/review_api.py` (neu) | HTTP mit Token aus dem Schlüsselbund, Fehlermeldungen, TUS mit Fortsetzen. |
| `resolve/review_state.py` (neu) | `config.json` und `links.json` unter `~/Library/Application Support/review-resolve/`. |
| `resolve/Review hochladen.py` (neu) | Dialog und Ablauf für den Upload. |
| `resolve/Review Marker holen.py` (neu) | Dialog und Ablauf für die Marker. |
| `resolve/tests/` (neu) | `python3 -m unittest` für die drei Module. |
| `resolve/install.sh` (neu) | Module nach `~/Library/Application Support/review-resolve/lib/`, Skripte nach `…/Fusion/Scripts/Utility/`. |

Die Module liegen bewusst nicht im Scripts-Ordner von Resolve. Resolve zeigt jede `.py`-Datei dort als Menüeintrag. Die Skripte setzen `sys.path` auf den `lib`-Ordner.

---

## Task 1: Tabelle `api_tokens` und Token-Funktionen

- [ ] In `db_create_schema()` die Tabelle anlegen: `id INTEGER PRIMARY KEY AUTOINCREMENT`, `name TEXT NOT NULL`, `token_hash TEXT UNIQUE NOT NULL`, `created_at TEXT NOT NULL`, `last_used_at TEXT`, `revoked_at TEXT`.
- [ ] In `auth.php`: `token_create(string $name): array` liefert `[id, token]`. Das Token ist `rvw_` plus `bin2hex(random_bytes(32))`.
- [ ] `token_find(string $token): ?array` vergleicht `hash('sha256', $token)` und ignoriert gesperrte Tokens.
- [ ] `token_revoke(int $id): bool` und `token_list(): array` (ohne Hash).
- [ ] Unit-Tests in `server/tests/unit.php`: anlegen und finden, falsches Token, gesperrtes Token, `token_list` enthält keinen Hash.
- [ ] Commit: „API-Tokens: Tabelle und Funktionen“.

## Task 2: Token in `require_admin()` und `require_csrf()`

- [ ] `bearer_token(): ?string` liest `Authorization: Bearer …` aus `getallheaders()`, Fallback `$_SERVER['HTTP_AUTHORIZATION']` und `REDIRECT_HTTP_AUTHORIZATION`.
- [ ] `is_token_request(): bool` merkt sich das Ergebnis pro Anfrage (statische Variable).
- [ ] Ist ein Bearer-Header da, aber falsch: `rate_limit_count('token')`, dann 401. Vor der Prüfung `rate_limit_exceeded('token', 20)` mit 429.
- [ ] Gültiges Token setzt `last_used_at`. Höchstens einmal pro Minute schreiben, sonst schreibt jeder Poll.
- [ ] `require_admin()`: gültiges Token oder Session. Mit Token startet keine Session und kein Cookie wird gesetzt.
- [ ] `require_csrf()`: kehrt bei gültigem Token sofort zurück.
- [ ] `.htaccess`: `CGIPassAuth On` ergänzen. Falls Uberspace das nicht erlaubt, `RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]` vor dem Front-Controller. `token` in die Sperrliste der Includes aufnehmen.
- [ ] Unit-Tests: Rate-Limit nach 20 Fehlversuchen, `require_csrf()` mit Token.
- [ ] Smoke-Tests in `smoke.sh`: `/admin/library` ohne alles 401, mit Token 200, mit falschem Token 401, `POST /admin/projects` mit Token ohne CSRF 201, mit Session ohne CSRF 401. Das Test-Token legt `smoke.sh` über `php server/token.php create` gegen die Test-Datenbank an.
- [ ] Commit: „Admin-API nimmt API-Token an“.

## Task 3: `server/token.php`

- [ ] Abbruch, wenn `php_sapi_name() !== 'cli'` (wie `cron.php`).
- [ ] `create <name>` gibt nur das Token auf stdout aus, ohne weiteren Text. So lässt es sich direkt weiterleiten.
- [ ] `list` zeigt Id, Name, Anlage, letzte Nutzung, Status.
- [ ] `revoke <id>` sperrt und meldet das Ergebnis.
- [ ] README: Abschnitt „API-Token“ mit den drei Befehlen.
- [ ] Commit: „token.php: Tokens anlegen, auflisten, sperren“.

## Task 4: Endpunkte für das Skript

- [ ] `parse_fps_start(array $body): array` liefert `[?float $fps, string $startTc]`. Prüfung wie in `handle_update_version()`: fps 1 bis 120, `valid_timecode_format()`, Frames passen zur Framerate. Ohne Werte: `[null, '01:00:00:00']`.
- [ ] `handle_create_video()` und `create_version()` schreiben `fps` und `start_tc` mit in die Version.
- [ ] `handle_get_video()` liefert pro Version `start_tc`.
- [ ] Neuer Handler `handle_version_comments(int $id)`: `{version: {id, number, fps, start_tc}, comments: version_comments($id)}`. Route in `index.php` mit `require_admin()`.
- [ ] Prüfen, dass `refresh_version_status()` und `backfill_fps()` eine gesetzte Framerate nicht überschreiben (sie prüfen schon `fps === null`, Test ergänzen).
- [ ] Unit-Tests: gültige Werte, 23.976 mit `01:00:00:23`, Frames zu groß für 24 fps, ohne Werte wie bisher.
- [ ] Smoke-Test: Version mit fps und start_tc anlegen, dann `GET /admin/versions/<id>/comments`.
- [ ] Commit: „Framerate und Start-Timecode beim Anlegen, Kommentare pro Version“.

## Task 5: `resolve/review_core.py`

Reine Funktionen, die Rechnung spiegelt `edl.php`.

- [ ] `tc_base(fps)`, `tc_to_frames(tc, base)`, `tc_from_frames(frames, base)`, Non-Drop-Frame.
- [ ] `render_start_tc(timeline_start_tc, mark_in, fps)`: Render-Start aus Timeline-Start und `MarkIn`. Ob `MarkIn` relativ oder absolut zählt, klärt Task 11. Die Funktion bekommt dafür einen Parameter `mark_in_absolute`.
- [ ] `marker_frames(comments, fps, version_start_tc, timeline_start_tc)`: Frame-Offset ab Timeline-Start pro Kommentar, Kommentare ohne `t` getrennt zurückgeben.
- [ ] `group_markers(...)`: Gruppen pro Frame, Farbe `Red` wenn einer offen, sonst `Green`, Name „Review: <Autor>“ oder „Review: N Kommentare“, Notiz „Autor: Text“ je Zeile, `customData` = `review:<version_id>`.
- [ ] `place_markers(groups, occupied_frames)`: Bei belegtem Frame einen Frame weiter, bis frei. Liefert auch die Anzahl verschobener Marker.
- [ ] `resolve/tests/test_core.py`: die Fälle aus „Review Focus“ 3 und 4, dazu 29,97 und ein Kommentar ohne `t`.
- [ ] Commit: „Resolve: Rechnung für Timecode und Marker“.

## Task 6: `resolve/review_api.py`

- [ ] `token()`: `security find-generic-password -s review.maxlamm.de -a resolve -w`. Fehlt der Eintrag, eine Ausnahme mit dem Befehl zum Anlegen als Text.
- [ ] `Client(base_url, token)` mit `get(path)` und `post(path, body)` über `urllib.request`. Timeout 30 s. Fehler mit Status und `error` aus der JSON-Antwort. 401 heißt „Token falsch oder gesperrt“, 429 heißt „zu viele Fehlversuche, eine Stunde warten“.
- [ ] Methoden: `library()`, `project(id)`, `video(id)`, `create_project(title, download, password)`, `create_video(...)`, `create_version(video_id, filename, fps, start_tc)`, `upload_signature(version_id)`, `mark_uploaded(version_id)`, `version_comments(version_id)`.
- [ ] `tus_upload(path, signature, progress, chunk=32 MiB)`: `POST` mit `Upload-Length`, `Upload-Metadata` (`filetype`, `title`), `AuthorizationSignature`, `AuthorizationExpire`, `VideoId`, `LibraryId`, `Tus-Resumable: 1.0.0`. Danach `PATCH`-Stücke mit `Upload-Offset` und `Content-Type: application/offset+octet-stream`. Bei Fehler `HEAD` und dort weiter. Drei Fehlversuche hintereinander brechen ab. Die Upload-URL kommt in den Zustand (Task 7), damit ein zweiter Lauf fortsetzen kann.
- [ ] `resolve/tests/test_api.py`: Upload einer 70-MB-Testdatei gegen `fake_bunny.php` (`php -S localhost:8091`). Ein Test lässt ein `PATCH` scheitern (`fail_next`) und prüft das Fortsetzen. Der Test startet den Fake selbst und überspringt sich ohne `php`.
- [ ] Commit: „Resolve: API-Client und TUS-Upload“.

## Task 7: `resolve/review_state.py`

- [ ] `config.json`: `base_url` (Standard `https://review.maxlamm.de`), `last_preset`.
- [ ] `links.json`: `timelines` (Timeline-Id zu `video_id` und Titel), `projects` (Resolve-Projekt-Id zu `project_id`), `pending` (unfertige Uploads: `version_id`, Pfad, TUS-URL).
- [ ] Schreiben atomar (Temp-Datei, dann `os.replace`).
- [ ] Tests mit einem Temp-Ordner.
- [ ] Commit: „Resolve: lokaler Zustand“.

## Task 8: Skript „Review hochladen“

- [ ] Start: Resolve, Projekt und aktuelle Timeline holen. Ohne Timeline eine Meldung und Ende.
- [ ] Gibt es einen Eintrag in `pending` für diese Timeline: zuerst fragen „Upload fortsetzen“ oder „Verwerfen“.
- [ ] Dialog über `fusion.UIManager` und `bmd.UIDispatcher` mit den Feldern aus der Spec: Ziel, Projekt (mit „Neues Projekt …“ oben), Felder für ein neues Projekt, Videotitel, Render-Preset, Zusammenfassung, Knopf „Rendern und hochladen“.
- [ ] Vorbelegung aus `links.json`: Verknüpfung der Timeline, sonst Review-Projekt des Resolve-Projekts.
- [ ] Liegt ein verknüpftes Video im Papierkorb (404 von `video(id)`), Verknüpfung löschen und mit „Neues Video“ starten.
- [ ] Ablauf in der Reihenfolge der Spec: Preset laden, `SetRenderSettings` mit `TargetDir` und `CustomName`, `AddRenderJob`, `StartRendering`, Fortschritt alle 0,5 s im Fenster. Abbrechen ruft `StopRendering`.
- [ ] Nach dem Rendern: Datei aus `GetRenderJobList()` (`TargetDir` plus `OutputFilename`) holen, Render-Start berechnen, erst jetzt Projekt, Video oder Version anlegen.
- [ ] TUS-Upload mit Fortschritt, dann `mark_uploaded`, Render-Job löschen, Temp-Ordner löschen, Verknüpfungen speichern.
- [ ] Ende: Link anzeigen, Knopf „Link kopieren“ (`pbcopy`).
- [ ] Fehler nach der Spec, Abschnitt „Fehler“.
- [ ] Commit: „Resolve: Skript Review hochladen“.

## Task 9: Skript „Review Marker holen“

- [ ] Version wählen, Standard ist die neueste Version des verknüpften Videos.
- [ ] Framerate der Timeline gegen die Version prüfen, bei Abweichung Meldung und Ende.
- [ ] Alle Timeline-Marker mit `customData`, das mit `review:` anfängt, löschen (`DeleteMarkerAtFrame`).
- [ ] Belegte Frames aus `GetMarkers()` sammeln, `place_markers()`, dann `AddMarker(frame, color, name, note, 1, customData)`.
- [ ] Ergebnis im Fenster: Anzahl Marker, Anzahl verschobener Marker, Liste der Kommentare ohne Timecode.
- [ ] Commit: „Resolve: Skript Review Marker holen“.

## Task 10: Installation und Doku

- [ ] `resolve/install.sh`: Ordner anlegen, Module und Skripte kopieren, am Ende den Befehl für das Schlüsselbund zeigen (ohne Token).
- [ ] README: Abschnitt „Resolve-Anbindung“ mit Einrichten, Benutzung, Fehlerfällen. Der Abschnitt zum EDL-Export bleibt, mit einem Hinweis auf das Skript.
- [ ] CLAUDE.md: Stolperfallen aus den Tasks 8 und 9 eintragen.
- [ ] Alle Tests laufen lassen: `php server/tests/unit.php`, `smoke.sh` mit Fake, `e2e.sh`, `python3 -m unittest discover resolve/tests`.
- [ ] Commit: „Resolve-Anbindung: Installation und Doku“.

## Task 11: Deploy und Handabnahme

Nur auf Max' ausdrückliches Wort.

- [ ] DB-Backup auf dem Server: `review-data/review-bunny.sqlite.vor-resolve-<Datum>`.
- [ ] Branch in `main` mergen, `./deploy.sh`.
- [ ] Mit `curl` prüfen, dass der Header `Authorization` ankommt (200 mit Token). Sonst die zweite Variante in der `.htaccess`.
- [ ] Token anlegen und direkt ins Schlüsselbund leiten, ohne Ausgabe im Terminal:
  `security add-generic-password -U -s review.maxlamm.de -a resolve -w "$(ssh <server> php <pfad>/token.php create 'Resolve Mac')"`
- [ ] `resolve/install.sh`, Resolve neu starten.
- [ ] Test-Timeline 25 fps ab 00:59:50:00. Erstes Rendern in ein neues Projekt „Test Resolve“. Zwei Kommentare im Browser setzen, einen auf denselben Frame wie einen eigenen Marker. Marker holen und Frames prüfen. Damit klären: zählt `AddMarker` und `MarkIn` relativ oder absolut.
- [ ] Gleiches mit 23,976 fps und einem In/Out-Bereich.
- [ ] Zweite Version derselben Timeline: der Dialog steht auf „Neue Version von …“.
- [ ] WLAN während des Uploads ausschalten, wieder ein, zweiter Lauf setzt fort.
- [ ] Test-Projekt in den Papierkorb.
- [ ] Bericht `docs/plans/2026-12-xx-resolve-anbindung-bericht.md` mit Ergebnis und Handabnahme-Liste.

## Handabnahme durch Max

- Erste Preview eines echten Jobs aus Resolve in ein neues Projekt. Achte darauf, dass Projekttitel und Videotitel stimmen und der Link sofort im Kunden-Browser läuft.
- Neue Version nach Kundenfeedback. Achte darauf, dass der Kunde unter dem alten Link die neue Version sieht.
- Marker holen in einer Timeline mit eigenen Markern. Achte darauf, dass keiner deiner Marker fehlt oder sich ändert.
