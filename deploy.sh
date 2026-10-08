#!/usr/bin/env bash
#
# Deploy auf den Uberspace. Muster wie bei Share My Note.
#
#   ./deploy.sh             # hochladen
#   ./deploy.sh --dry-run   # nur zeigen, was passieren würde
#
set -euo pipefail

HOST="${REVIEW_HOST:-<user>@<host>.uberspace.de}"
TARGET="${REVIEW_TARGET:-/var/www/virtual/<user>/html/review/}"

cd "$(dirname "$0")"

DRY=""
if [[ "${1:-}" == "--dry-run" ]]; then
  DRY="--dry-run"
  echo "== Trockenlauf, es wird nichts geschrieben =="
fi

# --exclude video/ bleibt, bis die alten Videos auf dem Server gelöscht sind
# (Bauplan Bunny Phase 1, Task 10). Ohne den Ausschluss räumt --delete sie
# beim ersten Deploy ab, bevor der Live-Test bestanden ist. config.php liegt
# nur auf dem Server und enthält Passwort-Hash, Server-Secret und Bunny-Keys.
#
# $DRY bewusst unquoted: leer verschwindet das Wort spurlos, gesetzt ist es
# ein einzelnes Flag. Ein Array wäre hier die sauberere Lösung, aber macOS
# liefert /bin/bash noch in Version 3.2 aus, und die wirft bei `set -u` auf
# ein leeres Array "unbound variable" — ein 15 Jahre alter Bash-Bug, der erst
# in 4.4 behoben wurde.
rsync -av --delete $DRY \
  --exclude 'config.php' \
  --exclude 'video/' \
  --exclude 'tests/' \
  --exclude '.DS_Store' \
  server/ "$HOST:$TARGET"

echo
echo "Fertig. https://review.maxlamm.de/admin"
