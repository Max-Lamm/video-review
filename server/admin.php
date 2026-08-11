<?php
declare(strict_types=1);

/**
 * Admin-Endpunkte. Alle hinter require_admin() + require_csrf().
 * Schreibende Zugriffe laufen durchgängig über POST mit eindeutigen Pfaden —
 * PHP liest Bodies von PUT/PATCH/DELETE nur umständlich.
 */

/** Dateiendungen, die als Video akzeptiert werden — an einer Stelle gepflegt,
 *  weil sowohl die URL-Validierung als auch der Datei-Upload sie brauchen. */
function video_extension_pattern(): string {
    return '(?:mp4|webm|mov|m4v)';
}

/**
 * Nimmt entgegen, was im Original parseBunny() akzeptierte, minus den
 * Bunny-Stream-Zweig: eine absolute http(s)-URL auf eine Videodatei oder
 * einen serverrelativen Pfad wie /video/<token>/film.mp4 — letzterer ist
 * genau die Form, die ein abgeschlossener Chunk-Upload zurückgibt.
 *
 * Die Prüfung ist nicht nur Komfort. Der zurückgegebene Wert landet im
 * src-Attribut eines <video>-Tags; ohne Schema-Whitelist wäre ein
 * javascript:-URL ein gespeichertes XSS mit Admin-Rechten als Einfallstor.
 */
function parse_video_url(string $input): ?string {
    $input = trim($input);
    if ($input === '' || mb_strlen($input) > 2000) {
        return null;
    }

    $ext = video_extension_pattern();

    // Serverrelativer Pfad. Kein "..", keine Backslashes, kein Protokoll.
    if (preg_match('#^/[A-Za-z0-9._~\-/]+\.' . $ext . '$#i', $input)
        && !str_contains($input, '..')) {
        return $input;
    }

    // Absolute URL. Ausschließlich http/https, Query-String erlaubt
    // (Bunny-Pull-Zones hängen dort Token an).
    if (preg_match('#^https?://[^\s<>"\']+\.' . $ext . '(\?[^\s<>"\']*)?$#i', $input)) {
        $scheme = strtolower((string)parse_url($input, PHP_URL_SCHEME));
        if (in_array($scheme, ['http', 'https'], true) && parse_url($input, PHP_URL_HOST)) {
            return $input;
        }
    }

    return null;
}

/** POST /admin/login */
function handle_login(array $body): never {
    // Zehn Fehlversuche pro Stunde und IP. Ohne die Bremse ist ein einzelnes
    // Passwort das einzige, was zwischen dem Internet und allen Kundenvideos
    // steht. Gezählt werden nur Fehlschläge — sonst sperrt sich der Betreiber
    // durch normales Arbeiten selbst aus.
    if (rate_limit_exceeded('login', 10)) {
        json_fail(429, 'Zu viele fehlgeschlagene Login-Versuche. Bitte in einer Stunde erneut versuchen.');
    }
    if (!login((string)($body['password'] ?? ''))) {
        rate_limit_count('login');
        json_fail(401, 'Passwort falsch');
    }
    json_out(['ok' => true, 'csrf' => csrf_token()]);
}

/** POST /admin/logout */
function handle_logout(): never {
    logout();
    json_out(['ok' => true]);
}

/** GET /admin/projects */
function handle_list_projects(): never {
    cleanup_stale_uploads();

    $projects = db_all('SELECT * FROM projects ORDER BY created_at DESC');
    $out = [];
    foreach ($projects as $p) {
        $counts = db_one(
            'SELECT COUNT(*) AS total, SUM(CASE WHEN done = 0 THEN 1 ELSE 0 END) AS open
               FROM comments WHERE project_id = :pid',
            [':pid' => (int)$p['id']]
        );
        $out[] = [
            'id'             => (int)$p['id'],
            'slug'           => $p['slug'],
            'title'          => $p['title'],
            'video_url'      => $p['video_url'],
            'allow_download' => (bool)$p['allow_download'],
            'created_at'     => $p['created_at'],
            'comment_count'  => (int)($counts['total'] ?? 0),
            'open_count'     => (int)($counts['open'] ?? 0),
        ];
    }
    json_out(['projects' => $out, 'share_base' => rtrim((string)config()['PUBLIC_BASE_URL'], '/')]);
}

