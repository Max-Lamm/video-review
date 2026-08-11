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

    // Pepper für die IP-Hashes im Rate-Limit. Erzeugen mit: openssl rand -hex 32
    'SERVER_SECRET' => 'HIER_EINEN_LANGEN_ZUFALLSSTRING_EINTRAGEN',

    // AUF DEM SERVER: diese zwei Zeilen komplett ersetzen, nicht nur den Pfad
    // hinter "dirname(__DIR__) ." einsetzen. dirname(__DIR__) zeigt hier auf
    // html/ (den Ordner ÜBER server/), das Ergebnis landet also im selben
    // Fallback-Baum wie html/review/ selbst — der DocumentRoot-Fehler von
    // oben, nur eine Ebene weiter. Stattdessen:
    //   'DATA_DIR' => '/home/<user>/review-data',
    //   'DB_PATH'  => '/home/<user>/review-data/review.sqlite',
    'DATA_DIR' => dirname(__DIR__) . '/review-data',
    'DB_PATH'  => dirname(__DIR__) . '/review-data/review.sqlite',

    // Basis für die Kundenlinks, ohne abschließenden Slash.
    // Der Host wird zusätzlich in der .htaccess erzwungen (301 auf genau
    // diese Adresse) — wer ihn ändert, muss beide Stellen anfassen.
    'PUBLIC_BASE_URL' => 'https://review.maxlamm.de',

    // Wird dem Kunden angezeigt, wenn er ohne gültigen Link ankommt.
    'BRAND_NAME' => 'maxlamm',

    // Obergrenze für einen Browser-Upload. Uberspace: 10 GB Speicher
    // inklusive, +10 GB für 3 €/Monat bis 100 GB (siehe README, Abschnitt
    // "Ein Video bereitstellen"). 5 GB lässt genug Platz für mehrere
    // parallele Reviews, ohne dass ein einzelner Upload das Kontingent
    // im Alleingang sprengt.
    'MAX_UPLOAD_BYTES' => 5 * 1024 * 1024 * 1024,
];
