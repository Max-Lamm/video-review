# Bunny-Umbau: Design

Stand: 2026-10-08, freigegeben im Brainstorming mit Max.

Der Umbau läuft in zwei Phasen. Phase 2 hängt technisch nicht von Phase 1 ab, kommt aber danach.

| Phase | Inhalt | Zieldatum |
|---|---|---|
| 1 | Bunny-Umbau: Upload, Wiedergabe, Download, Token-Schutz, Passwort, Löschen | 2026-10-31 |
| 2 | Aufrufe zählen, Bearbeiten im Admin, EDL-Export | 2026-11-15 |

**Fertig heißt (Phase 1):** Ein Kunden-Review läuft komplett über Bunny Stream, und `server/video/` ist vom Uberspace gelöscht.

**Fertig heißt (Phase 2):** Eine EDL aus einem echten Review landet in Resolve an den richtigen Frames. Ein geändertes Passwort sperrt alte Sessions aus.

## Ziel

Das Review-Tool hostet keine Videos mehr selbst. Alle Videos liegen in einer Bunny-Stream-Library. Der Uberspace hält nur noch PHP, SQLite und die Kommentare.

## Umfang

Im Umfang von Phase 1:

- Upload aus dem Admin direkt vom Browser zu Bunny (TUS).
- Wiedergabe über die HLS-Playlist von Bunny im eigenen `<video>` mit `hls.js`.
- Download pro Review: `off`, `mp4` (Ansichtskopie bis 1080p) oder `original`.
- Token-Authentifizierung für alle Video-URLs, Gültigkeit 6 Stunden.
- Optionaler Passwortschutz pro Review, standardmäßig aus.
- Beim Löschen eines Reviews löscht der Server auch das Video bei Bunny.
- Das eigene Video-Hosting fällt weg (Chunked-Upload, `server/video/`, Videolink-Feld).

Im Umfang von Phase 2:

- Aufrufe pro Review zählen, ersetzt die geplante Umami-Anbindung.
- Einstellungen eines Reviews im Admin bearbeiten.
- EDL-Export der Kommentare als Resolve-Marker.

Nicht im Umfang:

- Video in einem bestehenden Review ersetzen, Versionen pro Review (V1, V2). Das ist ein eigenes Folgeprojekt.
- Umami. Die Kundenansicht kontaktiert weiter keinen Drittserver außer Bunny.
- Textbox immer offen, Pause beim Tippen
- Migration bestehender Reviews. Die Datenbank startet leer.

## Architektur

### Was bleibt

PHP 8.3 + SQLite auf dem Uberspace. Admin-Login, CSRF, Rate-Limit, Kommentare, 15-Sekunden-Polling und die Marker-Logik in `app.js` bleiben. Es gibt weiter keinen Build-Step.

### Was wegfällt

- `server/video/` auf dem Server und der Eintrag in `.gitignore`
- `server/assets/upload.js`
- Die Routen `/admin/uploads…` und alle `handle_upload_*`-Funktionen in `admin.php`
- `video_root()`, `upload_*()`, `sanitize_upload_filename()`, `cleanup_stale_uploads()`, `remove_dir_recursive()`
- `parse_video_url()` und `video_extension_pattern()`
- Das Feld „Videolink einfügen" im Admin
- `MAX_UPLOAD_BYTES` in `config.sample.php`
- Der Download über `fetch` und Blob in `app.js`

### Neue Datei `server/bunny.php`

Die Datei hält jeden Kontakt zu Bunny. Keine andere Datei spricht direkt mit der Bunny-API.

| Funktion | Aufgabe |
|---|---|
| `bunny_create_video(string $title): string` | Legt das Video per Stream-API an, gibt die GUID zurück. |
| `bunny_upload_signature(string $guid): array` | Gibt `library_id`, `guid`, `expire` und `signature` für den TUS-Upload zurück. Signatur: `sha256(library_id . api_key . expire . guid)`, Gültigkeit 24 Stunden. |
| `bunny_video_info(string $guid): array` | Liest Status und vorhandene MP4-Auflösungen. Gibt `status` (`encoding` / `ready` / `failed`) und `mp4_heights` zurück. |
| `bunny_delete_video(string $guid): void` | Löscht das Video. Ein 404 von Bunny gilt als Erfolg. |
| `bunny_signed_playlist(string $guid): string` | Signiert `/{guid}/playlist.m3u8` mit `token_path=/{guid}/`. Das Token steht im Pfad, nicht im Query-String. |
| `bunny_signed_file(string $guid, string $file, int $ttl): string` | Signiert eine einzelne Datei, zum Beispiel `play_1080p.mp4` oder `original`. |

