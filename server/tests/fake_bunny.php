<?php
declare(strict_types=1);
/*
 * Nachbau der Bunny-Endpunkte, die bunny.php und admin.js nutzen. Nur für
 * lokale Tests:
 *
 *   php -S localhost:8091 server/tests/fake_bunny.php
 *
 * Zustand liegt in einer JSON-Datei im Temp-Verzeichnis. Steuerung:
 *   POST /_fake/reset              alles leeren, auch den Löschzähler
 *   GET  /_fake/deleted            {"deleted": n}, Zahl der DELETE-Anfragen seit dem Reset
 *   POST /_fake/fail-next          nächste API-Anfrage antwortet mit 500
 *   POST /_fake/tus-fail-next      nächstes TUS-PATCH antwortet mit 500 und speichert nichts
 *   POST /_fake/status/<guid>      Felder des Videos überschreiben, z. B.
 *                                  {"status":4,"hasMP4Fallback":true,"availableResolutions":"720p,1080p"}
 */
$store = getenv('FAKE_BUNNY_DB') ?: sys_get_temp_dir() . '/fake_bunny.json';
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
    $db = ['videos' => [], 'tus' => [], 'fail_next' => false, 'deleted' => 0];
    $save();
    out(200, ['ok' => true]);
}
if ($path === '/_fake/deleted') {
    out(200, ['deleted' => (int)($db['deleted'] ?? 0)]);
}
if ($path === '/_fake/tus-fail-next') {
    $db['tus_fail_next'] = true;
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
        if (!empty($db['tus_fail_next'])) {
            $db['tus_fail_next'] = false;
            $save();
            out(500, ['Message' => 'Simulierter Abbruch']);
        }
        // Wie echtes TUS: Der Client muss den Stand kennen, sonst 409.
        if ((int)($_SERVER['HTTP_UPLOAD_OFFSET'] ?? -1) !== $u['offset']) {
            out(409, ['Message' => 'Offset passt nicht']);
        }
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
        $db['deleted'] = (int)($db['deleted'] ?? 0) + 1;
        $save();
        out(200, ['success' => true]);
    }
}
out(404, ['Message' => 'Not found']);
