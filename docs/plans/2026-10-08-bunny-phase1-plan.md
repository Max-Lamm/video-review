# Bunny-Umbau Phase 1: Bauplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Das Review-Tool lädt Videos direkt vom Browser zu Bunny Stream, spielt sie über signierte HLS-URLs ab und hostet selbst keine Videos mehr.

**Architecture:** PHP 8.3 + SQLite bleiben auf dem Uberspace. Eine neue Datei `server/bunny.php` hält jeden Kontakt zu Bunny (API, TUS-Signatur, CDN-Token). Das Frontend bleibt ohne Build-Step. `hls.js` und `tus-js-client` liegen als feste Dateien in `server/assets/vendor/`.

**Tech Stack:** PHP 8.3 (lokal 8.5), SQLite3, curl, Bunny Stream API, Bunny CDN Token Authentication V2 (HS256), hls.js 1.7.3, tus-js-client 4.3.1, Bash-Smoke-Tests, ein PHP-Fake für die Bunny-API.

**Spec:** `docs/specs/2026-10-08-bunny-umbau-design.md` (Phase 1). Phase 2 bekommt einen eigenen Plan.

## Global Constraints

- Der Server läuft mit PHP 8.3. Keine Sprachfeatures nach 8.3. `curl_close()` nicht aufrufen (ab 8.5 deprecated, seit 8.0 wirkungslos).
- Kein Build-Step, kein Composer, keine npm-Abhängigkeiten im Repo. Vendor-Dateien: `hls.light.min.js` aus `hls.js@1.7.3`, `tus.min.js` aus `tus-js-client@4.3.1`.
- Der Bunny-API-Key verlässt nie den Server. Er steht weder im Repo noch im Browser noch in einer URL.
- Gültigkeiten: signierte Video-URL `VIDEO_URL_TTL` = `6 * 3600` s, TUS-Signatur 24 h, signierte Download-URL 600 s.
- Download-Werte: genau `off`, `mp4`, `original`. Status-Werte: genau `uploading`, `encoding`, `ready`, `failed`.
- MP4-Ansichtskopie höchstens 1080p.
- Code-Stil wie im Bestand: deutsche Kommentare und Meldungen, Kommentare erklären das Warum. Neue Texte, die der Kunde oder Max sieht, enthalten keine Gedankenstriche.
- Alle Arbeit läuft auf dem Branch `bunny`. Jeder Task endet mit einem Commit.
- Die Datei `server/config.php` ist lokal und gitignored. Sie wird nie committet und nie überschrieben, nur ergänzt.

## Review Focus

