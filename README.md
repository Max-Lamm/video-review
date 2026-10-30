# Video-Review

Video-Feedback mit Timecode-Kommentaren. Videos bei Bunny Stream, Seite und Kommentare auf dem Uberspace.
Der Kunde bekommt einen Link, sieht das Video und klickt „Kommentar an aktueller
Stelle" — der Timecode wird übernommen. Kein Login für den Kunden, kein Abo.

Läuft unter <https://review.maxlamm.de>.

## Herkunft

Basiert auf dem kostenlosen *Video-Review-Kit* der Magnetic Medienproduktion
GmbH & Co. KG (siehe `LIZENZ.txt`, Originaldateien in `ARCHIV-original/`).
Anpassen für den eigenen Bedarf ist dort ausdrücklich erlaubt; Weiterverkauf,
SaaS-Angebot für Dritte und Weitergabe der Dateien sind es nicht. **Das Repo
bleibt privat.**

Portiert wurde: Supabase (Datenbank, PostgREST, GoTrue-Login) → PHP 8.3 +
SQLite auf eigenem Server. Die Frontend-Logik — Markerleiste, Sprung ohne
Autoplay, Composer, Polling — stammt aus dem Original.

Seit Oktober 2026 liegen die Videos wieder bei Bunny Stream, wie im Original
vorgesehen. Anders als im Original spielt die Seite die HLS-Playlist im
eigenen `<video>` ab (hls.js), nicht im Bunny-iframe. Alle Video-URLs sind
signiert und laufen ab. Die Kundenansicht kontaktiert nur Bunny, sonst keinen
Drittserver.

## Stack

PHP 8.3, SQLite, Bunny Stream, kein Build-Step. Zwei JavaScript-Bibliotheken
liegen als feste Dateien in `server/assets/vendor/`:

- `hls.light.min.js` aus hls.js 1.7.3
- `tus.min.js` aus tus-js-client 4.3.1

Schriften (Raleway, Work Sans) liegen als Variable-WOFF2 lokal.

## Aufbau

```
server/
  index.php            Front-Controller
  db.php               Schema, Verbindung, Helfer
  auth.php             Session, CSRF, Rate-Limit
  api.php              öffentliche Endpunkte
  admin.php            Admin-Endpunkte
  bunny.php            Bunny-API, TUS-Signatur, CDN-Token
  views/               Seiten
  assets/              app.js, admin.js, login.js, unlock.js, style.css, vendor/, Schriften, Logo
  .htaccess
  config.sample.php
  tests/               smoke.sh, unit.php, fake_bunny.php, config.test.php, bunny_probe.php
deploy.sh
```

`server/config.php` existiert nur auf dem Server und lokal.

## Server-Setup (einmalig)

```sh
uberspace web domain add review.maxlamm.de

mkdir -p /var/www/virtual/<user>/html/review
ln -s html/review /var/www/virtual/<user>/review.maxlamm.de

mkdir -p ~/review-data && chmod 700 ~/review-data

php -m | grep -i sqlite3      # muss "sqlite3" ausgeben
```

Danach einmal `./deploy.sh`, dann auf dem Server:

```sh
cd /var/www/virtual/<user>/html/review
cp config.sample.php config.php
chmod 600 config.php
```

In `config.php` eintragen:

- `ADMIN_PASSWORD_HASH` — `php -r 'echo password_hash("…", PASSWORD_DEFAULT), "\n";'`
- `SERVER_SECRET` — `openssl rand -hex 32`
- `DATA_DIR` / `DB_PATH` — **die ganze Zeile ersetzen**, nicht nur den Pfad einsetzen:

  ```php
  'DATA_DIR' => '/home/<user>/review-data',
  'DB_PATH'  => '/home/<user>/review-data/review-bunny.sqlite',
  ```

  `config.sample.php` liefert hier standardmäßig `dirname(__DIR__) . '/review-data'`
  aus — das ist der lokale Entwicklungswert und rechnet sich auf dem Server zu
  `/var/www/virtual/<user>/html/review-data` aus: **innerhalb** von `html/`,
  also im selben Fallback-Baum wie `html/review/` selbst. Diese Formel stehen
  lassen und nur den Pfad dahinter ändern erzeugt genau diesen Fehler — schon
  passiert, deshalb hier so ausführlich.