Alle API-Aufrufe laufen über eine interne Hilfsfunktion mit `curl`, Timeout 15 Sekunden. Bei einem Fehler wirft sie eine Exception mit Statuscode und Bunny-Meldung. Die Handler fangen sie und geben eine JSON-Fehlermeldung aus.

Die Signatur für die CDN-URLs folgt Bunnys Referenz-Signer aus `BunnyWay/BunnyCDN.TokenAuthentication` (`url_signing.php`). Die Implementierung prüft vorher, ob die Pull-Zone der Library die einfache oder die erweiterte Token-Authentifizierung (V2, `HS256-…`) nutzt. Sie setzt genau diese eine Variante um.

### Neue Werte in `config.php`

| Schlüssel | Inhalt |
|---|---|
| `BUNNY_LIBRARY_ID` | ID der Stream-Library |
| `BUNNY_API_KEY` | API-Key der Library, nur auf dem Server |
| `BUNNY_CDN_HOST` | Hostname der Pull-Zone der Library, z. B. `vz-xxxx.b-cdn.net` |
| `BUNNY_TOKEN_KEY` | Token-Authentifizierungs-Key der Pull-Zone |
| `VIDEO_URL_TTL` | Gültigkeit signierter Video-URLs in Sekunden, Standard `6 * 3600` |

Wenn einer dieser Werte fehlt oder noch den Platzhalter aus `config.sample.php` enthält, bricht `config()` mit einer Meldung ab. Die Meldung nennt den fehlenden Schlüssel.

### Datenmodell

Die Datenbank startet leer. Es gibt keine Migration. Das Schema enthält schon die Felder für Phase 2. So braucht Phase 2 kein `ALTER TABLE`.

```sql
CREATE TABLE IF NOT EXISTS projects (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    slug          TEXT UNIQUE NOT NULL,
    title         TEXT NOT NULL,
    bunny_guid    TEXT UNIQUE NOT NULL,
    video_status  TEXT NOT NULL DEFAULT 'uploading',  -- uploading | encoding | ready | failed
    download      TEXT NOT NULL DEFAULT 'off',        -- off | mp4 | original
    password_hash TEXT,                               -- NULL = kein Passwort
    created_at    TEXT NOT NULL,
    -- Phase 2
    password_version INTEGER NOT NULL DEFAULT 1,      -- steigt bei jeder Passwortänderung
    view_count       INTEGER NOT NULL DEFAULT 0,
    last_viewed_at   TEXT,
    fps              REAL,                            -- aus der Bunny-API, sonst von Hand
    start_tc         TEXT NOT NULL DEFAULT '01:00:00:00'
);
```

`comments` und `rate_limit` bleiben unverändert.

### Neue Bibliotheken

`hls.min.js` und `tus.min.js` liegen als Dateien in `server/assets/vendor/`, jeweils in einer festen Version. Die Version steht im Dateikopf und im README. Die Review-Seite lädt `hls.min.js` nur, wenn der Browser HLS nicht nativ abspielt.

## Ablauf: Upload

1. Im Admin gibt Max Titel, Download-Option und optional ein Passwort ein und wählt die Datei.
2. Der Browser ruft `POST /admin/projects` auf.
3. Der Server ruft `bunny_create_video()` auf. Wenn das scheitert, schreibt er keinen Eintrag und gibt die Fehlermeldung zurück.
4. Der Server schreibt das Projekt mit `video_status = uploading`. Ein Passwort speichert er nur als `password_hash()`.
5. Der Server gibt Projekt-ID, Slug und die Werte aus `bunny_upload_signature()` zurück.
6. `tus-js-client` lädt die Datei an `https://video.bunnycdn.com/tusupload` hoch. Die Header sind `AuthorizationSignature`, `AuthorizationExpire`, `LibraryId` und `VideoId`. Eine Fortschrittsleiste zeigt den Stand.
7. Bei einem Abbruch wählt Max dieselbe Datei erneut. `tus-js-client` erkennt den Upload über seinen Fingerprint im Browser-Speicher und lädt nur den Rest.
8. Nach dem Upload ruft der Browser `POST /admin/projects/{id}/uploaded` auf. Der Status wechselt auf `encoding`.
9. Die Admin-Liste ruft alle 15 Sekunden `GET /admin/projects` auf. Für jedes Projekt mit `encoding` fragt der Server `bunny_video_info()` ab und schreibt den neuen Status in die Datenbank.
10. Bei `ready` zeigt der Admin den Review-Link zum Kopieren. Bei `failed` zeigt er den Fehler und einen Löschen-Button.
11. Ein Projekt mit `uploading` zeigt im Admin die Buttons „Upload fortsetzen" und „Verwerfen". „Verwerfen" nutzt den normalen Löschweg.

