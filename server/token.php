<?php
declare(strict_types=1);
/*
 * API-Tokens verwalten, nur auf der Kommandozeile (siehe README, „API-Token“).
 *
 *   php token.php create "Resolve Mac"   Token anlegen, nur das Token auf stdout
 *   php token.php list                   alle Tokens ohne Hash
 *   php token.php revoke <id>            Token sperren
 *
 * `create` gibt nichts außer dem Token aus. So lässt es sich direkt ins
 * macOS-Schlüsselbund leiten, ohne dass es im Terminal steht.
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';

$cmd = $argv[1] ?? '';

switch ($cmd) {
    case 'create':
        try {
            [, $token] = token_create((string)($argv[2] ?? ''));
        } catch (InvalidArgumentException $e) {
            fwrite(STDERR, $e->getMessage() . "\n");
            exit(1);
        }
        echo $token;
        exit(0);

    case 'list':
        $rows = token_list();
        if ($rows === []) {
            echo "Keine Tokens.\n";
            exit(0);
        }
        foreach ($rows as $r) {
            printf(
                "%3d  %-24s  angelegt %s  zuletzt %s  %s\n",
                $r['id'],
                $r['name'],
                $r['created_at'],
                $r['last_used_at'] ?? 'nie',
                $r['revoked_at'] === null ? 'aktiv' : 'gesperrt ' . $r['revoked_at']
            );
        }
        exit(0);

    case 'revoke':
        $id = $argv[2] ?? '';
        if (!ctype_digit($id)) {
            fwrite(STDERR, "Id fehlt. Aufruf: php token.php revoke <id>\n");
            exit(1);
        }
        if (token_revoke((int)$id)) {
            echo "Token $id gesperrt.\n";
            exit(0);
        }
        fwrite(STDERR, "Token $id gibt es nicht oder es ist schon gesperrt.\n");
        exit(1);

    default:
        fwrite(STDERR, "Aufruf: php token.php create <name> | list | revoke <id>\n");
        exit(1);
}