/** POST /admin/projects */
function handle_create_project(array $body): never {
    $title = trim((string)($body['title'] ?? ''));
    if ($title === '' || mb_strlen($title) > 200) {
        json_fail(422, 'Bitte einen Titel angeben (max. 200 Zeichen).');
    }

    $url = parse_video_url((string)($body['video_url'] ?? ''));
    if ($url === null) {
        json_fail(422, 'Videolink nicht erkannt. Erwartet wird /video/…/film.mp4 oder https://…/film.mp4');
    }

    // Kollision ist bei 16 Zeichen aus 31 Zeichen (~79 Bit) praktisch
    // ausgeschlossen, aber UNIQUE würde sonst eine 500 werfen statt einer
    // brauchbaren Meldung.
    do {
        $slug = random_slug();
    } while (db_one('SELECT 1 FROM projects WHERE slug = :s', [':s' => $slug]) !== null);

    db_run(
        'INSERT INTO projects (slug, title, video_url, allow_download, created_at)
         VALUES (:slug, :title, :url, :dl, :created)',
        [
            ':slug'    => $slug,
            ':title'   => $title,
            ':url'     => $url,
            ':dl'      => !empty($body['allow_download']) ? 1 : 0,
            ':created' => now_iso(),
        ]
    );

    json_out([
        'ok'   => true,
        'slug' => $slug,
        'url'  => rtrim((string)config()['PUBLIC_BASE_URL'], '/') . '/r/' . $slug,
    ], 201);
}

/** POST /admin/projects/<id>/download */
function handle_set_download(int $id, array $body): never {
    db_run(
        'UPDATE projects SET allow_download = :dl WHERE id = :id',
        [':dl' => !empty($body['allow_download']) ? 1 : 0, ':id' => $id]
    );
    if (db()->changes() === 0) {
        json_fail(404, 'Projekt nicht gefunden');
    }
    json_out(['ok' => true]);
}

/**
 * POST /admin/projects/<id>/delete
 *
 * Löscht nur den Datenbankeintrag. Die Videodatei unter video/ bleibt liegen
 * und wird bewusst nicht mitgelöscht: sie kann von mehreren Reviews (v2, v3)
 * benutzt werden, und ein versehentliches Löschen wäre nicht rückholbar.
 */
function handle_delete_project(int $id): never {
    db_run('DELETE FROM projects WHERE id = :id', [':id' => $id]);
    if (db()->changes() === 0) {
        json_fail(404, 'Projekt nicht gefunden');
    }
    json_out(['ok' => true]);
}

/** POST /admin/comments/<id>/delete */
function handle_delete_comment(int $id): never {
    db_run('DELETE FROM comments WHERE id = :id', [':id' => $id]);
    if (db()->changes() === 0) {
        json_fail(404, 'Kommentar nicht gefunden');
    }
    json_out(['ok' => true]);
}

/* ============================================================
   Chunked Browser-Upload

   Der Client zerlegt die Datei in feste Stücke und schickt sie einzeln.
   Das hält upload_max_filesize/post_max_size bei kleinen, unauffälligen
   Werten — eine account-weite PHP-Anhebung, die auch Share My Note und
   maxlamm.de auf demselben Uberspace-Account beträfe, entfällt.

   Ablage während des Uploads:
     video/<token>/.upload.json     Metadaten (Dateiname, Größe, Stand)
     video/<token>/.chunks/<index>  einzelne Stücke
   Nach handle_upload_complete():
     video/<token>/<dateiname>      die fertige Datei, .chunks/ und
                                     .upload.json sind wieder weg.

   Ein Punkt am Anfang des Namens genügt als Konvention innerhalb dieses
   Verzeichnisses, wird aber zusätzlich per .htaccess vor direktem
   HTTP-Zugriff gesperrt (siehe dort) — die Chunk-Rohdaten sind zwar kein
   Geheimnis, sollen aber nicht auflistbar sein, solange der Upload läuft.
   ============================================================ */

const UPLOAD_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB, muss zu upload.js passen

function video_root(): string {
    // __DIR__ ist server/, egal von welcher .php-Datei aus admin.php
    // eingebunden wird — Videos liegen bewusst *innerhalb* des
    // DocumentRoots, siehe Begründung in .htaccess und README.
    return __DIR__ . '/video';
}

function upload_dir(string $token): string {
    return video_root() . '/' . $token;
}

function upload_meta_path(string $token): string {
    return upload_dir($token) . '/.upload.json';
}