## Ablauf: Wiedergabe

1. Der Kunde öffnet `/r/{slug}`.
2. Wenn das Review ein Passwort hat und die Session keine Freigabe für diesen Slug hält, zeigt der Server die Passwortseite. Ein eingeloggter Admin braucht kein Passwort.
3. Die Passwortseite schickt das Passwort an `POST /api/review/{slug}/unlock`. Der Endpunkt nutzt das bestehende Rate-Limit. Bei Erfolg setzt er `$_SESSION['unlocked'][$slug] = password_version` und ruft `session_regenerate_id()` auf.
4. Wenn `video_status` nicht `ready` ist, zeigt die Seite „Video wird verarbeitet". Sie lädt sich nach 30 Sekunden neu.
5. Wenn das Video fertig ist, schreibt der Server die Ausgabe von `bunny_signed_playlist()` in das `boot`-JSON.
6. `app.js` prüft `video.canPlayType('application/vnd.apple.mpegurl')`. Safari und iOS bekommen die URL direkt als `src`. Alle anderen Browser spielen über `hls.js` ab.
7. Wenn Bunny mit 403 antwortet, ruft `app.js` `GET /api/review/{slug}/video-url` auf. Der Player lädt die neue URL und springt an die letzte Position zurück. Er spielt nur weiter, wenn er vorher lief. Ein zweiter 403 direkt danach zeigt eine Fehlermeldung statt einer Endlosschleife.
   - `hls.js`: Fehler vom Typ `NETWORK_ERROR` mit HTTP 403.
   - Safari nativ: `error`-Event am `<video>`. Safari meldet keinen HTTP-Status, deshalb gilt dort jeder Netzwerkfehler als Anlass für genau einen Erneuerungsversuch.

### Freigabeprüfung

Eine Funktion `require_review_access(array $project)` prüft die Freigabe. Sie gilt für alle Endpunkte eines Reviews:

- `GET /api/review/{slug}` (Kommentare lesen)
- `POST /api/review/{slug}/comments`
- `POST /api/review/{slug}/comments/{id}/done`
- `GET /api/review/{slug}/video-url`
- `GET /api/review/{slug}/download`

Eine Freigabe gilt nur, wenn die gespeicherte Version gleich `password_version` des Reviews ist. Ohne gültige Freigabe antworten alle mit 403. Heute liefern die Kommentar-Endpunkte ohne jede Prüfung aus, mit Passwortschutz wäre das eine Lücke.

## Ablauf: Download

1. Der Download-Button erscheint nur, wenn `download` nicht `off` ist.
2. Er ruft `GET /api/review/{slug}/download` auf.
3. Der Server prüft Freigabe und Download-Option.
4. Bei `mp4` liest der Server über `bunny_video_info()` die höchste vorhandene MP4-Auflösung, maximal 1080p. Er leitet mit 302 auf die signierte URL `play_{höhe}p.mp4` weiter.
5. Bei `original` leitet er auf die signierte URL `/{guid}/original` weiter.
6. Die signierte Download-URL gilt 10 Minuten.

Nachtrag nach der Live-Probe (2026-10-08): Bunny schickt keinen `Content-Disposition`-Header. Eine Edge Rule auf der Pull-Zone der Library setzt ihn aus dem Parameter `dl`. Der Server hängt `dl=<Titel>.mp4` bzw. `dl=<Titel><Endung des Originals>` an und signiert ihn mit, sonst sperrt Bunny. Die Endung kommt beim Anlegen aus dem Dateinamen im Browser (Spalte `original_ext`).

