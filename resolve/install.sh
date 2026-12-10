#!/bin/bash
# Installiert die Resolve-Anbindung für den aktuellen Benutzer.
#   Module  -> ~/Library/Application Support/review-resolve/lib/
#   Skripte -> ~/Library/Application Support/Blackmagic Design/DaVinci Resolve/Fusion/Scripts/Utility/
# Danach Resolve neu starten. Die Skripte stehen unter Workspace → Scripts.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
LIB="$HOME/Library/Application Support/review-resolve/lib"
SCRIPTS="$HOME/Library/Application Support/Blackmagic Design/DaVinci Resolve/Fusion/Scripts/Utility"

mkdir -p "$LIB" "$SCRIPTS"
cp "$HERE/review_core.py" "$HERE/review_api.py" "$HERE/review_state.py" "$LIB/"
cp "$HERE/Review hochladen.py" "$HERE/Review Marker holen.py" "$SCRIPTS/"
rm -rf "$LIB/__pycache__"

echo "Installiert:"
echo "  $LIB"
echo "  $SCRIPTS/Review hochladen.py"
echo "  $SCRIPTS/Review Marker holen.py"

if /usr/bin/security find-generic-password -s review.maxlamm.de -a resolve >/dev/null 2>&1; then
  echo "Token im Schlüsselbund: vorhanden."
else
  echo
  echo "Token fehlt noch im Schlüsselbund. Auf dem Server anlegen und direkt eintragen:"
  echo "  security add-generic-password -U -s review.maxlamm.de -a resolve -w \"\$(ssh <server> php <pfad>/token.php create 'Resolve Mac')\""
fi
echo
echo "Resolve neu starten, dann Workspace → Scripts → Review hochladen."