function upload_chunks_dir(string $token): string {
    return upload_dir($token) . '/.chunks';
}

function load_upload_meta(string $token): ?array {
    $path = upload_meta_path($token);
    if (!is_file($path)) {
        return null;
    }
    $data = json_decode((string)file_get_contents($path), true);
    return is_array($data) ? $data : null;
}

function save_upload_meta(string $token, array $meta): void {
    file_put_contents(upload_meta_path($token), json_encode($meta), LOCK_EX);
}

function remove_dir_recursive(string $dir): void {
    if (!is_dir($dir)) {
        return;
    }
    $items = scandir($dir) ?: [];
    foreach ($items as $item) {
        if ($item === '.' || $item === '..') {
            continue;
        }
        $path = $dir . '/' . $item;
        is_dir($path) ? remove_dir_recursive($path) : unlink($path);
    }
    rmdir($dir);
}

/**
 * Reduziert einen vom Client gelieferten Dateinamen auf etwas, das
 * gefahrlos in einen Dateisystempfad darf: nur der Basisname, nur
 * unverdächtige Zeichen, Endung aus der Whitelist. Derselbe Grund wie bei
 * parse_video_url() — der Name landet später im src-Attribut eines
 * <video>-Tags und im Dateisystempfad selbst.
 */
function sanitize_upload_filename(string $name): ?string {
    $name = basename(trim($name));
    if (!preg_match('/\.' . video_extension_pattern() . '$/i', $name, $m)) {
        return null;
    }
    $ext  = strtolower($m[0]);
    $stem = substr($name, 0, -strlen($ext));
    $stem = preg_replace('/[^A-Za-z0-9._-]+/', '-', $stem) ?? '';
    $stem = trim($stem, '.-_');
    if ($stem === '') {
        $stem = 'video';
    }
    return mb_substr($stem, 0, 120) . $ext;
}

/**
 * Räumt Uploads weg, die vor mehr als 24 Stunden begonnen und nie
 * abgeschlossen wurden — abgebrochene Browser-Tabs, tote Verbindungen.
 * Läuft beiläufig beim Öffnen des Admin-Dashboards mit; ein Cronjob wäre
 * für einen Ein-Personen-Admin-Bereich Overkill.
 */
function cleanup_stale_uploads(): void {
    $root = video_root();
    if (!is_dir($root)) {
        return;
    }
    $cutoff = time() - 24 * 3600;
    foreach (scandir($root) ?: [] as $token) {
        if ($token === '.' || $token === '..' || !valid_slug($token)) {
            continue;
        }
        $meta = load_upload_meta($token);
        if ($meta !== null && ($meta['created_at'] ?? 0) < $cutoff) {
            remove_dir_recursive(upload_dir($token));
        }
    }
}

/** POST /admin/uploads */
function handle_upload_init(array $body): never {
    if (rate_limit_exceeded('upload-init', 20)) {
        json_fail(429, 'Zu viele gestartete Uploads in kurzer Zeit. Bitte in einer Stunde erneut versuchen.');
    }

    $filename = sanitize_upload_filename((string)($body['filename'] ?? ''));
    if ($filename === null) {
        json_fail(422, 'Dateiname nicht erkannt. Erlaubt sind .mp4, .webm, .mov, .m4v.');
    }

    $size = (int)($body['size'] ?? 0);
    $max  = (int)config()['MAX_UPLOAD_BYTES'];
    if ($size <= 0 || $size > $max) {
        json_fail(422, 'Datei ist leer oder größer als das Limit von ' . round($max / 1073741824, 1) . ' GB.');
    }

    if (!is_dir(video_root())) {
        mkdir(video_root(), 0775, true);
    }
    do {
        $token = random_slug();
    } while (is_dir(upload_dir($token)));

    mkdir(upload_chunks_dir($token), 0775, true);

    $totalChunks = (int)ceil($size / UPLOAD_CHUNK_SIZE);
    save_upload_meta($token, [
        'filename'     => $filename,
        'size'         => $size,
        'chunk_size'   => UPLOAD_CHUNK_SIZE,
        'total_chunks' => $totalChunks,
        'received'     => [],
        'created_at'   => time(),
    ]);

    rate_limit_count('upload-init');
    json_out([
        'token'        => $token,
        'chunk_size'   => UPLOAD_CHUNK_SIZE,
        'total_chunks' => $totalChunks,
    ], 201);
}