Die Download-Option bleibt im Admin pro Review umstellbar. In Phase 1 nimmt `POST /admin/projects/{id}/download` künftig `off`, `mp4` oder `original` statt eines Booleans. In Phase 2 ersetzt das Bearbeiten-Formular diese Route.

## Ablauf: Löschen

1. `POST /admin/projects/{id}/delete` ruft zuerst `bunny_delete_video()` auf.
2. Wenn Bunny mit Erfolg oder 404 antwortet, löscht der Server den Datenbankeintrag. Die Kommentare fallen über `ON DELETE CASCADE` mit weg.
3. Bei jedem anderen Fehler bleibt der Eintrag stehen. Der Admin zeigt die Fehlermeldung. So bleibt kein Video bei Bunny ohne Eintrag zurück.

## Fehlerfälle

| Fall | Verhalten |
|---|---|
| Bunny-API beim Anlegen nicht erreichbar | Meldung im Admin, kein Eintrag in der Datenbank |
| Upload bricht ab | Projekt bleibt auf `uploading`, Max setzt fort oder verwirft |
| Encoding fehlgeschlagen | Status `failed`, Fehler und Löschen-Button im Admin |
| Signierte URL abgelaufen | Einmalige stille Erneuerung, danach Fehlermeldung |
| Bunny-Werte in `config.php` fehlen | Abbruch mit Name des fehlenden Schlüssels |
| Falsches Passwort | Meldung auf der Passwortseite, Rate-Limit greift |

## Tests

- **Offline:** Die Signaturfunktionen laufen gegen Beispielwerte aus Bunnys Referenz-Repo und die TUS-Signatur gegen einen von Hand berechneten Wert. Kein Netz nötig.
- **`tests/smoke.sh`:** Neue Fälle mit einem Review mit Passwort:
  - Ohne Freigabe liefern Kommentare lesen, Kommentar schreiben, `video-url` und `download` jeweils 403.
  - Ein falsches Passwort liefert keine Freigabe.
  - Ein Review mit `download = off` liefert keinen Download.
  - Die alten Upload-Routen liefern 404.
- **Live-Test durch Max** mit der echten Library:
  1. Upload einer großen Datei, dabei einmal abbrechen und fortsetzen.
  2. Wiedergabe in Chrome und auf dem iPhone, Marker und Timecode-Sprung.
  3. Passwortschutz an und aus.
  4. Download als MP4 und als Original, Dateiname prüfen.
  5. 403-Erneuerung mit `VIDEO_URL_TTL = 60`.
  6. Review löschen, danach fehlt das Video auch in der Bunny-Library.

## Phase 2

### Aufrufe zählen

- Der Server erhöht `view_count` und setzt `last_viewed_at`, wenn er `/r/{slug}` mit fertigem Video ausliefert.
- Diese Aufrufe zählen nicht: Aufrufe eines eingeloggten Admins, die Passwortseite und die Seite „Video wird verarbeitet" samt ihrem automatischen Neuladen.
- Die Admin-Liste zeigt pro Review „zuletzt geöffnet" und die Anzahl der Aufrufe.

### Bearbeiten im Admin

- Ein Formular pro Review ändert Titel, Download-Option, Passwort und Start-Timecode.
- Das Passwort hat drei Aktionen: behalten, neu setzen, entfernen.
- Der Endpunkt `POST /admin/projects/{id}` nimmt alle Felder und ersetzt `POST /admin/projects/{id}/download`.
- Jede Änderung am Passwort (neu setzen oder entfernen) erhöht `password_version`. Damit werden alle bestehenden Freigaben ungültig.
- `start_tc` muss das Format `HH:MM:SS:FF` haben. `fps` ist nur bearbeitbar, wenn Bunny keinen Wert geliefert hat.

### EDL-Export

- `GET /admin/projects/{id}/edl` liefert `{titel}.edl` als `text/plain` mit `Content-Disposition: attachment`. Den Dateinamen bereinigt der Server auf Buchstaben, Ziffern, Leerzeichen, `-` und `_`.
- Format: CMX3600 mit Resolve-Markerzeilen. Resolve liest die Datei über *Timeline → Import → Timeline Markers from EDL*.
- Jeder Kommentar mit Timecode wird ein Event mit 1 Frame Länge. Kommentare ohne Timecode fehlen in der EDL.
- Offene Kommentare bekommen `ResolveColorRed`, erledigte `ResolveColorGreen`.
- Markername: `Autor: Text`. Zeilenumbrüche werden zu Leerzeichen, `|` wird entfernt.
- Frame-Nummer: `round(t × fps)`, addiert auf `start_tc`.
- Timecode immer Non-Drop-Frame. Die Zählbasis ist die gerundete Framerate: 23,976 zählt mit 24, 29,97 mit 30.
- Beim Wechsel auf `ready` (Upload-Ablauf, Schritt 9) liest der Server die Framerate aus `bunny_video_info()` und speichert sie in `fps`. Ob die Bunny-API die Framerate liefert, prüft der Bau zuerst. Wenn sie fehlt, zeigt der Admin den EDL-Button erst nach der Eingabe von `fps`.

