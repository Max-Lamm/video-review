<?php
declare(strict_types=1);

/* ============================================================
   Session
   ============================================================ */

function start_session(): void {
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    $secure = ($_SERVER['HTTPS'] ?? '') === 'on'
        || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
    session_set_cookie_params([
        'lifetime' => 0,
        'path'     => '/',
        'httponly' => true,
        // Lokal läuft der Dev-Server über http, dort würde ein Secure-Cookie
        // nie zurückgeschickt und der Login schlüge ohne Fehlermeldung fehl.
        'secure'   => $secure,
        'samesite' => 'Lax',
    ]);
    session_name('mgr_admin');
    session_start();
}

function is_admin(): bool {
    start_session();
    return ($_SESSION['admin'] ?? false) === true;
}

/**
 * Mit Bearer-Token prüft nur das Token, eine Session startet dann nicht.
 * Ein falsches Token endet mit 401, auch wenn eine Session bestünde.
 */
function require_admin(): void {
    if (bearer_token() !== null) {
        token_auth();
        return;
    }
    if (!is_admin()) {
        json_fail(401, 'Nicht eingeloggt');
    }
}

/** Passwort und, wenn TOTP_SECRET gesetzt ist, der Code aus der Authenticator-App. */
function login(string $password, string $code = ''): bool {
    start_session();
    $hash = (string)config()['ADMIN_PASSWORD_HASH'];
    if ($hash === '' || !password_verify($password, $hash)) {
        return false;
    }
    if (totp_enabled() && !totp_check($code)) {
        return false;
    }
    // Gegen Session Fixation: nach dem Login eine neue ID vergeben.
    session_regenerate_id(true);
    $_SESSION['admin'] = true;
    $_SESSION['csrf']  = bin2hex(random_bytes(32));
    return true;
}

function logout(): void {
    start_session();
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $p = session_get_cookie_params();
        setcookie(session_name(), '', time() - 42000, $p['path'], $p['domain'], $p['secure'], $p['httponly']);
    }
    session_destroy();
}

/* ============================================================
   CSRF
   ============================================================ */

function csrf_token(): string {
    start_session();
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf'];
}

function require_csrf(): void {
    // CSRF braucht einen Cookie, den ein Token-Aufruf nicht hat.
    if (bearer_token() !== null) {
        token_auth();
        return;
    }
    start_session();
    $headers  = array_change_key_case(getallheaders(), CASE_LOWER);
    $provided = (string)($headers['x-csrf-token'] ?? '');
    $expected = (string)($_SESSION['csrf'] ?? '');
    if ($expected === '' || $provided === '' || !hash_equals($expected, $provided)) {
        json_fail(401, 'Ungültiges CSRF-Token – bitte die Seite neu laden.');
    }
}

/* ============================================================
   Rate-Limit

   Gespeichert wird nur ein gepfefferter Hash der IP, keine Klartext-Adresse,
   und die Zeilen werden beim nächsten Zugriff wieder gelöscht. Damit bleibt
   die Bremse wirksam, ohne dass eine Vorratsdatenhaltung entsteht.
   ============================================================ */

/**
 * Adresse für die Rate-Limits. IPv6 zählt pro /64-Netz: Ein Anschluss bekommt
 * meist ein ganzes /64 und könnte sonst nach jedem Fehlversuch die Adresse
 * wechseln. IPv4 und IPv4-mapped IPv6 zählen pro Adresse.
 */
function ip_bucket(string $ip): string {
    $bin = @inet_pton($ip);
    if ($bin === false || strlen($bin) === 4) {
        return $ip;
    }
    if (str_starts_with($bin, str_repeat("\0", 10) . "\xff\xff")) {
        return inet_ntop(substr($bin, 12));
    }
    return inet_ntop(substr($bin, 0, 8) . str_repeat("\0", 8)) . '/64';
}

