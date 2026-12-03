#!/system/bin/sh
# WebDroid APK channel (native harness): install every APK staged under
# /vendor/etc/webdroid/apk once Android has booted, then launch the first one.
# Everything is mirrored to /dev/kmsg so it shows up on the serial log.
log() { echo "webdroid: $*" > /dev/kmsg; }
DIR=/vendor/etc/webdroid/apk
shot() { mkdir -p /data/local/tmp; screencap -p /data/local/tmp/wd-screen$1.png && log "screencap $1 ok"; }
# Package manager / launcher may still be settling right after boot_completed.
sleep 15
shot 1
log "display pipeline: $(ps -A -o PID,USER,NAME | grep -E 'fbsink|composer' | tr '\n' ';') ipc: $(ls -la /ipc 2>&1 | tr '\n' ';')"
for apk in "$DIR"/*.apk; do
  [ -f "$apk" ] || continue
  log "installing $apk ($(stat -c %s "$apk") bytes)"
  out=$(pm install -r -g "$apk" 2>&1)
  log "pm install: $out"
done
pkgs=$(pm list packages -3 2>&1)
log "third-party packages: $(echo $pkgs)"
first=$(echo "$pkgs" | head -1 | cut -d: -f2)
if [ -n "$first" ]; then
  act=$(cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$first" 2>&1 | tail -1)
  log "launching $first -> $act"
  out=$(am start -W -n "$act" 2>&1)
  log "am start: $(echo $out)"
fi
sleep 20
shot 2
sync
log "apk channel done"