Nachtrag vor dem Bau (2026-10-09, mit Max geklärt):

- Die Live-Abfrage bestätigt: Bunny liefert `framerate` (25 beim Review „Test Grüße"). Reviews aus Phase 1 stehen aber schon auf `ready` und haben `fps = NULL`. Wenn `fps` fehlt, fragt die Admin-Liste Bunny nach und speichert den Wert. Die Kundenseite fragt dafür nicht bei Bunny an. Wenn Bunny keinen Wert liefert, zeigt das Bearbeiten-Formular ein Feld für `fps`. Der EDL-Button bleibt bis dahin aus.
- Die EDL zählt immer Non-Drop-Frame, auch bei 29,97 und 59,94. Drop-Frame ist nicht im Umfang.
- Link-Vorschauen (WhatsApp, iMessage, Slack und andere Bots) und Aufrufe ohne User-Agent zählen nicht als Aufruf. Sonst zählt schon das Verschicken des Links.
- Der Dateiname der EDL nutzt `download_filename()` aus Phase 1 (Umlaute umgeschrieben, nur `A-Za-z0-9 ._-`).
- Max hat das Deploy nach grünen Tests freigegeben. Phase 2 entsteht auf dem Branch `phase2`.

Beispiel für ein Event:

```
TITLE: Spot 30s
FCM: NON-DROP FRAME

001  001      V     C        01:00:05:12 01:00:05:13 01:00:05:12 01:00:05:13
 |C:ResolveColorRed |M:Anna: Logo zwei Frames früher |D:1
```

### Tests Phase 2

- **Offline:** Die EDL-Ausgabe läuft gegen eine feste Referenzdatei. Die Fälle sind Sonderzeichen, Zeilenumbrüche, `|`, Kommentare ohne Timecode sowie die Framerates 23,976 und 25.
- **`tests/smoke.sh`:** Nach einer Passwortänderung liefert eine alte Freigabe 403. Ein Admin-Aufruf erhöht `view_count` nicht.
- **Live-Test durch Max:** EDL aus einem echten Review in eine Resolve-Timeline importieren und drei Marker gegen die Kommentare prüfen.

## Einrichtung bei Bunny (einmalig, von Hand)

Diese Checkliste kommt ins README:

1. Stream-Library anlegen.
2. Unter „Encoding" die Optionen „MP4 Fallback" und „Keep Original Files" einschalten. Das muss vor dem ersten Upload passieren.
3. In der Pull-Zone der Library die Token-Authentifizierung einschalten.
4. Library-ID, API-Key, CDN-Hostname und Token-Key in `config.php` eintragen.

## Umstellung

1. Max richtet die Bunny-Library nach der Checkliste ein.
2. Der Umbau entsteht auf dem Branch `bunny` im Repo.
3. Deploy auf den Uberspace.
4. Max macht den Live-Test.
5. Nach ausdrücklicher Bestätigung von Max: alte Datenbank und `html/review/video/` auf dem Server löschen. Dieser Schritt ist nicht umkehrbar.
6. README und Projektseite im Vault auf den neuen Stand bringen.
7. Phase 2 baut auf dem Stand nach Schritt 6 auf, auf einem eigenen Branch.

## Quellen

- Bunny MP4-Downloads: https://bunny.net/docs/stream/mp4-downloads
- Bunny TUS Resumable Uploads: https://docs.bunny.net/stream/tus-resumable-uploads
- Bunny Token Authentication V2: https://bunny.net/blog/were-bringing-token-authentication-to-the-next-level/
- Referenz-Signer: https://github.com/BunnyWay/BunnyCDN.TokenAuthentication
- Bunny Storage-Struktur (Original-Datei): https://bunny.net/docs/stream/storage-structure
