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
$r = probe(bunny_sign_url($cdn . 'original', $key, time() + 600, '', false, ['dl' => 'Probe Datei.mov']), [], true);
$cd = $r['headers']['content-disposition'] ?? '-';
report('Edge Rule setzt den Dateinamen', in_array($r['status'], [200, 206], true) && $cd === 'attachment; filename="Probe Datei.mov"',
    'HTTP ' . $r['status'] . ', Content-Disposition: ' . $cd);

echo $ok ? "\nProbe bestanden.\n" : "\nProbe NICHT bestanden. Umbau nicht fortsetzen, Ergebnis mit Max besprechen.\n";
exit($ok ? 0 : 1);
