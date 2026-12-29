#!/bin/bash
# Open an app in the simulator and do what its steps say (`steps/<app>.txt`), on a Mac with the iPhone app built and the
# simulator started (`.github/workflows/ios.yml`). The pictures and what went wrong are in `build/pictures/<app>/` then.
#
#   PHONE=<the simulator's id> ./touch.sh _ride
#
# An app with a server has it at $SERVER already. Somebody it takes to talk to is `steps/<app>.friend.js`.
set -uo pipefail
cd "$(dirname "$0")" || exit 1

app=$1
host=build/Build/Products/Debug-iphonesimulator/Host.app
found=build/pictures/$app
mkdir -p "$found" "$host/Page"

cp build/page/Pages/"$app"/app.* "$host/Page/"
# Nothing kept of what was there before.
xcrun simctl uninstall "$PHONE" dev.auwla.host

friend=
if [ -f "steps/$app.friend.js" ]; then
  node "steps/$app.friend.js" "$SERVER" > "$found/friend.txt" 2>&1 &
  friend=$!
fi

touch_it() {
  rm -rf "build/$app.xcresult"
  TEST_RUNNER_STEPS="$PWD/steps/$app.txt" xcodebuild test-without-building \
    -xctestrun build/Build/Products/*.xctestrun -destination "id=$PHONE" -resultBundlePath "build/$app.xcresult" > "$found/test.log" 2>&1
}
status=0
touch_it || status=$?
# Apple's tool gives up now and then before it has opened anything. Any other failure is ours, and stays one.
if [ "$status" != 0 ] && grep -q "failed to initialize for UI testing" "$found/test.log"; then
  echo "The test tool did not start. Once more."
  status=0
  touch_it || status=$?
fi
tail -30 "$found/test.log"

if [ -n "$friend" ]; then
  # What was done last on the iPhone is with the server within seconds, or never.
  for _ in $(seq 10); do
    kill -0 "$friend" 2> /dev/null || break
    sleep 1
  done
  if kill "$friend" 2> /dev/null; then
    echo "The one to talk to still waits."
    status=1
  fi
  wait "$friend" || status=1
  cat "$found/friend.txt"
fi

xcrun xcresulttool export attachments --path "build/$app.xcresult" --output-path "$found"
cp "$(xcrun simctl get_app_container "$PHONE" dev.auwla.host data)/Documents/boxes.txt" "$found/"
exit "$status"
