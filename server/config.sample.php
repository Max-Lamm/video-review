<?php
// Diese Datei nach config.php kopieren (steht in .gitignore) und ausfüllen.
// Auf dem Server: chmod 600 config.php
//
// SICHERHEIT: DATA_DIR muss AUSSERHALB des DocumentRoots liegen. Apache liefert
// jede real existierende Datei unterhalb eines DocumentRoots aus, bevor die
// Rewrite-Regeln greifen — eine Datenbank darin wäre öffentlich herunterladbar.
// Der Standard unten (dirname(__DIR__) . '/review-data') zeigt im Repo auf
// video-review-kit/review-data und ist nur für die lokale Entwicklung gedacht.
// Auf dem Uberspace gehört hier /home/<user>/review-data hin.
return [
    // Erzeugen mit:
    //   php -r 'echo password_hash("dein-passwort", PASSWORD_DEFAULT), "\n";'
    'ADMIN_PASSWORD_HASH' => 'HIER_DEN_password_hash_EINTRAGEN',

    // Optional: zweiter Faktor für den Admin-Login (TOTP). Leer oder weggelassen
    // heißt nur Passwort. Ein Geheimnis erzeugt `php totp-secret.php` im Repo.
    'TOTP_SECRET' => '',

    // Pepper für die IP-Hashes im Rate-Limit. Erzeugen mit: openssl rand -hex 32
    'SERVER_SECRET' => 'HIER_EINEN_LANGEN_ZUFALLSSTRING_EINTRAGEN',

    // AUF DEM SERVER: diese zwei Zeilen komplett ersetzen, nicht nur den Pfad
    // hinter "dirname(__DIR__) ." einsetzen. dirname(__DIR__) zeigt hier auf
    // html/ (den Ordner ÜBER server/), das Ergebnis landet also im selben
    // Fallback-Baum wie html/review/ selbst — der DocumentRoot-Fehler von
    // oben, nur eine Ebene weiter. Stattdessen:
    //   'DATA_DIR' => '/home/<user>/review-data',
    //   'DB_PATH'  => '/home/<user>/review-data/review-bunny.sqlite',
    'DATA_DIR' => dirname(__DIR__) . '/review-data',
    'DB_PATH'  => dirname(__DIR__) . '/review-data/review.sqlite',

    // Basis für die Kundenlinks, ohne abschließenden Slash.
    // Der Host wird zusätzlich in der .htaccess erzwungen (301 auf genau
    // diese Adresse) — wer ihn ändert, muss beide Stellen anfassen.
    'PUBLIC_BASE_URL' => 'https://review.maxlamm.de',

    // Wird dem Kunden angezeigt, wenn er ohne gültigen Link ankommt.
    'BRAND_NAME' => 'maxlamm',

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

    // Tage, die Einträge im Papierkorb liegen, bevor server/cron.php sie
    // endgültig löscht. Weggelassen heißt 14.
    'TRASH_DAYS' => 14,

    // Optional: Matomo-Tracking (server/matomo.php). Leer heißt aus.
    // Der Token gehört einem Matomo-Nutzer mit Schreibrecht nur auf diese Site.
    'MATOMO_URL'     => 'https://stats.maxlamm.de',
    'MATOMO_SITE_ID' => '',
    'MATOMO_TOKEN'   => '',
];
