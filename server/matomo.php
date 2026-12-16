<?php
declare(strict_types=1);
/**
 * Serverseitiges Tracking an Matomo über die Tracking-API.
 *
 * Ohne MATOMO_TOKEN und MATOMO_SITE_ID in config.php passiert nichts. Der
 * Request an Matomo läuft erst, wenn der Browser die Antwort hat. Die Seite
 * wartet also nicht auf Matomo. Fehler bleiben still, Tracking darf nie eine
 * Kundenseite stören. Link-Vorschauen (WhatsApp, Slack usw.) und Bots zählen
 * nicht. Matomo kürzt die IP-Adresse vor dem Speichern und setzt keine Cookies.
 *
 * Für einen Seitenaufruf: matomo_track(['action_name' => 'Titel']).
 * Für ein Ereignis: matomo_track(['e_c' => 'Kategorie', 'e_a' => 'Aktion', 'e_n' => 'Name']).
 */
function matomo_track(array $params): void {
    $c = config();
    $token = (string)($c['MATOMO_TOKEN'] ?? '');
    $site  = (string)($c['MATOMO_SITE_ID'] ?? '');
    if ($token === '' || $site === '' || str_starts_with($token, 'HIER_')) {
        return;
    }
    $ua = (string)($_SERVER['HTTP_USER_AGENT'] ?? '');
    if ($ua === '' || preg_match('/bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|telegram|discord|skype|curl|wget/i', $ua)) {
        return;
    }
    $path = strtok((string)($_SERVER['REQUEST_URI'] ?? '/'), '?');
    $p = $params + [
        'idsite'     => $site,
        'rec'        => 1,
        'apiv'       => 1,
        'send_image' => 0,
        'url'        => 'https://' . ($_SERVER['HTTP_HOST'] ?? '') . $path,
        'rand'       => bin2hex(random_bytes(4)),
        'cip'        => (string)($_SERVER['REMOTE_ADDR'] ?? ''),
        'ua'         => $ua,
        'lang'       => (string)($_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? ''),
        'token_auth' => $token,
    ];
    $ref = (string)($_SERVER['HTTP_REFERER'] ?? '');
    if ($ref !== '' && !isset($p['urlref'])) {
        $p['urlref'] = $ref;
    }
    $endpoint = rtrim((string)($c['MATOMO_URL'] ?? 'https://stats.maxlamm.de'), '/') . '/matomo.php';
    register_shutdown_function(function () use ($endpoint, $p) {
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        }
        if (!function_exists('curl_init')) {
            return;
        }
        $ch = curl_init($endpoint);
        curl_setopt_array($ch, [
            CURLOPT_POST           => true,
            CURLOPT_POSTFIELDS     => http_build_query($p),
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 2,
            CURLOPT_TIMEOUT        => 3,
        ]);
        curl_exec($ch);
        curl_close($ch);
    });
}
