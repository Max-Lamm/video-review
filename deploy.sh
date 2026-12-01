#!/usr/bin/env bash
#
# Deploy auf den Uberspace. Muster wie bei Share My Note.
#
#   ./deploy.sh             # hochladen
#   ./deploy.sh --dry-run   # nur zeigen, was passieren würde
#
set -euo pipefail

cd "$(dirname "$0")"

# Zugang zum Server steht in deploy.env (gitignoriert). Vorlage: deploy.env.sample.
[[ -f deploy.env ]] && source deploy.env
HOST="${REVIEW_HOST:?REVIEW_HOST fehlt, siehe deploy.env.sample}"
TARGET="${REVIEW_TARGET:?REVIEW_TARGET fehlt, siehe deploy.env.sample}"

DRY=""
if [[ "${1:-}" == "--dry-run" ]]; then
  DRY="--dry-run"
  echo "== Trockenlauf, es wird nichts geschrieben =="
fi

# config.php liegt nur auf dem Server und enthält Passwort-Hash,
# Server-Secret und Bunny-Keys.
#
# $DRY bewusst unquoted: leer verschwindet das Wort spurlos, gesetzt ist es
# ein einzelnes Flag. Ein Array wäre hier die sauberere Lösung, aber macOS
# liefert /bin/bash noch in Version 3.2 aus, und die wirft bei `set -u` auf
# ein leeres Array "unbound variable" — ein 15 Jahre alter Bash-Bug, der erst
# in 4.4 behoben wurde.
rsync -av --delete $DRY \
  --exclude 'config.php' \
  --exclude 'tests/' \
  --exclude '.DS_Store' \
  server/ "$HOST:$TARGET"

echo
echo "Fertig. https://review.maxlamm.de/admin"
