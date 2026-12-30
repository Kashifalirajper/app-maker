#!/usr/bin/env bash
# Installs an APK on a running emulator, opens it and saves one picture with seven moments of its opening.
# Usage: bash test/e2e/on-android.sh <apk> <app id> <picture.png> [emulator serial]. Needs Python with Pillow.
set -u
apk=$1; id=$2; picture=$3; device=${4:-emulator-5554}
adb="${ANDROID_HOME:?Set ANDROID_HOME}/platform-tools/adb"
phone() { MSYS_NO_PATHCONV=1 "$adb" -s "$device" "$@"; }
moments=$(mktemp -d)

phone install -r "$(cygpath -m "$apk" 2>/dev/null || echo "$apk")" 2>&1 | grep -E "Success|fail" | tee "$moments/install"
grep -q Success "$moments/install" || exit 1
# A sleeping screen or a message from the emulator itself would hide the app.
phone shell "input keyevent WAKEUP; svc power stayon true; wm dismiss-keyguard; settings put global hide_error_dialogs 1; settings put secure immersive_mode_confirmations confirmed"
activity=$(phone shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$id" | tail -1 | tr -d '\r')
phone logcat -c
phone shell "am force-stop $id; am start -n $activity > /dev/null; for i in 1 2 3 4 5 6 7; do screencap /data/local/tmp/moment\$i.raw; done"
for i in 1 2 3 4 5 6 7; do phone exec-out cat /data/local/tmp/moment$i.raw > "$moments/$i.raw"; done
phone shell "rm -f /data/local/tmp/moment*.raw"
python - "$picture" "$moments"/*.raw <<'PY'
import struct, sys
from PIL import Image
picture, *files = sys.argv[1:]
sheet = Image.new('RGB', (230 * len(files), 500), '#888')
for i, file in enumerate(files):
    data = open(file, 'rb').read()
    if len(data) < 1000: continue
    w, h = struct.unpack('<II', data[:8])
    sheet.paste(Image.frombytes('RGBA', (w, h), data[len(data) - w * h * 4:]).convert('RGB').resize((225, 500)), (i * 230, 0))
sheet.save(picture)
PY
rm -rf "$moments"
echo "in front: $(phone shell dumpsys activity activities 2>/dev/null | grep -o 'topResumedActivity=.*' | head -1 | tr -d '\r')"
echo "crashes: $(phone logcat -d -s AndroidRuntime:E | grep -c 'FATAL EXCEPTION')"
