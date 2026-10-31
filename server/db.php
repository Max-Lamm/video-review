<?php
declare(strict_types=1);

require_once __DIR__ . '/migrate.php';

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
        $cfg['TRASH_DAYS']         ??= 30;
    }
    return $cfg;
}

/**
 * Prüft, ob die Datenbank zum Schema mit Versionen passt. CREATE TABLE IF NOT
 * EXISTS überspringt eine vorhandene alte Tabelle still. Zeigt DB_PATH nach dem
 * Umstieg noch auf die Datei aus der Zeit vor Bunny, käme es sonst zu 500ern
 * beim Anlegen. Ein halber Stand (versions fehlt nach db_migrate) fällt hier auf.
 */
function db_schema_problem(SQLite3 $conn): ?string {
    $state = db_schema_state($conn);
    if ($state === 'current') {
        return null;
    }
    if ($state === 'pre-bunny') {
        return 'DB_PATH zeigt auf die alte Datenbank aus der Zeit vor Bunny. '
            . 'In config.php einen neuen Pfad setzen, z. B. review-bunny.sqlite (siehe README).';
    }
    return 'Das Datenbankschema ist unvollständig (Tabelle versions fehlt). '
        . 'Die Datenbankdatei prüfen oder löschen, das Schema wird dann neu angelegt.';
}

function db(): SQLite3 {
    static $conn = null;
    if ($conn === null) {
        $cfg = config();
        if (!is_dir($cfg['DATA_DIR'])) {
            mkdir($cfg['DATA_DIR'], 0700, true);
        }
        $conn = new SQLite3($cfg['DB_PATH']);
        $conn->busyTimeout(5000);
        $conn->exec('PRAGMA journal_mode = WAL;');
        // Muss pro Verbindung gesetzt werden, SQLite hat Fremdschlüssel
        // standardmäßig aus. Ohne das läuft ON DELETE CASCADE stillschweigend
        // ins Leere und gelöschte Projekte hinterlassen ihre Kommentare.
        $conn->exec('PRAGMA foreign_keys = ON;');
        // Vor Bunny lässt sich nicht retten, das meldet db_schema_problem().
        if (db_schema_state($conn) === 'legacy') {
            db_migrate($conn, $cfg['DB_PATH']);
        }
        if (db_schema_state($conn) !== 'pre-bunny') {
            db_create_schema($conn);
        }
        $problem = db_schema_problem($conn);
        if ($problem !== null) {
            http_response_code(500);
            die($problem);
        }
    }
    return $conn;
}

/* ---------- Abfrage-Helfer ---------- */

function db_one(string $sql, array $params = []): ?array {
    $stmt = db()->prepare($sql);
    foreach ($params as $k => $v) {
        $stmt->bindValue($k, $v);
    }
    $row = $stmt->execute()->fetchArray(SQLITE3_ASSOC);
    return $row === false ? null : $row;
}

function db_all(string $sql, array $params = []): array {
    $stmt = db()->prepare($sql);
    foreach ($params as $k => $v) {
        $stmt->bindValue($k, $v);
    }
    $res = $stmt->execute();
    $out = [];
    while ($row = $res->fetchArray(SQLITE3_ASSOC)) {
        $out[] = $row;
    }
    return $out;
}

function db_run(string $sql, array $params = []): void {
    $stmt = db()->prepare($sql);
    foreach ($params as $k => $v) {
        $stmt->bindValue($k, $v);
    }
    $stmt->execute();
}

/* ---------- Allgemeines ---------- */

function valid_slug(string $slug): bool {
    // randomSlug() im Frontend zieht 16 Zeichen aus einem 31er-Alphabet
    // (Ziffern und Buchstaben ohne i, l, o, 0, 1 — nichts Verwechselbares).
    return (bool)preg_match('/^[a-z0-9]{10,32}$/', $slug);
}

function random_slug(int $len = 16): string {
    $chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    $out = '';
    for ($i = 0; $i < $len; $i++) {
        $out .= $chars[random_int(0, strlen($chars) - 1)];
    }
    return $out;
}

function now_iso(): string {
    return gmdate('Y-m-d\TH:i:s\Z');
}

function json_out(mixed $data, int $status = 200): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function json_fail(int $status, string $message): never {
    json_out(['error' => $message], $status);
}

function read_json_body(): array {
    $raw = file_get_contents('php://input') ?: '';
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

/**
 * URL einer Datei in assets/ mit Änderungszeit als Version. Nach einem Deploy
 * ist die URL neu, und kein Browser hält eine alte Fassung fest. Safari hatte
 * vor dem no-cache-Header style.css vom August heuristisch gecacht.
 */
/**
 * Content Security Policy. Nur Scripts und Styles vom eigenen Host. Das Video
 * (HLS-Playlist und Segmente) kommt von der Bunny-Stream-CDN, der Upload geht
 * per tus an BUNNY_TUS_ENDPOINT. hls.js startet seinen Worker aus einer blob:-URL.
 */
function csp_header(): string {
    $cfg = config();
    $cdn = 'https://' . $cfg['BUNNY_CDN_HOST'];
    $tus = parse_url((string)$cfg['BUNNY_TUS_ENDPOINT']);
    $tus = ($tus['scheme'] ?? 'https') . '://' . ($tus['host'] ?? '') . (isset($tus['port']) ? ':' . $tus['port'] : '');
    return implode('; ', [
        "default-src 'self'",
        "script-src 'self'",
        "worker-src 'self' blob:",
        "style-src 'self'",
        "img-src 'self' data: {$cdn}",
        "media-src 'self' blob: {$cdn}",
        "connect-src 'self' {$cdn} {$tus}",
        "font-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]);
}

function asset_url(string $file): string {
    $mtime = @filemtime(__DIR__ . '/assets/' . $file);
    return '/assets/' . $file . ($mtime ? '?v=' . $mtime : '');
}

function e(?string $s): string {
    return htmlspecialchars($s ?? '', ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