Die Datenbank gehört **außerhalb** des DocumentRoots. Apache liefert jede real
existierende Datei darunter aus, bevor Rewrite-Regeln greifen; eine SQLite-Datei
im DocumentRoot wäre öffentlich herunterladbar — samt Passwort-Hash. Zum
Gegenprüfen nach dem Eintragen:

```sh
php -r "var_dump((require 'config.php')['DB_PATH']);"
# muss /home/<user>/review-data/review-bunny.sqlite ausgeben, nichts mit /html/ darin
```

## Bunny einrichten (einmalig)

1. Stream-Library anlegen.
2. Encoding: „MP4 Fallback" und „Keep Original Files" einschalten. Das muss vor dem ersten Upload passieren.
3. Security: „Token Authentication" einschalten. Keine „Allowed Referrers" setzen. Die Review-Seite sendet keinen Referrer.
4. Edge Rule für den Download-Dateinamen anlegen. Die Pull-Zone der Library fehlt in der CDN-Liste. Sie ist nur über Stream → Library → API → Feld „Pull Zone" → „Manage" erreichbar. Dort unter „Edge Rules":
   - Action: „Set Response Header", Header `Content-Disposition`, Wert `attachment; filename="%{Query.dl}"`
   - Condition: „Query String", „Match Any", `*dl=*`

   Ohne diese Rule spielt der Browser den Download im Tab ab, und das Original kommt als `original` ohne Endung an.
5. Library-ID, API-Key, CDN-Hostname und Token-Key in `config.php` eintragen (siehe `config.sample.php`).
6. Probe laufen lassen: `php server/tests/bunny_probe.php <config-datei> <guid-eines-testvideos>`.

## Ein Video bereitstellen

Im Admin unter „Neues Review anlegen": Titel, Datei, Download-Option und
optional ein Passwort. Der Server legt das Video bei Bunny an und gibt dem
Browser eine Upload-Signatur (24 Stunden gültig). Der Browser lädt per TUS
direkt zu Bunny hoch. Die Datei läuft nie über den Uberspace.

Bricht der Upload ab, steht das Review auf „Upload offen". „Upload fortsetzen"
mit derselben Datei macht an der alten Stelle weiter. Danach encodet Bunny,
der Admin zeigt „Wird verarbeitet …" und fragt alle 15 Sekunden nach. Bei
„Bereit" erscheint der Link zum Kopieren.

Download-Optionen pro Review: kein Download, Ansichtskopie (MP4 bis 1080p),
Originaldatei oder beides. Bei „beides" öffnet der Knopf „Download" ein Menü,
und der Kunde wählt MP4 oder Original (`/download?file=mp4|original`).
Nachträglich ändert „Bearbeiten" die Option. Der Download-Knopf leitet auf eine signierte Bunny-URL
weiter, die 10 Minuten gilt.

Video-URLs im Player gelten 6 Stunden (`VIDEO_URL_TTL`). Läuft eine URL ab,
während die Seite offen ist, holt der Player still eine neue.

## Kommentieren

