<?php
declare(strict_types=1);
/*
 * Offline-Tests für die reinen Funktionen. Kein Server, kein Netz.
 *   php server/tests/unit.php
 */
require __DIR__ . '/../db.php';
require __DIR__ . '/../bunny.php';

$pass = 0;
$fail = 0;

function check(string $name, mixed $expected, mixed $actual): void {
    global $pass, $fail;
    if ($expected === $actual) {
        echo "  ok    $name\n";
        $pass++;
    } else {
        echo "  FAIL  $name\n        erwartet: " . var_export($expected, true)
            . "\n        bekommen: " . var_export($actual, true) . "\n";
        $fail++;
    }
}

echo "Konfiguration\n";
check('vollständige Konfiguration', [], config_missing_keys([
    'BUNNY_LIBRARY_ID' => '1', 'BUNNY_API_KEY' => 'k', 'BUNNY_CDN_HOST' => 'h', 'BUNNY_TOKEN_KEY' => 't',
]));
check('fehlende und Platzhalter-Werte', ['BUNNY_API_KEY', 'BUNNY_TOKEN_KEY'], config_missing_keys([
    'BUNNY_LIBRARY_ID' => '1', 'BUNNY_CDN_HOST' => 'h', 'BUNNY_TOKEN_KEY' => 'HIER_EINTRAGEN',
]));

echo "\nURL-Signatur (Vektoren aus BunnyWay/BunnyCDN.TokenAuthentication, e2e/vectors.json)\n";
check('plain',
    'https://token-tester.b-cdn.net/300kb.jpg?token=HS256-o10JRWlsAItyAsdKS6jJKjabHN4FrFsplDHPV1idcX4&expires=1598024587',
    bunny_sign_url('https://token-tester.b-cdn.net/300kb.jpg', 'SecurityKey', 1598024587));
check('path_only',
    'https://token-tester.b-cdn.net/abc/300kb.jpg?token=HS256-uVZvT3SbEoVKYJyDJgbcsDmSFf73cv-uNUVaJiKWpbQ&token_path=%2Fabc&expires=1598024587',
    bunny_sign_url('https://token-tester.b-cdn.net/abc/300kb.jpg', 'SecurityKey', 1598024587, '/abc'));
// Erwartungswert mit Bunnys Referenz-Signer (php/url_signing.php, Commit 48ff1af)
// erzeugt: sign_bcdn_url(<url>, 'SecurityKey', 0, '', true, '/0f2d7c1e-guid/', '', '', false, 1598024587)
check('Verzeichnis-Token für HLS',
    'https://vz-test.b-cdn.net/bcdn_token=HS256-KmTELhJq2-p3Z6mSVx6VYuWK4V7udg7MaCm1CkiJ0t8&token_path=%2F0f2d7c1e-guid%2F&expires=1598024587/0f2d7c1e-guid/playlist.m3u8',
    bunny_sign_url('https://vz-test.b-cdn.net/0f2d7c1e-guid/playlist.m3u8', 'SecurityKey', 1598024587, '/0f2d7c1e-guid/', true));

echo "\nTUS-Signatur\n";
check('sha256(library_id . api_key . expire . guid)',
    'd6dfb7a9927fc2362d2e48a02f92edbc217ced28bee94a07c71e70a803d58ef2',
    bunny_tus_signature('12345', 'api-key-xyz', 1700000000, '0f2d7c1e-1111-2222-3333-444455556666'));

// --- weitere Tests hier einfügen ---

echo "\n$pass bestanden, $fail fehlgeschlagen\n";
exit($fail === 0 ? 0 : 1);
