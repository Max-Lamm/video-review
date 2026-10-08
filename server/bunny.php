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
 * Länderlisten. Das Referenz-Repo hat keine Lizenz, deshalb ein eigener
 * Nachbau statt einer Kopie. unit.php prüft ihn gegen die offiziellen
 * Testvektoren.
 *
 * $directory = true legt das Token in den Pfad (/bcdn_token=…/). Nur so
 * übernehmen Player das Token für die relativen Segment-URLs einer
 * HLS-Playlist, auch Safari mit nativem HLS.
 *
 * $params sind zusätzliche Query-Parameter. Bunny sperrt jeden Parameter,
 * der nicht in der Signatur steht. Sie gehen wie token_path sortiert und
 * unkodiert in die Signatur, in der URL stehen sie kodiert.
 */
function bunny_sign_url(string $url, string $key, int $expires, string $pathAllowed = '', bool $directory = false, array $params = []): string {
    $parts = parse_url($url);
    $path  = $parts['path'] ?? '/';

    if ($pathAllowed !== '') {
        $params['token_path'] = $pathAllowed;
    }
    ksort($params);
    $signingData = implode('&', array_map(fn($k, $v) => "$k=$v", array_keys($params), $params));
    $message     = ($pathAllowed !== '' ? $pathAllowed : $path) . $expires . $signingData;
    $token       = 'HS256-' . rtrim(strtr(base64_encode(hash_hmac('sha256', $message, $key, true)), '+/', '-_'), '=');

    $base = $parts['scheme'] . '://' . $parts['host'];
    $tail = implode('', array_map(fn($k, $v) => '&' . $k . '=' . rawurlencode((string)$v), array_keys($params), $params));

    return $directory
        ? "{$base}/bcdn_token={$token}{$tail}&expires={$expires}{$path}"
        : "{$base}{$path}?token={$token}{$tail}&expires={$expires}";
}

/** Signatur für Bunnys TUS-Endpunkt. Formel laut Bunny-Doku „TUS Resumable Uploads". */
function bunny_tus_signature(string $libraryId, string $apiKey, int $expire, string $guid): string {
    return hash('sha256', $libraryId . $apiKey . $expire . $guid);
}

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

/**
 * Eine einzelne Datei (play_720p.mp4, original), Token im Query-String.
 * Mit $downloadName setzt die Edge Rule „Download-Dateiname" auf der
 * Pull-Zone der Library Content-Disposition: attachment (siehe README).
 */
function bunny_signed_file(string $guid, string $file, int $ttl, string $downloadName = ''): string {
    $params = $downloadName !== '' ? ['dl' => $downloadName] : [];
    return bunny_sign_url(bunny_cdn_url($guid, $file), (string)config()['BUNNY_TOKEN_KEY'], time() + $ttl, '', false, $params);
}

/**
 * Dateiname für den Download aus dem Review-Titel. Bunny setzt den Wert
 * ungeprüft in den Header, ein Anführungszeichen würde ihn brechen. Umlaute
 * sind im Header nicht standardkonform, deshalb ae/oe/ue/ss.
 */
function download_filename(string $title, string $ext): string {
    $name = strtr($title, ['ä' => 'ae', 'ö' => 'oe', 'ü' => 'ue', 'Ä' => 'Ae', 'Ö' => 'Oe', 'Ü' => 'Ue', 'ß' => 'ss']);
    $name = preg_replace('/[^A-Za-z0-9 ._-]/', '', $name);
    $name = trim(preg_replace('/\s+/', ' ', $name));
    return ($name === '' ? 'video' : $name) . $ext;
}

/** Endung der hochgeladenen Datei (".mov"), kleingeschrieben. Leer, wenn sie fehlt oder seltsam ist. */
function original_extension(string $filename): string {
    return preg_match('/\.([A-Za-z0-9]{1,5})$/', $filename, $m) ? '.' . strtolower($m[1]) : '';
}
