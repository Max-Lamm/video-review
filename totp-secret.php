<?php
declare(strict_types=1);
/*
 * Neues TOTP-Geheimnis für den Admin-Login von review.maxlamm.de.
 *   php totp-secret.php
 * Den Schlüssel in die Authenticator-App eintragen (Apple Passwörter: Eintrag
 * für review.maxlamm.de → Bestätigungscode einrichten → Schlüssel eingeben)
 * und als TOTP_SECRET in die config.php auf dem Server.
 */
require __DIR__ . '/server/totp.php';

$secret = base32_encode(random_bytes(20));
$uri = 'otpauth://totp/' . rawurlencode('maxlamm Review') . '?secret=' . $secret
    . '&issuer=maxlamm&algorithm=SHA1&digits=' . TOTP_DIGITS . '&period=' . TOTP_PERIOD;

echo "Schlüssel:   ", trim(chunk_split($secret, 4, ' ')), "\n";
echo "TOTP_SECRET: ", $secret, "\n";
echo "otpauth-URI: ", $uri, "\n";
