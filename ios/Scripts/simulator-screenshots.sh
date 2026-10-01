#!/bin/sh
# Installs a simulator build of the app on a booted simulator, opens each
# screen through its flushes:// link, and saves a screenshot of each one.
# Used by the iOS workflow so a change can be looked at, not only compiled.
#
#   ios/Scripts/simulator-screenshots.sh <simulator udid> <path to Flushes.app> <output dir>
set -eu

UDID=$1
APP=$2
OUT=$3
mkdir -p "$OUT"

xcrun simctl status_bar "$UDID" override --time 9:41 --batteryState charged --batteryLevel 100 || true
xcrun simctl install "$UDID" "$APP"
xcrun simctl launch "$UDID" app.flushes.ios
sleep 15
xcrun simctl io "$UDID" screenshot "$OUT/01-feed.png"

# A real flush for its own page: the newest one in the feed.
FLUSH=$(curl -fsS https://flushes.app/api/bluesky/feed-simple | python3 -c '
import json, sys
for entry in json.load(sys.stdin).get("entries", []):
    handle = entry.get("authorHandle")
    uri = entry.get("uri", "")
    if handle and "/im.flushing.right.now/" in uri:
        rkey = uri.rsplit("/", 1)[1]
        print("flush/" + handle + "/" + rkey)
        break
' || true)

n=2
for link in stats search about donate feedback settings shortcuts profile/flushes.app $FLUSH login; do
  xcrun simctl openurl "$UDID" "flushes://$link"
  sleep 10
  name=$(printf '%s' "$link" | tr '/.' '--' | cut -c1-40)
  xcrun simctl io "$UDID" screenshot "$OUT/$(printf %02d "$n")-$name.png"
  n=$((n + 1))
done