function client_ip(): string {
    return ip_bucket((string)($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'));
}

function rate_bucket(string $scope): string {
    return hash('sha256', $scope . '|' . client_ip() . '|' . config()['SERVER_SECRET']);
}

function rate_window(int $windowSeconds): int {
    return intdiv(time(), $windowSeconds) * $windowSeconds;
}

/**
 * Nur prüfen, nicht zählen. Getrennt vom Hochzählen, damit der Login
 * ausschließlich Fehlversuche verbucht — würde er auch erfolgreiche
 * Anmeldungen mitzählen, sperrte sich der Betreiber nach genügend
 * Logins aus seinem eigenen Werkzeug aus.
 */
function rate_limit_exceeded(string $scope, int $max, int $windowSeconds = 3600): bool {
    $window = rate_window($windowSeconds);
    db_run('DELETE FROM rate_limit WHERE window_start < :cutoff', [':cutoff' => $window - $windowSeconds]);

    $row = db_one(
        'SELECT count FROM rate_limit WHERE bucket = :b AND window_start = :w',
        [':b' => rate_bucket($scope), ':w' => $window]
    );
    return (int)($row['count'] ?? 0) >= $max;
}

function rate_limit_count(string $scope, int $windowSeconds = 3600): void {
    db_run(
        'INSERT INTO rate_limit (bucket, window_start, count) VALUES (:b, :w, 1)
         ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1',
        [':b' => rate_bucket($scope), ':w' => rate_window($windowSeconds)]
    );
}

/* ============================================================
   API-Tokens

   Für Skripte ohne Browser (Resolve-Anbindung). Ein Token darf alles, was
   der Admin darf. Die Datenbank speichert nur den SHA-256-Hash, das Token
   selbst sieht man nur einmal beim Anlegen (server/token.php).
   ============================================================ */

const TOKEN_PREFIX = 'rvw_';

/** Legt ein Token an. Rückgabe: [id, token]. */
function token_create(string $name): array {
    $name = trim($name);
    if ($name === '' || mb_strlen($name) > 100) {
        throw new InvalidArgumentException('Name fehlt oder ist länger als 100 Zeichen.');
    }
    $token = TOKEN_PREFIX . bin2hex(random_bytes(32));
    db_run(
        'INSERT INTO api_tokens (name, token_hash, created_at) VALUES (:n, :h, :c)',
        [':n' => $name, ':h' => hash('sha256', $token), ':c' => now_iso()]
    );
    return [db()->lastInsertRowID(), $token];
}

/** Das gültige, nicht gesperrte Token oder null. */
function token_find(string $token): ?array {
    if (!str_starts_with($token, TOKEN_PREFIX) || strlen($token) !== strlen(TOKEN_PREFIX) + 64) {
        return null;
    }
    return db_one(
        'SELECT id, name, created_at, last_used_at FROM api_tokens
          WHERE token_hash = :h AND revoked_at IS NULL',
        [':h' => hash('sha256', $token)]
    );
}

function token_revoke(int $id): bool {
    db_run(
        'UPDATE api_tokens SET revoked_at = :t WHERE id = :id AND revoked_at IS NULL',
        [':t' => now_iso(), ':id' => $id]
    );
    return db()->changes() === 1;
}

/** Alle Tokens ohne Hash, für die Kommandozeile. */
function token_list(): array {
    return db_all('SELECT id, name, created_at, last_used_at, revoked_at FROM api_tokens ORDER BY id');
}

/**
 * Das Token aus „Authorization: Bearer …“ oder null. Apache reicht den Header
 * je nach Setup unter verschiedenen Namen weiter (siehe .htaccess).
 */
function bearer_token(): ?string {
    $headers = function_exists('getallheaders') ? array_change_key_case(getallheaders(), CASE_LOWER) : [];
    $value = (string)($headers['authorization']
        ?? $_SERVER['HTTP_AUTHORIZATION']
        ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION']
        ?? '');
    if (!preg_match('/^Bearer\s+(\S+)$/i', trim($value), $m)) {
        return null;
    }
    return $m[1];
}

/**
 * 'ok', 'invalid' oder 'limited'. Fehlversuche zählen pro IP, nach 20 in
 * einer Stunde gilt auch ein richtiges Token nicht mehr.
 */
function token_check(string $token): string {
    if (rate_limit_exceeded('token', 20)) {
        return 'limited';
    }
    $row = token_find($token);
    if ($row === null) {
        rate_limit_count('token');
        return 'invalid';
    }
    // Höchstens einmal pro Minute schreiben, sonst schreibt jeder Poll.
    if ($row['last_used_at'] === null || strtotime($row['last_used_at']) < time() - 60) {
        db_run('UPDATE api_tokens SET last_used_at = :t WHERE id = :id', [':t' => now_iso(), ':id' => (int)$row['id']]);
    }
    return 'ok';
}

/** Prüft das Bearer-Token einmal pro Anfrage und bricht sonst ab. */
function token_auth(): void {
    static $result = null;
    $result ??= token_check((string)bearer_token());
    if ($result === 'limited') {
        json_fail(429, 'Zu viele falsche Tokens. Bitte eine Stunde warten.');
    }
    if ($result !== 'ok') {
        json_fail(401, 'Token falsch oder gesperrt.');
    }
}
