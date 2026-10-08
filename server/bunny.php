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
