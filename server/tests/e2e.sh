#!/usr/bin/env bash
# Browser-Test: App + Fake-Bunny lokal starten, Playwright klickt Kunden- und
# Admin-Ansicht durch. Braucht php (mit sqlite3), ffmpeg, Google Chrome und
# Playwright (global installiert reicht).
#   bash server/tests/e2e.sh
set -euo pipefail
cd "$(dirname "$0")/.."

TMP="$(mktemp -d)"
# Erst die Worker (PHP_CLI_SERVER_WORKERS), dann die Server. Sonst bleiben die
# Worker auf den Ports hängen, und der nächste Lauf startet nicht.
cleanup() {
  for p in $(jobs -p); do pkill -P "$p" 2>/dev/null || true; kill "$p" 2>/dev/null || true; wait "$p" 2>/dev/null || true; done
  rm -rf "$TMP"
}
trap cleanup EXIT

APP=127.0.0.1:8180
FAKE=127.0.0.1:8191

cat > "$TMP/config.php" <<PHP
<?php return [
  'ADMIN_PASSWORD_HASH' => '$(php -r 'echo password_hash("test", PASSWORD_DEFAULT);')',
  'SERVER_SECRET'      => 'e2e',
  'DATA_DIR'           => '$TMP/data',
  'DB_PATH'            => '$TMP/data/review.sqlite',
  'PUBLIC_BASE_URL'    => 'http://$APP',
  'BRAND_NAME'         => 'maxlamm',
  'BUNNY_LIBRARY_ID'   => '12345',
  'BUNNY_API_KEY'      => 'fake-api-key',
  'BUNNY_CDN_HOST'     => 'vz-fake.b-cdn.net',
  'BUNNY_TOKEN_KEY'    => 'fake-token-key',
  'BUNNY_API_BASE'     => 'http://$FAKE',
  'BUNNY_TUS_ENDPOINT' => 'http://$FAKE/tusupload',
];
PHP
mkdir -p "$TMP/data"

# Testclip als HLS, wie Bunny ihn ausliefert: 10 s, 25 fps, Testbild mit Ton.
# H.264/AAC, deshalb läuft der Test im echten Chrome (channel "chrome"), das
# Chromium von Playwright kann kein H.264.
HLS="$TMP/hls"
mkdir -p "$HLS"
ffmpeg -loglevel error -f lavfi -i testsrc=duration=10:size=640x360:rate=25 \
  -f lavfi -i sine=frequency=440:duration=10 \
  -c:v libx264 -pix_fmt yuv420p -g 25 -c:a aac -shortest \
  -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_filename "$HLS/seg%03d.ts" "$HLS/playlist.m3u8"
# Hochkant für das Hochkant-Layout.
HLSV="$TMP/hls-hoch"
mkdir -p "$HLSV"
ffmpeg -loglevel error -f lavfi -i testsrc=duration=6:size=360x640:rate=25 \
  -f lavfi -i sine=frequency=440:duration=6 \
  -c:v libx264 -pix_fmt yuv420p -g 25 -c:a aac -shortest \
  -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_filename "$HLSV/seg%03d.ts" "$HLSV/playlist.m3u8"
# Zwei Stufen mit Master-Playlist wie bei Bunny (<höhe>p/video.m3u8), für die Qualitätsauswahl.
HLSM="$TMP/hls-stufen"
for H in 360 180; do
  W=$((H * 16 / 9))
  mkdir -p "$HLSM/${H}p"
  ffmpeg -loglevel error -f lavfi -i testsrc=duration=10:size=${W}x${H}:rate=25 \
    -f lavfi -i sine=frequency=440:duration=10 \
    -c:v libx264 -pix_fmt yuv420p -g 25 -c:a aac -shortest \
    -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_filename "$HLSM/${H}p/seg%03d.ts" "$HLSM/${H}p/video.m3u8"
done
printf '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\n360p/video.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=300000,RESOLUTION=320x180\n180p/video.m3u8\n' > "$HLSM/playlist.m3u8"
# Vorschaubilder wie bei Bunny, im Seitenverhältnis des Videos.
ffmpeg -loglevel error -f lavfi -i testsrc=size=640x360 -frames:v 1 "$HLS/thumbnail.jpg"
ffmpeg -loglevel error -f lavfi -i testsrc=size=360x640 -frames:v 1 "$HLSV/thumbnail.jpg"
cp "$HLS/thumbnail.jpg" "$HLSM/thumbnail.jpg"

FAKE_BUNNY_DB="$TMP/fake.json" \
  php -S "$FAKE" tests/fake_bunny.php > "$TMP/fake.log" 2>&1 &
REVIEW_CONFIG="$TMP/config.php" PHP_CLI_SERVER_WORKERS=6 \
  php -S "$APP" -t . index.php > "$TMP/app.log" 2>&1 &
sleep 1

E2E_DB="$TMP/data/review.sqlite" NODE_PATH="${NODE_PATH:-$(npm root -g)}" node tests/e2e.js "http://$APP" "http://$FAKE" "$HLS" "$HLSV" "$HLSM" \
  || { echo "--- app.log"; grep -v -E 'Accepted|Closing|poll event' "$TMP/app.log" | tail -30; exit 1; }