/** GET /admin/uploads/<token> */
function handle_upload_status(string $token): never {
    $meta = load_upload_meta($token);
    if ($meta === null) {
        json_fail(404, 'Upload nicht gefunden oder bereits abgeschlossen.');
    }
    json_out([
        'filename'     => $meta['filename'],
        'size'         => $meta['size'],
        'chunk_size'   => $meta['chunk_size'],
        'total_chunks' => $meta['total_chunks'],
        'received'     => array_values($meta['received']),
    ]);
}

/** POST /admin/uploads/<token>/chunks/<index> — Rohkörper, kein JSON */
function handle_upload_chunk(string $token, int $index, string $rawBody): never {
    $meta = load_upload_meta($token);
    if ($meta === null) {
        json_fail(404, 'Upload nicht gefunden oder bereits abgeschlossen.');
    }
    if ($index < 0 || $index >= $meta['total_chunks']) {
        json_fail(422, 'Ungültiger Stück-Index.');
    }

    $len     = strlen($rawBody);
    $isLast  = $index === $meta['total_chunks'] - 1;
    $wantLen = (int)$meta['chunk_size'];
    if ($len === 0 || $len > $wantLen || (!$isLast && $len !== $wantLen)) {
        json_fail(422, 'Unerwartete Stück-Größe.');
    }

    file_put_contents(upload_chunks_dir($token) . '/' . $index, $rawBody, LOCK_EX);

    // Erneutes Einlesen statt des oben schon geladenen $meta: zwischen dem
    // Laden am Funktionsanfang und hier können parallele Chunk-Requests
    // desselben Uploads gelaufen sein, deren "received" sonst verloren ginge.
    $meta = load_upload_meta($token) ?? $meta;
    $received = array_values(array_unique(array_merge($meta['received'], [$index])));
    sort($received);
    $meta['received'] = $received;
    save_upload_meta($token, $meta);

    json_out(['ok' => true, 'received_count' => count($received), 'total_chunks' => $meta['total_chunks']]);
}

/** POST /admin/uploads/<token>/complete */
function handle_upload_complete(string $token): never {
    $meta = load_upload_meta($token);
    if ($meta === null) {
        json_fail(404, 'Upload nicht gefunden oder bereits abgeschlossen.');
    }

    $total    = (int)$meta['total_chunks'];
    $received = $meta['received'];
    sort($received);
    if ($received !== range(0, $total - 1)) {
        json_fail(422, 'Noch nicht alle Stücke angekommen (' . count($received) . ' von ' . $total . ').');
    }

    $targetPath = upload_dir($token) . '/' . $meta['filename'];
    $out = fopen($targetPath, 'wb');
    if ($out === false) {
        json_fail(500, 'Zieldatei konnte nicht angelegt werden.');
    }
    for ($i = 0; $i < $total; $i++) {
        $chunkPath = upload_chunks_dir($token) . '/' . $i;
        $in = fopen($chunkPath, 'rb');
        if ($in === false || stream_copy_to_stream($in, $out) === false) {
            fclose($out);
            @unlink($targetPath);
            json_fail(500, 'Zusammenführen der Stücke fehlgeschlagen bei Stück ' . $i . '.');
        }
        fclose($in);
    }
    fclose($out);

    $actualSize = filesize($targetPath);
    if ($actualSize !== $meta['size']) {
        @unlink($targetPath);
        json_fail(422, 'Größe stimmt nach dem Zusammenführen nicht überein — bitte erneut hochladen.');
    }

    remove_dir_recursive(upload_chunks_dir($token));
    @unlink(upload_meta_path($token));

    json_out(['ok' => true, 'video_url' => '/video/' . $token . '/' . $meta['filename']]);
}

/**
 * POST /admin/uploads/<token>/abort
 *
 * Löscht nur, solange .upload.json existiert — also solange der Upload
 * wirklich noch läuft. Ein Abbrechen-Klick, der zu spät ankommt (Upload ist
 * inzwischen fertig und schon einem Review zugeordnet), darf niemals eine
 * bereits genutzte Videodatei mitreißen.
 */
function handle_upload_abort(string $token): never {
    if (load_upload_meta($token) === null) {
        json_fail(404, 'Upload nicht gefunden oder bereits abgeschlossen.');
    }
    remove_dir_recursive(upload_dir($token));
    json_out(['ok' => true]);
}
