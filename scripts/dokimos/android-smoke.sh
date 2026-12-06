#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail

apk="${1:-dist/android/Dokimos-debug.apk}"
package="org.dokimos.exam"
results="${2:-dist/android-smoke}"
mkdir -p "$results"

adb wait-for-device
adb logcat -c
adb shell dumpsys webviewupdate > "$results/webview-provider.txt"
adb install -r "$apk"
component="$(adb shell cmd package resolve-activity --brief "$package" | tr -d '\r' | tail -n 1)"
if [[ "$component" != "$package/"* ]]; then
    echo "Could not resolve the Dokimos launcher: $component" >&2
    exit 1
fi
adb shell am start -W -n "$component" | tee "$results/start.txt"
if ! grep -q 'Status: ok' "$results/start.txt"; then
    echo 'Android did not launch the application successfully.' >&2
    exit 1
fi

# Wait for WebView startup and verify the process survives, including after a rotation.
sleep 12
adb shell pidof "$package"
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
sleep 3
app_pid="$(adb shell pidof "$package" | tr -d '\r' | awk '{print $1}')"
test -n "$app_pid"
adb logcat -d > "$results/logcat.txt"
adb logcat -d --pid="$app_pid" > "$results/app-logcat.txt"
if grep -E 'FATAL EXCEPTION|Fatal signal|Force finishing activity.*org\.dokimos\.exam' "$results/app-logcat.txt"; then
    echo 'A native crash was detected during the launch smoke test.' >&2
    exit 1
fi
adb exec-out screencap -p > "$results/launched.png"
adb shell uiautomator dump /sdcard/dokimos-smoke-ui.xml
adb pull /sdcard/dokimos-smoke-ui.xml "$results/ui.xml"
adb shell settings put system user_rotation 0
echo 'Dokimos installed, launched, and survived a display rotation.'