Das Textfeld unter dem Video ist immer offen. Der erste Tastendruck hält das
Video an und friert die Stelle als Chip ein („bei 0:14 ×"). Das × macht daraus
einen allgemeinen Kommentar ohne Zeitstempel. Enter sendet, Shift+Enter macht
eine neue Zeile (am Handy sendet Enter immer). Nach dem Senden läuft das Video
nur weiter, wenn es vor dem Tippen lief. Der Name steht nach dem ersten
Kommentar im Browser und lässt sich über „ändern" anpassen.

Ein Klick auf eine Kommentarkarte springt zur Stelle, ohne Autoplay. Die Punkte
unter dem Video zeigen beim Hover eine Sprechblase mit Timecode, Name und
Textanfang. Auf Touch-Geräten zeigt der erste Tipp die Sprechblase, der zweite
springt.

## Review bearbeiten und EDL-Export

Im Admin öffnet „Bearbeiten" die Einstellungen eines Reviews: Titel, Download und Passwort. Ein neues oder entferntes Passwort meldet alle Kunden ab, die das alte Passwort eingegeben haben.

Die Framerate kommt von Bunny. Wenn Bunny keine liefert, zeigt der Dialog ein Feld dafür. Der Wert ist danach fest.

EDL in Resolve importieren:

1. Im Admin beim Review auf „EDL" klicken.
2. In Resolve die Timeline öffnen. Die EDL beginnt immer bei `01:00:00:00`. Startet die Timeline woanders, den Start-Timecode der Timeline anpassen.
3. *Timeline → Import → Timeline Markers from EDL* wählen und die Datei öffnen.

Offene Kommentare werden rote Marker, erledigte grüne. Kommentare ohne Timecode fehlen. Mehrere Kommentare auf demselben Frame werden ein Marker, weil Resolve pro Frame nur einen behält. Der Timecode zählt immer Non-Drop-Frame.

Die Spalte „Aufrufe" zählt jeden Aufruf der fertigen Kundenseite. Aufrufe des Admins, Link-Vorschauen (WhatsApp, iMessage, Slack) und die Passwortseite zählen nicht, ebenso Abrufe ohne Browser (curl, HEAD).

## Zweiter Faktor (optional)

Mit `TOTP_SECRET` in `config.php` verlangt der Admin-Login zusätzlich einen
6-stelligen Code aus einer Authenticator-App (RFC 6238, 30 Sekunden). Jeder
Code gilt nur einmal. Gleicher Code wie bei Transfer.

1. Lokal `php totp-secret.php` ausführen, im eigenen Terminal.
2. Den Schlüssel in die App eintragen. In Apple Passwörter: Eintrag für
   review.maxlamm.de → Bestätigungscode einrichten → Schlüssel eingeben.
3. Auf dem Server `TOTP_SECRET` in `config.php` setzen, vor der letzten Zeile `];`.
4. Ab- und wieder anmelden.

Ohne App kein Login. Dann per SSH `TOTP_SECRET` in `config.php` leeren.

## Deploy

```sh
./deploy.sh --dry-run    # zeigen, was passieren würde
./deploy.sh
```

`--exclude config.php` ist nicht optional.

## Lokal entwickeln

```sh
cp server/config.sample.php server/config.php   # Bunny-Werte eintragen oder auf den Fake zeigen
php -S localhost:8091 server/tests/fake_bunny.php &
php -S localhost:8080 -t server server/index.php
```

Für den Fake in `config.php` zusätzlich `BUNNY_API_BASE` auf
`http://localhost:8091` und `BUNNY_TUS_ENDPOINT` auf
`http://localhost:8091/tusupload` setzen. Der Fake spielt keine Videos ab.
Wiedergabe lässt sich nur gegen die echte Library prüfen.

## Tests

```sh
php server/tests/unit.php                              # Signaturen, Status, Auflösung (offline)
./server/tests/smoke.sh                                # Routing, Auth, Sperren
./server/tests/smoke.sh https://review.maxlamm.de

# Angemeldet gegen den Fake-Bunny:
rm -rf "$(php -r 'echo sys_get_temp_dir();')/review-smoke"
php -S localhost:8091 server/tests/fake_bunny.php &
REVIEW_CONFIG="$PWD/server/tests/config.test.php" php -S localhost:8080 -t server server/index.php &
ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh
```

## Nach dem Deploy prüfen

```sh
# Nur ein Host. Beides muss umleiten oder 404 liefern.
curl -sI https://maxlamm.de/review/ | head -1
curl -sI https://<host>.uberspace.de/review/ | head -1

# Interna nicht erreichbar.
curl -so /dev/null -w '%{http_code}\n' https://review.maxlamm.de/config.php
```

Dazu im Netzwerk-Tab einer Kundenansicht nachsehen: Anfragen gehen nur an
`review.maxlamm.de` und an den CDN-Host der Library.

## Grenzen

- Ein Admin, ein Passwort. Keine Benutzerverwaltung.
- Wer den Review-Link hat, darf kommentieren und abhaken. Das ist so gewollt —
  Kunde und Betreiber haken gemeinsam ab.
- Ein gelöschtes Review löscht seine Kommentare und das Video bei Bunny.
  Scheitert das Löschen bei Bunny, bleibt das Review stehen.
- Ein Passwort schützt gegen weitergeleitete Links, nicht gegen einen Kunden,
  der Link und Passwort zusammen weitergibt.
- Bremsen: 20 Kommentare pro Stunde und IP, 10 Login-**Fehlversuche** pro Stunde
  und IP, 10 Passwort-Fehlversuche pro Stunde und IP. Gespeichert wird nur ein gepfefferter Hash der IP, der nach einer
  Stunde verschwindet.
