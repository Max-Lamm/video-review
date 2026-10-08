<?php
// Konfiguration für die lokalen Smoke-Tests gegen den Fake-Bunny.
//   REVIEW_CONFIG="$PWD/server/tests/config.test.php" php -S localhost:8080 -t server server/index.php
// Admin-Passwort: smoke-test-passwort. Kein echter Wert, nur für localhost.
return [
    'ADMIN_PASSWORD_HASH' => '$2y$12$.rbBDRUkuai8PAyCnZ15Ze/hV062QS9w3JoDzPX3ZlkYS5eRpxAHy',
    'SERVER_SECRET'       => 'nur-fuer-lokale-tests',
    'DATA_DIR'            => sys_get_temp_dir() . '/review-smoke',
    'DB_PATH'             => sys_get_temp_dir() . '/review-smoke/review.sqlite',
    'PUBLIC_BASE_URL'     => 'http://localhost:8080',
    'BRAND_NAME'          => 'maxlamm',
    'BUNNY_LIBRARY_ID'    => '12345',
    'BUNNY_API_KEY'       => 'fake-api-key',
    'BUNNY_CDN_HOST'      => 'vz-fake.b-cdn.net',
    'BUNNY_TOKEN_KEY'     => 'fake-token-key',
    'BUNNY_API_BASE'      => 'http://localhost:8091',
    'BUNNY_TUS_ENDPOINT'  => 'http://localhost:8091/tusupload',
];
