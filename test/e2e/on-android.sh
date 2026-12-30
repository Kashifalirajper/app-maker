#!/usr/bin/env bash
# Installs an APK on a running emulator, opens it and saves pictures of the splash and the app screen.
# Usage: bash test/e2e/on-android.sh <apk> <app id> <picture name prefix> [emulator serial]
set -u
apk=$1; id=$2; out=$3; device=${4:-emulator-5554}
adb="${ANDROID_HOME:?Set ANDROID_HOME}/platform-tools/adb"
phone() { "$adb" -s "$device" "$@"; }
export MSYS_NO_PATHCONV=1

phone install -r "$apk" | tail -1
activity=$(phone shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$id" | tail -1 | tr -d '\r')
phone logcat -c
phone shell am force-stop "$id"
phone shell "am start -n $activity >/dev/null; for i in 1 2 3 4; do screencap -p /data/local/tmp/splash\$i.png; done"
sleep 4
phone exec-out screencap -p > "$out-screen.png"
for i in 1 2 3 4; do phone exec-out cat "/data/local/tmp/splash$i.png" > "$out-splash$i.png"; done
echo "in front: $(phone shell dumpsys activity activities | grep -m1 -o 'topResumedActivity=.*' | tr -d '\r')"
echo "crashes: $(phone logcat -d -s AndroidRuntime:E | grep -c 'FATAL EXCEPTION')"
phone logcat -d -s AndroidRuntime:E | grep -A6 'FATAL EXCEPTION' | head -12
