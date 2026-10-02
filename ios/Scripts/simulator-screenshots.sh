#!/bin/sh
# Installs a simulator build of the app on a booted simulator, opens each
# screen through its flushes:// link, and saves a screenshot of each one,
# plus the home screen with the app icon and a flush's sheet.
# Used by the iOS workflow so a change can be looked at, not only compiled.
#
#   ios/Scripts/simulator-screenshots.sh <simulator udid> <path to Flushes.app> <output dir>
#
# Each screen gets a fresh launch with the link as a debug-only launch
# argument: opening a custom-scheme link with simctl puts up a confirmation
# prompt that would be all the screenshot showed. Every simctl call has a
# time limit, so a screen that hangs is reported and the rest still run.
set -u

UDID=$1
APP=$2
OUT=$3
BUNDLE=app.flushes.ios
mkdir -p "$OUT"
failures=0

# Run a command, killing it after the given number of seconds.
limit() {
  seconds=$1
  shift
  perl -e 'alarm shift @ARGV; exec @ARGV' "$seconds" "$@"
}

# simctl's screenshot now and then stalls; one retry gets past it.
shoot() {
  limit 30 xcrun simctl io "$UDID" screenshot "$1" >/dev/null 2>&1 \
    || limit 30 xcrun simctl io "$UDID" screenshot "$1" >/dev/null 2>&1 \
    || echo "Screenshot timed out twice: $1"
}

xcrun simctl status_bar "$UDID" override --time 9:41 --batteryState charged --batteryLevel 100 || true
# A fresh simulator introduces swipe typing the first time the keyboard
# comes up, which would cover the search screen. Mark it as already shown.
xcrun simctl spawn "$UDID" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true || true
xcrun simctl install "$UDID" "$APP"

# The app icon: the home screen in light and dark appearance, then the icons
# Xcode rendered from AppIcon.icon for the bundle, and what the compiled
# asset catalog says it holds.
sleep 5
shoot "$OUT/00-home-light.png"
xcrun simctl ui "$UDID" appearance dark || true
sleep 4
shoot "$OUT/00-home-dark.png"
xcrun simctl ui "$UDID" appearance light || true
mkdir -p "$OUT/icon"
cp "$APP"/AppIcon*.png "$OUT/icon/" 2>/dev/null || echo "No AppIcon PNGs in the bundle."
xcrun assetutil --info "$APP/Assets.car" > "$OUT/icon/assets-car.json" 2>&1 || true

# A real flush for its own page, and its author for a profile with data in
# it: the newest one in the feed.
NEWEST=$(curl -fsS https://flushes.app/api/bluesky/feed-simple | python3 -c '
import json, sys
for entry in json.load(sys.stdin).get("entries", []):
    handle = entry.get("authorHandle")
    uri = entry.get("uri", "")
    if handle and "/im.flushing.right.now/" in uri:
        rkey = uri.rsplit("/", 1)[1]
        print("flush/" + handle + "/" + rkey + " profile/" + handle)
        break
' || true)

n=1
for link in feed stats search about donate feedback settings $NEWEST login shortcuts; do
  name=$(printf '%02d-%s' "$n" "$link" | tr '/.' '--' | cut -c1-44)
  limit 30 xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
  if limit 60 xcrun simctl launch "$UDID" "$BUNDLE" -FlushesOpenURL "flushes://$link" >/dev/null; then
    sleep 12
  else
    echo "Launching into $link did not finish within 60 seconds."
    failures=$((failures + 1))
    limit 30 xcrun simctl spawn "$UDID" log show --last 2m --style compact --predicate 'process == "Flushes"' 2>/dev/null | tail -40 || true
  fi
  shoot "$OUT/$name.png"
  n=$((n + 1))
done

# A flush's sheet at its resting half height, over the feed.
limit 30 xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
if limit 60 xcrun simctl launch "$UDID" "$BUNDLE" -FlushesOpenFirstFlush YES >/dev/null; then
  sleep 12
else
  echo "Launching with the flush sheet did not finish within 60 seconds."
  failures=$((failures + 1))
fi
shoot "$OUT/$(printf '%02d' "$n")-flush-sheet.png"

exit "$failures"