- **Kunde öffnet ein Review, während Bunny noch encodet, und der Admin ist nicht offen.** Erwartung: Die Kundenseite fragt den Status selbst bei Bunny ab und zeigt das Video, sobald es fertig ist. Test in Task 7 („Seite nach Encoding enthält Playlist").
- **Dieselbe Datei wird in zwei Reviews hochgeladen.** Erwartung: Der zweite Upload setzt nicht den ersten fort. Der TUS-Fingerprint enthält deshalb die Video-ID. Test in Task 5 (manueller Schritt mit zwei Reviews).
- **Deploy vor der Server-Bereinigung.** Erwartung: Der neue Code bricht nicht an der alten Datenbank, und `rsync --delete` löscht `video/` nicht vorzeitig. Die neue Datenbank bekommt einen eigenen Pfad, der Ausschluss `video/` bleibt bis zur Bereinigung. Prüfung in Task 9 (Dry-Run) und Task 10.
- **Review mit Passwort, Endpunkte direkt aufgerufen.** Erwartung: Kommentare lesen und schreiben, Erledigt setzen, `video-url` und `download` antworten ohne Freigabe mit 403. Tests in Task 6, 7 und 8.
- **Video kleiner als 1080p oder ohne MP4-Fallback.** Erwartung: Der Download wählt die höchste vorhandene Höhe bis 1080p oder meldet klar, dass die Kopie noch fehlt. Tests in Task 3 (Unit) und Task 8 (Smoke).

---

## Dateiübersicht

| Datei | Aktion | Verantwortung |
|---|---|---|
| `server/bunny.php` | neu | Signaturen, Bunny-API-Client, Status- und Auflösungslogik |
| `server/db.php` | ändern | Konfig-Prüfung, neues Schema |
| `server/api.php` | ändern | Freigabeprüfung, Unlock, Video-URL, Download, Status-Auffrischung |
| `server/admin.php` | ändern | Anlegen mit Bunny, Upload-Meldung, Löschen bei Bunny; Chunked-Upload raus |
| `server/index.php` | ändern | Routen |
| `server/views/review.php` | ändern | Player ohne `src`, Fehlerzeile, Download-Link |
| `server/views/unlock.php` | neu | Passwortseite |
| `server/views/processing.php` | neu | Seite „Video wird verarbeitet" |
| `server/views/admin.php` | ändern | Formular ohne Modus-Umschalter, mit Download-Auswahl und Passwort |
| `server/assets/app.js` | ändern | HLS-Wiedergabe, 403-Erneuerung; Blob-Download raus |
| `server/assets/admin.js` | ändern | TUS-Upload, Status, Fortsetzen, Download-Auswahl |
| `server/assets/unlock.js` | neu | Passwortformular |
| `server/assets/upload.js` | löschen | ersetzt durch TUS |
| `server/assets/vendor/hls.light.min.js` | neu | hls.js 1.7.3 |
| `server/assets/vendor/tus.min.js` | neu | tus-js-client 4.3.1 |
| `server/tests/unit.php` | neu | Offline-Tests der reinen Funktionen |
| `server/tests/fake_bunny.php` | neu | lokaler Nachbau von Bunny-API und TUS |
| `server/tests/config.test.php` | neu | Testkonfiguration mit Fake-Bunny |
| `server/tests/bunny_probe.php` | neu | Live-Probe gegen die echte Library |
| `server/tests/smoke.sh` | ändern | neue Fälle |
| `server/config.sample.php`, `server/.htaccess`, `deploy.sh`, `.gitignore`, `README.md` | ändern | Betrieb |

---

### Task 1: Konfiguration und URL-Signatur

**Files:**
- Create: `server/bunny.php`
- Create: `server/tests/unit.php`
- Modify: `server/db.php:4-15` (Funktion `config()`)
- Modify: `server/config.sample.php`

**Interfaces:**
- Produces:
  - `config_missing_keys(array $cfg): array` (db.php), Liste fehlender Bunny-Schlüssel
  - `config()` liest zusätzlich die Umgebungsvariable `REVIEW_CONFIG` als Pfad und setzt Standardwerte für `VIDEO_URL_TTL`, `BUNNY_API_BASE`, `BUNNY_TUS_ENDPOINT`
  - `bunny_sign_url(string $url, string $key, int $expires, string $pathAllowed = '', bool $directory = false): string`
  - `bunny_tus_signature(string $libraryId, string $apiKey, int $expire, string $guid): string`
  - `server/tests/unit.php` mit `check(string $name, mixed $expected, mixed $actual): void` und der Markerzeile `// --- weitere Tests hier einfügen ---`

- [ ] **Step 1: Branch anlegen**

```bash
cd ~/Code/video-review-kit
git checkout -b bunny
```

- [ ] **Step 2: Failing Test schreiben**

Datei `server/tests/unit.php`:

```php
<?php
declare(strict_types=1);
/*
 * Offline-Tests für die reinen Funktionen. Kein Server, kein Netz.
 *   php server/tests/unit.php
 */
require __DIR__ . '/../db.php';
require __DIR__ . '/../bunny.php';

$pass = 0;
$fail = 0;

function check(string $name, mixed $expected, mixed $actual): void {
    global $pass, $fail;
    if ($expected === $actual) {
        echo "  ok    $name\n";
        $pass++;
    } else {
        echo "  FAIL  $name\n        erwartet: " . var_export($expected, true)
            . "\n        bekommen: " . var_export($actual, true) . "\n";
        $fail++;
    }
}

echo "Konfiguration\n";
check('vollständige Konfiguration', [], config_missing_keys([
    'BUNNY_LIBRARY_ID' => '1', 'BUNNY_API_KEY' => 'k', 'BUNNY_CDN_HOST' => 'h', 'BUNNY_TOKEN_KEY' => 't',
]));
check('fehlende und Platzhalter-Werte', ['BUNNY_API_KEY', 'BUNNY_TOKEN_KEY'], config_missing_keys([
    'BUNNY_LIBRARY_ID' => '1', 'BUNNY_CDN_HOST' => 'h', 'BUNNY_TOKEN_KEY' => 'HIER_EINTRAGEN',
]));

echo "\nURL-Signatur (Vektoren aus BunnyWay/BunnyCDN.TokenAuthentication, e2e/vectors.json)\n";
check('plain',
    'https://token-tester.b-cdn.net/300kb.jpg?token=HS256-o10JRWlsAItyAsdKS6jJKjabHN4FrFsplDHPV1idcX4&expires=1598024587',
    bunny_sign_url('https://token-tester.b-cdn.net/300kb.jpg', 'SecurityKey', 1598024587));
check('path_only',
    'https://token-tester.b-cdn.net/abc/300kb.jpg?token=HS256-uVZvT3SbEoVKYJyDJgbcsDmSFf73cv-uNUVaJiKWpbQ&token_path=%2Fabc&expires=1598024587',
    bunny_sign_url('https://token-tester.b-cdn.net/abc/300kb.jpg', 'SecurityKey', 1598024587, '/abc'));
// Erwartungswert mit Bunnys Referenz-Signer (php/url_signing.php, Commit 48ff1af)
// erzeugt: sign_bcdn_url(<url>, 'SecurityKey', 0, '', true, '/0f2d7c1e-guid/', '', '', false, 1598024587)
check('Verzeichnis-Token für HLS',
    'https://vz-test.b-cdn.net/bcdn_token=HS256-KmTELhJq2-p3Z6mSVx6VYuWK4V7udg7MaCm1CkiJ0t8&token_path=%2F0f2d7c1e-guid%2F&expires=1598024587/0f2d7c1e-guid/playlist.m3u8',
    bunny_sign_url('https://vz-test.b-cdn.net/0f2d7c1e-guid/playlist.m3u8', 'SecurityKey', 1598024587, '/0f2d7c1e-guid/', true));

echo "\nTUS-Signatur\n";
check('sha256(library_id . api_key . expire . guid)',
    'd6dfb7a9927fc2362d2e48a02f92edbc217ced28bee94a07c71e70a803d58ef2',
    bunny_tus_signature('12345', 'api-key-xyz', 1700000000, '0f2d7c1e-1111-2222-3333-444455556666'));

// --- weitere Tests hier einfügen ---

echo "\n$pass bestanden, $fail fehlgeschlagen\n";
exit($fail === 0 ? 0 : 1);
```

- [ ] **Step 3: Test laufen lassen, er muss scheitern**

Run: `php server/tests/unit.php`
Expected: Fatal error, `bunny.php` fehlt.

- [ ] **Step 4: `server/bunny.php` anlegen**

```php
<?php
declare(strict_types=1);

/*
 * Jeder Kontakt zu Bunny Stream läuft über diese Datei: API-Aufrufe,
 * die Signatur für den TUS-Upload und die Token für CDN-URLs. Keine andere
 * Datei spricht direkt mit Bunny.
 */

/**
 * Signiert eine CDN-URL nach Bunnys Token Authentication V2 (HS256).
 *
 * Nachbau von sign_bcdn_url() aus BunnyWay/BunnyCDN.TokenAuthentication,
 * beschränkt auf das, was hier gebraucht wird: kein IP-Lock, keine
 * Länderlisten, keine Query-Parameter. Das Referenz-Repo hat keine Lizenz,
 * deshalb ein eigener Nachbau statt einer Kopie. unit.php prüft ihn gegen
 * die offiziellen Testvektoren.
 *
 * $directory = true legt das Token in den Pfad (/bcdn_token=…/). Nur so
 * übernehmen Player das Token für die relativen Segment-URLs einer
 * HLS-Playlist, auch Safari mit nativem HLS.
 */
function bunny_sign_url(string $url, string $key, int $expires, string $pathAllowed = '', bool $directory = false): string {
    $parts = parse_url($url);
    $path  = $parts['path'] ?? '/';

    $signingData = $pathAllowed !== '' ? 'token_path=' . $pathAllowed : '';
    $message     = ($pathAllowed !== '' ? $pathAllowed : $path) . $expires . $signingData;
    $token       = 'HS256-' . rtrim(strtr(base64_encode(hash_hmac('sha256', $message, $key, true)), '+/', '-_'), '=');

    $base = $parts['scheme'] . '://' . $parts['host'];
    $tail = $pathAllowed !== '' ? '&token_path=' . rawurlencode($pathAllowed) : '';

    return $directory
        ? "{$base}/bcdn_token={$token}{$tail}&expires={$expires}{$path}"
        : "{$base}{$path}?token={$token}{$tail}&expires={$expires}";
}

/** Signatur für Bunnys TUS-Endpunkt. Formel laut Bunny-Doku „TUS Resumable Uploads". */
function bunny_tus_signature(string $libraryId, string $apiKey, int $expire, string $guid): string {
    return hash('sha256', $libraryId . $apiKey . $expire . $guid);
}
```

- [ ] **Step 5: `config()` in `server/db.php` ersetzen**

Ersetze die Funktion `config()` (Zeilen 4 bis 15) durch:

```php
/** Bunny-Schlüssel, ohne die nichts läuft. */
const REQUIRED_BUNNY_KEYS = ['BUNNY_LIBRARY_ID', 'BUNNY_API_KEY', 'BUNNY_CDN_HOST', 'BUNNY_TOKEN_KEY'];

/** Liefert die Schlüssel, die fehlen oder noch den Platzhalter aus config.sample.php tragen. */
function config_missing_keys(array $cfg): array {
    $missing = [];
    foreach (REQUIRED_BUNNY_KEYS as $key) {
        $value = (string)($cfg[$key] ?? '');
        if ($value === '' || str_starts_with($value, 'HIER_')) {
            $missing[] = $key;
        }
    }
    return $missing;
}

function config(): array {
    static $cfg = null;
    if ($cfg === null) {
        // REVIEW_CONFIG gibt es nur für die lokalen Tests (tests/config.test.php).
        // Auf dem Server ist die Variable nicht gesetzt.
        $path = getenv('REVIEW_CONFIG') ?: __DIR__ . '/config.php';
        if (!file_exists($path)) {
            http_response_code(500);
            die('config.php fehlt. config.sample.php kopieren und ausfüllen.');
        }
        $cfg = require $path;
        $missing = config_missing_keys($cfg);
        if ($missing) {
            http_response_code(500);
            die('config.php: es fehlt ' . implode(', ', $missing) . '. Siehe config.sample.php.');
        }
        $cfg['VIDEO_URL_TTL']      ??= 6 * 3600;
        $cfg['BUNNY_API_BASE']     ??= 'https://video.bunnycdn.com';
        $cfg['BUNNY_TUS_ENDPOINT'] ??= 'https://video.bunnycdn.com/tusupload';
    }
    return $cfg;
}
```

- [ ] **Step 6: `server/config.sample.php` anpassen**

Entferne den Block `MAX_UPLOAD_BYTES` samt Kommentar. Füge vor `];` ein:

```php
    // Bunny Stream. Alle vier Werte stehen im Bunny-Dashboard:
    //   Library-ID und API-Key: Stream → Library → API
    //   CDN-Host: Stream → Library → API → „CDN Hostname" (vz-….b-cdn.net)
    //   Token-Key: Stream → Library → Security → „Token Authentication Key"
    // Der API-Key bleibt auf dem Server. Er darf nie im Browser landen.
    'BUNNY_LIBRARY_ID' => 'HIER_LIBRARY_ID_EINTRAGEN',
    'BUNNY_API_KEY'    => 'HIER_API_KEY_EINTRAGEN',
    'BUNNY_CDN_HOST'   => 'HIER_CDN_HOST_EINTRAGEN',
    'BUNNY_TOKEN_KEY'  => 'HIER_TOKEN_KEY_EINTRAGEN',

    // Gültigkeit signierter Video-URLs in Sekunden. Für den Test der stillen
    // Erneuerung kurz auf 60 setzen.
    'VIDEO_URL_TTL' => 6 * 3600,
```

- [ ] **Step 7: Lokale `server/config.php` ergänzen**

Die Datei existiert lokal und enthält Max' Admin-Hash. Nicht überschreiben. Füge nur vor `];` ein und entferne die Zeile `MAX_UPLOAD_BYTES`:

```php
    'BUNNY_LIBRARY_ID'   => '12345',
    'BUNNY_API_KEY'      => 'lokal-fake-key',
    'BUNNY_CDN_HOST'     => 'vz-lokal.b-cdn.net',
    'BUNNY_TOKEN_KEY'    => 'lokal-token-key',
    'BUNNY_API_BASE'     => 'http://localhost:8091',
    'BUNNY_TUS_ENDPOINT' => 'http://localhost:8091/tusupload',
```

- [ ] **Step 8: Tests laufen lassen**

Run: `php server/tests/unit.php`
Expected: `6 bestanden, 0 fehlgeschlagen`, Exit-Code 0.

- [ ] **Step 9: Commit**

```bash
git add server/bunny.php server/tests/unit.php server/db.php server/config.sample.php
git commit -m "Bunny: Konfiguration und URL-Signatur"
```

---

### Task 2: Live-Probe gegen die echte Library (Max)

Dieser Task prüft die zwei Annahmen, auf denen der ganze Umbau steht: Das Verzeichnis-Token funktioniert auf der Pull-Zone einer Stream-Library, und `/original` ist abrufbar. Er beantwortet auch den offenen Punkt zum Dateinamen beim Download.

**Files:**
- Create: `server/tests/bunny_probe.php`
- Modify: `.gitignore`

**Interfaces:**
- Consumes: `bunny_sign_url()` aus Task 1
- Produces: ein Ergebnis für Max: Probe bestanden oder nicht. Bei „nicht bestanden" stoppt der Bau.

- [ ] **Step 1: Probe-Skript schreiben**

Datei `server/tests/bunny_probe.php`:

```php
<?php
declare(strict_types=1);
/*
 * Prüft die echte Bunny-Library, bevor der Umbau darauf baut.
 *
 *   php server/tests/bunny_probe.php ~/review-bunny.php <video-guid>
 *
 * ~/review-bunny.php liegt bewusst außerhalb des Repos und gibt ein Array mit
 * BUNNY_LIBRARY_ID, BUNNY_API_KEY, BUNNY_CDN_HOST und BUNNY_TOKEN_KEY zurück.
 * <video-guid> ist ein Testvideo, das im Bunny-Dashboard hochgeladen wurde,
 * nachdem MP4 Fallback und Keep Original Files eingeschaltet waren.
 */
require __DIR__ . '/../bunny.php';

[$self, $cfgPath, $guid] = $argv + [null, null, null];
if (!$cfgPath || !$guid) {
    fwrite(STDERR, "Aufruf: php server/tests/bunny_probe.php <config-datei> <video-guid>\n");
    exit(2);
}
$cfg = require $cfgPath;

/** Holt eine URL und gibt Status, Header und die ersten Bytes zurück. */
function probe(string $url, array $headers = [], bool $rangeOnly = false): array {
    $ch = curl_init($url);
    $respHeaders = [];
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => 20,
        CURLOPT_HTTPHEADER     => $headers,
        CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$respHeaders) {
            $parts = explode(':', $line, 2);
            if (count($parts) === 2) {
                $respHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
            }
            return strlen($line);
        },
    ]);
    if ($rangeOnly) {
        curl_setopt($ch, CURLOPT_RANGE, '0-1023');
    }
    $body = (string)curl_exec($ch);
    return ['status' => (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE), 'headers' => $respHeaders, 'body' => $body];
}

$ok = true;
function report(string $name, bool $passed, string $detail): void {
    global $ok;
    printf("  %s  %s  (%s)\n", $passed ? 'ok  ' : 'FAIL', $name, $detail);
    $ok = $ok && $passed;
}

$cdn = 'https://' . $cfg['BUNNY_CDN_HOST'] . '/' . $guid . '/';
$key = (string)$cfg['BUNNY_TOKEN_KEY'];

echo "API\n";
$api = probe(
    'https://video.bunnycdn.com/library/' . $cfg['BUNNY_LIBRARY_ID'] . '/videos/' . $guid,
    ['AccessKey: ' . $cfg['BUNNY_API_KEY'], 'Accept: application/json']
);
$video = json_decode($api['body'], true) ?: [];
report('Video per API lesbar', $api['status'] === 200, 'HTTP ' . $api['status']);
report('Encoding fertig (status 4)', ($video['status'] ?? null) === 4, 'status ' . var_export($video['status'] ?? null, true));
report('MP4 Fallback vorhanden', !empty($video['hasMP4Fallback']), 'Auflösungen: ' . ($video['availableResolutions'] ?? '-'));
report('Original vorhanden', !empty($video['hasOriginal']), 'hasOriginal ' . var_export($video['hasOriginal'] ?? null, true));
echo '        framerate: ' . var_export($video['framerate'] ?? null, true) . "\n";

echo "\nToken-Schutz\n";
$r = probe($cdn . 'playlist.m3u8');
report('Playlist ohne Token gesperrt', $r['status'] === 403, 'HTTP ' . $r['status']);

$expired = bunny_sign_url($cdn . 'playlist.m3u8', $key, time() - 60, '/' . $guid . '/', true);
$r = probe($expired);
report('Abgelaufenes Token gesperrt', $r['status'] === 403, 'HTTP ' . $r['status']);

$signed = bunny_sign_url($cdn . 'playlist.m3u8', $key, time() + 600, '/' . $guid . '/', true);
$r = probe($signed);
report('Playlist mit Verzeichnis-Token', $r['status'] === 200 && str_starts_with($r['body'], '#EXTM3U'), 'HTTP ' . $r['status']);

// Erste Variante aus der Master-Playlist holen, relativ zum signierten Pfad.
// Genau so löst ein Player die Segment-URLs auf.
$variant = null;
foreach (explode("\n", $r['body']) as $line) {
    $line = trim($line);
    if ($line !== '' && $line[0] !== '#') { $variant = $line; break; }
}
if ($variant !== null) {
    $variantUrl = substr($signed, 0, strrpos($signed, '/') + 1) . $variant;
    $v = probe($variantUrl);
    report('Variante über dasselbe Token', $v['status'] === 200, $variant . ' → HTTP ' . $v['status']);
} else {
    report('Variante über dasselbe Token', false, 'keine Variante in der Playlist');
}

echo "\nDownload\n";
$heights = [];
foreach (explode(',', (string)($video['availableResolutions'] ?? '')) as $res) {
    if (preg_match('/^\s*(\d+)p\s*$/', $res, $m) && (int)$m[1] <= 1080) { $heights[] = (int)$m[1]; }
}
if ($heights) {
    $h = max($heights);
    $r = probe(bunny_sign_url($cdn . "play_{$h}p.mp4", $key, time() + 600), [], true);
    report("play_{$h}p.mp4 mit Token", in_array($r['status'], [200, 206], true),
        'HTTP ' . $r['status'] . ', Content-Disposition: ' . ($r['headers']['content-disposition'] ?? '-'));
}
$r = probe(bunny_sign_url($cdn . 'original', $key, time() + 600), [], true);
report('original mit Token', in_array($r['status'], [200, 206], true),
    'HTTP ' . $r['status'] . ', Content-Type: ' . ($r['headers']['content-type'] ?? '-')
    . ', Content-Disposition: ' . ($r['headers']['content-disposition'] ?? '-'));

echo $ok ? "\nProbe bestanden.\n" : "\nProbe NICHT bestanden. Umbau nicht fortsetzen, Ergebnis mit Max besprechen.\n";
exit($ok ? 0 : 1);
```

- [ ] **Step 2: Syntax prüfen**

Run: `php -l server/tests/bunny_probe.php`
Expected: `No syntax errors detected`

- [ ] **Step 3: Commit**

```bash
git add server/tests/bunny_probe.php
git commit -m "Bunny: Live-Probe für Token und Original"
```

- [ ] **Step 4: Max richtet die Library ein (manuell)**

Bitte Max um diese Schritte im Bunny-Dashboard und warte auf seine Rückmeldung:

1. Stream-Library anlegen, Name z. B. `review`.
2. Encoding: „MP4 Fallback" und „Keep Original Files" einschalten.
3. Security: „Token Authentication" für das CDN einschalten. Keine „Allowed Referrers" setzen, die Review-Seite sendet keinen Referrer (`<meta name="referrer" content="no-referrer">`).
4. Ein kurzes Testvideo im Dashboard hochladen und warten, bis es fertig ist.
5. Die Datei `~/review-bunny.php` anlegen, außerhalb des Repos:

```php
<?php
return [
    'BUNNY_LIBRARY_ID' => '…',
    'BUNNY_API_KEY'    => '…',
    'BUNNY_CDN_HOST'   => 'vz-….b-cdn.net',
    'BUNNY_TOKEN_KEY'  => '…',
];
```

6. Die GUID des Testvideos nennen.

- [ ] **Step 5: Probe laufen lassen**

Run: `php server/tests/bunny_probe.php ~/review-bunny.php <guid>`
Expected: alle Zeilen `ok`, am Ende `Probe bestanden.`

**Gate:** Wenn eine Zeile `FAIL` zeigt, stoppe den Bau und berichte Max die Ausgabe. Mögliche Auswege stehen in der Spec (Ansatz 2: MP4 im eigenen `<video>`). Notiere auch die Werte für `Content-Disposition` bei `original` und `framerate`. Sie entscheiden den offenen Punkt zum Dateinamen (Spec, Abschnitt Download) und helfen Phase 2.

---

### Task 3: Bunny-API-Client und Fake-Bunny

**Files:**
- Modify: `server/bunny.php` (anhängen)
- Create: `server/tests/fake_bunny.php`
- Create: `server/tests/config.test.php`
- Modify: `server/tests/unit.php` (vor der Markerzeile einfügen)

**Interfaces:**
- Consumes: `config()` aus Task 1
- Produces:
  - `class BunnyError extends RuntimeException` mit `public readonly int $status`
  - `bunny_valid_guid(string $guid): bool`
  - `bunny_map_status(int $status): string` liefert `ready`, `failed` oder `encoding`
  - `bunny_pick_mp4_height(?string $availableResolutions, int $max = 1080): ?int`
  - `bunny_request(string $method, string $path, ?array $body = null): array` (wirft `BunnyError`)
  - `bunny_create_video(string $title): string` (GUID)
  - `bunny_upload_signature(string $guid): array` mit Schlüsseln `endpoint`, `library_id`, `guid`, `expire`, `signature`
  - `bunny_video_info(string $guid): array` mit Schlüsseln `status`, `framerate` (`?float`), `mp4_height` (`?int`)
  - `bunny_delete_video(string $guid): void` (404 gilt als Erfolg)
  - `bunny_signed_playlist(string $guid): string`
  - `bunny_signed_file(string $guid, string $file, int $ttl): string`
  - Fake-Bunny unter `http://localhost:8091` mit den Steuer-Endpunkten `POST /_fake/reset`, `POST /_fake/fail-next`, `POST /_fake/status/<guid>`
  - Testkonfiguration `server/tests/config.test.php`, Admin-Passwort `smoke-test-passwort`

Abweichung zur Spec: `bunny_video_info()` liefert `mp4_height` (die eine passende Höhe) statt `mp4_heights`. Der Aufrufer braucht nur diesen Wert.

- [ ] **Step 1: Failing Tests einfügen**

In `server/tests/unit.php` vor `// --- weitere Tests hier einfügen ---`:

```php
echo "\nBunny-Status\n";
check('4 ist fertig', 'ready', bunny_map_status(4));
check('5 ist Fehler', 'failed', bunny_map_status(5));
check('6 ist Upload-Fehler', 'failed', bunny_map_status(6));
check('0 bleibt in Arbeit', 'encoding', bunny_map_status(0));
check('3 bleibt in Arbeit', 'encoding', bunny_map_status(3));
check('8 bleibt in Arbeit', 'encoding', bunny_map_status(8));

echo "\nMP4-Höhe\n";
check('höchstens 1080p', 1080, bunny_pick_mp4_height('360p,720p,1080p,2160p'));
check('kleines Original', 720, bunny_pick_mp4_height('240p,360p,720p'));
check('Reihenfolge egal', 720, bunny_pick_mp4_height('720p, 360p'));
check('nur 4K', null, bunny_pick_mp4_height('2160p'));
check('leer', null, bunny_pick_mp4_height(''));
check('null', null, bunny_pick_mp4_height(null));

echo "\nGUID\n";
check('gültige GUID', true, bunny_valid_guid('0f2d7c1e-1111-2222-3333-444455556666'));
check('Großbuchstaben', false, bunny_valid_guid('0F2D7C1E-1111-2222-3333-444455556666'));
check('Pfad-Trick', false, bunny_valid_guid('../videos'));
```

- [ ] **Step 2: Tests laufen lassen, sie müssen scheitern**

Run: `php server/tests/unit.php`
Expected: Fatal error, `bunny_map_status` undefiniert.

- [ ] **Step 3: API-Client an `server/bunny.php` anhängen**

```php
/** Fehler aus der Bunny-API. $status ist der HTTP-Status, 0 bei Netzwerkfehlern. */
final class BunnyError extends RuntimeException {
    public function __construct(string $message, public readonly int $status = 0) {
        parent::__construct($message, $status);
    }
}

function bunny_valid_guid(string $guid): bool {
    return (bool)preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', $guid);
}

/**
 * Bunny kennt neun Status-Werte (0 Created bis 8 JitPlaylistsCreated). Hier
 * zählen nur drei Zustände. Alles außer „fertig" und „Fehler" heißt: warten.
 * Auch 0 und 1 bleiben „encoding", weil Bunny den Upload kurz nach dem
 * letzten TUS-Stück manchmal noch nicht verbucht hat.
 */
function bunny_map_status(int $status): string {
    return match ($status) {
        4       => 'ready',
        5, 6    => 'failed',
        default => 'encoding',
    };
}

/** Höchste Auflösung aus availableResolutions („360p,720p,1080p"), höchstens $max. */
function bunny_pick_mp4_height(?string $availableResolutions, int $max = 1080): ?int {
    $best = null;
    foreach (explode(',', (string)$availableResolutions) as $res) {
        if (preg_match('/^\s*(\d+)p\s*$/', $res, $m)) {
            $h = (int)$m[1];
            if ($h <= $max && ($best === null || $h > $best)) {
                $best = $h;
            }
        }
    }
    return $best;
}

/** Ein Aufruf der Stream-API dieser Library. Wirft BunnyError bei jedem Fehler. */
function bunny_request(string $method, string $path, ?array $body = null): array {
    $cfg = config();
    $url = rtrim((string)$cfg['BUNNY_API_BASE'], '/')
        . '/library/' . rawurlencode((string)$cfg['BUNNY_LIBRARY_ID']) . $path;
    $headers = ['AccessKey: ' . $cfg['BUNNY_API_KEY'], 'Accept: application/json'];

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST  => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT        => 15,
    ]);
    if ($body !== null) {
        $headers[] = 'Content-Type: application/json';
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
    }
    curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);

    $raw    = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    if ($raw === false) {
        throw new BunnyError('Bunny nicht erreichbar: ' . curl_error($ch));
    }
    $data = json_decode((string)$raw, true);
    if ($status < 200 || $status >= 300) {
        $msg = is_array($data) && isset($data['Message']) ? (string)$data['Message'] : 'HTTP ' . $status;
        throw new BunnyError('Bunny meldet: ' . $msg, $status);
    }
    return is_array($data) ? $data : [];
}

function bunny_create_video(string $title): string {
    $data = bunny_request('POST', '/videos', ['title' => $title]);
    $guid = (string)($data['guid'] ?? '');
    if (!bunny_valid_guid($guid)) {
        throw new BunnyError('Bunny hat keine gültige Video-ID geliefert.');
    }
    return $guid;
}

/** Alles, was der Browser für den TUS-Upload braucht. Gilt 24 Stunden. */
function bunny_upload_signature(string $guid): array {
    $cfg    = config();
    $lib    = (string)$cfg['BUNNY_LIBRARY_ID'];
    $expire = time() + 24 * 3600;
    return [
        'endpoint'   => (string)$cfg['BUNNY_TUS_ENDPOINT'],
        'library_id' => $lib,
        'guid'       => $guid,
        'expire'     => $expire,
        'signature'  => bunny_tus_signature($lib, (string)$cfg['BUNNY_API_KEY'], $expire, $guid),
    ];
}

function bunny_video_info(string $guid): array {
    $d = bunny_request('GET', '/videos/' . rawurlencode($guid));
    return [
        'status'     => bunny_map_status((int)($d['status'] ?? 0)),
        'framerate'  => !empty($d['framerate']) ? (float)$d['framerate'] : null,
        'mp4_height' => !empty($d['hasMP4Fallback']) ? bunny_pick_mp4_height($d['availableResolutions'] ?? null) : null,
    ];
}

/** Löscht das Video. Ein 404 heißt „schon weg" und gilt als Erfolg. */
function bunny_delete_video(string $guid): void {
    try {
        bunny_request('DELETE', '/videos/' . rawurlencode($guid));
    } catch (BunnyError $e) {
        if ($e->status !== 404) {
            throw $e;
        }
    }
}

function bunny_cdn_url(string $guid, string $file): string {
    return 'https://' . config()['BUNNY_CDN_HOST'] . '/' . $guid . '/' . $file;
}

/** HLS-Playlist mit Verzeichnis-Token, gültig für alle Dateien unter /<guid>/. */
function bunny_signed_playlist(string $guid): string {
    $cfg = config();
    return bunny_sign_url(
        bunny_cdn_url($guid, 'playlist.m3u8'),
        (string)$cfg['BUNNY_TOKEN_KEY'],
        time() + (int)$cfg['VIDEO_URL_TTL'],
        '/' . $guid . '/',
        true
    );
}

/** Eine einzelne Datei (play_720p.mp4, original), Token im Query-String. */
function bunny_signed_file(string $guid, string $file, int $ttl): string {
    return bunny_sign_url(bunny_cdn_url($guid, $file), (string)config()['BUNNY_TOKEN_KEY'], time() + $ttl);
}
```

- [ ] **Step 4: Tests laufen lassen**

Run: `php server/tests/unit.php`
Expected: `21 bestanden, 0 fehlgeschlagen`

- [ ] **Step 5: Fake-Bunny schreiben**

Datei `server/tests/fake_bunny.php`:

```php
<?php
declare(strict_types=1);
/*
 * Nachbau der Bunny-Endpunkte, die bunny.php und admin.js nutzen. Nur für
 * lokale Tests:
 *
 *   php -S localhost:8091 server/tests/fake_bunny.php
 *
 * Zustand liegt in einer JSON-Datei im Temp-Verzeichnis. Steuerung:
 *   POST /_fake/reset              alles leeren
 *   POST /_fake/fail-next          nächste API-Anfrage antwortet mit 500
 *   POST /_fake/status/<guid>      Felder des Videos überschreiben, z. B.
 *                                  {"status":4,"hasMP4Fallback":true,"availableResolutions":"720p,1080p"}
 */
$store = sys_get_temp_dir() . '/fake_bunny.json';
$db = is_file($store)
    ? json_decode((string)file_get_contents($store), true)
    : ['videos' => [], 'tus' => [], 'fail_next' => false];
$save = function () use (&$db, $store): void {
    file_put_contents($store, json_encode($db));
};

$path   = (string)parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$method = $_SERVER['REQUEST_METHOD'];

function out(int $code, array $data): never {
    http_response_code($code);
    header('Content-Type: application/json');
    echo json_encode($data);
    exit;
}

function json_body(): array {
    return json_decode((string)file_get_contents('php://input'), true) ?: [];
}

// Der Admin läuft auf localhost:8080, der Fake auf 8091: TUS braucht CORS.
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, HEAD, PATCH, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: *');
header('Access-Control-Expose-Headers: Location, Upload-Offset, Upload-Length, Tus-Resumable');
if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

/* ---------- Steuerung ---------- */

if ($path === '/_fake/reset') {
    $db = ['videos' => [], 'tus' => [], 'fail_next' => false];
    $save();
    out(200, ['ok' => true]);
}
if ($path === '/_fake/fail-next') {
    $db['fail_next'] = true;
    $save();
    out(200, ['ok' => true]);
}
if (preg_match('#^/_fake/status/([0-9a-f-]{36})$#', $path, $m)) {
    if (!isset($db['videos'][$m[1]])) {
        out(404, ['Message' => 'Video not found']);
    }
    $db['videos'][$m[1]] = array_merge($db['videos'][$m[1]], json_body());
    $save();
    out(200, $db['videos'][$m[1]]);
}

/* ---------- TUS (nur das, was tus-js-client 4 braucht) ---------- */

if ($path === '/tusupload' && $method === 'POST') {
    $vid = $_SERVER['HTTP_VIDEOID'] ?? '';
    if (($_SERVER['HTTP_AUTHORIZATIONSIGNATURE'] ?? '') === '' || !isset($db['videos'][$vid])) {
        out(401, ['Message' => 'Unauthorized']);
    }
    $id = bin2hex(random_bytes(8));
    $db['tus'][$id] = ['video' => $vid, 'length' => (int)($_SERVER['HTTP_UPLOAD_LENGTH'] ?? 0), 'offset' => 0];
    $save();
    header('Tus-Resumable: 1.0.0');
    header('Location: /tusupload/' . $id);
    http_response_code(201);
    exit;
}
if (preg_match('#^/tusupload/([0-9a-f]{16})$#', $path, $m)) {
    $u = $db['tus'][$m[1]] ?? null;
    if ($u === null) {
        out(404, ['Message' => 'Upload not found']);
    }
    header('Tus-Resumable: 1.0.0');
    if ($method === 'HEAD') {
        header('Upload-Offset: ' . $u['offset']);
        header('Upload-Length: ' . $u['length']);
        header('Cache-Control: no-store');
        http_response_code(200);
        exit;
    }
    if ($method === 'PATCH') {
        $u['offset'] += strlen((string)file_get_contents('php://input'));
        $db['tus'][$m[1]] = $u;
        if ($u['offset'] >= $u['length']) {
            $db['videos'][$u['video']]['status'] = 1;
        }
        $save();
        header('Upload-Offset: ' . $u['offset']);
        http_response_code(204);
        exit;
    }
}

/* ---------- Stream-API ---------- */

if (($_SERVER['HTTP_ACCESSKEY'] ?? '') === '') {
    out(401, ['Message' => 'Unauthorized']);
}
if ($db['fail_next']) {
    $db['fail_next'] = false;
    $save();
    out(500, ['Message' => 'Simulierter Ausfall']);
}
if (preg_match('#^/library/[^/]+/videos$#', $path) && $method === 'POST') {
    $guid = sprintf('%s-%s-%s-%s-%s',
        bin2hex(random_bytes(4)), bin2hex(random_bytes(2)), bin2hex(random_bytes(2)),
        bin2hex(random_bytes(2)), bin2hex(random_bytes(6)));
    $db['videos'][$guid] = [
        'guid' => $guid, 'title' => (string)(json_body()['title'] ?? ''), 'status' => 0,
        'framerate' => 0, 'availableResolutions' => null, 'hasMP4Fallback' => false,
    ];
    $save();
    out(200, $db['videos'][$guid]);
}
if (preg_match('#^/library/[^/]+/videos/([0-9a-f-]{36})$#', $path, $m)) {
    if (!isset($db['videos'][$m[1]])) {
        out(404, ['Message' => 'Video not found']);
    }
    if ($method === 'GET') {
        out(200, $db['videos'][$m[1]]);
    }
    if ($method === 'DELETE') {
        unset($db['videos'][$m[1]]);
        $save();
        out(200, ['success' => true]);
    }
}
out(404, ['Message' => 'Not found']);
```

- [ ] **Step 6: Testkonfiguration anlegen**

Datei `server/tests/config.test.php`:

```php
<?php
// Konfiguration für die lokalen Smoke-Tests gegen den Fake-Bunny.
//   REVIEW_CONFIG="$PWD/server/tests/config.test.php" php -S localhost:8080 -t server server/index.php
// Admin-Passwort: smoke-test-passwort. Kein echter Wert, nur für localhost.
return [
    'ADMIN_PASSWORD_HASH' => '$2y$12$.rbBDRUkuai8PAyCnZ15Ze/hV062QS9w3JoDzPX3ZlkYS5eRpxAHy',
    'SERVER_SECRET'       => 'nur-fuer-lokale-tests',
    'DATA_DIR'            => sys_get_temp_dir() . '/review-smoke',
    'DB_PATH'             => sys_get_temp_dir() . '/review-smoke/review.sqlite',
    'PUBLIC_BASE_URL'     => 'http://localhost:8080',
    'BRAND_NAME'          => 'maxlamm',
    'BUNNY_LIBRARY_ID'    => '12345',
    'BUNNY_API_KEY'       => 'fake-api-key',
    'BUNNY_CDN_HOST'      => 'vz-fake.b-cdn.net',
    'BUNNY_TOKEN_KEY'     => 'fake-token-key',
    'BUNNY_API_BASE'      => 'http://localhost:8091',
    'BUNNY_TUS_ENDPOINT'  => 'http://localhost:8091/tusupload',
];
```

- [ ] **Step 7: Fake von Hand prüfen**

```bash
php -S localhost:8091 server/tests/fake_bunny.php > /tmp/fake.log 2>&1 &
sleep 1
curl -s -X POST localhost:8091/_fake/reset
curl -s -X POST -H 'AccessKey: x' -H 'Content-Type: application/json' -d '{"title":"t"}' localhost:8091/library/1/videos
kill %1
```

Expected: `{"ok":true}`, danach ein JSON mit `"guid":"…"` und `"status":0`.

- [ ] **Step 8: Commit**

```bash
git add server/bunny.php server/tests/unit.php server/tests/fake_bunny.php server/tests/config.test.php
git commit -m "Bunny: API-Client und Fake-Bunny für Tests"
```

---

### Task 4: Datenmodell und Admin-Backend

**Files:**
- Modify: `server/db.php` (Tabelle `projects`)
- Modify: `server/admin.php` (fast komplett, siehe Schritte)
- Modify: `server/api.php` (neue Funktion `refresh_video_status`)
- Modify: `server/index.php` (Routen, `require` von `bunny.php`)
- Modify: `server/.htaccess` (Include-Sperre um `bunny` erweitern)
- Modify: `server/tests/smoke.sh` (neu gefasst)

**Interfaces:**
- Consumes: alle `bunny_*`-Funktionen aus Task 3
- Produces:
  - `refresh_video_status(array $project): array` (api.php), gibt das Projekt mit aktuellem `video_status` zurück
  - `parse_download_mode(mixed $value): ?string` (admin.php)
  - Admin-Routen: `POST /admin/projects` (Body `title`, `download`, `password`) → `201 {ok, id, slug, url, upload}`; `GET /admin/projects/{id}/upload-signature` → `{upload}`; `POST /admin/projects/{id}/uploaded`; `POST /admin/projects/{id}/download` (Body `download`); `POST /admin/projects/{id}/delete`
  - `GET /admin/projects` liefert pro Projekt `id, slug, title, video_status, download, has_password, created_at, comment_count, open_count`
  - `smoke.sh` mit den Helfern `jfield`, `project_field`, `create_project`, `fake_status`, den Variablen `ID1 SLUG1 GUID1` (Review `smoke-1`, Download `mp4`, Status `ready`) und der Markerzeile `# --- weitere angemeldete Tests hier einfügen ---`

- [ ] **Step 1: Neues `smoke.sh` schreiben (Failing Tests)**

Ersetze `server/tests/smoke.sh` vollständig:

```bash
#!/usr/bin/env bash
#
# HTTP-Smoke-Tests. Erwartet einen laufenden Server.
#
#   ./server/tests/smoke.sh                          # gegen http://localhost:8080
#   ./server/tests/smoke.sh https://review.maxlamm.de
#
# Die angemeldeten Tests laufen nur lokal gegen den Fake-Bunny:
#   rm -rf "$(php -r 'echo sys_get_temp_dir();')/review-smoke"
#   php -S localhost:8091 server/tests/fake_bunny.php &
#   REVIEW_CONFIG="$PWD/server/tests/config.test.php" php -S localhost:8080 -t server server/index.php &
#   ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh
#
set -uo pipefail

BASE="${1:-http://localhost:8080}"
PASS=0
FAIL=0

check() {  # check <beschreibung> <erwartet> <tatsächlich>
  if [[ "$2" == "$3" ]]; then
    printf '  ok    %s\n' "$1"
    PASS=$((PASS + 1))
  else
    printf '  FAIL  %s (erwartet %s, bekommen %s)\n' "$1" "$2" "$3"
    FAIL=$((FAIL + 1))
  fi
}

code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

# Liest ein Feld aus JSON auf stdin. Verschachtelt mit Punkt: "upload.guid".
jfield() {
  php -r '$d = json_decode(stream_get_contents(STDIN), true);
    foreach (explode(".", $argv[1]) as $k) { $d = is_array($d) ? ($d[$k] ?? null) : null; }
    echo is_bool($d) ? ($d ? "true" : "false") : (is_array($d) ? json_encode($d) : (string)$d);' "$1"
}

echo "Smoke-Tests gegen $BASE"
echo

echo "Routing"
check "Startseite ohne Review"        404 "$(code "$BASE/")"
check "unbekannter Slug"              404 "$(code "$BASE/r/zzzzzzzzzzzzzzzz")"
check "zu kurzer Slug"                404 "$(code "$BASE/r/abc")"
check "unbekannter Pfad"              404 "$(code "$BASE/gibtsnicht")"
check "Login-Seite erreichbar"        200 "$(code "$BASE/admin")"

echo
echo "Includes sind keine Einstiegspunkte"
for f in config.php db.php auth.php api.php admin.php bunny.php views/review.php; do
  got="$(code "$BASE/$f")"
  # Unter Apache 403/404 (per .htaccess), unter `php -S` 200 mit leerem Body,
  # weil der Dev-Server keine .htaccess kennt. Beides ist hier akzeptabel;
  # relevant ist, dass nichts Verwertbares zurückkommt.
  if [[ "$got" == "403" || "$got" == "404" ]]; then
    printf '  ok    %s gesperrt (%s)\n' "$f" "$got"; PASS=$((PASS + 1))
  elif [[ "$BASE" == http://localhost* ]]; then
    printf '  ok    %s (%s, Dev-Server ohne .htaccess)\n' "$f" "$got"; PASS=$((PASS + 1))
  else
    printf '  FAIL  %s erreichbar (%s)\n' "$f" "$got"; FAIL=$((FAIL + 1))
  fi
done

echo
echo "Admin-Endpunkte ohne Session"
check "Projekte auflisten"   401 "$(code "$BASE/admin/projects")"
check "Projekt anlegen"      401 "$(code -X POST -H 'Content-Type: application/json' -d '{"title":"x","download":"off"}' "$BASE/admin/projects")"
check "Upload-Signatur"      401 "$(code "$BASE/admin/projects/1/upload-signature")"
check "Upload melden"        401 "$(code -X POST "$BASE/admin/projects/1/uploaded")"
check "Projekt löschen"      401 "$(code -X POST "$BASE/admin/projects/1/delete")"
check "Kommentar löschen"    401 "$(code -X POST "$BASE/admin/comments/1/delete")"

echo
echo "Alte Upload-Routen sind weg"
check "Upload starten"     404 "$(code -X POST -H 'Content-Type: application/json' -d '{"filename":"x.mp4","size":100}' "$BASE/admin/uploads")"
check "Chunk hochladen"    404 "$(code -X POST --data-binary 'x' "$BASE/admin/uploads/aaaaaaaaaaaaaaaa/chunks/0")"

echo
echo "Öffentliche API"
check "Review unbekannt"    404 "$(code "$BASE/api/review/zzzzzzzzzzzzzzzz")"
check "Kommentar auf unbekanntes Review" \
      404 "$(code -X POST -H 'Content-Type: application/json' -d '{"author":"a","body":"b"}' "$BASE/api/review/zzzzzzzzzzzzzzzz/comments")"

if [[ -n "${ADMIN_PASSWORD:-}" && -n "${FAKE_BUNNY:-}" ]]; then
  JAR="$(mktemp)"
  trap 'rm -f "$JAR"' EXIT

  CSRF="$(curl -s -c "$JAR" -X POST -H 'Content-Type: application/json' \
    -d "{\"password\":\"${ADMIN_PASSWORD}\"}" "$BASE/admin/login" | jfield csrf)"

  if [[ -z "$CSRF" ]]; then
    printf '  FAIL  %s\n' "Login mit ADMIN_PASSWORD fehlgeschlagen, angemeldete Tests übersprungen"
    FAIL=$((FAIL + 1))
  else
    auth_code() { curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H "X-CSRF-Token: $CSRF" "$@"; }
    auth_body() { curl -s -b "$JAR" -H "X-CSRF-Token: $CSRF" "$@"; }
    create_project() { auth_body -X POST -H 'Content-Type: application/json' -d "$1" "$BASE/admin/projects"; }
    fake_status() { curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -d "$2" "$FAKE_BUNNY/_fake/status/$1"; }
    project_field() {  # project_field <id> <feld>, liest aus GET /admin/projects
      auth_body "$BASE/admin/projects" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
        foreach ($d["projects"] ?? [] as $p) { if ((string)$p["id"] === $argv[1]) { $v = $p[$argv[2]] ?? "";
          echo is_bool($v) ? ($v ? "true" : "false") : $v; } }' "$1" "$2"
    }

    curl -s -o /dev/null -X POST "$FAKE_BUNNY/_fake/reset"

    echo
    echo "Admin mit Fake-Bunny"
    check "ungültige Download-Option" 422 \
      "$(auth_code -X POST -H 'Content-Type: application/json' -d '{"title":"x","download":"alles"}' "$BASE/admin/projects")"

    curl -s -o /dev/null -X POST "$FAKE_BUNNY/_fake/fail-next"
    check "Bunny-Ausfall beim Anlegen" 502 \
      "$(auth_code -X POST -H 'Content-Type: application/json' -d '{"title":"smoke-ausfall","download":"off"}' "$BASE/admin/projects")"
    check "kein Eintrag nach Ausfall" "" "$(auth_body "$BASE/admin/projects" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
      foreach ($d["projects"] ?? [] as $p) { if ($p["title"] === "smoke-ausfall") echo "da"; }')"

    P1="$(create_project '{"title":"smoke-1","download":"mp4"}')"
    ID1="$(echo "$P1" | jfield id)"
    SLUG1="$(echo "$P1" | jfield slug)"
    GUID1="$(echo "$P1" | jfield upload.guid)"
    check "Anlegen liefert TUS-Signatur" 64 "$(echo "$P1" | jfield upload.signature | tr -d '\n' | wc -c | tr -d ' ')"
    check "Status nach Anlegen" uploading "$(project_field "$ID1" video_status)"
    check "Upload-Signatur erneut holen" 200 "$(auth_code "$BASE/admin/projects/$ID1/upload-signature")"
    check "Upload melden" 200 "$(auth_code -X POST "$BASE/admin/projects/$ID1/uploaded")"
    check "Status nach Upload" encoding "$(project_field "$ID1" video_status)"
    fake_status "$GUID1" '{"status":4}'
    check "Status nach Encoding" ready "$(project_field "$ID1" video_status)"
    check "Upload-Signatur nach Upload" 409 "$(auth_code "$BASE/admin/projects/$ID1/upload-signature")"

    P2="$(create_project '{"title":"smoke-2","download":"off"}')"
    ID2="$(echo "$P2" | jfield id)"
    GUID2="$(echo "$P2" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID2/uploaded" > /dev/null
    fake_status "$GUID2" '{"status":5}'
    check "Encoding-Fehler" failed "$(project_field "$ID2" video_status)"

    check "Download-Option ändern" 200 \
      "$(auth_code -X POST -H 'Content-Type: application/json' -d '{"download":"original"}' "$BASE/admin/projects/$ID2/download")"
    check "Download-Option gespeichert" original "$(project_field "$ID2" download)"

    curl -s -o /dev/null -X POST "$FAKE_BUNNY/_fake/fail-next"
    check "Löschen bei Bunny-Ausfall" 502 "$(auth_code -X POST "$BASE/admin/projects/$ID2/delete")"
    check "Review bleibt nach Ausfall" failed "$(project_field "$ID2" video_status)"
    check "Löschen" 200 "$(auth_code -X POST "$BASE/admin/projects/$ID2/delete")"
    check "Video bei Bunny gelöscht" 404 "$(code -H 'AccessKey: x' "$FAKE_BUNNY/library/1/videos/$GUID2")"

    # Video im Bunny-Dashboard schon gelöscht: Löschen im Admin muss trotzdem klappen.
    P3="$(create_project '{"title":"smoke-3","download":"off"}')"
    ID3="$(echo "$P3" | jfield id)"
    GUID3="$(echo "$P3" | jfield upload.guid)"
    curl -s -o /dev/null -X DELETE -H 'AccessKey: x' "$FAKE_BUNNY/library/1/videos/$GUID3"
    check "Löschen, wenn Bunny 404 meldet" 200 "$(auth_code -X POST "$BASE/admin/projects/$ID3/delete")"

    # --- weitere angemeldete Tests hier einfügen ---

    auth_code -X POST "$BASE/admin/projects/$ID1/delete" > /dev/null   # aufräumen
  fi
else
  echo
  echo "  (Angemeldete Tests übersprungen. ADMIN_PASSWORD und FAKE_BUNNY setzen, siehe Kopf der Datei.)"
fi

echo
echo "$PASS bestanden, $FAIL fehlgeschlagen"
[[ $FAIL -eq 0 ]]
```

- [ ] **Step 2: Server starten und Tests laufen lassen, sie müssen scheitern**

```bash
rm -rf "$(php -r 'echo sys_get_temp_dir();')/review-smoke"
php -S localhost:8091 server/tests/fake_bunny.php > /tmp/fake.log 2>&1 &
REVIEW_CONFIG="$PWD/server/tests/config.test.php" php -S localhost:8080 -t server server/index.php > /tmp/dev.log 2>&1 &
sleep 1
ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh
```

Expected: mehrere `FAIL`, u. a. „Alte Upload-Routen sind weg" (heute 401) und „ungültige Download-Option".
Beide Server laufen für die restlichen Schritte weiter. Nach Änderungen an PHP-Dateien ist kein Neustart nötig.

- [ ] **Step 3: Schema in `server/db.php` ersetzen**

Ersetze den `CREATE TABLE IF NOT EXISTS projects`-Block durch:

```php
        $conn->exec('
            CREATE TABLE IF NOT EXISTS projects (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                slug          TEXT UNIQUE NOT NULL,
                title         TEXT NOT NULL,
                bunny_guid    TEXT UNIQUE NOT NULL,
                video_status  TEXT NOT NULL DEFAULT \'uploading\',
                download      TEXT NOT NULL DEFAULT \'off\',
                password_hash TEXT,
                created_at    TEXT NOT NULL,
                -- Phase 2, schon hier angelegt, damit später kein ALTER TABLE nötig ist
                password_version INTEGER NOT NULL DEFAULT 1,
                view_count       INTEGER NOT NULL DEFAULT 0,
                last_viewed_at   TEXT,
                fps              REAL,
                start_tc         TEXT NOT NULL DEFAULT \'01:00:00:00\'
            );
        ');
```

Lokale Altdaten passen nicht mehr zum Schema. Lösche die lokale Testdatenbank (gitignored, nur Entwicklungsdaten):

```bash
rm -f review-data/review.sqlite review-data/review.sqlite-wal review-data/review.sqlite-shm
```

- [ ] **Step 4: `refresh_video_status` in `server/api.php` ergänzen**

Füge nach `find_project()` ein:

```php
/**
 * Fragt Bunny nach dem Encoding-Stand, solange ein Review auf „encoding"
 * steht. Läuft im Admin und auf der Kundenseite: der Kunde soll sein Video
 * auch sehen, wenn gerade niemand den Admin offen hat.
 * Fehler bei Bunny lassen den alten Status stehen. Die Seite lädt trotzdem.
 */
function refresh_video_status(array $p): array {
    if ($p['video_status'] !== 'encoding') {
        return $p;
    }
    try {
        $info = bunny_video_info($p['bunny_guid']);
    } catch (BunnyError $e) {
        return $p;
    }
    if ($info['status'] !== 'encoding') {
        db_run('UPDATE projects SET video_status = :s WHERE id = :id', [':s' => $info['status'], ':id' => (int)$p['id']]);
        $p['video_status'] = $info['status'];
    }
    return $p;
}
```

- [ ] **Step 5: `server/admin.php` umbauen**

1. Lösche `video_extension_pattern()` und `parse_video_url()` samt Kommentaren.
2. Lösche den ganzen Abschnitt ab `/* ============================================================\n   Chunked Browser-Upload` bis zum Dateiende (Konstante `UPLOAD_CHUNK_SIZE`, `video_root()` bis `handle_upload_abort()`).
3. Ersetze `handle_list_projects`, `handle_create_project`, `handle_set_download` und `handle_delete_project` durch:

```php
function parse_download_mode(mixed $value): ?string {
    $value = (string)$value;
    return in_array($value, ['off', 'mp4', 'original'], true) ? $value : null;
}

function find_project_by_id(int $id): array {
    $p = db_one('SELECT * FROM projects WHERE id = :id', [':id' => $id]);
    if (!$p) {
        json_fail(404, 'Projekt nicht gefunden');
    }
    return $p;
}

/** GET /admin/projects */
function handle_list_projects(): never {
    $projects = db_all('SELECT * FROM projects ORDER BY created_at DESC');
    $out = [];
    foreach ($projects as $p) {
        $p = refresh_video_status($p);
        $counts = db_one(
            'SELECT COUNT(*) AS total, SUM(CASE WHEN done = 0 THEN 1 ELSE 0 END) AS open
               FROM comments WHERE project_id = :pid',
            [':pid' => (int)$p['id']]
        );
        $out[] = [
            'id'            => (int)$p['id'],
            'slug'          => $p['slug'],
            'title'         => $p['title'],
            'video_status'  => $p['video_status'],
            'download'      => $p['download'],
            'has_password'  => $p['password_hash'] !== null,
            'created_at'    => $p['created_at'],
            'comment_count' => (int)($counts['total'] ?? 0),
            'open_count'    => (int)($counts['open'] ?? 0),
        ];
    }
    json_out(['projects' => $out, 'share_base' => rtrim((string)config()['PUBLIC_BASE_URL'], '/')]);
}

/**
 * POST /admin/projects
 *
 * Legt zuerst das Video bei Bunny an, dann den Eintrag. Scheitert Bunny,
 * entsteht kein Eintrag. Der Browser lädt danach mit der Signatur direkt
 * zu Bunny hoch, die Datei läuft nie über diesen Server.
 */
function handle_create_project(array $body): never {
    $title = trim((string)($body['title'] ?? ''));
    if ($title === '' || mb_strlen($title) > 200) {
        json_fail(422, 'Bitte einen Titel angeben (max. 200 Zeichen).');
    }
    $download = parse_download_mode($body['download'] ?? 'off');
    if ($download === null) {
        json_fail(422, 'Ungültige Download-Option.');
    }
    $password = (string)($body['password'] ?? '');
    if (mb_strlen($password) > 200) {
        json_fail(422, 'Passwort zu lang (max. 200 Zeichen).');
    }

    try {
        $guid = bunny_create_video($title);
    } catch (BunnyError $e) {
        json_fail(502, $e->getMessage());
    }

    // Kollision ist bei 16 Zeichen aus 31 Zeichen (~79 Bit) praktisch
    // ausgeschlossen, aber UNIQUE würde sonst eine 500 werfen statt einer
    // brauchbaren Meldung.
    do {
        $slug = random_slug();
    } while (db_one('SELECT 1 FROM projects WHERE slug = :s', [':s' => $slug]) !== null);

    db_run(
        'INSERT INTO projects (slug, title, bunny_guid, video_status, download, password_hash, created_at)
         VALUES (:slug, :title, :guid, \'uploading\', :dl, :pw, :created)',
        [
            ':slug'    => $slug,
            ':title'   => $title,
            ':guid'    => $guid,
            ':dl'      => $download,
            ':pw'      => $password === '' ? null : password_hash($password, PASSWORD_DEFAULT),
            ':created' => now_iso(),
        ]
    );

    json_out([
        'ok'     => true,
        'id'     => db()->lastInsertRowID(),
        'slug'   => $slug,
        'url'    => rtrim((string)config()['PUBLIC_BASE_URL'], '/') . '/r/' . $slug,
        'upload' => bunny_upload_signature($guid),
    ], 201);
}

/** GET /admin/projects/<id>/upload-signature, für „Upload fortsetzen". */
function handle_upload_signature(int $id): never {
    $p = find_project_by_id($id);
    if ($p['video_status'] !== 'uploading') {
        json_fail(409, 'Das Video ist schon hochgeladen.');
    }
    json_out(['upload' => bunny_upload_signature($p['bunny_guid'])]);
}

/** POST /admin/projects/<id>/uploaded. Mehrfach aufrufbar. */
function handle_mark_uploaded(int $id): never {
    find_project_by_id($id);
    db_run(
        'UPDATE projects SET video_status = \'encoding\' WHERE id = :id AND video_status = \'uploading\'',
        [':id' => $id]
    );
    json_out(['ok' => true]);
}

/** POST /admin/projects/<id>/download */
function handle_set_download(int $id, array $body): never {
    $download = parse_download_mode($body['download'] ?? null);
    if ($download === null) {
        json_fail(422, 'Ungültige Download-Option.');
    }
    find_project_by_id($id);
    db_run('UPDATE projects SET download = :dl WHERE id = :id', [':dl' => $download, ':id' => $id]);
    json_out(['ok' => true]);
}

/**
 * POST /admin/projects/<id>/delete
 *
 * Erst bei Bunny löschen, dann hier. Andersherum bliebe bei einem Fehler ein
 * Video bei Bunny liegen, das niemand mehr sieht und das trotzdem Speicher kostet.
 */
function handle_delete_project(int $id): never {
    $p = find_project_by_id($id);
    try {
        bunny_delete_video($p['bunny_guid']);
    } catch (BunnyError $e) {
        json_fail(502, 'Video bei Bunny nicht gelöscht, das Review bleibt bestehen. ' . $e->getMessage());
    }
    db_run('DELETE FROM projects WHERE id = :id', [':id' => $id]);
    json_out(['ok' => true]);
}
```

4. Passe den Kopfkommentar von `handle_login` an: „…zwischen dem Internet und allen Kundenvideos" bleibt gültig, keine Änderung nötig.

- [ ] **Step 6: Routen in `server/index.php` anpassen**

1. Füge nach `require_once __DIR__ . '/db.php';` ein: `require_once __DIR__ . '/bunny.php';`
2. Lösche den ganzen Block `/* ---------- Chunked Upload ---------- */` mit seinen fünf Routen.
3. Füge nach der Route `POST /admin/projects` ein:

```php
if (preg_match('#^/admin/projects/(\d+)/upload-signature$#', $path, $m) && $method === 'GET') {
    require_admin();
    handle_upload_signature((int)$m[1]);
}

if (preg_match('#^/admin/projects/(\d+)/uploaded$#', $path, $m) && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_mark_uploaded((int)$m[1]);
}
```

- [ ] **Step 7: `server/.htaccess` anpassen**

Ersetze `RewriteRule ^(db|auth|api|admin|config)\.php$ - [R=404,L]` durch:

```apache
RewriteRule ^(db|auth|api|admin|bunny|config)\.php$ - [R=404,L]
```

- [ ] **Step 8: Tests laufen lassen**

Run: `ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh && php server/tests/unit.php`
Expected: beide ohne `FAIL`.

Zwischenstand: Ab hier bis Task 7 rendert `/r/<slug>` für Reviews ohne Passwort noch die alte `review.php` und wirft Warnungen (`allow_download`, `video_url` fehlen). Kein Test ruft diese Seite vorher auf. Task 7 behebt das.

- [ ] **Step 9: Commit**

```bash
git add server/db.php server/admin.php server/api.php server/index.php server/.htaccess server/tests/smoke.sh
git commit -m "Admin-Backend auf Bunny umgestellt, Chunked-Upload entfernt"
```

---

### Task 5: Admin-Frontend mit TUS-Upload

**Files:**
- Create: `server/assets/vendor/tus.min.js`
- Modify: `server/views/admin.php`
- Modify: `server/assets/admin.js` (vollständig ersetzt)
- Delete: `server/assets/upload.js`

**Interfaces:**
- Consumes: Admin-Routen aus Task 4. `POST /admin/projects` liefert `upload = {endpoint, library_id, guid, expire, signature}`.
- Produces: Admin-UI, die anlegt, hochlädt, fortsetzt, Status zeigt und Download-Option umstellt.

- [ ] **Step 1: tus-js-client einbinden**

```bash
mkdir -p server/assets/vendor
curl -fsSL -o server/assets/vendor/tus.min.js https://cdn.jsdelivr.net/npm/tus-js-client@4.3.1/dist/tus.min.js
head -c 200 server/assets/vendor/tus.min.js; echo
```

Expected: Die Datei beginnt mit JavaScript (kein HTML, kein `Couldn't find`).

- [ ] **Step 2: `server/views/admin.php` ersetzen**

```php
<?php
/** @var string $csrf */
?>
<main class="admin">
  <div class="admin__head">
    <div>
      <p class="section-label">Intern</p>
      <h1>Reviews</h1>
    </div>
    <button class="btn btn--ghost" id="logout">Abmelden</button>
  </div>

  <section class="card">
    <h2>Neues Review anlegen</h2>
    <div class="form-grid">
      <div>
        <label for="new-title">Titel (sieht der Kunde)</label>
        <input id="new-title" placeholder="z. B. Imagefilm Müller GmbH, Schnitt v2" maxlength="200">
      </div>

      <div>
        <label for="new-file">Videodatei</label>
        <input type="file" id="new-file" accept="video/*,.mov,.mxf">
        <p class="hint">
          Der Browser lädt direkt zu Bunny hoch, nicht über diesen Server. Bricht die Verbindung ab,
          steht das Review in der Liste unten auf „Upload offen". Dort dieselbe Datei erneut wählen,
          dann geht der Upload an der alten Stelle weiter.
        </p>
      </div>

      <div>
        <label for="new-dl">Download für den Kunden</label>
        <select id="new-dl">
          <option value="off">Kein Download</option>
          <option value="mp4">Ansichtskopie (MP4, bis 1080p)</option>
          <option value="original">Originaldatei</option>
        </select>
      </div>

      <div>
        <label for="new-pw">Passwort (optional)</label>
        <input id="new-pw" type="text" autocomplete="off" maxlength="200" placeholder="leer lassen für kein Passwort">
      </div>

      <div class="upload-progress" id="upload-progress" hidden>
        <div class="upload-progress__bar"><div class="upload-progress__fill" id="upload-fill"></div></div>
        <div class="upload-progress__row">
          <span id="upload-status"></span>
          <button type="button" class="btn btn--ghost" id="upload-cancel">Abbrechen</button>
        </div>
      </div>

      <div class="composer__actions">
        <span class="error" id="new-error"></span>
        <button class="btn" id="create">Review anlegen</button>
      </div>
    </div>
  </section>

  <section class="card">
    <div id="projects"><p class="muted">Lade …</p></div>
  </section>
</main>

<script type="application/json" id="boot"><?= json_encode(['csrf' => $csrf], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
<script src="/assets/vendor/tus.min.js"></script>
<script type="module" src="/assets/admin.js"></script>
```

- [ ] **Step 3: `server/assets/admin.js` ersetzen**

```js
const BOOT = JSON.parse(document.getElementById("boot").textContent);
const $ = (id) => document.getElementById(id);
let shareBase = "";
let pollTimer = null;

const STATUS_LABEL = {
  uploading: "Upload offen",
  encoding: "Wird verarbeitet …",
  ready: "Bereit",
  failed: "Fehler bei Bunny"
};

const DOWNLOAD_OPTIONS = [
  ["off", "Kein Download"],
  ["mp4", "Ansichtskopie"],
  ["original", "Original"]
];

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function fmtDate(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  } catch (e) { return ""; }
}

function formatBytes(n) {
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + " GB";
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
  return Math.round(n / 1024) + " KB";
}

function api(path, opts) {
  opts = opts || {};
  return fetch(path, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": BOOT.csrf },
    credentials: "same-origin",
    body: opts.body ? JSON.stringify(opts.body) : undefined
  }).then(function (r) {
    if (r.status === 401) {
      window.location.href = "/admin";
      throw new Error("Sitzung abgelaufen");
    }
    if (r.status === 204) return null;
    return r.json().catch(function () { return {}; }).then(function (data) {
      if (!r.ok) throw new Error(data.error || ("Fehler " + r.status));
      return data;
    });
  });
}

/* ---------- Upload zu Bunny (TUS) ---------- */

let activeCancel = null;

function showUploadUi() {
  $("upload-progress").hidden = false;
  $("upload-fill").style.width = "0%";
  $("upload-status").textContent = "Verbinde …";
}

function resetUploadUi() {
  $("upload-progress").hidden = true;
  $("upload-fill").style.width = "0%";
  $("upload-status").textContent = "";
  activeCancel = null;
}

function updateUploadUi(done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  $("upload-fill").style.width = pct + "%";
  $("upload-status").textContent = pct + " % · " + formatBytes(done) + " von " + formatBytes(total);
}

$("upload-cancel").addEventListener("click", function () {
  if (activeCancel) activeCancel();
});

/**
 * Lädt die Datei per TUS zu Bunny. Der Fingerprint enthält die Video-ID:
 * Ohne sie würde dieselbe Datei in einem zweiten Review den Upload des
 * ersten fortsetzen und im falschen Video landen.
 */
function tusUpload(file, sig) {
  return new Promise(function (resolve, reject) {
    const upload = new window.tus.Upload(file, {
      endpoint: sig.endpoint,
      retryDelays: [0, 3000, 5000, 10000, 20000, 60000],
      headers: {
        AuthorizationSignature: sig.signature,
        AuthorizationExpire: String(sig.expire),
        LibraryId: String(sig.library_id),
        VideoId: sig.guid
      },
      metadata: { filetype: file.type || "video/mp4", title: file.name },
      fingerprint: function (f) {
        return Promise.resolve(["bunny", sig.guid, f.name, f.size, f.lastModified].join("-"));
      },
      removeFingerprintOnSuccess: true,
      onProgress: updateUploadUi,
      onError: reject,
      onSuccess: resolve
    });
    activeCancel = function () {
      upload.abort();
      const err = new Error("Upload abgebrochen");
      err.name = "AbortError";
      reject(err);
    };
    upload.findPreviousUploads().then(function (previous) {
      if (previous.length) upload.resumeFromPreviousUpload(previous[0]);
      upload.start();
    });
  });
}

/** Upload ausführen und dem Server das Ende melden. */
async function uploadToProject(file, projectId, sig) {
  showUploadUi();
  try {
    await tusUpload(file, sig);
    await api("/admin/projects/" + projectId + "/uploaded", { method: "POST" });
  } finally {
    resetUploadUi();
  }
}

/* ---------- Projektliste ---------- */

function downloadSelect(p) {
  return '<select data-dl="' + p.id + '" title="Download für den Kunden">' +
    DOWNLOAD_OPTIONS.map(function (o) {
      return '<option value="' + o[0] + '"' + (p.download === o[0] ? " selected" : "") + '>' + o[1] + '</option>';
    }).join("") + '</select>';
}

function rowActions(p) {
  let html = "";
  if (p.video_status === "ready") {
    html += '<button class="btn btn--quiet" data-copy="' + esc(p.slug) + '">Link kopieren</button>' +
            '<button class="btn btn--quiet" data-open="' + esc(p.slug) + '">Ansehen</button>';
  }
  if (p.video_status === "uploading") {
    html += '<label class="btn btn--quiet">Upload fortsetzen' +
            '<input type="file" hidden data-resume="' + p.id + '"></label>';
  }
  html += downloadSelect(p);
  html += '<button class="btn btn--ghost" data-del="' + p.id + '" data-title="' + esc(p.title) + '">' +
          (p.video_status === "uploading" ? "Verwerfen" : "Löschen") + '</button>';
  return html;
}

function renderProjects() {
  const wrap = $("projects");
  if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }

  return api("/admin/projects").then(function (data) {
    shareBase = data.share_base;
    const projects = data.projects || [];

    if (!projects.length) {
      wrap.innerHTML = '<h2>Reviews</h2><p class="muted">Noch keine Reviews angelegt.</p>';
      return;
    }

    wrap.innerHTML = '<h2>Reviews</h2><table class="table">' +
      '<thead><tr><th>Titel</th><th class="hide-sm">Erstellt</th><th>Status</th><th>Kommentare</th><th></th></tr></thead><tbody>' +
      projects.map(function (p) {
        return '<tr>' +
          '<td><strong>' + esc(p.title) + '</strong>' +
            (p.has_password ? ' <span class="badge">Passwort</span>' : '') + '</td>' +
          '<td class="hide-sm">' + fmtDate(p.created_at) + '</td>' +
          '<td>' + esc(STATUS_LABEL[p.video_status] || p.video_status) + '</td>' +
          '<td>' + p.comment_count +
            (p.open_count ? ' <span class="badge">' + p.open_count + ' offen</span>' : '') + '</td>' +
          '<td><div class="row-actions">' + rowActions(p) + '</div></td>' +
        '</tr>';
      }).join("") +
      '</tbody></table>';

    wrap.querySelectorAll("[data-copy]").forEach(function (b) {
      b.addEventListener("click", function () {
        const link = shareBase + "/r/" + b.getAttribute("data-copy");
        (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject())
          .then(function () {
            b.textContent = "Kopiert";
            setTimeout(function () { b.textContent = "Link kopieren"; }, 1600);
          })
          .catch(function () { window.prompt("Link zum Kopieren:", link); });
      });
    });

    wrap.querySelectorAll("[data-open]").forEach(function (b) {
      b.addEventListener("click", function () {
        window.open("/r/" + b.getAttribute("data-open"), "_blank", "noopener");
      });
    });

    wrap.querySelectorAll("select[data-dl]").forEach(function (s) {
      const before = s.value;
      s.addEventListener("change", function () {
        api("/admin/projects/" + s.getAttribute("data-dl") + "/download", {
          method: "POST",
          body: { download: s.value }
        }).catch(function (e) {
          s.value = before;
          window.alert(e.message);
        });
      });
    });

    wrap.querySelectorAll("input[data-resume]").forEach(function (input) {
      input.addEventListener("change", async function () {
        const file = input.files[0];
        if (!file) return;
        const id = input.getAttribute("data-resume");
        try {
          const res = await api("/admin/projects/" + id + "/upload-signature");
          await uploadToProject(file, id, res.upload);
        } catch (e) {
          if (e.name !== "AbortError") window.alert(e.message);
        }
        renderProjects();
      });
    });

    wrap.querySelectorAll("[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (!window.confirm('Review „' + b.getAttribute("data-title") +
            '" samt aller Kommentare löschen?\n\nDas Video wird auch bei Bunny gelöscht.')) return;
        api("/admin/projects/" + b.getAttribute("data-del") + "/delete", { method: "POST" })
          .then(renderProjects)
          .catch(function (e) { window.alert(e.message); });
      });
    });

    // Solange Bunny noch encodet, alle 15 Sekunden nachsehen.
    if (projects.some(function (p) { return p.video_status === "encoding"; })) {
      pollTimer = setTimeout(renderProjects, 15000);
    }
  }).catch(function (e) {
    wrap.innerHTML = '<p class="error">' + esc(e.message) + '</p>';
  });
}

/* ---------- Neues Review anlegen ---------- */

function resetCreateForm() {
  $("new-title").value = "";
  $("new-file").value = "";
  $("new-dl").value = "off";
  $("new-pw").value = "";
}

$("create").addEventListener("click", async function () {
  const errEl = $("new-error");
  const btn = $("create");
  errEl.textContent = "";

  const file = $("new-file").files[0];
  if (!file) { errEl.textContent = "Bitte eine Videodatei auswählen."; return; }

  btn.disabled = true;
  try {
    const res = await api("/admin/projects", {
      method: "POST",
      body: { title: $("new-title").value.trim(), download: $("new-dl").value, password: $("new-pw").value }
    });
    renderProjects();
    await uploadToProject(file, res.id, res.upload);
    resetCreateForm();
  } catch (e) {
    if (e.name !== "AbortError") errEl.textContent = e.message;
  } finally {
    btn.disabled = false;
    renderProjects();
  }
});

$("logout").addEventListener("click", function () {
  api("/admin/logout", { method: "POST" }).finally(function () {
    window.location.href = "/admin";
  });
});

renderProjects();
```

- [ ] **Step 4: `upload.js` löschen**

```bash
git rm server/assets/upload.js
```

- [ ] **Step 5: Im Browser gegen den Fake prüfen**

Fake und Dev-Server mit `config.test.php` laufen aus Task 4. Öffne `http://localhost:8080/admin`, Passwort `smoke-test-passwort`. Erzeuge eine Testdatei: `mkfile 20m /tmp/test-a.mp4` (macOS).

1. Review „A" mit `/tmp/test-a.mp4` anlegen. Erwartung: Fortschrittsleiste bis 100 %, danach Status „Wird verarbeitet …".
2. `curl -s localhost:8091/_fake/reset` NICHT ausführen. Stattdessen den Status im Fake setzen: GUID aus `cat "$(php -r 'echo sys_get_temp_dir();')/fake_bunny.json"` lesen, dann `curl -s -X POST -H 'Content-Type: application/json' -d '{"status":4}' localhost:8091/_fake/status/<guid>`. Erwartung: Nach spätestens 15 Sekunden steht „Bereit" mit „Link kopieren".
3. Review „B" mit derselben Datei anlegen, nach ca. 30 % „Abbrechen" klicken. Erwartung: Liste zeigt „B" mit „Upload offen".
4. Bei „B" über „Upload fortsetzen" dieselbe Datei wählen. Erwartung: Der Fortschritt startet bei ca. 30 %, nicht bei 0 %.
5. In `fake_bunny.json` prüfen: Unter `tus` gibt es für „A" und „B" je einen eigenen Eintrag mit unterschiedlichem `video`. Das belegt, dass der Fingerprint die Video-ID enthält.
6. Download-Auswahl bei „A" auf „Original" stellen und Seite neu laden. Erwartung: Auswahl bleibt „Original".
7. „B" verwerfen. Erwartung: Zeile verschwindet, Video fehlt in `fake_bunny.json`.

Hinweis: Der Fake akzeptiert jede Datei. Ein Abbruch bei 30 % ist bei 20 MB lokal schwer zu treffen. Falls der Upload zu schnell ist, drossle in den Chrome-DevTools das Netzwerk auf „Slow 4G".

- [ ] **Step 6: Smoke-Tests wiederholen**

Run: `ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh`
Expected: kein `FAIL`.

- [ ] **Step 7: Commit**

```bash
git add server/assets/vendor/tus.min.js server/views/admin.php server/assets/admin.js
git commit -m "Admin: Upload per TUS direkt zu Bunny, Status und Fortsetzen"
```

---

### Task 6: Passwortschutz und Freigabeprüfung

**Files:**
- Modify: `server/api.php`
- Modify: `server/index.php`
- Create: `server/views/unlock.php`
- Create: `server/assets/unlock.js`
- Modify: `server/tests/smoke.sh` (vor der Markerzeile einfügen)

**Interfaces:**
- Consumes: `projects.password_hash`, `projects.password_version` (Task 4), `is_admin()`, `start_session()`, `rate_limit_*` (auth.php)
- Produces:
  - `has_review_access(array $p): bool`
  - `load_review(string $slug): array` (404 ohne Projekt, 403 ohne Freigabe)
  - `POST /api/review/{slug}/unlock` (Body `password`) → 200, 401, 429
  - `$_SESSION['unlocked'][$slug]` enthält die `password_version` zum Zeitpunkt der Freigabe
  - Variablen `ID4 SLUG4 GUID4` und Markerzeile `# --- weitere Passwort-Tests hier einfügen ---` in `smoke.sh`

- [ ] **Step 1: Failing Tests einfügen**

In `server/tests/smoke.sh` vor `# --- weitere angemeldete Tests hier einfügen ---`:

```bash
    echo
    echo "Passwortschutz"
    P4="$(create_project '{"title":"smoke-pw","download":"mp4","password":"geheim-123"}')"
    ID4="$(echo "$P4" | jfield id)"
    SLUG4="$(echo "$P4" | jfield slug)"
    GUID4="$(echo "$P4" | jfield upload.guid)"
    check "Liste zeigt Passwort" true "$(project_field "$ID4" has_password)"
    check "Seite fragt nach Passwort" 1 "$(curl -s "$BASE/r/$SLUG4" | grep -c 'Passwort erforderlich')"
    check "Kommentare lesen ohne Passwort" 403 "$(code "$BASE/api/review/$SLUG4")"
    check "Kommentar schreiben ohne Passwort" 403 \
      "$(code -X POST -H 'Content-Type: application/json' -d '{"author":"a","body":"b"}' "$BASE/api/review/$SLUG4/comments")"
    check "Erledigt setzen ohne Passwort" 403 \
      "$(code -X POST -H 'Content-Type: application/json' -d '{"done":true}' "$BASE/api/review/$SLUG4/comments/1/done")"
    check "falsches Passwort" 401 \
      "$(code -X POST -H 'Content-Type: application/json' -d '{"password":"falsch"}' "$BASE/api/review/$SLUG4/unlock")"
    CJAR="$(mktemp)"
    check "richtiges Passwort" 200 "$(curl -s -o /dev/null -w '%{http_code}' -c "$CJAR" -b "$CJAR" \
      -X POST -H 'Content-Type: application/json' -d '{"password":"geheim-123"}' "$BASE/api/review/$SLUG4/unlock")"
    check "Kommentare lesen mit Freigabe" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b "$CJAR" "$BASE/api/review/$SLUG4")"
    check "Admin braucht kein Passwort" 200 "$(auth_code "$BASE/api/review/$SLUG4")"
    check "Review ohne Passwort ist offen" 200 "$(code "$BASE/api/review/$SLUG1")"
    # --- weitere Passwort-Tests hier einfügen ---
    rm -f "$CJAR"
    auth_code -X POST "$BASE/admin/projects/$ID4/delete" > /dev/null
```

- [ ] **Step 2: Tests laufen lassen, sie müssen scheitern**

Run: `ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh`
Expected: `FAIL` bei „Seite fragt nach Passwort", „Kommentare lesen ohne Passwort" und den folgenden.

Hinweis: Die Bremse für Fehlversuche zählt 10 pro Stunde. Wenn die Tests oft hintereinander laufen, vorher `rm -rf "$(php -r 'echo sys_get_temp_dir();')/review-smoke"` ausführen.

- [ ] **Step 3: Freigabeprüfung in `server/api.php`**

Ersetze den Dateikopf-Kommentar (Zeilen 4 bis 10) durch:

```php
/**
 * Öffentliche Endpunkte. Zugang ist der unerratbare Slug. Hat ein Review ein
 * Passwort, braucht jeder Endpunkt zusätzlich eine Freigabe in der Session.
 * Das gilt für alle Endpunkte, nicht nur für die Seite: sonst ließen sich
 * Kommentare oder Video-URLs ohne Passwort direkt über die API holen.
 */
```

Füge nach `find_project()` ein:

```php
/**
 * Freigegeben ist ein Review ohne Passwort, jeder Admin und jede Session,
 * die das Passwort in der aktuellen password_version eingegeben hat. Ändert
 * Max das Passwort (Phase 2), steigt die Version und alte Freigaben enden.
 */
function has_review_access(array $p): bool {
    if ($p['password_hash'] === null || is_admin()) {
        return true;
    }
    return ($_SESSION['unlocked'][$p['slug']] ?? null) === (int)$p['password_version'];
}

/** Projekt laden und Freigabe prüfen. Für alle JSON-Endpunkte eines Reviews. */
function load_review(string $slug): array {
    $p = find_project($slug);
    if (!$p) {
        json_fail(404, 'Review nicht gefunden');
    }
    if (!has_review_access($p)) {
        json_fail(403, 'Passwort erforderlich');
    }
    return $p;
}

/** POST /api/review/<slug>/unlock */
function handle_unlock(string $slug, array $body): never {
    $p = find_project($slug);
    if (!$p) {
        json_fail(404, 'Review nicht gefunden');
    }
    if ($p['password_hash'] === null) {
        json_out(['ok' => true]);
    }
    // Wie beim Admin-Login: nur Fehlversuche zählen.
    if (rate_limit_exceeded('unlock', 10)) {
        json_fail(429, 'Zu viele Fehlversuche. Bitte in einer Stunde erneut versuchen.');
    }
    if (!password_verify((string)($body['password'] ?? ''), $p['password_hash'])) {
        rate_limit_count('unlock');
        json_fail(401, 'Passwort falsch');
    }
    start_session();
    session_regenerate_id(true);
    $_SESSION['unlocked'][$slug] = (int)$p['password_version'];
    json_out(['ok' => true]);
}
```

Ersetze in `handle_review_get`, `handle_add_comment` und `handle_set_done` jeweils den Block

```php
    $p = find_project($slug);
    if (!$p) {
        json_fail(404, 'Review nicht gefunden');
    }
```

durch `$p = load_review($slug);`.

Ersetze in `handle_review_get` das `project`-Array durch:

```php
        'project' => [
            'title'    => $p['title'],
            'download' => $p['download'],
        ],
```

- [ ] **Step 4: Route und Seite in `server/index.php`**

Füge im Block „Öffentliche API" ein:

```php
if (preg_match('#^/api/review/([a-z0-9]{10,32})/unlock$#', $path, $m) && $method === 'POST') {
    handle_unlock($m[1], read_json_body());
}
```

Ersetze in der Route `/r/…` die Zeilen nach `render_notice('Review nicht gefunden', …)` bis vor `render_page(__DIR__ . '/views/review.php'` durch:

```php
    if (!has_review_access($project)) {
        render_page(__DIR__ . '/views/unlock.php', ['pageTitle' => 'Passwort erforderlich', 'slug' => $m[1]]);
    }
```

(Die Weiche für den Video-Status folgt in Task 7.)

- [ ] **Step 5: `server/views/unlock.php` anlegen**

```php
<?php
/** @var string $slug */
?>
<main class="narrow">
  <p class="section-label">Review</p>
  <h1>Passwort erforderlich</h1>
  <div class="card">
    <form class="form-grid" id="unlock-form" data-slug="<?= e($slug) ?>">
      <div>
        <label for="password">Passwort</label>
        <input id="password" type="password" autocomplete="current-password" required>
      </div>
      <span class="error" id="unlock-error"></span>
      <button class="btn" type="submit">Öffnen</button>
    </form>
  </div>
</main>
<script src="/assets/unlock.js" defer></script>
```

- [ ] **Step 6: `server/assets/unlock.js` anlegen**

```js
(function () {
  "use strict";

  var form = document.getElementById("unlock-form");
  var errEl = document.getElementById("unlock-error");
  var slug = form.getAttribute("data-slug");

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    errEl.textContent = "";
    var btn = form.querySelector("button[type=submit]");
    btn.disabled = true;

    fetch("/api/review/" + slug + "/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ password: document.getElementById("password").value })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) throw new Error(data.error || ("Fehler " + r.status));
        return data;
      });
    }).then(function () {
      // Neu laden: der Server rendert jetzt die Review-Seite samt signierter Video-URL.
      window.location.reload();
    }).catch(function (e) {
      errEl.textContent = e.message;
      btn.disabled = false;
    });
  });
})();
```

- [ ] **Step 7: Tests laufen lassen**

Run: `ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh`
Expected: kein `FAIL`.

- [ ] **Step 8: Commit**

```bash
git add server/api.php server/index.php server/views/unlock.php server/assets/unlock.js server/tests/smoke.sh
git commit -m "Passwortschutz pro Review, Freigabe für alle Review-Endpunkte"
```

---

### Task 7: Wiedergabe über HLS mit stiller Erneuerung

**Files:**
- Create: `server/assets/vendor/hls.light.min.js`
- Create: `server/views/processing.php`
- Modify: `server/api.php` (Handler `handle_video_url`)
- Modify: `server/index.php` (Route, Status-Weiche in `/r/`)
- Modify: `server/views/review.php`
- Modify: `server/assets/app.js`
- Modify: `server/tests/smoke.sh`

**Interfaces:**
- Consumes: `load_review()`, `has_review_access()` (Task 6), `refresh_video_status()` (Task 4), `bunny_signed_playlist()` (Task 3)
- Produces:
  - `GET /api/review/{slug}/video-url` → `200 {url}`, 403 ohne Freigabe, 409 wenn nicht `ready`
  - `review.php` bekommt die Variable `$videoUrl`. `BOOT` enthält `videoUrl` und `download` statt `allowDownload`.
  - Variablen `ID5 SLUG5 GUID5` (Review `smoke-play`, Download `off`, Status `ready`) in `smoke.sh`

- [ ] **Step 1: Failing Tests einfügen**

In `server/tests/smoke.sh` vor `# --- weitere Passwort-Tests hier einfügen ---`:

```bash
    check "Video-URL ohne Passwort" 403 "$(code "$BASE/api/review/$SLUG4/video-url")"
```

Vor `# --- weitere angemeldete Tests hier einfügen ---`:

```bash
    echo
    echo "Wiedergabe"
    P5="$(create_project '{"title":"smoke-play","download":"off"}')"
    ID5="$(echo "$P5" | jfield id)"
    SLUG5="$(echo "$P5" | jfield slug)"
    GUID5="$(echo "$P5" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID5/uploaded" > /dev/null
    check "Video-URL vor Encoding" 409 "$(code "$BASE/api/review/$SLUG5/video-url")"
    check "Seite während Encoding" 1 "$(curl -s "$BASE/r/$SLUG5" | grep -c 'wird verarbeitet')"
    fake_status "$GUID5" '{"status":4}'
    # Kein Admin-Aufruf dazwischen: die Kundenseite muss den Status selbst holen.
    check "Seite nach Encoding enthält Playlist" 1 "$(curl -s "$BASE/r/$SLUG5" | grep -c 'bcdn_token=HS256-')"
    VURL="$(curl -s "$BASE/api/review/$SLUG5/video-url" | jfield url)"
    check "Video-URL mit Verzeichnis-Token" 1 "$(echo "$VURL" | grep -c "token_path=%2F$GUID5%2F")"
    check "Video-URL zeigt auf Playlist" 1 "$(echo "$VURL" | grep -c "/$GUID5/playlist.m3u8$")"

    P6="$(create_project '{"title":"smoke-fail","download":"off"}')"
    ID6="$(echo "$P6" | jfield id)"
    SLUG6="$(echo "$P6" | jfield slug)"
    GUID6="$(echo "$P6" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID6/uploaded" > /dev/null
    fake_status "$GUID6" '{"status":5}'
    check "Seite bei Encoding-Fehler" 1 "$(curl -s "$BASE/r/$SLUG6" | grep -c 'nicht verfügbar')"
    auth_code -X POST "$BASE/admin/projects/$ID6/delete" > /dev/null
```

Ersetze die Aufräumzeile am Ende des angemeldeten Blocks durch:

```bash
    auth_code -X POST "$BASE/admin/projects/$ID1/delete" > /dev/null   # aufräumen
    auth_code -X POST "$BASE/admin/projects/$ID5/delete" > /dev/null
```

- [ ] **Step 2: Tests laufen lassen, sie müssen scheitern**

Run: `ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh`
Expected: `FAIL` bei „Video-URL ohne Passwort" (404 statt 403) und den Wiedergabe-Tests.

- [ ] **Step 3: hls.js einbinden**

```bash
curl -fsSL -o server/assets/vendor/hls.light.min.js https://cdn.jsdelivr.net/npm/hls.js@1.7.3/dist/hls.light.min.js
head -c 200 server/assets/vendor/hls.light.min.js; echo
```

Expected: Die Datei beginnt mit JavaScript.

- [ ] **Step 4: Handler in `server/api.php`**

```php
/** GET /api/review/<slug>/video-url, frisch signiert. app.js holt sie nach einem 403 von Bunny. */
function handle_video_url(string $slug): never {
    $p = refresh_video_status(load_review($slug));
    if ($p['video_status'] !== 'ready') {
        json_fail(409, 'Das Video ist noch nicht fertig.');
    }
    json_out(['url' => bunny_signed_playlist($p['bunny_guid'])]);
}
```

- [ ] **Step 5: Routen in `server/index.php`**

Im Block „Öffentliche API":

```php
if (preg_match('#^/api/review/([a-z0-9]{10,32})/video-url$#', $path, $m) && $method === 'GET') {
    handle_video_url($m[1]);
}
```

In der Route `/r/…` ersetze alles ab der Passwortweiche bis zum Ende des `if`-Blocks durch:

```php
    if (!has_review_access($project)) {
        render_page(__DIR__ . '/views/unlock.php', ['pageTitle' => 'Passwort erforderlich', 'slug' => $m[1]]);
    }
    $project = refresh_video_status($project);
    if ($project['video_status'] === 'failed') {
        render_notice(
            'Video nicht verfügbar',
            'Beim Verarbeiten des Videos ist ein Fehler aufgetreten. Bitte melde dich bei ' . config()['BRAND_NAME'] . '.',
            503
        );
    }
    if ($project['video_status'] !== 'ready') {
        render_page(__DIR__ . '/views/processing.php', ['pageTitle' => $project['title'], 'project' => $project]);
    }
    render_page(__DIR__ . '/views/review.php', [
        'pageTitle' => $project['title'],
        'slug'      => $m[1],
        'project'   => $project,
        'videoUrl'  => bunny_signed_playlist($project['bunny_guid']),
        // Der Betreiber sieht im Review zusätzlich Löschen-Knöpfe an den
        // Kommentaren, so wie im Original.
        'isAdmin'   => is_admin(),
        'csrf'      => is_admin() ? csrf_token() : null,
    ]);
}
```

- [ ] **Step 6: `server/views/processing.php` anlegen**

```php
<?php
/** @var array $project */
?>
<main class="narrow">
  <p class="section-label">Review</p>
  <h1><?= e($project['title']) ?></h1>
  <div class="card">
    <p>Das Video wird verarbeitet. Die Seite lädt sich in 30 Sekunden selbst neu.</p>
  </div>
</main>
<script>setTimeout(function () { window.location.reload(); }, 30000);</script>
```

- [ ] **Step 7: `server/views/review.php` anpassen**

1. Ersetze den ganzen Block `<div class="player"> … </div>` (das `<video>` mit `src` darin) durch:

```php
      <div class="player">
        <video id="player" controls playsinline preload="metadata" controlslist="nodownload"></video>
      </div>
      <p class="error" id="player-error" hidden>Das Video lässt sich gerade nicht laden. Bitte lade die Seite neu.</p>
```

2. Lösche den Block `<?php if ($project['allow_download']): ?> … <?php endif; ?>` vollständig. Der Download kommt in Task 8 zurück.

3. Ersetze das `boot`-JSON durch:

```php
<script type="application/json" id="boot"><?= json_encode([
    'slug'     => $slug,
    'videoUrl' => $videoUrl,
    'isAdmin'  => (bool)$isAdmin,
    'csrf'     => $csrf,
], JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
```

- [ ] **Step 8: `server/assets/app.js` anpassen**

1. Ersetze den Dateikopf-Kommentar durch:

```js
/* ============================================================
   Kundenansicht.

   Portiert aus dem Original-Kit (Base64-Block in
   ARCHIV-original/einbett-code.html). Das Video kommt als HLS-Playlist von
   Bunny Stream. Safari spielt HLS selbst, alle anderen Browser über
   hls.js (assets/vendor). Die Playlist-URL ist signiert und läuft ab.
   Meldet Bunny einen 403, holt die Seite still eine neue URL.
   ============================================================ */
```

2. Ergänze im `state`-Objekt nach `videoEl: null,`:

```js
    hls: null,
    nativeHls: false,
    refreshing: false,
    lastRefreshAt: 0,
```

3. Ersetze `function initPlayer() { … }` vollständig durch:

```js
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
  // Ablauf liegt. Dann eine Meldung statt einer Endlosschleife.
  function refreshSource() {
    if (state.refreshing) return;
    var now = Date.now();
    if (now - state.lastRefreshAt < 30000) {
      showPlayerError();
      return;
    }
    state.refreshing = true;
    state.lastRefreshAt = now;
    var v = state.videoEl;
    var at = v.currentTime || 0;
    var wasPlaying = !v.paused;
    api("/api/review/" + BOOT.slug + "/video-url")
      .then(function (d) { attachSource(d.url, at, wasPlaying); })
      .catch(showPlayerError)
      .finally(function () { state.refreshing = false; });
  }

  function initPlayer() {
    var v = $("player");
    if (!v) return;
    state.videoEl = v;
    v.addEventListener("loadedmetadata", function () {
      state.duration = v.duration || 0;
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
    });

    state.nativeHls = v.canPlayType("application/vnd.apple.mpegurl") !== "";
    if (state.nativeHls) {
      // Safari meldet keinen HTTP-Status. Netzwerk- und Quellfehler (2, 4)
      // bekommen deshalb genau einen Erneuerungsversuch.
      v.addEventListener("error", function () {
        if (v.error && (v.error.code === 2 || v.error.code === 4)) refreshSource();
      });
      attachSource(BOOT.videoUrl, null, false);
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
```

4. Lösche den Abschnitt `/* ---------- Download ---------- */` mit `isSameOrigin()` und `downloadVideo()`.

5. Lösche in `init()` die zwei Zeilen:

```js
    var dl = $("download");
    if (dl) dl.addEventListener("click", function () { downloadVideo(dl); });
```

- [ ] **Step 9: Tests laufen lassen**

Run: `ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh`
Expected: kein `FAIL`.

- [ ] **Step 10: Im Browser prüfen**

Öffne die Review-Seite von „A" aus Task 5 in Chrome (Link aus dem Admin). Erwartung: Seite lädt, im Netzwerk-Tab gibt es eine Anfrage an `vz-fake.b-cdn.net/bcdn_token=…/playlist.m3u8`. Sie scheitert, weil der Host nicht existiert. Danach folgt genau eine Anfrage an `/api/review/<slug>/video-url` und eine zweite Playlist-Anfrage. Danach erscheint die Meldung „Das Video lässt sich gerade nicht laden". Das belegt Erneuerung und Schleifenschutz.

Hinweis: Wenn hls.js den DNS-Fehler nicht als 403 meldet, entfällt die Erneuerung und die Meldung erscheint sofort. Das ist korrekt. Die echte 403-Erneuerung prüft Max im Live-Test (Task 10).

- [ ] **Step 11: Commit**

```bash
git add server/assets/vendor/hls.light.min.js server/views/processing.php server/views/review.php server/api.php server/index.php server/assets/app.js server/tests/smoke.sh
git commit -m "Wiedergabe über signierte HLS-Playlist, stille Erneuerung bei 403"
```

---

### Task 8: Download über signierte Weiterleitung

**Files:**
- Modify: `server/api.php` (Handler `handle_download`)
- Modify: `server/index.php` (Route)
- Modify: `server/views/review.php` (Download-Link)
- Modify: `server/tests/smoke.sh`

**Interfaces:**
- Consumes: `find_project()`, `has_review_access()`, `refresh_video_status()`, `bunny_video_info()`, `bunny_signed_file()`, `render_notice()` (index.php)
- Produces: `GET /api/review/{slug}/download` → 302 auf eine signierte URL, sonst eine Hinweisseite mit 403, 404, 409 oder 502

- [ ] **Step 1: Failing Tests einfügen**

In `server/tests/smoke.sh` vor `# --- weitere Passwort-Tests hier einfügen ---`:

```bash
    check "Download ohne Passwort" 403 "$(code "$BASE/api/review/$SLUG4/download")"
```

Vor `# --- weitere angemeldete Tests hier einfügen ---`:

```bash
    echo
    echo "Download"
    redirect() { curl -s -o /dev/null -w '%{redirect_url}' "$@"; }
    fake_status "$GUID1" '{"status":4,"hasMP4Fallback":true,"availableResolutions":"360p,720p,1080p,2160p"}'
    check "MP4 leitet weiter" 302 "$(code "$BASE/api/review/$SLUG1/download")"
    check "MP4 höchstens 1080p" 1 "$(redirect "$BASE/api/review/$SLUG1/download" | grep -c "/$GUID1/play_1080p.mp4?token=HS256-")"
    fake_status "$GUID1" '{"hasMP4Fallback":false}'
    check "MP4 noch nicht erzeugt" 409 "$(code "$BASE/api/review/$SLUG1/download")"
    auth_code -X POST -H 'Content-Type: application/json' -d '{"download":"original"}' "$BASE/admin/projects/$ID1/download" > /dev/null
    check "Original leitet weiter" 1 "$(redirect "$BASE/api/review/$SLUG1/download" | grep -c "/$GUID1/original?token=HS256-")"
    check "Download aus" 404 "$(code "$BASE/api/review/$SLUG5/download")"
    check "Seite zeigt Download-Link" 1 "$(curl -s "$BASE/r/$SLUG1" | grep -c "/api/review/$SLUG1/download")"
    check "Seite ohne Download-Link" 0 "$(curl -s "$BASE/r/$SLUG5" | grep -c "/download")"
```

- [ ] **Step 2: Tests laufen lassen, sie müssen scheitern**

Run: `ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh`
Expected: `FAIL` bei allen Download-Tests.

- [ ] **Step 3: Handler in `server/api.php`**

```php
/**
 * GET /api/review/<slug>/download
 *
 * Der Browser navigiert hierher, deshalb Hinweisseiten statt JSON. Bei Erfolg
 * eine Weiterleitung auf eine signierte Bunny-URL, die 10 Minuten gilt. Die
 * Datei läuft nicht über diesen Server und nicht durch den Arbeitsspeicher
 * des Browsers.
 */
function handle_download(string $slug): never {
    $p = find_project($slug);
    if (!$p) {
        render_notice('Review nicht gefunden', 'Der Link ist ungültig oder das Review wurde gelöscht.', 404);
    }
    if (!has_review_access($p)) {
        render_notice('Passwort erforderlich', 'Bitte öffne zuerst den Review-Link und gib das Passwort ein.', 403);
    }
    if ($p['download'] === 'off') {
        render_notice('Download nicht freigegeben', 'Für dieses Review ist kein Download vorgesehen.', 404);
    }
    $p = refresh_video_status($p);
    if ($p['video_status'] !== 'ready') {
        render_notice('Noch nicht bereit', 'Das Video wird noch verarbeitet. Bitte versuche es später erneut.', 409);
    }

    $file = 'original';
    if ($p['download'] === 'mp4') {
        try {
            $info = bunny_video_info($p['bunny_guid']);
        } catch (BunnyError $e) {
            render_notice('Download gerade nicht möglich', 'Bitte versuche es in ein paar Minuten erneut.', 502);
        }
        if ($info['mp4_height'] === null) {
            render_notice('Noch nicht bereit', 'Die Ansichtskopie wird noch erzeugt. Bitte versuche es später erneut.', 409);
        }
        $file = 'play_' . $info['mp4_height'] . 'p.mp4';
    }

    header('Location: ' . bunny_signed_file($p['bunny_guid'], $file, 600), true, 302);
    exit;
}
```

- [ ] **Step 4: Route in `server/index.php`**

Im Block „Öffentliche API":

```php
if (preg_match('#^/api/review/([a-z0-9]{10,32})/download$#', $path, $m) && $method === 'GET') {
    handle_download($m[1]);
}
```

- [ ] **Step 5: Download-Link in `server/views/review.php`**

Füge in `.composer__row` nach dem Button `add-general` ein:

```php
          <?php if ($project['download'] !== 'off'): ?>
            <a class="btn btn--quiet composer__dl" href="/api/review/<?= e($slug) ?>/download">
              <?= $project['download'] === 'original' ? 'Original herunterladen' : 'Video herunterladen' ?>
            </a>
          <?php endif; ?>
```

- [ ] **Step 6: Tests laufen lassen**

Run: `ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh && php server/tests/unit.php`
Expected: beide ohne `FAIL`.

- [ ] **Step 7: Commit**

```bash
git add server/api.php server/index.php server/views/review.php server/tests/smoke.sh
git commit -m "Download als signierte Weiterleitung (MP4 bis 1080p oder Original)"
```

---

### Task 9: Betrieb und Doku

**Files:**
- Modify: `server/.htaccess`
- Modify: `deploy.sh`
- Modify: `.gitignore`
- Modify: `README.md`

**Interfaces:**
- Consumes: Stand aus Task 1 bis 8
- Produces: deploybares Repo. `video/` bleibt bis Task 10 vom Deploy ausgeschlossen.

- [ ] **Step 1: `server/.htaccess` aufräumen**

1. Ersetze den Kommentar über `Options -Indexes` durch: `# Kein Directory-Listing.`
2. Lösche den Block „Dateien/Ordner mit führendem Punkt sind Upload-Interna" samt `RewriteRule (^|/)\. - [F,L]` NICHT. Ersetze nur seinen Kommentar durch: `# Dateien und Ordner mit führendem Punkt nie ausliefern.`
3. Lösche im `mod_headers`-Block den `FilesMatch` für `\.(mp4|webm|mov|m4v)$` samt Kommentar.
4. Ersetze im Front-Controller-Kommentar den Absatz „Die !-f-Bedingung ist zugleich der Grund, warum video/ funktioniert …" durch: `# Die !-f-Bedingung liefert echte Dateien (assets/) direkt aus.` Ersetze in dem Absatz zu `!-d` den Text `(assets/, video/<token>/)` durch `(assets/)`.

- [ ] **Step 2: `deploy.sh` kommentieren**

Ersetze den Kommentarblock über `rsync` bis vor `# $DRY bewusst unquoted` durch:

```bash
# --exclude video/ bleibt, bis die alten Videos auf dem Server gelöscht sind
# (Bauplan Bunny Phase 1, Task 10). Ohne den Ausschluss räumt --delete sie
# beim ersten Deploy ab, bevor der Live-Test bestanden ist. config.php liegt
# nur auf dem Server und enthält Passwort-Hash, Server-Secret und Bunny-Keys.
#
```

- [ ] **Step 3: `.gitignore` anpassen**

Ersetze

```
# Kundenvideos liegen nur auf dem Server.
server/video/
```

durch

```
# Alte Kundenvideos aus der Zeit vor Bunny, nur noch auf dem Server.
server/video/
```

- [ ] **Step 4: `README.md` anpassen**

1. **Kopf:** Ersetze „selbst gehostet auf dem Uberspace" durch „Videos bei Bunny Stream, Seite und Kommentare auf dem Uberspace".
2. **Herkunft:** Ersetze den Absatz „Entfallen sind der Bunny-Stream-Zweig …" durch:

```markdown
Seit Oktober 2026 liegen die Videos wieder bei Bunny Stream, wie im Original
vorgesehen. Anders als im Original spielt die Seite die HLS-Playlist im
eigenen `<video>` ab (hls.js), nicht im Bunny-iframe. Alle Video-URLs sind
signiert und laufen ab. Die Kundenansicht kontaktiert nur Bunny, sonst keinen
Drittserver.
```

3. **Stack:** Ersetze den Absatz durch:

```markdown
PHP 8.3, SQLite, Bunny Stream, kein Build-Step. Zwei JavaScript-Bibliotheken
liegen als feste Dateien in `server/assets/vendor/`:

- `hls.light.min.js` aus hls.js 1.7.3
- `tus.min.js` aus tus-js-client 4.3.1

Schriften (Raleway, Work Sans) liegen als Variable-WOFF2 lokal.
```

4. **Aufbau:** Ergänze `bunny.php            Bunny-API, TUS-Signatur, CDN-Token`. Ersetze die Assets-Zeile durch `assets/              app.js, admin.js, login.js, unlock.js, style.css, vendor/, Schriften, Logo`. Ersetze `tests/smoke.sh` durch `tests/               smoke.sh, unit.php, fake_bunny.php, config.test.php, bunny_probe.php`. Ersetze den Satz darunter durch: „`server/config.php` existiert nur auf dem Server und lokal."
5. **Server-Setup:** Ersetze `mkdir -p /var/www/virtual/<user>/html/review/video` durch `mkdir -p /var/www/virtual/<user>/html/review`.
6. **Neuer Abschnitt nach „Server-Setup":**

```markdown
## Bunny einrichten (einmalig)

1. Stream-Library anlegen.
2. Encoding: „MP4 Fallback" und „Keep Original Files" einschalten. Das muss vor dem ersten Upload passieren.
3. Security: „Token Authentication" einschalten. Keine „Allowed Referrers" setzen. Die Review-Seite sendet keinen Referrer.
4. Library-ID, API-Key, CDN-Hostname und Token-Key in `config.php` eintragen (siehe `config.sample.php`).
5. Probe laufen lassen: `php server/tests/bunny_probe.php <config-datei> <guid-eines-testvideos>`.
```

7. **„Ein Video bereitstellen":** Ersetze den ganzen Abschnitt durch:

```markdown
## Ein Video bereitstellen

Im Admin unter „Neues Review anlegen": Titel, Datei, Download-Option und
optional ein Passwort. Der Server legt das Video bei Bunny an und gibt dem
Browser eine Upload-Signatur (24 Stunden gültig). Der Browser lädt per TUS
direkt zu Bunny hoch. Die Datei läuft nie über den Uberspace.

Bricht der Upload ab, steht das Review auf „Upload offen". „Upload fortsetzen"
mit derselben Datei macht an der alten Stelle weiter. Danach encodet Bunny,
der Admin zeigt „Wird verarbeitet …" und fragt alle 15 Sekunden nach. Bei
„Bereit" erscheint der Link zum Kopieren.

Download-Optionen pro Review: kein Download, Ansichtskopie (MP4 bis 1080p)
oder Originaldatei. Der Download-Knopf leitet auf eine signierte Bunny-URL
weiter, die 10 Minuten gilt.

Video-URLs im Player gelten 6 Stunden (`VIDEO_URL_TTL`). Läuft eine URL ab,
während die Seite offen ist, holt der Player still eine neue.
```

8. **Deploy:** Ersetze den Satz zu `--exclude video/` durch: „`--exclude config.php` ist nicht optional. `--exclude video/` bleibt, bis die alten Videos vom Server gelöscht sind."
9. **Lokal entwickeln:** Ersetze den Abschnitt durch:

~~~markdown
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
~~~

10. **Tests:** Ersetze den Codeblock durch:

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

11. **Nach dem Deploy prüfen:** Lösche die Blöcke „Range-Requests" und „Upload-Interna". Ersetze den Schlusssatz durch: „Dazu im Netzwerk-Tab einer Kundenansicht nachsehen: Anfragen gehen nur an `review.maxlamm.de` und an den CDN-Host der Library."
12. **Grenzen:** Ersetze die Punkte zu „Browser-Upload bis 5 GB" und „Ein gelöschtes Review löscht …" durch:

```markdown
- Ein gelöschtes Review löscht seine Kommentare und das Video bei Bunny.
  Scheitert das Löschen bei Bunny, bleibt das Review stehen.
- Ein Passwort schützt gegen weitergeleitete Links, nicht gegen einen Kunden,
  der Link und Passwort zusammen weitergibt.
```

Ergänze bei „Bremsen": „10 Passwort-Fehlversuche pro Stunde und IP".

- [ ] **Step 5: Deploy-Trockenlauf**

Run: `./deploy.sh --dry-run`
Expected: Die Ausgabe enthält keine Zeile `deleting video/…` und keine Zeile mit `config.php`. Neue Dateien wie `bunny.php` und `assets/vendor/` stehen in der Liste. `assets/upload.js` steht als `deleting`.

Wenn Max den Trockenlauf nicht erlaubt (SSH), diesen Schritt in Task 10 nachholen.

- [ ] **Step 6: Commit**

```bash
git add server/.htaccess deploy.sh .gitignore README.md
git commit -m "Doku und Betrieb auf Bunny umgestellt"
```

---

### Task 10: Live-Test und Umstellung (mit Max)

Dieser Task ändert den Live-Server. Jeder Schritt mit Wirkung auf den Server braucht vorher Max' ausdrückliches OK.

**Files:**
- Modify: `deploy.sh` (am Ende, Ausschluss `video/` entfernen)
- Server: `/var/www/virtual/<user>/html/review/config.php`, `/home/<user>/review-data/`

**Interfaces:**
- Consumes: alles aus Task 1 bis 9, die Library aus Task 2

- [ ] **Step 1: Server-Konfiguration (Max)**

Die alte Datenbank passt nicht zum neuen Schema. Der neue Code bekommt deshalb eine eigene Datei. Die alte bleibt bis Step 6 unberührt.

Bitte Max, auf dem Server `config.php` zu ergänzen (Werte aus `~/review-bunny.php`):

```php
    'DB_PATH' => '/home/<user>/review-data/review-bunny.sqlite',
    'BUNNY_LIBRARY_ID' => '…',
    'BUNNY_API_KEY'    => '…',
    'BUNNY_CDN_HOST'   => 'vz-….b-cdn.net',
    'BUNNY_TOKEN_KEY'  => '…',
```

und die Zeile `MAX_UPLOAD_BYTES` zu entfernen. Die Keys schreibt Max selbst. Sie laufen nicht durch diesen Chat.

- [ ] **Step 2: Deploy (nach OK von Max)**

```bash
./deploy.sh --dry-run
./deploy.sh
```

Expected: kein `deleting video/`.

- [ ] **Step 3: Smoke-Tests gegen live**

Run: `./server/tests/smoke.sh https://review.maxlamm.de`
Expected: kein `FAIL`. Die angemeldeten Tests laufen live nicht, das ist gewollt.

- [ ] **Step 4: Live-Test durch Max**

Bitte Max um diese Prüfungen und notiere die Ergebnisse:

1. Review mit einer großen Datei anlegen, Upload einmal abbrechen, fortsetzen.
2. Nach „Bereit": Wiedergabe in Chrome und auf dem iPhone. Marker setzen, Timecode-Sprung prüfen.
3. Zweites Review mit Passwort: Seite fragt, falsches Passwort scheitert, richtiges öffnet.
4. Download als Ansichtskopie und als Original. Dateiname und Endung der heruntergeladenen Datei notieren.
5. 403-Erneuerung: in `config.php` auf dem Server `VIDEO_URL_TTL` auf `60` setzen, Review öffnen, 2 Minuten warten, Play drücken. Erwartung: Video spielt nach kurzem Laden. Danach `VIDEO_URL_TTL` wieder entfernen.
6. Review löschen. Erwartung: Video fehlt danach auch in der Bunny-Library.

Wenn Punkt 4 ergibt, dass die Datei ohne Endung oder als `original` ankommt: Befund an Max melden und einen Folgetask anlegen. Er blockiert den Abschluss von Phase 1 nicht, wenn Max zustimmt.

- [ ] **Step 5: Server bereinigen (nur nach ausdrücklicher Bestätigung von Max)**

Zeige Max vorher, was gelöscht wird:

```bash
ssh <user>@<host>.uberspace.de 'du -sh /var/www/virtual/<user>/html/review/video /home/<user>/review-data/review.sqlite*; ls /var/www/virtual/<user>/html/review/video | head'
```

Nach seinem OK:

```bash
ssh <user>@<host>.uberspace.de 'rm -rf /var/www/virtual/<user>/html/review/video && rm -f /home/<user>/review-data/review.sqlite /home/<user>/review-data/review.sqlite-wal /home/<user>/review-data/review.sqlite-shm'
```

- [ ] **Step 6: Ausschluss im Deploy entfernen**

In `deploy.sh` die Zeile `--exclude 'video/' \` löschen und den Kommentar auf `config.php` kürzen:

```bash
# --exclude config.php ist nicht optional: die Datei liegt nur auf dem Server
# und enthält Passwort-Hash, Server-Secret und Bunny-Keys.
#
```

In `README.md` unter „Deploy" den Satz zu `--exclude video/` löschen. In `.gitignore` den Block `server/video/` löschen.

```bash
./deploy.sh --dry-run
git add deploy.sh README.md .gitignore
git commit -m "Altes Video-Hosting entfernt"
```

- [ ] **Step 7: Branch abschließen**

Nutze `superpowers:finishing-a-development-branch`, um `bunny` nach `main` zu bringen. Danach `git push` nur nach Zuruf von Max (privates GitHub-Repo).

Melde Max: Phase 1 erfüllt „fertig heißt", wenn Step 4 bestanden und Step 5 ausgeführt ist.
